/**
 * Add subscription (handoff 07 §1–3; US-7). Figma `4:3340` / `4:3417` / `4:3509`
 * / `4:3587`.
 *
 * A modal with an X. Saving sends POST /subscriptions; the server checks the
 * data again, works out the next bill date and does every sum.
 *
 * States (07 §9)
 *   idle        Save disabled until the form is valid, with a hint saying why
 *   error       each field's message shows after it loses focus (07 §3); Save
 *               stays disabled until the form is valid, and a hint under it
 *               names what's missing (covers pickers never opened)
 *   saving      Save shows a spinner; fields are locked; the form can't be
 *               closed (X, swipe or Android back) until the server answers.
 *               07 §9 says the X "still dismisses with a warning", but a sent
 *               save can't be cancelled, so "discard" would be untrue.
 *   failed      a field message, or a banner when the error has no field;
 *               everything typed is kept
 *   saved       the form is replaced by "Subscription added" (AddSuccess);
 *               "Add Another" brings back a fresh, error-free form
 *   queued      nothing reached the server (07 §8, §9): the save is kept on
 *               the phone (outbox.ts) and the form is replaced by "Saved —
 *               will sync". SubscriptionOutbox sends it on reconnect with
 *               the same Idempotency-Key. If it can't be kept (no confirmed
 *               user yet, storage refused), it's the offline banner as before.
 *               A timeout is not queued: it may have landed, so it keeps its
 *               own message below.
 *   fix         Fix on "Netflix couldn't be saved" opens this with what was
 *               queued and the server's message, ready to correct and save.
 *               The queued copy stays stored until this form saves it or is
 *               closed, so a killed app doesn't lose it. Loaded when the form
 *               is empty or showing a success state. With typing in it, a note
 *               says the draft opens next, and it does: on "Add another" or
 *               the next time Add opens.
 *   24h         A queued save remembers when its key may first have reached
 *               the server (an earlier timed-out or dropped try, or now if the
 *               phone was online), so the queue never resends it after the
 *               server has forgotten the key (outbox.ts, "Old keys").
 *
 * Closing a form with something typed in asks "Discard changes?" first; an
 * untouched form closes straight away (07 §1, useDiscardGuard).
 *
 * Retries reuse the same Idempotency-Key while the form is unchanged, so a
 * save retried after a dropped connection can't create the subscription twice.
 * After a timeout or lost connection we can't know whether the save landed, so
 * the key stays pinned even if the form is then edited. If it did land, the
 * server answers the same form with that subscription, and an edited one with
 * a 409 `idempotency_key_reused`: we say it's already added, and the next Save
 * is a new subscription. A 409 `idempotency_key_in_use` means the first save is
 * still going through, so the key stays for the next try.
 *
 * A name already in the list gets a soft warning under it, "You already track
 * a Netflix." (07 §8); saving stays allowed.
 *
 * Not built yet: the service picker (no catalog endpoint).
 */
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { newIdempotencyKey } from '@/api/client';
import { ApiError, messageFor } from '@/api/errors';
import { subscriptionWriteInvalidations } from '@/api/queryKeys';
import { Button, Header, Screen } from '@/components';
import { useAskForPush } from '@/features/notifications/PushProvider';
import type { AppStackParamList } from '@/navigation/types';
import { useDiscardGuard } from '@/navigation/useDiscardGuard';
import { useIsOnline } from '@/offline/connectivity';
import { makeStyles, radius, spacing } from '@/theme';

import { AddSuccess } from './AddSuccess';
import {
  dropEntry,
  enqueueAdd,
  peekFix,
  subscribeFix,
  takeFix,
  type QueuedAdd,
} from './outbox';
import {
  createSubscription,
  type SubscriptionDetail,
  type SubscriptionInput,
} from './api';
import { SubscriptionForm } from './SubscriptionForm';
import {
  EMPTY_FORM,
  formErrorsFromServer,
  formFromInput,
  isFormDirty,
  saveHint,
  toSubscriptionInput,
  validateForm,
  type FormErrors,
  type FormField,
  type FormValues,
} from './formRules';
import { localToday } from './today';
import { useDuplicateNameWarning } from './useDuplicateNameWarning';
import { useInFamily } from './useInFamily';

export const ADD_COPY = {
  title: 'Add Subscription',
  save: 'Save',
  saving: 'Saving subscription',
  offline: "You're offline, so this wasn't saved. Connect and try again.",
  timeout:
    "We couldn't confirm this saved. Check your subscriptions before adding it again, or try Save once more.",
  alreadySaved:
    'Your earlier save went through, so this subscription is already added. Check your subscriptions before adding it again.',
  stillSaving: 'Your earlier save is still going through. Try Save again in a moment.',
  fixWaiting: (name: string) =>
    `${name} couldn't be saved. Save or close this form first, and it opens next.`,
} as const;

