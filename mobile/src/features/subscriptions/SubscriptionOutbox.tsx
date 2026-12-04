/**
 * Sends the Adds queued while offline (outbox.ts, 07 §8) and says how it went.
 *
 * Mounted once, in AppNavigator next to PushProvider, so it lives exactly as
 * long as the signed-in session and draws nothing.
 *
 * Whose queue
 *   Sending waits until GET /me has answered in this session, and only sends
 *   that user's entries. A queue restored from the phone at startup can take
 *   new offline Adds straight away, but is never sent on that alone. Signing
 *   out unmounts this, which forgets the owner (the entries stay stored for
 *   that user, and go when they sign in again).
 *
 * When it sends
 *   As soon as the user is confirmed and the phone is online, and again on
 *   reconnect, on returning to the app, and whenever something is queued. If
 *   the server can't be reached while the phone says it's online, it tries
 *   again after 30s, 1, 2, then every 5 minutes. A pass starting for any
 *   reason cancels a pending retry, and anything queued during a pass is sent
 *   straight after it.
 *
 * What it says (one toast at a time)
 *   "Netflix synced." / "3 subscriptions synced."
 *   "Netflix was already added."  (an earlier try had landed)
 *   "Netflix couldn't be saved." + Fix: reopens Add with what was typed and
 *   the server's message. A rejection needs action, so it wins: a "synced"
 *   toast waits until the Fix toast has had its time on screen. Several
 *   rejected: "2 subscriptions couldn't be saved." and Fix opens the first;
 *   once that one is saved or closed, the next gets its own toast. One that's
 *   ignored shows again next time the app starts, so a turned-down save is
 *   never silently lost.
 */
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import * as meApi from '@/api/endpoints/me';
import { queryKeys, subscriptionWriteInvalidations } from '@/api/queryKeys';
import { useToast } from '@/components';
import type { RootStackParamList } from '@/navigation/types';
import { useIsOnline } from '@/offline/connectivity';

import {
  confirmOwner,
  flushOutbox,
  offerFix,
  outboxEntries,
  releaseOwner,
  restoreOwner,
  useOutboxEntries,
  type FlushOutcome,
  type FlushResult,
  type QueuedAdd,
} from './outbox';

export const OUTBOX_COPY = {
  synced: (name: string) => `${name} synced.`,
  syncedMany: (count: number) => `${count} subscriptions synced.`,
  alreadyAdded: (name: string) => `${name} was already added.`,
  rejected: (name: string) => `${name} couldn't be saved.`,
  rejectedMany: (count: number) => `${count} subscriptions couldn't be saved.`,
  fix: 'Fix',
  fixLabel: (name: string) => `Fix ${name}`,
} as const;

/** Waits between tries while the server can't be reached. */
export const RETRY_DELAYS_MS = [30_000, 60_000, 120_000, 300_000] as const;

/** A toast with Fix stays up longer than the usual 3s. */
const FIX_HOLD_MS = 8000;

