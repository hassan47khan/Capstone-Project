/**
 * The offline save queue (07 §8): storage, ownership and what each server
 * answer does to an entry. The server is a jest.fn here, so every answer can be
 * forced; SubscriptionOutbox.test.tsx and the Add tests use the mock API.
 */
import * as SecureStore from 'expo-secure-store';

import { ApiError, networkError, timeoutError } from '@/api/errors';

import {
  createSubscription,
  type SubscriptionDetail,
  type SubscriptionInput,
} from './api';
import {
  confirmOwner,
  enqueueAdd,
  flushOutbox,
  offerFix,
  outboxEntries,
  peekFix,
  releaseOwner,
  resetOutboxForTests,
  restoreOwner,
  takeFix,
} from './outbox';

jest.mock('./api', () => ({ createSubscription: jest.fn() }));
const send = createSubscription as jest.MockedFunction<typeof createSubscription>;
const store = SecureStore as typeof SecureStore & { __reset: () => void };

function input(name: string): SubscriptionInput {
  return {
    name,
    billing_price: '9.99',
    billing_currency: 'USD',
    billing_cycle: 'monthly',
    custom_cycle_count: null,
    custom_cycle_unit: null,
    start_date: '2026-10-01',
    category: 'entertainment',
    notes: '',
    payment_label: '',
    is_private: false,
  };
}

const saved = (name: string) => ({ id: `sub_${name}`, name }) as SubscriptionDetail;

const apiError = (status: number, code: string, fields?: Record<string, string[]>) =>
  new ApiError({ status, code, message: `${code} message`, fields });

const names = () => outboxEntries().map((e) => e.input.name);

/** What a fresh app launch would find: memory gone, storage kept. */
function restartApp() {
  resetOutboxForTests();
}

beforeEach(() => {
  store.__reset();
  resetOutboxForTests();
  send.mockReset();
});

describe('queueing', () => {
  it("won't queue before it knows whose queue it is", async () => {
    expect(await enqueueAdd(input('Netflix'), 'k1')).toBe(false);
    expect(names()).toEqual([]);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalledWith(
      expect.stringContaining('k1'),
      expect.anything(),
    );
  });

  it('keeps entries in order, and they survive a restart', async () => {
    await confirmOwner('usr_alex');
    expect(await enqueueAdd(input('Netflix'), 'k1')).toBe(true);
    expect(await enqueueAdd(input('Hulu'), 'k2')).toBe(true);

    restartApp();
    expect(names()).toEqual([]);
    await restoreOwner();
    expect(names()).toEqual(['Netflix', 'Hulu']);
    expect(outboxEntries()[1]).toEqual({ key: 'k2', input: input('Hulu') });
  });

  it('the same key twice is one entry, with the newer body', async () => {
    await confirmOwner('usr_alex');
    await enqueueAdd(input('Netflix'), 'k1');
    await enqueueAdd({ ...input('Netflix'), notes: 'Family plan' }, 'k1');
    expect(outboxEntries()).toHaveLength(1);
    expect(outboxEntries()[0]!.input.notes).toBe('Family plan');
  });

  it("returns false when storage refuses, so Add doesn't promise a sync", async () => {
    await confirmOwner('usr_alex');
    (SecureStore.setItemAsync as jest.Mock).mockRejectedValueOnce(new Error('full'));
    expect(await enqueueAdd(input('Netflix'), 'k1')).toBe(false);
    expect(names()).toEqual([]);
  });

  it('skips a listed entry whose item is missing, and unreadable storage is empty', async () => {
    await confirmOwner('usr_alex');
    await enqueueAdd(input('Netflix'), 'k1');
    await enqueueAdd(input('Hulu'), 'k2');
    await SecureStore.deleteItemAsync('subtrak.outbox.usr_alex.k1');
    restartApp();
    await restoreOwner();
    expect(names()).toEqual(['Hulu']);

    await SecureStore.setItemAsync('subtrak.outbox.usr_alex', '{not json');
    restartApp();
    await restoreOwner();
    expect(names()).toEqual([]);
  });
});

