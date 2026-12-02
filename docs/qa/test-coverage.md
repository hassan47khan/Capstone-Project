# Test coverage

The coverage figure we state for SubTrak, where it comes from, and an honest
account of what the tests don't reach.

## The figure

Measured by CI on `main` at `9d8b73c`, in
[pipeline run 46318584044](https://github.com/hassan47khan/Capstone-Project/actions/runs/46318584044)
(2026-11-29), Test job. Both suites run on every pull request to `main`.

| Suite | Tests | Statements | Branches | Lines | Gate |
| --- | ---: | ---: | ---: | ---: | --- |
| Backend (pytest, against a real MongoDB 7) | 1,682 passed | **97.7%** combined statement and branch | (included) | — | **90% floor** (`pytest --cov --cov-fail-under=90`); the build fails below it |
| Mobile (Jest + React Native Testing Library) | 1,331 passed in 57 suites | **93.5%** | **86.8%** | **94.2%** | No floor. The report is uploaded as the `coverage` artifact |

The backend's coverage counts every module, including branches (`branch = true`
in `backend/pyproject.toml`). The only things left out are migrations, the tests
themselves, `manage.py` and the ASGI/WSGI entry points. The mobile figure counts
everything in `mobile/src` except type declarations, barrel `index.ts` files and
the test harness (`collectCoverageFrom` in `mobile/jest.config.js`).

### How to see it yourself

- Open the run above, then **Test** job. The backend table ends with `TOTAL ...
  98%` and `Required test coverage of 90% reached`. The mobile table follows it
  under `All files`.
- Or download the `coverage` artifact from the run's Summary page.

## Kinds of tests

- **Backend unit tests:** the money engine (Decimal end to end, half-up rounding
  at presentation only), time zones, token rules, the extraction pipeline with
  the model mocked.
- **Backend integration tests:** every endpoint through Django's test client
  against a real MongoDB, including auth, scoping to the signed-in user, family
  permissions, idempotency and the error contract.
- **Contract tests:** `schema.yml` must match the code (`spectacular --validate`
  staleness check), and the mobile client is regenerated and diffed (`api:check`).
- **Mobile component and screen tests:** every screen against a mocked API
  (`src/test/routes.ts`), covering the loading, empty and error states that rule
  5 requires.
- **AI evaluation:** the eval suite (`docs/ai/eval-suite.md`) replays a golden
  set of 25 emails on every PR, and runs live against the model only when it is
  asked for.

## What isn't covered, and why

| Gap | Why | What we do instead |
| --- | --- | --- |
| **No end-to-end tests on a real phone** (Detox or Maestro) | Setting up device E2E in CI wasn't worth it for a 14-week project, and Expo Go can't run in CI. | Screen tests drive the real components with mocked HTTP. Device flows are checked by hand. |
| **Real Gmail and Google OAuth** | Needs a live Google account and consent screen, and Testing-mode grants expire after 7 days. | The OAuth exchange, token encryption and Gmail parsing are tested against mocked HTTP responses; `gmail_check --live` is the manual check. |
| **Real push delivery to a phone** | Android needs a paid-setup build (EAS + Firebase), and iOS needs the $99 Apple account. | Registering devices and the reminder rules are tested. Delivery goes through Expo's service, and `send_test_push --live` is the manual check. US-13 (#55) stays In review until a real push has been seen. |
| **Live Claude calls in unit tests** | It costs money, and the answers vary. | Unit tests mock the model. The eval suite runs live on request, and the latest live run passed all 7 checks. |
| **Celery beat timing in production** | Schedules depend on the deployed worker's clock. | Each task is tested by calling it directly. Scheduling uses `core.clock.today_for(user)`, which tests pin with `SUBTRAK_TODAY`. |
| **`eval_suite` command's live path** (60% in that file) | The live branch needs a real API key. | It's exercised by the live eval run in CI (the `eval-live` label). |
| **Shared API wrappers** (`src/api/endpoints/*`, 0–45%) | `dashboard.ts` and `subscriptions.ts` aren't imported by any screen any more (each feature calls the API through its own `api.ts`), so nothing runs them. | Candidates for deletion. The generated client and `api:check` keep the live calls typed. |
| **Generated types** (`src/api/generated/schema.ts`, 0%) | Type declarations only; there's nothing to execute. | Compile-time checking (`tsc --noEmit`) on every PR. |
| **Dev-only gallery screen** (`features/dev`, ~78%) | It isn't shipped to users. | None needed. |
| **iOS** | We built for Android and tested in Jest. | Not checked on an iPhone. |

## Branch coverage on mobile (86.8%)

It's lower than the line figure mostly because of defensive branches: fallbacks
for fields the server always sends, and `?.` on values the types already say
exist. These aren't bugs, but they're paths a test would have to fake a broken
server to reach. We chose not to add a branch floor on mobile, because a floor
would push people to write those fake-server tests rather than ones that matter.
