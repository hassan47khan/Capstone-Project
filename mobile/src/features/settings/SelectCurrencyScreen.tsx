/**
 * Select Currency (handoff 09 §2; US-4). Figma `3:1878`.
 *
 * Presented as a modal (03 §1), so it closes with an X rather than going back.
 *
 * The list is the server's, not the frame's: `GET /currencies` returns
 * `fx.SUPPORTED_CURRENCIES` with the date of each stored rate, so the picker
 * and the money engine can never disagree about what is displayable.
 *
 * Picking a different currency opens ConfirmCurrencyChange, which shows the
 * real before/after totals and does the save. Picking the current one is a
 * no-op (09 §2), so there is nothing to confirm and nothing to undo.
 *
 * Deliberate deviations from the frame
 *   - **Symbol, not a flag emoji.** The frame leads each row with a 20px flag.
 *     A currency is not a country (EUR, CHF), and regional-indicator emoji do
 *     not render on a good many Android builds, which would leave empty boxes
 *     in a list whose whole job is to be recognisable. The symbol comes from
 *     the same server row as the name.
 *   - **Footer in `textMuted`,** not the frame's `textSubtle`, which fails AA
 *     (09 §2 says not to copy it).
 *   - A currency with no stored rate is **listed and disabled**, not filtered
 *     out (09 §2): someone hunting for it learns why rather than finding
 *     nothing. The server refuses it too, so the list is not the only guard.
 *
 * Offline, the change is blocked rather than queued (09 §7): converting needs a
 * fresh rate, so this is the one setting that cannot be optimistic.
 */
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import { Check, Search } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { meApi } from '@/api/endpoints';
import { formatDateLong } from '@/api/format';
import { queryKeys } from '@/api/queryKeys';
import type { CurrencyOption } from '@/api/types';
import {
  EmptyState,
  ErrorState,
  GroupedList,
  Header,
  Screen,
  SearchField,
  Skeleton,
  SkeletonGroup,
  useToast,
} from '@/components';
import { useIsOnline } from '@/offline/connectivity';
import type { AppStackParamList } from '@/navigation/types';
import { makeStyles, sizes, spacing, useTheme } from '@/theme';

export const CURRENCY_COPY = {
  title: 'Select currency',
  loading: 'Loading currencies',
  searchPlaceholder: 'Search currency…',
  searchLabel: 'Search currency',
  noMatchTitle: 'No currencies match',
  noMatchMessage: 'Try a different code or name.',
  clearSearch: 'Clear search',
  // One claim about rates, stated the same way here and anywhere else they are
  // mentioned (09 §2 and §3.7 asked for this contradiction to be resolved).
  footer: (provider: string, asOf: string | null) =>
    asOf
      ? `Converted using exchange rates from ${provider}, updated daily. Last updated ${asOf}.`
      : `Converted using exchange rates from ${provider}, updated daily.`,
  unavailable: 'No rate available',
  offline: 'Connect to change currency',
  selected: (code: string) => `${code}, selected`,
} as const;

const CURRENCIES_KEY = queryKeys.currencies.list();
const SETTINGS_KEY = queryKeys.settings.detail();

/** Matches on code or name, so "pound" and "GBP" both find GBP. */
export function matchCurrencies(
  rows: readonly CurrencyOption[],
  term: string,
): CurrencyOption[] {
  const needle = term.trim().toLowerCase();
  if (!needle) return [...rows];
  return rows.filter(
    (row) =>
      row.code.toLowerCase().includes(needle) || row.name.toLowerCase().includes(needle),
  );
}

/** The newest rate date in the list — what "Last updated" in the footer means. */
export function latestRateDate(rows: readonly CurrencyOption[]): string | null {
  const dates = rows
    .map((row) => row.rate_as_of)
    .filter((date): date is string => !!date);
  return dates.length
    ? dates.reduce((latest, date) => (date > latest ? date : latest))
    : null;
}

