import { calculatePrize, determinePrizeTier, isValidDraw, type Game } from '../supabase/functions/_shared/gameRules.ts';
import type { Database, Ticket } from '../types/database';
import { supabase } from '../lib/supabase';
import type { Pool, PoolMember, PoolMemberWithUser, Contribution, ContributionWithUser, InsertTables, UpdateTables } from '../types/database';
import { sendNotification } from './notifications';
import type { LotteryDraw } from './lottery';
import { getUncheckedTickets } from './tickets';
import { getNextDrawDateKey } from '../utils/drawSchedule';

// Fire-and-forget: log a user action to activity_log for the social feed.
// Auto-fetches pool name if pool_id is provided and pool_name isn't in details.
async function logActivity(
  userId: string,
  poolId: string | null,
  action: string,
  details: Record<string, any> = {}
) {
  const logDetails = { ...details };
  try {
    if (poolId && !logDetails.pool_name) {
      const { data: pool } = await supabase
        .from('pools')
        .select('name')
        .eq('id', poolId)
        .single();
      if (pool?.name) {
        logDetails.pool_name = pool.name;
      }
    }

    await supabase.from('activity_log').insert({
      user_id: userId,
      pool_id: poolId,
      action,
      details: logDetails,
    });
  } catch (err) {
    console.error('[logActivity] fire-and-forget failed:', err);
  }
}

