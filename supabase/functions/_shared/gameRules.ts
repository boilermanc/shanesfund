export type Game = 'powerball' | 'mega_millions';
export type Jurisdiction = 'fixed' | 'CA' | null;
export const MEGA_CHANGE = '2025-04-08';
export const DRAW_DAYS = { powerball: [1, 3, 6], mega_millions: [2, 5] };
export const GAME_RULES = {
  powerball: { mainMax: 69, bonusMax: 26, bonusName: 'Powerball' },
  mega_millions: { mainMax: 70, bonusMax: 24, bonusName: 'Mega Ball' },
};
export const MULTIPLIERS = [2, 3, 4, 5, 10];

export function isDrawDay(game: Game, date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const day = new Date(date + 'T00:00:00Z');
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === date
    && DRAW_DAYS[game].includes(day.getUTCDay());
}

export function isValidDraw(game: string, date: string, balls: number[], bonus: number): boolean {
  if (game !== 'powerball' && game !== 'mega_millions') return false;
  const rules = GAME_RULES[game];
  const maxBonus = game === 'mega_millions' && date < MEGA_CHANGE ? 25 : rules.bonusMax;
  return isDrawDay(game, date) && Array.isArray(balls) && balls.length === 5
    && new Set(balls).size === 5 && balls.every(n => Number.isInteger(n) && n >= 1 && n <= rules.mainMax)
    && Number.isInteger(bonus) && bonus >= 1 && bonus <= maxBonus;
}

export function determinePrizeTier(matches: number, bonus: boolean): string | null {
  if (matches === 5 && bonus) return 'jackpot';
  if (matches === 0 && bonus) return 'match_bonus';
  if (matches < 3 && !bonus) return null;
  return `match_${matches}${bonus ? '_bonus' : ''}`;
}

// Fixed-prize tables, before multiplying. See megamillions.com/How-to-Play.aspx and powerball.com.
const powerball: Record<string, number> = {
  match_5: 1_000_000, match_4_bonus: 50_000, match_4: 100, match_3_bonus: 100,
  match_3: 7, match_2_bonus: 7, match_1_bonus: 4, match_bonus: 4,
};
const mega: Record<string, number> = {
  match_5: 1_000_000, match_4_bonus: 10_000, match_4: 500, match_3_bonus: 200,
  match_3: 10, match_2_bonus: 10, match_1_bonus: 7, match_bonus: 5,
};
const oldMega = { ...mega, match_1_bonus: 4, match_bonus: 2 };

// A match can be known while its amount is unverified. Never use an advertised jackpot.
export function calculatePrize(game: Game, drawDate: string, tier: string,
  multiplier?: number | null, drawMultiplier?: number | null, jurisdiction?: string | null): number | null {
  if (tier === 'jackpot' || jurisdiction !== 'fixed') return null;
  if (game === 'powerball') {
    const base = powerball[tier];
    if (!base || (multiplier != null && ![1, ...MULTIPLIERS].includes(multiplier))) return null;
    // 1 indicates Power Play was purchased. Legacy values >1 also indicate purchase.
    if (multiplier == null) return base;
    if (tier === 'match_5') return 2_000_000;
    return drawMultiplier && MULTIPLIERS.includes(drawMultiplier) ? base * drawMultiplier : null;
  }
  const legacy = drawDate < MEGA_CHANGE;
  const table: Record<string, number> = legacy ? oldMega : mega;
  const base = table[tier];
  if (!base) return null;
  if (legacy && multiplier == null) return base;
  const factor = legacy ? drawMultiplier : multiplier;
  if (!factor || !MULTIPLIERS.includes(factor) || (legacy && factor === 10)) return null;
  return base * factor;
}
