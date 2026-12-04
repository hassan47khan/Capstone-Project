---
status: current
owner: Hassan
updated: 2026-12-04
---

# Repo State

Snapshot of the repository as of 2026-10-28, `main` at `294794a` (#136). Written
so a sprint review does not have to be reconstructed from git log. This note is
rewritten rather than appended to, on `main` only, by whoever merged the last
PR; history is in git log and PR descriptions.

This rewrite covers everything merged since the last one (#127, after #126):
#128, #125, #133, #134, #135 and #136. Both CI figures are from GitHub's runners
on `294794a`, 2026-10-28: `mobile-ci` run `40698905794`, `backend-ci` run
`40698905839`. They were not re-run locally. The ruleset was re-read from the
GitHub API on 2026-10-28. Each figure names its source.

**Update 2026-10-29 (Chris, after merging #141 and #142), `main` at `99d1b35`.**
This update covers only #141 and #142, plus #146, which joins the migrations
they each added. The backend figure below is from `backend-ci` run
`40799215800` on `99d1b35`, not re-run locally. Also merged since `294794a` and
not written up here yet: #137, #138, #139, #140, #121, #143 and #148; their
mergers update their parts, so rows and gaps that mention them may be stale.

**Update 2026-11-07 (Chris, after merging #171 and #164), `main` at `2cf0a86`.**
This update covers only those two. Figures are from each PR's last local run
before the squash, not re-run on `main`: #171 reports 1457 backend tests at
98.56% coverage (in its PR body), and #164 reports 846 Jest tests (a local
`npm run verify` on `0823250`, not recorded in the PR), with CI green on both
heads (`7b3732d`, `0823250`). These supersede the bolded 889-test and 562-test
figures in the rows below, which are the October runs they cite. Also merged since `99d1b35` and not written up here
yet, by their mergers: Hassan's #132, #143, #151, #155, #156, #157, #158, #159,
#160, #161 and #172 (the generated TS client, Celery and Redis, exchange rates,
reminders and push, Gmail, the extraction pipeline, Render deploy, and the
shared-plans mock fix); Ankit's #144, #145, #149, #152, #163, #166, #168, #169
and #162 (handoffs 07, 08 and the Settings root). Rows and gaps below that
mention mocks, hand-written `src/api`, missing Log Out, or "Celery and Redis
arrive" are stale until those are written up.

**Update 2026-11-18 (Chris, after merging #191, #175, #176, #189, #190 and #194), `main` at `d910186`.**
This update covers only those six, squash-merged in that order on 2026-11-18,
each approved by Hassan on its head with CI green there. Figures are from the PR
bodies and Hassan's reviews, not re-run on `main`: #190 reports 1586 backend
tests at 98% coverage, #189 reports 1054 Jest tests from a local `npm run
verify`, and Hassan ran the full mobile suite on #191's head (1053 tests, all
passing). The branches were not rebased before merging (the ruleset doesn't
require it), so `main`'s own `pipeline` run on `d910186` (`44347015240`) is the
first run of all six together. #197 (push notifications) is approved but still
open: it conflicted with #175 and #176 in `src/test`, so main was merged into it
and it needs a fresh approval. Also merged since `2cf0a86` and not written up
here yet, by their mergers: #173, #174, #177, #178, #179, #185, #186 and #188
(Hassan), and #181, #182 and #183 (Ankit), so the CI and Protection rows below
are stale (since #181 there is one `pipeline.yml`, and the only required check
is `Test`).

**Update 2026-11-19 (Chris, after merging #199), `main` at `d04bcb1`.** This
covers only #199, approved by Ankit with CI green on its head (`7851cb4`). Its
figure is from the PR body, a local run before merging: 1639 backend tests at
98.45% coverage. Also merged since `d910186` and not written up here: #196
(Ankit).

**Update 2026-11-20 (Chris, after merging #197), `main` at `ecb04f8`.** This
covers only #197, approved by Hassan on its head (`435bfe7`) with CI green there.
Main was merged into it three times before it landed (after #175/#176, #196, and
#195/#199), each time with conflicts only in `src/test` and the subscription
form, where both sides were kept. The mobile figure is a local `jest --ci` on
`435bfe7` before merging, 1180 tests passing, not re-run on `main`. Also merged
since `d04bcb1` and not written up here: #195 and #198. No push has been
delivered to a real phone yet (that needs an EAS project id and a Firebase
project), so US-13 stays open until one lands.

**Update 2026-11-24 (Chris, for #200, merged by Hassan), `main` at `affe8e4`.**
This covers only #200, approved by Hassan with CI green on its head (`9e70b2d`).
Main was merged into it once before it landed (after #195, #196 and #199), with
a conflict only in the handoff errata, where both entries were kept. The figure
is a local `npm run verify` on that merge before pushing, 1219 Jest tests
passing, not re-run on `main`. Also merged since `ecb04f8` and not written up
here: #201 (Ankit) and #202 (#204 is the write-up for #197). The contrast
report in `docs/qa/contrast-by-screen.md` was generated before #197, #201 and
#202 landed; #208 regenerated it and added Notifications and Category.

**Update 2026-11-24 (Chris, after merging #209), `main` at `edae6a4`.** This
covers only #209, Hassan's notes on #197, approved by Hassan on its head
(`0e32f6d`) with CI green there. Figures are a local run on `0e32f6d` before
merging, not re-run on `main`: 1647 backend tests at 98.45% coverage, 1327 Jest
tests. Also merged since `ecb04f8` and not written up here: #201, #202 and #208.

**Update 2026-11-24 (Chris, after merging #206), `main` at `dcd2f0c`.** This
covers only #206, approved by Hassan on its head (`ed4e051`) with CI green there.
Extraction and the insight card now default to `claude-haiku-5-5` (was
`claude-opus-5-5`), and their prompts are versioned files in
`backend/extraction/prompts/` (extraction is on `extraction_v2`). `python manage.py
eval_suite` runs the golden set, hallucination, consistency, bias and model checks
against thresholds and exits non-zero below any of them. `pipeline.yml` has a new
Eval job on pull requests and manual runs: it replays stored answers for free, and
calls the model only when `christianpivaral` adds the `eval-live` label or runs the
workflow, with the `ANTHROPIC_API_KEY` secret behind the `llm-eval` environment.
The live run on `ed4e051` (run `45513662353`, 2026-11-24) passed every check for
about $0.01; its report is `docs/ai/eval-suite-live.md`, added by this note's PR.
The prompt-injection risk is `docs/ai/prompt-injection.md`, with the fix in #205
(Sprint 4). Also merged since `ecb04f8` and not written up here: #201, #202 and
#208 (#200 and #209 are written up above).

**Update 2026-12-03 (Chris, after merging #217), `main` at `1c6415e`.** This
covers only #217 (closes #78, #80, #15), approved by Hassan with CI green on its
head (`2a9ab5a`). `docs/security/threat-model.md` is the STRIDE threat model and
dependency audit, with the accepted risks. Django admin's path is now
`DJANGO_ADMIN_PATH` (default `admin/`); set it on Render. The mobile lockfile has
`cross-spawn` 7.1.2 and `ws` 7.5.14 / 8.23.1; one high npm advisory (`zod` via
`@expo/cli`) is accepted until the next Expo patch. The README's status, layout and
API sections are current, the System Design Specification has a new §0 *As Built*,
and `docs/project/` holds the submission checklist, the AI-use log and a
retrospective draft. Also merged since `dcd2f0c` and not written up here: #212,
#214 and #216.

**Update 2026-12-04 (Chris, after merging #215), `main` at `480a458`.** This
covers only #215 (Hassan; closes #104, and with it #98, #46, #47 and Epic #38),
approved by Ankit and Chris on its head (`ca11a71`) with CI green there (run
`47130705506`, started by hand because the `pull_request` trigger did not fire
on that branch). Settings now persist: `GET`/`PATCH /me/settings` (currency, time
zone, date format, theme), `GET /currencies`, `GET /timezones`, and an additive
`?currency=` on `GET /analytics/summary` for the confirm sheet's preview, with
separate `currency_unsupported` and `rate_unavailable` codes. Select Currency,
Confirm currency change and Select Time Zone are real screens, and Profile's
theme is applied at launch. `GET /integrations/gmail` reports connected, revoked
or never connected, so Settings shows Reconnect (11 §2.8). Subscription Detail
has "Split This Plan" (11 §2.6), and `mobile/src/test/smoke.test.tsx` is the 11
§3.6 flow through the real navigator. Labels it added follow #212's Title Case.
Figures are local runs, not re-run on `main`: 1725 backend tests at 97.74%
coverage (PR body, 2026-11-29), and 1416 Jest tests in 61 suites on `ca11a71`
(Hassan's merge comment). Also merged since `1c6415e` and not written up here:
#212, #216 and #219 (#218 is the write-up for #217). Export Data, Change password
and Delete account still have no endpoint, and the offline write queue is #213,
still open.

## One line per area

| Area | State |
| --- | --- |
| Backend | Sprint 0 spike (#68): MongoDB, custom user, JWT wiring. Time zone helpers for US-5 (#71). Handoff `04` slice 1 (#90, Chris): the data model, the money engine in `subscriptions/services/`, `operations.py`, and the `seed_demo` and `convert_trials` commands. Slice 2 (#110, Chris): the API contract frozen as OpenAPI 3.1 in `schema.yml`. **Slice 3 (#125, Chris): auth, subscriptions and analytics are real**, scoped to the signed-in user and read from the database. That covers register with emailed verify links, login with lockout (5 failures in 10 minutes locks for 15) and per-IP/per-email rate limits, rotating refresh tokens revoked by `jti`, and a `tv` claim that a password reset bumps to end every session. Analytics are aggregation pipelines, and sums stay in the Decimal money engine. Transactions now use the backend's own `atomic`, so they really roll back. Only the `04 §6a` endpoints (extractions, trials, shared plans, Gmail) still answer from `backend/mocks.py`; they are Rafi's. #125 also added fields to the contract: `summary.converted`, cycle fields on upcoming and price-change items, `has_completed_first_run`, and `PATCH /me`. Follow-ups: #133 counts login failures atomically and adds a MongoDB TTL index so old rows expire; #134 stops a racing failure from shortening a lock; #135 serves the profile only at `/me`, no trailing slash. **#141 (Chris):** `POST /subscriptions` honours an optional `Idempotency-Key`, per user and kept 24 hours by a TTL index. A repeat with the same body gets the original 201, a different body is 409 `idempotency_key_reused`, and simultaneous duplicates retry and all get the winner's subscription (409 `idempotency_key_in_use` if they never settle). **#142 (Chris):** history has a `currency_change` event for any change of currency, carrying the old and new price and currency, so a `price_change` never crosses currencies. Total spent, run rate, spend over time and upcoming use the currency in effect on each date and convert each period separately; total spent is null if a period has no rate. #146 adds the empty merge migration `subscriptions/0004` for the two `0003`s. **889 tests, 98.58% coverage** (`backend-ci` run `40799215800` on `99d1b35`, 2026-10-29). Email goes to the console backend, and rate-limit counters are per process, until Celery and Redis arrive. **#171 (Chris, 2026-11-07):** an hourly Celery task rolls `next_bill_date` forward once a bill has gone by (each owner's local date), then reschedules reminders, so renewal alerts keep coming and the row, detail and sort no longer show a stale date. Each row is re-read inside its transaction with a conditional update, roll-created reminders wait for the next `reminder_time`, and the alert names the bill the reminder was made for. `manage.py roll_forward_renewals [--today]` runs the same code. **#175 (Chris, 2026-11-18):** `GET /analytics/upcoming` also returns `total`, `days` (count and day total per date) and `tracking_since`, additive to the contract. Trials converting in the window are listed but not added in, a total is null when a bill has no rate, and day totals use `round_to_total` so they add up to the month total. **#190 (Chris, 2026-11-18):** `POST /shared-plans` calls `require_edit`, so a family viewer gets 403 `family_cannot_edit`. **#194 (Chris, 2026-11-18):** comments and docstrings only (`dedupe_key` is parsed by `target_date_of`; why `roll_forward_bills` has no index), plus dnspython 2.9.2 for CVE-2026-128089, which had turned Audit red. **#199 (Chris, 2026-11-19):** a price must be a whole number of its currency's minor units (¥1000.50 and $9.999 are refused). The rule is in `Subscription.clean()`, so create, edit (a currency-only change too) and Confirm and track return 400 `price_invalid` on `billing_price`, and confirming a charge checks `amount` against the charge's currency first. No contract change. **#197 (Chris, 2026-11-20):** the server rejects a trial ending today or earlier ("Trial end date must be in the future.", against the user's own today) on create, edit and Confirm and track. **#200 (Chris, 2026-11-24):** `core/tests/test_smoke.py` is the 11 §3.6 smoke test through the API, from register and verify to cancel, checking Home's total at each step. **#209 (Chris, 2026-11-24):** an edit checks a trial end date against the subscription's stored `is_trial` (a paid subscription with an old trial date saves), and `SubscriptionInputSerializer` raises `ImproperlyConfigured` if its context has no `today`. |
| Mobile | **Expo SDK 58 (#136, Hassan):** Expo 58.0.20, React Native 0.88.0, React 19.3.0, Jest 30, Node `^22.13.0`. Handoffs 01–03: Figma tokens with light/dark (#82), the component library with its dev gallery and the 03 navigation tree (#83), AI-epic routes (#85). **Handoff 05 (#113, #119, Chris):** the auth shell, Log In, Create your account, the email-verify screens, the password reset flow, and Face ID / Touch ID unlock. **Handoff 06, Home (#118, Chris):** the dashboard from Figma `4:2901`, with per-section loading, error, empty and stale states; charts use `react-native-svg` directly. **Theme (#126, #128, Hassan):** the 05–07 size and motion tokens, and a four-step display scale: `display.lg` 32 (was 28; Home's hero), `md` 24, `title` 20 (the old `sm`, renamed), and a new `sm` 18 for section headers. `src/api` is still hand-written, not generated from `schema.yml`, so it lacks #125's new fields; #132 (open) generates it. Mocks are on by default (`.env.development`). **562 Jest tests in 19 suites, all passing; 91.58% statement coverage** (`mobile-ci` run `40698905794` on `294794a`, after a clean `npm ci` on Node 22.23.4). The other screens are still placeholders. **#164 (Chris, 2026-11-07):** sign-out, a dead session, sign-in and biometric restore cancel in-flight queries and empty the TanStack cache before touching the token store, so the next account on the phone never sees the last one's data. Home's first-run check counts subscriptions with no exchange rate, and the spend card says how many are not counted. **#175 (Chris, 2026-11-18):** the Calendar tab is real (11 §1): month grid with category dots, the server's month total, a day-grouped charge list, and loading, empty, not-tracking and error states. **#176 (Chris, 2026-11-18):** a `TabErrorBoundary` per tab and a dismissible offline banner above the tab bar (11 §3.3, §3.4; NetInfo feeds `onlineManager`, and `networkMode: 'always'` is a `createQueryClient()` default the test client now inherits). Position and copy are in the handoff errata. **#189 (Chris, 2026-11-18):** Mark paid uses the generated type, and Outstanding says how many shares have no exchange rate. **#194:** Family's Admin badge is `tone="accent"`. **#191:** the flaky trial-reminder test in `ExtractionScreens.test.tsx` now waits for the notification rules. **#197 (Chris, 2026-11-20):** push notifications with `expo-notifications`. The app asks once, only after a save that gets reminders, registers the token with `POST /devices` and removes it on sign out; a Notifications inbox behind a bell on Home shows unread, missed-alert and push-off states, and a tapped push opens its subscription through `linking.ts`. `FEATURE_PUSH` is on. Add Subscription has a Free trial switch (US-12). **#200 (Chris, 2026-11-24):** `src/navigation/themeContrast.test.tsx` opens every screen in 05–11, plus the main empty and error states, in light and dark, and fails on text under AA on its ground or on a token from the other theme (11 §3.5); the report is `docs/qa/contrast-by-screen.md`. The Shared plans owed caption is `text`, and catalog service marks get a dark pair from `brandColorsFor` (handoff errata). **#209 (Chris, 2026-11-24):** a sign-out whose device DELETE fails after the 3 s timeout no longer leaves an unhandled rejection. |
| CI | `mobile-ci` (job `verify`) and `backend-ci` (jobs `backend-verify` and `backend-audit`). Both workflows green on `294794a` (runs above). **`backend-audit` fails on `main`** but is `continue-on-error` and not a required check; see the gaps below. #136 raised Jest's per-test timeout to 20s, because CI's Jest cache is always cold and the first test in each worker to load `Animated` took 6–7s on SDK 58. |
| Protection | Ruleset `main-protection`, re-read from the GitHub API on 2026-10-28 and unchanged: PR + 1 approval (stale approvals dismissed), squash only, linear history, threads resolved, no deletion or force-push, and required status checks `verify` and `backend-verify`. `hassan47khan` is the sole bypass actor, `bypass_mode: always`; see the gap below. |
| Docs | Spec and design critique in `docs/design/`; Figma is the appearance source (#82). Developer handoffs `00`–`12` in `docs/handoff/` (#85). #128 amended `01 §4` with the four-step display scale. Root `CLAUDE.md` records the Decimal128, contract, sessions, transactions, today and charts decisions and the backend commands; `04` belongs to Chris (#109). The README and `mobile/CLAUDE.md` say SDK 58 (#136). |
| Vault | This vault is committed at `Capstone_CSC325/` and shared. Since #86, root `CLAUDE.md` and `AGENTS.md` tell every AI to read it first. Session logs in `04 - Logs/` are local-only and gitignored, and whoever merges a PR updates this note. |
| Stories | Not re-counted. Slice 3 gives US-1/US-2 (auth) a real backend, and Home reads real analytics when mocks are off. No story has been verified end to end against the real API on a device. |

## Layout

```
backend/     Django 6.1 + DRF on MongoDB
  config/    settings, urls, the ObjectId-keyed contrib app configs
  core/      health check, landing page, contract.py (error envelope, money fields), clock.py (today_for)
  accounts/  custom User, /me, auth (register, verify, login, refresh, reset), UserSettings, time zone helpers
  subscriptions/  data model (04 §1), seed.py, operations.py, analytics pipelines, management commands
    services/  money engine: cycles, money, trials, validation (plain Python)
  mongo_migrations/  admin, auth, contenttypes migrations for Mongo
  mocks.py   the 04 §6a endpoints only (extractions, trials, shared plans, Gmail)
  schema.yml generated OpenAPI 3.1 contract; CI fails if it drifts
mobile/      Expo SDK 58 (RN 0.88), TypeScript strict, React Navigation 7, TanStack Query
docs/design/ specification, design notes, retired prototype PDF
docs/handoff/  developer handoff specs 00–12 (outrank Figma)
Capstone_CSC325/  this Obsidian vault, shared team notes
docker-compose.yml  single-node Mongo replica set, used locally and by CI
.github/workflows/  mobile-ci.yml, backend-ci.yml
CLAUDE.md    root rules for every AI session
AGENTS.md    same rules for Codex, Copilot and Cursor; points to CLAUDE.md
```

## What is actually verified

**Backend — on GitHub's runners**, run `40698905839` on `294794a`, 2026-10-28:
841 tests passed, 98.60% coverage against a 90% floor. Ruff, `makemigrations
--check` and `spectacular --validate` were clean on #133–#135's branches,
per those PRs. #125 also reports a manual pass after `seed_demo`: logged in and
read the real endpoints at SEED_TODAY, getting $129.20, the 43/31/16/5/3/2
split, Netflix total $433.69, EUR €118.56 and the Hulu and Netflix alerts.
Details in [[Backend CI]].

**Mobile — on GitHub's runners**, run `40698905794` on `294794a`, 2026-10-28:
`npm ci`, ESLint, Prettier, `tsc` and `jest --coverage --ci`, 562 tests
passing. Before merging, #136 replayed that job in a clean copy under npm
10.9.9 with a cold cache, and ran `npx expo export -p android`.

**Device:** an Android emulator pass on SDK 58, 2026-10-27, before #136 merged
(Expo Go 58.0.5, `Pixel_10_Pro`, Android 17, mocks on). Log In rendered and
showed its incorrect-password state. Logging in as `alex@subtrak.test` reached
Home with the seed figures. The Settings tab and the FAB's Add subscription
modal opened, with no JS warnings or errors. The earlier Expo Go pass for
handoffs 01–03 (2026-10-19, reported by Hassan; checklist in [[Open Decisions]])
covered themes, Reduce Motion, the largest text size, the modal flow and deep
links. **Not** verified: iOS on SDK 58; any real device on SDK 58; biometric
unlock (see below); the app against the real backend; on-device contrast,
SecureStore and keyboard behaviour.

## Known gaps in the repo itself

Re-checked against `main` at `294794a` on 2026-10-28 unless noted.

- **`backend-audit` fails on `main`.** `pip-audit` reports CVE-2026-106435 in
  `pymongo` 4.18.2 (fixed in 4.18.3) and CVE-2026-114605 in `dnspython` 2.8.0
  (fixed in 2.9.0), both pinned in `backend/requirements.txt`. They were
  published after #135's green run, not caused by #136. Backend is Chris's.
  Mobile has its own `npm audit`: 18 vulnerabilities (14 low, 4 high), reported
  by #136's install and not triaged.
- **Biometric unlock cannot be reached from the UI.** It only appears after a
  Log Out that parks the refresh token (`signOut({ park: true })`), and no
  screen calls that yet. Log Out belongs in Settings (09), which is a
  placeholder, so #119's Face ID flow has never run in the app. Found
  2026-10-27 during #136's emulator pass.
- **The mobile client is behind the contract.** `src/api` is hand-written and
  lacks #125's `summary.converted`, the cycle fields and `PATCH /me`. #132
  (open) generates it from `schema.yml`. Until then Home still infers
  conversion from upcoming bills' currencies, which misses subscriptions with
  no bill in the next 30 days (#118).
- **`mobile-ci` uses `actions/*@v4`.** GitHub now forces those onto Node 24
  and warns that their Node 20 runtime is deprecated. `backend-ci` is already
  on v7. Seen in run `40698905794`.
- **Three merged components still draw off-spec.** #126 added the tokens but
  changed no consumer, because the screens belong to Chris. Until he swaps
  each stand-in and deletes its `TODO(tokens)` marker: `AuthShell`'s nav bar
  is 56 where 05 §10 says 64 and its brand mark 28 where it says 30;
  `StatusIcon`'s glyph is 48 where 05 §4 says 34, and enters over 300ms where
  05 §10 says 400; `CategoryDonut`'s ring is 88 with a 12 stroke where
  06 §2.3 says 90 and 14, and sweeps over 350ms where 06 §7 says 600. The
  34px glyph drawn at 48 and the half-speed sweep are visible on a device.
- **One `TODO(tokens)` comment is stale.** Since #128, `displaySm` is 18/24,
  so Home's section titles already render what 06 asks for, but
  `HomeSections.tsx:416` still says "displaySm (20/28) is the nearest". The
  one-line deletion is Chris's. #128's tracking value for 18 (-0.25) was
  interpolated, not measured; confirm it against Figma.
- **Root `CLAUDE.md` contradicts the ruleset on direct commits.** It says
  `main` "cannot take a direct commit", but `hassan47khan` holds an `always`
  bypass on `main-protection`. Either drop that bypass so the sentence is
  true, or describe it as an emergency bypass and say when it may be used.
  Raised 2026-10-23, still open.
- **`ubuntu-latest` is not pinned** in either workflow. Not re-checked which
  image the runs got. Pin on purpose, or expect the Ubuntu 26 switch.
- **41 remote branches**, most of them merged feature branches and past
  Repo State branches. They can be deleted.
- Carried over, not re-checked: Scrum Master and Product Owner are still
  unassigned in the README, which blocks several rows of [[Open Decisions]];
  the CI secret key is 20 bytes, so backend runs log `InsecureKeyLengthWarning`s;
  the per-IP auth throttle keys on `REMOTE_ADDR`, so behind a proxy it needs the
  real client address (#133); revoked `jti` rows have `expires_at` but no TTL
  index or cleanup job yet (#125, #133); endpoints the screens need but the
  contract lacks: categories, the service catalog, `/me/settings`, notification
  rules, Gmail status, cancel-guide content and `/analytics/insight` (#110).

## Links

[[Sprint Map]] · [[Open Decisions]] · [[Sprint 0 — Backend Spike]] · [[Backend CI]] · [[Phase 0 — Mobile Scaffold]]
