/**
 * The offline save queue for Add (07 §8, §9): "Queue the write, show
 * 'Saved — will sync'; reconcile on reconnect."
 *
 * What it holds
 *   Each Add that failed because nothing reached the server: the body that
 *   would have been sent and its Idempotency-Key. Sending it later with the
 *   same key is safe: if the first try did land after all, the server answers
 *   with that subscription instead of making a second one (keys live 24h).
 *
 * Where it lives
 *   On the phone, in expo-secure-store, so a queued save survives the app
 *   being closed. One entry per key (an iOS keychain item may refuse values
 *   over 2KB, and one entry is well under that), plus a list of keys in order.
 *   Everything is stored under the user it belongs to, and only ever sent for
 *   that user: see SubscriptionOutbox.tsx for how the owner is confirmed.
 *
 * Storage is the truth
 *   Every change to the stored list re-reads it first and edits only its own
 *   key, so a stale in-memory list (after a sign-out mid-send, say) can never
 *   overwrite another entry. If the list can't be read, nothing is written:
 *   the change fails safe instead. One unreadable entry is skipped, and left
 *   stored, rather than hiding the whole queue. A list that reads but is
 *   corrupt is repaired: the raw text is kept aside, the keys that are still
 *   readable are kept, and queueing works again.
 *
 * Whose account
 *   An Add queued before GET /me has confirmed who is signed in (right after
 *   a restart) is marked. It's only sent once that same user is confirmed in
 *   the same run; a confirm for someone else moves it to them. A marked entry
 *   found any other way (a move that failed halfway, say) is never sent in
 *   the account it's stored under: it's turned down, and the user decides.
 *
 * Old keys (the server keeps a key for 24h)
 *   An entry remembers when a request with its key may first have reached the
 *   server. Past 23h after that, resending could make a second subscription,
 *   so it isn't sent: it's turned down with a message asking the user to check
 *   their list, and Fix lets them save it again if it's missing.
 *
 * What happens to an entry when it is sent
 *   saved                  removed; the caller shows "synced"
 *   already landed         (409 idempotency_key_reused) removed; the caller
 *                          says it was already added
 *   nothing reached the    kept, in order; sending stops and tries again later
 *   server, 5xx, 429, 401, (this covers 409 idempotency_key_in_use too: the
 *   still landing          first try is still going through)
 *   any other answer       kept but marked rejected, with the server's message,
 *                          and never sent again; Fix in the toast reopens Add
 *                          with it. It stays stored until that form is saved
 *                          or closed, so nothing typed is lost even if the app
 *                          is killed mid-fix
 *
 * No React here except two small hooks, so the rules are easy to test.
 */
import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';

import { ApiError } from '@/api/errors';

import {
  createSubscription,
  type SubscriptionDetail,
  type SubscriptionInput,
} from './api';

/** Why the server turned a queued save down, kept for the Fix flow. */
export interface Rejection {
  message: string;
  fields?: Record<string, string[]>;
}

export interface QueuedAdd {
  /** The Idempotency-Key; also the entry's id. */
  key: string;
  input: SubscriptionInput;
  /**
   * The earliest time (ms) a request with this key may have reached the
   * server. Absent: none has. Sending is refused 23h after it.
   */
  mayHaveLandedAt?: number;
  /**
   * Queued before GET /me confirmed the signed-in user. Cleared once it is,
   * and never sent while set (see "Whose account" above).
   */
  unconfirmed?: boolean;
  /** Set once the server has turned it down. A rejected entry is never resent. */
  rejected?: Rejection;
}

/** What one send pass did, entry by entry, for the toasts. */
export type FlushOutcome =
  | { kind: 'synced'; entry: QueuedAdd; saved: SubscriptionDetail }
  | { kind: 'alreadyAdded'; entry: QueuedAdd }
  | { kind: 'rejected'; entry: QueuedAdd };

export interface FlushResult {
  outcomes: FlushOutcome[];
  /** Stopped early on an error worth retrying; the rest is still queued. */
  retryLater: boolean;
  /** Finished, but something was queued during the pass: send again. */
  more: boolean;
}

/** The server forgets a key after 24h; an hour's margin for clocks. */
export const KEY_SAFE_MS = 23 * 60 * 60 * 1000;

/** For an entry too old to resend safely (see "Old keys" above). */
export const UNSURE_MESSAGE = (name: string) =>
  `We couldn't confirm whether ${name} was added. Check your subscriptions, and save it again only if it's missing.`;

