import config from '../config/env';

export const businessTimezone = (): string => config.businessTimezone || 'America/Sao_Paulo';

function wallClock(instant: number, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
    seconds: parts.second,
  };
}

function offset(instant: number, timeZone: string): number {
  const { date, time, seconds } = wallClock(instant, timeZone);
  return Date.parse(`${date}T${time}:${seconds}Z`) - Math.floor(instant / 1000) * 1000;
}

export const localDate = (instant: Date, timeZone = businessTimezone()) =>
  wallClock(instant.getTime(), timeZone).date;
export const localTime = (instant: Date, timeZone = businessTimezone()) =>
  wallClock(instant.getTime(), timeZone).time;
export const localWeekday = (instant: Date, timeZone = businessTimezone()) =>
  instant.toLocaleDateString('en-US', { weekday: 'long', timeZone });

/**
 * Instant for a wall-clock date and time in a zone, independent of the server's zone.
 * A repeated time resolves to its first occurrence and a skipped one moves forward.
 * Malformed input yields an invalid Date.
 */
export function zonedTimeToUtc(date: string, time: string, timeZone = businessTimezone()): Date {
  const clock = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(time.trim());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !clock) return new Date(NaN);
  const guess = Date.parse(`${date}T${clock[1].padStart(2, '0')}:${clock[2]}:00Z`);
  if (Number.isNaN(guess)) return new Date(NaN);
  const day = 24 * 60 * 60 * 1000;
  const before = offset(guess - day, timeZone);
  const after = offset(guess + day, timeZone);
  const valid = [guess - before, guess - after].filter(
    (instant) => instant + offset(instant, timeZone) === guess,
  );
  return new Date(valid.length ? Math.min(...valid) : guess - before);
}
