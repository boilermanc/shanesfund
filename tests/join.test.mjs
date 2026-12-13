import assert from 'node:assert/strict';
import test from 'node:test';
import { adjacentDraw, buildLedger, canSubmitClaim, ledgerDraw, paymentSubmission } from '../utils/contributionLedger.ts';
import { joinInviteUrl, parseJoinCode } from '../utils/joinInvite.ts';
import { decodeQrFrame, drawInviteQr, scanInvite } from '../utils/inviteQr.ts';
import { getNextDrawDateKey } from '../utils/drawSchedule.ts';

const origin = 'https://pool.example';

test('invite links and pasted codes lead to the same pool preview', () => {
  const link = joinInviteUrl(' abc-123 ', origin);
  assert.equal(link, origin + '/#join=ABC-123');
  assert.equal(parseJoinCode(link, origin), 'ABC-123');
  assert.equal(parseJoinCode(' abc-123 ', origin), 'ABC-123');
  assert.equal(parseJoinCode('https://elsewhere.example/#join=ABC-123', origin), null);
  assert.equal(parseJoinCode(origin + '/#join=x%26bad', origin), null);
  assert.equal(parseJoinCode(origin + '/#pricing', origin), null);
});

// A small in-memory canvas exercises the actual encoder and decoder.
function makeCanvas() {
  const canvas = {
    getContext() {
      canvas.data = new Uint8ClampedArray(canvas.width * canvas.height * 4);
      return {
        fillRect(x, y, width, height) {
          for (let i = 0; i < height; i++) {
            const start = ((y + i) * canvas.width + x) * 4;
            canvas.data.fill(this.fillStyle === '#fff' ? 255 : 0, start, start + width * 4);
          }
        },
      };
    },
  };
  return canvas;
}

test('a rendered invite QR decodes to a valid link and a blank frame keeps scanning', () => {
  const canvas = makeCanvas();
  drawInviteQr(canvas, joinInviteUrl('POOL-0123', origin));
  assert.equal(parseJoinCode(decodeQrFrame(canvas), origin), 'POOL-0123');
  canvas.data.fill(255);
  assert.equal(decodeQrFrame(canvas), null);
});

