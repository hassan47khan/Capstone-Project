/**
 * Delete Account (handoff 09 §6, §10): the only irreversible action in the app,
 * so it is confirmed twice. The first step says what is destroyed; the second
 * asks for the word DELETE and the password.
 *
 * Why the password too: typing a word proves intent, not identity. An unlocked
 * phone in someone else's hand could type DELETE.
 *
 * One sheet with two steps, not two sheets: iOS can't present one Modal while
 * another is still closing (see DeleteSubscriptionSheet).
 *
 * States
 *   explain   what goes, and a way to export first
 *   confirm   DELETE + password; the button waits for both
 *   deleting  a spinner; the sheet can't close
 *   failed    wrong password under its field; anything else under the form,
 *             e.g. a family that would be left with no admin
 *   deleted   the app returns to Log In with nothing of the account kept here
 */
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { fieldError, messageFor } from '@/api/errors';
import { BottomSheet, Button, TextField, useToast } from '@/components';
import { forgetOutbox } from '@/features/subscriptions/outbox';
import { useIsOnline } from '@/offline/connectivity';
import { useSession } from '@/session/SessionContext';
import { makeStyles, spacing } from '@/theme';

import { deleteAccount } from './api';

/** The word to type, exactly (09 §6). */
export const DELETE_WORD = 'DELETE';

export const DELETE_ACCOUNT_COPY = {
  title: 'Delete account?',
  body: 'Your subscriptions, their history, your shared plans, reminders and Gmail connection are deleted for good, and you leave your family. SubTrak can’t bring them back.',
  exportFirst: 'Want a copy? Export your data first.',
  continue: 'Continue',
  cancel: 'Cancel',
  confirmTitle: 'Delete this account for good?',
  instruction: `Type ${DELETE_WORD} and enter your password to confirm.`,
  word: `Type ${DELETE_WORD}`,
  password: 'Password',
  confirm: 'Delete Account',
  deleting: 'Deleting your account',
  deleted: 'Your account was deleted',
  offline: 'Connect to the internet to delete your account.',
} as const;

interface Props {
  visible: boolean;
  onClose: () => void;
}

export function DeleteAccountSheet({ visible, onClose }: Props) {
  const styles = useStyles();
  const { endSession } = useSession();
  const online = useIsOnline();
  const toast = useToast();
  const [step, setStep] = useState<'explain' | 'confirm'>('explain');
  const [word, setWord] = useState('');
  const [password, setPassword] = useState('');

  const remove = useMutation({
    mutationFn: async () => {
      await deleteAccount(password);
      // Offline saves still waiting on this phone belong to the account too.
      await forgetOutbox();
    },
    onSuccess: async () => {
      toast.show(DELETE_ACCOUNT_COPY.deleted, 'neutral');
      await endSession();
    },
  });

  const cancel = () => {
    if (remove.isPending) return;
    setStep('explain');
    setWord('');
    setPassword('');
    remove.reset();
    onClose();
  };

  const passwordError = remove.error ? fieldError(remove.error, 'password') : undefined;
  const formError = remove.error && !passwordError ? messageFor(remove.error) : undefined;
  const ready = online && word.trim() === DELETE_WORD && password.length > 0;

  if (step === 'explain') {
    return (
      <BottomSheet
        visible={visible}
        onClose={cancel}
        title={DELETE_ACCOUNT_COPY.title}
        tone="destructive"
        dismissible={false}
        testID="delete-account-sheet"
      >
        <Text style={styles.body}>{DELETE_ACCOUNT_COPY.body}</Text>
        <Text style={styles.body}>
          {online ? DELETE_ACCOUNT_COPY.exportFirst : DELETE_ACCOUNT_COPY.offline}
        </Text>
        <View style={styles.actions}>
          <Button
            label={DELETE_ACCOUNT_COPY.continue}
            variant="destructiveOutline"
            onPress={() => setStep('confirm')}
            disabled={!online}
            fullWidth
            testID="delete-account-continue"
          />
          <Button
            label={DELETE_ACCOUNT_COPY.cancel}
            variant="secondary"
            onPress={cancel}
            fullWidth
            testID="delete-account-cancel"
          />
        </View>
      </BottomSheet>
    );
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={cancel}
      title={DELETE_ACCOUNT_COPY.confirmTitle}
      tone="destructive"
      dismissible={false}
      testID="delete-account-confirm-sheet"
    >
      {/* 09 §10: the requirement comes before the field, not in a placeholder. */}
      <Text style={styles.body}>{DELETE_ACCOUNT_COPY.instruction}</Text>
      <ScrollView
        contentContainerStyle={styles.actions}
        keyboardShouldPersistTaps="handled"
      >
        <TextField
          label={DELETE_ACCOUNT_COPY.word}
          value={word}
          onChangeText={setWord}
          autoCapitalize="characters"
          autoComplete="off"
          editable={!remove.isPending}
          testID="delete-account-word"
        />
        <TextField
          label={DELETE_ACCOUNT_COPY.password}
          value={password}
          onChangeText={(value) => {
            setPassword(value);
            if (remove.isError) remove.reset();
          }}
          error={passwordError}
          secureTextEntry
          autoComplete="current-password"
          textContentType="password"
          editable={!remove.isPending}
          testID="delete-account-password"
        />
        {formError ? (
          <Text
            style={styles.error}
            accessibilityLiveRegion="polite"
            accessibilityRole="alert"
            testID="delete-account-error"
          >
            {formError}
          </Text>
        ) : null}
        {online ? null : (
          <Text style={styles.body} testID="delete-account-offline">
            {DELETE_ACCOUNT_COPY.offline}
          </Text>
        )}
        <Button
          label={DELETE_ACCOUNT_COPY.confirm}
          variant="destructive"
          onPress={() => remove.mutate()}
          disabled={!ready}
          loading={remove.isPending}
          loadingLabel={DELETE_ACCOUNT_COPY.deleting}
          fullWidth
          testID="delete-account-confirm"
        />
        <Button
          label={DELETE_ACCOUNT_COPY.cancel}
          variant="secondary"
          onPress={cancel}
          disabled={remove.isPending}
          fullWidth
          testID="delete-account-confirm-cancel"
        />
      </ScrollView>
    </BottomSheet>
  );
}

const useStyles = makeStyles(({ colors, typography }) => ({
  body: {
    ...typography.bodyMd,
    color: colors.textMuted,
  },
  // Red only because it's an error (01 §2).
  error: {
    ...typography.bodyMd,
    color: colors.danger,
  },
  actions: {
    gap: spacing.md,
  },
}));
