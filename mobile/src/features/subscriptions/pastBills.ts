/**
 * Billing history (US-15, #56): the bills a subscription has had in the last
 * 12 months, newest first.
 *
 * Where the bills come from
 *   There is no per-subscription charges endpoint (backend Charge is built for
 *   US-19 only). GET /analytics/upcoming?start&end lists every bill in a date
 *   range, and for dates before the server's today it is "what was charged",
 *   at the price in effect on each date (the Calendar reads it the same way).
 *   One request covers every subscription, so each Detail screen reuses it.
 *
 * Which bills count, the same as Total spent on the server
 *   (backend/subscriptions/services/money.py, `_charges`):
 *   - before the server's today: `days_until < 0`, so the phone's clock never
 *     decides it;
 *   - not inside a free trial: a trial's schedule starts on its start date,
 *     but nothing is charged before `trial_ends_on`;
 *   - not on or after `cancelled_on`: the server already leaves those out.
 *
 * Kept in this folder so src/api (Hassan's) is not edited; it uses the
 * shared client, like features/calendar/calendarApi.ts.
 */
import type { ContractMoney, Upcoming } from '@/api/analyticsTypes';
import { request } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import type { DateOnly } from '@/api/types';

/** The server's longest range: `end` at most 366 days after `start`. */
export const MAX_RANGE_DAYS = 366;

/** One past bill, as the list shows it. */
export interface PastBill {
  date: DateOnly;
  /** In the billing currency on that date, like the Current Price row. */
  amount: ContractMoney;
}

function addDays(day: DateOnly, days: number): DateOnly {
  const [y = 0, m = 1, d = 1] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * The window to ask for: the 365 days before `today`, plus tomorrow. The
 * extra day covers a server whose today is ahead of the phone's (time zones);
 * `days_until` then drops whatever the server hasn't charged yet. 366 days in
 * all, the most the server allows.
 */
export function pastYearRange(today: DateOnly): { start: DateOnly; end: DateOnly } {
  return { start: addDays(today, 1 - MAX_RANGE_DAYS), end: addDays(today, 1) };
}

/**
 * Under `analytics`, so a change to any subscription (which invalidates
 * analytics) refreshes it too. Keyed by the window, not the subscription:
 * every Detail screen shares the one response.
 */
export const pastYearKey = (start: DateOnly) =>
  [...queryKeys.analytics.all, 'past-year', start] as const;

export function getPastYear(range: {
  start: DateOnly;
  end: DateOnly;
}): Promise<Upcoming> {
  return request<Upcoming>('/analytics/upcoming', { query: range });
}

/** This subscription's charged bills in the window, newest first. */
export function pastBillsFor(
  upcoming: Upcoming,
  sub: { id: string; trial_ends_on: DateOnly | null },
): PastBill[] {
  return upcoming.items
    .filter((bill) => bill.subscription_id === sub.id)
    .filter((bill) => bill.days_until < 0)
    .filter((bill) => !sub.trial_ends_on || bill.bill_date >= sub.trial_ends_on)
    .map((bill) => ({ date: bill.bill_date, amount: bill.billing_amount }))
    .sort((a, b) => b.date.localeCompare(a.date));
}
