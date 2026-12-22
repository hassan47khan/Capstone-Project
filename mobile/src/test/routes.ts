/**
 * The mock API route table.
 *
 * What this is for
 *   One implementation of the fake backend, shared by two consumers:
 *     - Jest, through the thin MSW wrappers in handlers.ts
 *     - the running app, through the mock transport branch in src/api/client.ts
 *
 * Why one table instead of two sets of mocks
 *   If the tests and the app had separate mocks they would drift, and a screen
 *   could pass its test while being broken in Expo Go. Sharing the table means
 *   the behaviour is identical in both, and a new endpoint is added in one place.
 *
 * Why the handlers are pure functions
 *   `(request) => response`, no I/O, no MSW types. That is what lets the same
 *   function serve a `fetch` interceptor in Jest and a synthetic `Response` in
 *   the app. It also makes the table trivially testable on its own.
 *
 * What it is NOT
 *   A simulator of the real backend. It validates only what the UI needs to
 *   branch on, and its auth is a string comparison, not a JWT. Anything subtle
 *   about the real API — serialization, headers, pagination edges — is only
 *   discovered against the real thing.
 */

import type { ApiErrorBody, Subscription } from '@/api/types';

import type {
  Participant,
  PendingExtraction,
  SharedPlan,
  SharedPlanList,
  Trial,
} from '@/api/contract';

import {
  alexSharedPlans,
  alexTrials,
  mockScanResults,
  noSharedPlans,
  noTrials,
} from './aiFixtures';

import { confirmMockCharge, resetCharges, unconfirmedChargesFor } from './chargeFixtures';
import {
  deleteMockDevice,
  inboxFor,
  markMockRead,
  registerMockDevice,
  resetNotifications,
} from './notificationFixtures';
import {
  contractHomeFor,
  summaryIn,
  insightFor,
  spendFor,
  upcomingMonthFor,
} from './contractFixtures';
import * as family from './familyMock';
import {
  notificationRulesFor,
  resetNotificationRules,
  updateMockNotificationRules,
} from './notificationRulesFixtures';
import {
  cancelMockSubscription,
  createMockSubscription,
  createMockSubscriptionWithKey,
  deleteMockSubscription,
  resetCreatedSubscriptions,
  restoreMockSubscription,
  subscriptionDetailFor,
  subscriptionListFor,
  updateMockSubscription,
  upcomingRangeFor,
} from './subscriptionFixtures';

import {
  defaultAccount,
  MOCK_EMAILS,
  MOCK_PASSWORD,
  mockAccounts,
  mockCurrencies,
  MOCK_RATES_PROVIDER,
  MOCK_TIME_ZONE_REGIONS,
  mockTimeZones,
  mockNotificationPreferences,
} from './fixtures';

// ---------------------------------------------------------------------------
// Request and response shapes
// ---------------------------------------------------------------------------

export interface MockRequest {
  method: string;
  /** Path only, with the `/api/v1` prefix already stripped, e.g. `/subscriptions`. */
  path: string;
  /** Path parameters captured from the pattern, e.g. `{ id: 'sub_netflix' }`. */
  params: Record<string, string>;
  query: Record<string, string>;
  body: unknown;
  headers: Record<string, string>;
}

export interface MockResponse {
  status: number;
  body: unknown;
}

export type MockHandler = (request: MockRequest) => MockResponse;

