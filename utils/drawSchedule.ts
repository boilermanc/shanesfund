import { DRAW_DAYS, isDrawDay, type Game as GameType } from '../supabase/functions/_shared/gameRules.ts';

const CUTOFF_HOURS = { powerball: { hour: 22, minute: 59 }, mega_millions: { hour: 23, minute: 0 } };
const eastern = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function easternParts(date: Date) {
  const parts = Object.fromEntries(eastern.formatToParts(date).map(({ type, value }) => [type, value]));
  return { key: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

export function getEasternDateKey(now = new Date()): string {
  return easternParts(now).key;
}

// Resolve the UTC offset at noon on the draw date, after any US DST transition.
export function getDrawInstant(game: GameType, key: string): Date {
  const noon = Date.parse(key + 'T12:00:00Z');
  const { hour, minute } = CUTOFF_HOURS[game];
  return new Date(noon + (hour * 60 + minute - easternParts(new Date(noon)).minutes) * 60000);
}

export function isDrawClosed(game: GameType, key: string, now = new Date()): boolean {
  return !isDrawDay(game, key) || now >= getDrawInstant(game, key);
}

export function getUpcomingDrawDates(game: GameType, count: number, now = new Date()): Date[] {
  // UTC midnights represent calendar labels only. Advance calendar days, never local instants.
  const first = Date.parse(getEasternDateKey(now) + 'T00:00:00Z');
  const dates: Date[] = [];
  for (let i = 0; dates.length < count && i <= count * 7; i++) {
    const day = new Date(first + i * 86400000);
    if (!isDrawClosed(game, day.toISOString().slice(0, 10), now)) dates.push(day);
  }
  return dates;
}

export function getNextDrawDate(game: GameType, now = new Date()): Date {
  return getUpcomingDrawDates(game, 1, now)[0];
}

export function getNextDrawDateKey(game: GameType, now = new Date()): string {
  return getNextDrawDate(game, now).toISOString().slice(0, 10);
}

export function getDrawDays(game: GameType): string[] {
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return DRAW_DAYS[game].map(d => names[d]);
}

export function getDrawSchedule(game: GameType) {
  const { hour, minute } = CUTOFF_HOURS[game];
  return { days: getDrawDays(game), cutoffTime: `${hour % 12}:${String(minute).padStart(2, '0')} PM ET` };
}

export function formatDrawDate(date: Date): string {
  return date.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
}
