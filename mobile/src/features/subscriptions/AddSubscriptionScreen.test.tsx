/**
 * Add Subscription (07 §1–3, §9, §12) against the mock API.
 */
import { NavigationContainer, useRoute } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';
import { onlineManager } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Button, PixelRatio, Text } from 'react-native';

import { SessionProvider } from '@/session/SessionContext';
import { tokenStore } from '@/session/tokenStore';
import { subscriptionWriteInvalidations } from '@/api/queryKeys';
import { MOCK_EMAILS } from '@/test/fixtures';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { server } from '@/test/server';
import { deleteMockSubscription, subscriptionListFor } from '@/test/subscriptionFixtures';

import { ADD_COPY, AddSubscriptionScreen } from './AddSubscriptionScreen';
import { SUCCESS_COPY } from './AddSuccess';
import type { SubscriptionInput } from './api';
import { FORM_COPY } from './formRules';
import {
  confirmOwner,
  enqueueAdd,
  offerFix,
  outboxEntries,
  peekFix,
  releaseOwner,
  resetOutboxForTests,
  restoreOwner,
  type Rejection,
} from './outbox';
import { PRIVATE_COPY } from './SubscriptionForm';

// A fixed "today" for the start-date rule.
jest.mock('./today', () => ({ localToday: () => '2026-10-23' }));

// Loosely typed: the stubs stand in for routes in several navigators.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Stack = createNativeStackNavigator<any>();

function Stub() {
  const route = useRoute();
  return (
    <Text testID="stub">
      {route.name} {JSON.stringify(route.params ?? {})}
    </Text>
  );
}

// A screen underneath the modal, with a button that opens Add.
function Home({ navigation }: { navigation: { navigate: (name: string) => void } }) {
  return (
    <Button title="Open add" onPress={() => navigation.navigate('AddSubscription')} />
  );
}

async function renderAdd(queryClient = createTestQueryClient(), { settle = true } = {}) {
  await tokenStore.setRefreshToken(`mock-refresh-${MOCK_EMAILS.full}`);
  await renderWithProviders(
    <SessionProvider>
      <NavigationContainer>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="Home" component={Home} />
          <Stack.Screen name="AddSubscription" component={AddSubscriptionScreen} />
          <Stack.Screen name="MainTabs" component={Stub} />
        </Stack.Navigator>
      </NavigationContainer>
    </SessionProvider>,
    { queryClient, reduceMotion: true },
  );
  await fireEvent.press(screen.getByText('Open add'));
  await screen.findByTestId('add-screen');
  // Let the family check (GET /family, #184) land inside the test.
  if (settle) await waitFor(() => expect(queryClient.isFetching()).toBe(0));
}

/** Picks an option in one of the form's Select fields. */
async function choose(field: string, value: string) {
  await fireEvent.press(screen.getByTestId(field));
  await fireEvent.press(screen.getByTestId(`${field}-option-${value}`));
}

/** Sets the start date through the native picker. */
async function pickStartDate(year: number, monthIndex: number, day: number) {
  await fireEvent.press(screen.getByTestId('form-start'));
  const picker = screen.getByTestId('form-start-picker');
  await act(async () => {
    picker.props.onChange({ type: 'set' }, new Date(year, monthIndex, day));
  });
}

/** Fills in a valid Headspace: $12.99 every 2 months. */
async function fillHeadspace() {
  await fireEvent.changeText(screen.getByTestId('form-name'), 'Headspace');
  await fireEvent.changeText(screen.getByTestId('form-price'), '12.99');
  await choose('form-category', 'health-wellness');
  await fireEvent.press(screen.getByTestId('form-cycle-custom'));
  // The stepper's +/- are hidden from screen readers (the control is one
  // adjustable element), so the test has to include hidden elements.
  await fireEvent.press(
    screen.getByTestId('form-custom-count-increment', { includeHiddenElements: true }),
  );
  await pickStartDate(2025, 9, 15);
}

beforeEach(async () => {
  await tokenStore.clear();
  // Default text size, so the billing cycle shows as five segments (02 §4).
  jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(1);
});

describe('the empty form (07 §3)', () => {
  it('starts on Monthly with all five cycles, and Save disabled', async () => {
    await renderAdd();

    expect(screen.getByText(ADD_COPY.title)).toBeOnTheScreen();
    for (const cycle of ['weekly', 'monthly', 'quarterly', 'yearly', 'custom']) {
      expect(screen.getByTestId(`form-cycle-${cycle}`)).toBeOnTheScreen();
    }
    expect(screen.getByTestId('form-cycle-monthly')).toBeSelected();
    expect(screen.getByTestId('add-save')).toBeDisabled();
    // No errors before the user has done anything.
    expect(screen.queryByText(FORM_COPY.nameRequired)).toBeNull();
  });

  it('us7_custom_cycle_shows_every_n_unit_and_keeps_all_five_segments', async () => {
    await renderAdd();

    expect(screen.queryByTestId('form-custom')).toBeNull();
    await fireEvent.press(screen.getByTestId('form-cycle-custom'));

    expect(screen.getByTestId('form-custom')).toBeOnTheScreen();
    expect(screen.getByTestId('form-cycle-quarterly')).toBeOnTheScreen();
  });
});

describe('validation (07 §3)', () => {
  it('shows a field error when the user leaves it, not before', async () => {
    await renderAdd();

    const name = screen.getByTestId('form-name');
    await fireEvent(name, 'focus');
    expect(screen.queryByText(FORM_COPY.nameRequired)).toBeNull();
    await fireEvent(name, 'blur');
    expect(screen.getByText(FORM_COPY.nameRequired)).toBeOnTheScreen();
  });

  it('us7_price_zero_rejected', async () => {
    await renderAdd();

    await fireEvent.changeText(screen.getByTestId('form-price'), '0');
    await fireEvent(screen.getByTestId('form-price'), 'blur');
    expect(screen.getByText('Enter a valid price greater than $0.')).toBeOnTheScreen();
  });

  it('us7_future_start_date_rejected', async () => {
    await renderAdd();

    await pickStartDate(2026, 11, 25);
    expect(screen.getByText(FORM_COPY.startInFuture)).toBeOnTheScreen();
  });

  it('enables Save once every required field is valid', async () => {
    await renderAdd();

    await fillHeadspace();
    expect(screen.getByTestId('add-save')).toBeEnabled();
  });
});

