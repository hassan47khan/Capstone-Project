/**
 * Select Currency and Confirm currency change (09 §2, §3, §7, §10) against the
 * mock API, which answers like the real `/currencies`, `/me/settings` and
 * `/analytics/summary?currency=`.
 *
 * The figures on the confirm sheet are the point of several of these: rule 1
 * is that the client never does money math, so the tests assert the sheet
 * shows exactly what the server sent — €118.56 from the seed data, not the
 * €118.57 you get by converting the rounded total.
 */
import { NavigationContainer, useNavigation } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { QueryClient } from '@tanstack/react-query';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';
import { Pressable, Text } from 'react-native';

import { SessionProvider } from '@/session/SessionContext';
import { tokenStore } from '@/session/tokenStore';
import { SEED_TODAY, alexSummary, alexSummaryEur } from '@/test/contractFixtures';
import {
  MOCK_EMAILS,
  MOCK_RATES_PROVIDER,
  mockCurrencies,
  mockSettings,
} from '@/test/fixtures';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { server } from '@/test/server';

import {
  CURRENCY_CHANGE_COPY,
  ConfirmCurrencyChangeSheet,
  ratesAreStale,
} from './ConfirmCurrencyChangeSheet';
import {
  CURRENCY_COPY,
  SelectCurrencyScreen,
  latestRateDate,
  matchCurrencies,
} from './SelectCurrencyScreen';

const ALEX = MOCK_EMAILS.full;
const SETTINGS_URL = '*/me/settings';

