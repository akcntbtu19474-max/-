export interface DurationParts {
  months: number;
  weeks: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  totalSeconds: number;
}

const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 86400;
const SECONDS_PER_WEEK = 7 * SECONDS_PER_DAY;
const SECONDS_PER_MONTH = 30 * SECONDS_PER_DAY;

/**
 * Splits a non-negative duration in seconds into calendar-friendly units:
 * months (30d), weeks (7d), days, hours, minutes, seconds.
 */
export function getDurationParts(totalSecondsInput: number | null | undefined): DurationParts | null {
  if (totalSecondsInput == null || !Number.isFinite(totalSecondsInput) || totalSecondsInput < 0) {
    return null;
  }
  const totalSeconds = Math.floor(totalSecondsInput);
  let remaining = totalSeconds;

  const months = Math.floor(remaining / SECONDS_PER_MONTH);
  remaining %= SECONDS_PER_MONTH;

  const weeks = Math.floor(remaining / SECONDS_PER_WEEK);
  remaining %= SECONDS_PER_WEEK;

  const days = Math.floor(remaining / SECONDS_PER_DAY);
  remaining %= SECONDS_PER_DAY;

  const hours = Math.floor(remaining / SECONDS_PER_HOUR);
  remaining %= SECONDS_PER_HOUR;

  const minutes = Math.floor(remaining / SECONDS_PER_MINUTE);
  const seconds = remaining % SECONDS_PER_MINUTE;

  return { months, weeks, days, hours, minutes, seconds, totalSeconds };
}

function formatUnit(
  value: number,
  singular: string,
  dual: string,
  plural: string
): string {
  if (value === 1) return singular;
  if (value === 2) return dual;
  return `${value} ${plural}`;
}

function joinHebrewParts(parts: string[]): string {
  if (parts.length === 0) return '0 שניות';
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return `${parts[0]} ו־${parts[1]}`;
  return `${parts.slice(0, -1).join(', ')} ו־${parts[parts.length - 1]}`;
}

/**
 * Formats seconds into natural dynamic Hebrew showing only relevant non-zero units:
 * - "8 שניות"
 * - "2 דקות ו־14 שניות"
 * - "3 שעות, 25 דקות ו־9 שניות"
 * - "2 ימים, 4 שעות, 12 דקות ו־30 שניות"
 * - "3 שבועות, יומיים, 5 שעות ו־20 דקות"
 * - "חודש, שבוע ו־3 ימים"
 *
 * When `alwaysIncludeSeconds` is true, seconds are appended even for long durations
 * so a live second-by-second ticker stays visibly responsive.
 */
export function formatDurationHeDetailed(
  totalSecondsInput: number | null | undefined,
  options?: { alwaysIncludeSeconds?: boolean }
): string {
  const partsData = getDurationParts(totalSecondsInput);
  if (!partsData) return '—';

  const { months, weeks, days, hours, minutes, seconds, totalSeconds } = partsData;
  if (totalSeconds === 0) return '0 שניות';

  const includeSeconds = Boolean(options?.alwaysIncludeSeconds);
  const parts: string[] = [];

  if (months > 0) parts.push(formatUnit(months, 'חודש', 'חודשיים', 'חודשים'));
  if (weeks > 0) parts.push(formatUnit(weeks, 'שבוע', 'שבועיים', 'שבועות'));
  if (days > 0) parts.push(formatUnit(days, 'יום', 'יומיים', 'ימים'));
  if (hours > 0) parts.push(formatUnit(hours, 'שעה', 'שעתיים', 'שעות'));
  if (minutes > 0) parts.push(formatUnit(minutes, 'דקה', '2 דקות', 'דקות'));

  const showSeconds =
    includeSeconds ||
    (months === 0 && weeks === 0 && seconds > 0) ||
    parts.length === 0;

  if (showSeconds && (seconds > 0 || parts.length === 0 || (includeSeconds && seconds === 0))) {
    parts.push(seconds === 1 ? 'שנייה אחת' : `${seconds} שניות`);
  }

  return joinHebrewParts(parts);
}

/**
 * Computes elapsed whole seconds from an ISO timestamp using wall-clock time.
 * Always immune to timer drift and browser tab throttling.
 */
export function computeElapsedSeconds(
  startIso: string | null | undefined,
  nowMs: number = Date.now()
): number | null {
  if (!startIso) return null;
  const startMs = Date.parse(startIso);
  if (Number.isNaN(startMs)) return null;
  return Math.max(0, Math.floor((nowMs - startMs) / 1000));
}