describe('saving', () => {
  it('us7_success_shows_what_was_saved_and_the_monthly_equivalent', async () => {
    await renderAdd();
    await fillHeadspace();

    await fireEvent.press(screen.getByTestId('add-save'));

    expect(await screen.findByText(SUCCESS_COPY.title)).toBeOnTheScreen();
    expect(screen.getByText(SUCCESS_COPY.body('Headspace'))).toBeOnTheScreen();
    expect(screen.getByLabelText('Billing Price, $12.99')).toBeOnTheScreen();
    expect(screen.getByLabelText('Frequency, Every 2 months')).toBeOnTheScreen();
    // Required: $12.99 every 2 months adds $6.50 a month.
    expect(screen.getByTestId('add-success-monthly')).toHaveTextContent('≈ $6.50/mo');
  });

  it('View on Dashboard goes to Home', async () => {
    await renderAdd();
    await fillHeadspace();
    await fireEvent.press(screen.getByTestId('add-save'));

    await fireEvent.press(await screen.findByTestId('add-success-dashboard'));
    expect(await screen.findByTestId('stub')).toHaveTextContent(
      'MainTabs {"screen":"Home"}',
    );
  });

  it('us7_add_another_resets_the_form_in_place', async () => {
    await renderAdd();
    await fillHeadspace();
    await fireEvent.press(screen.getByTestId('add-save'));

    await fireEvent.press(await screen.findByTestId('add-success-another'));

    expect(screen.queryByTestId('add-success')).toBeNull();
    expect(screen.getByTestId('form-name').props.value).toBe('');
    expect(screen.getByTestId('add-save')).toBeDisabled();
    expect(screen.queryByText(FORM_COPY.nameRequired)).toBeNull(); // fresh form, no errors
  });

  it('Add Another after a failed try shows no leftover error', async () => {
    server.use(
      http.post(
        '*/subscriptions',
        () =>
          HttpResponse.json(
            { error: { code: 'server_error', message: 'Down.' } },
            { status: 503 },
          ),
        { once: true },
      ),
    );
    await renderAdd();
    await fillHeadspace();
    await fireEvent.press(screen.getByTestId('add-save'));
    await screen.findByTestId('add-form-error'); // first try fails
    await fireEvent.press(screen.getByTestId('add-save')); // retry succeeds

    await fireEvent.press(await screen.findByTestId('add-success-another'));

    expect(screen.queryByTestId('add-form-error')).toBeNull();
    expect(screen.getByTestId('form-name').props.value).toBe('');
  });

  it("shows the server's field message under the right field, keeping the input", async () => {
    server.use(
      http.post(
        '*/subscriptions',
        () =>
          HttpResponse.json(
            {
              error: {
                code: 'validation_error',
                message: 'A card number is not allowed.',
                fields: { payment_label: ['A card number is not allowed.'] },
              },
            },
            { status: 400 },
          ),
        { once: true },
      ),
    );
    await renderAdd();
    await fillHeadspace();

    await fireEvent.press(screen.getByTestId('add-save'));

    expect(await screen.findByText('A card number is not allowed.')).toBeOnTheScreen();
    expect(screen.getByTestId('form-name').props.value).toBe('Headspace');
  });

  it('shows a banner when the server is down, keeping the input', async () => {
    server.use(
      http.post(
        '*/subscriptions',
        () =>
          HttpResponse.json(
            { error: { code: 'server_error', message: 'SubTrak is unavailable.' } },
            { status: 503 },
          ),
        { once: true },
      ),
    );
    await renderAdd();
    await fillHeadspace();

    await fireEvent.press(screen.getByTestId('add-save'));

    expect(await screen.findByTestId('add-form-error')).toBeOnTheScreen();
    expect(screen.getByTestId('form-price').props.value).toBe('12.99');
  });
});

describe('closing (07 §1)', () => {
  it('an untouched form closes without asking', async () => {
    await renderAdd();

    await fireEvent.press(screen.getByLabelText('Close'));
    expect(await screen.findByText('Open add')).toBeOnTheScreen();
  });

  it('a form with something typed asks before discarding', async () => {
    await renderAdd();
    await fireEvent.changeText(screen.getByTestId('form-name'), 'Net');

    await fireEvent.press(screen.getByLabelText('Close'));
    expect(screen.getByText('Discard changes?')).toBeOnTheScreen();

    await fireEvent.press(screen.getByText('Discard'));
    expect(await screen.findByText('Open add')).toBeOnTheScreen();
  });
});

// Holds POST /subscriptions until release() is called, then lets the mock answer.
function holdSaves() {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  server.use(
    http.post('*/subscriptions', async () => {
      await gate;
      return undefined; // fall through to the normal mock route
    }),
  );
  return () => act(async () => release());
}

