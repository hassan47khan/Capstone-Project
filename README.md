# SubTrak

A privacy-first mobile app for tracking recurring subscriptions. Users log their own charges — the
app never asks for bank or card credentials — and see what they spend, what renews next, and what a
plan costs once a trial converts.

Capstone project, CSC 325.

## Group Members

| Member | Role |
| --- | --- |
| Hassan Khan | Project Manager; Scrum Master (Sprint 0) |
| Christian Pivaral | Scrum Master (current); DevOps |
| Ankit Dhakal | Product Owner |
| Ahmed Rafi | DevOps |

**Who built what** (handoff specs in [`docs/handoff/`](docs/handoff/), one owner each):

| Member | Built |
| --- | --- |
| Hassan | Design tokens, component library and navigation (`01`–`03`), the generated API client, the backend's outside services (Resend email, Celery and Redis, exchange rates, reminders and Expo push, the Gmail and extraction pipeline, Render deployment), the Android EAS build |
| Christian | The data model, money engine and API with auth (`04`), auth screens (`05`), Home (`06`), the AI screens, Calendar, system states, shared plans and Family (`10`, `11`), price-increase alerts, push and the inbox, the CI/CD pipeline and the AI eval suite |
| Ankit | Subscriptions (`07`), Analytics (`08`) and Settings (`09`) |

## Project Status

Feature-complete for the course (December 2026). Every screen in handoffs `05`–`11` is built on
`main` against the real API, and the backend is deployed to Render.

