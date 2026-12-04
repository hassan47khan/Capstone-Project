/**
 * Confirm currency change — a bottom sheet route (handoff 03 §1, 09 §3).
 * Figma `3:1956`.
 *
 * Why it is a route and not local state
 *   03 lists it in the modal stack, presented as a sheet over Select Currency.
 *   It is registered with `presentation: 'transparentModal'`, so the screen
 *   underneath stays visible behind the backdrop.
 *
 * Both figures come from the money engine (04 §3.3) — the current total from
 * the same `/analytics/summary` Home reads, the new one from the same endpoint
 * with `?currency=`, which converts without saving. **Neither is computed
 * here** and neither is hardcoded: rule 1 of the project is that the client
 * never does money math. Showing the real before and after is what makes a
 * display-only change feel safe (09 §3).
 *
 * The preview is fetched before the save, so a currency the server cannot
 * convert fails here, with the sheet still open and nothing changed, rather
 * than after the user has committed.
 *
 * On confirm, every total on every screen is now in a different currency, so
 * `settingsWriteInvalidations` sweeps the analytics and subscription caches
 * rather than just this screen's (queryKeys.ts).
 *
 * Closing is blocked while the save is in flight
 *   `goBack` lives in the `mutate` call rather than the mutation's options, so
 *   it cannot fire after the sheet has gone and pop the screen underneath as
 *   well; and the sheet is undismissable mid-save, so there is no window in
 *   which Cancel and a landing response both try to close something.
 */
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react-native';
import { Text, View } from 'react-native';

import { analyticsApi, meApi } from '@/api/endpoints';
import { formatDateLong, formatMoney } from '@/api/format';
import { queryKeys, settingsWriteInvalidations } from '@/api/queryKeys';
import type { Money } from '@/api/types';
import { BottomSheet, Button, ErrorState, Skeleton, useToast } from '@/components';
import { localToday } from '@/features/subscriptions/today';
import type { AppStackParamList } from '@/navigation/types';
import { makeStyles, radius, sizes, spacing, useTheme } from '@/theme';

export const CURRENCY_CHANGE_COPY = {
  title: 'Confirm currency change',
  subtitle: (from: string, to: string) =>
    `Change display currency from ${from} to ${to}?`,
  current: (code: string) => `Current (${code})`,
  next: (code: string) => `New display (${code})`,
  body: (to: string) =>
    `Subscription prices will be displayed in ${to} using current exchange rates. ` +
    'Individual billing remains unchanged.',
  confirm: 'Confirm change',
  cancel: 'Cancel',
  loading: 'Working out the new totals',
  saveFailed: "Couldn't change the currency. Try again.",
  // 09 §7: a rate older than a day is shown, not blocked — the user decides.
  stale: (asOf: string) => `Using exchange rates from ${asOf}.`,
  spoken: (from: string, to: string) => `Changing from ${from} to ${to}.`,
} as const;

/**
 * Whether the rates behind the preview are old enough to say so (09 §8).
 *
 * The spec's threshold is 24 hours, but `rates_as_of` is a calendar date, not
 * an instant — the finest answer the server gives. So "dated before today" is
 * the honest reading of it: a rate still dated today is the current one, and
 * anything earlier is at least yesterday's. ISO dates compare as text, which
 * is why no Date is built here (`parseDateOnly` in format.ts says why).
 */
export function ratesAreStale(asOf: string | null, today: string): boolean {
  return asOf !== null && asOf < today;
}

