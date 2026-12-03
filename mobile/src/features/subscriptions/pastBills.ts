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

/**
 * How far the server's today may run ahead of the phone's and still be inside
 * the window we ask for.
 *
 * The window has to be built from the phone's date, because it is the only
 * date we have before the first request. A device whose clock is slow would
 * otherwise ask for a window that ends before the charges it is meant to
 * show, and those charges would be missing with nothing to say so. Spending
 * the slack at the recent end instead costs the oldest two days of the year —
 * a sliver only an annual bill can land in, and one it leaves within two days
 * anyway. `days_until` still decides what counts.
 */
export const CLOCK_SKEW_DAYS = 3;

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
 * The window to ask for, the widest the server allows: it ends
 * `CLOCK_SKEW_DAYS` after the phone's `today`, so a server whose today is
 * ahead (time zones, or a slow device clock) is still inside it, and runs
 * back MAX_RANGE_DAYS from there. `days_until` then drops whatever the server
 * hasn't charged yet.
 */
export function pastYearRange(today: DateOnly): { start: DateOnly; end: DateOnly } {
  const end = addDays(today, CLOCK_SKEW_DAYS);
  return { start: addDays(end, -MAX_RANGE_DAYS), end };
}

/**
 * The server's own today, read back from any bill in the response:
 * `bill_date` minus `days_until`. Null when the account has no bills in the
 * window at all, which is the one case where there is nothing to read it from.
 *
 * It lets the screen talk about today — "the first charge is on …" — on the
 * same clock that decided which bills count, rather than the phone's.
 */
export function serverTodayFrom(upcoming: Upcoming): DateOnly | null {
  const bill = upcoming.items[0];
  return bill ? addDays(bill.bill_date, -bill.days_until) : null;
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
