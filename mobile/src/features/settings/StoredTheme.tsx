/**
 * Applies the signed-in user's saved App theme (handoff 09 §6).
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
 *   `theme` into the provider. Renders nothing.
 *
 * Why it is mounted inside SessionProvider and not above it
 *   The request needs a token. Signed out there is nothing to read, and asking
 *   anyway would mean a 401 on every cold start of the Log In screen.
 *
 * Why it does not write
 *   Saving belongs to the control the user touched (ProfileAccountScreen), so
 *   this one only ever follows the server. That keeps the direction of travel
 *   obvious: the screen writes, this reads.
 *
 * The consequence to know: on a fresh install the first frames use the OS
 * scheme, then switch once the settings arrive. A stored theme cannot be known
 * before the first authenticated request, short of caching it on the device
 * and trusting it, which would show the previous account's theme after a
 * switch.
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';

import { meApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { useSession } from '@/session/SessionContext';
import { useTheme } from '@/theme';

export function StoredTheme() {
  const { status } = useSession();
  const { setPreference } = useTheme();

  const settings = useQuery({
    queryKey: queryKeys.settings.detail(),
    queryFn: meApi.getSettings,
    enabled: status === 'authenticated',
  });

  const saved = settings.data?.theme;

  useEffect(() => {
    if (saved) setPreference(saved);
  }, [saved, setPreference]);

  return null;
}
