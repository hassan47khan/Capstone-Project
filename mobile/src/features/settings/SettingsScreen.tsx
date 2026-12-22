/**
 * Settings tab root (handoff 09 §1; US-4, US-5). Figma `3:1778`.
 *
 * Groups (09 §1)
 *   Display        Currency ("USD ($)"), Time Zone, Date Format
 *   Notifications  one row into Notification Rules: no inline toggles
 *   Account        Profile ({display name}), Export Data (ExportSheet), Sign Out
 *                  (confirm sheet, which warns about unsent offline saves, 09 §7)
 *   Connections    Shared plans, Connected email (11 §2.3, §2.6; Chris's screens),
 *                  Family (handoff 10)
 *   Developer      the component gallery, dev builds only
 *
 * The "Regular User Account" subtitle is gone (09 §1): it leaked a role name.
 *
 * The three Display values come from GET /me/settings — the setting itself,
 * not a figure derived from it, so the rows are right even when analytics
 * fails. The name comes from GET /me, the same query Home uses. Until they
 * load, or if they fail, the rows still work and just show no value: sign out
 * must never sit behind a loading or error screen.
 *
 * Date Format saves inline (09 §1's "inline picker"), like a Notification
 * Rules row, because there is nothing to confirm and nothing to convert. The
 * other two open their own screens, Currency via a confirm sheet (09 §3).
 *
 * Not yet: Help & Support (no link chosen).
 *
 * The title is Header's 20pt, not 09's display.md: 03 §4 normalizes every header
 * to 20, measured on the Settings frames.
 */
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { meApi } from '@/api/endpoints';
import { currencySymbol } from '@/api/format';
import { queryKeys, settingsWriteInvalidations } from '@/api/queryKeys';
import { DATE_FORMATS, type DateFormat } from '@/api/types';
import { Check } from 'lucide-react-native';
import {
  BottomSheet,
  ConfirmSheet,
  GroupedList,
  Header,
  Screen,
  SettingsRow,
  useToast,
} from '@/components';
import type { SettingsStackParamList } from '@/navigation/types';
import {
  extractionKeys,
  getGmailStatus,
  type GmailStatus,
} from '@/features/extraction/api';
import { useOutboxEntries } from '@/features/subscriptions/outbox';
import { useSession } from '@/session/SessionContext';
import { makeStyles, sizes, spacing, useTheme } from '@/theme';

import { ExportSheet } from './ExportSheet';

export const SETTINGS_COPY = {
  title: 'Settings',
  display: 'Display',
  notifications: 'Notifications',
  account: 'Account',
  connections: 'Connections',
  developer: 'Developer',
  currency: 'Currency',
  timeZone: 'Time Zone',
  dateFormat: 'Date Format',
  timeZoneNotSet: 'Not set',
  saveFailed: "Couldn't save. Try again.",
  notificationRules: 'Notifications',
  profile: 'Profile',
  exportData: 'Export Data',
  exportTypes: 'CSV / JSON',
  signOut: 'Sign Out',
  sharedPlans: 'Shared Plans',
  family: 'Family',
  connectedEmail: 'Connected Email',
  // 11 §2.8: Google can withdraw the grant at any time, and the row has to
  // say so rather than look connected and fail on the next scan.
  reconnect: 'Reconnect',
  notConnected: 'Not Connected',
  gallery: 'Component Gallery',
  signOutTitle: 'Sign Out?',
  signOutMessage: 'You can sign back in anytime.',
  // 09 §7. They stay on this phone and go out at this account's next log in.
  signOutUnsent:
    "You have unsaved changes. Sign out anyway? They'll be sent the next time you log in here.",
  signOutConfirm: 'Sign Out',
} as const;

// "USD ($)", "EUR (€)", "JPY (¥)".
export function currencyValue(code: string): string {
  return `${code} (${currencySymbol(code)})`;
}

/**
 * The Connected email row's trailing value (11 §2.8).
 *
 * Three states, not two. A withdrawn grant says "Reconnect" rather than
 * showing the address as though it still worked — the scan would fail with
 * `gmail_not_connected` and the user would have no idea why.
 */
export function connectedEmailValue(status: GmailStatus): string {
  if (status.needs_reconnect) return SETTINGS_COPY.reconnect;
  return status.email && status.connected ? status.email : SETTINGS_COPY.notConnected;
}

