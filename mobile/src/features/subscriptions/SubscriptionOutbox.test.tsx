/**
 * Sending queued Adds (07 §8) against the mock API, signed in for real, with
 * the toasts and Fix going through real navigation.
 */
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { onlineManager } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';
import { http, HttpResponse } from 'msw';
import { AccessibilityInfo, AppState, Text, type AppStateStatus } from 'react-native';

import { subscriptionWriteInvalidations } from '@/api/queryKeys';
import { SessionProvider } from '@/session/SessionContext';
import { tokenStore } from '@/session/tokenStore';
import { MOCK_EMAILS } from '@/test/fixtures';
import { createTestQueryClient, renderWithProviders } from '@/test/render';
import { server } from '@/test/server';
import { subscriptionListFor } from '@/test/subscriptionFixtures';

import { AddSubscriptionScreen } from './AddSubscriptionScreen';
import type { SubscriptionInput } from './api';
import * as outboxModule from './outbox';
import {
  confirmOwner,
  dropEntry,
  enqueueAdd,
  outboxEntries,
  releaseOwner,
  resetOutboxForTests,
  type QueuedAdd,
} from './outbox';
import { OUTBOX_COPY, RETRY_DELAYS_MS, SubscriptionOutbox } from './SubscriptionOutbox';

jest.mock('./today', () => ({ localToday: () => '2026-10-23' }));

const store = SecureStore as typeof SecureStore & { __reset: () => void };
const ALEX = 'usr_alex';

function input(name: string, extra: Partial<SubscriptionInput> = {}): SubscriptionInput {
  return {
    name,
    billing_price: '12.99',
    billing_currency: 'USD',
    billing_cycle: 'monthly',
    custom_cycle_count: null,
    custom_cycle_unit: null,
    start_date: '2026-10-01',
    category: 'health-wellness',
    notes: '',
    payment_label: '',
    is_private: false,
    ...extra,
  };
}

/** A queue left on the phone by an earlier run of the app. */
async function leftOnPhone(owner: string, entries: QueuedAdd[]) {
  await confirmOwner(owner);
  for (const entry of entries) {
    await enqueueAdd(entry.input, entry.key);
    if (entry.rejected) {
      await SecureStore.setItemAsync(
        `subtrak.outbox.${owner}.${entry.key}`,
        JSON.stringify(entry),
      );
    }
  }
  resetOutboxForTests(); // the app restarts: memory gone, storage kept
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Root = createNativeStackNavigator<any>();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const App = createNativeStackNavigator<any>();

function Blank() {
  return <Text testID="home">Home</Text>;
}

// Like AppNavigator: the outbox beside the app's stack, inside the "App" route.
function AppScreens() {
  return (
    <>
      <SubscriptionOutbox />
      <App.Navigator screenOptions={{ headerShown: false }}>
        <App.Screen name="Home" component={Blank} />
        <App.Screen name="AddSubscription" component={AddSubscriptionScreen} />
        <App.Screen name="MainTabs" component={Blank} />
      </App.Navigator>
    </>
  );
}

const posts: { key: string | null; body: SubscriptionInput }[] = [];

async function renderApp(
  email: string = MOCK_EMAILS.full,
  queryClient = createTestQueryClient(),
) {
  await tokenStore.setRefreshToken(`mock-refresh-${email}`);
  const view = await renderWithProviders(
    <SessionProvider>
      <NavigationContainer>
        <Root.Navigator screenOptions={{ headerShown: false }}>
          <Root.Screen name="App" component={AppScreens} />
        </Root.Navigator>
      </NavigationContainer>
    </SessionProvider>,
    { queryClient, reduceMotion: true },
  );
  await until(() => screen.getByTestId('home'));
  return { queryClient, view };
}

const toast = () => screen.getByTestId('toast', { includeHiddenElements: true });
const toastSays = (text: string) =>
  expect(toast()).toHaveTextContent(text, { exact: false });

/**
 * Waits for `check` to pass, letting time run inside act() so the queue's
 * async storage and network work never updates React outside it.
 */
async function until<T>(check: () => T | Promise<T>, timeoutMs = 4000): Promise<T> {
  const started = Date.now();
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() - started > timeoutMs) throw error;
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

/** Lets pending work finish, for "nothing happened" checks. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
  });

beforeEach(() => {
  store.__reset();
  resetOutboxForTests();
  posts.length = 0;
  // Record every POST, then let the mock API answer it.
  server.use(
    http.post('*/subscriptions', async ({ request }) => {
      posts.push({
        key: request.headers.get('idempotency-key'),
        body: (await request.clone().json()) as SubscriptionInput,
      });
      return undefined;
    }),
  );
});