export interface PoolWithMembers extends Pool {
  members_count?: number;
  pool_members?: (PoolMember & { users?: Partial<PoolMemberWithUser['users']> | null })[];
}
// Get all pools for the current user
export const getUserPools = async (userId: string): Promise<{ data: PoolWithMembers[] | null; error: string | null }> => {
  try {
    const { data, error } = await supabase
      .from('pools')
      .select('*, pool_members!inner(id, pool_id, user_id, role, joined_at)')
      .eq('pool_members.user_id', userId)
      .in('status', ['active', 'archived']);
    if (error) {
      return { data: null, error: error.message };
    }
    const poolIds = (data || []).map((p) => p.id);
    const { data: memberRows } = await supabase
      .from('pool_members')
      .select('pool_id')
      .in('pool_id', poolIds);

    const memberCountMap = new Map<string, number>();
    for (const row of memberRows || []) {
      memberCountMap.set(row.pool_id, (memberCountMap.get(row.pool_id) || 0) + 1);
    }

    const poolsWithCounts = (data || []).map((pool) => ({
      ...pool,
      members_count: memberCountMap.get(pool.id) || 0,
    }));
    return { data: poolsWithCounts, error: null };
  } catch (err) {
    return { data: null, error: 'An unexpected error occurred' };
  }
};
// Get a single pool by ID
export const getPool = async (poolId: string): Promise<{ data: (Pool & { members_count: number; pool_members: PoolMemberWithUser[] }) | null; error: string | null }> => {
  try {
    const { data, error } = await supabase
      .from('pools')
      .select('*, pool_members(id, pool_id, user_id, role, joined_at, users(id, display_name, avatar_url, email))')
      .eq('id', poolId)
      .single();
    if (error) {
      return { data: null, error: error.message };
    }
    return { data: { ...data, members_count: data.pool_members?.length || 0 }, error: null };
  } catch (err) {
    return { data: null, error: 'An unexpected error occurred' };
  }
};
// Create a new pool and add creator as captain (atomic via RPC)
export const createPool = async (
  pool: Omit<InsertTables<'pools'>, 'id' | 'invite_code' | 'created_at' | 'updated_at'>
): Promise<{ data: PoolWithMembers | null; error: string | null }> => {
  try {
    const { data, error } = await supabase
      .rpc('create_pool_with_captain', {
        p_name: pool.name,
        p_game_type: pool.game_type,
        p_captain_id: pool.captain_id,
        p_is_private: pool.is_private ?? false,
        p_contribution_amount: pool.contribution_amount ?? 10,
        p_description: pool.description ?? null,
        p_settings: pool.settings ?? {},
      })
      .single();

    if (error) {
      const msg = error.message;
      const isNetworkError = msg.includes('Load failed') || msg.includes('Failed to fetch') || msg.includes('NetworkError');
      return { data: null, error: isNetworkError ? 'Network error — please check your connection and try again.' : msg };
    }

    return {
      data: { ...data, members_count: 1 },
      error: null
    };
  } catch (err) {
    return { data: null, error: 'An unexpected error occurred' };
  }
};
// Update a pool
export const updatePool = async (
  poolId: string,
  updates: UpdateTables<'pools'>
): Promise<{ data: Pool | null; error: string | null }> => {
  try {
    const { data, error } = await supabase
      .from('pools')
      .update(updates)
      .eq('id', poolId)
      .select()
      .single();
    if (error) {
      return { data: null, error: error.message };
    }
    return { data, error: null };
  } catch (err) {
    return { data: null, error: 'An unexpected error occurred' };
  }
};
// Archive a pool
export const archivePool = async (poolId: string): Promise<{ error: string | null }> => {
  try {
    const { error } = await supabase
      .from('pools')
      .update({ status: 'archived' })
      .eq('id', poolId);
    if (error) {
      return { error: error.message };
    }
    return { error: null };
  } catch (err) {
    return { error: 'An unexpected error occurred' };
  }
};
// Unarchive a pool (set back to active)
export const unarchivePool = async (poolId: string): Promise<{ error: string | null }> => {
  try {
    const { error } = await supabase
      .from('pools')
      .update({ status: 'active' })
      .eq('id', poolId);
    if (error) {
      return { error: error.message };
    }
    return { error: null };
  } catch (err) {
    return { error: 'An unexpected error occurred' };
  }
};
// Join a pool by invite code
export const joinPoolByCode = async (
  inviteCode: string,
  userId: string
): Promise<{ data: PoolWithMembers | null; error: string | null }> => {
  try {
    const { data: pool, error: poolError } = await supabase
      .from('pools')
      .select('*')
      .eq('invite_code', inviteCode.toUpperCase())
      .eq('status', 'active')
      .single();
    if (poolError || !pool) {
      return { data: null, error: 'Invalid invite code or pool not found' };
    }
    const { data: existingMember } = await supabase
      .from('pool_members')
      .select('id')
      .eq('pool_id', pool.id)
      .eq('user_id', userId)
      .single();
    if (existingMember) {
      return { data: null, error: 'You are already a member of this pool' };
    }
    const { error: memberError } = await supabase
      .from('pool_members')
      .insert({
        pool_id: pool.id,
        user_id: userId,
        role: 'member',
      });
    if (memberError) {
      return { data: null, error: memberError.message };
    }
    logActivity(userId, pool.id, 'pool_joined', { pool_name: pool.name }).catch(err => console.error('[joinPoolByCode] logActivity failed:', err));
    // A committed join remains successful even if the follow-up refresh fails.
    const { data: joined } = await getPool(pool.id);
    return { data: joined ?? pool, error: null };
  } catch (err) {
    return { data: null, error: 'An unexpected error occurred' };
  }
};
// Leave a pool
export const leavePool = async (
  poolId: string,
  userId: string
): Promise<{ error: string | null }> => {
  try {
    const { data: pool } = await supabase
      .from('pools')
      .select('captain_id')
      .eq('id', poolId)
      .single();
    if (pool?.captain_id === userId) {
      return { error: 'Captains cannot leave their own pool. Transfer ownership or archive the pool instead.' };
    }
    const { error } = await supabase
      .from('pool_members')
      .delete()
      .eq('pool_id', poolId)
      .eq('user_id', userId);
    if (error) {
      return { error: error.message };
    }
    return { error: null };
  } catch (err) {
    return { error: 'An unexpected error occurred' };
  }
};
// Get pool members
export const getPoolMembers = async (poolId: string): Promise<{ data: PoolMemberWithUser[] | null; error: string | null }> => {
  try {
    const { data, error } = await supabase
      .from('pool_members')
      .select('*, users(id, display_name, avatar_url, email)')
      .eq('pool_id', poolId);
    if (error) {
      return { data: null, error: error.message };
    }
    return { data: data as unknown as PoolMemberWithUser[], error: null };
  } catch (err) {
    return { data: null, error: 'An unexpected error occurred' };
  }
};
// Remove a member from pool (captain only)
export const removeMember = async (
  poolId: string,
  memberId: string
): Promise<{ error: string | null }> => {
  try {
    const { error } = await supabase
      .from('pool_members')
      .delete()
      .eq('pool_id', poolId)
      .eq('user_id', memberId);
    if (error) {
      return { error: error.message };
    }
    return { error: null };
  } catch (err) {
    return { error: 'An unexpected error occurred' };
  }
};