describe('review fixes', () => {
  it('a grey Save explains what is missing', async () => {
    await renderAdd();

    expect(screen.getByTestId('add-save-hint')).toHaveTextContent(
      'To save, check: name, price, category and start date.',
    );
    await fillHeadspace();
    expect(screen.queryByTestId('add-save-hint')).toBeNull();
  });

  it('a 400 for a field the form has no slot for still shows a message', async () => {
    server.use(
      http.post(
        '*/subscriptions',
        () =>
          HttpResponse.json(
            {
              error: {
                code: 'validation_error',
                message: 'That billing cycle is not supported.',
                fields: { billing_cycle: ['That billing cycle is not supported.'] },
              },
            },
            { status: 400 },
          ),
        { once: true },
      ),
    );
    await renderAdd();
    await fillHeadspace();

    await fireEvent.press(screen.getByTestId('add-save'));

    expect(await screen.findByTestId('add-form-error')).toHaveTextContent(
      'That billing cycle is not supported.',
    );
  });

  it('retrying the same save reuses its Idempotency-Key', async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.post('*/subscriptions', ({ request }) => {
        keys.push(request.headers.get('idempotency-key'));
        if (keys.length === 1) {
          return HttpResponse.json(
            { error: { code: 'server_error', message: 'Down.' } },
            { status: 503 },
          );
        }
        return undefined; // second try: the normal mock route answers
      }),
    );
    await renderAdd();
    await fillHeadspace();

    await fireEvent.press(screen.getByTestId('add-save'));
    await screen.findByTestId('add-form-error');
    await fireEvent.press(screen.getByTestId('add-save'));

    expect(await screen.findByTestId('add-success')).toBeOnTheScreen();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });

  it('a changed form gets a new Idempotency-Key', async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.post('*/subscriptions', ({ request }) => {
        keys.push(request.headers.get('idempotency-key'));
        return HttpResponse.json(
          { error: { code: 'server_error', message: 'Down.' } },
          { status: 503 },
        );
      }),
    );
    await renderAdd();
    await fillHeadspace();

    await fireEvent.press(screen.getByTestId('add-save'));
    await screen.findByTestId('add-form-error');
    await fireEvent.changeText(screen.getByTestId('form-notes'), 'Family plan');
    await fireEvent.press(screen.getByTestId('add-save'));
    await screen.findByTestId('add-form-error');

    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('switching to a currency without cents trims the typed price', async () => {
    await renderAdd();
    await fireEvent.changeText(screen.getByTestId('form-price'), '12.99');

    await choose('form-currency', 'JPY');

    expect(screen.getByTestId('form-price').props.value).toBe('12');
  });

  it('the cycle fields are locked while saving', async () => {
    const release = holdSaves();
    await renderAdd();
    await fillHeadspace();

    await fireEvent.press(screen.getByTestId('add-save'));
    // "Saving" switches on a moment after the press.
    await waitFor(() => expect(screen.getByTestId('form-cycle-lock')).toBeDisabled());

    await release();
    await screen.findByTestId('add-success');
  });

  it("can't be closed while saving, then moves on once saved", async () => {
    const release = holdSaves();
    await renderAdd();
    await fillHeadspace();

    await fireEvent.press(screen.getByTestId('add-save'));
    await waitFor(() => expect(screen.getByTestId('add-save')).toBeBusy());

    // Pressing X mid-save does nothing: no "Discard?" (it couldn't be honoured).
    await fireEvent.press(screen.getByLabelText('Close'));
    expect(screen.queryByText('Discard changes?')).toBeNull();
    expect(screen.getByTestId('add-screen')).toBeOnTheScreen();

    await release();
    expect(await screen.findByTestId('add-success')).toBeOnTheScreen();
  });

  it('after a failed save, closing works again (with the discard prompt)', async () => {
    server.use(
      http.post(
        '*/subscriptions',
        () =>
          HttpResponse.json(
            { error: { code: 'server_error', message: 'Down.' } },
            { status: 503 },
          ),
        { once: true },
      ),
    );
    await renderAdd();
    await fillHeadspace();
    await fireEvent.press(screen.getByTestId('add-save'));
    await screen.findByTestId('add-form-error');

    await fireEvent.press(screen.getByLabelText('Close'));
    expect(screen.getByText('Discard changes?')).toBeOnTheScreen();
  });
});

// Hassan's second review of #122 (2026-10-25).
describe('second review fixes', () => {
  const down = () =>
    HttpResponse.json(
      { error: { code: 'server_error', message: 'Down.' } },
      { status: 503 },
    );

  it('a timed-out save says it may have saved, and keeps its key even after an edit', async () => {
    // What the client sees when its 15s timer aborts the request.
    const realFetch = global.fetch;
    let timedOut = false;
    const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation((input, init) => {
      if (
        !timedOut &&
        init?.method === 'POST' &&
        String(input).endsWith('/subscriptions')
      ) {
        timedOut = true;
        return Promise.reject(
          Object.assign(new Error('aborted'), { name: 'AbortError' }),
        );
      }
      return realFetch(input, init);
    });
    const keys: (string | null)[] = [];
    server.use(
      http.post('*/subscriptions', ({ request }) => {
        keys.push(request.headers.get('idempotency-key'));
        return undefined;
      }),
    );
    await renderAdd();
    await fillHeadspace();

    await fireEvent.press(screen.getByTestId('add-save'));
    expect(await screen.findByTestId('add-form-error')).toHaveTextContent(
      ADD_COPY.timeout,
    );

    // The first request may have landed: an edited retry must not get a new key.
    await fireEvent.changeText(screen.getByTestId('form-notes'), 'Family plan');
    await fireEvent.press(screen.getByTestId('add-save'));
    await screen.findByTestId('add-success');

    const firstKey = fetchSpy.mock.calls.find(
      ([url, init]) => init?.method === 'POST' && String(url).endsWith('/subscriptions'),
    )?.[1]?.headers as Record<string, string> | undefined;
    fetchSpy.mockRestore();
    expect(firstKey?.['Idempotency-Key']).toBeTruthy();
    expect(keys).toEqual([firstKey?.['Idempotency-Key']]);
  });

  it('a lost connection keeps the key for an edited retry too', async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.post('*/subscriptions', ({ request }) => {
        keys.push(request.headers.get('idempotency-key'));
        return keys.length === 1 ? HttpResponse.error() : down();
      }),
    );
    await renderAdd();
    await fillHeadspace();

    await fireEvent.press(screen.getByTestId('add-save'));
    expect(await screen.findByTestId('add-form-error')).toHaveTextContent(
      ADD_COPY.offline,
    );
    await fireEvent.changeText(screen.getByTestId('form-notes'), 'Family plan');
    await fireEvent.press(screen.getByTestId('add-save'));
    await waitFor(() => expect(keys).toHaveLength(2));

    expect(keys[1]).toBe(keys[0]);
  });

  it("the last attempt's banner is gone when the next attempt answers with a field error", async () => {
    let calls = 0;
    server.use(
      http.post('*/subscriptions', () => {
        calls += 1;
        if (calls === 1) return down();
        return HttpResponse.json(
          {
            error: {
              code: 'validation_error',
              message: 'Enter a subscription name.',
              fields: { name: ['Enter a subscription name.'] },
            },
          },
          { status: 400 },
        );
      }),
    );
    await renderAdd();
    await fillHeadspace();

    await fireEvent.press(screen.getByTestId('add-save'));
    await screen.findByTestId('add-form-error');
    await fireEvent.press(screen.getByTestId('add-save'));

    expect(await screen.findByText('Enter a subscription name.')).toBeOnTheScreen();
    expect(screen.queryByTestId('add-form-error')).toBeNull();
  });

  it("a screen reader's adjust gesture can't change the cycle count mid-save", async () => {
    const release = holdSaves();
    await renderAdd();
    await fillHeadspace();
    const count = screen.getByTestId('form-custom-count');
    expect(count).toHaveTextContent('2');

    await fireEvent.press(screen.getByTestId('add-save'));
    await waitFor(() => expect(screen.getByTestId('form-cycle-lock')).toBeDisabled());
    await fireEvent(count, 'accessibilityAction', {
      nativeEvent: { actionName: 'increment' },
    });
    expect(screen.getByTestId('form-custom-count')).toHaveTextContent('2');

    await release();
    await screen.findByTestId('add-success');
  });

  it('an untouched picker shows no error, and the hint names it (07 §3)', async () => {
    await renderAdd();
    await fireEvent.changeText(screen.getByTestId('form-name'), 'Headspace');
    await fireEvent.changeText(screen.getByTestId('form-price'), '12.99');

    expect(screen.queryByText(FORM_COPY.categoryRequired)).toBeNull();
    expect(screen.getByTestId('add-save-hint')).toHaveTextContent(
      'To save, check: category and start date.',
    );
    expect(screen.getByTestId('add-save')).toBeDisabled();
  });
});

