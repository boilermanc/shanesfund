import type { ContributionWithUser, PoolMemberWithUser } from '../types/database';
import { isDrawDay, type Game } from '../supabase/functions/_shared/gameRules.ts';
import { getDrawInstant, getNextDrawDateKey } from './drawSchedule.ts';

export function ledgerDraw(game: Game, requested?: string, now = new Date()) {
  const next = getNextDrawDateKey(game, now);
  return requested && requested <= next && isDrawDay(game, requested) ? requested : next;
}

export function canSubmitClaim(
  game: Game, drawDate: string, userId: string, claims: ContributionWithUser[], now = new Date(),
) {
  return drawDate === getNextDrawDateKey(game, now) &&
    !claims.some(claim => claim.user_id === userId && claim.draw_date === drawDate && claim.status !== 'rejected');
}

const easternTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric',
  hour: 'numeric', minute: '2-digit', second: '2-digit',
});

const wallTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

export function verifyReceiptTime(
  game: Game, drawDate: string, date: string, time: string, occurrence: string, now = new Date(),
) {
  const invalid = { paidAt: null, repeated: false, error: 'Enter the date and time the payment arrived in Eastern time.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}(:\d{2})?$/.test(time) || !isDrawDay(game, drawDate)) {
    return invalid;
  }

  // Round-trip both modern Eastern offsets in New York. The spring gap has no
  // match and the repeated fall hour needs the captain to choose an occurrence.
  const local = date + 'T' + (time.length === 5 ? time + ':00' : time);
  const candidates = [
    { zone: 'EDT', ms: Date.parse(local + '-04:00') },
    { zone: 'EST', ms: Date.parse(local + '-05:00') },
  ].filter(({ ms }) => {
    if (!Number.isFinite(ms)) return false;
    const parts = Object.fromEntries(wallTime.formatToParts(ms).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}` === local;
  });
  if (!candidates.length) return { ...invalid, error: 'That date or time does not exist in Eastern time.' };
  const repeated = candidates.length === 2;
  const chosen = repeated ? candidates.find(candidate => candidate.zone === occurrence) : candidates[0];
  if (!chosen) return { paidAt: null, repeated, error: 'Choose which occurrence of the repeated hour applies.' };
  if (chosen.ms >= getDrawInstant(game, drawDate).getTime()) {
    return { paidAt: null, repeated, error: 'Payment must have arrived before the selected drawing cutoff.' };
  }
  if (chosen.ms > now.getTime()) return { paidAt: null, repeated, error: 'Payment time cannot be in the future.' };
  return { paidAt: new Date(chosen.ms).toISOString(), repeated, error: null };
}

// Captain decisions may happen after the drawing. Eligibility depends on when
// the claim arrived, never on when the captain reviewed it.
export function paymentSubmission(game: Game, claim: ContributionWithUser, poolAmount: number) {
  const submittedAt = claim.submitted_at ?? claim.created_at;
  const time = Date.parse(submittedAt);
  const valid = Number.isFinite(time);
  const onTime = valid && isDrawDay(game, claim.draw_date) && time < getDrawInstant(game, claim.draw_date).getTime();
  const amountDue = Number(claim.amount_due ?? poolAmount);
  const inFull = Number.isFinite(amountDue) && amountDue > 0 && Number(claim.amount) === amountDue;
  const receipt = claim.paid_at ? Date.parse(claim.paid_at) : NaN;
  return {
    submittedAt,
    label: valid ? easternTime.format(time) + ' ET' : 'Time unavailable',
    correction: claim.missed_payment_status,
    received: Number.isFinite(receipt) ? easternTime.format(receipt) + ' ET' : 'Time unavailable',
    onTime,
    canConfirm: onTime && inFull,
  };
}

export function adjacentDraw(game: Game, key: string, direction: -1 | 1) {
  const day = new Date(key + 'T00:00:00Z');
  for (let i = 0; i < 7; i++) {
    day.setUTCDate(day.getUTCDate() + direction);
    const candidate = day.toISOString().slice(0, 10);
    if (isDrawDay(game, candidate)) return candidate;
  }
  return key;
}

// A member may have multiple submissions. Keep every claim available for review,
// including contributions from people who subsequently left the pool.
export function buildLedger(
  members: PoolMemberWithUser[],
  contributions: ContributionWithUser[],
  amountDue: number,
  game: Game,
  isCurrent = true,
) {
  const users = new Map(members.map(member => [member.user_id, member.users]));
  const claimed = new Set(contributions.map(row => row.user_id));
  const rows = [
    ...contributions.map(row => ({
      userId: row.user_id,
      user: users.get(row.user_id) ?? row.users,
      status: row.status,
      amount: Number(row.amount),
      contributionId: row.id,
      submission: paymentSubmission(game, row, amountDue),
    })),
    // A previous draw has no reliable unpaid roster. Only show recorded amounts.
    ...members.filter(member => isCurrent && !claimed.has(member.user_id)).map(member => ({
      userId: member.user_id,
      user: member.users,
      status: 'unpaid' as const,
      amount: amountDue,
      contributionId: null,
      submission: null,
    })),
  ].map(({ user, ...row }) => ({
    ...row,
    name: user?.display_name || user?.email?.split('@')[0] || 'Member',
    avatar: user?.avatar_url,
  }));

  const confirmed = rows.filter(row => row.status === 'confirmed');
  const pending = rows.filter(row => row.status === 'pending' && row.submission?.canConfirm);
  const sum = (items: typeof rows) => items.reduce((cents, row) => cents + Math.round(row.amount * 100), 0) / 100;
  return {
    rows,
    totalConfirmed: sum(confirmed),
    totalPending: sum(pending),
    pendingCount: pending.length,
  };
}