test('a camera grant after the join dialog closed stops every track', async t => {
  const browser = { window: globalThis, document: { createElement: makeCanvas } };
  for (const [name, value] of Object.entries(browser)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }
  const { promise, resolve } = Promise.withResolvers();
  const previous = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: () => promise } });
  t.after(() => previous ? Object.defineProperty(navigator, 'mediaDevices', previous) : delete navigator.mediaDevices);
  const video = { srcObject: null, play: t.mock.fn() };
  const callbacks = t.mock.fn();
  const close = scanInvite(video, callbacks, callbacks);
  close();
  const stop = t.mock.fn();
  resolve({ getTracks: () => [{ stop }, { stop }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(stop.mock.callCount(), 2);
  assert.equal(video.srcObject, null);
  assert.equal(video.play.mock.callCount(), 0);
  assert.equal(callbacks.mock.callCount(), 0);

  navigator.mediaDevices.getUserMedia = async () => { throw new Error('Denied'); };
  scanInvite(video, callbacks, callbacks);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(callbacks.mock.callCount(), 1);
});

test('contribution dates include Monday Powerball and Tuesday Mega Millions after a Sunday join', () => {
  const sunday = new Date('2026-12-13T17:00:00Z');
  assert.equal(getNextDrawDateKey('powerball', sunday), '2026-12-14');
  assert.equal(getNextDrawDateKey('mega_millions', sunday), '2026-12-15');
  assert.equal(adjacentDraw('mega_millions', '2026-12-15', -1), '2026-12-11');
  assert.equal(adjacentDraw('powerball', '2026-12-12', 1), '2026-12-14');
});

test('the ledger counts actual confirmed amounts and keeps each pending claim reviewable', () => {
  const members = [{ user_id: 'a' }, { user_id: 'b' }, { user_id: 'c' }];
  const claims = [
    { id: '1', user_id: 'a', amount: 7.25, status: 'confirmed' },
    { id: '2', user_id: 'b', amount: 5, status: 'rejected' },
    { id: '3', user_id: 'b', amount: 8, status: 'pending' },
    { id: '4', user_id: 'former', amount: 6, status: 'pending' },
  ].map(claim => ({ ...claim, amount_due: claim.amount, draw_date: '2026-12-14', submitted_at: '2026-12-14T12:00:00Z' }));
  const ledger = buildLedger(members, claims, 10, 'powerball');
  assert.equal(ledger.totalConfirmed, 7.25);
  assert.equal(ledger.totalPending, 14);
  assert.equal(ledger.pendingCount, 2);
  assert.deepEqual(ledger.rows.filter(row => row.status === 'unpaid').map(row => row.userId), ['c']);
  claims[2].status = 'confirmed';
  claims[3].status = 'rejected';
  const reviewed = buildLedger(members, claims, 10, 'powerball');
  assert.equal(reviewed.totalConfirmed, 15.25);
  assert.equal(reviewed.pendingCount, 0);
  const history = buildLedger(members, claims, 10, 'powerball', false);
  assert.equal(history.rows.length, 4);
  assert.equal(history.rows.some(row => row.status === 'unpaid'), false);
});

test('only full, on-time claims block the split, while older invalid claims remain visible for rejection', () => {
  const pending = {
    user_id: 'member', status: 'pending', amount: 10, amount_due: null,
    draw_date: '2026-12-14', created_at: '2026-12-15T03:58:59Z',
  };
  const claims = [
    { ...pending, id: 'legacy' },
    { ...pending, id: 'old-rate', amount: 8, amount_due: 8 },
    { ...pending, id: 'under', amount: 8 },
    { ...pending, id: 'over', amount: 11 },
    { ...pending, id: 'zero', amount: 0, amount_due: 0 },
    { ...pending, id: 'late', submitted_at: '2026-12-15T03:59:00Z' },
    { ...pending, id: 'unknown', created_at: null },
    { ...pending, id: 'rate-change', amount_due: 12 },
  ];
  const { rows, totalPending, pendingCount } = buildLedger([], claims, 10, 'powerball', false);
  assert.equal(rows.length, claims.length);
  assert.equal(totalPending, 18);
  assert.equal(pendingCount, 2);
  assert.deepEqual(rows.filter(row => row.submission.canConfirm).map(row => row.contributionId), ['legacy', 'old-rate']);
});

test('a captain can review a past draw but payment submission stays on the next open draw', () => {
  const game = 'powerball';
  const before = new Date('2026-12-15T03:58:59.999Z');
  const cutoff = new Date('2026-12-15T03:59:00.000Z');
  const day = '2026-12-14';
  const rejected = { user_id: 'captain', status: 'rejected', draw_date: day };
  assert.equal(ledgerDraw(game, day, cutoff), day);
  assert.equal(ledgerDraw(game, '2026-12-15', cutoff), '2026-12-16');
  assert.equal(ledgerDraw(game, '2027-02-01', cutoff), '2026-12-16');
  assert.equal(canSubmitClaim(game, day, 'captain', [], before), true);
  assert.equal(canSubmitClaim(game, day, 'captain', [rejected], before), true);
  for (const status of ['pending', 'confirmed']) {
    assert.equal(canSubmitClaim(game, day, 'captain', [rejected, { ...rejected, status }], before), false);
  }
  assert.equal(canSubmitClaim(game, day, 'captain', [rejected], cutoff), false);
  assert.equal(canSubmitClaim(game, '2026-12-16', 'captain', [], before), false);
});

test('review uses the server submission time, with a legacy fallback and Eastern daylight saving time', () => {
  const claim = {
    amount: 10, draw_date: '2026-07-07', submitted_at: '2026-07-08T02:59:59Z',
    created_at: '2026-07-08T03:01:00Z', confirmed_at: '2026-07-09T10:00:00Z',
  };
  const submission = paymentSubmission('mega_millions', claim, 10);
  assert.equal(submission.onTime, true);
  assert.match(submission.label, /Jul 7, 2026.*10:59:59 PM ET/);
  for (const submitted_at of [null, 'invalid', '2026-07-08T03:00:00Z', '2026-07-08T03:00:01Z']) {
    assert.equal(paymentSubmission('mega_millions', { ...claim, submitted_at }, 10).onTime, false);
  }
  const legacy = { ...claim, submitted_at: null, created_at: '2026-07-08T02:59:50Z' };
  assert.equal(paymentSubmission('mega_millions', legacy, 10).onTime, true);
  assert.equal(paymentSubmission('powerball', legacy, 10).onTime, false);
});