// What the server answers a retried Idempotency-Key (#141; same messages as the
// real server on 2026-10-28). The mock keeps keys like the server does.
describe('Idempotency-Key answers (#141)', () => {
  // Put fetch back even when a test fails part-way, so it can't leak.
  afterEach(() => jest.restoreAllMocks());

  // Subscriptions this test added to Alex's account.
  const added = () =>
    subscriptionListFor(MOCK_EMAILS.full, {}).results.filter((s) =>
      s.id.startsWith('sub_new_'),
    );

  // The first save reaches the server and is saved, but the app's timer gives up.
  const landThenTimeOut = () => {
    const realFetch = global.fetch;
    let done = false;
    return jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      if (!done && init?.method === 'POST' && String(input).endsWith('/subscriptions')) {
        done = true;
        await realFetch(input, init);
        throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      }
      return realFetch(input, init);
    });
  };

  // The Idempotency-Key of every create the mock server sees.
  const recordKeys = () => {
    const keys: (string | null)[] = [];
    server.use(
      http.post('*/subscriptions', ({ request }) => {
        keys.push(request.headers.get('idempotency-key'));
        return undefined;
      }),
    );
    return keys;
  };

  it('a timed-out save that landed, then edited: says it is already added, and the next Save is new', async () => {
    landThenTimeOut();
    const keys = recordKeys();
    const queryClient = createTestQueryClient();
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    await renderAdd(queryClient);
    await fillHeadspace();

    await fireEvent.press(screen.getByTestId('add-save'));
    expect(await screen.findByTestId('add-form-error')).toHaveTextContent(
      ADD_COPY.timeout,
    );
    expect(invalidate).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId('form-notes'), 'Family plan');
    await fireEvent.press(screen.getByTestId('add-save'));

    await waitFor(() =>
      expect(screen.getByTestId('add-form-error')).toHaveTextContent(
        ADD_COPY.alreadySaved,
      ),
    );
    expect(added()).toHaveLength(1);
    // It was added, so lists and totals refresh to show it.
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: subscriptionWriteInvalidations[0],
    });

    // Saving again is a deliberate second one, with a fresh key.
    await fireEvent.press(screen.getByTestId('add-save'));
    expect(await screen.findByTestId('add-success')).toBeOnTheScreen();
    expect(added()).toHaveLength(2);
    expect(keys).toHaveLength(3);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('a timed-out save that landed, retried as it was: shows it as added, with no duplicate', async () => {
    landThenTimeOut();
    await renderAdd();
    await fillHeadspace();

    await fireEvent.press(screen.getByTestId('add-save'));
    await screen.findByTestId('add-form-error');
    await fireEvent.press(screen.getByTestId('add-save'));

    expect(await screen.findByTestId('add-success')).toBeOnTheScreen();
    expect(added()).toHaveLength(1);
  });

  it('an earlier save still going through: says to wait, and keeps the key', async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.post('*/subscriptions', ({ request }) => {
        keys.push(request.headers.get('idempotency-key'));
        if (keys.length > 1) return undefined;
        return HttpResponse.json(
          {
            error: {
              code: 'idempotency_key_in_use',
              message:
                'A save with this Idempotency-Key is still going through. Try again in a moment.',
            },
          },
          { status: 409 },
        );
      }),
    );
    await renderAdd();
    await fillHeadspace();

    await fireEvent.press(screen.getByTestId('add-save'));
    expect(await screen.findByTestId('add-form-error')).toHaveTextContent(
      ADD_COPY.stillSaving,
    );
    await fireEvent.press(screen.getByTestId('add-save'));

    expect(await screen.findByTestId('add-success')).toBeOnTheScreen();
    expect(keys[1]).toBe(keys[0]);
  });
});

