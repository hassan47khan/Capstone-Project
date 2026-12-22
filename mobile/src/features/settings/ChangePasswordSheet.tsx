/**
 * Change Password (handoff 09 §6): the current password and a new one, with
 * the same 8-character rule and wording as Register (05 §3). No confirm field,
 * as there: the field has show/hide.
 *
 * The server ends every session when this succeeds and answers with a new pair
 * for this phone, so the user stays signed in here and nowhere else.
 *
 *   wrong current password  → under that field (a 400, so the app never
 *                             mistakes it for an expired session)
 *   400 with fields         → under the field it names
 *   offline                 → the button is disabled, with why
 */
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { ScrollView, Text } from 'react-native';

import { ApiError, messageFor } from '@/api/errors';
import { BottomSheet, Button, TextField, useToast } from '@/components';
import { formErrorsFrom, type FormErrors } from '@/features/auth/formErrors';
import { isValidPassword, PASSWORD_RULE } from '@/features/auth/validation';
import { useIsOnline } from '@/offline/connectivity';
import { useSession } from '@/session/SessionContext';
import { makeStyles, spacing } from '@/theme';

import { changePassword } from './api';

export const PASSWORD_COPY = {
  title: 'Change Password',
  note: "You'll stay logged in here and be logged out everywhere else.",
  current: 'Current Password',
  next: 'New Password',
  save: 'Save New Password',
  saving: 'Saving your new password',
  saved: 'Password changed',
  offline: 'Connect to the internet to change your password.',
} as const;

const FIELDS = ['current_password', 'new_password'] as const;
type Field = (typeof FIELDS)[number];
const NO_ERRORS: FormErrors<Field> = { fields: {} };

interface Props {
  visible: boolean;
  onClose: () => void;
}

export function ChangePasswordSheet({ visible, onClose }: Props) {
  const styles = useStyles();
  const { replaceTokens } = useSession();
  const online = useIsOnline();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [errors, setErrors] = useState<FormErrors<Field>>(NO_ERRORS);

  const close = () => {
    // Never leave a password sitting in state behind a closed sheet.
    setCurrent('');
    setNext('');
    setErrors(NO_ERRORS);
    onClose();
  };

  const save = useMutation({
    mutationFn: async () => {
      const tokens = await changePassword({
        current_password: current,
        new_password: next,
      });
      await replaceTokens(tokens);
    },
    onSuccess: () => {
      close();
      toast.show(PASSWORD_COPY.saved, 'success');
    },
    onError: (error) =>
      setErrors(
        error instanceof ApiError
          ? formErrorsFrom(error, FIELDS)
          : { fields: {}, banner: messageFor(error) },
      ),
  });

  const ready = online && current.length > 0 && next.length > 0;

  const submit = () => {
    if (!ready || save.isPending) return;
    if (!isValidPassword(next)) {
      setErrors({ fields: { new_password: PASSWORD_RULE } });
      return;
    }
    setErrors(NO_ERRORS);
    save.mutate();
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      title={PASSWORD_COPY.title}
      dismissible={!save.isPending}
      testID="password-sheet"
    >
      <Text style={styles.note}>{PASSWORD_COPY.note}</Text>
      <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
        <TextField
          label={PASSWORD_COPY.current}
          value={current}
          onChangeText={(value) => {
            setCurrent(value);
            setErrors(NO_ERRORS);
          }}
          error={errors.fields.current_password}
          secureTextEntry
          autoComplete="current-password"
          textContentType="password"
          editable={!save.isPending}
          testID="password-current"
        />
        <TextField
          label={PASSWORD_COPY.next}
          value={next}
          onChangeText={(value) => {
            setNext(value);
            setErrors(NO_ERRORS);
          }}
          helper={PASSWORD_RULE}
          error={errors.fields.new_password}
          secureTextEntry
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="done"
          onSubmitEditing={submit}
          editable={!save.isPending}
          testID="password-new"
        />
        {errors.banner ? (
          <Text
            style={styles.error}
            accessibilityLiveRegion="polite"
            accessibilityRole="alert"
            testID="password-error"
          >
            {errors.banner}
          </Text>
        ) : null}
        {online ? null : (
          <Text style={styles.note} testID="password-offline">
            {PASSWORD_COPY.offline}
          </Text>
        )}
        <Button
          label={PASSWORD_COPY.save}
          onPress={submit}
          disabled={!ready}
          loading={save.isPending}
          loadingLabel={PASSWORD_COPY.saving}
          fullWidth
          testID="password-save"
        />
      </ScrollView>
    </BottomSheet>
  );
}

const useStyles = makeStyles(({ colors, typography }) => ({
  note: {
    ...typography.bodyMd,
    color: colors.textMuted,
  },
  form: {
    gap: spacing.md,
  },
  // Red only because it's an error (01 §2).
  error: {
    ...typography.bodyMd,
    color: colors.danger,
  },
}));