export type DrawPaymentMember = Database['public']['Functions']['get_draw_payment_members']['Returns'][number];
export type MissedPayment = Database['public']['Functions']['record_missed_payment']['Args'];

function missedPaymentError(code?: string, saving = false) {
  if (code === 'P0001') return 'The amount for this drawing changed. Reopen the form and verify the payment again.';
  if (code === '23505') return 'This member already has a pending or confirmed payment. Refresh the ledger.';
  if (code === '42501') return 'Only the captain of an active pool can record a missed payment.';
  if (code === '22023') return 'Check the draw, member, receipt time, payment method and verification details.';
  return saving
    ? 'Could not confirm whether the payment was saved. Refresh the ledger before retrying.'
    : 'Could not load eligible members. Please try again.';
}

// The roster and amount due reflect this draw, including former members.
export async function getDrawPaymentMembers(poolId: string, drawDate: string) {
  try {
    const { data, error } = await supabase.rpc('get_draw_payment_members', {
      p_pool_id: poolId, p_draw_date: drawDate,
    });
    if (error || !data) return { data: null, error: missedPaymentError(error?.code) };
    return { data, error: null };
  } catch {
    return { data: null, error: missedPaymentError() };
  }
}

export async function recordMissedPayment(payment: MissedPayment) {
  try {
    const { data, error } = await supabase.rpc('record_missed_payment', payment);
    if (error || (data !== 'confirmed' && data !== 'review_required')) {
      return { data: null, error: missedPaymentError(error?.code, true) };
    }
    return { data, error: null };
  } catch {
    return { data: null, error: missedPaymentError(undefined, true) };
  }
}

// Create a contribution record (pending captain confirmation)
export const createContribution = async (
  poolId: string,
  userId: string,
  amount: number,
  drawDate: string,
  game: Game
): Promise<{ data: Contribution | null; error: string | null }> => {
  if (drawDate !== getNextDrawDateKey(game)) {
    return { data: null, error: 'Only the upcoming draw is open for contributions. Check the draw date.' };
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return { data: null, error: 'Contribution amount must be greater than zero' };
  }
  if (amount > 10000) {
    return { data: null, error: 'Contribution amount cannot exceed $10,000' };
  }

  try {
    const { data, error } = await supabase
      .from('contributions')
      .insert({
        pool_id: poolId,
        user_id: userId,
        amount: amount,
        paid: false,
        status: 'pending',
        draw_date: drawDate,
      })
      .select()
      .single();

    if (error || !data) {
      if (error?.code === '23505') return { data: null, error: 'You already recorded a payment for this draw. Check the ledger.' };
      return { data: null, error: 'Could not verify your submission. Check the draw cutoff and refresh the ledger before trying again.' };
    }

    logActivity(userId, poolId, 'contribution_submitted', { amount, draw_date: drawDate }).catch(err => console.error('[createContribution] logActivity failed:', err));

    // Fire-and-forget: notify the captain about pending contribution
    notifyCaptainOfContribution(poolId, userId, amount, drawDate).catch(err => console.error('[createContribution] captain notification failed:', err));

    return { data, error: null };
  } catch (err) {
    return { data: null, error: 'An unexpected error occurred' };
  }
};

