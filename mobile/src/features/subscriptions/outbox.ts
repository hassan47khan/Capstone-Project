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
 * What happens to an entry when it is sent
 *   saved                  removed; the caller shows "synced"
 *   already landed         (409 idempotency_key_reused) removed; the caller
 *                          says it was already added
 *   nothing reached the    kept, in order; sending stops and tries again later
 *   server, 5xx, 429, 401, (this covers 409 idempotency_key_in_use too: the
 *   still landing          first try is still going through)
 *   any other answer       kept but marked rejected, with the server's message,
 *                          and never sent again; Fix in the toast reopens Add
 *                          with it, so nothing typed is lost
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
}

// Storage keys. SecureStore allows letters, digits, ".", "-" and "_".
const OWNER_KEY = 'subtrak.outbox.owner';
const safe = (part: string) => part.replace(/[^A-Za-z0-9_-]/g, '_');
const listKey = (owner: string) => `subtrak.outbox.${safe(owner)}`;
const entryKey = (owner: string, key: string) =>
  `subtrak.outbox.${safe(owner)}.${safe(key)}`;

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

async function readEntries(forOwner: string): Promise<QueuedAdd[]> {
  try {
    const raw = await SecureStore.getItemAsync(listKey(forOwner));
    const keys: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(keys)) return [];
    const loaded: QueuedAdd[] = [];
    for (const key of keys) {
      if (typeof key !== 'string') continue;
      const item = await SecureStore.getItemAsync(entryKey(forOwner, key));
      // A key with no entry (the app stopped between two writes) is skipped.
      if (!item) continue;
      const parsed = JSON.parse(item) as QueuedAdd;
      if (parsed?.key === key && parsed.input) loaded.push(parsed);
    }
    return loaded;
  } catch {
    // Unreadable storage: nothing to send. Never crash the app over it.
    return [];
  }
}

async function writeList(forOwner: string, list: QueuedAdd[]) {
  await SecureStore.setItemAsync(
    listKey(forOwner),
    JSON.stringify(list.map((entry) => entry.key)),
  );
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

/** The signed-in user, as GET /me just said. Loads that user's queue. */
export function confirmOwner(id: string): Promise<void> {
  return serial(async () => {
    if (owner !== id) {
      // Someone else signed in after the restored owner. Adds made in the
      // meantime are theirs: move them across, never send them as the old one.
      const carried = ownerConfirmed
        ? []
        : entries.filter((e) => unconfirmedKeys.includes(e.key));
      const previous = owner;
      owner = id;
      entries = await readEntries(id);
      if (previous && carried.length > 0) {
        try {
          for (const entry of carried) {
            await SecureStore.setItemAsync(
              entryKey(id, entry.key),
              JSON.stringify(entry),
            );
          }
          entries = [
            ...entries.filter((e) => !unconfirmedKeys.includes(e.key)),
            ...carried,
          ];
          await writeList(id, entries);
          const left = (await readEntries(previous)).filter(
            (e) => !unconfirmedKeys.includes(e.key),
          );
          await writeList(previous, left);
          for (const entry of carried) {
            await SecureStore.deleteItemAsync(entryKey(previous, entry.key));
          }
        } catch {
          // Kept in memory for this run under the right user; Add's own copy
          // of the key protects against a double create if it's retried.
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

// --- Queueing -----------------------------------------------------------------

/**
 * Queues an Add whose request never reached the server. False when it can't
 * be kept (no known user, or storage refused it): the caller then shows the
 * usual offline message instead of promising a sync.
 */
export function enqueueAdd(input: SubscriptionInput, key: string): Promise<boolean> {
  return serial(async () => {
    const forOwner = owner;
    if (!forOwner) return false;
    const entry: QueuedAdd = { key, input };
    // The same key again (a retry of the same save) replaces, never duplicates.
    const next = [...entries.filter((e) => e.key !== key), entry];
    try {
      // Entry first, then the list, so the list never names a missing entry
      // for long; readEntries skips one if the app stops in between.
      await SecureStore.setItemAsync(entryKey(forOwner, key), JSON.stringify(entry));
      await writeList(forOwner, next);
    } catch {
      return false;
    }
    if (owner !== forOwner) return false;
    if (!ownerConfirmed && !unconfirmedKeys.includes(key)) unconfirmedKeys.push(key);
    entries = next;
    emit();
    return true;
  });
}

function removeEntry(forOwner: string, key: string): Promise<void> {
  return serial(async () => {
    const next = entries.filter((e) => e.key !== key);
    try {
      // List first: an entry with no list item is never read again.
      await writeList(forOwner, next);
      await SecureStore.deleteItemAsync(entryKey(forOwner, key));
    } catch {
      // If it stays stored, a later send gets the server's saved copy back
      // (same key), so it still can't duplicate.
    }
    if (owner === forOwner) {
      entries = next;
      emit();
    }
  });
}

function markRejected(forOwner: string, entry: QueuedAdd): Promise<void> {
  return serial(async () => {
    try {
      await SecureStore.setItemAsync(
        entryKey(forOwner, entry.key),
        JSON.stringify(entry),
      );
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
  if (flushing) return flushing;
  flushing = (async () => {
    const outcomes: FlushOutcome[] = [];
    try {
      // Waits for any pending storage write (an enqueue, a confirm) first.
      await serial(async () => undefined);
      for (const entry of [...entries]) {
        // Signed out or switched user mid-pass: stop at once.
        if (owner !== confirmedOwner) return { outcomes, retryLater: false };
        if (entry.rejected) continue;
        try {
          const saved = await createSubscription(entry.input, entry.key);
          await removeEntry(confirmedOwner, entry.key);
          outcomes.push({ kind: 'synced', entry, saved });
        } catch (error) {
          if (error instanceof ApiError && error.code === 'idempotency_key_reused') {
            // This key already made a subscription, from an earlier try with
            // a different form (07 §9's timed-out save). That one stands.
            await removeEntry(confirmedOwner, entry.key);
            outcomes.push({ kind: 'alreadyAdded', entry });
            continue;
          }
          if (isTransient(error)) return { outcomes, retryLater: true };
          const rejected: QueuedAdd = {
            ...entry,
            rejected: {
              message: error instanceof ApiError ? error.message : String(error),
              fields: error instanceof ApiError ? error.fields : undefined,
            },
          };
          await markRejected(confirmedOwner, rejected);
          outcomes.push({ kind: 'rejected', entry: rejected });
        }
      }
      return { outcomes, retryLater: false };
    } finally {
      flushing = null;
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
 * Add takes the draft into its form. It leaves the queue now: the form holds
 * it, and closing that form asks "Discard changes?" first.
 */
export function takeFix(): QueuedAdd | null {
  const draft = fixDraft;
  fixDraft = null;
  if (draft && owner) void removeEntry(owner, draft.key);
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
  chain = Promise.resolve();
  emit();
}
