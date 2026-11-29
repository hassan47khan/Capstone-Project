/**
 * Epic B endpoints — profile, settings, notification preferences, currencies.
 *
 * What this is for
 *   The signed-in user's own record and the lists the Settings screens need.
 *
 * Everything here is scoped to the caller by the server; there is no user id in
 * any path, which is what makes it impossible for the client to ask for someone
 * else's settings by accident.
 */

import type { PatchedProfileUpdateRequest } from '../contract';
import { request } from '../client';
import type {
  CurrencyList,
  TimeZoneList,
  NotificationPreferences,
  UserProfile,
  UserSettings,
  UserSettingsUpdate,
} from '../types';

/** The signed-in user's profile. */
export function getProfile(): Promise<UserProfile> {
  return request<UserProfile>('/me');
}

/**
 * Changes the name, or records that first-run onboarding is done.
 *
 * The contract's PATCH /me takes `name` and `has_completed_first_run` only;
 * email is not changeable here, because changing it would have to re-run
 * verification and that is its own flow.
 */
export function updateProfile(body: PatchedProfileUpdateRequest): Promise<UserProfile> {
  return request<UserProfile>('/me', { method: 'PATCH', body });
}

/** Display currency, time zone, date format and theme (US-4, US-5; 09 §1, §6). */
export function getSettings(): Promise<UserSettings> {
  return request<UserSettings>('/me/settings');
}

/**
 * Changes the display currency or time zone.
 *
 * Both have consequences beyond this screen, which is why
 * `settingsWriteInvalidations` in queryKeys.ts sweeps the dashboard and the
 * subscription list too: currency re-converts every total, and the time zone
 * moves every reminder.
 *
 * A currency with no stored exchange rate is rejected with 400
 * `rate_unavailable`, and one SubTrak does not offer with
 * `currency_unsupported` (US-4). The picker disables those rows already, but
 * the server does not rely on that.
 */
export function updateSettings(body: UserSettingsUpdate): Promise<UserSettings> {
  return request<UserSettings>('/me/settings', { method: 'PATCH', body });
}

/** Per-alert-type switches, including the discreet-notifications option. */
export function getNotificationPreferences(): Promise<NotificationPreferences> {
  return request<NotificationPreferences>('/me/notification-preferences');
}

/**
 * Replaces the whole preference set.
 *
 * PUT rather than PATCH because the server owns the full set; sending a partial
 * update would make "which switches did I actually change?" ambiguous when two
 * devices write at once.
 */
export function updateNotificationPreferences(
  body: NotificationPreferences,
): Promise<NotificationPreferences> {
  return request<NotificationPreferences>('/me/notification-preferences', {
    method: 'PUT',
    body,
  });
}

/**
 * Currencies for the picker, and the rate provider its footer names (US-4,
 * 09 §2).
 *
 * The response includes currencies WITHOUT a stored rate, flagged
 * `rate_available: false`. The picker lists those and disables them rather than
 * hiding a currency the user may be looking for — see the Currency screen.
 *
 * The whole body is returned, not just `results`: the footer has to state one
 * claim about rates ("from {provider}, updated daily"), and the provider is
 * the server's to name, not a string to hardcode in a screen.
 */
export function listCurrencies(): Promise<CurrencyList> {
  return request<CurrencyList>('/currencies');
}

/**
 * Time zones for the picker, grouped by region (US-5, 09 §4).
 *
 * Each row carries the offset in force when the server answered, which is what
 * lets the picker tick a live local clock without `Intl`. Refetch rather than
 * persist: the offsets age across a DST change.
 */
export function listTimeZones(): Promise<TimeZoneList> {
  return request<TimeZoneList>('/timezones');
}
