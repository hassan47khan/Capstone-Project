/**
 * Billing history's rules (US-15, #56): the window it asks for, which bills
 * count, and the mock's past year.
 */
import type { Upcoming, UpcomingBill } from '@/api/analyticsTypes';
import { queryKeys, subscriptionWriteInvalidations } from '@/api/queryKeys';
import { MOCK_EMAILS } from '@/test/fixtures';
import { handleMockRequest } from '@/test/routes';
import {
  cancelMockSubscription,
  resetCreatedSubscriptions,
  upcomingRangeFor,
} from '@/test/subscriptionFixtures';

import {
  CLOCK_SKEW_DAYS,
  MAX_RANGE_DAYS,
  pastBillsFor,
  pastYearKey,
  pastYearRange,
  serverTodayFrom,
} from './pastBills';

const daysBetween = (a: string, b: string) =>
  (Date.parse(b) - Date.parse(a)) / 86_400_000;

function bill(over: Partial<UpcomingBill>): UpcomingBill {
  return {
    subscription_id: 'sub-a',
    name: 'A',
    category: null,
    service_mark: null,
    bill_date: '2026-09-12',
    days_until: -19,
    amount: null,
    billing_amount: { amount: '9.99', currency: 'USD' },
    billing_cycle: 'monthly',
    custom_cycle_count: null,
    custom_cycle_unit: null,
    is_trial: false,
    ...over,
  };
}

function upcoming(items: UpcomingBill[]): Upcoming {
  return {
    display_currency: 'USD',
    start: '2025-10-23',
    end: '2026-10-24',
    total: null,
    days: [],
    tracking_since: null,
    items,
  };
}

const plain = { id: 'sub-a', trial_ends_on: null };

describe('pastYearRange', () => {
  it('asks for the server maximum, ending past today so a slow clock still fits', () => {
    const range = pastYearRange('2026-10-23');
    expect(range).toEqual({ start: '2025-10-25', end: '2026-10-26' });
    expect(daysBetween(range.start, range.end)).toBe(MAX_RANGE_DAYS);
    // The window is built from the phone's date, so it has to reach past it:
    // a server whose today is ahead is still inside it, and the charges it
    // has made are asked for rather than silently left out.
    expect(daysBetween('2026-10-23', range.end)).toBe(CLOCK_SKEW_DAYS);
  });

  it('counts days, not months, across a leap day and a year end', () => {
    expect(pastYearRange('2028-03-01')).toEqual({
      start: '2027-03-04',
      end: '2028-03-04',
    });
    expect(pastYearRange('2026-12-31')).toEqual({
      start: '2026-01-02',
      end: '2027-01-03',
    });
    expect(daysBetween('2027-03-04', '2028-03-04')).toBe(MAX_RANGE_DAYS);
  });
});

describe('serverTodayFrom', () => {
  it("reads the server's today back off any bill: bill_date minus days_until", () => {
    expect(
      serverTodayFrom(upcoming([bill({ bill_date: '2026-09-12', days_until: -19 })])),
    ).toBe('2026-10-01');
    // Across a month end, and for a bill that is still to come.
    expect(
      serverTodayFrom(upcoming([bill({ bill_date: '2026-11-03', days_until: 33 })])),
    ).toBe('2026-10-01');
  });

  it('is null when the window came back empty: nothing to read it from', () => {
    expect(serverTodayFrom(upcoming([]))).toBeNull();
  });
});

