/**
 * Turns a subscription's history into what the price chart draws (07 §4).
 *
 * Plain functions, no React, so they are easy to test.
 *
 * No money math: prices stay decimal strings. We only ever ask "which price
 * is higher?", and answer it by comparing the digits as text.
 *
 * Dates: an event's day is the user's own (see dateOf), so `today` must be the
 * phone's date too (localToday). Mixing in a UTC date would date a change made
 * this evening tomorrow, or push it outside the window.
 */
import { formatDateSpoken, formatMoney } from '@/api/format';
import type { CurrencyCode, DateOnly, MoneyString } from '@/api/types';

import type { HistoryEvent, HistoryValue } from './api';
import { localToday } from './today';

// The chart shows the last 12 months (07 §4).
export const CHART_MONTHS = 12;

const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

// --- Comparing prices without turning them into numbers -------------------

// "015.4" -> whole "15", fraction "4".
function splitDecimal(value: MoneyString): { whole: string; fraction: string } {
  const [rawWhole = '0', rawFraction = ''] = value.trim().split('.');
  return { whole: rawWhole.replace(/^0+(?=\d)/, '') || '0', fraction: rawFraction };
}

// One spelling per value: "15.50", "15.5" and "015.5" all become "15.5".
export function normalizeDecimal(value: MoneyString): MoneyString {
  const { whole, fraction } = splitDecimal(value);
  const trimmed = fraction.replace(/0+$/, '');
  return trimmed ? `${whole}.${trimmed}` : whole;
}

/**
 * Orders two prices: negative if a < b, 0 if equal, positive if a > b.
 * Pads both to the same length, then compares the digits as text,
 * so "9.5" < "10.00" and "15.49" equals "15.490".
 */
export function compareDecimal(a: MoneyString, b: MoneyString): number {
  const x = splitDecimal(a);
  const y = splitDecimal(b);
  const wholeLength = Math.max(x.whole.length, y.whole.length);
  const fractionLength = Math.max(x.fraction.length, y.fraction.length);
  const left =
    x.whole.padStart(wholeLength, '0') + x.fraction.padEnd(fractionLength, '0');
  const right =
    y.whole.padStart(wholeLength, '0') + y.fraction.padEnd(fractionLength, '0');
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

// --- Calendar dates ---------------------------------------------------------

/**
 * The day an event happened, the same rule as the server's `event_day`
 * (backend/core/clock.py). Exactly midnight UTC is a calendar day somebody
 * chose ("the price changes on Oct 1"), and is that day everywhere. Any other
 * time is a moment, and falls on the phone's own day: 9 PM on Oct 22 in New
 * York is already Oct 23 in UTC, but not to the person who made the change.
 */
export function dateOf(instant: string): DateOnly {
  if (/T00:00:00(\.0+)?(Z|\+00:00)$/.test(instant)) return instant.slice(0, 10);
  return localToday(new Date(instant));
}

// "2026-10-01" -> { year: 2026, month: 10, day: 1 }
function parts(date: DateOnly): { year: number; month: number; day: number } {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  return { year, month, day };
}

// Whole days from one calendar date to another.
export function daysBetween(from: DateOnly, to: DateOnly): number {
  const a = parts(from);
  const b = parts(to);
  const ms = Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day);
  return Math.round(ms / 86_400_000);
}

