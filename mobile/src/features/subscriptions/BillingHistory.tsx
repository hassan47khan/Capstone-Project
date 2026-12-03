/**
 * Billing history on Subscription Detail (US-15, #56): the bills charged in
 * the last 12 months, newest first. See pastBills.ts for where they come
 * from and which ones count.
 *
 * It loads when asked: Detail shows the section with "Show Billing History",
 * and the bills arrive in place on tap. The one request covers every
 * subscription for a year, so it isn't made each time Detail opens; once
 * loaded, opening it on another subscription is instant from the cache.
 *
 * States
 *   closed      the button, nothing fetched
 *   loading     a skeleton the height of a few rows
 *   failed      the section's own error with Try again (the rest of Detail
 *               stays), or the offline variant
 *   empty       "No billing history yet", plus the first charge date while a
 *               free trial is still running
 *   loaded      the 6 newest; Show All opens the rest in place
 *
 * The amounts are the price on file on each date, which is what Total spent
 * adds up. A charge confirmed at a different amount through "Was the charge
 * different?" only changes the price when it's the latest bill, so the
 * caption says where the figures come from.
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { formatDateLong, formatMoney } from '@/api/format';
import type { DateOnly } from '@/api/types';
import {
  Button,
  Card,
  ErrorState,
  SectionHeader,
  Skeleton,
  SkeletonGroup,
} from '@/components';
import { makeStyles, sizes, spacing } from '@/theme';

import {
  getPastYear,
  pastBillsFor,
  pastYearKey,
  pastYearRange,
  serverTodayFrom,
} from './pastBills';
import { localToday } from './today';

/** How many bills show before Show All. */
export const BILLS_SHOWN = 6;

export const BILLING_COPY = {
  title: 'Billing history (last 12 months)',
  show: 'Show Billing History',
  empty: 'No billing history yet',
  firstCharge: (date: string) => `The first charge is on ${date}.`,
  showAll: (count: number) => `Show All (${count})`,
  showFewer: 'Show Fewer',
  source: 'At the price on file on each bill date.',
  loading: 'Loading billing history',
} as const;

export function BillingHistory({
  subscription,
}: {
  subscription: { id: string; status: string; trial_ends_on: DateOnly | null };
}) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const range = pastYearRange(localToday());

  const bills = useQuery({
    queryKey: pastYearKey(range.start),
    queryFn: () => getPastYear(range),
    select: (data) => ({
      bills: pastBillsFor(data, subscription),
      // The clock that decided which bills count, for the copy that talks
      // about today. The phone's own date only if the window came back empty.
      today: serverTodayFrom(data) ?? localToday(),
    }),
    // Nothing is fetched until it's asked for.
    enabled: open,
  });

  let body;
  if (!open) {
    body = (
      <Button
        label={BILLING_COPY.show}
        variant="secondary"
        onPress={() => setOpen(true)}
        fullWidth
        testID="billing-show"
      />
    );
  } else if (bills.data) {
    const { bills: all, today } = bills.data;
    const shown = expanded ? all : all.slice(0, BILLS_SHOWN);
    body =
      all.length === 0 ? (
        <Card style={styles.card} testID="billing-empty">
          <Text style={styles.empty}>{BILLING_COPY.empty}</Text>
          {/* Still in a free trial: say when the first charge comes. Not once
              cancelled: a trial cancelled in time is never charged. On the
              server's today, the clock that decided the list is empty. */}
          {subscription.status !== 'cancelled' &&
          subscription.trial_ends_on &&
          subscription.trial_ends_on >= today ? (
            <Text style={styles.caption}>
              {BILLING_COPY.firstCharge(formatDateLong(subscription.trial_ends_on))}
            </Text>
          ) : null}
        </Card>
      ) : (
        <>
          <Card style={styles.rows} testID="billing-list">
            {shown.map((bill, index) => {
              const date = formatDateLong(bill.date);
              const amount = formatMoney(
                bill.amount.amount,
                bill.amount.currency,
              ).display;
              return (
                <View
                  key={`${bill.date}-${index}`}
                  // Read as one item: "Sep 12, 2026, $13.99".
                  accessible
                  accessibilityLabel={`${date}, ${amount}`}
                  style={[styles.row, index < shown.length - 1 ? styles.divider : null]}
                  testID="billing-row"
                >
                  <Text style={styles.label}>{date}</Text>
                  <Text style={styles.value}>{amount}</Text>
                </View>
              );
            })}
          </Card>
          <Text style={styles.caption}>{BILLING_COPY.source}</Text>
          {all.length > BILLS_SHOWN ? (
            <Button
              label={expanded ? BILLING_COPY.showFewer : BILLING_COPY.showAll(all.length)}
              variant="ghost"
              onPress={() => setExpanded((open) => !open)}
              testID="billing-toggle"
            />
          ) : null}
        </>
      );
    // Not while a retry is in flight: the query clears its error when the
    // fetch starts, so this falls through to the skeleton on its own. A test
    // holds a retry open to keep it that way.
  } else if (bills.isError) {
    body = (
      <ErrorState
        error={bills.error}
        onRetry={() => bills.refetch()}
        testID="billing-error"
      />
    );
  } else {
    body = (
      <SkeletonGroup label={BILLING_COPY.loading} testID="billing-loading">
        <Skeleton height={sizes.field * 2} />
      </SkeletonGroup>
    );
  }

  return (
    <View style={styles.section}>
      <SectionHeader title={BILLING_COPY.title} />
      {body}
    </View>
  );
}

const useStyles = makeStyles(({ colors, typography }) => ({
  section: {
    gap: spacing.sm,
  },
  // Like the price chart's empty card (07 §4): padding 16.
  card: {
    padding: spacing.lg,
    gap: spacing.sm,
  },
  // Like the detail rows (07 §4): no card padding; each row pads itself.
  rows: {
    padding: 0,
    gap: 0,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.md,
    // TODO(tokens): 07 §4 measures 14; the scale has 12 and 16.
    padding: spacing.md + 2,
  },
  divider: {
    borderBottomWidth: sizes.hairline,
    borderBottomColor: colors.border,
  },
  label: {
    ...typography.labelMd,
    color: colors.textMuted,
  },
  value: {
    ...typography.labelMd,
    color: colors.text,
  },
  empty: {
    ...typography.bodyMd,
    color: colors.textMuted,
  },
  caption: {
    ...typography.caption,
    color: colors.textMuted,
  },
}));