describe('pastBillsFor', () => {
  it('keeps only this subscription, newest first, in its billing currency', () => {
    const data = upcoming([
      bill({ bill_date: '2026-08-12', days_until: -50 }),
      bill({ subscription_id: 'sub-b', bill_date: '2026-09-01', days_until: -30 }),
      bill({
        bill_date: '2026-09-12',
        days_until: -19,
        // The display-currency figure is not what the row shows.
        amount: { amount: '1.00', currency: 'USD' },
        billing_amount: { amount: '11.49', currency: 'EUR' },
      }),
    ]);
    expect(pastBillsFor(data, plain)).toEqual([
      { date: '2026-09-12', amount: { amount: '11.49', currency: 'EUR' } },
      { date: '2026-08-12', amount: { amount: '9.99', currency: 'USD' } },
    ]);
  });

  it("leaves out today's and later bills by the server's clock, not the phone's", () => {
    const data = upcoming([
      bill({ bill_date: '2026-10-22', days_until: -1 }),
      bill({ bill_date: '2026-10-23', days_until: 0 }),
      bill({ bill_date: '2026-10-24', days_until: 1 }),
    ]);
    expect(pastBillsFor(data, plain).map((b) => b.date)).toEqual(['2026-10-22']);
  });

  it('leaves out bills inside a free trial; the day it ends is the first charge', () => {
    const data = upcoming([
      bill({ bill_date: '2026-07-01', days_until: -114 }),
      bill({ bill_date: '2026-07-08', days_until: -107, is_trial: true }),
      bill({ bill_date: '2026-08-08', days_until: -76 }),
    ]);
    const trial = { id: 'sub-a', trial_ends_on: '2026-07-08' };
    expect(pastBillsFor(data, trial).map((b) => b.date)).toEqual([
      '2026-08-08',
      '2026-07-08',
    ]);
  });

  it('a trial still running has no bills yet', () => {
    const data = upcoming([bill({ bill_date: '2026-10-01', days_until: -22 })]);
    expect(pastBillsFor(data, { id: 'sub-a', trial_ends_on: '2026-10-30' })).toEqual([]);
  });
});

describe('caching', () => {
  it('lives under analytics, so any subscription write refreshes it', () => {
    expect(pastYearKey('2025-10-23').slice(0, 1)).toEqual(queryKeys.analytics.all);
    expect(subscriptionWriteInvalidations).toContainEqual(queryKeys.analytics.all);
  });
});

describe('the mock API (dev and tests)', () => {
  const auth = { authorization: `Bearer mock-access-${MOCK_EMAILS.full}` };
  const get = (query: Record<string, string>) =>
    handleMockRequest({
      method: 'GET',
      path: '/analytics/upcoming',
      headers: auth,
      query,
    });

  it("a range over a month is the store's past year: Netflix at $13.99 until Oct 1", () => {
    const data = upcomingRangeFor(MOCK_EMAILS.full, '2025-10-23', '2026-10-24');
    const netflix = data.items.filter((b) => b.subscription_id === 'sub-netflix');
    expect(netflix.map((b) => b.bill_date)).toEqual([
      '2025-11-12',
      '2025-12-12',
      '2026-01-12',
      '2026-02-12',
      '2026-03-12',
      '2026-04-12',
      '2026-05-12',
      '2026-06-12',
      '2026-07-12',
      '2026-08-12',
      '2026-09-12',
      '2026-10-12',
    ]);
    expect(netflix.at(-2)?.billing_amount).toEqual({ amount: '13.99', currency: 'USD' });
    // After the 2026-10-01 rise; days_until counts from the seed's today.
    expect(netflix.at(-1)).toMatchObject({
      billing_amount: { amount: '15.49', currency: 'USD' },
      days_until: 11,
    });
    // Soonest first across every subscription, like the server.
    const dates = data.items.map((b) => b.bill_date);
    expect(dates).toEqual([...dates].sort());
  });

  it('a trial converting is flagged on the day it ends (real seed: Hulu, Oct 3)', () => {
    const data = upcomingRangeFor(MOCK_EMAILS.full, '2026-09-01', '2026-11-30');
    const hulu = data.items.filter((b) => b.subscription_id === 'sub-hulu');
    expect(hulu.map((b) => [b.bill_date, b.is_trial])).toEqual([
      ['2026-10-03', true],
      ['2026-11-03', false],
    ]);
  });

  it('a cancelled subscription bills nothing on or after the day it was cancelled', () => {
    try {
      cancelMockSubscription(MOCK_EMAILS.full, 'sub-netflix');
      const data = upcomingRangeFor(MOCK_EMAILS.full, '2026-09-01', '2026-11-30');
      expect(
        data.items
          .filter((b) => b.subscription_id === 'sub-netflix')
          .map((b) => b.bill_date),
      ).toEqual(['2026-09-12']);
    } finally {
      resetCreatedSubscriptions();
    }
  });

  it('the route sends a long range to it, and a month to the Calendar', () => {
    const year = get({ start: '2025-10-23', end: '2026-10-24' });
    expect((year.body as Upcoming).start).toBe('2025-10-23');
    expect((year.body as Upcoming).items.length).toBeGreaterThan(20);

    const month = get({ start: '2026-10-01', end: '2026-10-31' });
    expect((month.body as Upcoming).start).toBe('2026-10-01');
    expect((month.body as Upcoming).end).toBe('2026-10-31');
  });
});
