/**
 * Select Time Zone (09 §4, §7, §8, §10) against the mock API, which answers
 * like the real `/timezones` and `/me/settings`.
 *
 * The clock arithmetic is tested directly as well as through the screen: the
 * row times are computed from the server's offset rather than `Intl`, because
 * Hermes and Node disagree (see the screen's header), so the arithmetic is
 * the thing that has to be right.
 */
import { NavigationContainer, useNavigation } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';
import { Pressable, Text } from 'react-native';

import { SessionProvider } from '@/session/SessionContext';
import { tokenStore } from '@/session/tokenStore';
import {
  MOCK_EMAILS,
  MOCK_TIME_ZONE_REGIONS,
  mockSettings,
  mockSettingsNoTimezone,
  mockTimeZones,
} from '@/test/fixtures';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { server } from '@/test/server';

import {
  CLOCK_TICK_MS,
  SelectTimeZoneScreen,
  TIMEZONE_COPY,
  formatOffset,
  formatZoneTime,
  groupZones,
  matchZones,
} from './SelectTimeZoneScreen';

const ALEX = MOCK_EMAILS.full;
const SETTINGS_URL = '*/me/settings';

// 2026-10-01 12:00 UTC, the day every fixture is written for.
const NOON_UTC = Date.UTC(2026, 9, 1, 12, 0);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Stack = createNativeStackNavigator<any>();

function SettingsStub() {
  const navigation = useNavigation();
  return (
    <Pressable
      testID="open-timezone"
      onPress={() => (navigation.navigate as (route: string) => void)('SelectTimeZone')}
    >
      <Text>Settings</Text>
    </Pressable>
  );
}

async function renderPicker(queryClient: QueryClient = createTestQueryClient()) {
  await tokenStore.setRefreshToken(`mock-refresh-${ALEX}`);
  await renderWithProviders(
    <SessionProvider>
      <NavigationContainer>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="SettingsMain" component={SettingsStub} />
          <Stack.Screen name="SelectTimeZone" component={SelectTimeZoneScreen} />
        </Stack.Navigator>
      </NavigationContainer>
    </SessionProvider>,
    { queryClient },
  );
  await fireEvent.press(await screen.findByTestId('open-timezone'));
  await screen.findByTestId('select-timezone-screen');
}

async function renderLoaded(queryClient?: QueryClient) {
  await renderPicker(queryClient);
  await screen.findByTestId('timezone-row-America/New_York');
}

const rowLabel = (name: string) =>
  screen.getByTestId(`timezone-row-${name}`).props.accessibilityLabel;
const rowState = (name: string) =>
  screen.getByTestId(`timezone-row-${name}`).props.accessibilityState;

describe('the offset arithmetic (09 §4)', () => {
  it('formats an offset signed and padded', () => {
    expect(formatOffset(-240)).toBe('-04:00');
    expect(formatOffset(120)).toBe('+02:00');
    expect(formatOffset(0)).toBe('+00:00');
    // India is half an hour off the hour.
    expect(formatOffset(330)).toBe('+05:30');
  });

  it('turns UTC milliseconds plus an offset into a wall clock', () => {
    // 12:00 UTC is 08:00 in New York (-4) and 21:00 in Tokyo (+9).
    expect(formatZoneTime(NOON_UTC, -240)).toBe('8:00 AM');
    expect(formatZoneTime(NOON_UTC, 540)).toBe('9:00 PM');
    expect(formatZoneTime(NOON_UTC, 0)).toBe('12:00 PM');
    // Midnight reads as 12, not 0.
    expect(formatZoneTime(Date.UTC(2026, 9, 1, 0, 5), 0)).toBe('12:05 AM');
  });

  it('rolls the date over when the offset crosses midnight', () => {
    // 23:30 UTC is already the next morning in Tokyo; only the clock shows.
    expect(formatZoneTime(Date.UTC(2026, 9, 1, 23, 30), 540)).toBe('8:30 AM');
  });
});