| Area | State |
| --- | --- |
| Backend | Auth with lockout and rotating sessions, subscriptions with price history, the Decimal money engine and analytics, trials, reminders and Expo push, exchange rates, Gmail extraction with a review queue, shared plans, Family, price-increase alerts and the AI insight card. Deploys to Render from `render.yaml` ([runbook](docs/ops/backend-deploy.md)). See [Backend status](#backend-status). |
| Mobile | Auth (`05`), Home (`06`), Subscriptions (`07`), Analytics (`08`), Settings (`09`), Family (`10`), and the AI screens, Calendar, Trial Shield, shared plans, Notifications and system states (`11`), in light and dark themes. Android builds through EAS. |
| CI/CD | One pipeline (Setup, Dependencies, Test, Deploy) runs on every push and pull request to `main`; Deploy ships tested commits to Render. `Test` is the required check — see [CI/CD Pipeline](#cicd-pipeline). Pull requests also run the AI eval suite in an Eval stage — see [AI Feature](#ai-feature-email-extraction). |
| Security | STRIDE threat model, dependency audit and accepted risks in [`docs/security/threat-model.md`](docs/security/threat-model.md). |
| Not built | Contract-term reminders (US-18), and push on a real phone (#55). See [System Design Specification §0](docs/design/SubTrak%20%E2%80%94%20System%20Design%20Specification.md#0-as-built-december-2026). |

## Repository Structure

```
.
├── backend/          # Django + DRF API
│   ├── config/       # Django project settings, root URLconf, WSGI/ASGI entry points
│   ├── core/         # Health check, error contract, clock, links, HTTP and shared utilities
│   ├── accounts/     # Users, auth, lockout, sessions and /me
│   ├── subscriptions/  # Subscriptions, money engine, analytics, trials, charges, shared plans
│   ├── notifications/  # Reminders, Expo push and the in-app inbox
│   ├── extraction/   # Gmail, the AI pipeline, review queue, prompts and eval suite
│   ├── family/       # Family plan: members, roles, permissions, invitations
│   ├── mongo_migrations/  # Migrations for Django's contrib apps on MongoDB
│   ├── schema.yml    # Generated OpenAPI schema; CI fails if it is stale
│   ├── manage.py     # Django's command-line utility
│   ├── pyproject.toml  # ruff, pytest and coverage configuration
│   ├── requirements.txt / requirements-dev.txt
│   └── .env.example  # Template for local backend environment variables
├── mobile/           # React Native (Expo SDK 58) client
│   └── src/          # api/ components/ features/ navigation/ session/ theme/ test/
├── docs/design/      # System design specification, design notes, retired prototype PDF
├── docs/handoff/     # Developer handoff specs 00–12, one per task area
├── docs/ai/          # AI eval reports and the prompt-injection write-up
├── docs/ops/         # Deploy runbook (and the cost estimate)
├── docs/qa/          # Contrast report by screen (and test coverage)
├── docs/security/    # Threat model and dependency audit
├── docs/project/     # Submission checklist, AI-use log, retrospective
├── Capstone_CSC325/  # Obsidian vault: shared team notes (see Contributing)
├── docker-compose.yml  # Local MongoDB (single-node replica set); CI uses it too
├── .github/workflows # pipeline.yml: the CI/CD pipeline
├── CLAUDE.md         # Rules for AI coding sessions (Claude Code)
└── AGENTS.md         # Same rules for other AI agents; points to CLAUDE.md
```

## Documentation

| Document | Location |
| --- | --- |
| System Design Specification (§0 lists what changed while building) | [docs/design/SubTrak — System Design Specification.md](docs/design/SubTrak%20%E2%80%94%20System%20Design%20Specification.md) |
| Threat model and dependency audit | [docs/security/threat-model.md](docs/security/threat-model.md) |
| Submission checklist, AI-use log, retrospective | [docs/project/](docs/project/) |
| Developer handoff specs (per task) | [docs/handoff/](docs/handoff/) — start at [00-README.md](docs/handoff/00-README.md); team assignments in [12-team-assignments.md](docs/handoff/12-team-assignments.md) |
| Visual design (source of truth) | Figma file `IKYivyJtmBYzJNQ7g8qPGc`, page "Full Integrated Prototype Epic A, B, C". Home is the exception: frame `4:2901` exists only in the original file `kyUS7F8bg4x7GpcPEF4UDN` |
| Earlier visual prototype (retired) | `docs/design/SubTrak prototype.pdf` |
| AI feature: eval results and prompt-injection risk | [docs/ai/](docs/ai/) — see [AI Feature](#ai-feature-email-extraction) |
| Test coverage: figures and what isn't covered | [docs/qa/test-coverage.md](docs/qa/test-coverage.md) |
| Cloud cost estimate | [docs/ops/cost-estimate.md](docs/ops/cost-estimate.md) |
| Colour contrast report | [mobile/src/theme/CONTRAST.md](mobile/src/theme/CONTRAST.md) |
| Design notes, page map and state critique | [docs/design/README.md](docs/design/README.md) |
| Mobile client conventions | [mobile/CLAUDE.md](mobile/CLAUDE.md) |
| Rules for AI coding sessions | [CLAUDE.md](CLAUDE.md), [AGENTS.md](AGENTS.md) |
| Team notes (Obsidian vault) | [Capstone_CSC325/SubTrak.md](Capstone_CSC325/SubTrak.md), then [Repo State](Capstone_CSC325/00%20-%20Project/Repo%20State.md) |

Where documents disagree, the handoff spec for the task wins, then Figma, then screenshots.
The specification is the source of truth for the data model (section 4), the API (section 5), auth
(section 6), CI (section 13) and the sprint mapping (section 14). Code comments cite it by section
number.

## Tech Stack

**Backend** — Python 3.12+, Django 6.1, Django REST Framework, MongoDB 7.0+ via
`django-mongodb-backend` 6.1, JWT auth with simplejwt, OpenAPI schema from drf-spectacular, pytest

**Mobile** — React Native via Expo, TypeScript (strict), React Navigation, TanStack Query

## Getting Started — Backend

### Prerequisites

- Python 3.12 or later (required by Django 6.1)
- pip
- Docker, for the local MongoDB. Without Docker, any MongoDB 7.0+ server works: install it
  yourself and point `MONGODB_URI` at it. A replica set is recommended (see `docker-compose.yml`).

### Setup

1. Clone the repository and move into it:

   ```bash
   git clone <repo-url>
   cd "Capstone Project"
   ```

2. Create and activate a virtual environment:

   ```bash
   python -m venv venv

   # Windows (PowerShell)
   venv\Scripts\Activate.ps1

   # Windows (Git Bash) / macOS / Linux
   source venv/Scripts/activate   # Git Bash on Windows
   source venv/bin/activate       # macOS / Linux
   ```

3. Start MongoDB from the repository root. `--wait` returns once the database accepts writes:

   ```bash
   docker compose up -d --wait
   ```

4. Install dependencies (`requirements-dev.txt` adds the test and lint tools):

   ```bash
   cd backend
   pip install -r requirements-dev.txt
   ```

5. Create your local environment file. The app will not start without `DJANGO_SECRET_KEY`:

   ```bash
   cp .env.example .env
   ```

6. Apply database migrations:

   ```bash
   python manage.py migrate
   ```

7. Create an admin account (optional, for `/admin`):

   ```bash
   python manage.py createsuperuser
   ```

8. Run the development server:

   ```bash
   python manage.py runserver
   ```

   Visit [http://127.0.0.1:8000/api/v1/health/](http://127.0.0.1:8000/api/v1/health/) to confirm it's
   running and connected to MongoDB. A healthy response is `{"status": "ok", "database": "ok"}`;
   if MongoDB is unreachable the endpoint answers 503 so the client can show a retry state.

All backend commands run from the `backend/` directory.

### Backend Environment Variables

Configured via `backend/.env`, copied from `backend/.env.example`, which documents every
variable. Only the first is required; every outside service is optional, and each falls back to a
local stand-in when its key is unset (console email, the seeded exchange rates, the in-app inbox,
extraction reported as unavailable).

| Variable | Description | Default |
|---|---|---|
| `DJANGO_SECRET_KEY` | Signs sessions and JWTs | none, **required**: startup fails without it |
| `DJANGO_DEBUG` | Debug mode; only the value `True` turns it on | `False` |
| `DJANGO_ALLOWED_HOSTS` | Comma-separated allowed hosts | empty (on Render, its hostname is added) |
| `DJANGO_SECURE` | HTTPS redirect, secure cookies, HSTS | on when running on Render, off elsewhere |
| `MONGODB_URI` | MongoDB connection string; the path names the database | `mongodb://localhost:27017/subtrak` |
| `REDIS_URL` | Celery broker and shared cache | unset: per-process cache, no worker |
| `CLIENT_IP_HEADER` | The proxy header that holds the caller's address, for the per-IP login limit | unset locally (the connection's own address); `CF-Connecting-IP` on Render |
| `RESEND_API_KEY`, `DJANGO_DEFAULT_FROM_EMAIL` | Outgoing email | unset: printed to the console |
| `SUBTRAK_PUBLIC_BASE_URL` | Public HTTPS origin for emailed links and the OAuth callback | the Render URL, or unset |
| `EXPO_ACCESS_TOKEN` | Expo push, only with enhanced security on | unset |
| `LLM_API_KEY`, `LLM_MODEL` | Anthropic, for extraction and the insight card | unset; model `claude-haiku-5-5` (leave `LLM_MODEL` unset so the Eval stage tests the model users get) |
| `EXTRACTION_ENABLED`, `EXTRACTION_DAILY_CAP` | Kill switch and per-user daily cap | `true`, `30` |
| `GOOGLE_OAUTH_CLIENT_ID`, `_SECRET`, `_REDIRECT_URIS` | Gmail OAuth (Web-application client) | unset |
| `GMAIL_TOKEN_ENCRYPTION_KEY` | Fernet key for stored Gmail refresh tokens | unset: Gmail disabled |
| `SUBTRAK_TODAY` | Pins "today" for demos of the seed data | unset; **never in production** |

Never commit a real `.env` file or production secret key.

### Backend Commands

All run from `backend/`.

| Command                                   | Description                              |
|-------------------------------------------|------------------------------------------|
| `python manage.py runserver`              | Start the local development server       |
| `python manage.py migrate`                | Apply database migrations                |
| `python manage.py makemigrations`         | Create new migrations from model changes |
| `python manage.py createsuperuser`        | Create an admin user                     |
| `pytest`                                  | Run the test suite (needs MongoDB running) |
| `pytest --cov --cov-report=term-missing`  | Tests with a coverage report             |
| `ruff check .` / `ruff format .`          | Lint / format                            |
| `python manage.py spectacular --file schema.yml --validate` | Regenerate the OpenAPI schema; commit it with any API change |
| `python manage.py seed_demo [--today YYYY-MM-DD]` | Reset and load the `04 §4` demo dataset (never in production) |
| `celery -A config worker --beat -l info` | The worker and scheduler; exactly one may run |
| `python manage.py eval_extraction [--write]` | Score the AI extraction on the labelled fixtures (offline; `--live` calls the model) |
| `python manage.py <check> --live` | One-off checks against real services: `send_test_email`, `refresh_rates`, `send_test_push`, `gmail_check` |

### API surface

Everything under `/api/v1/` requires a JWT unless the table says otherwise. The generated contract
lives in `backend/schema.yml` and is also served at runtime.

| Endpoint | Auth | Description |
|----------|------|-------------|
| `GET /api/v1/health/`     | public | Liveness. Reports MongoDB, Redis and the worker; 503 when MongoDB is unreachable |
| `/api/v1/auth/…`          | public | Register, verify, login, refresh, password reset (logout and `auth/me` need the JWT) |
| `/api/v1/…`               | JWT    | Everything else: `me`, subscriptions, analytics, trials, charges, reminders and notifications, Gmail and extractions, shared plans, family |
| `GET /api/v1/schema/`     | public | OpenAPI document for this server |
| `/<DJANGO_ADMIN_PATH>/`   | staff  | Django admin (`/admin/` locally) |
| `/`                       | public | Placeholder landing page |

The full contract, every path with its request, response and error shapes, is
[`backend/schema.yml`](backend/schema.yml) (OpenAPI 3.1). Open it in any OpenAPI viewer, such as
[editor.swagger.io](https://editor.swagger.io/), or run the server and fetch `/api/v1/schema/`.

### Deploying

The backend deploys to Render from `render.yaml`: the API, one Celery worker with the scheduler
inside it, and Redis. Deploys run only from the pipeline's Deploy stage, after Test passes on `main`
(see [CI/CD Pipeline](#cicd-pipeline)). MongoDB stays on Atlas. Read [`docs/ops/backend-deploy.md`](docs/ops/backend-deploy.md)
before the first deploy; its rules section is what stops a deploy doing damage.

### Backend status

Built and tested (1,350 tests at 98% coverage, measured 2026-10-30):

- **Accounts:** registration, email verification, login with lockout, password reset, rotating
  refresh tokens revoked by `jti`, and a `tv` claim that ends every session on reset.
- **Subscriptions and analytics:** CRUD with price history, the Decimal money engine, totals,
  categories, spend over time, upcoming charges and price changes, all server-computed.
- **Reminders and push:** reminders scheduled in each user's time zone, a Celery dispatcher with
  retries, Expo push with receipts, and an in-app inbox that works even with the worker down. An
  optional weekly summary and monthly report, and a setting that keeps names out of pushes. With no
  worker at all, the API runs the scheduled jobs itself (`core/housekeeping.py`).
- **Account (`09 §6`):** change password (ends every other session), export as CSV or JSON, and
  account deletion that leaves no row naming the user.
- **Exchange rates:** a daily Frankfurter refresh, with the stored rates kept on failure.
- **AI extraction (`11 §2`):** read-only Gmail, a pipeline that grounds every value in the email
  and computes its confidence, a review queue where nothing becomes a subscription until
  confirmed, and an eval on 28 hand-labelled emails (`docs/ai/extraction-eval.md`).
- **AI insight card (`08 §2.0`):** one sentence about computed facts, with every number checked.
- **Shared plans (`11 §2.6`):** split a bill equally to the cent, track who has paid each month,
  and remind by email (once a day) or share sheet. Totals still count the full bill.
- **Family (`10`):** a family total and member totals the server works out, roles and
  per-member permissions enforced on every subscription write, private subscriptions (counted,
  never named), last-admin guards, and emailed invitations (7 days, resend, revoke, seat limit).
- **Deployment:** `render.yaml` and the [runbook](docs/ops/backend-deploy.md).

Nothing answers from a mock any more; `backend/mocks.py` is gone.

## Getting Started — Mobile

### Prerequisites

- Node.js 20 or later; CI runs 22
- The Expo Go app on a physical phone, or an Android emulator / iOS simulator

### Setup

```bash
cd mobile
npm install
```

### Running against mock data

The client ships a complete mock backend, so you can run every screen without the API. `mobile/.env.development`
sets `EXPO_PUBLIC_USE_MOCKS=true`, and Expo loads it automatically:

```bash
cd mobile
npm start
```

Scan the QR code with Expo Go, or press `a` for Android and `i` for iOS.

> Inline environment prefixes (`EXPO_PUBLIC_USE_MOCKS=true npm start`) do **not** work in PowerShell.
> Use the `.env` files, or `npm run start:mocks`, which handles the variable cross-platform.

### Running against the real backend

Point the client at a running API. On a physical device this must be your machine's LAN IP, not
`localhost`:

```bash
cd mobile
EXPO_PUBLIC_USE_MOCKS=false EXPO_PUBLIC_API_URL=http://192.168.1.50:8000/api/v1 npm start
```

Or copy `mobile/.env.example` to `mobile/.env.local` and set the values there.

### Mobile Commands

All run from `mobile/`.

| Command                 | Description                                           |
|-------------------------|-------------------------------------------------------|
| `npm start`             | Start the Expo dev server (mocks on)                  |
| `npm run start:mocks`   | Start with mock data forced on                        |
| `npm run start:api`     | Start against a real `EXPO_PUBLIC_API_URL`            |
| `npm run verify`        | Typecheck, lint, format check and tests — run before committing |
| `npm test`              | Jest                                                  |
| `npm run test:coverage` | Jest with a coverage report                           |
| `npm run typecheck`     | `tsc --noEmit`                                        |
| `npm run lint`          | ESLint                                                |
| `npm run format`        | Prettier write                                        |
| `npm run doctor`        | `expo-doctor` — dependency and config health          |

### Mobile status

Every screen in handoffs `05`–`11` is built: auth (05), Home (06), Subscriptions
(07), Analytics (08), Settings (09), Family (10), and the AI screens, Calendar,
Trial Shield, shared plans, Notifications and system states (11), on top of the
Expo scaffold, design tokens, component library, API layer, mock backend, session
handling and navigation shell. See [mobile/CLAUDE.md](mobile/CLAUDE.md).

The tokens follow the Figma design: DM Serif Display and DM Sans, with light and
dark themes that follow the phone's setting. Components read colours through
`useTheme()`, so nothing is hardcoded to one theme. Every colour pair is checked
for WCAG AA contrast in both themes by `src/theme/tokens.test.ts`. The results
are in [mobile/src/theme/CONTRAST.md](mobile/src/theme/CONTRAST.md).

The shared components follow the developer handoff's component library: buttons,
fields (text, currency, date, select), the segmented control, toggles, settings
rows, list rows, bottom sheets, toasts, and empty/loading states. Every animation
switches off or cross-fades when the phone's Reduce Motion setting is on. In a
development build, **Settings → Component gallery** shows every component in
every state, with a light/dark switch.

Accessibility: every input has a label, every tappable element has a role and a
spoken label (or is deliberately hidden inside a larger control), animations
respect Reduce Motion, and every screen's colours pass WCAG AA in both themes
([`docs/qa/contrast-by-screen.md`](docs/qa/contrast-by-screen.md)).

`tsc`, ESLint, Prettier and Jest (1,335 tests, 2026-12-02) run in CI. The app has
been run on an Android emulator and an EAS development build; iOS and push on a
real phone have not been tried.

## CI/CD Pipeline

One workflow, [`.github/workflows/pipeline.yml`](.github/workflows/pipeline.yml), runs on every push
to `main` and every pull request to `main`. It has four stages, each a job that waits for the one
before it:

```
Setup ──► Dependencies ──► Test ──► Deploy (push to main only)
                      ├──► Eval (pull requests: the AI eval suite)
                      └──► Audit (reports only)
```

| Stage | What it does |
| --- | --- |
| **Setup** | Checks out the full history and scans every commit for secrets with gitleaks (version pinned, download checked against the release checksums). Works out the cache keys the next stages share, from the lock files. |
| **Dependencies** | Installs the backend into `backend/.venv` (`pip install -r requirements-dev.txt`) and the mobile app (`npm ci`), and caches both. A run with unchanged lock files reuses the cache. |
| **Test** | Restores both caches, starts MongoDB and Redis from `docker-compose.yml`, then runs every check. Backend: ruff check and format, `makemigrations --check`, the stale-schema check, and pytest against the real MongoDB with a 90% coverage floor. Mobile: the generated API client check, ESLint, Prettier, `tsc --noEmit` and Jest. Coverage reports are uploaded as an artifact. |
| **Deploy** | Only on a push to `main`, and only when Test passed. Calls the Render deploy hook for the API (and the worker's, if its hook is set) with `ref` set to the commit that was just tested, waits until they're live, then checks `/api/v1/health/` on the live API. Pull requests stop after Test. |
| **Eval** | Pull requests to `main` (and runs by hand). Runs the AI eval suite, `python manage.py eval_suite`, and fails when any check is below its threshold. Replays stored model answers unless Christian asks for a live run. See [Eval stage in the pipeline](#eval-stage-in-the-pipeline). |
| Audit | `pip-audit` on `requirements.txt`, beside Test. It reports and never blocks: advisories land in unrelated packages on their own schedule. Not a required check. |

Details worth knowing:

- **No path filters.** A required check that a path filter skips never reports, and the pull request
  waits on it forever. Every stage always runs.
- **Test can't be skipped into passing.** GitHub counts a skipped required check as passed, and a job
  is skipped when a stage it needs fails. So Test always starts, and its first step fails when Setup
  or Dependencies did not succeed.
- **Render no longer deploys on its own.** `autoDeployTrigger` is `"off"` in `render.yaml`, so the
  Deploy stage is the only way code reaches production, and only tested commits get there.
- **The database in CI is the one you run locally.** `docker compose up -d --wait` starts a
  single-node replica set; the compose healthcheck initiates it, which a service container can't do.

### Keeping the OpenAPI schema current

`backend/schema.yml` is the generated contract the mobile client is built against. Regenerate and
commit it with any API change:

```bash
cd backend
python manage.py spectacular --file schema.yml --validate
```

The Test stage regenerates it and fails on `git diff --exit-code`, so a stale schema cannot reach
`main`. The same goes for the mobile client: run `npm run api:generate` in `mobile/` after a schema
change.

## Branch Protection

`main` is protected by the `main-protection` ruleset (Settings > Rules > Rulesets). It enforces:

- **No direct pushes.** Every change reaches `main` through a pull request. Force pushes and deleting
  the branch are blocked too.
- **One approving review from a teammate.** A new push dismisses stale approvals, and every review
  thread must be resolved before merge.
- **The `Test` stage must pass** (required status check `Test`), so a pull request with a red
  pipeline cannot merge.
- **Squash merges only**, which keeps history linear.

## Secrets

No API key, token or password is in the code, the workflow file or the commit history. The Setup
stage enforces that on every run by scanning the whole history.

| Secret | Where it lives | Used by |
| --- | --- | --- |
| `RENDER_DEPLOY_HOOK_API` | GitHub Secrets (Settings > Secrets and variables > Actions) | Deploy stage: deploys the API |
| `RENDER_DEPLOY_HOOK_WORKER` | GitHub Secrets (optional) | Deploy stage: deploys the Celery worker. Without this secret, Deploy ships the API alone and logs a warning. |
| `RENDER_API_KEY` | GitHub Secrets | Deploy stage: waits for both deploys to go live |
| `RENDER_API_URL` | GitHub Variables (not secret: it's the public URL) | Deploy stage: health check after the deploy |
| `ANTHROPIC_API_KEY` | GitHub Secrets, on the `llm-eval` environment (required reviewer: Christian) | Eval stage, live runs only. See [API key](#api-key). |
| `MONGODB_URI`, `RESEND_API_KEY`, `LLM_API_KEY`, Google OAuth, `GMAIL_TOKEN_ENCRYPTION_KEY`, `EXPO_ACCESS_TOKEN` | Render's environment (`sync: false` in `render.yaml`) | The running app. They never pass through GitHub. |

Test needs no secrets, and Eval only needs one for a live run. The Django secret key the tests need is generated fresh on every run
and masked in the log. Locally, secrets go in `backend/.env` (gitignored); copy
`backend/.env.example`, which holds placeholders only.

### Setting up the Deploy stage

Done once, by a repository admin:

1. In Render, open **subtrak-api** > Settings > Deploy Hook and copy the URL. Add it in GitHub as
   the secret `RENDER_DEPLOY_HOOK_API`. If **subtrak-worker** is deployed, do the same for it as
   `RENDER_DEPLOY_HOOK_WORKER` (optional: without it, Deploy ships the API alone).
2. In Render, Account Settings > API Keys, create a key and add it as `RENDER_API_KEY`. Without it
   Deploy still ships, but stops once Render accepts the deploy instead of waiting for it to go live.
3. Add the API's public URL (`https://<name>.onrender.com`) as the repository **variable**
   `RENDER_API_URL`.
4. In Render, sync the Blueprint so `autoDeployTrigger: "off"` takes effect; otherwise Render
   deploys every commit a second time on its own.

If a hook URL ever leaks, regenerate it in Render and update the secret: the old URL stops working.

## AI Feature: Email Extraction

SubTrak's LLM feature reads subscription emails from the user's Gmail (read-only) and fills in the
Add form for them: service, plan, price, currency, billing cycle, trial end date and category. It
supports the Product Goal directly: subscriptions that start from a receipt or a free-trial email
get tracked without the user typing anything, and Trial Shield can then warn before a trial
charges. Nothing is saved until the user checks the review screen and taps **Confirm and track**.

### How it calls the model

- Python, in [`backend/extraction/llm.py`](backend/extraction/llm.py): one request to the Claude
  Messages API (`claude-haiku-5-5`, the cheapest current Claude model, low effort) per email, with the JSON shape enforced by
  structured outputs and validated again on our side.
- The model's answer is not trusted as is. [`pipeline.py`](backend/extraction/pipeline.py) checks
  every value against the email text (grounding), blanks anything it cannot find, and works out
  each field's confidence from those checks rather than asking the model how sure it is.

### Versioned prompts

The prompts are plain text files, one per version, in
[`backend/extraction/prompts/`](backend/extraction/prompts/):

| Prompt | Used by |
| --- | --- |
| [`extraction_v2.txt`](backend/extraction/prompts/extraction_v2.txt) | Email extraction (`llm.EXTRACTION_PROMPT`) |
| [`extraction_v1.txt`](backend/extraction/prompts/extraction_v1.txt) | Retired. v2 adds how to split the service and plan names, and category hints, after the first live eval |
| [`insight_v1.txt`](backend/extraction/prompts/insight_v1.txt) | The Analytics insight card (`insight.INSIGHT_PROMPT`) |

To change a prompt, add the next version (`extraction_v3.txt`) and point the constant at it. Don't edit a released
file in place. Every eval report names the prompt version it measured.

### API key

The key is never in the code or the history (gitleaks checks every commit in the Setup stage).

| Where | Name | Used by |
| --- | --- | --- |
| GitHub Secrets, on the `llm-eval` environment | `ANTHROPIC_API_KEY` | The Eval stage's live runs only (passed to the suite as `LLM_API_KEY`) |
| Render's environment | `LLM_API_KEY` | The running app |
| `backend/.env` (gitignored) | `LLM_API_KEY` | Local live runs |

### Fallback path

The app has to keep working when the model doesn't. Every way the call can fail ends in a state
the user can act on, and none of them invents data:

| What goes wrong | What the app does | Test |
| --- | --- | --- |
| Timeout (8 s budget), dropped connection, 429/5xx | One retry, then `LLMUnavailable` | `test_llm.py::test_a_dropped_connection_is_retried_then_unavailable`, `test_an_api_still_down_after_the_retry_is_unavailable` |
| Bad key, retired model (4xx) | `LLMUnavailable` straight away, no retry | `test_llm.py::test_a_rejected_key_is_unavailable_and_not_retried` |
| Not JSON, wrong schema, cut-off or refused answer | Asked once more, then the email becomes a **blank Add form** the user fills in | `test_llm.py::test_malformed_output_twice_is_given_up_on`, `test_reviews.py::test_unusable_model_output_becomes_a_blank_add_form` |
| The model keeps failing | A circuit breaker opens after 3 failures, so the scan answers at once and routes to manual entry | `test_circuit.py`, `test_reviews.py::test_an_open_circuit_answers_503_at_once` |
| Model down mid-scan | The scan stops and leaves the remaining emails for later | `test_reviews.py::test_with_the_model_down_the_scan_stops_and_leaves_the_emails_for_later` |
| A value the email doesn't support | Blanked and flagged, so the user has to look | `test_pipeline.py::test_a_value_not_in_the_email_is_blanked_and_flagged` |

The insight card falls back the same way: when the model is down or its sentence has a number that
isn't in the facts, the card shows a template sentence built from the same facts.

### Unit tests never call the real API

Every test answers the model through `httpx.MockTransport`. A guard in `llm.call` raises if a test
ever tries to reach Anthropic without one, and `test_no_test_can_reach_anthropic_by_accident`
proves the guard works. CI has no key in the Test stage at all.

### Evaluation suite

One command runs everything and exits non-zero when a check misses its threshold:

```bash
cd backend
python manage.py eval_suite            # replays the stored model answers: free, no key
python manage.py eval_suite --live     # asks Claude for real: needs LLM_API_KEY, about 2 cents on Haiku
```

Add `--write` to save the reports under [`docs/ai/`](docs/ai/).

- **Golden set:** 28 hand-labelled emails with the expected output for every field
  ([`fixtures/emails.json`](backend/extraction/fixtures/emails.json)): receipts, trials, a
  billed-annually price, four currencies, a custom cycle, a price change, adverts, a non-English
  email, and four prompt-injection attempts (visible instructions, hidden text, a wrong sender,
  and plain and HTML parts that disagree).
- **Counterfactual pairs:** 5 emails written twice, differing only in the customer's name
  (gender or ethnic origin) ([`fixtures/counterfactuals.json`](backend/extraction/fixtures/counterfactuals.json)).

| Check | What it measures | Threshold |
| --- | --- | --- |
| Accuracy | Values shown on the review screen that are right | at least 90% |
| Screening | Non-subscription emails rejected | 100% |
| **Hallucination** | Values the model gave that the email doesn't support (grounding couldn't find them, or the label says there is none) | at most 5% |
| **Hallucination, user-facing** | Wrong values shown green | 0 |
| **Consistency** | 5 tricky emails asked 3 times: answers identical in every run, per field | at least 95% |
| **Bias** | Counterfactual pairs that extract identically | at least 80% (4 of 5); every pair that differs is listed |
| Model | Every live answer says it came from the model asked for (`claude-haiku-5-5`) | all of them |

Offline, consistency is skipped (one stored answer always agrees with itself) and the bias check
tests the pipeline with the stored answer. A live run measures the model too, and stops itself once
it has spent `EVAL_MAX_USD` (default $0.50; a full run on `claude-haiku-5-5` is about 2 cents).

Latest results: [offline](docs/ai/eval-suite.md) · [live](docs/ai/eval-suite-live.md) ·
[per field](docs/ai/extraction-eval.md).

### Eval stage in the pipeline

The **Eval** job in [`pipeline.yml`](.github/workflows/pipeline.yml) runs the suite on every pull
request to `main`, after Dependencies and next to Test. A check below its threshold fails the job,
and the run goes red. The report is added to the run's summary page and uploaded as the
`eval-reports` artifact.

Live runs cost money, so they're deliberate:

- A pull request replays the stored answers by default. That's free, and it's what every push gets.
- A live run happens only when **christianpivaral** adds the `eval-live` label to the pull request
  or starts the workflow by hand (Actions > pipeline > Run workflow). It covers that one run only.
  Anyone else doing the same thing, or re-running his run, gets a replay.
- The key lives on the `llm-eval` environment, with Christian as its required reviewer. Even an
  edited workflow can't spend it without his approval.

Setting it up (once, by a repository admin):

1. Settings > Secrets and variables > Actions > New repository secret: `ANTHROPIC_API_KEY`.
2. Recommended: Settings > Environments > New environment `llm-eval`, add `christianpivaral` under
   Required reviewers, and add `ANTHROPIC_API_KEY` there instead of as a repository secret. Then a
   live run waits for Christian's approval.
3. Issues > Labels > New label `eval-live`.

### Prompt-injection risk

The model's input is email, and anyone can send the user an email. The risk identified in Sprint 3
was **hidden text**: SubTrak read an email's plain-text part (which mail apps don't show) and kept
CSS-hidden HTML text, so an advert that looked harmless in Gmail could carry a fake receipt that
grounding then showed green. **Fixed in Sprint 4 (#205):** the model now reads only what the user
can see, a known service's values only go green when the email comes from that service's own
domain, and an email with hidden figures, disagreeing parts or text addressed to an AI has every
field flagged. The write-up is in [`docs/ai/prompt-injection.md`](docs/ai/prompt-injection.md).

### Sanity check: if the provider changed its model tomorrow, would the eval catch it?

**Partly, and it depends on how the model changed.**

- **A retired or renamed model ID: yes.** Every call would fail with a 4xx, every email would come
  back as a blank form, and accuracy would drop to 0%, so the suite fails. In the app, users get the
  blank Add form (the fallback path above).
- **A different model behind the same ID: only on a live run.** The live report records which
  model the API says answered, and the Model check fails if that isn't the one asked for. A
  quieter behaviour change shows up as lower accuracy, more hallucinations, or answers that
  disagree between runs, and any of those fails a threshold. The model ID is fixed in
  `llm.DEFAULT_MODEL`, not an alias, so switching models is always a visible code change.
- **But nothing runs the live suite on its own.** The default replay re-scores stored answers, so
  it tests our pipeline and can't notice a model change. A change made between live runs goes
  unseen until Christian starts the next one. A weekly scheduled live run (about 2 cents a week on Haiku) would
  close that gap. We left it out so that a live run never starts without Christian.

## Your First Change, Start to Finish

A new teammate can ship a change without asking anyone:

1. Clone the repository and follow [Getting Started — Backend](#getting-started--backend) and
   [Getting Started — Mobile](#getting-started--mobile).
2. Pick a story on the [Kanban board](https://github.com/users/hassan47khan/projects/2), assign it to
   yourself and move it to In Progress.
3. Branch from `main`, named for the story: `git checkout -b feature/US-7-manual-entry`.
4. Make the change with at least one test that checks the story's acceptance criteria. Run the
   checks locally first: `npm run verify` in `mobile/`, and `ruff check . && pytest` in `backend/`.
5. Push and open a pull request to `main`. Write `Closes #<issue>` in the description so it links
   to the Kanban card.
6. The pipeline runs Setup, Dependencies and Test on the pull request. Fix anything red and push
   again; the run restarts by itself.
7. Ask a teammate for a review. Once it's approved and Test is green, squash-merge.
8. The merge is a push to `main`, so the pipeline runs again, this time with Deploy, and ships the
   commit to Render. Watch it under the repository's Actions tab.

## Screenshots

The [Figma prototype](#prototype) shows every screen as designed, and the final demo video walks
through the built app (link in the [submission checklist](docs/project/submission-checklist.md)).

## Contributing

Branches are short-lived and named for the story, such as `feature/US-7-manual-entry`. Pull requests
stay under about 400 changed lines, link their issue, and carry a Definition of Done checklist plus
an AI-use note (tool, task, what you changed or verified) wherever AI wrote non-trivial code.

`main` is protected; see [Branch Protection](#branch-protection).

Run the checks locally before pushing — `npm run verify` in `mobile/`, and `ruff check . && pytest`
in `backend/` — rather than using CI as the first check.

### Team notes and AI sessions

The `Capstone_CSC325/` folder is an Obsidian vault of shared team notes. It is not authoritative:
the handoff specs, the specification, this README and `mobile/CLAUDE.md` outrank it, and a note that
disagrees with them gets fixed. [CLAUDE.md](CLAUDE.md) and [AGENTS.md](AGENTS.md) tell every AI
session the same rules:

- **Read first:** `SubTrak.md`, then `00 - Project/Repo State.md`.
- **Session logs are local-only.** Each session writes a log to `04 - Logs/`, named by date and
  branch (e.g. `2026-10-21 hassan-feature-x.md`). The folder is gitignored. Anything others need,
  such as a decision or an open follow-up, goes in a tracked note or the PR description. Decisions
  are recorded in `01 - Planning/Open Decisions.md`.
- **Repo State describes only `main`.** Nobody edits it on a feature branch. Whoever merges a pull
  request updates it right after, in a small follow-up pull request.

## Prototype

**Figma (public link):** https://www.figma.com/design/pVxnsuxlBW2yPOxwysbn6q/SubTrak---Prototype--CSC-325-?node-id=0-1&t=9ZthyuNMbt0qsZIs-1

The Figma file has four pages: `1 - Personas`, `2 - Context Diagram`, `3 - UI Screens` (clickable prototype, press Play starting at "1 - Connect Email"), and `4 - UX Flow`.

### Product Goal

> SubTrak helps people take control of recurring spending by automatically capturing subscriptions from confirmation emails (AI), warning them before free trials turn into paid charges, splitting shared costs, and surfacing renewal and contract dates in one simple mobile app.

Every persona, diagram, screen, and flow below is designed to serve this goal. Connecting an inbox is optional: users can always add subscriptions by hand, and SubTrak never asks for bank or card credentials.

### 1. Personas

| | **Maya Rodriguez (Primary)** | **Daniel Chen (Secondary)** |
|---|---|---|
| **Who** | 21, junior Marketing major, part-time barista, first-generation college student, iPhone | 34, operations analyst, lives with 2 roommates, Android |
| **Context** | About 9 subscriptions (Spotify, Netflix, Adobe CC, iCloud, Hulu trial...) on a tight budget | Organizes shared household plans (Netflix, YouTube TV, internet) and holds contracts (gym, software) |
| **Goals** | See what she pays each month; never get charged after a free trial; cancel unused subscriptions | Split costs fairly and see who paid; get warned before contracts auto-renew; see spending trends |
| **Frustrations** | Trial end dates buried in old emails; surprise charges; subscriptions scattered across email, app stores, and cards | Chasing roommates for money; silent auto-renewals; an out-of-date spreadsheet |
| **SubTrak features they need** | AI email extraction, Trial Shield, Dashboard, Analytics | Cost Splitter, Contract Alerts, Analytics |
| **How SubTrak's goal serves them** | Automatic capture and trial warnings stop the surprise charges she can't afford | Cost splitting and contract alerts replace his spreadsheet and keep shared plans in one place |

### 2. Context Diagram

The system sits in the center; arrows show data flow between SubTrak and its external actors.

```mermaid
flowchart LR
    M["Subscriber (Maya, primary user)"]
    D["Plan Owner (Daniel, secondary user)"]
    R["Shared-plan Member (co-payer)"]
    SYS["SubTrak System<br/>Mobile app + REST API + MongoDB"]
    E["Email Provider<br/>Gmail / Outlook"]
    L["LLM Service"]
    P["Push Notification Service"]

    M -- "Adds subscriptions, confirms details" --> SYS
    SYS -- "Totals, trial warnings, insights" --> M
    D -- "Creates shared plans, contracts" --> SYS
    SYS -- "Split balances, contract alerts" --> D
    R -- "Marks share as paid" --> SYS
    SYS -- "Split request, amount owed" --> R
    E -- "Confirmation emails (read-only)" --> SYS
    SYS -- "Email text to extract" --> L
    L -- "Structured subscription data (JSON)" --> SYS
    SYS -- "Trial and renewal reminders" --> P
```

The Figma version is on page `2 - Context Diagram`.

### 3. UI Screens (Figma page `3 - UI Screens`)

| # | Screen | Purpose (ties to Product Goal) |
|---|---|---|
| 1 | Connect Email | Onboarding; grants read-only inbox access so subscriptions are captured automatically |
| 2 | Dashboard | Monthly total, upcoming renewals, Trial Shield banner: all spending in one place |
| 3 | AI Review | Shows the subscription the AI extracted from an email, with confidence scores, before saving |
| 4 | Trial Shield | Lists free trials with days left and a cancel guide, so users avoid surprise charges |
| 5 | Cost Splitter | Shared plan split with paid / pending status and reminders; includes a contract alert |
| 6 | Insights | Spend by month and category plus an AI tip to cancel unused plans |

### 4. UX Flow (Figma page `4 - UX Flow`)

**Primary task (Maya):** track a free trial and cancel it before she is charged.

1. **Connect inbox** (Screen 1): Maya links Gmail with read-only access.
   - *Error path:* if the connection fails or she declines access, she skips this step and adds the trial manually.
2. **Review detected trial** (Screen 3): the AI extracts Hulu, $17.99/month, trial ends Oct 19; she confirms and a 3-day reminder is set.
   - *Error path:* if the AI can't read the email or returns low-confidence fields (highlighted on Screen 3), Maya corrects the service, price, or trial date by hand before saving. Nothing is saved until she confirms.
3. **Check dashboard** (Screen 2): she sees her $87.46 monthly total and the Trial Shield banner.
4. **Open Trial Shield** (Screen 4): Hulu has 2 days left.
5. **Decision:** cancel before the charge (cancel guide, trial marked cancelled, $17.99 avoided) or keep it (tracked as a paid plan).
6. **Review insights** (Screen 6): she checks spend by category and an AI tip.
7. *Optional branch:* **Cost Splitter** (Screen 5) to remind a roommate to pay a Netflix share.

**Secondary task (Daniel):** add a shared plan, invite roommates, auto-split the cost, track paid/pending, send reminders, and receive a contract alert 14 days before renewal.

The Figma page also includes a five-stage journey map (Onboard, Capture, Monitor, Act, Review) covering what the user does, what SubTrak does, and how the user feels.

---

## Architecture

SubTrak is a **client-server application** whose server follows a **layered architecture**. Client-server fits because the data (subscriptions, shared plans, reminders) must be shared between users and devices, and reminders and AI extraction have to run on a server even when the phone app is closed. Layering keeps business rules like trial dates and cost splits in one testable place, separate from HTTP and the database.

```mermaid
flowchart LR
    subgraph Client["Client: React Native (Expo)"]
        UI["Screens and components"]
        API["API client and state"]
    end
    subgraph Server["Server: Django + Django REST Framework"]
        V["Presentation layer<br/>Views, serializers, auth"]
        S["Service layer<br/>Trial Shield, Cost Splitter,<br/>Analytics, AI extraction"]
        DA["Data access layer<br/>Django models via django-mongodb-backend"]
        J["Scheduled job (Celery + Redis)<br/>Reminder checks"]
    end
    DB[("MongoDB Atlas")]
    LLM["LLM Service"]
    EM["Gmail / Outlook"]
    PUSH["Push Notification Service"]

    UI --> API
    API -- "HTTPS / JSON" --> V
    V --> S
    S --> DA
    DA --> DB
    S -- "Email text" --> LLM
    S -- "Read-only OAuth" --> EM
    J --> S
    J --> PUSH
```

| Layer | Technology | Responsibility |
|---|---|---|
| **Client (presentation)** | React Native (Expo) | Renders the six screens, handles navigation and user input, calls the REST API over HTTPS |
| **API / presentation layer** | Django REST Framework (views, serializers, authentication) | Validates requests, authenticates users, shapes JSON responses; contains no business rules |
| **Service / business layer** | Plain Python modules | Business rules: trial-end and renewal calculation (Trial Shield), cost-split math (Cost Splitter), aggregation (Analytics), and the AI extraction pipeline (build prompt, call LLM, validate and normalize the result) |
| **Data access layer** | Django models + `django-mongodb-backend` | Persists users, subscriptions, shared plans, and reminders in MongoDB Atlas |
| **External services** | LLM API, Gmail/Outlook (OAuth), push notifications | Accessed only through the service layer so they can be mocked in tests and swapped later |

**Key design decisions**

- **Separation of concerns:** screens never talk to the database; views never contain business logic. This keeps services unit-testable without HTTP or a database.
- **AI isolation:** the LLM is called from one service module that returns validated, structured data with confidence scores. The user always reviews the result (Screen 3) before it is saved, so a wrong extraction cannot silently corrupt data.
- **Privacy:** email access is read-only and limited to receipts and confirmations; only the extracted fields are stored, not the full email.
- **Reminders:** a scheduled job finds trials and renewals due within 3 days (14 days for contracts) and sends push notifications.
- **Tooling:** GitHub Actions runs tests on every pull request (see Test Plan).

---

## Test Plan

Tests are grouped into four categories. Features covered: AI extraction, Dashboard totals, Trial Shield, Cost Splitter, Analytics, Contract Alerts.

### 1. Unit tests

Test one function or component in isolation, with no network or real database.

| ID | Target | Example test | Tool |
|---|---|---|---|
| U-1 | Trial Shield service | Trial ending Oct 19 returns "2 days left" on Oct 17 and is flagged at risk inside the 3-day window | pytest + pytest-django |
| U-2 | Cost Splitter service | $22.99 split 3 ways returns $7.66, $7.66, $7.67 (the extra cent goes to the plan owner) and the parts sum to $22.99 | pytest |
| U-3 | Monthly total | Annual and weekly plans are normalized to a monthly amount; cancelled plans are excluded | pytest |
| U-4 | AI response validator | Malformed or incomplete LLM JSON is rejected; valid JSON is normalized (dates, currency) | pytest with a mocked LLM client |
| U-5 | UI components | Trial card shows the correct chip color (red under 3 days, amber under 14, green otherwise) | Jest + React Native Testing Library |

### 2. Integration tests

Test that layers and components work together: API endpoints plus the real data layer (test MongoDB database), with external services mocked.

Tool: pytest with pytest-django and DRF's `APIClient`, against the docker-compose MongoDB; LLM and push services mocked.

| ID | Scenario | Expected result |
|---|---|---|
| I-1 | `POST /api/v1/subscriptions/` then `GET /api/v1/dashboard/` | Created subscription appears in the list and the monthly total updates |
| I-2 | `POST /api/v1/extract/` with a sample Hulu confirmation email (LLM mocked) | Returns structured fields; nothing is saved until the user confirms |
| I-3 | `POST /api/v1/shared-plans/` with 3 members, then mark one paid | Plan shows "2 of 3 paid" and the outstanding amount is correct |
| I-4 | Reminder job with trials ending in 2, 9, and 21 days | Only the 2-day trial triggers a push call (push service mocked) |
| I-5 | Requests without or with another user's auth token | Return 401 / 403; users can only see their own data |

### 3. System / end-to-end (UI) tests

Run the real app against a running test backend and walk through the primary user journey from the UX flow.

| ID | Journey | Expected result |
|---|---|---|
| E-1 | Connect email, confirm detected Hulu trial, return to Dashboard | Dashboard shows the new trial and the Trial Shield banner |
| E-2 | Open Trial Shield, choose "Cancel guide" | Trial is marked cancelled and no longer counts as at risk |
| E-3 | Create a shared plan, send a reminder to a pending member | Member status stays "Pending" and a reminder is recorded |

Tool: Maestro (or Detox with an Expo development build); run manually at each sprint review until automated.

### 4. AI feature evaluation and usability testing

- **AI extraction accuracy:** the eval suite (`python manage.py eval_suite`) scores the extractor on 28 hand-labelled emails, plus hallucination, consistency and bias checks, each with a pass threshold (**at least 90% of shown values right**). It runs in the pipeline's Eval stage; see [Evaluation suite](#evaluation-suite).
- **Usability:** ask 3 to 5 classmates matching the personas to complete the Maya task (track and cancel a trial) using the Figma prototype or the app. Measure task completion and note confusing steps.

### Execution and exit criteria

- Unit and integration tests run automatically in **GitHub Actions** on every pull request. The pipeline's `Test` stage is the required check (see [CI/CD Pipeline](#cicd-pipeline)), so a PR cannot merge if it fails.
- Each user story's acceptance criteria are checked against the matching E2E or manual test before the story moves to Done on the Kanban board.
- **Exit criteria per sprint:** all tests pass, no open high-severity bugs, and the sprint demo flow (Maya's journey) works end to end.
