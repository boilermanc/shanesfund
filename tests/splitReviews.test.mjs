import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

// Compile the client against a local RPC fixture, without initializing Supabase.
const require = createRequire(import.meta.url);
function compile(fileName) {
  return ts.transpileModule(readFileSync(new URL('../' + fileName, import.meta.url), 'utf8'), {
    fileName, compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
}
const serviceSource = compile('services/splitReviews.ts');
const viewSource = compile('components/SplitReview.tsx');
function client(rpc) {
  const service = {};
  runInNewContext(serviceSource, { exports: service, require: () => ({ supabase: { rpc } }) });
  return service;
}
const service = client();
const view = {};
runInNewContext(viewSource, {
  exports: view, require: name => name === '../services/splitReviews' ? service : require(name),
});
const rows = [
  { user_id: 'a', display_name: 'Alex', original: 15.60, proposed: 10.40, added: false, paid: null },
  { user_id: 'b', display_name: 'Bea', original: 15.60, proposed: 10.40, added: false, paid: null },
  { user_id: 'c', display_name: 'Chris', original: 0, proposed: 10.40, added: true, paid: null },
];
const proposal = { id: 'review', rows, status: 'pending', reason: null, approvals: 1, required_approvals: 2, can_vote: true };
const render = (review, isCaptain = false) => renderToStaticMarkup(
  createElement(view.SplitReviewDetails, { review, isCaptain, disabled: false }),
);

test('reviewers see the proposal, independent quorum and explicitly conditional balances', () => {
  const html = render(proposal);
  assert.match(html, /Chris/);
  assert.match(html, /1 of 2 independent approvals/);
  assert.match(html, /If approved after original payouts, \$5\.20 to return/);
  assert.match(html, /If approved after original payouts, \$10\.40 to receive/);
  assert.match(html, /Approve split/);
  assert.match(html, /Dispute split/);
  assert.doesNotMatch(html, /Edit amount|Mark settled|Settled/);
  assert.doesNotMatch(render({ ...proposal, can_vote: false }), /Approve split|Dispute split/);
  assert.doesNotMatch(render(proposal, true), /Approve split|Dispute split/);
});

test('manual review keeps the split frozen, including missing records and no independent recipients', () => {
  for (const reason of ['dispute', 'no_reviewers', 'unverified', 'changed']) {
    const html = render({ ...proposal, status: 'manual_review', reason, rows: [
      { ...rows[2], original: null, proposed: null },
    ] }, true);
    assert.match(html, /Shares are frozen/);
    assert.match(html, /Unknown/);
    assert.doesNotMatch(html, /Approve split|Dispute split|Edit amount|Mark settled|Nothing paid yet|\$0\.00/);
  }
});

test('only the captain initializes unknown payouts or updates approved net amounts', () => {
  const approved = { ...proposal, status: 'approved', approvals: 2, can_vote: false };
  const unknown = render(approved, true);
  assert.match(unknown, /Original shares paid/);
  assert.match(unknown, /Nothing paid yet/);
  assert.doesNotMatch(render(approved), /Original shares paid|Nothing paid yet|Mark settled|Edit amount/);
  const partial = render({ ...approved, rows: rows.map((row, i) => ({ ...row, paid: [15.6, 10.4, 1.25][i] })) }, true);
  assert.doesNotMatch(partial, /Original shares paid|Nothing paid yet|If original/);
  assert.match(partial, /\$5\.20 to return/);
  assert.match(partial, /\$9\.15 to receive/);
  assert.match(partial, />Settled</);
  assert.equal(partial.match(/Mark settled/g).length, 2);
  assert.equal(partial.match(/Edit amount/g).length, 3);
});

test('net payout entry uses whole cents and the entire drawing total, preserving unknown versus zero', () => {
  assert.equal(service.remainingCents(rows[1]), null);
  assert.equal(service.remainingCents({ ...rows[1], paid: 0 }), 1040);
  assert.equal(service.remainingCents({ ...rows[1], paid: 10.41 }), -1);
  assert.equal(service.parseNetPayout('.01', rows), 0.01);
  assert.equal(service.parseNetPayout('0', rows), 0);
  assert.equal(service.parseNetPayout('31.20', rows), 31.2);
  for (const value of ['31.21', '1.004', '-1', '', '   ', '1e1', 'Infinity', '10,40']) {
    assert.equal(service.parseNetPayout(value, rows), null);
  }
  assert.equal(service.parseNetPayout('0', [{ ...rows[0], proposed: null }]), null);
});

test('the RPC receives the exact pool, draw, vote and last known payout for optimistic concurrency', async () => {
  const calls = [];
  const api = client(async (name, args) => {
    calls.push([name, { ...args }]);
    return { data: name === 'get_split_reviews' ? [proposal] : name === 'vote_split_review' ? 'approved' : true };
  });
  assert.equal((await api.getSplitReviews('pool', '2026-12-12')).data[0], proposal);
  assert.equal((await api.voteSplitReview('review', true)).data, 'approved');
  assert.equal(await api.initializeSplitPayouts('review', false), null);
  assert.equal(await api.recordSplitPayout('review', rows[0], 5), null);
  assert.equal(await api.recordSplitPayout('review', { ...rows[0], paid: 0 }, 8), null);
  assert.deepEqual(calls, [
    ['get_split_reviews', { p_pool_id: 'pool', p_draw_date: '2026-12-12' }],
    ['vote_split_review', { p_review_id: 'review', p_approve: true }],
    ['initialize_split_payouts', { p_review_id: 'review', p_original_paid: false }],
    ['record_split_payout', { p_review_id: 'review', p_user_id: 'a', p_paid_amount: 5, p_expected_paid: null }],
    ['record_split_payout', { p_review_id: 'review', p_user_id: 'a', p_paid_amount: 8, p_expected_paid: 0 }],
  ]);
});

test('conflicts, permission failures and uncertain responses do not report false success or leak raw errors', async () => {
  for (const [code, message] of [
    ['42501', /access/], ['23505', /already voted/], ['22023', /amount/], ['40001', /changed/],
  ]) {
    const api = client(async () => ({ error: { code, message: 'database internals' } }));
    const { error } = await api.voteSplitReview('review', false);
    assert.match(error, message);
    assert.doesNotMatch(error, /database internals/);
  }
  const invalid = client(async () => ({ data: false }));
  assert.ok((await invalid.getSplitReviews('pool', '2026-12-12')).error);
  assert.ok((await invalid.voteSplitReview('review', true)).error);
  assert.ok(await invalid.initializeSplitPayouts('review', true));
  const network = client(async () => { throw new Error('offline'); });
  assert.ok(await network.recordSplitPayout('review', rows[0], 1));
});
