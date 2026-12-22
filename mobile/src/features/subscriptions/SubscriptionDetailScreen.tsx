/**
 * Subscription detail (handoff 07 §4; US-7, US-16). Figma `4:3246`.
 *
 * One request: GET /subscriptions/{id}. It already includes the monthly
 * equivalent, the total spent and the history, all worked out by the server.
 * This screen only formats them.
 *
 * States (07 §9)
 *   loading     skeletons for the header, rows and chart
 *   loaded      header with the ⋯ menu (Delete), detail rows, price history
 *               chart, billing history (BillingHistory.tsx, US-15), Edit,
 *               Mark as cancelled
 *   cancelled   "Cancelled" badge, a Saved per year row, no Mark as cancelled
 *   not found   "Not found" + Go back (404 means missing OR not yours)
 *   failed      full-screen error + Try again
 *   offline     the saved copy stays, with a note; Edit, Mark as cancelled and
 *               Delete are disabled with a reason
 *
 * Not yet: Reactivate, which 07 §9 wants as the primary on a cancelled
 * subscription but has no endpoint yet.
 */
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Ellipsis } from 'lucide-react-native';
import { Pressable, Text, View } from 'react-native';

import { ApiError } from '@/api/errors';
import { formatDateLong, formatMoney, formatTimeOfDay } from '@/api/format';
import { queryKeys } from '@/api/queryKeys';
import {
  Badge,
  Button,
  Card,
  CategoryBadge,
  ErrorState,
  Header,
  Screen,
  SectionHeader,
  ServiceMark,
  Skeleton,
  SkeletonGroup,
} from '@/components';
import type { AppStackParamList } from '@/navigation/types';
import {
  CATEGORY_SLUGS,
  makeStyles,
  radius,
  sizes,
  spacing,
  useTheme,
  type Category,
} from '@/theme';

import { getSubscription, type SubscriptionDetail } from './api';
import { BillingHistory } from './BillingHistory';
import { describeCycle } from './formRules';
import { PriceHistoryChart } from './PriceHistoryChart';
import { CancelSubscriptionSheet } from './CancelSubscriptionSheet';
import { DeleteSubscriptionSheet } from './DeleteSubscriptionSheet';
import { buildPriceSeries, describePriceHistory } from './priceHistory';
import { localToday } from './today';

export const DETAIL_COPY = {
  title: 'Subscription Detail',
  priceHistory: 'Price history (last 12 months)',
  edit: 'Edit Subscription',
  markCancelled: 'Mark as Cancelled',
  // 11 §2.6's second way into Shared plans. Hidden once cancelled: there is
  // no recurring bill left to split.
  split: 'Split This Plan',
  offline: 'Connect to the internet to make changes.',
  more: 'More Options',
  stalePrefix: 'Showing saved details from',
  loading: 'Loading subscription',
} as const;

type Navigation = NativeStackNavigationProp<AppStackParamList>;
type Route = RouteProp<AppStackParamList, 'SubscriptionDetail'>;

// --- Small helpers ------------------------------------------------------------

/** The category slug as a known theme category, or null ("Uncategorized"). */
function knownCategory(slug: string | undefined): Category | null {
  return CATEGORY_SLUGS.find((c) => c === slug) ?? null;
}

/** "Active", "Trial" or "Cancelled", with the badge colour for each. */
function statusBadge(sub: SubscriptionDetail) {
  if (sub.status === 'cancelled') return { label: 'Cancelled', tone: 'neutral' as const };
  if (sub.is_trial) return { label: 'Trial', tone: 'warning' as const };
  return { label: 'Active', tone: 'success' as const };
}

// --- The screen -------------------------------------------------------------