export function SelectCurrencyScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<AppStackParamList>>();
  const styles = useStyles();
  const toast = useToast();
  const online = useIsOnline();
  const [term, setTerm] = useState('');
  const [search, setSearch] = useState('');

  const currencies = useQuery({
    queryKey: CURRENCIES_KEY,
    queryFn: meApi.listCurrencies,
  });
  const settings = useQuery({ queryKey: SETTINGS_KEY, queryFn: meApi.getSettings });

  // Memoized so the `??` fallback doesn't hand useMemo a new array each render.
  const rows = useMemo(() => currencies.data?.results ?? [], [currencies.data]);
  const matches = useMemo(() => matchCurrencies(rows, search), [rows, search]);
  const current = settings.data?.currency;

  const choose = (row: CurrencyOption) => {
    // Already the display currency: nothing to confirm (09 §2).
    if (row.code === current) return;
    if (!row.rate_available) {
      toast.show(CURRENCY_COPY.unavailable, 'neutral');
      return;
    }
    // A conversion needs a fresh rate, so this change cannot be queued (09 §7).
    if (!online) {
      toast.show(CURRENCY_COPY.offline, 'neutral');
      return;
    }
    navigation.navigate('ConfirmCurrencyChange', { currency: row.code });
  };

  return (
    <Screen edges={['top', 'bottom']} testID="select-currency-screen">
      <Header title={CURRENCY_COPY.title} onClose={() => navigation.goBack()} />

      {currencies.isError ? (
        <ErrorState
          error={currencies.error}
          onRetry={() => currencies.refetch()}
          testID="currency-error"
        />
      ) : currencies.data ? (
        <>
          <View style={styles.search}>
            <SearchField
              value={term}
              onChangeText={setTerm}
              onSearch={setSearch}
              placeholder={CURRENCY_COPY.searchPlaceholder}
              accessibilityLabel={CURRENCY_COPY.searchLabel}
              testID="currency-search"
            />
          </View>

          {matches.length === 0 ? (
            // Filtered to nothing, which is its own empty state with a way out
            // (11 §3.2) — not the same as having no currencies at all.
            <EmptyState
              icon={Search}
              title={CURRENCY_COPY.noMatchTitle}
              message={CURRENCY_COPY.noMatchMessage}
              actionLabel={CURRENCY_COPY.clearSearch}
              onAction={() => {
                setTerm('');
                setSearch('');
              }}
              testID="currency-no-match"
            />
          ) : (
            <ScrollView contentContainerStyle={styles.list}>
              <GroupedList
                footnote={CURRENCY_COPY.footer(
                  currencies.data.provider,
                  formatRateDate(latestRateDate(rows)),
                )}
              >
                {matches.map((row) => (
                  <CurrencyRow
                    key={row.code}
                    row={row}
                    selected={row.code === current}
                    onPress={() => choose(row)}
                  />
                ))}
              </GroupedList>
            </ScrollView>
          )}
        </>
      ) : (
        <CurrencySkeleton />
      )}
    </Screen>
  );
}

// "2026-09-30" -> "Sep 30, 2026". Null stays null: the footer drops the
// sentence about a last update rather than naming a date we do not have.
function formatRateDate(date: string | null): string | null {
  return date ? formatDateLong(date) : null;
}

interface CurrencyRowProps {
  row: CurrencyOption;
  selected: boolean;
  onPress: () => void;
}

function CurrencyRow({ row, selected, onPress }: CurrencyRowProps) {
  const styles = useStyles();
  const { colors } = useTheme();
  const unavailable = !row.rate_available;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      // Code and name both, so a screen reader announces "GBP, British Pound"
      // rather than three letters on their own.
      accessibilityLabel={`${row.code}, ${row.name}`}
      accessibilityHint={unavailable ? CURRENCY_COPY.unavailable : undefined}
      accessibilityState={{ selected, disabled: unavailable }}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      testID={`currency-row-${row.code}`}
    >
      <Text
        style={[styles.symbol, unavailable && styles.dimmed]}
        importantForAccessibility="no"
      >
        {row.symbol}
      </Text>
      <View style={styles.labels}>
        <Text style={[styles.code, unavailable && styles.dimmed]}>{row.code}</Text>
        <Text style={[styles.name, unavailable && styles.dimmed]} numberOfLines={1}>
          {unavailable ? CURRENCY_COPY.unavailable : row.name}
        </Text>
      </View>
      {selected ? (
        <Check
          size={sizes.iconCheck}
          color={colors.accent}
          strokeWidth={2}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
      ) : null}
    </Pressable>
  );
}

function CurrencySkeleton() {
  const styles = useStyles();
  return (
    <SkeletonGroup label={CURRENCY_COPY.loading} testID="currency-loading">
      <View style={styles.list}>
        <GroupedList>
          {Array.from({ length: 6 }, (_, index) => (
            <View key={index} style={styles.skeletonRow}>
              <Skeleton width="40%" height={14} />
            </View>
          ))}
        </GroupedList>
      </View>
    </SkeletonGroup>
  );
}

const useStyles = makeStyles(({ colors, typography }) => ({
  search: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  list: {
    paddingBottom: spacing.lg,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    // The whole row is the touch target (02 §7), and 48 is the frame's height.
    minHeight: sizes.rowSettings,
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  rowPressed: {
    backgroundColor: colors.surface2,
  },
  symbol: {
    ...typography.labelSemibold,
    // So "$" and "CHF" leave the names on one vertical line.
    minWidth: sizes.currencySymbol,
  },
  labels: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  code: {
    ...typography.labelSemibold,
  },
  name: {
    ...typography.labelMd,
    color: colors.textMuted,
    flexShrink: 1,
  },
  dimmed: {
    color: colors.textMuted,
  },
  skeletonRow: {
    minHeight: sizes.rowSettings,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
}));
