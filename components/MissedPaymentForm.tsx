import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { getDrawPaymentMembers, recordMissedPayment, type DrawPaymentMember } from '../services/pools';
import type { DisplayPool } from '../types/database';
import { verifyReceiptTime } from '../utils/contributionLedger';
import { getDrawSchedule, getEasternDateKey } from '../utils/drawSchedule';

interface Props {
  pool: DisplayPool;
  drawDate: string;
  drawLabel: string;
  busy: boolean;
  onSaving: (saving: boolean) => void;
  onSaved: (message: string) => void;
}

const field = 'mt-1 block min-h-11 w-full min-w-0 rounded-xl border border-[#83C5BE] bg-white px-3 py-2 text-base font-medium focus:outline-[#006D77]';
const empty = { userId: '', date: '', time: '', occurrence: '', method: '', note: '' };

export default function MissedPaymentForm({ pool, drawDate, drawLabel, busy, onSaving, onSaved }: Props) {
  const [open, setOpen] = useState(false);
  const [members, setMembers] = useState<DrawPaymentMember[] | null>(null);
  const [values, setValues] = useState(empty);
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState('');
  const errorRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getDrawPaymentMembers(pool.id, drawDate).then(result => {
      if (cancelled) return;
      if (result.error) setError(result.error);
      else setMembers(result.data);
    });
    return () => { cancelled = true; };
  }, [open, pool.id, drawDate]);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const member = members?.find(item => item.user_id === values.userId);
  const name = (item: DrawPaymentMember) => {
    const label = item.display_name?.trim() || 'Member';
    const duplicate = members?.some(other => other.user_id !== item.user_id && other.display_name?.trim() === label);
    return label + (!item.display_name?.trim() || duplicate ? ' · ' + item.user_id.slice(-6) : '') +
      (item.user_id === pool.captain_id ? ' (you)' : '');
  };
  const amount = member ? '$' + Number(member.amount_due).toFixed(2) : '';
  const receipt = verifyReceiptTime(pool.game_type, drawDate, values.date, values.time, values.occurrence);

  const edit = (next: Partial<typeof empty>) => {
    setValues(previous => ({ ...previous, ...next }));
    setVerified(false);
    setError('');
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !member) return;
    const validation = verifyReceiptTime(pool.game_type, drawDate, values.date, values.time, values.occurrence);
    if (!validation.paidAt) return setError(validation.error);
    if (!values.method || !values.note.trim() || !verified) {
      setError('Choose a payment method, explain how you verified it and confirm the payment.');
      return;
    }
    onSaving(true);
    setError('');
    const result = await recordMissedPayment({
      p_pool_id: pool.id, p_draw_date: drawDate, p_user_id: member.user_id,
      p_paid_at: validation.paidAt, p_method: values.method,
      p_verification: values.note.trim(), p_expected_amount: member.amount_due,
    });
    onSaving(false);
    if (result.error || !result.data) return setError(result.error || 'Check the ledger before retrying.');
    setOpen(false);
    setMembers(null);
    edit(empty);
    onSaved(`Recorded ${amount} from ${name(member)} for ${drawLabel}. Everyone in the pool was notified.` +
      (result.data === 'review_required' ? ' See Split review for the proposed changes to finalized shares.' : ''));
  };

  return (
    <section className="mb-6 rounded-2xl bg-white p-4 text-sm text-[#004B53]">
      <button
        type="button"
        disabled={busy}
        aria-expanded={open}
        onClick={() => { setMembers(null); edit(empty); setOpen(!open); }}
        className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl bg-[#EDF6F9] px-4 font-bold text-[#006D77]"
      >
        Record missed payment
        <ChevronDown size={18} aria-hidden="true" className={open ? 'rotate-180' : ''} />
      </button>
      {open && (
        <>
          {!members && !error && <p className="mt-3" role="status">Checking eligible members…</p>}
          {members?.length === 0 && <p className="mt-3" role="status">No eligible members without a pending or confirmed payment for this draw.</p>}
          {!!members?.length && (
            <form onSubmit={save} className="mt-4" aria-label="Missed payment">
              <fieldset disabled={busy} className="min-w-0 space-y-4">
                <p>Use this only if the pool received the full payment before {getDrawSchedule(pool.game_type).cutoffTime} on {drawLabel} and the member missed recording it.</p>
                <label className="block font-bold">
                  Member
                  <select required className={field} value={values.userId} onChange={e => edit({ ...empty, userId: e.target.value })}>
                    <option value="">Choose a member</option>
                    {members.map(item => <option key={item.user_id} value={item.user_id}>{name(item)}</option>)}
                  </select>
                </label>
                {member && <p className="font-bold" role="status">Full contribution for this draw · {amount}</p>}
                <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                  <label className="min-w-0 font-bold">
                    Payment date (Eastern)
                    <input required type="date" className={field} value={values.date}
                      max={[getEasternDateKey(), drawDate].sort()[0]}
                      onChange={e => edit({ date: e.target.value, occurrence: '' })} />
                  </label>
                  <label className="min-w-0 font-bold">
                    Payment time (Eastern)
                    <input required type="time" step="1" className={field} value={values.time}
                      onChange={e => edit({ time: e.target.value, occurrence: '' })} />
                  </label>
                </div>
                {receipt.repeated && (
                  <label className="block font-bold">
                    Which occurrence of this hour?
                    <select required className={field} value={values.occurrence} onChange={e => edit({ occurrence: e.target.value })}>
                      <option value="">Select Eastern time</option>
                      <option value="EDT">First occurrence (EDT)</option>
                      <option value="EST">Second occurrence (EST)</option>
                    </select>
                  </label>
                )}
                <label className="block font-bold">
                  Payment method
                  <select required className={field} value={values.method} onChange={e => edit({ method: e.target.value })}>
                    <option value="">Choose a method</option>
                    <option value="cash">Cash</option>
                    <option value="bank_transfer">Bank transfer</option>
                    <option value="payment_app">Payment app</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <label className="block font-bold">
                  How did you verify payment?
                  <textarea required className={field} rows={2} maxLength={500} value={values.note}
                    aria-describedby="verification-help" onChange={e => edit({ note: e.target.value })} />
                </label>
                <p id="verification-help" className="text-xs leading-relaxed">Briefly describe what you checked, such as a dated receipt. Leave out bank details, account numbers and transaction IDs.</p>
                <p>Everyone in the pool will be notified. Changing finalized shares requires independent review. Adding another missed payment restarts any pending approvals.</p>
                <label className="flex items-start gap-3 font-bold">
                  <input required type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[#006D77]" disabled={!member}
                    checked={verified} onChange={e => setVerified(e.target.checked)} />
                  {member
                    ? `I verified the pool received ${amount} in full from ${name(member)} at the time entered for the ${drawLabel} draw.`
                    : 'Choose a member to verify this payment.'}
                </label>
                <button className="min-h-11 w-full rounded-xl bg-[#006D77] px-3 py-3 font-bold text-white disabled:opacity-50"
                  type="submit" disabled={!verified || !member || busy}>
                  {busy ? 'Saving…' : 'Save missed payment'}
                </button>
              </fieldset>
            </form>
          )}
          {error && <p ref={errorRef} tabIndex={-1} role="alert" className="mt-3 rounded-xl bg-red-50 p-3 font-semibold text-red-800">{error}</p>}
        </>
      )}
    </section>
  );
}