// Fire-and-forget helper: notify pool captain of a pending contribution
async function notifyCaptainOfContribution(poolId: string, memberId: string, amount: number, drawDate: string) {
  const { data: pool } = await supabase
    .from('pools')
    .select('captain_id, name')
    .eq('id', poolId)
    .single();

  const poolData = pool as { captain_id: string; name: string } | null;
  if (!poolData?.captain_id) return;

  const { data: member } = await supabase
    .from('users')
    .select('display_name, email')
    .eq('id', memberId)
    .single();

  const memberData = member as { display_name: string | null; email: string } | null;
  const memberName = memberData?.display_name || memberData?.email?.split('@')[0] || 'A member';

  await sendNotification({
    userId: poolData.captain_id,
    type: 'payment',
    title: 'Contribution Pending',
    message: `${memberName} recorded $${amount.toFixed(2)} for ${poolData.name} on ${drawDate}. Review this payment in the ledger.`,
    data: { pool_id: poolId, draw_date: drawDate, contribution_user_id: memberId },
  });
}

// Confirmation attests to full payment before the cutoff. The database stamps
// receipt and decision times separately, even for decisions made after the draw.
export const confirmContribution = async (
  contributionId: string,
  captainId: string
): Promise<{ data: Contribution | null; error: string | null }> => {
  try {
    const { data, error } = await supabase
      .from('contributions')
      .update({
        status: 'confirmed',
        paid: true,
        confirmed_by: captainId,
      })
      .eq('id', contributionId)
      .eq('status', 'pending')
      .select()
      .single();

    if (error || !data) {
      return { data: null, error: error?.message || 'Contribution not found or already processed' };
    }

    const contrib = data as unknown as Contribution;

    sendNotification({
      userId: contrib.user_id,
      type: 'payment',
      title: 'Contribution Confirmed',
      message: `Your $${contrib.amount.toFixed(2)} payment for the ${contrib.draw_date} draw was confirmed.`,
      data: { pool_id: contrib.pool_id, contribution_id: contrib.id, draw_date: contrib.draw_date },
    }).catch(err => console.error('[confirmContribution] notification failed:', err));

    logActivity(captainId, contrib.pool_id, 'contribution_confirmed', { amount: contrib.amount, member_id: contrib.user_id }).catch(err => console.error('[confirmContribution] logActivity failed:', err));

    return { data: contrib, error: null };
  } catch (err) {
    return { data: null, error: 'An unexpected error occurred' };
  }
};

// Captain rejects a pending contribution
export const rejectContribution = async (
  contributionId: string,
  captainId: string
): Promise<{ data: Contribution | null; error: string | null }> => {
  try {
    const { data, error } = await supabase
      .from('contributions')
      .update({
        status: 'rejected',
        paid: false,
        confirmed_by: captainId,
      })
      .eq('id', contributionId)
      .eq('status', 'pending')
      .select()
      .single();

    if (error || !data) {
      return { data: null, error: error?.message || 'Contribution not found or already processed' };
    }

    const contrib = data as unknown as Contribution;

    sendNotification({
      userId: contrib.user_id,
      type: 'payment',
      title: 'Contribution Not Confirmed',
      message: `Your $${contrib.amount.toFixed(2)} payment for the ${contrib.draw_date} draw was rejected. Please contact your captain.`,
      data: { pool_id: contrib.pool_id, contribution_id: contrib.id, draw_date: contrib.draw_date },
    }).catch(err => console.error('[rejectContribution] notification failed:', err));

    logActivity(captainId, contrib.pool_id, 'contribution_rejected', { amount: contrib.amount, member_id: contrib.user_id }).catch(err => console.error('[rejectContribution] logActivity failed:', err));

    return { data: contrib, error: null };
  } catch (err) {
    return { data: null, error: 'An unexpected error occurred' };
  }
};

// Get all contributions for a pool (with user info), optionally filtered by draw date
export const getPoolContributions = async (
  poolId: string,
  drawDate?: string
): Promise<{ data: ContributionWithUser[] | null; error: string | null }> => {
  try {
    let query = supabase
      .from('contributions')
      .select('*, users:user_id(id, display_name, avatar_url, email)')
      .eq('pool_id', poolId)
      .order('created_at', { ascending: false });

    if (drawDate) {
      query = query.eq('draw_date', drawDate);
    }

    const { data, error } = await query;

    if (error) {
      return { data: null, error: error.message };
    }

    return { data: data as unknown as ContributionWithUser[], error: null };
  } catch (err) {
    return { data: null, error: 'An unexpected error occurred' };
  }
};

