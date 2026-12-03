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
  dropEntry,
  enqueueAdd,
  flushOutbox,
  KEY_SAFE_MS,
  offerFix,
  outboxEntries,
  peekFix,
  releaseOwner,
  resetOutboxForTests,
  restoreOwner,
  takeFix,
  UNCONFIRMED_MESSAGE,
  UNSURE_MESSAGE,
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
      more: false,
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
    expect(result).toEqual({ outcomes: [], retryLater: true, more: false });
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
        mayHaveLandedAt: expect.any(Number),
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

  it('hands over a rejected entry only, once', () => {
    offerFix('k2'); // still waiting, not rejected
    expect(peekFix()).toBeNull();

    offerFix('k1');
    expect(peekFix()?.input.name).toBe('Netflix');
    expect(takeFix()?.rejected?.message).toBe('validation_error message');
    expect(peekFix()).toBeNull();
    expect(takeFix()).toBeNull();
  });

  it('taking it keeps it stored until Add drops it, so a killed app still has it', async () => {
    offerFix('k1');
    takeFix();
    await confirmOwner('usr_alex'); // storage writes run in order: all landed
    restartApp(); // killed mid-fix
    await restoreOwner();
    expect(names()).toEqual(['Netflix', 'Hulu']);
    expect(outboxEntries()[0]!.rejected).toBeDefined(); // and still never sent

    await dropEntry('k1'); // Add saved it, or was closed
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

describe('storage is the truth (review #213)', () => {
  const storedList = async () =>
    JSON.parse((await SecureStore.getItemAsync('subtrak.outbox.usr_alex')) ?? 'null');

  it("signing out mid-send doesn't wipe the user's other stored saves", async () => {
    await confirmOwner('usr_alex');
    await enqueueAdd(input('Netflix'), 'k1');
    await enqueueAdd(input('Hulu'), 'k2');
    await enqueueAdd(input('Calm'), 'k3');
    send.mockImplementationOnce(async (body) => {
      await releaseOwner(); // signed out while the request was out
      return saved(body.name);
    });
    await flushOutbox('usr_alex');

    expect(await storedList()).toEqual(['k2', 'k3']); // only the sent one went
    await confirmOwner('usr_alex');
    expect(names()).toEqual(['Hulu', 'Calm']);
  });

  it('one unreadable entry is skipped, the rest load, and it stays stored', async () => {
    await confirmOwner('usr_alex');
    await enqueueAdd(input('Netflix'), 'k1');
    await enqueueAdd(input('Hulu'), 'k2');
    await SecureStore.setItemAsync('subtrak.outbox.usr_alex.k1', '{broken');
    restartApp();
    await restoreOwner();
    expect(names()).toEqual(['Hulu']);
    await confirmOwner('usr_alex'); // GET /me answers, as before any send

    // Later changes keep the unreadable one in the stored list.
    await enqueueAdd(input('Calm'), 'k3');
    send.mockImplementation(async (body) => saved(body.name));
    await flushOutbox('usr_alex');
    expect(await storedList()).toEqual(['k1']);
  });

  it.each([
    ['not JSON', '{broken', []],
    ['an object', '{"k1":true}', []],
    ['not all keys', '["k1",2]', ['k1']],
  ] as [string, string, string[]][])(
    'a list that is %s is repaired: raw text kept aside, usable keys kept, queueing works',
    async (_, stored, usable) => {
      await confirmOwner('usr_alex');
      await SecureStore.setItemAsync('subtrak.outbox.usr_alex', stored);
      restartApp();
      await restoreOwner();
      await confirmOwner('usr_alex');

      expect(await enqueueAdd(input('Hulu'), 'k2')).toBe(true);
      expect(await storedList()).toEqual([...usable, 'k2']);
      expect(await SecureStore.getItemAsync('subtrak.outbox-corrupt.usr_alex')).toBe(
        stored,
      );
    },
  );

  it("a storage error while reading the list doesn't empty it either", async () => {
    await confirmOwner('usr_alex');
    await enqueueAdd(input('Netflix'), 'k1');
    restartApp();
    (SecureStore.getItemAsync as jest.Mock)
      .mockResolvedValueOnce('usr_alex') // the owner
      .mockRejectedValueOnce(new Error('keychain locked')); // the list
    await restoreOwner();
    expect(names()).toEqual([]);
    expect(await enqueueAdd(input('Hulu'), 'k2')).toBe(true); // the list reads fine now
    expect(await storedList()).toEqual(['k1', 'k2']);
  });
});

describe('the 24h rule (review #213)', () => {
  const HOUR = 60 * 60 * 1000;
  let now = Date.parse('2026-11-30T12:00:00Z');
  beforeEach(async () => {
    now = Date.parse('2026-11-30T12:00:00Z');
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    await confirmOwner('usr_alex');
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('may have landed over 23h ago: not sent, turned down with a "check your list" message', async () => {
    await enqueueAdd(input('Netflix'), 'k1', now - KEY_SAFE_MS - 1);
    await enqueueAdd(input('Hulu'), 'k2', now - KEY_SAFE_MS + HOUR);
    send.mockImplementation(async (body) => saved(body.name));
    const result = await flushOutbox('usr_alex');

    expect(send.mock.calls).toEqual([[input('Hulu'), 'k2']]); // within 23h: same key
    expect(result.outcomes.map((o) => o.kind)).toEqual(['rejected', 'synced']);
    expect(outboxEntries()[0]!.rejected).toEqual({ message: UNSURE_MESSAGE('Netflix') });
  });

  it("never sent: no limit, however long it waited, and it's stamped before it goes", async () => {
    await enqueueAdd(input('Netflix'), 'k1'); // queued with the phone offline
    now += 5 * 24 * HOUR; // five days later
    send.mockImplementationOnce(async (body) => {
      const stored = JSON.parse(
        (await SecureStore.getItemAsync('subtrak.outbox.usr_alex.k1')) ?? '{}',
      );
      expect(stored.mayHaveLandedAt).toBe(now); // recorded before the request
      return saved(body.name);
    });
    const result = await flushOutbox('usr_alex');
    expect(result.outcomes.map((o) => o.kind)).toEqual(['synced']);
  });

  it('a send that failed starts the clock: 23h later it is not resent', async () => {
    await enqueueAdd(input('Netflix'), 'k1');
    send.mockRejectedValueOnce(networkError()); // it may have landed
    await flushOutbox('usr_alex');
    now += KEY_SAFE_MS + 1;
    send.mockClear();
    await flushOutbox('usr_alex');
    expect(send).not.toHaveBeenCalled();
    expect(outboxEntries()[0]!.rejected?.message).toBe(UNSURE_MESSAGE('Netflix'));
  });

  it('queued again with the same key, it keeps the earliest time', async () => {
    await enqueueAdd(input('Netflix'), 'k1', now - 2 * HOUR);
    await enqueueAdd(input('Netflix'), 'k1', now);
    await enqueueAdd(input('Netflix'), 'k1');
    expect(outboxEntries()[0]!.mayHaveLandedAt).toBe(now - 2 * HOUR);
  });
});

describe('queued during a pass (review #213)', () => {
  it('says there is more to send', async () => {
    await confirmOwner('usr_alex');
    await enqueueAdd(input('Netflix'), 'k1');
    send.mockImplementationOnce(async (body) => {
      await enqueueAdd(input('Hulu'), 'k2');
      return saved(body.name);
    });
    const result = await flushOutbox('usr_alex');
    expect(result.more).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(names()).toEqual(['Hulu']);
  });
});

describe('whose account, for Adds queued before GET /me (review #213, round 2)', () => {
  const stored = async (owner: string, key: string) =>
    JSON.parse(
      (await SecureStore.getItemAsync(`subtrak.outbox.${owner}.${key}`)) ?? 'null',
    );

  it('marked while unconfirmed, cleared when the same user is confirmed, then sent', async () => {
    await confirmOwner('usr_alex');
    restartApp();
    await restoreOwner();
    await enqueueAdd(input('Netflix'), 'k1');
    expect(outboxEntries()[0]!.unconfirmed).toBe(true);

    await confirmOwner('usr_alex');
    expect(outboxEntries()[0]!.unconfirmed).toBeUndefined();
    expect((await stored('usr_alex', 'k1')).unconfirmed).toBeUndefined();
    send.mockImplementation(async (body) => saved(body.name));
    expect((await flushOutbox('usr_alex')).outcomes.map((o) => o.kind)).toEqual([
      'synced',
    ]);
  });

  it('a mark left from an earlier run is never sent: the user is asked', async () => {
    await confirmOwner('usr_alex');
    restartApp();
    await restoreOwner();
    await enqueueAdd(input('Netflix'), 'k1'); // then the app is killed before /me
    restartApp();
    await restoreOwner();
    await confirmOwner('usr_alex');

    await flushOutbox('usr_alex');
    expect(send).not.toHaveBeenCalled();
    expect(outboxEntries()[0]!.rejected).toEqual({
      message: UNCONFIRMED_MESSAGE('Netflix'),
    });
  });

  it("a move that fails halfway is sent for the new user, and never in the old one's account", async () => {
    await confirmOwner('usr_alex');
    restartApp();
    await restoreOwner(); // the phone says Alex
    await enqueueAdd(input('Spotify'), 'k2'); // typed by Sam before /me
    const real = (SecureStore.setItemAsync as jest.Mock).getMockImplementation()!;
    (SecureStore.setItemAsync as jest.Mock).mockImplementation(
      async (key: string, value: string) => {
        if (key === 'subtrak.outbox.usr_sam') throw new Error('keychain busy');
        return real(key, value);
      },
    );
    await confirmOwner('usr_sam'); // the move fails at Sam's list
    (SecureStore.setItemAsync as jest.Mock).mockImplementation(real);

    // Sam's run still sends it, from memory, as Sam's.
    send.mockImplementation(async (body) => saved(body.name));
    expect((await flushOutbox('usr_sam')).outcomes.map((o) => o.kind)).toEqual([
      'synced',
    ]);

    // Alex later: the copy still stored under Alex is turned down, not sent.
    await releaseOwner();
    await confirmOwner('usr_alex');
    send.mockClear();
    await flushOutbox('usr_alex');
    expect(send).not.toHaveBeenCalled();
    expect(outboxEntries()[0]!.rejected?.message).toBe(UNCONFIRMED_MESSAGE('Spotify'));
  });
});

describe('passes and their owners (review #213, round 2)', () => {
  it('a pass for one user is never reported to the next: they get their own', async () => {
    await confirmOwner('usr_alex');
    await enqueueAdd(input('Netflix'), 'k1');
    let samPass: ReturnType<typeof flushOutbox> | undefined;
    send.mockImplementationOnce(async (body) => {
      // Alex signs out mid-send and Sam signs in, with something queued.
      await releaseOwner();
      await confirmOwner('usr_sam');
      await enqueueAdd(input('Calm'), 'k2');
      samPass = flushOutbox('usr_sam');
      return saved(body.name);
    });
    send.mockImplementationOnce(async (body) => saved(body.name));
    const alexPass = flushOutbox('usr_alex');
    await alexPass;
    const samResult = await samPass!;

    expect(samPass).not.toBe(alexPass);
    expect(samResult.outcomes.map((o) => o.entry.input.name)).toEqual(['Calm']);
  });

  it('an entry replaced mid-pass is sent as it is now, not as the pass found it', async () => {
    await confirmOwner('usr_alex');
    await enqueueAdd(input('Netflix'), 'k1');
    await enqueueAdd(input('Hulu'), 'k2');
    send.mockImplementationOnce(async (body) => {
      await enqueueAdd({ ...input('Hulu'), notes: 'Family plan' }, 'k2');
      return saved(body.name);
    });
    send.mockImplementationOnce(async (body) => saved(body.name));
    await flushOutbox('usr_alex');
    expect(send.mock.calls[1]![0].notes).toBe('Family plan');
  });

  it('a failed queue write leaves no stray item behind', async () => {
    await confirmOwner('usr_alex');
    const real = (SecureStore.setItemAsync as jest.Mock).getMockImplementation()!;
    (SecureStore.setItemAsync as jest.Mock).mockImplementation(
      async (key: string, value: string) => {
        if (key === 'subtrak.outbox.usr_alex') throw new Error('full');
        return real(key, value);
      },
    );
    expect(await enqueueAdd(input('Netflix'), 'k1')).toBe(false);
    (SecureStore.setItemAsync as jest.Mock).mockImplementation(real);
    expect(await SecureStore.getItemAsync('subtrak.outbox.usr_alex.k1')).toBeNull();
  });
});
