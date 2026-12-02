/**
 * The saved App theme and date format are applied at launch (09 §1, §6, §11).
 *
 * The thing worth testing: before this existed, Profile's theme control looked
 * like it worked and then forgot on the next launch. So each test here asks
 * what the app renders *after* the settings arrive, not what the control does.
 */
import { screen, waitFor } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';
import { Text } from 'react-native';

import { DEFAULT_DATE_FORMAT, getDisplayDateFormat } from '@/api/format';
import { SessionProvider } from '@/session/SessionContext';
import { tokenStore } from '@/session/tokenStore';
import { MOCK_EMAILS, mockSettings } from '@/test/fixtures';
import { renderWithProviders } from '@/test/render';
import { server } from '@/test/server';
import { darkColors, lightColors, makeStyles } from '@/theme';

import { StoredPreferences } from './StoredPreferences';

const SETTINGS_URL = '*/me/settings';

const useStyles = makeStyles(({ colors }) => ({ probe: { color: colors.text } }));

/** Renders in the live theme, so its colour says which one is in force. */
function Probe() {
  const styles = useStyles();
  return (
    <Text style={styles.probe} testID="probe">
      theme
    </Text>
  );
}

async function renderApp({ signedIn = true } = {}) {
  if (signedIn) await tokenStore.setRefreshToken(`mock-refresh-${MOCK_EMAILS.full}`);
  await renderWithProviders(
    <SessionProvider>
      <StoredPreferences />
      <Probe />
    </SessionProvider>,
  );
}

const probeColor = () =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (screen.getByTestId('probe').props.style as any).color;

describe('StoredPreferences (09 §6)', () => {
  it('applies a saved dark theme once the settings arrive', async () => {
    server.use(
      http.get(SETTINGS_URL, () => HttpResponse.json({ ...mockSettings, theme: 'dark' })),
    );
    await renderApp();

    await waitFor(() => expect(probeColor()).toBe(darkColors.text));
  });

  it('leaves the OS scheme alone when the saved theme is "system"', async () => {
    server.use(
      http.get(SETTINGS_URL, () =>
        HttpResponse.json({ ...mockSettings, theme: 'system' }),
      ),
    );
    await renderApp();

    // The test phone reports light.
    await waitFor(() => expect(probeColor()).toBe(lightColors.text));
  });

  it('asks for nothing while signed out', async () => {
    let reads = 0;
    server.use(
      http.get(SETTINGS_URL, () => {
        reads += 1;
        return HttpResponse.json(mockSettings);
      }),
    );
    await renderApp({ signedIn: false });

    // A request here would 401 on every cold start of the Log In screen.
    await waitFor(() => expect(screen.getByTestId('probe')).toBeOnTheScreen());
    expect(reads).toBe(0);
  });

  it('a failed read leaves the app in the OS scheme rather than blank', async () => {
    server.use(
      http.get(SETTINGS_URL, () =>
        HttpResponse.json(
          { error: { code: 'server_error', message: 'Down.' } },
          { status: 503 },
        ),
      ),
    );
    await renderApp();

    await waitFor(() => expect(probeColor()).toBe(lightColors.text));
  });
});

describe('StoredPreferences — date format (09 §1)', () => {
  it('hands the saved format to the date formatters', async () => {
    server.use(
      http.get(SETTINGS_URL, () =>
        HttpResponse.json({ ...mockSettings, date_format: 'DD/MM/YYYY' }),
      ),
    );
    await renderApp();

    await waitFor(() => expect(getDisplayDateFormat()).toBe('DD/MM/YYYY'));
  });

  it('leaves the default in place while signed out', async () => {
    await renderApp({ signedIn: false });

    await waitFor(() => expect(screen.getByTestId('probe')).toBeOnTheScreen());
    expect(getDisplayDateFormat()).toBe(DEFAULT_DATE_FORMAT);
  });

  it('a failed read leaves dates in the default format', async () => {
    server.use(
      http.get(SETTINGS_URL, () =>
        HttpResponse.json(
          { error: { code: 'server_error', message: 'Down.' } },
          { status: 503 },
        ),
      ),
    );
    await renderApp();

    await waitFor(() => expect(screen.getByTestId('probe')).toBeOnTheScreen());
    expect(getDisplayDateFormat()).toBe(DEFAULT_DATE_FORMAT);
  });
});
