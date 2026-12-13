import { supabase } from '../lib/supabase';
import type { SplitReviewRecord } from '../types/database';

type SplitRow = SplitReviewRecord['rows'][number];

// Compare whole cents. A missing payout has a different meaning from zero.
export function remainingCents(row: SplitRow, assumeOriginal = false) {
  const received = assumeOriginal ? row.original : row.paid;
  if (row.proposed == null || received == null) return null;
  return Math.round(row.proposed * 100) - Math.round(received * 100);
}

export function parseNetPayout(text: string, rows: SplitRow[]) {
  const input = text.trim();
  if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(input)) return null;
  if (!rows.length) return null;
  let total = 0;
  for (const row of rows) {
    if (row.proposed == null) return null;
    total += Math.round(row.proposed * 100);
  }
  const cents = Math.round(Number(input) * 100);
  return Number.isSafeInteger(cents) && cents <= total ? cents / 100 : null;
}

function reviewError(code?: string) {
  switch (code) {
    case '42501': return 'You do not have access to this split or action.';
    case '22023': return 'Check the split and payout amount. Use dollars and cents within the draw total.';
    case '23505': return 'You already voted on this split. Refresh to see the latest decision.';
    case '40001': return 'The split or a payout changed. Refresh and check the latest amounts before trying again.';
    default: return 'Could not verify this update. Refresh the split before trying again.';
  }
}

export async function getSplitReviews(poolId: string, drawDate: string) {
  const loadError = 'Could not load the split review. Please refresh.';
  try {
    const { data, error } = await supabase.rpc('get_split_reviews', {
      p_pool_id: poolId, p_draw_date: drawDate,
    });
    if (error || !Array.isArray(data) || data.some(review => !Array.isArray(review?.rows))) {
      return { data: null, error: error?.code === '42501' ? reviewError(error.code) : loadError };
    }
    return { data, error: null };
  } catch {
    return { data: null, error: loadError };
  }
}

export async function voteSplitReview(reviewId: string, approve: boolean) {
  try {
    const { data, error } = await supabase.rpc('vote_split_review', {
      p_review_id: reviewId, p_approve: approve,
    });
    if (error || (data !== 'pending' && data !== 'approved' && data !== 'manual_review')) {
      return { data: null, error: reviewError(error?.code) };
    }
    return { data, error: null };
  } catch {
    return { data: null, error: reviewError() };
  }
}

export async function initializeSplitPayouts(reviewId: string, originalPaid: boolean) {
  try {
    const { data, error } = await supabase.rpc('initialize_split_payouts', {
      p_review_id: reviewId, p_original_paid: originalPaid,
    });
    return error || data !== true ? reviewError(error?.code) : null;
  } catch {
    return reviewError();
  }
}

export async function recordSplitPayout(reviewId: string, row: SplitRow, paidAmount: number) {
  try {
    const { data, error } = await supabase.rpc('record_split_payout', {
      p_review_id: reviewId, p_user_id: row.user_id,
      p_paid_amount: paidAmount, p_expected_paid: row.paid,
    });
    return error || data !== true ? reviewError(error?.code) : null;
  } catch {
    return reviewError();
  }
}
