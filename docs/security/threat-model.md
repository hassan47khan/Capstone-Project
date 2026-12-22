# SubTrak threat model (Sprint 4, #78)

A lightweight STRIDE pass over the four places SubTrak can hurt someone: sign-in and sessions,
access to a user's Gmail, the AI that reads those emails, and the line between one person's data and
their family's or a shared plan's. For each one: what could go wrong, what stops it today (with the
file that does it), and what we accepted. Checked against `main` on 2026-12-02, plus the
prompt-injection fix in #216.

Spec section 11 (*Security and Privacy*) is the design this checks against. Where the build differs
from the spec, it says so.

## What we're protecting

| Asset | Why it matters |
| --- | --- |
| Account credentials and sessions | Whoever holds them sees everything below |
| The subscription list | Service names reveal health, dating, money trouble or a job hunt |
| Gmail access (refresh token) | Read access to a whole inbox, far more than SubTrak needs to keep |
| Email snippets during review | Third-party text, possibly personal, held for up to 24 hours |
| Family and shared-plan data | Other people's subscriptions and emails |
| Secrets (Django key, Fernet key, Anthropic key, Render hooks) | Forge tokens, decrypt Gmail tokens, spend money |

## Trust boundaries

```
Phone (Expo app, refresh token in SecureStore)
   │  HTTPS, Bearer JWT
   ▼
Render: Django/DRF API ──── Celery worker + Redis (private network)
   │            │                 │
   ▼            ▼                 ▼
MongoDB Atlas   Google (OAuth,    Anthropic (Claude Haiku),
                Gmail read-only)  Expo push, Resend email
```

Everything that crosses a line is untrusted on the far side: the app trusts nothing it didn't get
from the API, the API trusts nothing the app sends, and **email content is untrusted all the way
through**, including what the model says about it.

## 1. Auth and JWT sessions

| STRIDE | Threat | Control today | Where |
| --- | --- | --- | --- |
| Spoofing | Password guessing / credential stuffing | 5 failures in 10 minutes locks that email for 15 minutes; per-IP (30/min) and per-email (10/min) throttles on login, register and resends | `accounts/auth.py`, `accounts/throttles.py`, `config/settings.py` |
| Spoofing | Account enumeration | Same message for a wrong password and an unknown email; the lockout is per email, so unknown emails lock too; reset and resend always answer the same | `accounts/auth.py` |
| Spoofing | Forged JWT | HS256 signed with `DJANGO_SECRET_KEY`; settings refuse to start without one, so there is no fallback key in the repo | `config/settings.py` |
| Tampering / EoP | Stolen access token | 15-minute access tokens; every token carries `tv`, checked against `users.token_version` | `accounts/authentication.py` |
| Tampering / EoP | Stolen or replayed refresh token | 7-day refresh tokens rotate on every use; a used or logged-out one is revoked by `jti`; a password reset bumps `token_version`, which ends every session | `accounts/tokens.py` |
| Info disclosure | Token read off the phone | Refresh token only in `expo-secure-store` (Keychain / EncryptedSharedPreferences), never AsyncStorage; access token only in memory | `mobile/src/session/tokenStore.ts` |
| Info disclosure | Tokens or emails in logs | Log lines carry the path and request id, never headers, query strings, bodies or emails; httpx URL logging is off | `core/request_id.py`, `core/tests/test_deploy.py` |
| DoS | Lockout used to lock a victim out | Accepted: 15 minutes, and password reset still works while locked | |

**Spec difference:** spec 11 says Argon2. The build uses Django's default PBKDF2-SHA256 hasher. It is
still a slow, salted hash and nothing stores a password in plain text; we left it because switching
needs a new dependency and a rehash on login, for little gain at this size.

## 2. Gmail access (read-only OAuth)