describe('search (09 §4)', () => {
  it('matches a city, an IANA name and an abbreviation', () => {
    expect(matchZones(mockTimeZones, 'york').map((row) => row.name)).toEqual([
      'America/New_York',
    ]);
    expect(matchZones(mockTimeZones, 'europe/').map((row) => row.city)).toEqual([
      'London',
      'Berlin',
    ]);
    expect(matchZones(mockTimeZones, 'jst').map((row) => row.city)).toEqual(['Tokyo']);
  });

  it('matches an offset however it is typed', () => {
    // Someone thinking in offsets should not have to guess the padding.
    for (const term of ['+2', '+02', '+02:00']) {
      expect(matchZones(mockTimeZones, term).map((row) => row.city)).toEqual(['Berlin']);
    }
    expect(matchZones(mockTimeZones, '-04:00').map((row) => row.city)).toEqual([
      'New York',
      'Toronto',
    ]);
  });

  it('an empty term keeps everything', () => {
    expect(matchZones(mockTimeZones, '   ').length).toBe(mockTimeZones.length);
  });

  it('a search matching nothing offers a way back (11 §3.2)', async () => {
    await renderLoaded();

    await fireEvent.changeText(screen.getByTestId('timezone-search-input'), 'zzz');

    expect(await screen.findByTestId('timezone-no-match')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(TIMEZONE_COPY.clearSearch));
    expect(await screen.findByTestId('timezone-row-America/New_York')).toBeOnTheScreen();
  });
});

describe('grouping (09 §4)', () => {
  it('keeps the regions in the order the server gives', () => {
    const groups = groupZones(mockTimeZones, MOCK_TIME_ZONE_REGIONS);

    expect(groups.map((group) => group.region)).toEqual([
      'Americas',
      'Europe',
      'Asia',
      'UTC',
    ]);
  });

  it('drops a heading with no rows under it', () => {
    const groups = groupZones(
      mockTimeZones.filter((row) => row.region === 'Europe'),
      MOCK_TIME_ZONE_REGIONS,
    );

    expect(groups.map((group) => group.region)).toEqual(['Europe']);
  });

  it('renders a heading per region on screen', async () => {
    await renderLoaded();

    for (const region of ['Americas', 'Europe', 'Asia']) {
      expect(screen.getByText(region)).toBeOnTheScreen();
    }
  });
});