afterEach(async () => {
  await act(async () => {
    await releaseOwner();
  });
});

it('sends what was queued once signed in and online, with its key, then says so', async () => {
  await leftOnPhone(ALEX, [{ key: 'k1', input: input('Headspace') }]);
  // Cached lists and totals, fresh for 30s like the app's: the sync must mark
  // them out of date, or Home keeps the old total.
  const queryClient = createTestQueryClient();
  queryClient.setDefaultOptions({ queries: { staleTime: 30_000, gcTime: Infinity } });
  for (const key of subscriptionWriteInvalidations) {
    queryClient.setQueryData([...key, 'cached'], { old: true });
  }
  await renderApp(MOCK_EMAILS.full, queryClient);

  await until(() => toastSays(OUTBOX_COPY.synced('Headspace')));
  expect(posts).toEqual([{ key: 'k1', body: input('Headspace') }]);
  expect(outboxEntries()).toEqual([]);
  expect(
    subscriptionListFor(MOCK_EMAILS.full, {}).results.map((row) => row.name),
  ).toContain('Headspace');
  for (const key of subscriptionWriteInvalidations) {
    expect(queryClient.getQueryState([...key, 'cached'])?.isInvalidated).toBe(true);
  }
});

it("never sends another account's queue", async () => {
  // Sam queued something, then the phone was signed in as Alex.
  await leftOnPhone('usr_sam', [{ key: 'k1', input: input('Spotify') }]);
  const { queryClient } = await renderApp();
  await until(() => expect(queryClient.isFetching()).toBe(0));
  await settle();

  expect(posts).toEqual([]);
  expect(outboxEntries()).toEqual([]); // Alex's (empty) queue is the one loaded
  await act(async () => {
    await releaseOwner();
    await confirmOwner('usr_sam');
  });
  expect(outboxEntries().map((e) => e.input.name)).toEqual(['Spotify']);
});

it('waits while offline, and sends on reconnect', async () => {
  await leftOnPhone(ALEX, [{ key: 'k1', input: input('Headspace') }]);
  onlineManager.setOnline(false);
  await renderApp();
  await settle();
  expect(posts).toEqual([]);

  await act(async () => {
    onlineManager.setOnline(true);
  });
  await until(() => toastSays(OUTBOX_COPY.synced('Headspace')));
  expect(posts).toHaveLength(1);
});

it("server can't be reached: keeps it, tries again after 30s, and on returning to the app", async () => {
  let fail = 2;
  const tries: (string | null)[] = [];
  server.use(
    http.post('*/subscriptions', ({ request }) => {
      tries.push(request.headers.get('idempotency-key'));
      if (fail > 0) {
        fail -= 1;
        return HttpResponse.json(
          { error: { code: 'server_error', message: 'Down.' } },
          { status: 503 },
        );
      }
      return undefined;
    }),
  );
  const timers = jest.spyOn(global, 'setTimeout');
  // react-native's Jest preset already makes this a mock: read its calls.
  const appState = AppState.addEventListener as jest.Mock;
  await leftOnPhone(ALEX, [{ key: 'k1', input: input('Headspace') }]);
  await renderApp();

  // First try fails: a retry is set for 30s.
  const retry = await until(() => {
    const call = timers.mock.calls.find(([, ms]) => ms === RETRY_DELAYS_MS[0]);
    expect(call).toBeDefined();
    return call!;
  });
  expect(outboxEntries()).toHaveLength(1);

  // The 30s retry fails too: the next wait is longer.
  await act(async () => {
    (retry[0] as () => void)();
  });
  await until(() =>
    expect(timers.mock.calls.some(([, ms]) => ms === RETRY_DELAYS_MS[1])).toBe(true),
  );
  expect(outboxEntries()).toHaveLength(1);

  // Back in the app: tries now (the pending retry is cancelled), and it goes through.
  const clears = jest.spyOn(global, 'clearTimeout');
  const pendingRetry =
    timers.mock.results[
      timers.mock.calls.findIndex(([, ms]) => ms === RETRY_DELAYS_MS[1])
    ]!.value;
  const onChange = appState.mock.calls.find(([type]) => type === 'change')![1] as (
    state: AppStateStatus,
  ) => void;
  await act(async () => {
    onChange('active');
  });
  expect(clears).toHaveBeenCalledWith(pendingRetry);
  clears.mockRestore();
  await until(() => toastSays(OUTBOX_COPY.synced('Headspace')));
  expect(tries).toEqual(['k1', 'k1', 'k1']); // the same key every time
  timers.mockRestore();
});