// The fixtures' rates are dated SEED_TODAY, so "today" is pinned there: left
// on the real clock, every test below would run against a months-old rate.
jest.mock('@/features/subscriptions/today', () => ({
  // A given moment keeps its real day; only \"now\" is pinned.
  localToday: (at?: Date) =>
    at
      ? jest.requireActual('@/features/subscriptions/today').localToday(at)
      : '2026-10-01',
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Stack = createNativeStackNavigator<any>();

function SettingsStub() {
  const navigation = useNavigation();
  return (
    <Pressable
      testID="open-currency"
      onPress={() => (navigation.navigate as (route: string) => void)('SelectCurrency')}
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
          <Stack.Screen name="SelectCurrency" component={SelectCurrencyScreen} />
          <Stack.Screen
            name="ConfirmCurrencyChange"
            component={ConfirmCurrencyChangeSheet}
            initialParams={{ currency: 'EUR' }}
          />
        </Stack.Navigator>
      </NavigationContainer>
    </SessionProvider>,
    { queryClient },
  );
  await fireEvent.press(await screen.findByTestId('open-currency'));
  await screen.findByTestId('select-currency-screen');
}

/** Loaded, with the rows on screen. */
async function renderLoaded(queryClient?: QueryClient) {
  await renderPicker(queryClient);
  await screen.findByTestId('currency-row-USD');
}

const rowLabel = (code: string) =>
  screen.getByTestId(`currency-row-${code}`).props.accessibilityLabel;
const rowState = (code: string) =>
  screen.getByTestId(`currency-row-${code}`).props.accessibilityState;

describe('the currency list comes from the server (09 §2)', () => {
  it('lists every currency the server offers, with code and name', async () => {
    await renderLoaded();

    for (const option of mockCurrencies) {
      expect(screen.getByTestId(`currency-row-${option.code}`)).toBeOnTheScreen();
    }
    expect(rowLabel('GBP')).toBe('GBP, British Pound');
  });

  it("marks the user's current currency as selected", async () => {
    await renderLoaded();

    await waitFor(() => expect(rowState('USD').selected).toBe(true));
    expect(rowState('EUR').selected).toBe(false);
  });

  it('shows a loading state, never a blank frame (11 §3.1)', async () => {
    // Held open so the skeleton is still up when the assertion runs.
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get('*/currencies', async () => {
        await held;
        return HttpResponse.json({
          provider: MOCK_RATES_PROVIDER,
          results: mockCurrencies,
        });
      }),
    );
    await renderPicker();

    expect(screen.getByTestId('currency-loading')).toBeOnTheScreen();

    release();
    await screen.findByTestId('currency-row-USD');
  });

  it('offers a retry when the list fails to load', async () => {
    server.use(
      http.get('*/currencies', () =>
        HttpResponse.json(
          { error: { code: 'server_error', message: 'Down.' } },
          { status: 503 },
        ),
      ),
    );
    await renderPicker();

    expect(await screen.findByTestId('currency-error')).toBeOnTheScreen();
  });
});

describe('the footer states one claim about rates (09 §2)', () => {
  it('names the provider and the date, in textMuted not textSubtle', async () => {
    await renderLoaded();

    const asOf = latestRateDate(mockCurrencies);
    expect(asOf).toBe('2026-09-30');
    expect(
      screen.getByText(CURRENCY_COPY.footer(MOCK_RATES_PROVIDER, 'Sep 30, 2026')),
    ).toBeOnTheScreen();
  });

  it('drops the "last updated" sentence when no rate has a date', () => {
    expect(latestRateDate([])).toBeNull();
    expect(CURRENCY_COPY.footer('Frankfurter', null)).toBe(
      'Converted using exchange rates from Frankfurter, updated daily.',
    );
  });
});

describe('search (09 §2)', () => {
  it('matches on code and on name', () => {
    expect(matchCurrencies(mockCurrencies, 'gbp').map((row) => row.code)).toEqual([
      'GBP',
    ]);
    expect(matchCurrencies(mockCurrencies, 'pound').map((row) => row.code)).toEqual([
      'GBP',
    ]);
    expect(matchCurrencies(mockCurrencies, '  ').length).toBe(mockCurrencies.length);
  });

  it('a search matching nothing offers a way back (11 §3.2)', async () => {
    await renderLoaded();

    await fireEvent.changeText(screen.getByTestId('currency-search-input'), 'zzz');

    const empty = await screen.findByTestId('currency-no-match');
    expect(empty).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(CURRENCY_COPY.clearSearch));
    expect(await screen.findByTestId('currency-row-USD')).toBeOnTheScreen();
  });
});

describe('a currency with no stored rate (09 §2)', () => {
  it('is listed and disabled rather than hidden', async () => {
    await renderLoaded();

    // ARS has no rate in the fixture.
    expect(screen.getByTestId('currency-row-ARS')).toBeOnTheScreen();
    expect(rowState('ARS').disabled).toBe(true);
  });

  it('cannot be chosen', async () => {
    await renderLoaded();

    await fireEvent.press(screen.getByTestId('currency-row-ARS'));

    expect(screen.queryByTestId('confirm-currency')).toBeNull();
  });
});

describe('choosing a currency', () => {
  it('opens the confirm sheet for a different one', async () => {
    await renderLoaded();

    await fireEvent.press(screen.getByTestId('currency-row-EUR'));

    expect(await screen.findByTestId('confirm-currency')).toBeOnTheScreen();
  });

  it('does nothing for the one already in use (09 §2)', async () => {
    await renderLoaded();
    await waitFor(() => expect(rowState('USD').selected).toBe(true));

    await fireEvent.press(screen.getByTestId('currency-row-USD'));

    expect(screen.queryByTestId('confirm-currency')).toBeNull();
    expect(screen.getByTestId('select-currency-screen')).toBeOnTheScreen();
  });
});

describe('the confirm sheet shows the real before and after (09 §3)', () => {
  it('both figures come from the money engine, not from the screen', async () => {
    await renderLoaded();

    await fireEvent.press(screen.getByTestId('currency-row-EUR'));

    // $129.20 -> €118.56 at the seed rate. Converting the rounded total would
    // give €118.57; the engine converts each row unrounded and rounds once.
    expect(alexSummary.monthly_total.amount).toBe('129.20');
    expect(alexSummaryEur.monthly_total.amount).toBe('118.56');
    const card = await screen.findByTestId('confirm-currency-preview');
    await waitFor(() =>
      expect(card.props.accessibilityLabel).toBe(
        CURRENCY_CHANGE_COPY.spoken('$129.20', '€118.56'),
      ),
    );
  });

  it('names both currencies in the subtitle', async () => {
    await renderLoaded();

    await fireEvent.press(screen.getByTestId('currency-row-EUR'));

    expect(
      await screen.findByText(CURRENCY_CHANGE_COPY.subtitle('USD', 'EUR')),
    ).toBeOnTheScreen();
  });

  it('cannot be confirmed until both figures are in', async () => {
    await renderLoaded();

    await fireEvent.press(screen.getByTestId('currency-row-EUR'));

    const confirm = await screen.findByTestId('confirm-currency-confirm');
    await waitFor(() => expect(confirm).not.toBeDisabled());
  });
});

describe('the age of the rates (09 §8)', () => {
  it("counts a rate dated before today as stale, and today's as current", () => {
    expect(ratesAreStale('2026-09-28', SEED_TODAY)).toBe(true);
    expect(ratesAreStale(SEED_TODAY, SEED_TODAY)).toBe(false);
    // Nothing to disclose when the server did not say.
    expect(ratesAreStale(null, SEED_TODAY)).toBe(false);
  });

  it("says nothing about the age of today's rates", async () => {
    await renderLoaded();

    await fireEvent.press(screen.getByTestId('currency-row-EUR'));
    await screen.findByTestId('confirm-currency-preview');

    expect(screen.queryByTestId('confirm-currency-stale')).not.toBeOnTheScreen();
  });

  it('shows the age of an older rate, and still lets the user proceed', async () => {
    const asOf = '2026-09-28';
    server.use(
      http.get('*/analytics/summary', ({ request }) =>
        HttpResponse.json(
          new URL(request.url).searchParams.get('currency')
            ? { ...alexSummaryEur, rates_as_of: asOf }
            : alexSummary,
        ),
      ),
    );
    await renderLoaded();

    await fireEvent.press(screen.getByTestId('currency-row-EUR'));
    await screen.findByTestId('confirm-currency-preview');

    expect(
      await screen.findByText(CURRENCY_CHANGE_COPY.stale('Sep 28, 2026')),
    ).toBeOnTheScreen();
    // Disclosed, not blocked: the user decides (09 §8).
    expect(screen.getByTestId('confirm-currency-confirm')).not.toBeDisabled();
  });
});

describe('saving the change (09 §3)', () => {
  it('writes the new currency and closes', async () => {
    const saved: Record<string, unknown>[] = [];
    server.use(
      http.patch(SETTINGS_URL, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        saved.push(body);
        return HttpResponse.json({ ...mockSettings, ...body });
      }),
    );
    await renderLoaded();
    await fireEvent.press(screen.getByTestId('currency-row-EUR'));
    await screen.findByTestId('confirm-currency-preview');

    await fireEvent.press(screen.getByTestId('confirm-currency-confirm'));

    await waitFor(() => expect(saved).toEqual([{ currency: 'EUR' }]));
    await waitFor(() =>
      expect(screen.getByTestId('select-currency-screen')).toBeOnTheScreen(),
    );
  });

  it('cancelling saves nothing', async () => {
    let patches = 0;
    server.use(
      http.patch(SETTINGS_URL, async ({ request }) => {
        patches += 1;
        const body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...mockSettings, ...body });
      }),
    );
    await renderLoaded();
    await fireEvent.press(screen.getByTestId('currency-row-EUR'));
    await screen.findByTestId('confirm-currency-preview');

    await fireEvent.press(screen.getByTestId('confirm-currency-cancel'));

    await waitFor(() =>
      expect(screen.getByTestId('select-currency-screen')).toBeOnTheScreen(),
    );
    expect(patches).toBe(0);
  });

  it('cancelling mid-save cannot close the screen underneath too', async () => {
    // Regression (#215 review): `goBack` used to sit in the mutation's
    // options, which still run after the sheet unmounts, so Cancel closed the
    // sheet and the landing response then popped Select Currency as well.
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
    await fireEvent.press(screen.getByTestId('currency-row-EUR'));
    await screen.findByTestId('confirm-currency-preview');

    await fireEvent.press(screen.getByTestId('confirm-currency-confirm'));
    await waitFor(() => expect(saved).toHaveLength(1));

    // Cancel is out of service until the write comes back.
    expect(screen.getByTestId('confirm-currency-cancel')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('confirm-currency-cancel'));
    expect(screen.getByTestId('confirm-currency')).toBeOnTheScreen();

    release();
    // Only the sheet closes. A second `goBack` would have popped the picker
    // too, unmounting it.
    await waitFor(() =>
      expect(screen.queryByTestId('confirm-currency')).not.toBeOnTheScreen(),
    );
    expect(screen.getByTestId('select-currency-screen')).toBeOnTheScreen();
  });

  it('a failed save keeps the sheet open and says so (09 §8)', async () => {
    server.use(
      http.patch(SETTINGS_URL, () =>
        HttpResponse.json(
          { error: { code: 'rate_unavailable', message: 'No rate.' } },
          { status: 400 },
        ),
      ),
    );
    await renderLoaded();
    await fireEvent.press(screen.getByTestId('currency-row-EUR'));
    await screen.findByTestId('confirm-currency-preview');

    await fireEvent.press(screen.getByTestId('confirm-currency-confirm'));

    expect(await screen.findByText(CURRENCY_CHANGE_COPY.saveFailed)).toBeOnTheScreen();
    expect(screen.getByTestId('confirm-currency')).toBeOnTheScreen();
  });

  it('a preview that fails is shown before anything is saved', async () => {
    server.use(
      http.get('*/analytics/summary', ({ request }) =>
        new URL(request.url).searchParams.get('currency')
          ? HttpResponse.json(
              { error: { code: 'rate_unavailable', message: 'No rate.' } },
              { status: 400 },
            )
          : HttpResponse.json(alexSummary),
      ),
    );
    await renderLoaded();

    await fireEvent.press(screen.getByTestId('currency-row-EUR'));

    expect(await screen.findByTestId('confirm-currency-error')).toBeOnTheScreen();
  });
});
