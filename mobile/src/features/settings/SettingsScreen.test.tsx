/**
 * Settings root (09 §1, §8, §10) against the mock API.
 */
import { NavigationContainer, useRoute } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';
import { Text } from 'react-native';

import { SessionProvider } from '@/session/SessionContext';
import type { SubscriptionInput } from '@/features/subscriptions/api';
import {
  confirmOwner,
  enqueueAdd,
  resetOutboxForTests,
} from '@/features/subscriptions/outbox';
import { tokenStore } from '@/session/tokenStore';
import { MOCK_EMAILS, mockSettings } from '@/test/fixtures';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { server } from '@/test/server';

import {
  currencyValue,
  dateFormatValue,
  SETTINGS_COPY,
  SettingsScreen,
  timeZoneValue,
} from './SettingsScreen';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Stack = createNativeStackNavigator<any>();

// Every destination, as a stub that names itself.
function Stub() {
  const route = useRoute();
  return <Text testID="stub">{route.name}</Text>;
}

// "App" holds Settings and every screen its rows open, like the real tree,
// where the Settings tab sits inside the App stack.
function AppStack() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="SettingsMain" component={SettingsScreen} />
      {[
        'SelectCurrency',
        'SelectTimeZone',
        'NotificationRules',
        'ProfileAccount',
        'SharedPlans',
        'ConnectEmail',
        'DevGallery',
      ].map((name) => (
        <Stack.Screen key={name} name={name} component={Stub} />
      ))}
    </Stack.Navigator>
  );
}

async function renderSettings(email: string = MOCK_EMAILS.full) {
  await tokenStore.setRefreshToken(`mock-refresh-${email}`);
  await renderWithProviders(
    <SessionProvider>
      <NavigationContainer>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="App" component={AppStack} />
        </Stack.Navigator>
      </NavigationContainer>
    </SessionProvider>,
    { queryClient: createTestQueryClient() },
  );
  await screen.findByTestId('settings-screen');
}

const label = (testID: string) => screen.getByTestId(testID).props.accessibilityLabel;

beforeEach(async () => {
  await tokenStore.clear();
});

describe('Settings root (09 §1)', () => {
  it('has the Display, Notifications, Account and Connections groups, as headings', async () => {
    await renderSettings();

    for (const group of [
      SETTINGS_COPY.display,
      SETTINGS_COPY.notifications,
      SETTINGS_COPY.account,
      SETTINGS_COPY.connections,
    ]) {
      expect(
        screen.getAllByRole('header', { name: new RegExp(group, 'i') }).length,
      ).toBeGreaterThan(0);
    }
    expect(screen.getByRole('header', { name: SETTINGS_COPY.title })).toBeOnTheScreen();
  });

  it('has no "Regular User Account" subtitle', async () => {
    await renderSettings();

    expect(screen.queryByText(/regular user account/i)).toBeNull();
  });

  it('Notifications is one row, with no inline toggles anywhere', async () => {
    await renderSettings();

    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(screen.getByTestId('settings-notifications')).toHaveTextContent(
      SETTINGS_COPY.notificationRules,
    );
  });

  it('shows the real display currency and name (Alex: USD, Alex Kim)', async () => {
    await renderSettings();

    await waitFor(() => expect(label('settings-currency')).toBe('Currency, USD ($)'));
    await waitFor(() => expect(label('settings-profile')).toBe('Profile, Alex Kim'));
  });

  it('formats other currencies with their symbol', () => {
    expect(currencyValue('EUR')).toBe('EUR (€)');
    expect(currencyValue('JPY')).toBe('JPY (¥)');
    expect(currencyValue('GBP')).toBe('GBP (£)');
  });

  it("shows the server's currency when it isn't USD", async () => {
    // The row reads the setting itself (GET /me/settings), not the display
    // currency echoed back by analytics, so it is right even when Home's
    // queries fail.
    server.use(
      http.get('*/me/settings', () =>
        HttpResponse.json({ ...mockSettings, currency: 'EUR' }),
      ),
    );
    await renderSettings();

    await waitFor(() => expect(label('settings-currency')).toBe('Currency, EUR (€)'));
  });

  it('shows the time zone as its city, and "Not set" when there is none', async () => {
    await renderSettings();
    await waitFor(() => expect(label('settings-timezone')).toBe('Time Zone, New York'));

    expect(timeZoneValue('Europe/London')).toBe('London');
    expect(timeZoneValue(null)).toBeUndefined();
  });

  it('shows the date format as a worked example, not a pattern', async () => {
    await renderSettings();

    await waitFor(() =>
      expect(label('settings-date-format')).toBe('Date Format, Oct 3, 2026'),
    );
    expect(dateFormatValue('MM/DD/YYYY')).toBe('10/03/2026');
    expect(dateFormatValue('DD/MM/YYYY')).toBe('03/10/2026');
    expect(dateFormatValue('YYYY-MM-DD')).toBe('2026-10-03');
  });

  it('saves a new date format inline (09 §1)', async () => {
    const saved: Record<string, unknown>[] = [];
    server.use(
      http.patch('*/me/settings', async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        saved.push(body);
        return HttpResponse.json({ ...mockSettings, ...body });
      }),
    );
    await renderSettings();
    await waitFor(() =>
      expect(label('settings-date-format')).toBe('Date Format, Oct 3, 2026'),
    );

    await fireEvent.press(screen.getByTestId('settings-date-format'));
    await fireEvent.press(screen.getByTestId('settings-date-format-YYYY-MM-DD'));

    await waitFor(() => expect(saved).toEqual([{ date_format: 'YYYY-MM-DD' }]));
    await waitFor(() =>
      expect(label('settings-date-format')).toBe('Date Format, 2026-10-03'),
    );
  });

  it('an account with no name shows its email instead', async () => {
    server.use(
      http.get('*/me', () =>
        HttpResponse.json({
          id: 'u1',
          email: 'sam@subtrak.test',
          name: null,
          email_verified: true,
          has_completed_first_run: true,
        }),
      ),
    );
    await renderSettings();

    await waitFor(() =>
      expect(label('settings-profile')).toBe('Profile, sam@subtrak.test'),
    );
  });
});

