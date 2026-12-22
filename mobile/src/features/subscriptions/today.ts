/**
 * The phone's own date as "YYYY-MM-DD": for dates the user picks ("start date
 * can't be in the future") and for the day something happened. In its own file
 * so tests can pin a fixed date; otherwise a test that passes today could fail
 * next year.
 */
import type { DateOnly } from '@/api/types';

export function localToday(now: Date = new Date()): DateOnly {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}