/** For a marked entry whose account can't be confirmed (see "Whose account"). */
export const UNCONFIRMED_MESSAGE = (name: string) =>
  `We couldn't confirm which account ${name} was added in. Check your subscriptions, and save it again only if it's missing.`;

// Storage keys. SecureStore allows letters, digits, ".", "-" and "_".
const OWNER_KEY = 'subtrak.outbox.owner';
const safe = (part: string) => part.replace(/[^A-Za-z0-9_-]/g, '_');
const listKey = (owner: string) => `subtrak.outbox.${safe(owner)}`;
const entryKey = (owner: string, key: string) =>
  `subtrak.outbox.${safe(owner)}.${safe(key)}`;
// Where a corrupt list's raw text is kept when it's repaired.
const corruptKey = (owner: string) => `subtrak.outbox-corrupt.${safe(owner)}`;

// --- In-memory state, mirrored to storage ------------------------------------

let owner: string | null = null;
// False while the owner only came from the phone (restoreOwner), until GET /me
// confirms who is signed in.
let ownerConfirmed = false;
// Adds queued before that confirmation: they belong to whoever is signed in
// now, so a confirm for someone else carries them over.
let unconfirmedKeys: string[] = [];
let entries: QueuedAdd[] = [];
// The rejected entry the Fix button handed to Add, waiting to be picked up.
let fixDraft: QueuedAdd | null = null;
let flushing: Promise<FlushResult> | null = null;
// Whose queue the running pass is sending.
let flushingFor: string | null = null;

const listeners = new Set<() => void>();
const fixListeners = new Set<() => void>();
function emit() {
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Storage writes run one at a time, so two quick changes can't interleave
// their read-modify-write of the key list.
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const next = chain.then(task, task);
  chain = next.catch(() => undefined);
  return next;
}

/** A list that was read but isn't a list of keys; `keys` are the ones still usable. */
class CorruptList extends Error {
  constructor(
    readonly raw: string,
    readonly keys: string[],
  ) {
    super('Corrupt outbox list');
  }
}

/**
 * The stored key list. A storage error throws as it is, so nothing is written
 * from it. A list that reads but is corrupt throws CorruptList, with the keys
 * that can still be used.
 */
async function readKeys(forOwner: string): Promise<string[]> {
  const raw = await SecureStore.getItemAsync(listKey(forOwner));
  if (raw === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new CorruptList(raw, []);
  }
  if (!Array.isArray(parsed)) throw new CorruptList(raw, []);
  const keys = parsed.filter((k): k is string => typeof k === 'string');
  if (keys.length !== parsed.length) throw new CorruptList(raw, keys);
  return keys;
}

/**
 * Re-reads the stored list and applies one edit. A storage error throws and
 * writes nothing. A corrupt list is repaired: its raw text is kept aside,
 * and the edit is applied to the keys that are still usable.
 */
async function editKeys(forOwner: string, edit: (keys: string[]) => string[]) {
  let keys: string[];
  try {
    keys = await readKeys(forOwner);
  } catch (error) {
    if (!(error instanceof CorruptList)) throw error;
    await SecureStore.setItemAsync(corruptKey(forOwner), error.raw);
    keys = error.keys;
  }
  await SecureStore.setItemAsync(listKey(forOwner), JSON.stringify(edit(keys)));
}

async function writeEntry(forOwner: string, entry: QueuedAdd) {
  await SecureStore.setItemAsync(entryKey(forOwner, entry.key), JSON.stringify(entry));
}

/** What's stored for a user. Only for reading: never written back as a list. */
async function readEntries(forOwner: string): Promise<QueuedAdd[]> {
  let keys: string[];
  try {
    keys = await readKeys(forOwner);
  } catch (error) {
    // Corrupt: read what's still usable (editKeys repairs it on the next write).
    // A storage error: nothing to send this run, and the list is left as it is.
    keys = error instanceof CorruptList ? error.keys : [];
  }
  const loaded: QueuedAdd[] = [];
  for (const key of keys) {
    try {
      const item = await SecureStore.getItemAsync(entryKey(forOwner, key));
      // A key with no entry (the app stopped between two writes) is skipped.
      if (!item) continue;
      const parsed = JSON.parse(item) as QueuedAdd;
      if (parsed?.key === key && parsed.input) loaded.push(parsed);
    } catch {
      // One unreadable entry: skip it, leave it stored, read the rest.
    }
  }
  return loaded;
}