| STRIDE | Threat | Control today | Where |
| --- | --- | --- | --- |
| EoP | App asks for more than it needs | One scope, `gmail.readonly`, the narrowest that can search. No send, no modify, no delete. Outlook is hidden for the MVP | `extraction/gmail.py` |
| Spoofing | OAuth code stolen or redirected | PKCE (`code_verifier`), `state` checked by the app, and the server only accepts redirect URIs on the `GOOGLE_OAUTH_REDIRECT_URIS` allowlist (empty list allows nothing) | `extraction/gmail.py`, `core/links.py` |
| Info disclosure | Database leak exposes inbox access | Refresh tokens are Fernet-encrypted at rest; access tokens are never stored | `extraction/crypto.py`, `extraction/models.py` |
| Info disclosure | Email bodies kept | Bodies are never stored. The ≤300-character snippet the review screen quotes lives on a pending extraction with a 24-hour TTL index and is deleted sooner on confirm or discard. Afterwards only the fields and a per-user salted SHA-256 of the message id remain | `extraction/reviews.py` |
| Repudiation / cleanup | User wants out | Disconnect revokes the token at Google and deletes every pending extraction | `extraction/service.py` |

**Accepted:** while the Google project is in Testing mode, refresh tokens lapse after 7 days, so a
user reconnects weekly. That's a usability cost, not a security one.

## 3. AI extraction inputs

Anyone can email a SubTrak user, so the model's input is attacker-controlled.

| STRIDE | Threat | Control today | Where |
| --- | --- | --- | --- |
| Tampering | Prompt injection makes the model invent or change values | The model has no tools and no write access; output is schema-checked; every value is grounded in the email text and anything it can't find is blanked and flagged; confidence comes from those checks, not from the model | `extraction/pipeline.py` |
| Tampering | Hidden text (CSS-hidden HTML, plain part the user never sees) carries a fake receipt | Fixed in #205 (PR #216): the model only reads what the user can see; disagreeing plain/HTML parts, hidden amounts and text aimed at an AI flag every field | `extraction/gmail.py`, `docs/ai/prompt-injection.md` |
| Spoofing | Email pretends to be Netflix | A known service's values only go green when the From domain is that service's own | `extraction/pipeline.py` (`SERVICE_DOMAINS`) |
| EoP | Extraction writes data by itself | Nothing auto-creates. Only "Confirm and track" writes a subscription, after the user has seen every field | `extraction/reviews.py` |
| DoS / cost | Flooding scans to run up the API bill | Per-user daily cap (`EXTRACTION_DAILY_CAP`, 30), a kill switch (`EXTRACTION_ENABLED`), a circuit breaker on provider errors, and the cheapest model (Claude Haiku). Live eval runs are capped at $0.50 and only Christian can start one | `extraction/circuit.py`, `config/settings.py`, `.github/workflows/pipeline.yml` |
| Info disclosure | Email text sent to a third party | Only the visible text of matching receipts goes to Anthropic's API, which doesn't train on API data by default. The Connect screen says access is read-only and limited to receipts, and names Anthropic before anything is sent | `features/extraction/ConnectEmailScreen.tsx` |

**Accepted:** a forged From header still passes the domain check, because we don't read Gmail's
SPF/DMARC result yet. CSS hiding beyond inline styles and simple class rules isn't detected. Both are
limited by the confirm step: the worst case is a wrong value the user is asked to check.

## 4. Family and shared-plan data boundary

| STRIDE | Threat | Control today | Where |
| --- | --- | --- | --- |
| Info disclosure | Reading someone else's subscriptions (IDOR) | Every queryset is scoped to the signed-in user; another user's object answers 404, not 403. Cross-user tests on every route | `subscriptions/views.py`, `*/tests` |
| Info disclosure | Family sees a sensitive subscription | Option A: a private subscription still counts in totals, but everyone else (admins too) sees only its amount as "Private subscription", with no name, mark, category or date | `family/service.py` |
| EoP | Member or viewer acts like an admin | Roles and per-member permissions are checked by the API on every subscription write, not just hidden in the UI; last-admin guards | `family/permissions.py` |
| EoP | Totals visible without permission | Others' totals and the family total need `can_view_family_total` | `family/service.py` |
| Info disclosure | Shared-plan participant emails misused | Stored only on the plan, used only for the invite and reminders, gone when the participant is removed; reminder emails at most once a day per payment | `subscriptions/sharing.py` |
| Spoofing | Invitation link reused | Invitations expire after 7 days, can be revoked, and respect the seat limit | `family/invitations.py` |