describe('whose queue', () => {
  it("each user has their own; switching user never shows the other's", async () => {
    await confirmOwner('usr_alex');
    await enqueueAdd(input('Netflix'), 'k1');
    await releaseOwner(); // Alex signs out
    expect(names()).toEqual([]);

    await confirmOwner('usr_sam');
    expect(names()).toEqual([]);
    await enqueueAdd(input('Spotify'), 'k2');
    await releaseOwner();

    await confirmOwner('usr_alex'); // Alex is back: theirs is still there
    expect(names()).toEqual(['Netflix']);
  });

  it('signing out forgets the owner, so a restart has none to restore', async () => {
    await confirmOwner('usr_alex');
    await releaseOwner();
    restartApp();
    await restoreOwner();
    expect(await enqueueAdd(input('Netflix'), 'k1')).toBe(false);
  });

  it('restoring never replaces a confirmed owner', async () => {
    await confirmOwner('usr_alex');
    await releaseOwner();
    await SecureStore.setItemAsync('subtrak.outbox.owner', 'usr_alex');
    await confirmOwner('usr_sam');
    // A stale owner on the phone (written by another run) must not take over.
    await SecureStore.setItemAsync('subtrak.outbox.owner', 'usr_alex');
    await restoreOwner();
    await enqueueAdd(input('Spotify'), 'k2');
    await releaseOwner();
    await confirmOwner('usr_sam');
    expect(names()).toEqual(['Spotify']);
  });

  it("Adds made before /me answers belong to whoever it says, not the phone's last user", async () => {
    // Alex used the app, then Sam signed in on the same phone (restart in between).
    await confirmOwner('usr_alex');
    await enqueueAdd(input('Netflix'), 'k1');
    restartApp();
    await restoreOwner(); // the phone still says Alex
    await enqueueAdd(input('Spotify'), 'k2'); // typed by Sam, offline, before /me

    await confirmOwner('usr_sam');
    expect(names()).toEqual(['Spotify']);
    restartApp();
    await restoreOwner(); // stored as Sam's too
    expect(names()).toEqual(['Spotify']);

    await releaseOwner();
    await confirmOwner('usr_alex');
    expect(names()).toEqual(['Netflix']); // Alex's own stays Alex's
  });

  it('once confirmed, later Adds are not carried anywhere', async () => {
    await confirmOwner('usr_alex');
    await enqueueAdd(input('Netflix'), 'k1');
    await releaseOwner();
    await confirmOwner('usr_sam');
    expect(names()).toEqual([]);
  });

  it('sends nothing for anyone but the current owner', async () => {
    await confirmOwner('usr_alex');
    await enqueueAdd(input('Netflix'), 'k1');
    const result = await flushOutbox('usr_sam');
    expect(send).not.toHaveBeenCalled();
    expect(result.outcomes).toEqual([]);
    expect(names()).toEqual(['Netflix']);
  });

  it('stops at once if the user signs out mid-pass', async () => {
    await confirmOwner('usr_alex');
    await enqueueAdd(input('Netflix'), 'k1');
    await enqueueAdd(input('Hulu'), 'k2');
    send.mockImplementationOnce(async (body) => {
      await releaseOwner();
      return saved(body.name);
    });
    await flushOutbox('usr_alex');
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('sending', () => {
  beforeEach(async () => {
    await confirmOwner('usr_alex');
    await enqueueAdd(input('Netflix'), 'k1');
    await enqueueAdd(input('Hulu'), 'k2');
  });

  it('sends oldest first, with the key each was queued with, and empties the queue', async () => {
    send.mockImplementation(async (body) => saved(body.name));
    const result = await flushOutbox('usr_alex');

    expect(send.mock.calls).toEqual([
      [input('Netflix'), 'k1'],
      [input('Hulu'), 'k2'],
    ]);
    expect(result).toEqual({
      retryLater: false,
      outcomes: [
        expect.objectContaining({ kind: 'synced', saved: saved('Netflix') }),
        expect.objectContaining({ kind: 'synced', saved: saved('Hulu') }),
      ],
    });
    expect(names()).toEqual([]);
    restartApp();
    await restoreOwner();
    expect(names()).toEqual([]); // gone from storage too
  });

  it.each([
    ['nothing reached the server', networkError()],
    ['a timeout', timeoutError()],
    ['the server is down', apiError(503, 'server_error')],
    ['throttled', apiError(429, 'throttled')],
    ['the session needs a refresh', apiError(401, 'not_authenticated')],
    ['the first try is still landing', apiError(409, 'idempotency_key_in_use')],
    ['something unexpected', new Error('boom')],
  ])('%s: keeps everything in order and asks to retry', async (_, error) => {
    send.mockRejectedValueOnce(error);
    const result = await flushOutbox('usr_alex');
    expect(result).toEqual({ outcomes: [], retryLater: true });
    expect(send).toHaveBeenCalledTimes(1); // Hulu waits its turn
    expect(names()).toEqual(['Netflix', 'Hulu']);
    expect(outboxEntries()[0]!.rejected).toBeUndefined();
  });

  it('an earlier try already landed (key reused): removed, reported, and the next one goes', async () => {
    send
      .mockRejectedValueOnce(apiError(409, 'idempotency_key_reused'))
      .mockResolvedValueOnce(saved('Hulu'));
    const result = await flushOutbox('usr_alex');
    expect(result.outcomes.map((o) => o.kind)).toEqual(['alreadyAdded', 'synced']);
    expect(names()).toEqual([]);
  });

  it('turned down: kept with the reason, never resent, and the rest still go', async () => {
    send
      .mockRejectedValueOnce(
        apiError(400, 'validation_error', { billing_price: ['Too many decimals.'] }),
      )
      .mockResolvedValueOnce(saved('Hulu'));
    const result = await flushOutbox('usr_alex');
    expect(result.outcomes.map((o) => o.kind)).toEqual(['rejected', 'synced']);
    expect(outboxEntries()).toEqual([
      {
        key: 'k1',
        input: input('Netflix'),
        rejected: {
          message: 'validation_error message',
          fields: { billing_price: ['Too many decimals.'] },
        },
      },
    ]);

    // Still rejected after a restart, and a later pass skips it.
    restartApp();
    await restoreOwner();
    expect(outboxEntries()[0]!.rejected?.fields).toEqual({
      billing_price: ['Too many decimals.'],
    });
    send.mockClear();
    await flushOutbox('usr_alex');
    expect(send).not.toHaveBeenCalled();
  });

  it('one pass at a time: a second call joins the first', async () => {
    let finish: (value: SubscriptionDetail) => void = () => {};
    send.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    send.mockResolvedValueOnce(saved('Hulu'));
    const first = flushOutbox('usr_alex');
    const second = flushOutbox('usr_alex');
    expect(second).toBe(first);
    // Wait for the first request to be on its way, then answer it.
    for (let i = 0; i < 50 && send.mock.calls.length === 0; i++) await Promise.resolve();
    expect(send).toHaveBeenCalledTimes(1);
    finish(saved('Netflix'));
    await first;
    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe('Fix', () => {
  beforeEach(async () => {
    await confirmOwner('usr_alex');
    await enqueueAdd(input('Netflix'), 'k1');
    await enqueueAdd(input('Hulu'), 'k2');
    send
      .mockRejectedValueOnce(apiError(400, 'validation_error'))
      .mockRejectedValueOnce(networkError());
    await flushOutbox('usr_alex');
  });

  it('hands over a rejected entry only, and taking it removes it from storage', async () => {
    offerFix('k2'); // still waiting, not rejected
    expect(peekFix()).toBeNull();

    offerFix('k1');
    expect(peekFix()?.input.name).toBe('Netflix');
    expect(takeFix()?.rejected?.message).toBe('validation_error message');
    expect(peekFix()).toBeNull();
    expect(takeFix()).toBeNull();

    await confirmOwner('usr_alex'); // storage writes run in order: the removal has landed
    restartApp();
    await restoreOwner();
    expect(names()).toEqual(['Hulu']);
  });

  it('signing out drops a draft nobody took', async () => {
    offerFix('k1');
    await releaseOwner();
    expect(peekFix()).toBeNull();
  });
});