describe('the rows (09 §4, §10)', () => {
  it('announce the city, abbreviation, offset and time together', async () => {
    await renderLoaded();

    // The time depends on the real clock, so match its shape, not a value.
    expect(rowLabel('America/New_York')).toMatch(
      /^New York, EDT, UTC -04:00, \d{1,2}:\d{2} (AM|PM)$/,
    );
  });

  it("marks the user's zone as selected", async () => {
    await renderLoaded();

    await waitFor(() => expect(rowState('America/New_York').selected).toBe(true));
    expect(rowState('Europe/London').selected).toBe(false);
  });

  it('ticks while the screen is open, from the device clock', async () => {
    jest.useFakeTimers().setSystemTime(NOON_UTC);
    try {
      await renderLoaded();
      await waitFor(() => expect(rowLabel('UTC')).toContain('12:00 PM'));

      // An hour on the device clock, then the next tick.
      jest.setSystemTime(NOON_UTC + 60 * 60_000);
      await act(async () => {
        jest.advanceTimersByTime(CLOCK_TICK_MS);
      });

      await waitFor(() => expect(rowLabel('UTC')).toContain('1:00 PM'));
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('states (09 §8, 11 §3.1)', () => {
  it('shows a loading state, never a blank frame', async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get('*/timezones', async () => {
        await held;
        return HttpResponse.json({
          regions: MOCK_TIME_ZONE_REGIONS,
          results: mockTimeZones,
        });
      }),
    );
    await renderPicker();

    expect(screen.getByTestId('timezone-loading')).toBeOnTheScreen();

    release();
    await screen.findByTestId('timezone-row-America/New_York');
  });

  it('offers a retry when the list fails', async () => {
    server.use(
      http.get('*/timezones', () =>
        HttpResponse.json(
          { error: { code: 'server_error', message: 'Down.' } },
          { status: 503 },
        ),
      ),
    );
    await renderPicker();

    expect(await screen.findByTestId('timezone-error')).toBeOnTheScreen();
  });

  it('says so when the user has never set a zone (US-5)', async () => {
    server.use(http.get(SETTINGS_URL, () => HttpResponse.json(mockSettingsNoTimezone)));
    await renderLoaded();

    expect(await screen.findByTestId('timezone-not-set')).toBeOnTheScreen();
  });

  it('hides that note once a zone is set', async () => {
    await renderLoaded();
    await waitFor(() => expect(rowState('America/New_York').selected).toBe(true));

    expect(screen.queryByTestId('timezone-not-set')).toBeNull();
  });
});

describe('saving (09 §8)', () => {
  it('writes the zone and closes', async () => {
    const saved: Record<string, unknown>[] = [];
    server.use(
      http.patch(SETTINGS_URL, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        saved.push(body);
        return HttpResponse.json({ ...mockSettings, ...body });
      }),
    );
    await renderLoaded();

    await fireEvent.press(screen.getByTestId('timezone-row-Asia/Tokyo'));

    await waitFor(() => expect(saved).toEqual([{ timezone: 'Asia/Tokyo' }]));
  });

  it('saves nothing when the zone is already the current one', async () => {
    let patches = 0;
    server.use(
      http.patch(SETTINGS_URL, async ({ request }) => {
        patches += 1;
        const body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...mockSettings, ...body });
      }),
    );
    await renderLoaded();
    await waitFor(() => expect(rowState('America/New_York').selected).toBe(true));

    await fireEvent.press(screen.getByTestId('timezone-row-America/New_York'));

    expect(patches).toBe(0);
  });

  it('two quick row taps send one write and close once', async () => {
    // Regression (#215 review): `goBack` used to sit in the mutation's
    // options, which run whether or not the screen is still mounted, so two
    // taps closed the picker and then Settings behind it.
    const saved: Record<string, unknown>[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.patch(SETTINGS_URL, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        saved.push(body);
        await held;
        return HttpResponse.json({ ...mockSettings, ...body });
      }),
    );
    await renderLoaded();

    await fireEvent.press(screen.getByTestId('timezone-row-Asia/Tokyo'));
    await waitFor(() => expect(saved).toHaveLength(1));
    await fireEvent.press(screen.getByTestId('timezone-row-Europe/London'));

    expect(saved).toEqual([{ timezone: 'Asia/Tokyo' }]);

    release();
    // One write, so one close.
    await waitFor(() =>
      expect(screen.queryByTestId('select-timezone-screen')).not.toBeOnTheScreen(),
    );
    expect(screen.getByTestId('open-timezone')).toBeOnTheScreen();
  });

  it('closing mid-save leaves Settings underneath alone', async () => {
    const saved: Record<string, unknown>[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.patch(SETTINGS_URL, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        saved.push(body);
        await held;
        return HttpResponse.json({ ...mockSettings, ...body });
      }),
    );
    await renderLoaded();

    await fireEvent.press(screen.getByTestId('timezone-row-Asia/Tokyo'));
    await waitFor(() => expect(saved).toHaveLength(1));

    // X while the write is in flight: the save owns the close.
    await fireEvent.press(screen.getByTestId('header-close'));
    expect(screen.getByTestId('select-timezone-screen')).toBeOnTheScreen();

    release();
    await waitFor(() =>
      expect(screen.queryByTestId('select-timezone-screen')).not.toBeOnTheScreen(),
    );
  });

  it('a failed save says so and leaves the list up', async () => {
    server.use(
      http.patch(SETTINGS_URL, () =>
        HttpResponse.json(
          { error: { code: 'timezone_invalid', message: 'Unknown zone.' } },
          { status: 400 },
        ),
      ),
    );
    await renderLoaded();

    await fireEvent.press(screen.getByTestId('timezone-row-Asia/Tokyo'));

    expect(await screen.findByText(TIMEZONE_COPY.saveFailed)).toBeOnTheScreen();
    expect(screen.getByTestId('select-timezone-screen')).toBeOnTheScreen();
  });
});
