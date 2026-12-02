/**
 * Applies the signed-in user's saved display preferences (handoff 09 §1, §6):
 * the App theme and the date format.
 *
 * Why this exists as its own component
 *   `ThemeProvider` holds the live preference in state, which is right — the
 *   theme has to flip instantly when the segmented control is tapped, with no
 *   round trip. But state alone resets on every launch, so the control looked
 *   like it worked and then forgot. 09 §11 asks that every setting "persist
 *   server-side and survive reinstall", and `UserSettings.theme` is where it
 *   lives.
 *
 * What it does
 *   Once the session is authenticated, reads `GET /me/settings` and pushes
 *   `theme` into the theme provider and `date_format` into the date
 *   formatters. Renders nothing.
 *
 * Why it is mounted inside SessionProvider and not above it
 *   The request needs a token. Signed out there is nothing to read, and asking
 *   anyway would mean a 401 on every cold start of the Log In screen.
 *
 * Why it does not write
 *   Saving belongs to the control the user touched (ProfileAccountScreen for
 *   the theme, SettingsScreen for the date format), so this one only ever
 *   follows the server. That keeps the direction of travel obvious: the screen
 *   writes, this reads.
 *
 * Why it applies the theme only once per signed-in session
 *   The provider is the live preference, and the segmented control writes to it
 *   directly so the flip is instant. If this component also followed every
 *   later value of `settings.theme`, the cache would become a second writer:
 *   each save puts its own response back into the cache, so two quick taps
 *   whose answers land out of order would pull the theme back to the earlier
 *   choice, and even in order it flickers through both. A failed save would be
 *   undone by the next unrelated refetch too. So the stored theme is a starting
 *   point, applied on the first read of a session; after that the user's taps
 *   own the preference until the next launch.
 *
 * Why the date format follows every change and the theme does not
 *   Nothing else writes the date format, and changing it cannot flicker: it
 *   only shows up the next time a date is rendered. The theme is live state
 *   the user is tapping at, so it gets the once-per-session treatment above.
 *
 * The consequence to know: on a fresh install the first frames use the OS
 * scheme, then switch once the settings arrive. A stored theme cannot be known
 * before the first authenticated request, short of caching it on the device
 * and trusting it, which would show the previous account's theme after a
 * switch.
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import { meApi } from '@/api/endpoints';
import { resetDisplayDateFormat, setDisplayDateFormat } from '@/api/format';
import { queryKeys } from '@/api/queryKeys';
import { useSession } from '@/session/SessionContext';
import { useTheme } from '@/theme';

export function StoredPreferences() {
  const { status } = useSession();
  const { setPreference } = useTheme();
  const applied = useRef(false);

  const settings = useQuery({
    queryKey: queryKeys.settings.detail(),
    queryFn: meApi.getSettings,
    enabled: status === 'authenticated',
  });

  const saved = settings.data?.theme;
  const savedDateFormat = settings.data?.date_format;

  useEffect(() => {
    // Signing out arms it again, so the next account gets its own theme
    // rather than keeping whatever the previous one chose.
    if (status !== 'authenticated') {
      applied.current = false;
      return;
    }
    if (applied.current || !saved) return;
    applied.current = true;
    setPreference(saved);
  }, [status, saved, setPreference]);

  useEffect(() => {
    if (status !== 'authenticated') {
      // Module state outlives the screen, so the next account must not inherit
      // the previous one's format.
      resetDisplayDateFormat();
      return;
    }
    if (savedDateFormat) setDisplayDateFormat(savedDateFormat);
  }, [status, savedDateFormat]);

  return null;
}