// 07 §8: a name already in the list is allowed, with a soft warning.
describe('duplicate name warning (07 §8)', () => {
  // The empty slot is hidden from screen readers, so include hidden elements.
  const warning = () =>
    screen.getByTestId('form-name-message', { includeHiddenElements: true });

  it('us7_duplicate_name_is_allowed_with_a_soft_warning', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await renderAdd();
    await fillHeadspace();

    await fireEvent.changeText(screen.getByTestId('form-name'), 'netflix');

    await waitFor(() =>
      expect(warning()).toHaveTextContent('You already track a Netflix.'),
    );
    expect(announce).toHaveBeenCalledWith('You already track a Netflix.');
    // A warning, not an error: nothing red, and saving still works.
    expect(screen.queryByTestId('form-name-error')).toBeNull();
    expect(screen.getByTestId('add-save')).toBeEnabled();
    await fireEvent.press(screen.getByTestId('add-save'));
    expect(await screen.findByTestId('add-success')).toBeOnTheScreen();
    expect(
      subscriptionListFor(MOCK_EMAILS.full, {}).results.filter(
        (r) => r.name === 'netflix',
      ),
    ).toHaveLength(1);
  });

  it('a new name has no warning (and the warning goes once the name changes)', async () => {
    await renderAdd();
    // A known name first, so we know the list has loaded.
    await fireEvent.changeText(screen.getByTestId('form-name'), 'Hulu');
    await waitFor(() => expect(warning()).toHaveTextContent('You already track a Hulu.'));

    await fireEvent.changeText(screen.getByTestId('form-name'), 'Figma');

    expect(warning()).not.toHaveTextContent(/already track/);
  });

  it("a deleted subscription doesn't count", async () => {
    deleteMockSubscription(MOCK_EMAILS.full, 'sub-netflix');
    await renderAdd();

    await fireEvent.changeText(screen.getByTestId('form-name'), 'Netflix');
    await fireEvent.changeText(screen.getByTestId('form-name'), 'Spotify');

    // Spotify is still there, so the list has loaded; Netflix gave nothing.
    await waitFor(() =>
      expect(warning()).toHaveTextContent('You already track a Spotify.'),
    );
    await fireEvent.changeText(screen.getByTestId('form-name'), 'Netflix');
    expect(warning()).not.toHaveTextContent(/already track/);
  });

  it('if the list fails to load, there is no warning and the form still works', async () => {
    let listCalls = 0;
    server.use(
      http.get('*/subscriptions', () => {
        listCalls += 1;
        return HttpResponse.json(
          { error: { code: 'server_error', message: 'Down.' } },
          { status: 503 },
        );
      }),
    );
    await renderAdd();
    // Headspace is in the list, so it would warn if the list had loaded.
    await fillHeadspace();
    await waitFor(() => expect(listCalls).toBeGreaterThan(0));
    await act(async () => {});

    expect(warning()).not.toHaveTextContent(/already track/);
    await fireEvent.press(screen.getByTestId('add-save'));
    expect(await screen.findByTestId('add-success')).toBeOnTheScreen();
  });
});

describe('free trial (US-12)', () => {
  async function pickTrialEnd(year: number, monthIndex: number, day: number) {
    await fireEvent.press(screen.getByTestId('form-trial-ends'));
    const picker = screen.getByTestId('form-trial-ends-picker');
    await act(async () => {
      picker.props.onChange({ type: 'set' }, new Date(year, monthIndex, day));
    });
  }

  it('hides the trial end date until Free Trial is on', async () => {
    await renderAdd();
    expect(screen.getByTestId('form-trial-toggle')).not.toBeChecked();
    expect(screen.queryByTestId('form-trial-ends')).toBeNull();

    await fireEvent.press(screen.getByTestId('form-trial-toggle'));
    expect(screen.getByTestId('form-trial-toggle')).toBeChecked();
    expect(screen.getByTestId('form-trial-ends')).toBeOnTheScreen();
  });

  it('us12_trial_needs_an_end_date_before_saving', async () => {
    await renderAdd();
    await fillHeadspace();
    await fireEvent.press(screen.getByTestId('form-trial-toggle'));

    expect(screen.getByTestId('add-save')).toBeDisabled();
    expect(screen.getByText('To save, check: trial end date.')).toBeOnTheScreen();
  });

  it('us12_trial_end_in_the_past_is_blocked', async () => {
    await renderAdd();
    await fillHeadspace();
    await fireEvent.press(screen.getByTestId('form-trial-toggle'));
    await pickTrialEnd(2025, 11, 1);

    expect(screen.getByText(FORM_COPY.trialEndPast)).toBeOnTheScreen();
    expect(screen.getByTestId('add-save')).toBeDisabled();
  });

  it('us12_trial_is_saved_with_its_end_date', async () => {
    let sent: Record<string, unknown> | undefined;
    server.use(
      http.post('*/subscriptions', async ({ request }) => {
        sent = (await request.clone().json()) as Record<string, unknown>;
        return undefined; // the normal mock route answers
      }),
    );
    await renderAdd();
    await fillHeadspace();
    await fireEvent.press(screen.getByTestId('form-trial-toggle'));
    await pickTrialEnd(2099, 0, 15);
    await fireEvent.press(screen.getByTestId('add-save'));

    expect(await screen.findByTestId('add-success')).toBeOnTheScreen();
    expect(sent).toMatchObject({ is_trial: true, trial_ends_on: '2099-01-15' });
    expect(sent?.trial_length_days).toEqual(expect.any(Number));
  });

  it('shows the server message on the trial date', async () => {
    server.use(
      http.post('*/subscriptions', () =>
        HttpResponse.json(
          {
            error: {
              code: 'validation_error',
              message: 'Trial end date must be in the future.',
              fields: { trial_ends_on: ['Trial end date must be in the future.'] },
            },
          },
          { status: 400 },
        ),
      ),
    );
    await renderAdd();
    await fillHeadspace();
    await fireEvent.press(screen.getByTestId('form-trial-toggle'));
    await pickTrialEnd(2099, 0, 15);
    await fireEvent.press(screen.getByTestId('add-save'));

    expect(await screen.findByText(FORM_COPY.trialEndPast)).toBeOnTheScreen();
  });
});

