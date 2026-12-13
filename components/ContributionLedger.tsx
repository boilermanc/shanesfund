import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Check, AlertCircle, ArrowLeft, Bell, Loader2, Clock } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { DisplayPool, ContributionWithUser, PoolMemberWithUser } from '../types/database';
import { getPoolContributions, getPoolMembers, createContribution, confirmContribution, rejectContribution } from '../services/pools';
import { useStore } from '../store/useStore';
import FocusTrap from './FocusTrap';
import MissedPaymentForm from './MissedPaymentForm';
import SplitReview from './SplitReview';
import { adjacentDraw, buildLedger, canSubmitClaim, ledgerDraw } from '../utils/contributionLedger';
import { getDrawInstant, getDrawSchedule, getNextDrawDateKey, formatDrawDate } from '../utils/drawSchedule';

interface ContributionLedgerProps {
  pool: DisplayPool;
  onClose: () => void;
  initialDrawDate?: string;
}

type MemberStatus = 'confirmed' | 'pending' | 'rejected' | 'unpaid';

const ContributionLedger: React.FC<ContributionLedgerProps> = ({ pool, onClose, initialDrawDate }) => {
  const user = useStore((s) => s.user);
  const [contributions, setContributions] = useState<ContributionWithUser[]>([]);
  const [members, setMembers] = useState<PoolMemberWithUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [actionError, setActionError] = useState('');
  const [reminderCount, setReminderCount] = useState<number | null>(null);
  const [correctionMessage, setCorrectionMessage] = useState('');
  const correctionNotice = React.useRef<HTMLParagraphElement>(null);
  const [reload, setReload] = useState(0);
  const [drawDate, setDrawDate] = useState(() => ledgerDraw(pool.game_type, initialDrawDate));
  const [currentDraw, setCurrentDraw] = useState(() => getNextDrawDateKey(pool.game_type));
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [updatedId, setUpdatedId] = useState<string | null>(null);
  const updatedPayment = React.useRef<HTMLParagraphElement>(null);
  const isCaptain = user?.id === pool.captain_id;
  const cutoff = getDrawSchedule(pool.game_type).cutoffTime;
  const drawLabel = formatDrawDate(new Date(drawDate + 'T00:00:00Z')) + ', ' + drawDate.slice(0, 4);

  useEffect(() => {
    if (correctionMessage) correctionNotice.current?.focus();
  }, [correctionMessage]);

  // A successful action removes its button. Keep keyboard navigation in the
  // ledger and announce the resulting status without interrupting another task.
  useEffect(() => {
    if (updatedId && document.activeElement === document.body) {
      updatedPayment.current?.focus();
    }
  }, [updatedId, contributions]);

  // Leave the selected draw in view at cutoff so a payment never silently rolls
  // into another drawing. Captains can still resolve outstanding claims.
  useEffect(() => {
    const update = () => setCurrentDraw(getNextDrawDateKey(pool.game_type));
    const remaining = getDrawInstant(pool.game_type, currentDraw).getTime() - Date.now();
    const timer = window.setTimeout(update, Math.max(0, remaining) + 10);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [pool.game_type, currentDraw]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setLoadError(false);
      const [claims, roster] = await Promise.all([
        getPoolContributions(pool.id, drawDate),
        getPoolMembers(pool.id),
      ]);
      if (cancelled) return;
      if (claims.error || roster.error || !claims.data || !roster.data) {
        setLoadError(true);
      } else {
        setContributions(claims.data);
        setMembers(roster.data);
      }
      setLoading(false);
    };
    void load();
    return () => { cancelled = true; };
  }, [pool.id, drawDate, reload]);

  const isCurrent = currentDraw === drawDate && pool.status === 'active';
  const { rows: memberRows, totalConfirmed, totalPending, pendingCount } =
    buildLedger(members, contributions, pool.contribution_amount, pool.game_type, isCurrent);
  const totalNeeded = members.length * pool.contribution_amount;
  const progressPercent = totalNeeded > 0 ? Math.min(100, totalConfirmed / totalNeeded * 100) : 0;
  const canRecord = isCurrent && pool.contribution_amount > 0 && user &&
    members.some(member => member.user_id === user.id) &&
    canSubmitClaim(pool.game_type, drawDate, user.id, contributions);
  const canRemind = isCaptain && isCurrent && pool.contribution_amount > 0 &&
    memberRows.some(row => row.userId !== user.id && row.status === 'unpaid');

  const changeDraw = (direction: -1 | 1) => {
    setLoading(true);
    setActionError('');
    setReminderCount(null);
    setCorrectionMessage('');
    setReviewId(null);
    setUpdatedId(null);
    setDrawDate(adjacentDraw(pool.game_type, drawDate, direction));
  };

  const sendReminders = async () => {
    if (!canRemind || actionLoading) return;
    setActionLoading('reminders');
    setActionError('');
    setReminderCount(null);
    try {
      const { data, error } = await supabase.rpc('send_contribution_reminders', {
        p_pool_id: pool.id,
        p_draw_date: drawDate,
      });
      if (error?.code === '22023') {
        setActionError('The draw changed. Open the next draw to send reminders.');
      } else if (error?.code === '42501') {
        setActionError('Only the captain of an active pool can send reminders.');
      } else if (error || data == null || !Number.isInteger(data) || data < 0) {
        setActionError('Could not verify reminders. You can safely retry.');
      } else {
        setReminderCount(data);
      }
    } catch {
      setActionError('Could not verify reminders. You can safely retry.');
    } finally {
      setActionLoading(null);
    }
  };

  const recordPayment = async () => {
    if (!user?.id || !canRecord || actionLoading) return;
    const next = getNextDrawDateKey(pool.game_type);
    if (next !== drawDate) {
      setCurrentDraw(next);
      setActionError('This draw has closed. No payment was recorded.');
      return;
    }
    setActionLoading('record');
    setActionError('');
    const { data, error } = await createContribution(pool.id, user.id, pool.contribution_amount, drawDate, pool.game_type);
    if (error || !data) setActionError(error || 'Could not record your contribution. Refresh before trying again.');
    else {
      setContributions(prev => [{ ...data, users: null }, ...prev]);
      setUpdatedId(data.id);
    }
    setActionLoading(null);
  };

  const review = async (id: string, confirm: boolean) => {
    if (!user?.id || !isCaptain || actionLoading) return;
    const row = memberRows.find(row => row.contributionId === id);
    if (row?.status !== 'pending' || (confirm && !row.submission?.canConfirm)) return;
    setActionLoading(id);
    setActionError('');
    const { data, error } = await (confirm ? confirmContribution : rejectContribution)(id, user.id);
    if (error || !data) {
      setActionError('Could not update this contribution. Refresh to see its latest status.');
    } else {
      setContributions(prev => prev.map(row => row.id === id ? { ...row, ...data } : row));
      setUpdatedId(id);
      setReviewId(null);
    }
    setActionLoading(null);
  };

  const statusBadge = (status: MemberStatus) => {
    switch (status) {
      case 'confirmed':
        return (
          <motion.div key="confirmed" initial={{ scale: 0 }} animate={{ scale: 1 }} className="bg-[#006D77] text-white p-1 sm:p-1.5 rounded-full">
            <Check size={14} strokeWidth={4} />
          </motion.div>
        );
      case 'pending':
        return (
          <motion.div key="pending" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="bg-[#FFDDD2] text-[#E29578] px-2 sm:px-3 py-1 rounded-full text-[8px] sm:text-[9px] font-black uppercase tracking-widest flex items-center gap-1">
            <Clock size={10} /> Pending
          </motion.div>
        );
      case 'rejected':
        return (
          <motion.div key="rejected" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="bg-red-100 text-red-500 px-2 sm:px-3 py-1 rounded-full text-[8px] sm:text-[9px] font-black uppercase tracking-widest">
            Rejected
          </motion.div>
        );
      case 'unpaid':
        return (
          <motion.div key="unpaid" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="bg-gray-100 text-gray-400 px-2 sm:px-3 py-1 rounded-full text-[8px] sm:text-[9px] font-black uppercase tracking-widest">
            Not Paid
          </motion.div>
        );
    }
  };

  return (
    <FocusTrap onClose={onClose}>
      <motion.div
        initial={{ opacity: 0, x: '100%' }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: '100%' }}
        transition={{ type: 'spring', damping: 25, stiffness: 200 }}
        className="fixed inset-0 z-[650] bg-[#EDF6F9] flex flex-col"
        role="dialog"
        aria-modal="true"
        aria-label="Contribution ledger"
      >
      <div className="w-full max-w-xl mx-auto flex flex-col flex-1 min-h-0">
      {/* Header */}
      <header className="px-4 sm:px-6 pb-4 sm:pb-6 flex items-center justify-between bg-white/40 backdrop-blur-md border-b border-[#FFDDD2] safe-area-top" style={{ paddingTop: 'max(2.5rem, calc(env(safe-area-inset-top, 0px) + 1rem))' }}>
        <button
          onClick={onClose}
          aria-label="Back to pool"
          className="p-2 sm:p-2.5 rounded-xl sm:rounded-2xl glass border border-white text-[#006D77] hover:bg-white transition-colors"
        >
          <ArrowLeft size={20} />
        </button>
        <div className="text-center">
          <p className="text-[9px] sm:text-[10px] font-black text-[#83C5BE] uppercase tracking-[0.15em] sm:tracking-[0.2em]">{pool.name}</p>
          <h2 className="text-base sm:text-lg font-black text-[#006D77] tracking-tight">
            Contribution ledger
          </h2>
        </div>
        <div className="w-9 sm:w-10" />
      </header>

      <main className="flex-1 overflow-y-auto px-4 sm:px-6 pt-6 sm:pt-8 pb-8">
        <div className="mb-5 flex items-center justify-between gap-2 text-[#006D77]">
          <button
            className="min-h-11 rounded-xl bg-white px-3 text-sm font-bold disabled:opacity-50"
            disabled={loading || !!actionLoading}
            onClick={() => changeDraw(-1)}
            aria-label="Previous draw"
          >Earlier</button>
          <p className="text-center font-bold" aria-live="polite">
            {drawLabel}
          </p>
          <button
            className="min-h-11 rounded-xl bg-white px-3 text-sm font-bold disabled:opacity-50"
            disabled={drawDate >= currentDraw || loading || !!actionLoading}
            onClick={() => changeDraw(1)}
            aria-label="Next draw"
          >Later</button>
        </div>
        {correctionMessage && (
          <p ref={correctionNotice} tabIndex={-1} role="status" className="mb-4 rounded-2xl bg-white p-4 text-sm font-bold text-[#004B53]">
            {correctionMessage}
          </p>
        )}
        <SplitReview
          key={reload}
          poolId={pool.id}
          drawDate={drawDate}
          isCaptain={isCaptain && pool.status === 'active'}
          busy={!!actionLoading}
          onBusy={saving => setActionLoading(saving ? 'split' : null)}
        />
        {(loadError || actionError) && (
          <div role="alert" className="mb-5 rounded-2xl bg-white p-4 text-sm font-bold text-red-800">
            {loadError ? 'Could not load the ledger.' : actionError}{' '}
            <button disabled={!!actionLoading} onClick={() => { setActionError(''); setReload(value => value + 1); }} className="underline">Refresh</button>
          </div>
        )}
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 size={32} className="animate-spin text-[#006D77]" />
          </div>
        ) : !loadError && (
          <>
            {/* Summary Card */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="glass-pearl rounded-[2rem] sm:rounded-[2.5rem] p-5 sm:p-8 warm-shadow border border-white/60 mb-8 sm:mb-10 relative overflow-hidden"
            >
              <div className="absolute -top-12 -right-12 w-24 sm:w-32 h-24 sm:h-32 bg-white/20 rounded-full blur-2xl" />

              <div className="relative z-10 flex flex-col gap-4 sm:gap-6">
                <div className="flex justify-between items-end">
                  <div>
                    <p className="text-[9px] sm:text-[10px] font-black text-[#006D77]/60 uppercase tracking-[0.15em] sm:tracking-[0.2em] mb-1">Confirmed</p>
                    <h3 className="text-3xl sm:text-4xl font-black text-[#006D77] tracking-tighter">${totalConfirmed.toFixed(2)}</h3>
                  </div>
                  {isCurrent && <div className="text-right">
                    <p className="text-[9px] sm:text-[10px] font-black text-[#006D77]/60 uppercase tracking-[0.15em] sm:tracking-[0.2em] mb-1">Goal</p>
                    <p className="text-lg sm:text-xl font-black text-[#006D77]/40 tracking-tight">${totalNeeded.toFixed(2)}</p>
                  </div>}
                </div>

                {isCurrent && <div
                  role="progressbar"
                  aria-valuenow={Math.round(progressPercent)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Contribution collection progress"
                  className="h-3 sm:h-4 w-full bg-white/30 rounded-full overflow-hidden border border-white/50"
                >
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${progressPercent}%` }}
                    className="h-full bg-[#006D77]"
                  />
                </div>}

                <div className="space-y-2 text-sm leading-relaxed text-[#004B53]">
                  <p>
                    <strong>Full payment {isCurrent ? 'is' : 'was'} due before {cutoff} on {drawLabel}.</strong>{' '}
                    Members should log it before the cutoff. Only the captain can add a missed entry after verifying an on-time payment.
                  </p>
                  {isCaptain && (
                    <p>
                      Record and confirm your own payment to take part. You can review claims later.
                      Reject unpaid, incomplete or late payments.
                    </p>
                  )}
                  {pendingCount > 0 && (
                    <p role="status" className="flex items-start gap-2 rounded-xl bg-[#FFDDD2] p-3 font-semibold">
                      <AlertCircle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
                      ${totalPending.toFixed(2)} pending ({pendingCount}). The whole pool’s split waits for review of these full, on-time submissions.
                    </p>
                  )}
                </div>
              </div>
            </motion.div>

            {canRecord && (
              <div className="mb-6 text-center">
                <button
                  onClick={recordPayment}
                  disabled={!!actionLoading}
                  className="rounded-xl bg-[#006D77] px-5 py-3 text-sm font-black text-white disabled:opacity-60"
                >
                  {actionLoading === 'record' ? 'Recording…' : 'I paid $' + pool.contribution_amount.toFixed(2) + ' in full'}
                </button>
                <p className="mt-2 text-xs text-[#006D77]">Only record a payment already made outside the app. The captain must confirm receipt.</p>
              </div>
            )}

            {isCaptain && pool.status === 'active' && (
              <MissedPaymentForm
                key={drawDate}
                pool={pool}
                drawDate={drawDate}
                drawLabel={drawLabel}
                busy={!!actionLoading}
                onSaving={saving => {
                  setActionLoading(saving ? 'correction' : null);
                  setCorrectionMessage('');
                  setActionError('');
                }}
                onSaved={message => {
                  setReviewId(null);
                  setUpdatedId(null);
                  setReminderCount(null);
                  setCorrectionMessage(message);
                  setReload(value => value + 1);
                }}
              />
            )}

            {canRemind && (
              <div className="mb-6 rounded-2xl bg-white p-4 text-center">
                <button
                  onClick={sendReminders}
                  disabled={!!actionLoading}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#006D77] px-5 py-3 text-sm font-black text-white disabled:opacity-60"
                >
                  <Bell aria-hidden="true" size={16} />
                  {actionLoading === 'reminders' ? 'Sending…' : 'Send in-app reminders'}
                </button>
                <p className="mt-2 text-xs text-[#006D77]">
                  Only unpaid members with reminders enabled. Once per member per draw.
                </p>
                <p role="status" className="mt-1 text-sm font-bold text-[#004B53]">
                  {reminderCount === null ? '' : reminderCount === 0
                    ? 'No new reminders were needed.'
                    : `${reminderCount} in-app reminder${reminderCount === 1 ? '' : 's'} sent.`}
                </p>
              </div>
            )}

            {/* Member List */}
            <div className="space-y-3 sm:space-y-4">
              <h3 className="text-[10px] sm:text-[11px] font-black text-[#83C5BE] uppercase tracking-[0.3em] sm:tracking-[0.4em] ml-2 mb-2">Member Status</h3>
              {memberRows.map((row, i) => (
                <motion.div
                  key={row.contributionId ?? row.userId}
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: Math.min(i, 6) * 0.05 }}
                  className="bg-white rounded-[1.5rem] sm:rounded-[1.8rem] p-3 sm:p-4 flex flex-wrap items-center justify-between border border-[#FFDDD2] warm-shadow gap-2"
                >
                  <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                    <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl bg-[#EDF6F9] p-0.5 border border-[#FFDDD2] shrink-0 flex items-center justify-center overflow-hidden">
                      {row.avatar ? (
                        <img src={row.avatar} className="w-full h-full rounded-xl sm:rounded-2xl object-cover" alt="" loading="lazy" />
                      ) : (
                        <span className="text-[#83C5BE] text-sm font-black">{row.name.charAt(0).toUpperCase()}</span>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="font-black text-[#006D77] text-xs sm:text-sm truncate">{row.name}</p>
                      <p
                        ref={updatedId && updatedId === row.contributionId ? updatedPayment : undefined}
                        tabIndex={-1}
                        className="text-xs text-[#006D77] font-bold"
                      >
                        <span className="sr-only">{row.name}, </span>
                        ${row.amount.toFixed(2)} {row.status === 'unpaid' ? 'due' : row.status}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                    <AnimatePresence mode="wait">
                      {statusBadge(row.status)}
                    </AnimatePresence>

                  </div>
                  {row.submission?.correction ? (
                    <div className="w-full rounded-xl bg-[#EDF6F9] p-3 text-xs leading-relaxed text-[#004B53]">
                      <p className="font-bold">Missed payment recorded by captain</p>
                      <p>Received {row.submission.received}</p>
                      <p>Recorded {row.submission.label}</p>
                      {row.submission.correction === 'review_required' && (
                        <p className="mt-1 font-bold">See Split review above for the outcome.</p>
                      )}
                    </div>
                  ) : row.submission && (isCaptain || row.userId === user?.id) && (
                    <p className="w-full text-xs font-medium text-[#004B53]">
                      Submitted {row.submission.label}
                    </p>
                  )}
                  {row.status === 'pending' && !row.submission?.canConfirm && (
                    <p className="w-full text-xs text-red-800">
                      {row.submission?.onTime ? 'The amount does not match the full contribution.' : 'The submission was late or its time is unavailable.'}
                      {' '}It cannot be approved and does not hold up the split.
                    </p>
                  )}
                  {isCaptain && row.status === 'pending' && row.contributionId && (
                    <div className="w-full">
                      <button
                        aria-label={`Review payment from ${row.name}`}
                        aria-expanded={reviewId === row.contributionId}
                        disabled={!!actionLoading}
                        onClick={() => setReviewId(reviewId === row.contributionId ? null : row.contributionId)}
                        className="w-full rounded-xl bg-[#EDF6F9] px-3 py-3 text-sm font-bold text-[#006D77]"
                      >
                        {reviewId === row.contributionId ? 'Cancel review' : 'Review payment'}
                      </button>
                      {reviewId === row.contributionId && (
                        <div className="mt-3 space-y-3 text-sm text-[#004B53]">
                          <p>
                            {row.submission?.canConfirm
                              ? `Confirm only if the pool had already received ${row.name}’s full $${row.amount.toFixed(2)} when this claim was submitted, before ${cutoff} on ${drawLabel}. Reject late, incomplete or missing payments.`
                              : 'Reject this claim to close the review.'}
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {row.submission?.canConfirm && (
                              <button
                                onClick={() => review(row.contributionId!, true)}
                                disabled={!!actionLoading}
                                className="flex-1 rounded-xl bg-[#006D77] px-4 py-3 font-bold text-white disabled:opacity-60"
                              >Confirm on-time payment</button>
                            )}
                            <button
                              onClick={() => review(row.contributionId!, false)}
                              disabled={!!actionLoading}
                              className="rounded-xl bg-red-50 px-4 py-3 font-bold text-red-800 disabled:opacity-60"
                            >Reject payment</button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </motion.div>
              ))}

              {memberRows.length === 0 && (
                <div className="text-center py-12">
                  <p className="text-sm text-[#006D77] font-bold">{isCurrent ? 'No members found' : 'No contributions recorded for this draw.'}</p>
                </div>
              )}
            </div>
          </>
        )}
      </main>

      </div>
      </motion.div>
    </FocusTrap>
  );
};

export default ContributionLedger;