describe('the Connected email row (11 §2.8)', () => {
  const serveGmail = (body: object) =>
    server.use(http.get('*/integrations/gmail', () => HttpResponse.json(body)));

  it('names the connected account', async () => {
    serveGmail({
      connected: true,
      needs_reconnect: false,
      email: 'alex@subtrak.test',
      connected_at: '2026-10-01T09:00:00Z',
    });
    await renderSettings();

    await waitFor(() =>
      expect(label('settings-connect-email')).toBe('Connected Email, alex@subtrak.test'),
    );
  });

  it('says Reconnect when Google has withdrawn the grant', async () => {
    // Showing the address as though it still worked would leave the user with
    // scans that fail for no visible reason.
    serveGmail({
      connected: false,
      needs_reconnect: true,
      email: 'alex@subtrak.test',
      connected_at: '2026-10-01T09:00:00Z',
    });
    await renderSettings();

    await waitFor(() =>
      expect(label('settings-connect-email')).toBe(
        `Connected Email, ${SETTINGS_COPY.reconnect}`,
      ),
    );
  });

  it('says Not connected when it never was', async () => {
    serveGmail({
      connected: false,
      needs_reconnect: false,
      email: null,
      connected_at: null,
    });
    await renderSettings();

    await waitFor(() =>
      expect(label('settings-connect-email')).toBe(
        `Connected Email, ${SETTINGS_COPY.notConnected}`,
      ),
    );
  });
});

describe('the rows lead to their screens', () => {
  it.each([
    ['settings-currency', 'SelectCurrency'],
    ['settings-timezone', 'SelectTimeZone'],
    ['settings-notifications', 'NotificationRules'],
    ['settings-profile', 'ProfileAccount'],
    ['settings-shared-plans', 'SharedPlans'],
    ['settings-connect-email', 'ConnectEmail'],
  ])('%s opens %s', async (testID, route) => {
    await renderSettings();

    await fireEvent.press(screen.getByTestId(testID));

    expect(await screen.findByTestId('stub')).toHaveTextContent(route);
  });
});

describe('when the values fail to load (09 §8)', () => {
  it('every row still works, and Sign Out is still there', async () => {
    let calls = 0;
    const down = () => {
      calls += 1;
      return HttpResponse.json(
        { error: { code: 'server_error', message: 'Down.' } },
        { status: 503 },
      );
    };
    server.use(http.get('*/me', down), http.get('*/me/settings', down));
    await renderSettings();
    await waitFor(() => expect(calls).toBeGreaterThanOrEqual(2));

    // No values, no error screen: the rows are all there.
    expect(label('settings-currency')).toBe('Currency');
    expect(label('settings-profile')).toBe('Profile');
    expect(screen.getByTestId('settings-sign-out')).toBeOnTheScreen();
  });
});

describe('Export Data (09 §1)', () => {
  it('opens the CSV / JSON sheet', async () => {
    await renderSettings();
    expect(screen.getByTestId('settings-export').props.accessibilityLabel).toBe(
      'Export Data, CSV / JSON',
    );
    await fireEvent.press(screen.getByTestId('settings-export'));
    expect(await screen.findByTestId('export-csv')).toBeOnTheScreen();
  });
});

describe('Sign Out (09 §1)', () => {
  it('is the red destructive row, and asks first', async () => {
    await renderSettings();

    await fireEvent.press(screen.getByTestId('settings-sign-out'));

    const sheet = await screen.findByTestId('sign-out-sheet');
    expect(within(sheet).getByText(SETTINGS_COPY.signOutTitle)).toBeOnTheScreen();
    expect(await tokenStore.getRefreshToken()).toBeTruthy();
  });

  it('warns when saves made offline are still waiting (09 §7)', async () => {
    await renderSettings();
    await act(async () => {
      await confirmOwner('u1');
      await enqueueAdd({ name: 'Queued' } as SubscriptionInput, 'k1');
    });
    await fireEvent.press(screen.getByTestId('settings-sign-out'));

    const sheet = await screen.findByTestId('sign-out-sheet');
    expect(
      within(sheet).getByText(/You have unsaved changes\. Sign out anyway\?/),
    ).toBeOnTheScreen();
    await act(async () => resetOutboxForTests());
  });

  it('Cancel keeps you signed in', async () => {
    await renderSettings();
    await fireEvent.press(screen.getByTestId('settings-sign-out'));
    await screen.findByTestId('sign-out-sheet');

    await fireEvent.press(screen.getByText('Cancel'));

    await waitFor(() => expect(screen.queryByTestId('sign-out-sheet')).toBeNull());
    expect(await tokenStore.getRefreshToken()).toBeTruthy();
  });

  it('confirming signs out', async () => {
    await renderSettings();
    await fireEvent.press(screen.getByTestId('settings-sign-out'));
    await screen.findByTestId('sign-out-sheet');

    await fireEvent.press(screen.getByTestId('sign-out-sheet-confirm'));

    await waitFor(async () => expect(await tokenStore.getRefreshToken()).toBeNull());
  });
});
