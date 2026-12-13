import { getRecordedShares } from './allocations';
import { splitNote } from '../utils/shares';
import { supabase } from '../lib/supabase';
import type { WinningWithTicket } from '../types/database';

export interface MonthlyWinning {
  label: string;
  value: number;
  pending: boolean;
}

export interface WinningTicketDetail {
  game: string;
  date: string;
  prize: string;
  splitNote: string | null;
  numbers: number[];
  bonus: number;
}

export interface PoolStat {
  name: string;
  totalWins: number;
  winCount: number;
  pending: boolean;
  ticketCount: number;
  gameType: 'powerball' | 'mega_millions';
}

export interface InsightsData {
  totalWinnings: number;
  personalShare: number;
  unsettledShares: boolean;
  pendingPrizes: boolean;
  totalContributed: number;
  monthlyWinnings: MonthlyWinning[];
  winningTickets: Record<string, WinningTicketDetail[]>;
  poolStats: PoolStat[];
}

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatCurrency(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

function formatGameType(gameType: string): string {
  return gameType === 'mega_millions' ? 'Mega Millions' : 'Powerball';
}

function getMonthKey(dateString: string): string {
  return dateString.slice(0, 7);
}

function formatMonthLabel(key: string, spansYears: boolean): string {
  const [yearStr, monthStr] = key.split('-');
  const monthIndex = parseInt(monthStr, 10) - 1;
  if (spansYears) {
    return `${MONTH_LABELS[monthIndex]} '${yearStr.slice(2)}`;
  }
  return MONTH_LABELS[monthIndex];
}

function formatShortDate(dateString: string): string {
  const [, month, day] = dateString.split('-');
  return `${MONTH_LABELS[Number(month) - 1]} ${Number(day)}`;
}

export async function getUserInsights(
  userId: string
): Promise<{ data: InsightsData | null; error: string | null }> {
  try {
    // 1. Get user's pool IDs
    const { data: memberships, error: memberError } = await supabase
      .from('pool_members')
      .select('pool_id')
      .eq('user_id', userId);

    if (memberError) {
      return { data: null, error: memberError.message };
    }

    const [recorded, contributionsResult] = await Promise.all([
      getRecordedShares(userId),
      supabase.from('contributions').select('amount').eq('user_id', userId).eq('status', 'confirmed'),
    ]);
    if (recorded.error || contributionsResult.error) {
      return { data: null, error: recorded.error || contributionsResult.error!.message };
    }
    const totalContributed = (contributionsResult.data ?? []).reduce((sum, row) => sum + Number(row.amount), 0);
    if (!memberships?.length) {
      return {
        data: {
          totalWinnings: 0,
          personalShare: recorded.total,
          unsettledShares: recorded.pending,
          pendingPrizes: false,
          totalContributed,
          monthlyWinnings: [],
          winningTickets: {},
          poolStats: [],
        },
        error: null,
      };
    }

    const poolIds = memberships.map((m) => m.pool_id);

    // 2. Get all winnings for user's pools, with ticket details
    const { data: winnings, error: winError } = await supabase
      .from('winnings')
      .select('*, tickets(numbers, bonus_number, game_type)')
      .in('pool_id', poolIds)
      .order('draw_date', { ascending: false });

    if (winError) {
      return { data: null, error: winError.message };
    }

    // 3. Get pool details for names and game types
    const { data: pools, error: poolError } = await supabase
      .from('pools')
      .select('id, name, game_type')
      .in('id', poolIds);

    if (poolError) {
      return { data: null, error: poolError.message };
    }

    const poolMap = new Map(
      (pools || []).map((p) => [p.id, { name: p.name, gameType: p.game_type }])
    );

    // 4. Get total ticket counts per pool (for win rate calculation)
    const { data: ticketRows, error: ticketError } = await supabase
      .from('tickets')
      .select('pool_id')
      .in('pool_id', poolIds);

    if (ticketError) {
      return { data: null, error: ticketError.message };
    }

    const ticketCounts = new Map<string, number>();
    for (const row of ticketRows || []) {
      ticketCounts.set(row.pool_id, (ticketCounts.get(row.pool_id) || 0) + 1);
    }

    // Compute aggregates
    const winningsData = winnings || [];

    const totalWinnings = winningsData.reduce(
      (sum, w) => sum + (w.prize_amount || 0),
      0
    );

    const personalShare = recorded.total;
    const unsettledShares = recorded.pending || winningsData.some(win => splitNote(win) !== null);
    const pendingPrizes = winningsData.some(win => win.prize_amount == null);

    // Monthly winnings — bucket by year-month key to avoid cross-year collisions
    const monthMap = new Map<string, number>();
    const pendingMonths = new Set<string>();
    const ticketsByKey = new Map<string, WinningTicketDetail[]>();

    for (const w of winningsData) {
      const key = getMonthKey(w.draw_date);
      if (w.prize_amount == null) pendingMonths.add(key);
      monthMap.set(key, (monthMap.get(key) || 0) + (w.prize_amount || 0));

      const ticket = (w as WinningWithTicket).tickets;
      if (ticket) {
        const existing = ticketsByKey.get(key) || [];
        existing.push({
          game: formatGameType(ticket.game_type),
          date: formatShortDate(w.draw_date),
          prize: w.prize_amount == null ? 'Prize pending' : formatCurrency(w.prize_amount),
          splitNote: splitNote(w),
          numbers: ticket.numbers || [],
          bonus: ticket.bonus_number || 0,
        });
        ticketsByKey.set(key, existing);
      }
    }

    // Build recent 4 calendar month keys
    const now = new Date();
    const recentKeys: string[] = [];
    for (let i = 3; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      recentKeys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }

    // Include year in labels when the 4-month window crosses a year boundary
    const spansYears = new Set(recentKeys.map(k => k.split('-')[0])).size > 1;

    const recentMonths: MonthlyWinning[] = recentKeys.map(key => ({
      label: formatMonthLabel(key, spansYears),
      value: monthMap.get(key) || 0,
      pending: pendingMonths.has(key),
    }));

    // Per-pool stats
    const poolWinMap = new Map<
      string,
      { totalWins: number; winCount: number; pending: boolean }
    >();
    for (const w of winningsData) {
      const existing = poolWinMap.get(w.pool_id) || {
        totalWins: 0,
        winCount: 0,
        pending: false,
      };
      if (w.prize_amount == null) existing.pending = true;
      existing.totalWins += (w.prize_amount || 0);
      existing.winCount += 1;
      poolWinMap.set(w.pool_id, existing);
    }

    const poolStats: PoolStat[] = [];
    for (const [poolId, stats] of poolWinMap) {
      const pool = poolMap.get(poolId);
      if (pool) {
        poolStats.push({
          name: pool.name,
          totalWins: stats.totalWins,
          winCount: stats.winCount,
          pending: stats.pending,
          ticketCount: ticketCounts.get(poolId) || 0,
          gameType: pool.gameType as 'powerball' | 'mega_millions',
        });
      }
    }

    // Sort pools by total wins descending
    poolStats.sort((a, b) => b.totalWins - a.totalWins);

    // Convert ticketsByKey map to display-labeled object
    const winningTickets: Record<string, WinningTicketDetail[]> = {};
    for (const key of recentKeys) {
      const tickets = ticketsByKey.get(key);
      if (tickets) {
        winningTickets[formatMonthLabel(key, spansYears)] = tickets;
      }
    }

    return {
      data: {
        totalWinnings,
        personalShare,
        unsettledShares,
        pendingPrizes,
        totalContributed,
        monthlyWinnings: recentMonths,
        winningTickets,
        poolStats: poolStats.slice(0, 5),
      },
      error: null,
    };
  } catch (err) {
    console.error('Error fetching insights:', err);
    return { data: null, error: 'An unexpected error occurred' };
  }
}

export async function updateSavingsGoal(
  userId: string,
  goal: number | null
): Promise<{ error: string | null }> {
  try {
    const { error } = await supabase
      .from('users')
      .update({ savings_goal: goal })
      .eq('id', userId);

    if (error) {
      return { error: error.message };
    }
    return { error: null };
  } catch {
    return { error: 'An unexpected error occurred' };
  }
}
