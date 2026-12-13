import type { Winning } from '../types/database.ts';

export type WinningWithShares = Winning & {
  winning_shares: { amount: number | null }[];
};

// RLS exposes only the signed-in user's row. An empty result means no share
// only after settlement. A missing join or a held split is still unverified.
export function myShare(win: WinningWithShares): number | null {
  if (win.split_status !== 'allocated' || !win.has_allocation || !win.winning_shares) return null;
  if (win.winning_shares.length === 0) return 0;
  if (win.prize_amount == null || win.winning_shares.length !== 1) return null;
  const { amount } = win.winning_shares[0];
  return amount != null && Number.isFinite(amount) && amount >= 0 ? amount : null;
}

export function splitNote(win: Pick<Winning, 'split_status' | 'has_allocation'>): string | null {
  switch (win.split_status) {
    case 'awaiting_confirmation':
      return 'The split is on hold until the captain reviews the payments for this draw.';
    case 'no_eligible_payments':
      return 'No eligible payments were confirmed for this draw. The prize has not been split.';
    case 'allocated':
      if (win.has_allocation) return null;
  }
  return 'Individual shares for this draw are unverified.';
}