// #184 (10 §2). Alex is in the mock Kim family; outside a family is a 404.
describe('Private (#184)', () => {
  /** Captures each POST /subscriptions body; the normal mock route answers. */
  function capturePosts() {
    const bodies: Record<string, unknown>[] = [];
    server.use(
      http.post('*/subscriptions', async ({ request }) => {
        bodies.push((await request.clone().json()) as Record<string, unknown>);
        return undefined;
      }),
    );
    return bodies;
  }

  it('is offered in a family: off, last on the form, saying what it does', async () => {
    await renderAdd();

    const toggle = await screen.findByTestId('form-private');
    expect(toggle).toHaveAccessibleName(PRIVATE_COPY.label);
    expect(toggle.props.accessibilityRole).toBe('switch');
    expect(toggle.props.accessibilityState.checked).toBe(false);
    expect(toggle.props.accessibilityHint).toBe(PRIVATE_COPY.helper);
    expect(screen.getByText(PRIVATE_COPY.helper)).toBeOnTheScreen();
  });

  it('saves the subscription as private when switched on', async () => {
    const bodies = capturePosts();
    await renderAdd();
    await fillHeadspace();

    await fireEvent.press(await screen.findByTestId('form-private'));
    expect(screen.getByTestId('form-private').props.accessibilityState.checked).toBe(
      true,
    );
    await fireEvent.press(screen.getByTestId('add-save'));

    expect(await screen.findByText(SUCCESS_COPY.title)).toBeOnTheScreen();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.is_private).toBe(true);
    // Alex already tracks a Headspace (not private); the new one is.
    const headspaces = subscriptionListFor(MOCK_EMAILS.full, {}).results.filter(
      (s) => s.name === 'Headspace',
    );
    expect(headspaces.map((s) => s.is_private).sort()).toEqual([false, true]);
  });

  it('saves it as not private when left off', async () => {
    const bodies = capturePosts();
    await renderAdd();
    await screen.findByTestId('form-private');
    await fillHeadspace();

    await fireEvent.press(screen.getByTestId('add-save'));

    expect(await screen.findByText(SUCCESS_COPY.title)).toBeOnTheScreen();
    expect(bodies[0]!.is_private).toBe(false);
  });

  it('is not offered outside a family, and the subscription saves as not private', async () => {
    server.use(
      http.get('*/family', () =>
        HttpResponse.json(
          { error: { code: 'no_family', message: "You're not in a family yet." } },
          { status: 404 },
        ),
      ),
    );
    const bodies = capturePosts();
    await renderAdd();

    expect(screen.queryByTestId('form-private')).toBeNull();
    await fillHeadspace();
    await fireEvent.press(screen.getByTestId('add-save'));
    expect(await screen.findByText(SUCCESS_COPY.title)).toBeOnTheScreen();
    expect(bodies[0]!.is_private).toBe(false);
  });

  it("doesn't hold up the form while it finds out, then appears", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    server.use(http.get('*/family', () => held.then(() => undefined)));
    await renderAdd(createTestQueryClient(), { settle: false });

    expect(screen.getByTestId('form-name')).toBeOnTheScreen();
    expect(screen.queryByTestId('form-private')).toBeNull();

    await act(async () => release());
    expect(await screen.findByTestId('form-private')).toBeOnTheScreen();
  });
});

