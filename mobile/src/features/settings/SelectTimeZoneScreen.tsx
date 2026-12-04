/**
 * Select Time Zone (handoff 09 §4; US-5). Figma `3:2131`.
 *
 * Presented as a modal (03 §1), so it closes with an X rather than going back.
 *
 * The zone list is the server's (`GET /timezones`): the canonical zones
 * grouped by region, each with the UTC offset in force when it answered. The
 * server drops obsolete spellings, so "Asia/Calcutta" never appears beside
 * "Asia/Kolkata".
 *
 * Why the clock is arithmetic and not `Intl`
 *   Hermes ships a cut-down ICU, so `Intl.DateTimeFormat` with a `timeZone`
 *   gives different answers on a phone and under Jest — the same trap
 *   src/api/format.ts documents for money. Each row's time is therefore the
 *   device clock plus the server's offset, which is deterministic and testable.
 *   The cost: across a DST change the offsets are an hour stale until the list
 *   is refetched, so the query refetches on mount rather than being persisted.
 *
 * The times tick while the screen is open (09 §4) — a stale clock on a time
 * zone picker reads as broken — from the device clock, not a server round trip.
 *
 * Saving is immediate and optimistic (09 §8): picking a zone writes it and
 * closes. There is nothing to confirm, unlike currency, because no figure
 * changes — only when reminders are sent, which the server reschedules.
 *
 * One close, and only one
 *   Because picking a row closes the screen, the close has to belong to the
 *   tap that asked for it: `goBack` rides on the `mutate` call, which
 *   react-query drops once this screen has unmounted, instead of the
 *   mutation's options, which still run and would pop Settings underneath.
 *   While a save is in flight the X and the rows stop responding, so two quick
 *   taps cannot send two writes and two closes.
 *
 * Deliberate deviations from the frame
 *   - Secondary text is 12px `textMuted`, not the frame's 11px `textSubtle`,
 *     which fails AA (09 §4 says not to copy it).
 *   - The whole row is the touch target, at `minTouch`, rather than the
 *     frame's 46/68 split heights (09 §4 asks for exactly this).
 */
import { useNavigation } from '@react-navigation/native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Search } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { meApi } from '@/api/endpoints';
import { queryKeys, settingsWriteInvalidations } from '@/api/queryKeys';
import type { TimeZoneOption } from '@/api/types';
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
import { makeStyles, sizes, spacing, useTheme } from '@/theme';

export const TIMEZONE_COPY = {
  title: 'Select Time Zone',
  loading: 'Loading time zones',
  searchPlaceholder: 'Search city or offset…',
  searchLabel: 'Search city or offset',
  noMatchTitle: 'No zones match',
  noMatchMessage: 'Try a city name or an offset like +2.',
  clearSearch: 'Clear search',
  saveFailed: "Couldn't save. Try again.",
  notSet: 'Not set — times are shown in UTC',
} as const;

/** How often the row clocks move. A minute is the smallest unit on show. */
export const CLOCK_TICK_MS = 15_000;

const ZONES_KEY = queryKeys.timeZones.list();
const SETTINGS_KEY = queryKeys.settings.detail();

/**
 * "+02:00", "-04:00", "+00:00" — the offset as the picker labels it.
 *
 * Signed with a leading + so a zone ahead of UTC is unambiguous, and padded so
 * the column lines up.
 */
