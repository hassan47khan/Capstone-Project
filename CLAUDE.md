# SubTrak — CLAUDE.md (starter; keep this short)

**What:** mobile subscription tracker. Expo (React Native, TypeScript strict) + Django/DRF + MongoDB Atlas.
**Specs:** the file(s) for your task live in `docs/handoff/` (numbered `01`–`12`; only the ones assigned to you are present). Read your file plus the prerequisites it lists. If a spec points at a file that is not in `docs/handoff/`, stop and say so instead of guessing. Spec > Figma > screenshots.

## Team notes (Obsidian vault): read first, update last
- **Before starting:** read `Capstone_CSC325/SubTrak.md`, then `Capstone_CSC325/00 - Project/Repo State.md`, then your newest local log in `Capstone_CSC325/04 - Logs/` if one exists.
- **Before finishing:** write a session log to `Capstone_CSC325/04 - Logs/`, named by date and branch slug, e.g. `2026-10-21 hassan-feature-x.md` (template: `Capstone_CSC325/99 - Templates/Log Entry.md`). Logs are gitignored and local-only; never commit them. Do not name logs by person and day, because one person can run several sessions on different branches.
- **Repo State:** never edit `Capstone_CSC325/00 - Project/Repo State.md` on a feature branch. It describes only what is on `main`; unmerged work goes in the PR description. Whoever merges a PR updates Repo State right after the merge, in a small follow-up PR to `main` (`main` is protected, so it cannot take a direct commit). Conventions: `Capstone_CSC325/CLAUDE.md`.
- Specs, README and `mobile/CLAUDE.md` outrank the vault. If a note disagrees with them, fix the note.

## Stack (settled)
React Navigation 7 · React Native StyleSheet with tokens from `src/theme` · TanStack Query over the generated TS client · TypeScript strict · simplejwt (rotating refresh in `expo-secure-store`).

## The six rules
1. Never store or hand-write a total; the server computes it (money engine, `04`). The client never sums.
2. Money is Decimal end to end; round only at presentation.
3. `color.danger` is for errors and destructive actions only.
4. The FAB is the only add affordance.
5. No blank screens: every list/data view has loading, empty and error states.
6. No hardcoded colors, sizes or spacing outside `01` tokens.

## Ownership
Hassan: `src/theme`, `src/components`, `src/api` · Chris: `src/navigation`, auth screens, Home, `backend/` (04 and `04 §6a`), ai, calendar, family · Ankit: subscriptions, analytics, settings.
Changed 2026-10-22: `04` moved to Chris; nothing else moved.
Changed 2026-11-29: `10`, `11` and `04 §6a` (ai, calendar, family, sharing, extraction) moved to Chris. That leaves Chris holding everything except Hassan's `00`–`03`/`src/api` and Ankit's `07`–`09` — worth remembering before assigning anything new. Both changes are in `12 §1` with their reasoning, and in the decision records in `Capstone_CSC325/01 - Planning/Open Decisions.md`.
Need a change in someone else's folder? Stop and ask.

## Commands
(fill in: install, start, typecheck, lint, test, regenerate API client)

Backend, from `backend/` with MongoDB up (`docker compose up -d --wait` at the repo root):
- Install: `pip install -r requirements-dev.txt`
- Lint: `ruff check .` and `ruff format --check .`
- Test: `pytest --cov --cov-fail-under=90`
- Migrations: `python manage.py makemigrations --check --dry-run`
- OpenAPI: `python manage.py spectacular --file schema.yml --validate`
- Seed DB: `python manage.py seed_demo [--today YYYY-MM-DD]` (resets and reloads the 04 §4 dataset; demo users log in with `subtrak-demo`). Run the server with `SUBTRAK_TODAY=2026-10-01` to see the seed figures.
- Trials: `python manage.py convert_trials` (the 04 §6a conversion job)

## Decisions log
- **Decimal storage:** money is `DecimalField`, stored as BSON Decimal128, never a float or scaled integers. The round trip is asserted in `subscriptions/tests/test_models.py`. Money is rounded half-up only at presentation, via `round_money` (`round_to_total` when lines are shown next to their total).
- **API contract (04 slice 2):** `backend/schema.yml` (OpenAPI 3.1) is frozen. Paths have no trailing slash; errors are `{"error": {"code", "message", "fields"}}` (`core/contract.py`); computed money is `{amount, currency}` in the display currency. Every endpoint is real and scoped to the signed-in user; the last mock (shared plans) was replaced by `subscriptions/sharing.py`, and `backend/mocks.py` is gone. Additions to the contract are additive only.

- **Sessions (04 slice 3):** every token carries a `tv` claim checked against `users.token_version`, and a password reset bumps it, ending every session. Refresh rotates, and a used or logged-out refresh token is revoked by `jti` in `revoked_refresh_tokens`. This replaces simplejwt's blacklist app, which can't run on MongoDB.
- **Transactions:** use `django_mongodb_backend.transaction.atomic`. Django's own `transaction.atomic` is a no-op on this backend.
- **Today:** use `core.clock.today_for(user)`, the user's local date. `SUBTRAK_TODAY` pins it, and every test runs at SEED_TODAY.

- **Charts:** drawn with `react-native-svg` directly, no chart library. It is already a dependency, works in Expo Go, and the charts are simple shapes (Home's donut first; Analytics' bars and the price-history step line follow).