export function ConfirmCurrencyChangeSheet() {
  const navigation = useNavigation();
  const { params } = useRoute<RouteProp<AppStackParamList, 'ConfirmCurrencyChange'>>();
  const target = params.currency;
  const styles = useStyles();
  const queryClient = useQueryClient();
  const toast = useToast();

  const current = useQuery({
    queryKey: queryKeys.analytics.summary(),
    queryFn: analyticsApi.getSummary,
  });
  const preview = useQuery({
    queryKey: queryKeys.analytics.summaryIn(target),
    queryFn: () => analyticsApi.getSummaryIn(target),
  });

  const save = useMutation({
    mutationFn: () => meApi.updateSettings({ currency: target }),
    onSuccess: async (saved) => {
      queryClient.setQueryData(queryKeys.settings.detail(), saved);
      // Every converted figure in the cache is now in the old currency.
      await Promise.all(
        settingsWriteInvalidations.map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
    },
    onError: () => toast.show(CURRENCY_CHANGE_COPY.saveFailed, 'neutral'),
  });

  // Closing is the one thing that must not outlive the sheet, so it rides on
  // the call and not the mutation: react-query skips a call's own callbacks
  // once the component that made it has unmounted.
  const confirm = () => save.mutate(undefined, { onSuccess: () => navigation.goBack() });

  const close = () => {
    if (save.isPending) return;
    navigation.goBack();
  };

  const from = current.data?.display_currency;
  const failed = current.isError || preview.isError;
  // The date of the rates behind the preview, only when it is worth saying.
  const staleAsOf =
    preview.data && ratesAreStale(preview.data.rates_as_of, localToday())
      ? preview.data.rates_as_of
      : null;

  return (
    <BottomSheet
      visible
      onClose={close}
      // A save in flight: the backdrop and the back button stop closing it,
      // so the response has a sheet to land in.
      dismissible={!save.isPending}
      title={CURRENCY_CHANGE_COPY.title}
      testID="confirm-currency"
    >
      {failed ? (
        <ErrorState
          error={current.error ?? preview.error}
          onRetry={() => {
            if (current.isError) void current.refetch();
            if (preview.isError) void preview.refetch();
          }}
          testID="confirm-currency-error"
        />
      ) : (
        <View style={styles.body}>
          <Text style={styles.subtitle}>
            {from ? CURRENCY_CHANGE_COPY.subtitle(from, target) : ' '}
          </Text>

          {current.data && preview.data ? (
            <PreviewCard
              fromCode={current.data.display_currency}
              fromAmount={current.data.monthly_total}
              toCode={target}
              toAmount={preview.data.monthly_total}
            />
          ) : (
            <View
              style={styles.card}
              accessibilityLabel={CURRENCY_CHANGE_COPY.loading}
              testID="confirm-currency-loading"
            >
              <Skeleton width="40%" height={sizes.iconLarge / 2} />
              <Skeleton width="40%" height={sizes.iconLarge / 2} />
            </View>
          )}

          <Text style={styles.explainer}>{CURRENCY_CHANGE_COPY.body(target)}</Text>

          {staleAsOf ? (
            // 09 §8: an old rate is disclosed, never a blocker — the figure
            // above is what the user would get, and they decide.
            <Text style={styles.explainer} testID="confirm-currency-stale">
              {CURRENCY_CHANGE_COPY.stale(formatDateLong(staleAsOf))}
            </Text>
          ) : null}

          <Button
            label={CURRENCY_CHANGE_COPY.confirm}
            onPress={confirm}
            loading={save.isPending}
            // Nothing to confirm until both figures are in: the user would be
            // agreeing to a change they cannot see.
            disabled={!current.data || !preview.data}
            testID="confirm-currency-confirm"
          />
          <Button
            label={CURRENCY_CHANGE_COPY.cancel}
            variant="secondary"
            onPress={close}
            disabled={save.isPending}
            testID="confirm-currency-cancel"
          />
        </View>
      )}
    </BottomSheet>
  );
}

interface PreviewCardProps {
  fromCode: string;
  fromAmount: Money;
  toCode: string;
  toAmount: Money | null;
}

/**
 * The measured before/after card (09 §3): `bg` fill, not `surface2`.
 *
 * `toAmount` is null when a subscription in the set has no rate for the target
 * currency, so the server could not total it. Rather than show a figure that
 * is missing rows, the card says so and the primary stays available — the user
 * can still switch, they just are not promised a total.
 */
function PreviewCard({ fromCode, fromAmount, toCode, toAmount }: PreviewCardProps) {
  const styles = useStyles();
  const { colors } = useTheme();
  const before = formatMoney(fromAmount.amount, fromAmount.currency).display;
  const after = toAmount ? formatMoney(toAmount.amount, toAmount.currency).display : '—';

  return (
    <View
      style={styles.card}
      // One announcement for the pair (09 §10), so a screen reader gives the
      // consequence in a sentence instead of four disconnected labels.
      accessible
      accessibilityLabel={CURRENCY_CHANGE_COPY.spoken(before, after)}
      testID="confirm-currency-preview"
    >
      <View style={styles.side}>
        <Text style={styles.caption}>{CURRENCY_CHANGE_COPY.current(fromCode)}</Text>
        <Text style={styles.before}>{before}</Text>
      </View>
      <ArrowRight
        size={sizes.icon}
        color={colors.textMuted}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
      <View style={[styles.side, styles.sideEnd]}>
        <Text style={[styles.caption, styles.captionNext]}>
          {CURRENCY_CHANGE_COPY.next(toCode)}
        </Text>
        <Text style={styles.after}>{after}</Text>
      </View>
    </View>
  );
}

const useStyles = makeStyles(({ colors, typography }) => ({
  body: {
    gap: spacing.md,
  },
  subtitle: {
    ...typography.bodyLg,
    color: colors.textMuted,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    // `bg`, measured — not `surface2` (09 §3).
    backgroundColor: colors.bg,
    borderWidth: sizes.hairline,
    borderColor: colors.border,
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  side: {
    gap: spacing.xs,
    flexShrink: 1,
  },
  sideEnd: {
    alignItems: 'flex-end',
  },
  caption: {
    ...typography.caption,
    color: colors.textMuted,
  },
  captionNext: {
    color: colors.accent,
  },
  before: {
    ...typography.displayTitle,
    color: colors.textMuted,
  },
  after: {
    ...typography.displayTitle,
    color: colors.text,
  },
  explainer: {
    ...typography.labelMd,
    color: colors.textMuted,
  },
}));
