import { ApiError } from './api-error.js';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function parseDateOnly(value: string, field = 'date'): Date {
  if (!DATE_PATTERN.test(value)) throw ApiError.badRequest(`${field} must use YYYY-MM-DD`);
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw ApiError.badRequest(`${field} is not a valid date`);
  }
  return date;
}

export function dateOnlyString(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function zonedParts(date: Date, timeZone: string): Record<string, number> {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const result: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') result[part.type] = Number(part.value);
  }
  return result;
}

function offsetMilliseconds(instant: Date, timeZone: string): number {
  const parts = zonedParts(instant, timeZone);
  const representedAsUtc = Date.UTC(
    parts.year ?? 0,
    (parts.month ?? 1) - 1,
    parts.day ?? 1,
    parts.hour ?? 0,
    parts.minute ?? 0,
    parts.second ?? 0,
  );
  return representedAsUtc - instant.getTime();
}

/** Converts branch-local wall time into an instant, including DST offset changes. */
export function localMinuteToUtc(workDate: Date, minute: number, timeZone: string): Date {
  if (!Number.isInteger(minute) || minute < 0 || minute >= 2_880) {
    throw ApiError.badRequest('schedule minute must be between 0 and 2879');
  }
  const date = dateOnlyString(workDate);
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const dayOffset = Math.floor(minute / 1_440);
  const minuteOfDay = minute % 1_440;
  const naiveUtc = Date.UTC(
    year,
    month - 1,
    day + dayOffset,
    Math.floor(minuteOfDay / 60),
    minuteOfDay % 60,
  );
  let candidate = new Date(naiveUtc);
  candidate = new Date(naiveUtc - offsetMilliseconds(candidate, timeZone));
  candidate = new Date(naiveUtc - offsetMilliseconds(candidate, timeZone));
  return candidate;
}

export function inclusiveUtcDayRange(from: string, to: string): { gte: Date; lt: Date } {
  const start = parseDateOnly(from, 'from');
  const end = parseDateOnly(to, 'to');
  if (end < start) throw ApiError.badRequest('to must not be before from');
  const afterEnd = new Date(end);
  afterEnd.setUTCDate(afterEnd.getUTCDate() + 1);
  return { gte: start, lt: afterEnd };
}