// --- The owner ----------------------------------------------------------------

/**
 * At startup: the user the queue last belonged to, saved on the phone. Lets an
 * Add made offline right after a restart still be queued. Never used to send:
 * sending waits for `confirmOwner` with the id the server just gave.
 */
export function restoreOwner(): Promise<void> {
  return serial(async () => {
    // A confirmed owner always wins. (Writes run one at a time, so nothing can
    // set one while this waits on storage below.)
    if (owner) return;
    let stored: string | null = null;
    try {
      stored = await SecureStore.getItemAsync(OWNER_KEY);
    } catch {
      stored = null;
    }
    if (!stored) return;
    owner = stored;
    ownerConfirmed = false;
    entries = await readEntries(stored);
    emit();
  });
}

/** The entry without its "unconfirmed" mark. */
function settled(entry: QueuedAdd): QueuedAdd {
  const { unconfirmed: _mark, ...rest } = entry;
  void _mark;
  return rest;
}

/** The signed-in user, as GET /me just said. Loads that user's queue. */
export function confirmOwner(id: string): Promise<void> {
  return serial(async () => {
    // Adds queued this run before this confirmation.
    const fresh = ownerConfirmed ? [] : unconfirmedKeys;
    if (owner === id) {
      // The phone's last user is who's signed in: this run's marked Adds are
      // theirs. (Best effort: if the write fails, the mark stays stored and
      // the user is asked next time, which is safe.)
      const mine = entries.filter((e) => e.unconfirmed && fresh.includes(e.key));
      if (mine.length > 0) {
        entries = entries.map((e) => (fresh.includes(e.key) ? settled(e) : e));
        for (const entry of mine) {
          try {
            await writeEntry(id, settled(entry));
          } catch {
            // see above
          }
        }
        emit();
      }
    } else {
      // Someone else signed in after the restored owner. This run's marked
      // Adds are theirs: move them across, never send them as the old one.
      const carried = entries.filter((e) => fresh.includes(e.key)).map(settled);
      const previous = owner;
      owner = id;
      entries = await readEntries(id);
      if (previous && carried.length > 0) {
        const moved = carried.map((e) => e.key);
        entries = [...entries.filter((e) => !moved.includes(e.key)), ...carried];
        try {
          for (const entry of carried) await writeEntry(id, entry);
          await editKeys(id, (keys) => [
            ...keys.filter((k) => !moved.includes(k)),
            ...moved,
          ]);
          await editKeys(previous, (keys) => keys.filter((k) => !moved.includes(k)));
          for (const key of moved) {
            await SecureStore.deleteItemAsync(entryKey(previous, key));
          }
        } catch {
          // Sent from memory this run, under the right user. A copy left
          // under the previous user is still marked, so it is never sent in
          // their account: they're asked instead (flushOutbox).
        }
      }
      emit();
    }
    ownerConfirmed = true;
    unconfirmedKeys = [];
    try {
      await SecureStore.setItemAsync(OWNER_KEY, id);
    } catch {
      // Only costs queueing right after a restart; the next confirm tries again.
    }
  });
}

/**
 * Signed out: forget whose queue this is, so the next account starts
 * unconfirmed. The entries stay stored under their user and are sent when that
 * user signs in again; nobody else's session ever reads them.
 */
export function releaseOwner(): Promise<void> {
  return serial(async () => {
    owner = null;
    ownerConfirmed = false;
    unconfirmedKeys = [];
    entries = [];
    fixDraft = null;
    emit();
    try {
      await SecureStore.deleteItemAsync(OWNER_KEY);
    } catch {
      // Harmless: confirmOwner replaces it before anything is sent.
    }
  });
}

/**
 * The account was deleted: deletes its queue from the phone too, so no Add
 * typed into it outlives it. Best effort: a leftover is never sent, because
 * only this user's own sign-in could send it.
 */
export function forgetOutbox(): Promise<void> {
  return serial(async () => {
    const forOwner = owner;
    if (!forOwner) return;
    try {
      const keys = await readKeys(forOwner).catch((error: unknown) => {
        if (error instanceof CorruptList) return error.keys;
        throw error;
      });
      for (const key of keys) await SecureStore.deleteItemAsync(entryKey(forOwner, key));
      await SecureStore.deleteItemAsync(listKey(forOwner));
      await SecureStore.deleteItemAsync(corruptKey(forOwner));
    } catch {
      // see above
    }
    entries = [];
    unconfirmedKeys = [];
    fixDraft = null;
    emit();
  });
}

