import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, Scale } from 'lucide-react';
import type { SplitReviewRecord } from '../types/database';
import {
  getSplitReviews, initializeSplitPayouts, parseNetPayout, recordSplitPayout,
  remainingCents, voteSplitReview,
} from '../services/splitReviews';

type Row = SplitReviewRecord['rows'][number];
type Action = 'approve' | 'dispute' | 'original' | 'none' | { row: Row; amount: number };
interface Props {
  poolId: string;
  drawDate: string;
  isCaptain: boolean;
  busy?: boolean;
  onBusy?: (saving: boolean) => void;
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const eastern = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'medium',
});
const money = (amount: number | null) => amount == null ? 'Unknown' : usd.format(amount);
const heading = {
  pending: 'Proposed split', approved: 'Adjusted split', manual_review: 'Manual review needed', superseded: 'Replaced proposal',
};
const reasons = {
  dispute: 'A reviewer disputed this split.',
  no_reviewers: 'No independent recipient can review this split.',
  unverified: 'The original shares could not be verified.',
  changed: 'The payment or split records changed.',
};
const button = 'min-h-11 rounded-xl px-3 py-2 font-bold disabled:opacity-50';
const primary = button + ' bg-[#006D77] text-white';
const secondary = button + ' bg-[#EDF6F9] text-[#006D77]';

function recipient(row: Row, rows: Row[]) {
  const name = row.display_name?.trim();
  const duplicate = !name || rows.some(other => other.user_id !== row.user_id && other.display_name?.trim() === name);
  return (name || 'Member') + (duplicate ? ' · ' + row.user_id.slice(-6) : '');
}

function balance(row: Row, approved: boolean) {
  const unknown = row.paid == null;
  const cents = remainingCents(row, unknown);
  if (cents == null) return 'Balance unavailable';
  if (!unknown && approved && cents === 0) return 'Settled';
  const change = cents === 0 ? 'no change' : money(Math.abs(cents) / 100) + (cents > 0 ? ' to receive' : ' to return');
  if (unknown) return (approved ? 'If original shares were paid, ' : 'If approved after original payouts, ') + change;
  return approved ? change : 'If approved, ' + change;
}

