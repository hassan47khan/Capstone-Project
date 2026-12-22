/**
 * Export Data (handoff 09 §1, §6): CSV or JSON, then the phone's share sheet.
 * Opened from Settings and from Profile & Account.
 *
 * States
 *   choose     two buttons, each saying what the file holds
 *   exporting  the chosen one shows a spinner; the sheet can't close
 *   sharing    the OS share sheet is over this one, which stays open under it
 *              (closing it would take the share sheet down with it on iOS)
 *   failed     the message under the copy; both buttons work again
 *   offline    both disabled, with why
 *
 * With no subscriptions the CSV is just its headers (09 §7).
 */
import { useMutation } from '@tanstack/react-query';
import { Text, View } from 'react-native';

import { ApiError, messageFor } from '@/api/errors';
import { BottomSheet, Button } from '@/components';
import { useIsOnline } from '@/offline/connectivity';
import { makeStyles, spacing } from '@/theme';

import { exportAccount, type ExportType } from './api';
import { shareExport } from './exportFile';

export const EXPORT_COPY = {
  title: 'Export Data',
  body: 'CSV is your subscriptions, for a spreadsheet. JSON is everything SubTrak holds about you.',
  csv: 'Export CSV',
  json: 'Export JSON',
  exporting: 'Exporting your data',
  offline: 'Connect to the internet to export your data.',
  cantShare: "This device can't share files.",
  failed: "Couldn't export your data. Try again.",
} as const;

class CannotShare extends Error {}

function errorText(error: unknown): string {
  if (error instanceof CannotShare) return EXPORT_COPY.cantShare;
  // Not from the server: writing or sharing the file failed.
  return error instanceof ApiError ? messageFor(error) : EXPORT_COPY.failed;
}

interface Props {
  visible: boolean;
  onClose: () => void;
}

export function ExportSheet({ visible, onClose }: Props) {
  const styles = useStyles();
  const online = useIsOnline();

  const run = useMutation({
    mutationFn: async (type: ExportType) => {
      const file = await exportAccount(type);
      if (!(await shareExport(file))) throw new CannotShare();
    },
    onSuccess: onClose,
  });

  const close = () => {
    run.reset(); // a reopened sheet starts clean
    onClose();
  };

  const busy = (type: ExportType) => run.isPending && run.variables === type;

  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      title={EXPORT_COPY.title}
      dismissible={!run.isPending}
      testID="export-sheet"
    >
      <Text style={styles.body}>{EXPORT_COPY.body}</Text>
      {online ? null : (
        <Text style={styles.body} testID="export-offline">
          {EXPORT_COPY.offline}
        </Text>
      )}
      {run.isError ? (
        <Text
          style={styles.error}
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          testID="export-error"
        >
          {errorText(run.error)}
        </Text>
      ) : null}
      <View style={styles.actions}>
        <Button
          label={EXPORT_COPY.csv}
          onPress={() => run.mutate('csv')}
          loading={busy('csv')}
          loadingLabel={EXPORT_COPY.exporting}
          disabled={!online || run.isPending}
          fullWidth
          testID="export-csv"
        />
        <Button
          label={EXPORT_COPY.json}
          variant="secondary"
          onPress={() => run.mutate('json')}
          loading={busy('json')}
          loadingLabel={EXPORT_COPY.exporting}
          disabled={!online || run.isPending}
          fullWidth
          testID="export-json"
        />
      </View>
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