// The same day `months` earlier. Mar 31 minus 1 month -> Feb 28 (or 29).
export function monthsBefore(date: DateOnly, months: number): DateOnly {
  const { year, month, day } = parts(date);
  const index = year * 12 + (month - 1) - months;
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  const lastDayOfMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const d = Math.min(day, lastDayOfMonth);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// "2025-10-23" -> "Oct 2025". The chart's left-hand label.
export function formatMonthYear(date: DateOnly): string {
  const { year, month } = parts(date);
  return `${(MONTHS_LONG[month - 1] ?? '').slice(0, 3)} ${year}`;
}

// --- The chart's data -------------------------------------------------------

/**
 * The currency a recorded price was charged in. Events record it; a
 * `price_change` from before the server did has only the price, so it falls
 * back to the subscription's current billing currency.
 */
export function currencyOf(
  value: HistoryValue | null | undefined,
  fallback: CurrencyCode,
): CurrencyCode {
  return value?.currency ?? fallback;
}

// On `date`, the price became `price`, in `currency`.
export interface PriceStep {
  date: DateOnly;
  price: MoneyString;
  currency: CurrencyCode;
}

export interface PriceSeries {
  rangeStart: DateOnly; // left edge: 12 months before today
  today: DateOnly; // right edge
  // Where the line starts: rangeStart, or later if the subscription began
  // inside the window or the price before the first change is unknown
  // (then we don't invent an earlier segment).
  lineStart: DateOnly;
  startPrice: MoneyString; // the price at lineStart
  startCurrency: CurrencyCode;
  steps: PriceStep[]; // real changes after lineStart, up to today, oldest first
}

// A price change, with the price before it when the server sent one.
interface PriceChange extends PriceStep {
  previous: Price | undefined;
  at: string; // the exact instant, to order two changes on the same day
}

// Every price or currency change, oldest first (by exact time, not just the day).
// A currency_change is a step too: the price may be the same, the money isn't.
function priceChanges(history: HistoryEvent[], currency: CurrencyCode): PriceChange[] {
  const changes: PriceChange[] = [];
  for (const event of history) {
    const price = event.new_value?.price;
    const kind = event.event_type;
    if ((kind === 'price_change' || kind === 'currency_change') && price) {
      const before = event.old_value?.price;
      changes.push({
        date: dateOf(event.occurred_at),
        price,
        currency: currencyOf(event.new_value, currency),
        previous:
          before === undefined
            ? undefined
            : { price: before, currency: currencyOf(event.old_value, currency) },
        at: event.occurred_at,
      });
    }
  }
  // Compare as times, not text: "…00Z" and "…00.123456Z" sort wrongly as text.
  return changes.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

type Price = { price: MoneyString; currency: CurrencyCode };

/**
 * The last 12 months of a subscription's price.
 *
 * @param history    the detail's history (any order)
 * @param current    today's billing price and currency, used when the history
 *                   has no prices, and for prices that don't record a currency
 * @param startDate  the subscription's start_date, used if there's no `created` event
 * @param today      today's date on this phone, the same clock as dateOf
 */
export function buildPriceSeries(
  history: HistoryEvent[],
  current: Price,
  startDate: DateOnly,
  today: DateOnly,
): PriceSeries {
  const rangeStart = monthsBefore(today, CHART_MONTHS);
  const changes = priceChanges(history, current.currency);
  const created = history.find((e) => e.event_type === 'created');

  // When it began: the `created` event (a trial's start_date is its first
  // charge, which can be after today), else start_date. Never after today.
  let began = created ? dateOf(created.occurred_at) : startDate;
  if (began > today) began = today;
  // No line for the months before it existed.
  let lineStart = began > rangeStart ? began : rangeStart;

  // The opening price: the `created` event, else the price before the first change.
  const createdPrice = created?.new_value?.price;
  const firstPrevious = changes[0]?.previous;
  let start: Price | undefined =
    createdPrice !== undefined
      ? {
          price: createdPrice,
          currency: currencyOf(created?.new_value, current.currency),
        }
      : firstPrevious;
  // ...updated by every change up to lineStart.
  for (const change of changes) {
    if (change.date <= lineStart) start = change;
  }

  let steps: PriceStep[] = changes
    .filter((c) => c.date > lineStart && c.date <= today)
    .map(({ date, price, currency }) => ({ date, price, currency }));

  if (!start) {
    const [first, ...rest] = steps;
    // Price before the first change is unknown: start the line at that change.
    if (first) {
      start = first;
      lineStart = first.date;
      steps = rest;
    } else {
      // No price events at all: a flat line at today's price.
      start = current;
    }
  }

  // Drop "changes" to the same value ("15.5" -> "15.50"): not a step on the
  // chart, and not something to announce as an increase or a decrease. The
  // same number in another currency ($10.99 -> €10.99) is a real change.
  const real: PriceStep[] = [];
  let previous: Price = start;
  for (const step of steps) {
    if (
      compareDecimal(step.price, previous.price) !== 0 ||
      step.currency !== previous.currency
    ) {
      real.push(step);
    }
    previous = step;
  }

  return {
    rangeStart,
    today,
    lineStart,
    startPrice: start.price,
    startCurrency: start.currency,
    steps: real,
  };
}

/**
 * Ranks each distinct price from lowest (0) up, so the chart can draw a
 * higher price higher. The line shows order, not scale: the exact prices
 * are written on the chart and in the text summary.
 *
 * Keyed by normalizeDecimal, so "15.5" and "15.50" share one level. Look
 * prices up with levelOf, which normalizes the same way.
 */
export function priceLevels(series: PriceSeries): Map<MoneyString, number> {
  const distinct = new Set(
    [series.startPrice, ...series.steps.map((s) => s.price)].map(normalizeDecimal),
  );
  const sorted = [...distinct].sort(compareDecimal);
  return new Map(sorted.map((price, rank) => [price, rank]));
}

// A price's level from priceLevels (0 if somehow missing).
export function levelOf(levels: Map<MoneyString, number>, price: MoneyString): number {
  return levels.get(normalizeDecimal(price)) ?? 0;
}

// --- What a screen reader hears (07 §11) ------------------------------------

/**
 * The chart in one sentence, covering exactly what the chart shows:
 * "Price history for the last 12 months: $13.99, increased to $15.49 on October 1, 2026."
 */
export function describePriceHistory(series: PriceSeries): string {
  // Each price in the currency it was recorded in.
  const money = (price: MoneyString, currency: CurrencyCode) =>
    formatMoney(price, currency).display;

  let sentence = `Price history for the last 12 months: ${money(series.startPrice, series.startCurrency)}`;
  if (series.lineStart !== series.rangeStart) {
    sentence += ` from ${formatDateSpoken(series.lineStart)}`;
  }
  if (series.steps.length === 0) return `${sentence}, with no changes.`;

  let previous: { price: MoneyString; currency: CurrencyCode } = {
    price: series.startPrice,
    currency: series.startCurrency,
  };
  series.steps.forEach((step, index) => {
    // Up or down only means something within one currency.
    const direction =
      step.currency !== previous.currency
        ? 'changed'
        : compareDecimal(step.price, previous.price) > 0
          ? 'increased'
          : 'decreased';
    const joiner = index === 0 ? ', ' : ', then ';
    sentence += `${joiner}${direction} to ${money(step.price, step.currency)} on ${formatDateSpoken(step.date)}`;
    previous = step;
  });

  return `${sentence}.`;
}