function PayoutEditor({ row, rows, name, settle, onSave, onCancel }: {
  row: Row; rows: Row[]; name: string; settle: boolean;
  onSave: (amount: number) => void; onCancel: () => void;
}) {
  const [input, setInput] = useState(() => (settle ? row.proposed : row.paid)?.toFixed(2) ?? '');
  const amount = parseNetPayout(input, rows);
  return (
    <form className="mt-3 space-y-2" onSubmit={event => {
      event.preventDefault();
      if (amount !== null && amount !== row.paid) onSave(amount);
    }}>
      <label className="block font-bold">
        Net amount received by {name} (USD)
        <input autoFocus required inputMode="decimal" autoComplete="off" value={input}
          onChange={event => setInput(event.target.value)}
          className="mt-1 min-h-11 w-full rounded-xl border border-[#006D77] bg-white px-3 text-base" />
      </label>
      <p className="text-xs">Enter the total actually received outside the app, minus any money returned. Include prior payouts.</p>
      {amount === null && input && <p role="alert" className="text-red-800">Enter zero or more, up to the draw total, with at most two decimal places.</p>}
      <div className="flex flex-wrap gap-2">
        <button className={primary} type="submit" disabled={amount === null || amount === row.paid}>Save amount</button>
        <button className={secondary} type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

const confirmations = {
  approve: ['Confirm approval', 'I verified each on-time payment and this breakdown. My approval is final and may update everyone’s shares.'],
  dispute: ['Confirm dispute', 'This stops the proposal for manual review. Existing shares will stay in place.'],
  original: ['Confirm original payouts', 'I verified that everyone received exactly their original share. Newly added recipients received zero.'],
  none: ['Confirm zero payouts', 'I verified that nobody has received any winnings for this draw.'],
};

export function SplitReviewDetails({ review, isCaptain, disabled, onAction }: {
  review: SplitReviewRecord; isCaptain: boolean; disabled: boolean; onAction: (action: Action) => void;
}) {
  const [choice, setChoice] = useState<keyof typeof confirmations | null>(null);
  const [editing, setEditing] = useState<{ id: string; settle: boolean } | null>(null);
  const { status, reason, rows } = review;
  const approved = status === 'approved';
  const pending = status === 'pending';
  const complete = rows.length > 0 && rows.every(row => row.proposed != null && row.original != null);
  const canRecord = approved && isCaptain && complete;
  const initialize = canRecord && rows.every(row => row.paid == null);
  const canVote = pending && review.can_vote && !isCaptain && complete;
  const added = rows.filter(row => row.added).map(row => recipient(row, rows));
  const panel = useRef<HTMLFieldSetElement>(null);
  const cancel = () => {
    setChoice(null);
    setEditing(null);
    panel.current?.focus();
  };
  return (
    <fieldset ref={panel} tabIndex={-1} aria-label={heading[status]} disabled={disabled} className="min-w-0 space-y-3 break-words">
      <div className="rounded-xl bg-[#EDF6F9] p-3">
        <h4 className="font-black">{heading[status]}</h4>
        {!!added.length && <p>Missed payments from <strong>{added.join(', ')}</strong></p>}
        {(pending || approved) && (
          <p className="mt-1 font-semibold">{review.approvals} of {review.required_approvals} independent {review.required_approvals === 1 ? 'approval' : 'approvals'}</p>
        )}
        {pending && <p className="mt-1">Shares stay unchanged until enough original recipients approve. The captain and newly added members cannot vote.</p>}
        {status === 'manual_review' && (
          <p>{reason && reasons[reason]} Shares are frozen. Check the payment evidence and original split with your pool before settling.</p>
        )}
        {approved && <p className="mt-1">Your group handles payments and returns outside the app. The captain records the totals here.</p>}
      </div>

      {initialize && !editing && !choice && (
        <div>
          <p className="mb-2">What has already been paid? For partial payouts, edit each person’s amount below.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondary} onClick={() => setChoice('original')}>Original shares paid</button>
            <button type="button" className={secondary} onClick={() => setChoice('none')}>Nothing paid yet</button>
          </div>
        </div>
      )}

      {initialize && choice && <Confirmation choice={choice} onAction={onAction} onCancel={cancel} />}
      {!rows.length && <p>No verified breakdown is available for this draw.</p>}
      <ul className="divide-y divide-[#83C5BE]/50">
        {rows.map(row => {
          const name = recipient(row, rows);
          return (
            <li key={row.user_id} className="py-3">
              <p className="font-black">{name}{row.added && <span className="ml-2 rounded-lg bg-[#FFDDD2] px-2 py-1 text-xs">{approved ? 'Added' : 'Missed entry'}</span>}</p>
              {row.receipt && (
                <div className="mt-2 text-xs leading-relaxed">
                  <p>{money(row.receipt.amount)} received {eastern.format(new Date(row.receipt.received_at))} ET</p>
                  <p>Logged {eastern.format(new Date(row.receipt.recorded_at))} ET</p>
                </div>
              )}
              <dl className="mt-2 grid grid-cols-2 gap-2 text-xs tabular-nums sm:grid-cols-3">
                <div><dt>Original</dt><dd className="font-bold">{money(row.original)}</dd></div>
                <div><dt>{approved ? 'Adjusted' : 'Proposed'}</dt><dd className="font-bold">{money(row.proposed)}</dd></div>
                <div><dt>Net paid</dt><dd className="font-bold">{money(row.paid)}</dd></div>
              </dl>
              {(pending || approved) && <p className="mt-2 font-bold text-[#006D77]">{balance(row, approved)}</p>}
              {canRecord && !choice && !editing && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className={secondary} onClick={() => setEditing({ id: row.user_id, settle: false })}>
                    Edit amount<span className="sr-only"> for {name}</span>
                  </button>
                  {remainingCents(row) !== 0 && (
                    <button type="button" className={secondary} onClick={() => setEditing({ id: row.user_id, settle: true })}>
                      Mark settled<span className="sr-only"> for {name}</span>
                    </button>
                  )}
                </div>
              )}
              {canRecord && editing?.id === row.user_id && (
                <PayoutEditor row={row} rows={rows} name={name} settle={editing.settle}
                  onSave={amount => onAction({ row, amount })} onCancel={cancel} />
              )}
            </li>
          );
        })}
      </ul>
      {canVote && (choice
        ? <Confirmation choice={choice} onAction={onAction} onCancel={cancel} />
        : <div className="flex flex-wrap gap-2">
            <button type="button" className={primary} onClick={() => setChoice('approve')}>Approve split</button>
            <button type="button" className={button + ' bg-red-50 text-red-800'} onClick={() => setChoice('dispute')}>Dispute split</button>
          </div>)}
    </fieldset>
  );
}

