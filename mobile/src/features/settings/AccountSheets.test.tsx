/**
 * Export, Change Password and Delete Account (09 §6, §7, §10) against the mock API.
 */
import { onlineManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { http, HttpResponse } from 'msw';
import { Text } from 'react-native';

import { PASSWORD_RULE } from '@/features/auth/validation';
import {
  confirmOwner,
  enqueueAdd,
  outboxEntries,
  resetOutboxForTests,
} from '@/features/subscriptions/outbox';
import type { SubscriptionInput } from '@/features/subscriptions/api';
import { biometricStore } from '@/session/biometricStore';
import { SessionProvider, useSession } from '@/session/SessionContext';
import { tokenStore } from '@/session/tokenStore';
import { exportMock } from '@/test/exportMock';
import { MOCK_EMAILS, MOCK_PASSWORD } from '@/test/fixtures';
import { renderWithProviders } from '@/test/render';
import { server } from '@/test/server';

import { ChangePasswordSheet, PASSWORD_COPY } from './ChangePasswordSheet';
import {
  DELETE_ACCOUNT_COPY,
  DELETE_WORD,
  DeleteAccountSheet,
} from './DeleteAccountSheet';
import { EXPORT_COPY, ExportSheet } from './ExportSheet';
import { clearExports } from './exportFile';

const onClose = jest.fn();

function Status() {
  return <Text testID="status">{useSession().status}</Text>;
}

async function renderSheet(sheet: React.ReactElement) {
  await tokenStore.setRefreshToken(`mock-refresh-${MOCK_EMAILS.full}`);
  await renderWithProviders(
    <SessionProvider>
      <Status />
      {sheet}
    </SessionProvider>,
  );
  await waitFor(() =>
    expect(screen.getByTestId('status')).toHaveTextContent('authenticated'),
  );
}

const type = (testID: string, text: string) =>
  fireEvent.changeText(screen.getByTestId(testID), text);
const press = (testID: string) => fireEvent.press(screen.getByTestId(testID));

beforeEach(async () => {
  onClose.mockClear();
  resetOutboxForTests();
  await tokenStore.clear();
  await biometricStore.forget();
});

afterEach(() => act(async () => onlineManager.setOnline(true)));

describe('Export Data (09 §6)', () => {
  const sheet = <ExportSheet visible onClose={onClose} />;

  it('hands the CSV to the share sheet, then closes', async () => {
    await renderSheet(sheet);
    await press('export-csv');

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(exportMock.shared).toEqual([
      {
        uri: 'file:///cache/exports/subtrak-export-2026-10-01.csv',
        content: expect.stringContaining('Netflix,active,15.49,USD'),
        mimeType: 'text/csv',
      },
    ]);
  });

  it('JSON is the other choice', async () => {
    await renderSheet(sheet);
    await press('export-json');
    await waitFor(() => expect(exportMock.shared).toHaveLength(1));
    expect(exportMock.shared[0]).toMatchObject({ mimeType: 'application/json' });
  });

  it('keeps at most one export on the phone, and none after a sign-out', async () => {
    await renderSheet(sheet);
    await press('export-csv');
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    await press('export-json');
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
    expect([...exportMock.files.keys()]).toEqual([
      'file:///cache/exports/subtrak-export-2026-10-01.json',
    ]);

    clearExports();
    expect(exportMock.files.size).toBe(0);
  });

  it('a failure says why and can be tried again', async () => {
    server.use(http.get('*/me/export', () => HttpResponse.error()));
    await renderSheet(sheet);
    await press('export-csv');

    expect(await screen.findByTestId('export-error')).toBeOnTheScreen();
    expect(onClose).not.toHaveBeenCalled();
    server.resetHandlers();
    await press('export-csv');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("says so when the phone can't share files", async () => {
    exportMock.available = false;
    await renderSheet(sheet);
    await press('export-csv');
    expect(await screen.findByText(EXPORT_COPY.cantShare)).toBeOnTheScreen();
  });

  it('offline, both are disabled with why', async () => {
    await renderSheet(sheet);
    await act(async () => onlineManager.setOnline(false));
    expect(screen.getByTestId('export-csv')).toBeDisabled();
    expect(screen.getByTestId('export-json')).toBeDisabled();
    expect(screen.getByText(EXPORT_COPY.offline)).toBeOnTheScreen();
  });
});

describe('Change Password (09 §6)', () => {
  const sheet = <ChangePasswordSheet visible onClose={onClose} />;
  const fill = async (current: string, next: string) => {
    await type('password-current', current);
    await type('password-new', next);
    await press('password-save');
  };

  it("keeps this phone signed in with the server's new tokens", async () => {
    server.use(
      http.post('*/me/password', () =>
        HttpResponse.json({ access: 'new-access', refresh: 'new-refresh' }),
      ),
    );
    await renderSheet(sheet);
    await fill(MOCK_PASSWORD, 'a brand new password');

    expect(await screen.findByText(PASSWORD_COPY.saved)).toBeOnTheScreen();
    expect(tokenStore.getAccessToken()).toBe('new-access');
    expect(await tokenStore.getRefreshToken()).toBe('new-refresh');
    expect(screen.getByTestId('status')).toHaveTextContent('authenticated');
    expect(onClose).toHaveBeenCalled();
    // Nothing typed is left behind the closed sheet.
    expect(screen.getByTestId('password-current').props.value).toBe('');
  });

  it('a wrong current password shows under that field, and signs nobody out', async () => {
    await renderSheet(sheet);
    await fill('not it', 'a brand new password');
    expect(
      await screen.findByText("That isn't your current password."),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('status')).toHaveTextContent('authenticated');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a short new password is caught before anything is sent', async () => {
    const sent = jest.fn();
    server.use(
      http.post('*/me/password', () => {
        sent();
        return HttpResponse.json({});
      }),
    );
    await renderSheet(sheet);
    await fill(MOCK_PASSWORD, 'short');
    expect(screen.getByText(PASSWORD_RULE)).toBeOnTheScreen();
    expect(sent).not.toHaveBeenCalled();
  });
});

describe('Delete Account (09 §6, §10)', () => {
  const sheet = <DeleteAccountSheet visible onClose={onClose} />;
  const toConfirm = async () => {
    await renderSheet(sheet);
    await press('delete-account-continue');
  };

  it('says what is destroyed first, then asks for DELETE and the password', async () => {
    await renderSheet(sheet);
    expect(screen.getByText(DELETE_ACCOUNT_COPY.body)).toBeOnTheScreen();
    expect(screen.queryByTestId('delete-account-confirm')).not.toBeOnTheScreen();

    await press('delete-account-continue');
    // The requirement is on screen, and the field is labelled with it.
    expect(screen.getByText(DELETE_ACCOUNT_COPY.instruction)).toBeOnTheScreen();
    expect(screen.getByLabelText(DELETE_ACCOUNT_COPY.word)).toBeOnTheScreen();
  });

  it.each([
    ['nothing', '', ''],
    ['only the word', DELETE_WORD, ''],
    ['only the password', '', MOCK_PASSWORD],
    ['the word in lower case', 'delete', MOCK_PASSWORD],
  ])('stays disabled with %s', async (_case, word, password) => {
    await toConfirm();
    await type('delete-account-word', word);
    await type('delete-account-password', password);
    expect(screen.getByTestId('delete-account-confirm')).toBeDisabled();
  });

  it('is never dismissed by a stray tap', async () => {
    await renderSheet(sheet);
    expect(
      screen.getByTestId('delete-account-sheet-backdrop', {
        includeHiddenElements: true,
      }),
    ).toBeDisabled();
  });

  it('deletes, then signs out with nothing kept on the phone', async () => {
    await biometricStore.markEstablished();
    await confirmOwner('u1');
    await enqueueAdd({ name: 'Queued' } as SubscriptionInput, 'k1');
    await toConfirm();
    await type('delete-account-word', DELETE_WORD);
    await type('delete-account-password', MOCK_PASSWORD);
    await press('delete-account-confirm');

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('unauthenticated'),
    );
    expect(await tokenStore.getRefreshToken()).toBeNull();
    // No biometric way back into an account that no longer exists.
    expect(await biometricStore.parkedRefreshToken()).toBeNull();
    expect(outboxEntries()).toEqual([]);
    expect(await SecureStore.getItemAsync('subtrak.outbox.u1')).toBeNull();
    expect(await SecureStore.getItemAsync('subtrak.outbox.u1.k1')).toBeNull();
  });

  it('a wrong password shows under its field and deletes nothing', async () => {
    await toConfirm();
    await type('delete-account-word', DELETE_WORD);
    await type('delete-account-password', 'nope');
    await press('delete-account-confirm');
    expect(
      await screen.findByText("That isn't your current password."),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('status')).toHaveTextContent('authenticated');
  });

  it('the only admin is told to hand the family over first', async () => {
    const message = 'A family needs an admin. Make someone else an admin first.';
    server.use(
      http.post('*/me/delete', () =>
        HttpResponse.json(
          { error: { code: 'last_admin', message, fields: {} } },
          { status: 409 },
        ),
      ),
    );
    await toConfirm();
    await type('delete-account-word', DELETE_WORD);
    await type('delete-account-password', MOCK_PASSWORD);
    await press('delete-account-confirm');
    expect(await screen.findByText(message)).toBeOnTheScreen();
  });
});