describe('saving offline (07 §8, §9)', () => {
  const store = SecureStore as typeof SecureStore & { __reset: () => void };

  // What Add sends for fillHeadspace().
  const HEADSPACE: SubscriptionInput = {
    name: 'Headspace',
    billing_price: '12.99',
    billing_currency: 'USD',
    billing_cycle: 'custom',
    custom_cycle_count: 2,
    custom_cycle_unit: 'months',
    start_date: '2025-10-15',
    category: 'health-wellness',
    notes: '',
    payment_label: '',
    is_private: false,
  };

  beforeEach(async () => {
    store.__reset();
    resetOutboxForTests();
    // SubscriptionOutbox would do this once GET /me answers.
    await confirmOwner('usr_alex');
  });

  afterEach(async () => {
    await releaseOwner();
  });

  /** A queued save the server turned down, handed to Add by Fix. */
  async function fixWaiting(input: SubscriptionInput, rejected: Rejection) {
    await enqueueAdd(input, 'k-old');
    await SecureStore.setItemAsync(
      'subtrak.outbox.usr_alex.k-old',
      JSON.stringify({ key: 'k-old', input, rejected }),
    );
    resetOutboxForTests();
    await restoreOwner();
    offerFix('k-old');
  }

  it('queues it and says "Saved — will sync", keeping the key it tried with', async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.post('*/subscriptions', ({ request }) => {
        keys.push(request.headers.get('idempotency-key'));
        return HttpResponse.error();
      }),
    );
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await renderAdd();
    await fillHeadspace();

    await fireEvent.press(screen.getByTestId('add-save'));

    expect(await screen.findByTestId('add-success-title')).toHaveTextContent(
      SUCCESS_COPY.queuedTitle,
    );
    expect(screen.getByText(SUCCESS_COPY.queuedBody('Headspace'))).toBeOnTheScreen();
    expect(
      screen.getByLabelText(`${SUCCESS_COPY.billingPrice}, $12.99`),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('Frequency, Every 2 months')).toBeOnTheScreen();
    // The server works out the monthly figure: none yet, and no "no rate" line.
    expect(screen.queryByTestId('add-success-monthly')).toBeNull();
    expect(screen.queryByTestId('add-success-no-rate')).toBeNull();
    expect(announce).toHaveBeenCalledWith(
      `${SUCCESS_COPY.queuedTitle}. ${SUCCESS_COPY.queuedBody('Headspace')}`,
    );
    expect(keys).toHaveLength(1);
    // The phone said it was online, so this request may itself have landed.
    expect(outboxEntries()).toEqual([
      { key: keys[0], input: HEADSPACE, mayHaveLandedAt: expect.any(Number) },
    ]);
  });

  it('Add another after queuing starts a fresh form', async () => {
    server.use(http.post('*/subscriptions', () => HttpResponse.error()));
    await renderAdd();
    await fillHeadspace();
    await fireEvent.press(screen.getByTestId('add-save'));
    await screen.findByTestId('add-success');

    await fireEvent.press(screen.getByTestId('add-success-another'));
    expect(screen.getByTestId('form-name').props.value).toBe('');
    expect(screen.queryByTestId('add-form-error')).toBeNull();
  });

  it("a timeout isn't queued: it may have landed, so it keeps its own message", async () => {
    const realFetch = global.fetch;
    let aborted = false;
    const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation((url, init) => {
      if (!aborted && init?.method === 'POST' && String(url).endsWith('/subscriptions')) {
        aborted = true;
        return Promise.reject(
          Object.assign(new Error('aborted'), { name: 'AbortError' }),
        );
      }
      return realFetch(url, init);
    });
    await renderAdd();
    await fillHeadspace();

    await fireEvent.press(screen.getByTestId('add-save'));

    expect(await screen.findByTestId('add-form-error')).toHaveTextContent(
      ADD_COPY.timeout,
    );
    fetchSpy.mockRestore();
    expect(outboxEntries()).toEqual([]);
  });

  it("if it can't be kept on the phone, it's the offline message, with nothing promised", async () => {
    server.use(http.post('*/subscriptions', () => HttpResponse.error()));
    await renderAdd();
    await fillHeadspace();
    (SecureStore.setItemAsync as jest.Mock).mockRejectedValueOnce(new Error('full'));

    await fireEvent.press(screen.getByTestId('add-save'));

    expect(await screen.findByTestId('add-form-error')).toHaveTextContent(
      ADD_COPY.offline,
    );
    expect(screen.queryByTestId('add-success')).toBeNull();
    expect(outboxEntries()).toEqual([]);
  });

  it('with the phone offline, it never reached the server: no 24h clock', async () => {
    server.use(http.post('*/subscriptions', () => HttpResponse.error()));
    await renderAdd();
    await fillHeadspace();
    await act(async () => {
      onlineManager.setOnline(false);
    });

    await fireEvent.press(screen.getByTestId('add-save'));
    await screen.findByTestId('add-success');
    expect(outboxEntries()[0]!.mayHaveLandedAt).toBeUndefined();
    // Back online inside act: the screen is still mounted and listening.
    await act(async () => {
      onlineManager.setOnline(true);
    });
  });

  it('a timed-out try, then offline: the clock starts at the timed-out try', async () => {
    let now = Date.parse('2026-11-30T12:00:00Z');
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const realFetch = global.fetch;
    let aborted = false;
    jest.spyOn(global, 'fetch').mockImplementation((url, init) => {
      if (init?.method === 'POST' && String(url).endsWith('/subscriptions')) {
        if (!aborted) {
          aborted = true;
          return Promise.reject(
            Object.assign(new Error('aborted'), { name: 'AbortError' }),
          );
        }
        return Promise.reject(new TypeError('Network request failed'));
      }
      return realFetch(url, init);
    });
    await renderAdd();
    await fillHeadspace();
    const timedOutAt = now;
    await fireEvent.press(screen.getByTestId('add-save'));
    expect(await screen.findByTestId('add-form-error')).toHaveTextContent(
      ADD_COPY.timeout,
    );

    now += 60 * 60 * 1000; // an hour later, with no connection
    await fireEvent.press(screen.getByTestId('add-save'));
    await screen.findByTestId('add-success');
    expect(outboxEntries()[0]!.mayHaveLandedAt).toBe(timedOutAt);
    jest.restoreAllMocks();
  });

  it("with no confirmed user yet, it's the offline message too", async () => {
    await releaseOwner();
    server.use(http.post('*/subscriptions', () => HttpResponse.error()));
    await renderAdd();
    await fillHeadspace();

    await fireEvent.press(screen.getByTestId('add-save'));

    expect(await screen.findByTestId('add-form-error')).toHaveTextContent(
      ADD_COPY.offline,
    );
  });

  describe('Fix (a queued save the server turned down)', () => {
    it("opens with what was typed and the server's message on its field", async () => {
      await fixWaiting(
        { ...HEADSPACE, notes: 'Family plan' },
        {
          message: 'Check the price.',
          fields: { billing_price: ['Use at most 2 decimal places.'] },
        },
      );
      await renderAdd();

      expect(screen.getByTestId('form-name').props.value).toBe('Headspace');
      expect(screen.getByTestId('form-notes').props.value).toBe('Family plan');
      expect(screen.getByText('Use at most 2 decimal places.')).toBeOnTheScreen();
      expect(screen.queryByTestId('add-form-error')).toBeNull();
      // Still stored until this form saves it or is closed; not handed over twice.
      expect(outboxEntries()).toEqual([
        expect.objectContaining({ key: 'k-old', rejected: expect.anything() }),
      ]);
      expect(peekFix()).toBeNull();
    });

    it('corrected and saved, it goes with a new key', async () => {
      const keys: (string | null)[] = [];
      server.use(
        http.post('*/subscriptions', ({ request }) => {
          keys.push(request.headers.get('idempotency-key'));
          return undefined;
        }),
      );
      await fixWaiting(HEADSPACE, {
        message: 'Check the price.',
        fields: { billing_price: ['Something was wrong.'] },
      });
      const queryClient = createTestQueryClient();
      await renderAdd(queryClient);
      await fireEvent.changeText(screen.getByTestId('form-price'), '11.99');

      await fireEvent.press(screen.getByTestId('add-save'));

      expect(await screen.findByText(SUCCESS_COPY.title)).toBeOnTheScreen();
      expect(keys).toHaveLength(1);
      expect(keys[0]).not.toBe('k-old');
      // Let the background refresh after a save land inside the test.
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    });

    it('a message with no field shows as the banner', async () => {
      await fixWaiting(HEADSPACE, { message: 'This plan can no longer be added.' });
      await renderAdd();
      expect(screen.getByTestId('add-form-error')).toHaveTextContent(
        'This plan can no longer be added.',
      );
    });

    it('pressed while Add is open and empty: loads it', async () => {
      await renderAdd();
      await act(async () => {
        await fixWaiting(HEADSPACE, {
          message: 'Check the price.',
          fields: { billing_price: ['Use at most 2 decimal places.'] },
        });
      });
      expect(screen.getByTestId('form-name').props.value).toBe('Headspace');
      expect(screen.getByText('Use at most 2 decimal places.')).toBeOnTheScreen();
    });

    it('pressed while typing something else: says so, and it opens on "Add another"', async () => {
      await renderAdd();
      await fillHeadspace();
      await fireEvent.changeText(screen.getByTestId('form-name'), 'Calm');
      await act(async () => {
        await fixWaiting(HEADSPACE, { message: 'Check the price.' });
      });
      expect(screen.getByTestId('form-name').props.value).toBe('Calm');
      expect(screen.getByTestId('add-fix-notice')).toHaveTextContent(
        ADD_COPY.fixWaiting('Headspace'),
      );

      await fireEvent.press(screen.getByTestId('add-save')); // Calm saves
      await screen.findByTestId('add-success');
      await fireEvent.press(screen.getByTestId('add-success-another'));
      expect(screen.getByTestId('form-name').props.value).toBe('Headspace');
      expect(screen.getByTestId('add-form-error')).toHaveTextContent('Check the price.');
      expect(screen.queryByTestId('add-fix-notice')).toBeNull();
    });

    it('saved: the queued copy is dropped', async () => {
      await fixWaiting(HEADSPACE, { message: 'Check the price.' });
      await renderAdd();
      await fireEvent.changeText(screen.getByTestId('form-price'), '11.99');
      await fireEvent.press(screen.getByTestId('add-save'));
      await screen.findByText(SUCCESS_COPY.title);
      await waitFor(() => expect(outboxEntries()).toEqual([]));
    });

    it('saved offline again: queued under a new key, and the old copy dropped', async () => {
      server.use(http.post('*/subscriptions', () => HttpResponse.error()));
      await fixWaiting(HEADSPACE, { message: 'Check the price.' });
      await renderAdd();
      await fireEvent.changeText(screen.getByTestId('form-price'), '11.99');
      await fireEvent.press(screen.getByTestId('add-save'));
      await screen.findByTestId('add-success');
      await waitFor(() => expect(outboxEntries()).toHaveLength(1));
      expect(outboxEntries()[0]).toMatchObject({
        input: { billing_price: '11.99' },
      });
      expect(outboxEntries()[0]!.key).not.toBe('k-old');
      expect(outboxEntries()[0]!.rejected).toBeUndefined();
    });

    it('closed with Discard: the user let it go, so it is dropped', async () => {
      await fixWaiting(HEADSPACE, { message: 'Check the price.' });
      await renderAdd();
      expect(outboxEntries()).toHaveLength(1);

      await fireEvent.press(screen.getByLabelText('Close'));
      expect(screen.getByText('Discard changes?')).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Discard'));
      expect(await screen.findByText('Open add')).toBeOnTheScreen();

      await waitFor(() => expect(outboxEntries()).toEqual([]));
    });

    it('"Keep Editing" keeps it', async () => {
      await fixWaiting(HEADSPACE, { message: 'Check the price.' });
      await renderAdd();
      await fireEvent.press(screen.getByLabelText('Close'));
      await fireEvent.press(screen.getByText('Keep Editing'));
      expect(screen.getByTestId('form-name').props.value).toBe('Headspace');
      expect(outboxEntries()).toHaveLength(1);
    });

    it('signed out while fixing: the queued copy is kept, as when the app is killed', async () => {
      await fixWaiting(HEADSPACE, { message: 'Check the price.' });
      await tokenStore.setRefreshToken(`mock-refresh-${MOCK_EMAILS.full}`);
      // Like RootNavigator: signing out swaps the "App" route for "Auth".
      let signOut: () => void = () => {};
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const Root = createNativeStackNavigator<any>();
      function AppSection() {
        return (
          <Stack.Navigator screenOptions={{ headerShown: false }}>
            <Stack.Screen name="Home" component={Home} />
            <Stack.Screen name="AddSubscription" component={AddSubscriptionScreen} />
          </Stack.Navigator>
        );
      }
      function Switch() {
        const [signedIn, setSignedIn] = useState(true);
        useEffect(() => {
          signOut = () => setSignedIn(false);
        }, []);
        return (
          <Root.Navigator screenOptions={{ headerShown: false }}>
            {signedIn ? (
              <Root.Screen name="App" component={AppSection} />
            ) : (
              <Root.Screen name="Auth" component={Stub} />
            )}
          </Root.Navigator>
        );
      }
      const queryClient = createTestQueryClient();
      await renderWithProviders(
        <SessionProvider>
          <NavigationContainer>
            <Switch />
          </NavigationContainer>
        </SessionProvider>,
        { queryClient, reduceMotion: true },
      );
      await fireEvent.press(await screen.findByText('Open add'));
      expect(await screen.findByTestId('form-name')).toHaveProp('value', 'Headspace');
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));

      await act(async () => {
        signOut();
      });
      expect(await screen.findByTestId('stub')).toHaveTextContent('Auth', {
        exact: false,
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(outboxEntries()).toHaveLength(1);
      expect(
        await SecureStore.getItemAsync('subtrak.outbox.usr_alex.k-old'),
      ).not.toBeNull();
    });

    it('pressed while showing a success: swaps it for the draft', async () => {
      await renderAdd();
      await fillHeadspace();
      await fireEvent.press(screen.getByTestId('add-save'));
      await screen.findByTestId('add-success');

      await act(async () => {
        await fixWaiting({ ...HEADSPACE, name: 'Calm' }, { message: 'Check the price.' });
      });
      expect(screen.getByTestId('form-name').props.value).toBe('Calm');
    });
  });
});