export function SubscriptionOutbox() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const online = useIsOnline();
  const entries = useOutboxEntries();

  // Who is signed in, from the server, this session. Shared with Home and
  // Settings, so usually already cached.
  const profile = useQuery({
    queryKey: queryKeys.session.profile(),
    queryFn: meApi.getProfile,
  });
  const profileId = profile.data?.id ?? null;

  // The owner outbox.ts has confirmed: sending happens only once this is set.
  const [confirmed, setConfirmed] = useState<string | null>(null);
  // Bumped to send again (back in the app, or the retry timer).
  const [nudge, setNudge] = useState(0);
  const failures = useRef(0);
  const sending = useRef(false);
  // Rejected entries whose Fix toast was shown this run.
  const toldRejected = useRef(new Set<string>());
  // When the last Fix toast went up, so a "synced" toast doesn't cover it.
  const rejectedShownAt = useRef(0);
  const laterToast = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // The session's lifetime: restore the queue, and forget its owner at the end.
  useEffect(() => {
    void restoreOwner();
    return () => {
      void releaseOwner();
    };
  }, []);

  useEffect(() => {
    if (!profileId) return;
    let live = true;
    void confirmOwner(profileId).then(() => {
      if (live) setConfirmed(profileId);
    });
    return () => {
      live = false;
    };
  }, [profileId]);

  // Coming back to the app is a good moment to try again.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setNudge((n) => n + 1);
    });
    return () => subscription.remove();
  }, []);

  // A Fix toast for the next rejected entry. True if it showed one.
  const tellRejected = useCallback(
    (list: readonly QueuedAdd[]) => {
      // One at a time: while the one already offered is still there (ignored,
      // or open in Add), wait. It leaves the queue once saved or closed.
      if (list.some((e) => e.rejected && toldRejected.current.has(e.key))) return false;
      const fresh = list.filter((e) => e.rejected && !toldRejected.current.has(e.key));
      const first = fresh[0];
      if (!first) return false;
      toldRejected.current.add(first.key);
      rejectedShownAt.current = Date.now();
      const name = first.input.name;
      toast.show(
        fresh.length === 1
          ? OUTBOX_COPY.rejected(name)
          : OUTBOX_COPY.rejectedMany(fresh.length),
        'neutral',
        {
          holdMs: FIX_HOLD_MS,
          action: {
            label: OUTBOX_COPY.fix,
            accessibilityLabel: OUTBOX_COPY.fixLabel(name),
            onPress: () => {
              offerFix(first.key);
              navigation.navigate('App', { screen: 'AddSubscription' });
            },
          },
        },
      );
      return true;
    },
    [navigation, toast],
  );

  const tellOutcomes = useCallback(
    (outcomes: FlushOutcome[], list: readonly QueuedAdd[]) => {
      // Anything that reached the server moves totals: refresh in the background.
      if (outcomes.some((o) => o.kind !== 'rejected')) {
        for (const queryKey of subscriptionWriteInvalidations) {
          void queryClient.invalidateQueries({ queryKey });
        }
      }
      // A new rejection is shown first; "synced" below waits for its time.
      tellRejected(list);
      const synced = outcomes.filter((o) => o.kind === 'synced');
      const already = outcomes.filter((o) => o.kind === 'alreadyAdded');
      if (synced.length + already.length === 0) return;
      const show = () => {
        if (synced.length === 0 && already.length === 1) {
          toast.show(OUTBOX_COPY.alreadyAdded(already[0]!.entry.input.name), 'neutral');
        } else if (synced.length + already.length === 1) {
          toast.show(OUTBOX_COPY.synced(synced[0]!.entry.input.name));
        } else {
          // Already-added ones are in the list now too, so they count as synced.
          toast.show(OUTBOX_COPY.syncedMany(synced.length + already.length));
        }
      };
      // Don't cover a Fix toast that's still up: wait for its time to pass.
      const wait = rejectedShownAt.current + FIX_HOLD_MS - Date.now();
      clearTimeout(laterToast.current);
      if (wait > 0) laterToast.current = setTimeout(show, wait);
      else show();
    },
    [queryClient, tellRejected, toast],
  );

  // Rejected entries from an earlier run: say so once the user is confirmed.
  useEffect(() => {
    if (confirmed && !sending.current) tellRejected(entries);
  }, [confirmed, entries, tellRejected]);

  const waiting = entries.some((e) => !e.rejected);

  // Reporting outlives any one effect run: the last entry syncing empties the
  // queue, which ends the run that started the pass. Each pass reports once.
  const mounted = useRef(true);
  const reported = useRef<Promise<unknown> | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(retryTimer.current);
      clearTimeout(laterToast.current);
    };
  }, []);

  // Send whenever there's something waiting, a confirmed user and a connection.
  useEffect(() => {
    if (!confirmed || !online || !waiting) return;
    sending.current = true;
    // Sending now for whatever reason: a pending retry is no longer needed.
    clearTimeout(retryTimer.current);
    // Joins the pass already running, if there is one.
    const pass = flushOutbox(confirmed);
    // A pass that throws (it shouldn't) mustn't stall the queue: retry later.
    const failed: FlushResult = { outcomes: [], retryLater: true, more: false };
    void pass
      .then(
        (result) => result,
        () => failed,
      )
      .then((result) => {
        if (!mounted.current || reported.current === pass) return;
        reported.current = pass;
        sending.current = false;
        tellOutcomes(result.outcomes, outboxEntries());
        clearTimeout(retryTimer.current);
        if (result.retryLater) {
          const delay =
            RETRY_DELAYS_MS[Math.min(failures.current, RETRY_DELAYS_MS.length - 1)];
          failures.current += 1;
          retryTimer.current = setTimeout(() => setNudge((n) => n + 1), delay);
        } else {
          failures.current = 0;
          // Queued during the pass: send it now rather than wait for a nudge.
          if (result.more) setNudge((n) => n + 1);
        }
      });
  }, [confirmed, online, waiting, nudge, tellOutcomes]);

  return null;
}