- **AI input path (11 §2.1):** Gmail only, read-only (`gmail.readonly`, the narrowest scope that can search), Google OAuth in Testing mode; Outlook hidden for the MVP; no pasted text. The pipeline is input-agnostic (`raw_text → fields`, `backend/extraction/pipeline.py`) so the eval runs on fixtures. Values not found in the email are blanked and flagged, confidence is computed from checks, and nothing auto-creates: only "Confirm and track" writes a subscription.
- **Retention (11 §2.9):** the snippet the review screen quotes (≤ 300 characters) lives on a pending extraction with a **24-hour TTL index**, deleted sooner on confirm or discard. Afterwards only the extracted fields and a SHA-256 of the message id, salted per user, remain; email bodies are never stored. Refresh tokens are Fernet-encrypted and access tokens are never stored. Disconnect revokes at Google and deletes every pending extraction. Why: email is as sensitive as the health data dropped from LabelLens, so we keep the minimum for the minimum time.

- **Price-increase alerts (US-19):** only a confirmed charge raises one, never a price edit. When bills pass, the roll-forward job writes an unconfirmed `Charge` for the latest one at the price on file (an older bill never alerts or moves the price); `POST /charges/{id}/confirm` with a higher amount moves the price (a revision dated the charge) and queues a `price_increase` reminder due now, if the user's Price changes rules want it (threshold compared in the display currency, "changes > $X"). Amounts are compared in the charge's own currency; a currency switch since is flagged `needs_review`, not compared.
- **Family privacy (10 §2): option A, a private flag per subscription.** A private subscription still counts in the family total and the member's total, but anyone else in the family (admins included) sees only its amount, as "Private subscription": no name, mark, category or date. Admins see other members' subscriptions; members and viewers see only their own. Others' totals, and the family total, need `can_view_family_total`. Why: it keeps the useful aggregate while hiding what a subscription list can reveal (therapy, dating, job hunting). Permissions are enforced by the API (`family/permissions.py`), not just the UI.

- **Display settings live at `/me/settings` (09 §1, §6).** `GET`/`PATCH /me/settings` carries `currency`, `timezone`, `date_format` and `theme`; `PATCH /me` stays profile-only (`name`, `has_completed_first_run`). Neither `04 §5` nor `09` names a path, so this is a choice: it sits under `/me` beside `/me/notification-rules`, which set that precedent. Changing the currency needs no other work — every total is converted at the boundary from `settings_for(user).display_currency` (`subscriptions/presenters.py`), so the next analytics read comes back converted. `GET /currencies` is the one list of display currencies (`fx.SUPPORTED_CURRENCIES` plus each stored rate's date), and `currency_unsupported` and `rate_unavailable` are separate codes because one is a product decision and the other is temporary.
- **Time zone offsets are computed server-side (09 §4).** `GET /timezones` returns the canonical zones grouped by region (407 with tzdata 2026.5; obsolete spellings such as `Asia/Calcutta` are filtered out so no place appears twice), each with the UTC offset in force, and the picker shows a live clock as `Date.now() + offset`. Why: Hermes ships a cut-down ICU, so `Intl` with a `timeZone` answers differently on a phone and under Jest — the same trap `mobile/src/api/format.ts` documents for money. The cost is that the list goes an hour stale across a DST change until refetched, so it is never persisted.
- **Money is previewed, never recomputed, for a currency switch (09 §3).** `GET /analytics/summary?currency=` returns the same totals in another display currency without saving, so ConfirmCurrencyChange shows the engine's own before and after. Converting a rounded total instead would be a cent out: $129.20 → €118.57, where the engine converts each row unrounded and rounds the sum once for **€118.56**. The mock fixtures carry the measured server figures for the same reason (`mobile/src/test/contractFixtures.ts`); nothing in the test suite does money math.
- **A free trial is billed from the day it ends.** `Subscription.first_bill_on` (the later of `start_date` and `trial_ends_on`) anchors the bill schedule, the run rate and total spent. Anchoring on `start_date` charged people for the free days. A trial converts on its end date in the owner's time zone, not in UTC.
- **An event's day (`core.clock.event_day`):** exactly midnight UTC is a calendar day somebody chose and is that day everywhere; any other time falls on the user's own local day. The app's `dateOf` (`features/subscriptions/priceHistory.ts`) follows the same rule on the phone's clock.
- **Scheduled jobs without a worker (`core/housekeeping.py`):** Render has no free worker, so with no `REDIS_URL` the API runs the beat jobs itself, on a background thread started by a request. It is a fallback: while the free API is asleep nothing runs, and the jobs catch up at the next request. With `REDIS_URL` set it turns itself off and the worker does everything.
- **Account endpoints (09 §6):** `POST /me/password`, `GET /me/export?type=csv|json`, `POST /me/delete`. A wrong password is a **400** `password_incorrect`, not 401, because the app answers a 401 by refreshing and retrying. Changing the password ends every session and returns this phone's new pair. Deleting is immediate and for good, and asks for the password as well as the word DELETE: typing a word proves intent, not identity. A sole admin with other members gets 409 `last_admin` first. The export is a file as text inside JSON, so it goes through the same client and contract as everything else.
- **Summaries (09 §5):** the weekly summary goes out on Mondays and the monthly report on the chosen day, at the user's reminder time and in their zone, over the channels they picked. One missed by more than 48 hours is skipped, and switching one on starts with the next one.
- **Hide names in push (`hide_names_in_push`):** the push says what kind of alert it is and never which subscription; the in-app inbox still names it.
- **Caller's address (`CLIENT_IP_HEADER`):** behind a proxy, `REMOTE_ADDR` is the proxy, so every user shared one per-IP login limit. On Render it defaults to `CF-Connecting-IP`. Only name a header the proxy always overwrites, or a caller can choose their own address.

## Figma
Newer file `IKYivyJtmBYzJNQ7g8qPGc` for everything except Home. Home = `4:2901` in the original file `kyUS7F8bg4x7GpcPEF4UDN`. Never build `113:641` or `113:765`.