export function formatOffset(minutes: number): string {
  const sign = minutes < 0 ? '-' : '+';
  const total = Math.abs(minutes);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${sign}${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

/**
 * The wall clock in a zone, as "9:41 AM".
 *
 * `nowMs` is the device's UTC milliseconds. Adding the offset and reading the
 * UTC parts back gives that zone's local time without any zone database on the
 * client — see the file header for why this is done by hand.
 */
export function formatZoneTime(nowMs: number, offsetMinutes: number): string {
  const shifted = new Date(nowMs + offsetMinutes * 60_000);
  const hours = shifted.getUTCHours();
  const minutes = shifted.getUTCMinutes();
  const suffix = hours < 12 ? 'AM' : 'PM';
  return `${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${suffix}`;
}

/**
 * Matches a city, the IANA name or an offset.
 *
 * Offsets are matched on the formatted string, so "+2", "+02" and "+02:00" all
 * find Berlin — someone who thinks in offsets should not have to guess the
 * padding.
 */
export function matchZones(
  rows: readonly TimeZoneOption[],
  term: string,
): TimeZoneOption[] {
  const needle = term.trim().toLowerCase();
  if (!needle) return [...rows];
  const offsetNeedle = needle.replace(/\s/g, '');
  return rows.filter((row) => {
    const offset = formatOffset(row.utc_offset_minutes);
    return (
      row.city.toLowerCase().includes(needle) ||
      row.name.toLowerCase().includes(needle) ||
      row.abbreviation.toLowerCase().includes(needle) ||
      offset.startsWith(offsetNeedle) ||
      // "+2" should find "+02:00" as well as "+2" never appearing literally.
      offset
        .replace(':00', '')
        .replace(/([+-])0/, '$1')
        .startsWith(offsetNeedle)
    );
  });
}

/** The matched rows under their region headings, headings with no rows dropped. */
export function groupZones(
  rows: readonly TimeZoneOption[],
  regions: readonly string[],
): { region: string; zones: TimeZoneOption[] }[] {
  return regions
    .map((region) => ({ region, zones: rows.filter((row) => row.region === region) }))
    .filter((group) => group.zones.length > 0);
}

export function SelectTimeZoneScreen() {
  const navigation = useNavigation();
  const styles = useStyles();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [term, setTerm] = useState('');
  const [search, setSearch] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  // The row clocks tick while the screen is open (09 §4).
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const zones = useQuery({
    queryKey: ZONES_KEY,
    queryFn: meApi.listTimeZones,
    // The offsets are only right for when the server answered.
    staleTime: 0,
  });
  const settings = useQuery({ queryKey: SETTINGS_KEY, queryFn: meApi.getSettings });

  const save = useMutation({
    mutationFn: (timezone: string) => meApi.updateSettings({ timezone }),
    onSuccess: async (saved) => {
      queryClient.setQueryData(SETTINGS_KEY, saved);
      // The zone decides each user's "today" and when reminders go out, so
      // every date-bearing figure is refetched (specification section 8).
      await Promise.all(
        settingsWriteInvalidations.map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
    },
    onError: () => toast.show(TIMEZONE_COPY.saveFailed, 'neutral'),
  });

  const close = () => {
    if (save.isPending) return;
    navigation.goBack();
  };

  const rows = useMemo(() => zones.data?.results ?? [], [zones.data]);
  const matches = useMemo(() => matchZones(rows, search), [rows, search]);
  const groups = useMemo(
    () => groupZones(matches, zones.data?.regions ?? []),
    [matches, zones.data],
  );
  const current = settings.data?.timezone ?? null;

  return (
    <Screen edges={['top', 'bottom']} testID="select-timezone-screen">
      <Header title={TIMEZONE_COPY.title} onClose={close} />

      {zones.isError ? (
        <ErrorState
          error={zones.error}
          onRetry={() => zones.refetch()}
          testID="timezone-error"
        />
      ) : zones.data ? (
        <>
          <View style={styles.search}>
            <SearchField
              value={term}
              onChangeText={setTerm}
              onSearch={setSearch}
              placeholder={TIMEZONE_COPY.searchPlaceholder}
              accessibilityLabel={TIMEZONE_COPY.searchLabel}
              testID="timezone-search"
            />
          </View>

          {groups.length === 0 ? (
            <EmptyState
              icon={Search}
              title={TIMEZONE_COPY.noMatchTitle}
              message={TIMEZONE_COPY.noMatchMessage}
              actionLabel={TIMEZONE_COPY.clearSearch}
              onAction={() => {
                setTerm('');
                setSearch('');
              }}
              testID="timezone-no-match"
            />
          ) : (
            <ScrollView contentContainerStyle={styles.list}>
              {settings.data && !settings.data.timezone_set ? (
                <Text style={styles.notSet} testID="timezone-not-set">
                  {TIMEZONE_COPY.notSet}
                </Text>
              ) : null}

              {groups.map(({ region, zones: inRegion }) => (
                <GroupedList key={region} title={region}>
                  {inRegion.map((row) => (
                    <ZoneRow
                      key={row.name}
                      row={row}
                      nowMs={nowMs}
                      selected={row.name === current}
                      onPress={() => {
                        // A save is already closing the screen; a second row
                        // would send a second write and a second close.
                        if (save.isPending) return;
                        // Already the user's zone: nothing to save.
                        if (row.name === current) {
                          navigation.goBack();
                          return;
                        }
                        save.mutate(row.name, {
                          onSuccess: () => navigation.goBack(),
                        });
                      }}
                    />
                  ))}
                </GroupedList>
              ))}
            </ScrollView>
          )}
        </>
      ) : (
        <ZoneSkeleton />
      )}
    </Screen>
  );
}

interface ZoneRowProps {
  row: TimeZoneOption;
  nowMs: number;
  selected: boolean;
  onPress: () => void;
}

function ZoneRow({ row, nowMs, selected, onPress }: ZoneRowProps) {
  const styles = useStyles();
  const { colors } = useTheme();
  const time = formatZoneTime(nowMs, row.utc_offset_minutes);
  const offset = formatOffset(row.utc_offset_minutes);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      // City, abbreviation, offset and time in one phrase: the time alone would
      // not say which zone it belongs to.
      accessibilityLabel={`${row.city}, ${row.abbreviation}, UTC ${offset}, ${time}`}
      accessibilityState={{ selected }}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      testID={`timezone-row-${row.name}`}
    >
      <View style={styles.labels}>
        <Text style={styles.city} numberOfLines={1}>
          {row.city}
        </Text>
        <Text style={styles.detail} numberOfLines={1}>
          {row.abbreviation} · UTC {offset}
        </Text>
      </View>
      <Text style={styles.time} importantForAccessibility="no">
        {time}
      </Text>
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

function ZoneSkeleton() {
  const styles = useStyles();
  return (
    <SkeletonGroup label={TIMEZONE_COPY.loading} testID="timezone-loading">
      <View style={styles.list}>
        {['Americas', 'Europe'].map((region) => (
          <GroupedList key={region} title={region}>
            {Array.from({ length: 3 }, (_, index) => (
              <View key={index} style={styles.skeletonRow}>
                <Skeleton width="50%" height={14} />
              </View>
            ))}
          </GroupedList>
        ))}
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
  notSet: {
    ...typography.labelMd,
    color: colors.textMuted,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: sizes.minTouch,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    gap: spacing.md,
  },
  rowPressed: {
    backgroundColor: colors.surface2,
  },
  labels: {
    flex: 1,
    gap: spacing.xs,
  },
  city: {
    ...typography.labelMd,
  },
  detail: {
    ...typography.caption,
    color: colors.textMuted,
  },
  time: {
    ...typography.labelSemibold,
    color: colors.textMuted,
  },
  skeletonRow: {
    minHeight: sizes.minTouch,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
}));