// --- Queueing -----------------------------------------------------------------

/**
 * Queues an Add whose request failed without an answer. False when it can't
 * be kept (no known user, or storage refused it): the caller then shows the
 * usual offline message instead of promising a sync. `mayHaveLandedAt`: when
 * a request with this key may first have reached the server, if it may have.
 */
export function enqueueAdd(
  input: SubscriptionInput,
  key: string,
  mayHaveLandedAt?: number,
): Promise<boolean> {
  return serial(async () => {
    const forOwner = owner;
    if (!forOwner) return false;
    // The same key again (a retry of the same save) replaces, never duplicates,
    // and keeps the earliest time it may have landed.
    const before = entries.find((e) => e.key === key);
    const landed = [before?.mayHaveLandedAt, mayHaveLandedAt].filter(
      (t): t is number => t !== undefined,
    );
    const entry: QueuedAdd = {
      key,
      input,
      ...(landed.length > 0 ? { mayHaveLandedAt: Math.min(...landed) } : {}),
      ...(ownerConfirmed ? {} : { unconfirmed: true }),
    };
    try {
      // Entry first, then the list, so the list never names a missing entry
      // for long; readEntries skips one if the app stops in between.
      await writeEntry(forOwner, entry);
      await editKeys(forOwner, (keys) => (keys.includes(key) ? keys : [...keys, key]));
    } catch {
      // Don't leave a new item behind that no list names.
      if (!before) {
        try {
          await SecureStore.deleteItemAsync(entryKey(forOwner, key));
        } catch {
          // nothing more to do
        }
      }
      return false;
    }
    if (owner !== forOwner) return false;
    if (!ownerConfirmed && !unconfirmedKeys.includes(key)) unconfirmedKeys.push(key);
    entries = before
      ? entries.map((e) => (e.key === key ? entry : e))
      : [...entries, entry];
    emit();
    return true;
  });
}

function removeEntry(forOwner: string, key: string): Promise<void> {
  return serial(async () => {
    try {
      // From the stored list, not this run's copy: after a sign-out mid-send,
      // memory is empty but the user's other entries are still stored.
      await editKeys(forOwner, (keys) => keys.filter((k) => k !== key));
      await SecureStore.deleteItemAsync(entryKey(forOwner, key));
    } catch {
      // If it stays stored, a later send gets the server's saved copy back
      // (same key), so it still can't duplicate.
    }
    if (owner === forOwner) {
      entries = entries.filter((e) => e.key !== key);
      unconfirmedKeys = unconfirmedKeys.filter((k) => k !== key);
      emit();
    }
  });
}

/** Removes one of the current user's entries (Add saved or closed a Fix draft). */
export function dropEntry(key: string): Promise<void> {
  return owner ? removeEntry(owner, key) : Promise.resolve();
}

/** Saves a changed entry (rejected, or the time it was first sent). */
function updateEntry(forOwner: string, entry: QueuedAdd): Promise<void> {
  return serial(async () => {
    try {
      await writeEntry(forOwner, entry);
    } catch {
      // Kept in memory for this run at least; Fix still works.
    }
    if (owner === forOwner) {
      entries = entries.map((e) => (e.key === entry.key ? entry : e));
      emit();
    }
  });
}

// --- Sending ------------------------------------------------------------------

/** Worth trying again later, with the entry kept in its place. */
function isTransient(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true; // unknown: keep the data
  return (
    error.isRetryable || // offline, timeout, 429, 5xx
    error.isAuthFailure || // the session code refreshes or signs out
    error.code === 'idempotency_key_in_use' // the first try is still landing
  );
}

/**
 * Sends every queued Add, oldest first, for `confirmedOwner` only. One pass at
 * a time: a call while one is running gets that pass's result.
 */