// Get pool by invite code (for preview before joining)
export const getPoolByInviteCode = async (
  inviteCode: string
): Promise<{ data: PoolWithMembers | null; error: string | null }> => {
  try {
    const { data: pool, error } = await supabase
      .from('pools')
      .select('*, pool_members(id, pool_id, user_id, role, joined_at, users(id, display_name, avatar_url))')
      .eq('invite_code', inviteCode.toUpperCase())
      .eq('status', 'active')
      .single();

    if (error || !pool) {
      return { data: null, error: 'Invalid invite code or pool not found' };
    }

    return {
      data: { ...pool, members_count: pool.pool_members?.length || 0 },
      error: null
    };
  } catch (err) {
    return { data: null, error: 'An unexpected error occurred' };
  }
};
// Browser checks are previews. Only the check-wins function can mark a ticket
// checked after it has recorded the win for the pool and its captain.
export interface WinResult {
  ticketId: string;
  poolId: string;
  numbersMatched: number;
  bonusMatched: boolean;
  prizeTier: string | null;
  prizeAmount: number | null;
}

type PreviewPool = { id: string; game_type: string; status: string };
type Preview = { wins: WinResult[]; checkedCount: number; pendingCount: number; error: string | null };

async function previewTickets(game: Game, pools: PreviewPool[], latest?: LotteryDraw | null, oneDraw = false): Promise<Preview> {
  const result: Preview = { wins: [], checkedCount: 0, pendingCount: 0, error: null };
  try {
    if (oneDraw && !latest) return { ...result, error: 'No draw data available' };
    const tickets: Ticket[] = [];
    for (const pool of pools.filter(p => p.game_type === game && p.status === 'active')) {
      const { data, error } = await getUncheckedTickets(pool.id);
      if (error || !data) throw new Error('Ticket lookup failed');
      tickets.push(...data.filter(t => !oneDraw || t.draw_date === latest?.draw_date));
    }
    if (!tickets.length) return result;
    const draws = new Map<string, LotteryDraw>();
    if (latest?.game_type === game) draws.set(latest.draw_date, latest);
    if (!oneDraw) {
      const dates = [...new Set(tickets.map(t => t.draw_date))];
      const { getDrawsByDates } = await import('./lottery');
      // A quarantined result takes precedence over an earlier cached preview.
      for (const draw of await getDrawsByDates(game, dates)) draws.set(draw.draw_date, draw);
    }
    for (const ticket of tickets) {
      const draw = draws.get(ticket.draw_date);
      if (!draw || draw.needs_review || !isValidDraw(game, draw.draw_date, draw.winning_numbers, draw.bonus_number)
        || !isValidDraw(game, ticket.draw_date, ticket.numbers, ticket.bonus_number)) {
        result.pendingCount++;
        continue;
      }
      result.checkedCount++;
      const numbersMatched = ticket.numbers.filter(n => draw.winning_numbers.includes(n)).length;
      const bonusMatched = ticket.bonus_number === draw.bonus_number;
      const prizeTier = determinePrizeTier(numbersMatched, bonusMatched);
      if (prizeTier) {
        result.wins.push({
          ticketId: ticket.id, poolId: ticket.pool_id, numbersMatched, bonusMatched, prizeTier,
          prizeAmount: calculatePrize(game, draw.draw_date, prizeTier, ticket.multiplier, draw.multiplier, ticket.jurisdiction),
        });
      }
    }
    return result;
  } catch {
    return { wins: [], checkedCount: 0, pendingCount: 0, error: 'Could not check all tickets. Please try again.' };
  }
}

export function checkTicketsForDraw(game: Game, draw: LotteryDraw | null, pools: PreviewPool[]) {
  return previewTickets(game, pools, draw, true);
}

export function checkAllUncheckedTickets(game: Game, pools: PreviewPool[], latestDraw?: LotteryDraw | null) {
  return previewTickets(game, pools, latestDraw);
}