**Closed follow-up (10 §2):** a member who is demoted no longer keeps Remind and Mark paid, and can't
move a price by confirming a charge at a different amount. Both check `require_edit`, like every other
subscription write.

## 5. Platform checks from the card

| Item | Result |
| --- | --- |
| Rate limiting and lockout on login (US-2) | In place, see section 1 |
| Token expiry and refresh | In place, see section 1 |
| Input validation | DRF serializers on every write: length limits, Decimal prices (`max_digits=10`, 2 places), choice fields, and one error shape. Only the ORM touches MongoDB, with no raw `$where` or user-built filters |
| Secrets handling | No secret in the repo; `.env` is gitignored; gitleaks scans the full history on every run; CI secrets live in GitHub Secrets, the Anthropic key only in the `llm-eval` environment; settings refuse to start without `DJANGO_SECRET_KEY` |
| CORS | Not enabled, on purpose: the only client is the mobile app, which doesn't use CORS. With no CORS headers, a browser on another site can't read API responses |
| Allowed hosts | Only `DJANGO_ALLOWED_HOSTS` plus Render's own hostname |
| Transport | On Render: HTTPS redirect, secure cookies, HSTS for a year (health check exempt). `check --deploy` passes in a test |
| Django admin | **Fixed in this PR:** the admin login has no lockout, so its path is now configurable with `DJANGO_ADMIN_PATH` (default `admin/`). A deploy should set something nobody would guess. Staff-only, as before |

## 6. Dependency audit (2026-12-02)

**Python (`pip-audit -r requirements.txt -r requirements-dev.txt`):** no known vulnerabilities. CI's
Audit job runs it on every push.

**npm (`npm audit` in `mobile/`):** 31 advisories before, 29 after (27 moderate, 2 high, 0
critical).

| Package | Severity | What we did |
| --- | --- | --- |
| `cross-spawn` 7.0.6 | critical (command injection on Windows with batch files) | **Fixed:** 7.1.2 |
| `ws` 7.5.13 / 8.22.0 | high (memory DoS from pong replies) | **Fixed:** 7.5.14 / 8.23.1 |
| `zod` 3.25.76 via `@expo/cli` 58.1.16 | high (memory DoS on oversized collections) | **Accepted.** Fixed in `@expo/cli` 58.1.18+, which comes with the next Expo SDK 58 patch. Taking it now pulls a second Metro and Babel tree into the lockfile a week before the demo. `@expo/cli` is the dev server; it never ships in the app |
| 27 moderate (`minimatch`, `glob`, `terser`, `node-forge`, …) | moderate | **Accepted.** All are build or dev-server tooling. Clearing them needs `npm audit fix --force`, which upgrades Expo a major version |

Both fixes only change `mobile/package-lock.json` (12 lines each way); `package.json` is untouched.

## 7. Accepted risks, in one list

1. `zod` / `@expo/cli` high advisory and 27 moderate npm advisories in dev tooling (section 6).
2. Forged From headers and unusual CSS hiding in extraction (section 3), bounded by the confirm step.
3. PBKDF2 instead of Argon2 (section 1).
4. A lockout can keep a real user out for 15 minutes (section 1).
5. Push notifications show the subscription name on the lock screen unless the user turns on "Hide
   Names in Push" (Notification Rules). It is off by default.
6. No device-level E2E or penetration test; everything above is checked by unit and integration
   tests and code review (see `docs/qa/test-coverage.md`).
7. The per-IP login limit trusts `CF-Connecting-IP` on Render (`CLIENT_IP_HEADER`). It holds only
   while every request passes through Render's proxy. The per-account lockout doesn't depend on it.
8. Deleting an account leaves two things: the name someone else typed for them on that person's own
   shared plan (the email address is removed), and any database backup until it expires.
9. The JSON export is as sensitive as the account. It needs a signed-in session, is written only to
   the app's private cache, and is removed at the next export, sign-in or sign-out.