export function flushOutbox(confirmedOwner: string): Promise<FlushResult> {
  if (flushing) {
    if (flushingFor === confirmedOwner) return flushing;
    // Another user's pass (they signed out mid-send) is finishing: never
    // report it here. Wait for it, then send this user's own queue.
    const next = () => flushOutbox(confirmedOwner);
    return flushing.then(next, next);
  }
  flushingFor = confirmedOwner;
  flushing = (async () => {
    const outcomes: FlushOutcome[] = [];
    try {
      // Waits for any pending storage write (an enqueue, a confirm) first.
      await serial(async () => undefined);
      const batch = entries.map((e) => e.key);
      for (const key of batch) {
        // Signed out or switched user mid-pass: stop at once.
        if (owner !== confirmedOwner) return { outcomes, retryLater: false, more: false };
        // As it is now, not as the pass started: it may have been replaced.
        const entry = entries.find((e) => e.key === key);
        if (!entry || entry.rejected) continue;
        let sending = entry;
        const reject = async (rejection: Rejection) => {
          const rejected: QueuedAdd = { ...sending, rejected: rejection };
          await updateEntry(confirmedOwner, rejected);
          outcomes.push({ kind: 'rejected', entry: rejected });
        };
        // Marked, and not confirmed as this user's: never send it here.
        if (entry.unconfirmed) {
          await reject({ message: UNCONFIRMED_MESSAGE(entry.input.name) });
          continue;
        }
        // The server may have forgotten this key: resending could duplicate.
        if (
          entry.mayHaveLandedAt !== undefined &&
          Date.now() - entry.mayHaveLandedAt > KEY_SAFE_MS
        ) {
          await reject({ message: UNSURE_MESSAGE(entry.input.name) });
          continue;
        }
        // Remember, before sending, that this key may now reach the server.
        if (entry.mayHaveLandedAt === undefined) {
          sending = { ...entry, mayHaveLandedAt: Date.now() };
          await updateEntry(confirmedOwner, sending);
        }
        try {
          const saved = await createSubscription(sending.input, sending.key);
          await removeEntry(confirmedOwner, entry.key);
          outcomes.push({ kind: 'synced', entry: sending, saved });
        } catch (error) {
          if (error instanceof ApiError && error.code === 'idempotency_key_reused') {
            // This key already made a subscription, from an earlier try with
            // a different form (07 §9's timed-out save). That one stands.
            await removeEntry(confirmedOwner, entry.key);
            outcomes.push({ kind: 'alreadyAdded', entry: sending });
            continue;
          }
          if (isTransient(error)) return { outcomes, retryLater: true, more: false };
          await reject({
            message: error instanceof ApiError ? error.message : String(error),
            fields: error instanceof ApiError ? error.fields : undefined,
          });
        }
      }
      // Anything queued while this pass ran wasn't in its batch.
      const sent = new Set(batch);
      const more =
        owner === confirmedOwner && entries.some((e) => !e.rejected && !sent.has(e.key));
      return { outcomes, retryLater: false, more };
    } finally {
      flushing = null;
      flushingFor = null;
    }
  })();
  return flushing;
}

// --- Fix: handing a rejected entry back to Add -------------------------------

/** Called by the toast's Fix button, just before it opens Add. */
export function offerFix(key: string) {
  fixDraft = entries.find((e) => e.key === key && e.rejected) ?? null;
  emit();
  if (fixDraft) fixListeners.forEach((listener) => listener());
}

/** The draft Fix handed over, without taking it (safe to call while rendering). */
export function peekFix(): QueuedAdd | null {
  return fixDraft;
}

/** For an Add screen already open when Fix is pressed. */
export function subscribeFix(listener: () => void): () => void {
  fixListeners.add(listener);
  return () => {
    fixListeners.delete(listener);
  };
}

/**
 * Add takes the draft into its form. It stays stored (and rejected, so never
 * sent) until that form is saved or closed: Add then calls `dropEntry`. Killed
 * mid-fix, the app offers it again on the next start.
 */
export function takeFix(): QueuedAdd | null {
  const draft = fixDraft;
  fixDraft = null;
  emit();
  return draft;
}

// --- Hooks ----------------------------------------------------------------------

/** The current user's queue right now (outside React). */
export function outboxEntries(): readonly QueuedAdd[] {
  return entries;
}

/** The current user's queue, re-rendering when it changes. */
export function useOutboxEntries(): readonly QueuedAdd[] {
  return useSyncExternalStore(subscribe, () => entries);
}

/** Tests only: back to an empty, ownerless queue. */
export function resetOutboxForTests() {
  owner = null;
  ownerConfirmed = false;
  unconfirmedKeys = [];
  entries = [];
  fixDraft = null;
  flushing = null;
  flushingFor = null;
  chain = Promise.resolve();
  emit();
}