export function SubscriptionDetailScreen() {
  const styles = useStyles();
  const navigation = useNavigation<Navigation>();
  const { id } = useRoute<Route>().params;
  const { colors } = useTheme();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const detail = useQuery({
    queryKey: queryKeys.subscriptions.detail(id),
    queryFn: () => getSubscription(id),
  });

  const close = () => navigation.goBack();
  const header = <Header title={DETAIL_COPY.title} onClose={close} />;

  // Nothing loaded and it failed, or it's gone (a 404 even with a saved copy:
  // deleted elsewhere, so the old copy would mislead): one full-screen error.
  const notFound = detail.error instanceof ApiError && detail.error.status === 404;
  if (detail.isError && (!detail.data || notFound)) {
    return (
      <Screen edges={['top', 'bottom']} testID="detail-screen">
        {header}
        <ErrorState
          error={detail.error}
          // A 404 cannot be retried; its button says "Go back".
          onRetry={notFound ? close : () => detail.refetch()}
          testID="detail-error"
        />
      </Screen>
    );
  }

  // Still loading the first time.
  if (!detail.data) {
    return (
      <Screen edges={['top', 'bottom']} testID="detail-screen">
        {header}
        <SkeletonGroup label={DETAIL_COPY.loading} testID="detail-loading">
          <View style={styles.hero}>
            <Skeleton shape="mark" width={sizes.markLarge} height={sizes.markLarge} />
            <Skeleton width="50%" />
          </View>
          <Skeleton height={sizes.field * 4} />
          <Skeleton height={sizes.field * 2} />
        </SkeletonGroup>
      </Screen>
    );
  }

  const sub = detail.data;
  // A refresh failed but we still have the saved copy: keep showing it.
  const stale = detail.isError;
  const offline = stale && detail.error instanceof ApiError && detail.error.isOffline;
  const badge = statusBadge(sub);
  // UTC, the same clock as the history events (see priceHistory.ts).
  const series = buildPriceSeries(
    sub.history,
    { price: sub.billing_price, currency: sub.billing_currency },
    sub.start_date,
    localToday(),
  );

  return (
    <Screen
      edges={['top', 'bottom']}
      testID="detail-screen"
      onRefresh={() => detail.refetch()}
      refreshing={detail.isRefetching}
      contentStyle={styles.content}
    >
      <Header
        title={DETAIL_COPY.title}
        onClose={close}
        action={
          // 07 §4: Delete lives here, away from Edit.
          <Pressable
            onPress={() => setMenuOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={DETAIL_COPY.more}
            hitSlop={(sizes.minTouch - sizes.headerButton) / 2}
            style={({ pressed }) => [styles.more, pressed && styles.morePressed]}
            testID="detail-more"
          >
            <Ellipsis size={sizes.iconSmall} color={colors.text} strokeWidth={2} />
          </Pressable>
        }
      />

      {stale ? (
        <Text style={styles.note} accessibilityLiveRegion="polite" testID="detail-stale">
          {DETAIL_COPY.stalePrefix} {formatTimeOfDay(detail.dataUpdatedAt)}
        </Text>
      ) : null}

      {/* Service mark, name and status (07 §4). */}
      <View style={styles.hero}>
        <ServiceMark
          name={sub.name}
          mark={sub.service_mark?.mark}
          brand={
            sub.service_mark
              ? { tint: sub.service_mark.tint_hex, ink: sub.service_mark.brand_hex }
              : undefined
          }
          size="large"
        />
        <Text style={styles.name} accessibilityRole="header">
          {sub.name}
        </Text>
        <Badge label={badge.label} tone={badge.tone} testID="detail-status" />
      </View>

      <DetailRows sub={sub} />

      {/* Price history (07 §4). */}
      <View style={styles.section}>
        <SectionHeader title={DETAIL_COPY.priceHistory} />
        <PriceHistoryChart
          series={series}
          // Describes the same 12 months the chart shows (07 §11).
          summary={describePriceHistory(series)}
        />
      </View>

      {/* Billing history (US-15): its own request, loading and error. */}
      <BillingHistory subscription={sub} />

      {/* Actions (07 §4): Edit, then Mark as cancelled. Delete goes in the ⋯ menu. */}
      <View style={styles.actions}>
        <Button
          label={DETAIL_COPY.edit}
          onPress={() => navigation.navigate('EditSubscription', { id: sub.id })}
          disabled={offline}
          accessibilityHint={offline ? DETAIL_COPY.offline : undefined}
          fullWidth
          testID="detail-edit"
        />
        {sub.status !== 'cancelled' ? (
          <Button
            label={DETAIL_COPY.markCancelled}
            variant="secondary"
            onPress={() => setCancelOpen(true)}
            disabled={offline}
            accessibilityHint={offline ? DETAIL_COPY.offline : undefined}
            fullWidth
            testID="detail-cancel"
          />
        ) : null}
        {sub.status !== 'cancelled' ? (
          <Button
            label={DETAIL_COPY.split}
            variant="secondary"
            // Shared plans lives in the Settings tab (11 §2.6), so this leaves
            // the modal and lands there with the sheet already filled in.
            onPress={() =>
              navigation.navigate('MainTabs', {
                screen: 'Settings',
                params: {
                  screen: 'SharedPlans',
                  params: { splitSubscriptionId: sub.id },
                },
              })
            }
            disabled={offline}
            accessibilityHint={offline ? DETAIL_COPY.offline : undefined}
            fullWidth
            testID="detail-split"
          />
        ) : null}
        {offline ? <Text style={styles.note}>{DETAIL_COPY.offline}</Text> : null}
      </View>

      <CancelSubscriptionSheet
        visible={cancelOpen}
        id={sub.id}
        name={sub.name}
        onClose={() => setCancelOpen(false)}
      />
      <DeleteSubscriptionSheet
        visible={menuOpen}
        subscription={sub}
        offline={offline}
        onClose={() => setMenuOpen(false)}
        onDeleted={() => {
          setMenuOpen(false);
          // Back to wherever Detail was opened from (07 §7).
          close();
        }}
      />
    </Screen>
  );
}

// --- The detail rows card ---------------------------------------------------

/** The rows in the card, in the measured order (07 §4). Empty ones are skipped. */
function DetailRows({ sub }: { sub: SubscriptionDetail }) {
  const styles = useStyles();
  const money = (amount: string, currency: string) =>
    formatMoney(amount, currency).display;

  const rows: { label: string; value: ReactNode; spoken: string; testID: string }[] = [];
  const add = (label: string, value: ReactNode, spoken: string, testID: string) =>
    rows.push({ label, value, spoken, testID });

  const price = money(sub.billing_price, sub.billing_currency);
  add('Current Price', <Text style={styles.value}>{price}</Text>, price, 'row-price');

  const cycle = describeCycle(sub);
  add('Billing Cycle', <Text style={styles.value}>{cycle}</Text>, cycle, 'row-cycle');

  const category = knownCategory(sub.category?.slug);
  add(
    'Category',
    <CategoryBadge category={category} />,
    sub.category?.display_name ?? 'Uncategorized',
    'row-category',
  );

  // Only when it differs from the price: a monthly plan's equivalent is itself.
  if (sub.billing_cycle !== 'monthly' && sub.normalized_monthly) {
    const monthly = money(sub.normalized_monthly.amount, sub.normalized_monthly.currency);
    add(
      'Monthly Equivalent',
      <Text style={styles.value}>{`${monthly}/mo`}</Text>,
      `${monthly} per month`,
      'row-monthly',
    );
  }

  if (sub.next_bill_date) {
    const next = formatDateLong(sub.next_bill_date);
    add('Next Renewal', <Text style={styles.value}>{next}</Text>, next, 'row-next');
  }

  // Hidden when empty (07 §4).
  if (sub.payment_label) {
    add(
      'Paid With',
      <Text style={styles.value}>{sub.payment_label}</Text>,
      sub.payment_label,
      'row-paid-with',
    );
  }

  const added = formatDateLong(sub.start_date);
  add('Date Added', <Text style={styles.value}>{added}</Text>, added, 'row-added');

  // Only once cancelled (07 §7): what it would have cost per year.
  if (sub.saved_per_year) {
    const saved = money(sub.saved_per_year.amount, sub.saved_per_year.currency);
    add('Saved per Year', <Text style={styles.value}>{saved}</Text>, saved, 'row-saved');
  }

  // Never red: red is only for errors and destructive actions (07 §4, 01 §2).
  if (sub.total_spent_to_date) {
    const spent = money(sub.total_spent_to_date.amount, sub.total_spent_to_date.currency);
    add('Total Spent', <Text style={styles.total}>{spent}</Text>, spent, 'row-total');
  }

  return (
    <Card style={styles.rows}>
      {rows.map((row, index) => (
        <View
          key={row.label}
          // Read as one item: "Current price, $15.49".
          accessible
          accessibilityLabel={`${row.label}, ${row.spoken}`}
          style={[styles.row, index < rows.length - 1 ? styles.divider : null]}
          testID={row.testID}
        >
          <Text style={styles.label}>{row.label}</Text>
          {row.value}
        </View>
      ))}
    </Card>
  );
}

const useStyles = makeStyles(({ colors, typography }) => ({
  content: {
    gap: spacing.xl,
    paddingBottom: spacing.lg,
  },
  // 07 §4: mark, then name and badge, centred, 12 apart.
  hero: {
    alignItems: 'center',
    gap: spacing.md,
  },
  name: {
    ...typography.displayMd,
    textAlign: 'center',
  },
  section: {
    gap: spacing.sm,
  },
  // Edit and Mark as cancelled, 12 apart like the sheet's buttons.
  actions: {
    gap: spacing.md,
  },
  // The ⋯ button: the same size and press state as Header's own buttons.
  more: {
    width: sizes.headerButton,
    height: sizes.headerButton,
    borderRadius: radius.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  morePressed: {
    backgroundColor: colors.surface2,
  },
  // 07 §4: no card padding; each row pads itself by 14.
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
    flexShrink: 1,
    textAlign: 'right',
  },
  // 07 §4: DM Serif 18/24.
  total: {
    ...typography.displaySm,
    color: colors.text,
  },
  note: {
    ...typography.caption,
    color: colors.textMuted,
  },
}));
