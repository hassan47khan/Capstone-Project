/**
 * The 11 §3.6 smoke test: one user's whole first session, through the real
 * navigator, against the mock API.
 *
 *   open signed in → Home → add a subscription → it appears in Analytics'
 *   list → open it → edit the price → detail shows it → the history event is
 *   there → cancel it → the cancel action goes and the badge appears
 *
 * Why this exists
 *   Every other suite mounts one screen with a stub either side. That catches a
 *   broken screen, but not a broken seam: a route registered under the wrong
 *   name, a save whose response the next screen cannot read, a cache key that
 *   does not invalidate. Those only show up when the steps run in order,
 *   which until now nothing did.
 *
 * What it does NOT prove, deliberately
 *   - **The money.** 11 §3.6 asks for "correct total on Home", and this cannot
 *     honestly assert that here: the mock's `/analytics/summary` returns the
 *     canonical fixture rather than recomputing from what was just created,
 *     and making it recompute would mean a second money engine in the test
 *     suite, free to drift from the real one. (It already would have: see the
 *     EUR 118.56-vs-118.57 note in contractFixtures.ts.) The totals are
 *     asserted where they are computed, in the backend suite on seed data.
 *     The figure moving on a real device is a manual check against the API.
 *   - **Register and verify.** The flow starts signed in. Registration and the
 *     emailed verify link have their own suites (05), and routing a token
 *     through them here would test the mock's token format, not the app.
 *
 * So: this is the seam test. Screens are covered by their own suites, money by
 * the backend's, and this asserts they join up.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import { RootNavigator } from '@/navigation/RootNavigator';
import { SessionProvider } from '@/session/SessionContext';
import { tokenStore } from '@/session/tokenStore';

import { MOCK_EMAILS } from './fixtures';
import { renderWithProviders } from './render';

const ALEX = MOCK_EMAILS.full;

/**
 * The app as it opens for a signed-in, verified user: Home.
 *
 * `RootNavigator` brings its own NavigationContainer, and renderWithProviders
 * brings the theme, safe area, query client and toasts — so only the session
 * has to be added here.
 */
async function openApp() {
  await tokenStore.setRefreshToken(`mock-refresh-${ALEX}`);
  await renderWithProviders(
    <SessionProvider>
      <RootNavigator />
    </SessionProvider>,
    { reduceMotion: true },
  );
  // The gate resolves the session and GET /me before choosing a stack, so Home
  // is the first thing a verified user sees — never a flash of Log In (03 §2).
  await screen.findByTestId('home-screen', {}, { timeout: 10000 });
}

const NAME = 'Smoke Test Weekly';
const PRICE = '12.50';
const NEW_PRICE = '19.99';

describe('one session end to end (11 §3.6)', () => {
  it('add a subscription, edit its price, then cancel it', async () => {
    await openApp();

    // --- Add, from the only add affordance there is (00 rule 4) -------------
    await fireEvent.press(screen.getByTestId('tab-fab'));
    await screen.findByTestId('add-screen');

    await fireEvent.changeText(screen.getByTestId('form-name'), NAME);
    await fireEvent.changeText(screen.getByTestId('form-price'), PRICE);
    // Category and start date are required (07 §2), so a half-filled form
    // would fail validation and never reach the server.
    await fireEvent.press(screen.getByTestId('form-category'));
    await fireEvent.press(screen.getByTestId('form-category-option-entertainment'));
    await fireEvent.press(screen.getByTestId('form-start'));
    await act(async () => {
      screen
        .getByTestId('form-start-picker')
        .props.onChange({ type: 'set' }, new Date(2026, 8, 15));
    });

    await fireEvent.press(screen.getByTestId('add-save'));

    // The server's own figure for what was just saved, not one the form kept.
    const success = await screen.findByTestId('add-success', {}, { timeout: 10000 });
    expect(success).toHaveTextContent(new RegExp(NAME));

    await fireEvent.press(screen.getByTestId('add-success-dashboard'));

    // --- It is really there: the list is a separate read ---------------------
    await screen.findByTestId('home-screen');
    await fireEvent.press(screen.getByTestId('tab-Analytics'));
    const list = await screen.findByTestId('analytics-list', {}, { timeout: 10000 });
    await waitFor(() => expect(list).toHaveTextContent(new RegExp(NAME)));

    // --- Open it, and change the price --------------------------------------
    await fireEvent.press(screen.getByText(NAME));
    await screen.findByTestId('detail-screen', {}, { timeout: 10000 });

    await fireEvent.press(screen.getByTestId('detail-edit'));
    await screen.findByTestId('edit-screen', {}, { timeout: 10000 });
    await fireEvent.changeText(screen.getByTestId('form-price'), NEW_PRICE);
    await fireEvent.press(screen.getByTestId('edit-save'));

    // Back on detail, showing the new price — so the write, the response and
    // the cache invalidation all joined up.
    await screen.findByTestId('detail-screen', {}, { timeout: 10000 });
    await waitFor(() =>
      expect(screen.getByTestId('row-price').props.accessibilityLabel).toContain(
        NEW_PRICE,
      ),
    );

    // --- The price change is in the history (US-7) --------------------------
    // Reached from Edit's History link, which only shows once something has
    // changed — so finding it at all is part of the assertion.
    await fireEvent.press(screen.getByTestId('detail-edit'));
    await screen.findByTestId('edit-screen', {}, { timeout: 10000 });
    await fireEvent.press(await screen.findByTestId('form-history'));

    const history = await screen.findByTestId('history-screen', {}, { timeout: 10000 });
    await waitFor(() => expect(history).toHaveTextContent(new RegExp(NEW_PRICE)));

    // --- Cancel it ----------------------------------------------------------
    // Both screens close with an X (03 §1), so back out the way in.
    await fireEvent.press(screen.getByTestId('header-close'));
    await screen.findByTestId('edit-screen', {}, { timeout: 10000 });
    await fireEvent.press(screen.getByTestId('header-close'));
    await screen.findByTestId('detail-screen', {}, { timeout: 10000 });

    await fireEvent.press(screen.getByTestId('detail-cancel'));
    await fireEvent.press(await screen.findByTestId('cancel-sheet-confirm'));

    // Cancelled keeps its history and stops counting (07 §12), so the record
    // stays and only its state changes — it is not deleted.
    await waitFor(() => expect(screen.queryByTestId('detail-cancel')).toBeNull());
    expect(screen.getByTestId('detail-status')).toBeOnTheScreen();
  }, 60000);
});