interface Route {
  method: string;
  /** Pattern with `:name` segments, e.g. `/subscriptions/:id`. */
  pattern: string;
  handler: MockHandler;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Builds the standard error envelope from specification section 5. */
function fail(
  status: number,
  code: string,
  message: string,
  fields?: Record<string, string[]>,
): MockResponse {
  const body: ApiErrorBody = { error: { code, message, ...(fields ? { fields } : {}) } };
  return { status, body };
}

const ok = (body: unknown, status = 200): MockResponse => ({ status, body });

/**
 * Mock tokens are readable on purpose: `mock-access-alex@subtrak.test` says who
 * it belongs to at a glance when you are debugging a failing test. A real JWT
 * would add nothing here except noise.
 */
const accessTokenFor = (email: string) => `mock-access-${email}`;
const refreshTokenFor = (email: string) => `mock-refresh-${email}`;

/**
 * Resolves the caller from the Authorization header.
 *
 * Returns null for a missing or unrecognised token, which every protected route
 * turns into a 401 — the same thing the real API does, and what drives the
 * client's token-refresh path.
 */
function authenticate(request: MockRequest) {
  const header = request.headers.authorization ?? request.headers.Authorization ?? '';
  const token = header.replace(/^Bearer\s+/i, '');

  const email = token.startsWith('mock-access-')
    ? token.slice('mock-access-'.length)
    : null;
  if (!email) return null;

  return mockAccounts[email] ?? null;
}

const UNAUTHORIZED = fail(
  401,
  'token_invalid',
  'Your session has expired. Please log in again.',
);

function wrongPassword(field: string): MockResponse {
  const message = "That isn't your current password.";
  return fail(400, 'password_incorrect', message, { [field]: [message] });
}

/** Wraps a handler so it only runs for an authenticated caller. */
function protectedRoute(
  handler: (
    request: MockRequest,
    account: NonNullable<ReturnType<typeof authenticate>>,
  ) => MockResponse,
): MockHandler {
  return (request) => {
    const account = authenticate(request);
    if (!account) return UNAUTHORIZED;
    return handler(request, account);
  };
}

/**
 * Mutable copy of the subscription list, so creates, edits and deletes persist
 * for the lifetime of the app session or the test file. `resetMockState()` puts
 * it back, and setup.tsx calls that between tests.
 */
let subscriptionOverrides: Record<string, Subscription[]> = {};
let preferences = { ...mockNotificationPreferences };

// The AI epic (11 §2): who has connected Gmail, what their scans found, trial
// decisions, and which shared-plan payments were reminded today.
let gmailConnected = new Set<string>();
/** Stands in for Google withdrawing the grant (11 §2.8). See `revokeMockGmail`. */
let gmailRevoked = new Set<string>();
let pendingExtractions: Record<string, PendingExtraction[]> = {};
let trialDecisions: Record<string, Trial['decision']> = {};
let remindedPayments = new Set<string>();
let sharedPlans: Record<string, SharedPlanList> = {};

/**
 * Marks a connected account's grant as withdrawn, the way Google can at any
 * time. The real server sets `revoked_at` when a refresh is refused
 * (backend/extraction/service.py); there is no API to ask for it, so a test
 * reaches for this.
 */
export function revokeMockGmail(email: string): void {
  gmailRevoked.add(email);
}

export function resetMockState(): void {
  subscriptionOverrides = {};
  preferences = { ...mockNotificationPreferences };
  resetCreatedSubscriptions();
  gmailConnected = new Set();
  gmailRevoked = new Set();
  pendingExtractions = {};
  trialDecisions = {};
  remindedPayments = new Set();
  sharedPlans = {};
  resetNotificationRules();
  resetCharges();
  resetNotifications();
  family.resetFamilyMock();
}

/** Only Alex has trials and a shared plan, like the seeded demo account. */
const isAlex = (email: string) => email === MOCK_EMAILS.full;

// Shared plans: a copy per account, so Mark paid and New shared plan stick
// for the rest of a test. Cents here stand in for the server's Decimal math.
const toCents = (amount: string) => Math.round(Number(amount) * 100);
const fromCents = (cents: number) => (cents / 100).toFixed(2);

function sharedPlansFor(email: string): SharedPlanList {
  sharedPlans[email] ??= structuredClone(isAlex(email) ? alexSharedPlans : noSharedPlans);
  return sharedPlans[email];
}

/** Redoes the counts and Outstanding, as the server does on every answer. */
function recount(list: SharedPlanList): void {
  let owed = 0;
  for (const plan of list.results) {
    plan.paid_count = plan.participants.filter((p) => p.status === 'paid').length;
    for (const p of plan.participants) {
      if (p.status === 'pending') owed += toCents(p.share.amount);
    }
  }
  list.outstanding = { amount: fromCents(owed), currency: list.display_currency };
}

function findPayment(email: string, planId: string, paymentId: string) {
  const list = sharedPlansFor(email);
  const plan = list.results.find((p) => p.id === planId);
  const person = plan?.participants.find((p) => p.payment_id === paymentId);
  return { list, plan, person };
}

function subscriptionsFor(email: string): Subscription[] {
  return subscriptionOverrides[email] ?? mockAccounts[email]?.subscriptions ?? [];
}

function setSubscriptions(email: string, next: Subscription[]): void {
  subscriptionOverrides[email] = next;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export const routes: Route[] = [
  // --- Epic A: Account Management -----------------------------------------

  {
    method: 'POST',
    pattern: '/auth/register',
    handler: (request) => {
      const { email, password } = (request.body ?? {}) as {
        email?: string;
        password?: string;
      };

      if (!email || !password) {
        return fail(400, 'validation_error', 'Enter an email address and a password.', {
          ...(email ? {} : { email: ['Enter your email address.'] }),
          ...(password ? {} : { password: ['Enter a password.'] }),
        });
      }

      // Password policy, handoff 05 §3 and the API contract: minimum length
      // only (8), with no composition rules.
      if (password.length < 8) {
        return fail(400, 'validation_error', 'Use at least 8 characters.', {
          password: ['Use at least 8 characters.'],
        });
      }

      // 409 is the duplicate-email case the sign-up form must show inline.
      if (mockAccounts[email]) {
        return fail(409, 'duplicate_email', 'An account with this email already exists.');
      }

      // Registration creates an INACTIVE user and emails a link. No tokens yet.
      return ok({ email, verification_sent: true }, 201);
    },
  },

  {
    method: 'POST',
    pattern: '/auth/login',
    handler: (request) => {
      const { email, password } = (request.body ?? {}) as {
        email?: string;
        password?: string;
      };

      // Lockout is checked BEFORE the password (specification section 6), so a
      // locked account reports 423 whether or not the password is right.
      if (email === MOCK_EMAILS.locked) {
        return fail(
          423,
          'account_locked',
          'Too many failed attempts. Try again in 15 minutes.',
        );
      }

      const account = email ? mockAccounts[email] : undefined;

      // One generic message for both unknown email and wrong password, so the
      // endpoint cannot be used to discover which addresses are registered.
      if (!account || password !== MOCK_PASSWORD) {
        return fail(401, 'invalid_credentials', 'Incorrect email or password');
      }

      return ok({
        access: accessTokenFor(account.profile.email),
        refresh: refreshTokenFor(account.profile.email),
      });
    },
  },

  {
    method: 'POST',
    pattern: '/auth/refresh',
    handler: (request) => {
      const { refresh } = (request.body ?? {}) as { refresh?: string };

      if (!refresh?.startsWith('mock-refresh-')) {
        return fail(
          401,
          'token_invalid',
          'Your session has expired. Please log in again.',
        );
      }

      const email = refresh.slice('mock-refresh-'.length);
      if (!mockAccounts[email]) {
        return fail(
          401,
          'token_invalid',
          'Your session has expired. Please log in again.',
        );
      }

      // Refresh rotation: a new refresh token comes back alongside the access one.
      return ok({ access: accessTokenFor(email), refresh: refreshTokenFor(email) });
    },
  },

  {
    method: 'POST',
    pattern: '/auth/verify-email',
    handler: (request) => {
      const { token } = (request.body ?? {}) as { token?: string };

      if (token === 'expired') {
        return fail(400, 'token_expired', 'This link has expired. Request a new one.');
      }
      if (!token) {
        return fail(400, 'token_invalid', 'This link is not valid.');
      }
      return ok({ verified: true });
    },
  },

  {
    method: 'POST',
    pattern: '/auth/resend-verification',
    handler: () => ok({ verification_sent: true }),
  },

  {
    method: 'POST',
    pattern: '/auth/password-reset/request',
    // Always the same answer, registered or not, so the endpoint reveals nothing
    // about which addresses exist (specification section 6).
    handler: () => ok({ sent: true }),
  },

  {
    method: 'POST',
    pattern: '/auth/password-reset/confirm',
    handler: (request) => {
      const { token, password } = (request.body ?? {}) as {
        token?: string;
        password?: string;
      };

      if (token === 'expired' || token === 'used') {
        return fail(400, 'token_expired', 'This link has expired. Request a new one.');
      }
      if (!password || password.length < 8) {
        return fail(400, 'validation_error', 'Use at least 8 characters.', {
          password: ['Use at least 8 characters.'],
        });
      }
      return ok({ reset: true });
    },
  },

  // --- Epic B: Settings and Preferences ------------------------------------

  {
    method: 'GET',
    pattern: '/me',
    handler: protectedRoute((_request, account) => ok(account.profile)),
  },

  {
    method: 'PATCH',
    pattern: '/me',
    handler: protectedRoute((request, account) =>
      ok({ ...account.profile, ...(request.body as object) }),
    ),
  },

  {
    method: 'GET',
    pattern: '/me/settings',
    handler: protectedRoute((_request, account) => ok(account.settings)),
  },

  {
    method: 'PATCH',
    pattern: '/me/settings',
    handler: protectedRoute((request, account) => {
      const patch = (request.body ?? {}) as { currency?: string };

      // A currency with no stored rate must not be selectable (US-4). The server
      // rejects it rather than trusting the client to have filtered the list.
      if (patch.currency) {
        const option = mockCurrencies.find((c) => c.code === patch.currency);
        if (!option) {
          return fail(
            400,
            'currency_unsupported',
            `SubTrak does not support ${patch.currency} as a display currency.`,
            { currency: ['Choose a currency from the list.'] },
          );
        }
        if (!option.rate_available) {
          return fail(
            400,
            'rate_unavailable',
            `No exchange rate for ${patch.currency} yet. Try again later.`,
            { currency: ['No exchange rate available.'] },
          );
        }
      }

      const next = { ...account.settings, ...patch };
      if (patch.currency) next.currency = patch.currency;
      return ok(next);
    }),
  },

  // Change password, export and delete account (09 §6), with the real server's
  // answers: a wrong password is a 400, never a 401.
  {
    method: 'POST',
    pattern: '/me/password',
    handler: protectedRoute((request, account) => {
      const { current_password: current, new_password: next = '' } = (request.body ??
        {}) as { current_password?: string; new_password?: string };
      if (next.length < 8) {
        const message = 'Use at least 8 characters.';
        return fail(400, 'validation_error', message, { new_password: [message] });
      }
      if (current !== MOCK_PASSWORD) return wrongPassword('current_password');
      const { email } = account.profile;
      return ok({ access: accessTokenFor(email), refresh: refreshTokenFor(email) });
    }),
  },

  {
    method: 'GET',
    pattern: '/me/export',
    handler: protectedRoute((request, account) =>
      ok(
        request.query.type === 'json'
          ? {
              filename: 'subtrak-export-2026-10-01.json',
              mime_type: 'application/json',
              content: JSON.stringify({ profile: { email: account.profile.email } }),
            }
          : {
              filename: 'subtrak-export-2026-10-01.csv',
              mime_type: 'text/csv',
              content: 'name,status,price,currency\r\nNetflix,active,15.49,USD\r\n',
            },
      ),
    ),
  },

  {
    method: 'POST',
    pattern: '/me/delete',
    handler: protectedRoute((request) =>
      (request.body as { password?: string } | null)?.password === MOCK_PASSWORD
        ? { status: 204, body: null }
        : wrongPassword('password'),
    ),
  },

  // Notification Rules (09 §5), as the real server does it; see
  // notificationRulesFixtures.ts.
  {
    method: 'GET',
    pattern: '/me/notification-rules',
    handler: protectedRoute((_request, account) =>
      ok(notificationRulesFor(account.profile.email)),
    ),
  },

  {
    method: 'PATCH',
    pattern: '/me/notification-rules',
    handler: protectedRoute((request, account) => {
      const result = updateMockNotificationRules(account.profile.email, request.body);
      if (result.error) {
        const { code, message, fields } = result.error;
        return fail(400, code, message, fields);
      }
      return ok(result.rules);
    }),
  },

  {
    method: 'GET',
    pattern: '/me/notification-preferences',
    handler: protectedRoute(() => ok(preferences)),
  },

  {
    method: 'PUT',
    pattern: '/me/notification-preferences',
    handler: protectedRoute((request) => {
      preferences = { ...preferences, ...(request.body as object) };
      return ok(preferences);
    }),
  },

  {
    method: 'GET',
    pattern: '/timezones',
    handler: protectedRoute(() =>
      ok({ regions: MOCK_TIME_ZONE_REGIONS, results: mockTimeZones }),
    ),
  },

  {
    method: 'GET',
    pattern: '/currencies',
    handler: protectedRoute(() =>
      ok({ provider: MOCK_RATES_PROVIDER, results: mockCurrencies }),
    ),
  },

  // --- Epic C: Dashboard and Expense Tracking ------------------------------

  {
    method: 'GET',
    pattern: '/dashboard',
    handler: protectedRoute((_request, account) => ok(account.dashboard)),
  },

  {
    method: 'GET',
    pattern: '/dashboard/category-breakdown',
    handler: protectedRoute((_request, account) =>
      ok({
        currency: account.dashboard.currency,
        rows: account.dashboard.category_breakdown,
      }),
    ),
  },

  {
    method: 'GET',
    pattern: '/analytics',
    handler: protectedRoute((_request, account) => ok(account.analytics)),
  },

  // The /analytics endpoints of the frozen contract (04 §5) that Home reads.
  // Canonical seed figures; see contractFixtures.ts.
  {
    method: 'GET',
    pattern: '/analytics/summary',
    // `currency` previews the totals in another display currency without
    // saving it (09 §3); without it, the saved one is used.
    handler: protectedRoute((request, account) =>
      ok(
        request.query.currency
          ? summaryIn(account.profile.email, String(request.query.currency))
          : contractHomeFor(account.profile.email).summary,
      ),
    ),
  },

  {
    method: 'GET',
    pattern: '/analytics/spend-over-time',
    // The last `months` months (default 12), like the real endpoint.
    handler: protectedRoute((request, account) =>
      ok(spendFor(account.profile.email, Number(request.query.months ?? 12))),
    ),
  },

  {
    method: 'GET',
    pattern: '/analytics/insight',
    handler: protectedRoute((_request, account) => ok(insightFor(account.profile.email))),
  },

  {
    method: 'GET',
    pattern: '/analytics/price-changes',
    handler: protectedRoute((_request, account) =>
      ok(contractHomeFor(account.profile.email).urgent),
    ),
  },

  // Charges (US-19): "Was the charge different?"; see chargeFixtures.ts.
  // --- Epic E: devices and the in-app inbox (US-13) -------------------------

  {
    method: 'POST',
    pattern: '/devices',
    handler: protectedRoute((request, account) => {
      const body = (request.body ?? {}) as { token?: unknown; platform?: unknown };
      if (typeof body.token !== 'string' || body.token.length === 0) {
        return fail(400, 'validation_error', 'Check the highlighted fields.', {
          token: ['This field is required.'],
        });
      }
      if (body.platform !== 'ios' && body.platform !== 'android') {
        return fail(400, 'validation_error', 'Check the highlighted fields.', {
          platform: ['"' + String(body.platform) + '" is not a valid choice.'],
        });
      }
      return ok(registerMockDevice(account.profile.email, body.token, body.platform));
    }),
  },

  {
    method: 'DELETE',
    pattern: '/devices/:id',
    handler: protectedRoute((request, account) =>
      deleteMockDevice(account.profile.email, request.params.id ?? '')
        ? { status: 204, body: null }
        : fail(404, 'not_found', 'Not found.'),
    ),
  },

  {
    method: 'GET',
    pattern: '/notifications',
    handler: protectedRoute((_request, account) => ok(inboxFor(account.profile.email))),
  },

  {
    method: 'POST',
    pattern: '/notifications/:id/read',
    handler: protectedRoute((request, account) =>
      markMockRead(account.profile.email, request.params.id ?? '')
        ? { status: 204, body: null }
        : fail(404, 'not_found', 'Not found.'),
    ),
  },

  {
    method: 'GET',
    pattern: '/charges',
    handler: protectedRoute((_request, account) =>
      ok(unconfirmedChargesFor(account.profile.email)),
    ),
  },

  {
    method: 'POST',
    pattern: '/charges/:id/confirm',
    handler: protectedRoute((request, account) => {
      const result = confirmMockCharge(
        account.profile.email,
        request.params.id ?? '',
        request.body,
      );
      if (result.status === 200) return ok(result.charge);
      const fields = result.field ? { [result.field]: [result.message] } : undefined;
      return fail(result.status, result.code, result.message, fields);
    }),
  },

  {
    method: 'GET',
    pattern: '/analytics/upcoming',
    // A start/end range inside one month is the Calendar's month (11 §1); a
    // longer one is Billing history's past year (US-15), built from the
    // subscription store; `days` is Home's window.
    handler: protectedRoute((request, account) => {
      const { start, end } = request.query;
      if (start && end && start.slice(0, 7) !== end.slice(0, 7)) {
        return ok(upcomingRangeFor(account.profile.email, start, end));
      }
      return start
        ? ok(upcomingMonthFor(account.profile.email, start))
        : ok(contractHomeFor(account.profile.email).upcoming);
    }),
  },

  {
    method: 'GET',
    pattern: '/subscriptions',
    // Frozen contract shape (04 §5), same store as POST and GET :id.
    handler: protectedRoute((request, account) =>
      ok(subscriptionListFor(account.profile.email, request.query)),
    ),
  },

  {
    method: 'POST',
    pattern: '/subscriptions',
    // Frozen contract shape (04 §5); see subscriptionFixtures.ts.
    handler: protectedRoute((request, account) => {
      const result = createMockSubscriptionWithKey(
        account.profile.email,
        request.body,
        request.headers['idempotency-key'],
      );
      if (result.error) {
        const { status = 400, code, message, fields } = result.error;
        return fail(status, code, message, fields);
      }
      return ok(result.detail, 201);
    }),
  },

  {
    method: 'GET',
    pattern: '/subscriptions/:id',
    // Frozen contract shape (04 §5); see subscriptionFixtures.ts.
    handler: protectedRoute((request, account) => {
      const found = subscriptionDetailFor(account.profile.email, request.params.id ?? '');

      // 404 rather than 403 for someone else's record, so ids cannot be probed
      // (specification section 5).
      if (!found) return fail(404, 'not_found', 'This subscription could not be found.');
      return ok(found);
    }),
  },

  {
    method: 'PATCH',
    pattern: '/subscriptions/:id',
    // Frozen contract shape (04 §5), same store as the other routes; writes history.
    handler: protectedRoute((request, account) => {
      const result = updateMockSubscription(
        account.profile.email,
        request.params.id ?? '',
        request.body,
      );
      if (!result) return fail(404, 'not_found', 'This subscription could not be found.');
      if (result.error) {
        return fail(400, result.error.code, result.error.message, result.error.fields);
      }
      return ok(result.detail);
    }),
  },

  {
    method: 'POST',
    pattern: '/subscriptions/:id/cancel',
    // Same store as the other routes; 409 when it already was cancelled (like the server).
    handler: protectedRoute((request, account) => {
      const result = cancelMockSubscription(
        account.profile.email,
        request.params.id ?? '',
      );
      if (!result) return fail(404, 'not_found', 'This subscription could not be found.');
      if (result.error) return fail(409, result.error.code, result.error.message);
      return ok(result.detail);
    }),
  },

  {
    method: 'POST',
    pattern: '/subscriptions/:id/restore',
    // Undo for a delete; 404 for an id that isn't this account's (like the server).
    handler: protectedRoute((request, account) => {
      const restored = restoreMockSubscription(
        account.profile.email,
        request.params.id ?? '',
      );
      if (!restored)
        return fail(404, 'not_found', 'This subscription could not be found.');
      return ok(restored);
    }),
  },

  {
    method: 'DELETE',
    pattern: '/subscriptions/:id',
    handler: protectedRoute((request, account) => {
      // Contract store first (seed details and anything added); see subscriptionFixtures.ts.
      if (deleteMockSubscription(account.profile.email, request.params.id ?? '')) {
        return { status: 204, body: null };
      }

      // Pre-contract ids (e.g. sub_netflix in client.test.ts) still use the old list.
      const list = subscriptionsFor(account.profile.email);
      if (!list.some((s) => s.id === request.params.id)) {
        return fail(404, 'not_found', 'This subscription could not be found.');
      }

      // Soft delete: the record leaves the list, and billing history would
      // survive on the server (US-7).
      setSubscriptions(
        account.profile.email,
        list.filter((s) => s.id !== request.params.id),
      );
      return { status: 204, body: null };
    }),
  },

  // --- Epic D/E: Gmail, extraction review, Trial Shield, shared plans (11 §2) --

  {
    method: 'POST',
    pattern: '/integrations/gmail/connect',
    handler: protectedRoute((request, account) => {
      const { code } = (request.body ?? {}) as { code?: string };
      // Any code but the mock one is what Google's "denied" looks like here.
      if (code !== 'mock-gmail-code') {
        return fail(400, 'gmail_denied', 'Access was denied or timed out.');
      }
      gmailConnected.add(account.profile.email);
      gmailRevoked.delete(account.profile.email);
      return ok({
        provider: 'gmail',
        email: account.profile.email,
        connected_at: '2026-10-01T09:00:00Z',
      });
    }),
  },
  {
    method: 'GET',
    pattern: '/integrations/gmail',
    handler: protectedRoute((_request, account) => {
      const email = account.profile.email;
      // `gmailRevoked` stands in for Google withdrawing the grant (11 §2.8):
      // a test adds to it to get the Reconnect state.
      if (gmailRevoked.has(email)) {
        return ok({
          connected: false,
          needs_reconnect: true,
          email,
          connected_at: '2026-10-01T09:00:00Z',
        });
      }
      return gmailConnected.has(email)
        ? ok({
            connected: true,
            needs_reconnect: false,
            email,
            connected_at: '2026-10-01T09:00:00Z',
          })
        : ok({
            connected: false,
            needs_reconnect: false,
            email: null,
            connected_at: null,
          });
    }),
  },
  {
    method: 'DELETE',
    pattern: '/integrations/gmail',
    handler: protectedRoute((_request, account) => {
      gmailConnected.delete(account.profile.email);
      // Disconnecting is the user's own choice, so the row goes back to
      // Connect rather than nagging them to reconnect.
      gmailRevoked.delete(account.profile.email);
      pendingExtractions[account.profile.email] = [];
      return ok(null, 204);
    }),
  },
  {
    method: 'POST',
    pattern: '/extractions/scan',
    handler: protectedRoute((_request, account) => {
      const email = account.profile.email;
      if (!gmailConnected.has(email)) {
        return fail(409, 'gmail_not_connected', 'Connect Gmail first.');
      }
      // Alex's inbox has two; everyone else's has none (the "nothing found" state).
      pendingExtractions[email] = isAlex(email) ? [...mockScanResults] : [];
      return ok({ status: 'scanning' }, 202);
    }),
  },
  {
    method: 'GET',
    pattern: '/extractions/pending',
    handler: protectedRoute((_request, account) =>
      ok({ scanning: false, results: pendingExtractions[account.profile.email] ?? [] }),
    ),
  },
  {
    method: 'POST',
    pattern: '/extractions/:id/confirm',
    handler: protectedRoute((request, account) => {
      const email = account.profile.email;
      const list = pendingExtractions[email] ?? [];
      if (!list.some((row) => row.id === request.params.id)) {
        return fail(404, 'not_found', 'Not found.');
      }
      const result = createMockSubscription(email, request.body);
      if (result.error) {
        const { status = 400, code, message, fields } = result.error;
        return fail(status, code, message, fields);
      }
      pendingExtractions[email] = list.filter((row) => row.id !== request.params.id);
      return ok(result.detail, 201);
    }),
  },
  {
    method: 'DELETE',
    pattern: '/extractions/:id',
    handler: protectedRoute((request, account) => {
      const email = account.profile.email;
      const list = pendingExtractions[email] ?? [];
      if (!list.some((row) => row.id === request.params.id)) {
        return fail(404, 'not_found', 'Not found.');
      }
      pendingExtractions[email] = list.filter((row) => row.id !== request.params.id);
      return ok(null, 204);
    }),
  },
  {
    method: 'GET',
    pattern: '/trials',
    handler: protectedRoute((_request, account) => {
      if (!isAlex(account.profile.email)) return ok(noTrials);
      const results = alexTrials.results.map((trial) => {
        const decision = trialDecisions[trial.subscription_id] ?? trial.decision;
        return { ...trial, decision, at_risk: trial.at_risk && decision !== 'keep' };
      });
      // Hulu is the only trial inside the window, so keeping it empties the card.
      const anyAtRisk = results.some((trial) => trial.at_risk);
      return ok({
        ...alexTrials,
        at_risk: anyAtRisk ? alexTrials.at_risk : noTrials.at_risk,
        results,
      });
    }),
  },
  {
    method: 'POST',
    pattern: '/trials/:id/decision',
    handler: protectedRoute((request, account) => {
      const trial = isAlex(account.profile.email)
        ? alexTrials.results.find((t) => t.subscription_id === request.params.id)
        : undefined;
      if (!trial) return fail(404, 'not_found', 'Not found.');
      const { decision } = (request.body ?? {}) as { decision?: Trial['decision'] };
      if (decision !== 'keep' && decision !== 'remind' && decision !== 'none') {
        return fail(400, 'validation_error', 'Choose keep or remind.', {
          decision: ['Choose keep or remind.'],
        });
      }
      trialDecisions[trial.subscription_id] = decision;
      return ok({ ...trial, decision, at_risk: trial.at_risk && decision !== 'keep' });
    }),
  },
  {
    method: 'GET',
    pattern: '/shared-plans',
    handler: protectedRoute((_request, account) =>
      ok(sharedPlansFor(account.profile.email)),
    ),
  },
  {
    method: 'POST',
    pattern: '/shared-plans',
    handler: protectedRoute((request, account) => {
      const email = account.profile.email;
      const { subscription_id, participants = [] } = (request.body ?? {}) as {
        subscription_id?: string;
        participants?: { display_name: string; email: string | null }[];
      };
      const list = sharedPlansFor(email);
      if (list.results.some((p) => p.subscription_id === subscription_id)) {
        return fail(409, 'already_shared', 'This subscription is already shared.');
      }
      const sub = subscriptionDetailFor(email, subscription_id ?? '');
      if (!sub || sub.billing_price === null) return fail(404, 'not_found', 'Not found.');
      const currency = sub.billing_currency;
      // Equal split, owner first takes the extra cents (largest remainder).
      const people = [
        { display_name: account.profile.name ?? email, email },
        ...participants,
      ];
      const total = toCents(sub.billing_price);
      const base = Math.floor(total / people.length);
      const extra = total - base * people.length;
      const rows: Participant[] = people.map((person, i) => ({
        id: `part-${sub.id}-${i}`,
        payment_id: `pay-${sub.id}-${i}`,
        display_name: person.display_name,
        email: person.email,
        position: i,
        is_owner: i === 0,
        share: { amount: fromCents(base + (i < extra ? 1 : 0)), currency },
        status: i === 0 ? 'paid' : 'pending',
        paid_at: i === 0 ? '2026-10-01T00:00:00Z' : null,
        last_reminded_at: null,
      }));
      const template = alexSharedPlans.results[0]!;
      const plan: SharedPlan = {
        ...template,
        id: `plan-${sub.id}`,
        subscription_id: sub.id,
        name: sub.name,
        service_mark: sub.service_mark,
        price: { amount: sub.billing_price, currency },
        participant_count: rows.length,
        paid_count: 1,
        your_share: rows[0]!.share,
        participants: rows,
      };
      list.results.push(plan);
      recount(list);
      return ok(plan, 201);
    }),
  },
  {
    method: 'POST',
    pattern: '/shared-plans/:planId/payments/:paymentId/remind',
    handler: protectedRoute((request, account) => {
      const { plan, person } = findPayment(
        account.profile.email,
        request.params.planId ?? '',
        request.params.paymentId ?? '',
      );
      if (!plan || !person) return fail(404, 'not_found', 'Not found.');
      if (person.status === 'paid') {
        return fail(409, 'already_paid', 'They have already paid.');
      }
      if (remindedPayments.has(person.payment_id)) {
        return fail(429, 'throttled', 'You can remind them again tomorrow.');
      }
      remindedPayments.add(person.payment_id);
      return ok({
        payment_id: person.payment_id,
        channel: person.email ? 'email' : 'share_sheet',
        message: `Hi ${person.display_name}, your share of ${plan.name} for October is $${person.share.amount}.`,
        last_reminded_at: '2026-10-01T09:00:00Z',
        next_reminder_available_at: '2026-10-02T09:00:00Z',
      });
    }),
  },
  {
    method: 'POST',
    pattern: '/shared-plans/:planId/payments/:paymentId/paid',
    handler: protectedRoute((request, account) => {
      const { list, plan, person } = findPayment(
        account.profile.email,
        request.params.planId ?? '',
        request.params.paymentId ?? '',
      );
      if (!plan || !person) return fail(404, 'not_found', 'Not found.');
      if (person.is_owner) {
        return fail(409, 'owner_share', 'Your own share is always paid.');
      }
      const { paid } = (request.body ?? {}) as { paid?: unknown };
      if (typeof paid !== 'boolean') {
        return fail(400, 'validation_error', 'Say whether they paid.', {
          paid: ['Must be true or false.'],
        });
      }
      person.status = paid ? 'paid' : 'pending';
      person.paid_at = paid ? '2026-10-01T09:00:00Z' : null;
      recount(list);
      return ok(plan);
    }),
  },

  // --- Family (handoff 10; see familyMock.ts) ---------------------------------

  {
    method: 'GET',
    pattern: '/family',
    handler: protectedRoute((_request, account) =>
      family.getFamily(account.profile.email),
    ),
  },
  {
    method: 'POST',
    pattern: '/family',
    handler: protectedRoute((request, account) =>
      family.createFamily(
        account.profile.email,
        ((request.body ?? {}) as { name?: string }).name ?? '',
        account.profile.name ?? account.profile.email,
      ),
    ),
  },
  {
    method: 'GET',
    pattern: '/family/members/:id',
    handler: protectedRoute((request, account) =>
      family.getMember(account.profile.email, request.params.id ?? ''),
    ),
  },
  {
    method: 'PATCH',
    pattern: '/family/members/:id',
    handler: protectedRoute((request, account) =>
      family.updateMember(account.profile.email, request.params.id ?? '', request.body),
    ),
  },
  {
    method: 'DELETE',
    pattern: '/family/members/:id',
    handler: protectedRoute((request, account) =>
      family.removeMember(account.profile.email, request.params.id ?? ''),
    ),
  },
  {
    method: 'POST',
    pattern: '/family/invitations',
    handler: protectedRoute((request, account) =>
      family.invite(account.profile.email, request.body),
    ),
  },
  {
    method: 'POST',
    pattern: '/family/invitations/:id/resend',
    handler: protectedRoute((request, account) =>
      family.resend(account.profile.email, request.params.id ?? ''),
    ),
  },
  {
    method: 'DELETE',
    pattern: '/family/invitations/:id',
    handler: protectedRoute((request, account) =>
      family.revoke(account.profile.email, request.params.id ?? ''),
    ),
  },
  {
    method: 'POST',
    pattern: '/invitations/preview',
    handler: protectedRoute((request, account) =>
      family.preview(account.profile.email, request.body),
    ),
  },
  {
    method: 'POST',
    pattern: '/invitations/accept',
    handler: protectedRoute((request, account) =>
      family.accept(
        account.profile.email,
        request.body,
        account.profile.name ?? account.profile.email,
      ),
    ),
  },

  // --- Operations -----------------------------------------------------------

  {
    method: 'GET',
    pattern: '/health',
    handler: () => ok({ status: 'ok', mocked: true }),
  },

  /**
   * Deliberate failure endpoints, so a screen's error, throttle and outage states
   * are reachable in the running app and not only in tests.
   */
  {
    method: 'GET',
    pattern: '/__mock__/throttled',
    handler: () => fail(429, 'throttled', 'Too many requests. Try again in a moment.'),
  },
  {
    method: 'GET',
    pattern: '/__mock__/server-error',
    handler: () => fail(503, 'server_error', 'SubTrak is temporarily unavailable.'),
  },
];

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

/**
 * Matches a concrete path against a `:param` pattern.
 * Returns the captured parameters, or null when the pattern does not apply.
 */
function matchPattern(pattern: string, path: string): Record<string, string> | null {
  const patternParts = pattern.split('/').filter(Boolean);
  const pathParts = path.split('/').filter(Boolean);

  if (patternParts.length !== pathParts.length) return null;

  const params: Record<string, string> = {};

  for (let i = 0; i < patternParts.length; i += 1) {
    const expected = patternParts[i]!;
    const actual = pathParts[i]!;

    if (expected.startsWith(':')) {
      params[expected.slice(1)] = decodeURIComponent(actual);
    } else if (expected !== actual) {
      return null;
    }
  }

  return params;
}

/**
 * Finds the handler for a method and path.
 *
 * Routes are tried in declaration order, so a literal pattern such as
 * `/subscriptions` is matched before `/subscriptions/:id` could ever shadow it.
 */
export function resolveRoute(
  method: string,
  path: string,
): { handler: MockHandler; params: Record<string, string> } | null {
  const upper = method.toUpperCase();

  for (const route of routes) {
    if (route.method !== upper) continue;
    const params = matchPattern(route.pattern, path);
    if (params) return { handler: route.handler, params };
  }

  return null;
}

/**
 * Runs the table for one request. This is the single entry point both consumers
 * call: MSW in Jest, and the mock transport in src/api/client.ts.
 *
 * An unmatched route returns 404 with the standard envelope rather than throwing,
 * so a typo in an endpoint path surfaces as a visible "not found" in the app
 * instead of an unhandled rejection.
 */
export function handleMockRequest(input: {
  method: string;
  path: string;
  query?: Record<string, string>;
  body?: unknown;
  headers?: Record<string, string>;
}): MockResponse {
  const match = resolveRoute(input.method, input.path);

  if (!match) {
    return fail(404, 'not_found', `No mock route for ${input.method} ${input.path}`);
  }

  return match.handler({
    method: input.method.toUpperCase(),
    path: input.path,
    params: match.params,
    query: input.query ?? {},
    body: input.body ?? null,
    headers: input.headers ?? {},
  });
}

/** Re-exported so tests can sign in without duplicating the token convention. */
export const mockTokens = {
  accessFor: accessTokenFor,
  refreshFor: refreshTokenFor,
  /** A valid access token for the full-featured account. */
  default: accessTokenFor(defaultAccount.profile.email),
};