type Navigation = NativeStackNavigationProp<AppStackParamList>;

// What Save ended in: on the server, or queued on the phone until online.
type SaveResult =
  | { kind: 'saved'; saved: SubscriptionDetail }
  | { kind: 'queued'; input: SubscriptionInput };

// A turned-down queued save's messages: on their fields, or else the banner.
function fixMessages(draft: QueuedAdd | null): { fields: FormErrors; banner?: string } {
  if (!draft?.rejected) return { fields: {} };
  const fields = formErrorsFromServer(draft.rejected.fields);
  return Object.keys(fields).length > 0
    ? { fields }
    : { fields, banner: draft.rejected.message };
}

// One save attempt: the body sent, and the key that makes retries safe.
interface Attempt {
  body: string;
  key: string;
  // The request may have reached the server (timeout, dropped connection):
  // keep this key for every retry, edited or not.
  unsure: boolean;
  // When it first may have (ms), for the queue's 24h rule.
  mayHaveLandedAt?: number;
}

export function AddSubscriptionScreen() {
  const styles = useStyles();
  const navigation = useNavigation<Navigation>();
  const route = useRoute();
  // The app's own online signal (src/offline/connectivity), for the 24h rule.
  const online = useIsOnline();
  const queryClient = useQueryClient();
  const askForPush = useAskForPush();

  // Opened by Fix: start from the turned-down save (taken from the queue below).
  const [fixOnOpen] = useState(peekFix);
  const [values, setValues] = useState<FormValues>(() =>
    fixOnOpen ? formFromInput(fixOnOpen.input) : EMPTY_FORM,
  );
  // Fields the user has left; their errors are shown from then on.
  const [touched, setTouched] = useState<Set<FormField>>(new Set());
  // Errors the server sent back for particular fields.
  const [serverErrors, setServerErrors] = useState<FormErrors>(
    () => fixMessages(fixOnOpen).fields,
  );
  // A problem not tied to one field (offline, server down, unknown field).
  const [formError, setFormError] = useState<string | undefined>(
    () => fixMessages(fixOnOpen).banner,
  );
  // The saved subscription, once Save works: shows the success state.
  const [created, setCreated] = useState<SubscriptionDetail | null>(null);
  // Saved offline: shows "Saved — will sync".
  const [queued, setQueued] = useState<SubscriptionInput | null>(null);
  // The last attempt, so retrying the same form reuses its Idempotency-Key.
  const lastAttempt = useRef<Attempt | null>(null);
  // The queued save this form is fixing: dropped from the queue once this
  // form saves it, or is closed. Until then it stays stored.
  const fixKey = useRef<string | null>(fixOnOpen?.key ?? null);
  // "Netflix couldn't be saved…" when Fix came while the form had typing in it.
  const [fixNotice, setFixNotice] = useState<string>();
  // True from pressing Save until the server answers.
  const saving = useRef(false);

  const errors = validateForm(values, localToday(), { trial: true });
  const valid = Object.keys(errors).length === 0;
  const nameWarning = useDuplicateNameWarning(values.name);
  const inFamily = useInFamily();
  const hint = saveHint(errors);

  // While saving, block every way of closing (X, swipe, Android back).
  useEffect(
    () =>
      navigation.addListener('beforeRemove', (event) => {
        if (saving.current) event.preventDefault();
      }),
    [navigation],
  );

  // The Fix draft is saved (or queued again with a new key): drop the old copy.
  const releaseFix = () => {
    if (fixKey.current) void dropEntry(fixKey.current);
    fixKey.current = null;
  };

  // Back to a fresh form: values, every kind of error, and the retry key.
  const resetForm = () => {
    setValues(EMPTY_FORM);
    setTouched(new Set());
    setServerErrors({});
    setFormError(undefined);
    lastAttempt.current = null;
  };

  const create = useMutation({
    mutationFn: async ({
      input,
      key,
      mayHaveLandedAt,
      phoneOnline,
    }: {
      input: SubscriptionInput;
      key: string;
      mayHaveLandedAt?: number;
      phoneOnline: boolean;
    }): Promise<SaveResult> => {
      try {
        return { kind: 'saved', saved: await createSubscription(input, key) };
      } catch (error) {
        // No answer: keep it to send later, same key.
        const offline =
          error instanceof ApiError && error.isOffline && error.code !== 'timeout';
        // With the phone online, this request itself may have landed.
        const landed = mayHaveLandedAt ?? (phoneOnline ? Date.now() : undefined);
        if (offline && (await enqueueAdd(input, key, landed))) {
          return { kind: 'queued', input };
        }
        throw error;
      }
    },
    onSuccess: (result) => {
      saving.current = false;
      releaseFix();
      setFixNotice(undefined);
      if (result.kind === 'queued') {
        resetForm();
        setQueued(result.input);
        return;
      }
      const { saved } = result;
      // Refresh totals in the background; the success state doesn't wait for it.
      for (const queryKey of subscriptionWriteInvalidations) {
        void queryClient.invalidateQueries({ queryKey });
      }
      // Clear the form now, so leaving doesn't ask to discard and "Add Another"
      // starts fresh, with no errors left over from an earlier failed try.
      resetForm();
      setCreated(saved);
      // Push permission is asked after the first save that gets reminders,
      // never at launch (spec §10). Asks once, ever; never throws.
      void askForPush();
    },
    onError: (error) => {
      saving.current = false;
      // No answer from the server: it may or may not have saved.
      if (error instanceof ApiError && error.isOffline) {
        const last = lastAttempt.current;
        if (last) {
          last.unsure = true;
          last.mayHaveLandedAt = last.mayHaveLandedAt ?? Date.now();
        }
        setFormError(error.code === 'timeout' ? ADD_COPY.timeout : ADD_COPY.offline);
        return;
      }
      // The save that timed out did land, with the form as it was then.
      if (error instanceof ApiError && error.code === 'idempotency_key_reused') {
        lastAttempt.current = null; // the next Save is a new subscription
        for (const queryKey of subscriptionWriteInvalidations) {
          void queryClient.invalidateQueries({ queryKey });
        }
        setFormError(ADD_COPY.alreadySaved);
        return;
      }
      // It's still landing: keep the key, so the next try gets its answer.
      if (error instanceof ApiError && error.code === 'idempotency_key_in_use') {
        setFormError(ADD_COPY.stillSaving);
        return;
      }
      const fieldErrors =
        error instanceof ApiError ? formErrorsFromServer(error.fields) : {};
      if (Object.keys(fieldErrors).length > 0) {
        setServerErrors(fieldErrors);
      } else {
        // No field to show it on (e.g. billing_cycle, non_field_errors): use the banner.
        setFormError(messageFor(error));
      }
    },
  });

  // Fix from "couldn't be saved" (SubscriptionOutbox). Opened by it, the form
  // already holds the draft. Already open: load it, unless the user is typing
  // something else; then say it opens next.
  const showingSuccess = created !== null || queued !== null;
  const formDirty = isFormDirty(values, EMPTY_FORM);
  const loadFix = (draft: QueuedAdd) => {
    const messages = fixMessages(draft);
    fixKey.current = draft.key;
    setFixNotice(undefined);
    setCreated(null);
    setQueued(null);
    setValues(formFromInput(draft.input));
    setTouched(new Set());
    setServerErrors(messages.fields);
    setFormError(messages.banner);
    // Corrected, it's a different body: the next Save gets a new key.
    lastAttempt.current = null;
  };
  useEffect(() => {
    if (fixOnOpen) takeFix();
  }, [fixOnOpen]);
  useEffect(
    () =>
      subscribeFix(() => {
        if (create.isPending) return;
        if (formDirty && !showingSuccess) {
          const waiting = peekFix();
          if (waiting) setFixNotice(ADD_COPY.fixWaiting(waiting.input.name));
          return;
        }
        const draft = takeFix();
        if (draft) loadFix(draft);
      }),
    [create.isPending, formDirty, showingSuccess],
  );
  // Closed without saving: the user let the Fix draft go. Only when this
  // screen really left the stack (Discard, or closing a form with nothing in
  // it), never when it unmounts with the rest of the app (sign-out, an expired
  // session): then the queued copy stays, as it does when the app is killed.
  useEffect(() => {
    const held = fixKey;
    return () => {
      if (!held.current) return;
      let removed = false;
      try {
        const state = navigation.getState();
        removed = !!state && !state.routes.some((r) => r.key === route.key);
      } catch {
        removed = false; // can't tell: keep it
      }
      if (removed) void dropEntry(held.current);
    };
  }, [navigation, route.key]);

  // "Discard changes?" for a typed-in form, but not mid-save (closing is blocked then).
  const { sheet } = useDiscardGuard(formDirty && !create.isPending);

  // Errors to show: the server's first, then our own for fields the user
  // has left (or all of them after a failed save).
  const shown: FormErrors = { ...serverErrors };
  for (const [field, message] of Object.entries(errors) as [FormField, string][]) {
    if (!shown[field] && touched.has(field)) shown[field] = message;
  }

  const change = (patch: Partial<FormValues>) => {
    setValues((previous) => ({ ...previous, ...patch }));
    // Typing in a field clears the server's old message for it.
    setServerErrors((previous) => {
      const next = { ...previous };
      for (const key of Object.keys(patch)) delete next[key as FormField];
      return next;
    });
    setFormError(undefined);
  };

  const blur = (field: FormField) =>
    setTouched((previous) => new Set(previous).add(field));

  const save = () => {
    if (!valid || create.isPending) return;
    const input = toSubscriptionInput(values);
    const body = JSON.stringify(input);
    // Same form as the last try, or the last try may have landed: reuse its
    // key. Otherwise a new key.
    const last = lastAttempt.current;
    const reuse = last && (last.unsure || last.body === body);
    const key = reuse ? last.key : newIdempotencyKey();
    lastAttempt.current = {
      body,
      key,
      unsure: last?.unsure ?? false,
      mayHaveLandedAt: reuse ? last.mayHaveLandedAt : undefined,
    };
    // A fresh attempt: drop the last one's banner and server messages.
    setFormError(undefined);
    setServerErrors({});
    saving.current = true;
    create.mutate({
      input,
      key,
      mayHaveLandedAt: lastAttempt.current.mayHaveLandedAt,
      phoneOnline: online,
    });
  };

  // Saved: show "Subscription added" (07 §3), or "Saved — will sync" (07 §9),
  // in place of the form.
  if (showingSuccess) {
    const onViewDashboard = () => navigation.navigate('MainTabs', { screen: 'Home' });
    // A Fix draft that waited for this form opens now.
    const onAddAnother = () => {
      const draft = peekFix() ? takeFix() : null;
      if (draft) {
        loadFix(draft);
        return;
      }
      setCreated(null);
      setQueued(null);
    };
    return (
      <Screen edges={['top', 'bottom']} gutter="compact" testID="add-screen">
        {created ? (
          <AddSuccess
            created={created}
            onViewDashboard={onViewDashboard}
            onAddAnother={onAddAnother}
          />
        ) : queued ? (
          <AddSuccess
            queued={queued}
            onViewDashboard={onViewDashboard}
            onAddAnother={onAddAnother}
          />
        ) : null}
      </Screen>
    );
  }

  return (
    <Screen
      edges={['top', 'bottom']}
      testID="add-screen"
      footer={
        <View style={styles.footer}>
          <Button
            label={ADD_COPY.save}
            onPress={save}
            disabled={!valid}
            loading={create.isPending}
            loadingLabel={ADD_COPY.saving}
            accessibilityHint={hint ?? undefined}
            fullWidth
            testID="add-save"
          />
          {/* Why Save is grey (07 §3 keeps it disabled until valid). */}
          {hint ? (
            <Text style={styles.hint} testID="add-save-hint">
              {hint}
            </Text>
          ) : null}
        </View>
      }
    >
      <Header title={ADD_COPY.title} onClose={() => navigation.goBack()} />

      {fixNotice ? (
        <View
          style={styles.fixNotice}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          <Text style={styles.fixNoticeText} testID="add-fix-notice">
            {fixNotice}
          </Text>
        </View>
      ) : null}

      {formError ? (
        <View
          style={styles.formError}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          <Text style={styles.formErrorText} testID="add-form-error">
            {formError}
          </Text>
        </View>
      ) : null}

      <SubscriptionForm
        values={values}
        errors={shown}
        onChange={change}
        onBlur={blur}
        disabled={create.isPending}
        nameWarning={nameWarning}
        showTrial
        showPrivate={inFamily}
      />

      {sheet}
    </Screen>
  );
}

const useStyles = makeStyles(({ colors, typography }) => ({
  footer: {
    gap: spacing.sm,
  },
  hint: {
    ...typography.caption,
    color: colors.textMuted,
    textAlign: 'center',
  },
  // Same look as the auth screens' form error.
  formError: {
    backgroundColor: colors.dangerSurface,
    borderRadius: radius.card,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  formErrorText: {
    ...typography.bodyMd,
    color: colors.danger,
  },
  // Information, not an error: the accent surface, like other notes.
  fixNotice: {
    backgroundColor: colors.accentSurface,
    borderRadius: radius.card,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  fixNoticeText: {
    ...typography.bodyMd,
    color: colors.text,
  },
}));