function Confirmation({ choice, onAction, onCancel }: {
  choice: keyof typeof confirmations; onAction: (action: Action) => void; onCancel: () => void;
}) {
  const [label, message] = confirmations[choice];
  const prompt = useRef<HTMLParagraphElement>(null);
  useEffect(() => { prompt.current?.focus(); }, []);
  return (
    <div className="rounded-xl bg-[#FFDDD2] p-3">
      <p tabIndex={-1} ref={prompt}>{message}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className={primary} onClick={() => onAction(choice)}>{label}</button>
        <button type="button" className={secondary} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

export default function SplitReview(props: Props) {
  return <DrawReview key={props.poolId + props.drawDate} {...props} />;
}

function DrawReview({ poolId, drawDate, isCaptain, busy, onBusy }: Props) {
  const [reviews, setReviews] = useState<SplitReviewRecord[]>([]);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const response = useRef<HTMLParagraphElement>(null);
  const [latest, ...history] = reviews;
  const disabled = !!busy || loading || saving;

  useEffect(() => {
    let cancelled = false;
    getSplitReviews(poolId, drawDate).then(result => {
      if (cancelled) return;
      setReviews(result.data ?? []);
      if (result.error) setError(result.error);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [poolId, drawDate, revision]);

  useEffect(() => {
    if (revision && !loading) response.current?.focus();
  }, [revision, loading]);

  const refresh = () => {
    setLoading(true);
    setRevision(value => value + 1);
  };

  const perform = async (action: Action) => {
    if (disabled || !latest) return;
    onBusy?.(true);
    setSaving(true);
    setError('');
    setNotice('');
    let failure: string | null;
    let message: string;
    if (typeof action === 'object') {
      failure = await recordSplitPayout(latest.id, action.row, action.amount);
      message = 'Recorded ' + money(action.amount) + ' net paid to ' + recipient(action.row, latest.rows) + '.';
    } else if (action === 'original' || action === 'none') {
      failure = await initializeSplitPayouts(latest.id, action === 'original');
      message = 'Recorded the starting payouts for this draw.';
    } else {
      const result = await voteSplitReview(latest.id, action === 'approve');
      failure = result.error;
      message = result.data === 'approved' ? 'Split approved. The adjusted shares are now in effect.'
        : result.data === 'manual_review' ? 'The split is frozen for manual review.' : 'Approval recorded.';
    }
    if (failure) setError(failure);
    else setNotice(message);
    setSaving(false);
    onBusy?.(false);
    refresh();
  };

  if (!latest && !error && !notice) return null;
  return (
    <section aria-label="Split review" className="mb-5 space-y-3 rounded-2xl bg-white p-4 text-sm leading-relaxed text-[#004B53]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-base font-black"><Scale size={18} aria-hidden="true" /> Split review</h3>
        <button type="button" disabled={disabled} className="flex min-h-11 items-center gap-2 font-bold text-[#006D77]"
          onClick={() => { setError(''); setNotice(''); refresh(); }}>
          <RefreshCw aria-hidden="true" size={15} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>
      {notice && error && <p role="status" className="font-bold">{notice}</p>}
      <p ref={response} tabIndex={-1} role={error ? 'alert' : 'status'}
        className={error ? 'font-bold text-red-800' : notice || saving ? 'font-bold' : 'sr-only'}>
        {error || notice || (saving ? 'Saving…' : loading ? 'Refreshing…' : 'Split review updated.')}
      </p>
      {latest && <SplitReviewDetails key={revision} review={latest} isCaptain={isCaptain} disabled={disabled} onAction={perform} />}
      {history.length > 0 && (
        <details>
          <summary className="cursor-pointer py-3 font-bold">Previous reviews ({history.length})</summary>
          {history.map(review => (
            <div key={review.id} className="mt-2 rounded-xl bg-[#EDF6F9] p-3 text-xs">
              <p className="font-bold">{heading[review.status]} · {new Date(review.created_at).toLocaleString('en-US', { timeZone: 'America/New_York' })} ET</p>
              {review.rows.map(row => (
                <p key={row.user_id} className="mt-1 break-words">{recipient(row, review.rows)} · {money(row.original)} to {money(row.proposed)}</p>
              ))}
            </div>
          ))}
        </details>
      )}
    </section>
  );
}