/**
 * "America/New_York" -> "New York". The row has no space for the region, and
 * the picker shows the full name beside each city.
 */
export function timeZoneValue(name: string | null): string | undefined {
  return name ? name.split('/').pop()?.replace(/_/g, ' ') : undefined;
}

/**
 * The pattern as a worked example: "MMM d, yyyy" is shown as "Oct 3, 2026".
 * A pattern on its own asks the user to parse it; a date does not.
 */
export function dateFormatValue(pattern: DateFormat): string {
  const sample = {
    year: '2026',
    month: '10',
    day: '03',
    monthName: 'Oct',
    dayPlain: '3',
  };
  switch (pattern) {
    case 'MM/DD/YYYY':
      return `${sample.month}/${sample.day}/${sample.year}`;
    case 'DD/MM/YYYY':
      return `${sample.day}/${sample.month}/${sample.year}`;
    case 'YYYY-MM-DD':
      return `${sample.year}-${sample.month}-${sample.day}`;
    default:
      return `${sample.monthName} ${sample.dayPlain}, ${sample.year}`;
  }
}

export function SettingsScreen() {
  const navigation = useNavigation();
  /** Pushes within the Settings tab, so the tab bar stays (11 §2.3, §2.6). */
  const stack = useNavigation<NativeStackNavigationProp<SettingsStackParamList>>();
  const { signOut } = useSession();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const unsent = useOutboxEntries().length > 0;

  // The same query as Home, so this is usually cached already.
  const profile = useQuery({
    queryKey: queryKeys.session.profile(),
    queryFn: meApi.getProfile,
  });
  const settings = useQuery({
    queryKey: queryKeys.settings.detail(),
    queryFn: meApi.getSettings,
  });
  const gmail = useQuery({
    queryKey: extractionKeys.gmail(),
    queryFn: getGmailStatus,
  });

  // Only the date format saves from this screen; the other two have their own.
  const saveFormat = useMutation({
    mutationFn: (date_format: DateFormat) => meApi.updateSettings({ date_format }),
    onSuccess: async (saved) => {
      // StoredPreferences reads the format out of this cache entry and hands it
      // to the formatters, so writing it here is what changes how dates look.
      queryClient.setQueryData(queryKeys.settings.detail(), saved);
      // The format is module state, so nothing re-renders on its own: every
      // screen holding a date is refetched, as a currency change does.
      await Promise.all(
        settingsWriteInvalidations.map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
    },
    onError: () => toast.show(SETTINGS_COPY.saveFailed, 'neutral'),
  });

  /** The Settings modals, opened over the tabs (03 §1). */
  const open = (
    screen:
      | 'SelectCurrency'
      | 'SelectTimeZone'
      | 'NotificationRules'
      | 'ProfileAccount'
      | 'DevGallery',
  ) => navigation.navigate('App', { screen });

  const currency = settings.data?.currency;
  // The display name, or the email for an account that never set one.
  const who = profile.data?.name || profile.data?.email;

  return (
    <Screen testID="settings-screen">
      <Header title={SETTINGS_COPY.title} />

      <GroupedList title={SETTINGS_COPY.display}>
        <SettingsRow
          label={SETTINGS_COPY.currency}
          value={currency ? currencyValue(currency) : undefined}
          onPress={() => open('SelectCurrency')}
          testID="settings-currency"
        />
        <SettingsRow
          label={SETTINGS_COPY.timeZone}
          value={
            settings.data
              ? (timeZoneValue(settings.data.timezone) ?? SETTINGS_COPY.timeZoneNotSet)
              : undefined
          }
          onPress={() => open('SelectTimeZone')}
          testID="settings-timezone"
        />
        <SettingsRow
          label={SETTINGS_COPY.dateFormat}
          value={settings.data ? dateFormatValue(settings.data.date_format) : undefined}
          onPress={() => setFormatOpen(true)}
          testID="settings-date-format"
        />
      </GroupedList>

      {/* 09 §1: one row, and the rules screen holds every setting. */}
      <GroupedList title={SETTINGS_COPY.notifications}>
        <SettingsRow
          label={SETTINGS_COPY.notificationRules}
          onPress={() => open('NotificationRules')}
          testID="settings-notifications"
        />
      </GroupedList>

      <GroupedList title={SETTINGS_COPY.account}>
        <SettingsRow
          label={SETTINGS_COPY.profile}
          value={who}
          onPress={() => open('ProfileAccount')}
          testID="settings-profile"
        />
        <SettingsRow
          label={SETTINGS_COPY.exportData}
          value={SETTINGS_COPY.exportTypes}
          onPress={() => setExportOpen(true)}
          testID="settings-export"
        />
        <SettingsRow
          variant="destructive"
          label={SETTINGS_COPY.signOut}
          onPress={() => setConfirmSignOut(true)}
          testID="settings-sign-out"
        />
      </GroupedList>

      <GroupedList title={SETTINGS_COPY.connections}>
        <SettingsRow
          label={SETTINGS_COPY.sharedPlans}
          onPress={() => stack.navigate('SharedPlans')}
          testID="settings-shared-plans"
        />
        <SettingsRow
          label={SETTINGS_COPY.connectedEmail}
          value={gmail.data ? connectedEmailValue(gmail.data) : undefined}
          onPress={() => stack.navigate('ConnectEmail')}
          testID="settings-connect-email"
        />
        <SettingsRow
          label={SETTINGS_COPY.family}
          onPress={() => stack.navigate('Family')}
          testID="settings-family"
        />
      </GroupedList>

      {__DEV__ ? (
        <GroupedList title={SETTINGS_COPY.developer}>
          <SettingsRow
            label={SETTINGS_COPY.gallery}
            onPress={() => open('DevGallery')}
            testID="dev-gallery-link"
          />
        </GroupedList>
      ) : null}

      {settings.data ? (
        <DateFormatSheet
          visible={formatOpen}
          value={settings.data.date_format}
          onChoose={(pattern) => {
            setFormatOpen(false);
            if (pattern !== settings.data?.date_format) saveFormat.mutate(pattern);
          }}
          onClose={() => setFormatOpen(false)}
        />
      ) : null}

      <ExportSheet visible={exportOpen} onClose={() => setExportOpen(false)} />

      <ConfirmSheet
        visible={confirmSignOut}
        title={SETTINGS_COPY.signOutTitle}
        message={unsent ? SETTINGS_COPY.signOutUnsent : SETTINGS_COPY.signOutMessage}
        confirmLabel={SETTINGS_COPY.signOutConfirm}
        onConfirm={() => {
          setConfirmSignOut(false);
          // The app swaps to Log In; the refresh token is kept for biometric
          // unlock, as everywhere else sign-out happens (05 §5).
          void signOut();
        }}
        onCancel={() => setConfirmSignOut(false)}
        testID="sign-out-sheet"
      />
    </Screen>
  );
}

interface DateFormatSheetProps {
  visible: boolean;
  value: DateFormat;
  onChoose: (pattern: DateFormat) => void;
  onClose: () => void;
}

/**
 * 09 §1's inline picker for Date Format.
 *
 * Each option is labelled with the same date rendered that way, so the choice
 * is made by recognition rather than by reading a pattern.
 */
function DateFormatSheet({ visible, value, onChoose, onClose }: DateFormatSheetProps) {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={SETTINGS_COPY.dateFormat}
      testID="settings-date-format-sheet"
    >
      <View>
        {DATE_FORMATS.map((pattern) => {
          const selected = pattern === value;
          const label = dateFormatValue(pattern);
          return (
            <Pressable
              key={pattern}
              onPress={() => onChoose(pattern)}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              style={({ pressed }) => [styles.option, pressed && styles.optionPressed]}
              testID={`settings-date-format-${pattern}`}
            >
              <Text style={styles.optionLabel}>{label}</Text>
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
        })}
      </View>
    </BottomSheet>
  );
}

const useStyles = makeStyles(({ colors, typography }) => ({
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: sizes.minTouch,
    paddingVertical: spacing.sm,
    gap: spacing.md,
    borderBottomWidth: sizes.hairline,
    borderBottomColor: colors.border,
  },
  optionPressed: {
    backgroundColor: colors.surface2,
  },
  optionLabel: {
    ...typography.bodyLg,
    flex: 1,
  },
}));