it('several at once: one toast with the count', async () => {
  await leftOnPhone(ALEX, [
    { key: 'k1', input: input('Headspace') },
    { key: 'k2', input: input('Calm') },
  ]);
  await renderApp();
  await until(() => toastSays(OUTBOX_COPY.syncedMany(2)));
  expect(posts.map((p) => p.body.name)).toEqual(['Headspace', 'Calm']);
});

it('an earlier try had already landed: says it was already added', async () => {
  server.use(
    http.post('*/subscriptions', () =>
      HttpResponse.json(
        { error: { code: 'idempotency_key_reused', message: 'Used.' } },
        { status: 409 },
      ),
    ),
  );
  await leftOnPhone(ALEX, [{ key: 'k1', input: input('Headspace') }]);
  await renderApp();
  await until(() => toastSays(OUTBOX_COPY.alreadyAdded('Headspace')));
  expect(outboxEntries()).toEqual([]);
});

describe('turned down', () => {
  const rejectPrice = () =>
    server.use(
      http.post('*/subscriptions', () =>
        HttpResponse.json(
          {
            error: {
              code: 'validation_error',
              message: 'Check the price.',
              fields: { billing_price: ['Use at most 2 decimal places.'] },
            },
          },
          { status: 400 },
        ),
      ),
    );

  it("Fix opens Add with what was typed and the server's message", async () => {
    rejectPrice();
    await leftOnPhone(ALEX, [
      { key: 'k1', input: input('Headspace', { notes: 'Family plan' }) },
    ]);
    await renderApp();

    await until(() => toastSays(OUTBOX_COPY.rejected('Headspace')));
    expect(
      screen.getByTestId('toast-action', { includeHiddenElements: true }),
    ).toHaveProp('accessibilityLabel', OUTBOX_COPY.fixLabel('Headspace'));
    await fireEvent.press(
      screen.getByTestId('toast-action', { includeHiddenElements: true }),
    );

    await screen.findByTestId('add-screen');
    expect(screen.getByTestId('form-name').props.value).toBe('Headspace');
    expect(screen.getByTestId('form-notes').props.value).toBe('Family plan');
    expect(screen.getByText('Use at most 2 decimal places.')).toBeOnTheScreen();
    // Still stored (and never sent) until this form saves it or is closed.
    expect(outboxEntries()).toEqual([
      expect.objectContaining({ key: 'k1', rejected: expect.anything() }),
    ]);
  });

  it('one from an earlier run is shown when the app starts, only once', async () => {
    await leftOnPhone(ALEX, [
      {
        key: 'k1',
        input: input('Headspace'),
        rejected: { message: 'Check the price.' },
      },
    ]);
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await renderApp();
    await until(() => toastSays(OUTBOX_COPY.rejected('Headspace')));
    expect(posts).toEqual([]); // a rejected one is never resent

    // Something else is queued and syncs: Headspace isn't offered again.
    await act(async () => {
      await enqueueAdd(input('Calm'), 'k2');
    });
    await until(() => expect(posts).toHaveLength(1));
    await settle();
    const rejectedShows = announce.mock.calls.filter(([text]) =>
      String(text).startsWith(OUTBOX_COPY.rejected('Headspace')),
    );
    expect(rejectedShows).toHaveLength(1);
  });

  it('several: one toast with the count, then the next gets its own once the first is dealt with', async () => {
    await leftOnPhone(ALEX, [
      { key: 'k1', input: input('Headspace'), rejected: { message: 'No.' } },
      { key: 'k2', input: input('Calm'), rejected: { message: 'No.' } },
    ]);
    await renderApp();
    await until(() => toastSays(OUTBOX_COPY.rejectedMany(2)));
    expect(
      screen.getByTestId('toast-action', { includeHiddenElements: true }),
    ).toHaveProp('accessibilityLabel', OUTBOX_COPY.fixLabel('Headspace'));

    // Something else changes the queue meanwhile: Calm still waits its turn.
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await act(async () => {
      await enqueueAdd(input('Yoga'), 'k3');
    });
    await until(() => expect(posts).toHaveLength(1));
    await settle();
    expect(
      announce.mock.calls.filter(([text]) =>
        String(text).startsWith(OUTBOX_COPY.rejected('Calm')),
      ),
    ).toHaveLength(0);

    // Headspace is fixed and saved (or closed): Calm is offered next.
    await act(async () => {
      await dropEntry('k1');
    });
    await until(() => toastSays(OUTBOX_COPY.rejected('Calm')));
  });

  it('a "synced" toast waits until the Fix toast has had its time', async () => {
    await leftOnPhone(ALEX, [
      { key: 'k1', input: input('Headspace'), rejected: { message: 'No.' } },
      { key: 'k2', input: input('Calm') },
    ]);
    const timers = jest.spyOn(global, 'setTimeout');
    await renderApp();
    await until(() => expect(posts).toHaveLength(1));
    await settle();
    toastSays(OUTBOX_COPY.rejected('Headspace')); // not covered up

    // The waiting "synced" toast is set for when the 8s Fix toast is done.
    const later = timers.mock.calls.find(
      ([, ms]) => (ms ?? 0) > 7000 && (ms ?? 0) < 8000,
    );
    expect(later).toBeDefined();
    await act(async () => {
      (later![0] as () => void)();
    });
    toastSays(OUTBOX_COPY.synced('Calm'));
    timers.mockRestore();
  });

  it('something queued while a pass is sending goes straight after it', async () => {
    let first = true;
    server.use(
      http.post('*/subscriptions', async () => {
        if (first) {
          first = false;
          await enqueueAdd(input('Calm'), 'k2'); // queued mid-pass
        }
        return undefined;
      }),
    );
    await leftOnPhone(ALEX, [{ key: 'k1', input: input('Headspace') }]);
    await renderApp();
    await until(() => expect(posts.map((p) => p.key)).toEqual(['k1', 'k2']));
    await until(() => expect(outboxEntries()).toEqual([]));
  });

  it('wins over "synced" when both happen in one pass', async () => {
    let calls = 0;
    server.use(
      http.post('*/subscriptions', () => {
        calls += 1;
        if (calls === 1) {
          return HttpResponse.json(
            { error: { code: 'validation_error', message: 'Check the price.' } },
            { status: 400 },
          );
        }
        return undefined;
      }),
    );
    await leftOnPhone(ALEX, [
      { key: 'k1', input: input('Headspace') },
      { key: 'k2', input: input('Calm') },
    ]);
    const timers = jest.spyOn(global, 'setTimeout');
    await renderApp();
    await until(() => expect(outboxEntries()).toHaveLength(1));
    await until(() => toastSays(OUTBOX_COPY.rejected('Headspace')));

    // Calm's "synced" isn't lost: it comes once the Fix toast has had its time.
    // (Run every timer up to 8s; the Fix toast's own hide only clears itself.)
    const due = timers.mock.calls.filter(
      ([, ms]) => (ms ?? 0) > 7000 && (ms ?? 0) <= 8000,
    );
    expect(due.length).toBeGreaterThan(0);
    await act(async () => {
      due.forEach(([run]) => (run as () => void)());
    });
    toastSays(OUTBOX_COPY.synced('Calm'));
    timers.mockRestore();
  });
});

it('signing out forgets whose queue it is', async () => {
  await leftOnPhone(ALEX, [{ key: 'k1', input: input('Headspace') }]);
  const { view } = await renderApp();
  await until(() => expect(posts).toHaveLength(1));
  await act(async () => {
    view.unmount();
  });
  await until(async () =>
    expect(await SecureStore.getItemAsync('subtrak.outbox.owner')).toBeNull(),
  );
});

it('a pass that throws is treated as "try again later", not a stalled queue', async () => {
  await leftOnPhone(ALEX, [{ key: 'k1', input: input('Headspace') }]);
  const flush = jest
    .spyOn(outboxModule, 'flushOutbox')
    .mockRejectedValueOnce(new Error('boom'));
  const timers = jest.spyOn(global, 'setTimeout');
  await renderApp();
  await until(() =>
    expect(timers.mock.calls.some(([, ms]) => ms === RETRY_DELAYS_MS[0])).toBe(true),
  );
  timers.mockRestore();
  flush.mockRestore();
});
