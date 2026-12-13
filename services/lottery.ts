import { isValidDraw } from '../supabase/functions/_shared/gameRules.ts';
export { getNextDrawDateKey as getNextDrawDate } from '../utils/drawSchedule';
// Service functions for lottery draw data
import { supabase } from '../lib/supabase';
export interface LotteryDraw {
  id: string;
  game_type: 'powerball' | 'mega_millions';
  draw_date: string;
  winning_numbers: number[];
  bonus_number: number;
  multiplier: number | null;
  needs_review?: boolean;
  estimate?: number | null;
  estimate_updated_at?: string;
  created_at: string;
  updated_at?: string;
}
// NY Open Data API endpoints (free, no API key required)
const NY_OPEN_DATA = {
  powerball: 'https://data.ny.gov/resource/d6yy-54nr.json?$limit=1&$order=draw_date%20DESC',
  mega_millions: 'https://data.ny.gov/resource/5xaw-6ayf.json?$limit=1&$order=draw_date%20DESC',
};
async function fetchLatestFromNYOpenData(): Promise<{
  powerball: LotteryDraw | null;
  megaMillions: LotteryDraw | null;
}> {
  const results: { powerball: LotteryDraw | null; megaMillions: LotteryDraw | null } = {
    powerball: null,
    megaMillions: null,
  };
  try {
    const [pbResponse, mmResponse] = await Promise.all([
      fetch(NY_OPEN_DATA.powerball),
      fetch(NY_OPEN_DATA.mega_millions),
    ]);
    // Parse Powerball
    if (pbResponse.ok) {
      const pbData = await pbResponse.json();
      if (Array.isArray(pbData) && pbData.length > 0) {
        const r = pbData[0];
        const parts = r.winning_numbers.trim().split(/\s+/).map(Number);
        if (parts.length === 6) {
          results.powerball = {
            id: `ny-pb-${r.draw_date}`,
            game_type: 'powerball',
            draw_date: r.draw_date.split('T')[0],
            winning_numbers: parts.slice(0, 5),
            bonus_number: parts[5],
            multiplier: r.multiplier ? parseInt(r.multiplier, 10) : null,

            created_at: new Date().toISOString(),
          };
        }
      }
    }
    // Parse Mega Millions
    if (mmResponse.ok) {
      const mmData = await mmResponse.json();
      if (Array.isArray(mmData) && mmData.length > 0) {
        const r = mmData[0];
        const parts = r.winning_numbers.trim().split(/\s+/).map(Number);
        results.megaMillions = {
          id: `ny-mm-${r.draw_date}`,
          game_type: 'mega_millions',
          draw_date: r.draw_date.split('T')[0],
          winning_numbers: parts,
          bonus_number: Number(r.mega_ball),
          multiplier: r.multiplier ? parseInt(r.multiplier, 10) : null,

          created_at: new Date().toISOString(),
        };
      }
    }
  } catch (error) {
    console.error('Error fetching from NY Open Data:', error);
  }
  return results;
}
function validated(draw: LotteryDraw | null): draw is LotteryDraw {
  return !!draw && !draw.needs_review && isValidDraw(draw.game_type, draw.draw_date, draw.winning_numbers, draw.bonus_number);
}

function pickNewerDraw(stored: LotteryDraw | null, external: LotteryDraw | null) {
  if (validated(external) && (!stored || external.draw_date > stored.draw_date)) return external;
  return validated(stored) ? stored : null;
}

export async function getLatestDraws(): Promise<{
  powerball: LotteryDraw | null;
  megaMillions: LotteryDraw | null;
}> {
  // Fetch from BOTH Supabase and NY Open Data API in parallel so we always
  // show the freshest results even if the cron job hasn't run yet.
  const [pbResult, mmResult, apiResults, estimates] = await Promise.all([
    supabase
      .from('lottery_draws')
      .select('*')
      .eq('game_type', 'powerball')
      .order('draw_date', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('lottery_draws')
      .select('*')
      .eq('game_type', 'mega_millions')
      .order('draw_date', { ascending: false })
      .limit(1)
      .maybeSingle(),
    fetchLatestFromNYOpenData(),
    supabase.from('jackpot_estimates').select('game_type,amount,updated_at'),
  ]);
  if (pbResult.error) {
    console.error('Error fetching Powerball:', pbResult.error);
  }
  if (mmResult.error) {
    console.error('Error fetching Mega Millions:', mmResult.error);
  }

  // Never let the external fallback override a stored review hold.
  const powerball = pbResult.error ? null : pickNewerDraw(pbResult.data, apiResults.powerball);
  const megaMillions = mmResult.error ? null : pickNewerDraw(mmResult.data, apiResults.megaMillions);
  for (const estimate of estimates.data ?? []) {
    const draw = estimate.game_type === 'powerball' ? powerball : megaMillions;
    if (draw) {
      draw.estimate = estimate.amount;
      draw.estimate_updated_at = estimate.updated_at;
    }
  }
  return { powerball, megaMillions };
}
export async function getDrawHistory(
  gameType: 'powerball' | 'mega_millions',
  limit: number = 10
): Promise<LotteryDraw[]> {
  const { data, error } = await supabase
    .from('lottery_draws')
    .select('*')
    .eq('game_type', gameType)
    .order('draw_date', { ascending: false })
    .limit(limit);
  if (error) {
    console.error('Error fetching history:', error);
    throw error;
  }
  return (data ?? []).filter(validated);
}
// Fetch draws by specific dates for a game type (used by ticket checker)
export async function getDrawsByDates(
  gameType: 'powerball' | 'mega_millions',
  dates: string[]
): Promise<LotteryDraw[]> {
  if (dates.length === 0) return [];
  const draws: LotteryDraw[] = [];
  for (let i = 0; i < dates.length; i += 100) {
    const { data, error } = await supabase.from('lottery_draws').select('*')
      .eq('game_type', gameType).in('draw_date', dates.slice(i, i + 100));
    if (error) throw error;
    draws.push(...(data ?? []));
  }
  return draws;
}

export function formatJackpot(amount: number | null): string {
  if (amount === null || amount === undefined) return 'Jackpot Pending';
  if (amount >= 1_000_000_000) {
    return `$${(amount / 1_000_000_000).toFixed(1)} BILLION`;
  } else if (amount >= 1_000_000) {
    return `$${Math.round(amount / 1_000_000)} MILLION`;
  } else {
    return `$${amount.toLocaleString()}`;
  }
}
export function formatDrawDate(dateString: string): string {
  const date = new Date(dateString + 'T00:00:00');
  return date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });
}
export function formatTimeAgo(dateString: string | undefined | null): string {
  if (!dateString) return '';
  const now = Date.now();
  const then = new Date(dateString).getTime();
  const diffMs = now - then;
  if (diffMs < 0) return 'just now';
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}
