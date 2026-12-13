import { supabase } from '../lib/supabase';

// Only settled draws create individual rows. Keep these separate from pool
// history so a member who leaves still sees their confirmed allocations.
export async function getRecordedShares(userId: string) {
  let cents = 0;
  let pending = false;
  let cursor: string | undefined;
  while (true) {
    let query = supabase.from('winning_shares').select('winning_id, amount')
      .eq('user_id', userId).order('winning_id').limit(500);
    if (cursor) query = query.gt('winning_id', cursor);
    const { data, error } = await query;
    if (error) return { error: error.message, pending: false, total: 0 };
    for (const share of data) {
      if (share.amount == null || !Number.isFinite(share.amount) || share.amount < 0) pending = true;
      else cents += Math.round(share.amount * 100);
    }
    if (data.length < 500) return { error: null, pending, total: cents / 100 };
    cursor = data[data.length - 1].winning_id;
  }
}
