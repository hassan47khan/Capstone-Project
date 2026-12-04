---
status: open
owner: Hassan
updated: 2026-11-29
---

# Open Decisions

From specification section 15, with what Sprint 0 has since settled marked.
Several rows have no owner because team roles are still unassigned — that is
itself the first thing to fix.

## Settled by Sprint 0

| Decision | Outcome |
| --- | --- |
| Repository layout | Done. Django in `backend/`, Expo client in `mobile/`. |
| Django ↔ `django-mongodb-backend` pairing | Holds on 6.1. No fallback to 6.0 needed. See [[Sprint 0 — Backend Spike]]. |
| Local and CI MongoDB topology | Single-node replica set via `docker-compose.yml`, both places. |
| Category taxonomy (2026-10-19) | Handoff 04's seven: entertainment, productivity, ai-tools, cloud-storage, news-media, health-wellness, other. Spec enum amended. See [[Open Decisions#2026-10-19 Figma retheme and handoffs 01-03|2026-10-19 decision record]]. |
| Slice owners (2026-10-22) | `04` to Chris. `04 §6a` still Rafi, `src/api` still Hassan, and `05`–`11` unchanged: Chris `05`–`06`, Ankit `07`–`09`, Rafi `10`–`11`. See the [[Open Decisions#2026-10-22 Slice owner for 04|2026-10-22 decision record]]. |
| Appearance source (2026-10-19) | The Figma file `kyUS7F8bg4x7GpcPEF4UDN` replaces the PDF prototype. |
| Email provider (2026-10-25) | Resend, chosen by Hassan. Carries verify-email, password reset and the shared-plan "Remind" mail (`04 §5`, `11 §2.6`). The API key lives in the gitignored `backend/.env`, never in the repo. Not wired yet: `backend/` mail sending is slice 3 (Chris). Open sub-question: send from `onboarding@resend.dev` (own address only) or verify a domain before the demo. |
| Hosted database (2026-10-25) | MongoDB Atlas cluster `subtrak` with an IP allowlist, set up by Hassan. Connection string is `MONGODB_URI` in `backend/.env`. Local dev and CI still use the Docker replica set. |
| Slice owners (2026-11-29) | `10`, `11` and `04 §6a` move from Rafi to Chris; nothing else moved. See the [[Open Decisions#2026-11-29 Rafi's slices move to Chris|2026-11-29 decision record]]. The 2026-10-22 row above is left as written — it records what was true then. |
| Settings endpoint path (2026-11-29) | `GET`/`PATCH /me/settings`, chosen by Hassan; `PATCH /me` stays profile-only. **Needs Chris's confirmation** as the `04` owner — see the [[Open Decisions#2026-11-29 Where display settings live|2026-11-29 decision record]]. |
| Push transport (2026-11-29) | Expo Push Service, as the spec recommended. EAS project `@khanh047s-team/khanh047` and a Firebase project for `edu.csc325.subtrak` now exist, so US-13 is unblocked; no push has reached a real phone yet. |

## Still open

| Decision | Recommendation in the spec | Owner | Needed by |
| --- | --- | --- | --- |
| Team roles — Scrum Master and Product Owner | — | Team | **Now.** Blocks every Product Owner row below. *Per-sprint slice owners are settled; see the table above.* |
| Does SubTrak clear the guidelines' "expense organizer" exclusion? | Ask the instructor, framing the LLM extraction, splitter and reminder pipeline as the substance; get it in writing | Product Owner | Before Sprint 1 planning |
| How Sprint 0 counts against the five-sprint requirement | Ask the instructor | Scrum Master | Sprint 0 |
| Named real users for the Week 3 requirements work | Name three actual people matching the personas, schedule the questions | Product Owner | Sprint 0 |
| Participant accounts vs guest link (US-15) | Require registration, as designed in section 6 | Product Owner | Sprint 1 |
| Totals treatment — trials excluded, shared plans at full price with an "owed to you" line | Adopt as written in section 9 | Product Owner | Sprint 1 |
| Account deletion and data export | Small epic in Sprint 5 | Product Owner | **Sprint 2 planning — now overdue.** `09 §6` specifies all three (Export Data, Change password, Delete account with a typed double confirm) and none has an endpoint, so three DoD boxes cannot be ticked. Needed before any store release: Google Play requires in-app account deletion. Hassan's recommendation is to do it *after* the on-device verification pass, since nobody demos deleting their account. |
| Push transport | Expo Push Service, Android-first for demos | Team | Sprint 0 |
| LLM provider, model and daily cost cap | One vision-capable small model, per-user daily cap and a kill switch | Team | Sprint 2 |
| Contract reminder window counted back from the notice deadline (US-18) | Confirm the literal reading in section 8 | Product Owner | Sprint 4 planning |
| Is Family (`10`) cut? | `10` itself recommends cutting it and spending the time on `11 §2`, which is now built | Team | **Before Sprint 5.** Two screens (`§3.2` Family settings, `§3.7` Currency & billing) are all that is left of it. Everything else in `10` is built. |
| Help & Support destination (`09 §1`) | — | Team | Before the demo. The row is specified but no link has been chosen, so it is not built. |

## Raised by the design review, not in the spec

From `docs/design/README.md`:

- The prototype's subscription detail screen shows a **"Payment method —
  Visa ····4242"** row. No such field exists in the data model and SubTrak never
  asks for card details — it is the one promise the product makes. Either the
  prototype drops the row or the privacy claim changes. Needs the Product
  Owner. Flagged in [[Phase 0 — Mobile Scaffold]] and still unanswered.
- Two further Settings rows in the prototype have no backing field.
- ~~The prototype's demo categories do not match the spec's set.~~ Settled
  2026-10-19; see the table above.
- The price-increase banner belongs to Epic H, not the dashboard.
- **Epic numbering disagrees** (raised 2026-10-19). The developer handoff calls
  Home "Epic B" and Settings "Epic E", but [[Sprint Map]] uses Epic B for Settings
  and Epic C for the dashboard. Nothing has been renumbered. Pick one scheme
  before handoff files 05 onward are turned into issues, or stories will be
  filed under the wrong epic. More pressing since PR #75: the route names now
  follow the handoff (Home, Calendar, Analytics, Settings), so the code and the
  handoff agree and only the Sprint Map uses the older epic letters.

## Decision records

### 2026-10-22 Slice owner for 04

From reviewing [#90](https://github.com/hassan47khan/Capstone-Project/pull/90),
which delivered `04`'s models, money engine, seed and money tests. Chris built
it; `12 §1` and the root `CLAUDE.md` both still said `04` was Hassan's.

- **`04` moves to Chris.** *Why:* he has already built slice 1, and with `01`–`03`
  merged the backend was all that remained of Hassan's critical path. Taking it
  back would mean either rewriting working code or rubber-stamping it. `04 §6a`
  stays with Rafi. `src/api` stays with Hassan, generated from Chris's schema —
  so the seam is the OpenAPI file, not the client.
- **`06` (Home) stays with Chris**, and `07`–`09` with Ankit, `10`–`11` with
  Rafi — the original split, unchanged. Moving `06` to Ankit was considered and
  rejected by Hassan on 2026-10-22: `04` plus `03`, `05` and `06` does put the
  backend, the contract everyone mocks against and Home on one person, and
  `06`/`08` sharing one chart contract (`08 §3`) stays a cross-person seam. Both
  are accepted. The mitigations are the contract-freeze-first order below, and
  agreeing the chart library on day one — Ankit reuses Chris's CategoryCard
  rather than building a second one.
- **The contract freeze comes before the endpoints.** *Why:* `05`–`11` all
  list `04` as a prerequisite. Frozen OpenAPI shapes plus a mock let three
  people start; working endpoints behind an unfrozen contract unblock nobody.
  `12 §2.1` is rewritten to put it first, which is the order that section
  always had — #90 did the money engine first instead.
- **Category percentages.** `04 §4.3`'s six shares add to 99.99, and #90's tests
  asserted that. `06 §2.3`, `06 §2.4` defect 4, `08 §3` and the system design's
  "Category breakdown (US-8)" all require integers summing to exactly 100 by
  largest remainder. *Outcome:* `04 §4.3` now states both — the exact shares and
  the displayed integers (43/31/16/5/3/2) — and the engine supplies the integers
  so no screen rounds its own. The prototype's legend summing to 88 is what that
  duplication produces.
- **Two spec errors fixed in the same pass**, both found by #90: `04 §4.2` said
  Headspace's next bill is 2026-12-15, which no every-2-months schedule on the
  15th can produce at `SEED_TODAY` (it is 2026-10-15); and `04 §3.4`'s example
  claimed early rounding turns Alex's total into $129.21, which it does not.

### 2026-10-19 Figma retheme and handoffs 01-03

Moved here from that day's session log, which is now local-only.

- **Appearance source.** Retheme the Phase 0 client to the Figma file
  `kyUS7F8bg4x7GpcPEF4UDN` and adopt its variable names (`paper`→`bg`,
  `ink`→`text`, `ink2`/`ink3`→`textMuted`, `sunken`→`surface2`,
  `line`→`border`). DM Serif Display and DM Sans replace Newsreader and Hanken
  Grotesk. Radius is 6 everywhere; the Figma buttons are 5 and were normalized.
  Light and dark themes have identical token names. *Why:* the developer
  handoff makes Figma the appearance source, and the team chose a retheme over
  keeping the PDF look. *Outcome:* merged in #82 (first opened as #73).
- **Category taxonomy.** Handoff 04's seven categories. *Why:* adopt them now,
  while the backend has no Category model. *Outcome:* the spec enum is amended
  in `docs/design/`, and a null category still reads "Uncategorized" (US-8).
  Merged in #82.
- **Contrast.** Muted text is never placed on `surface2`, because that pair is
  4.28:1. *Outcome:* the `Badge` neutral tone and unselected segments use
  `text`. The contrast suite runs for both themes.
- **Handoffs 02 and 03.** Adopt 03 exactly: no Welcome screen, no Subscriptions
  or Insights tabs, and no Family tab route. Use React Native's built-in
  Animated rather than Reanimated; the only new native dependency is
  `@react-native-community/datetimepicker`. *Outcome:* stacked PRs #74 and #75,
  which landed on `main` in #83.
- **Deliberate deviations from 02**, also listed in `GalleryScreen.tsx`:
  borders use `borderControl` (WCAG 1.4.11); SectionHeader is 12px, not 11;
  unselected segments use `text`; the toast follows the Figma symbol;
  CurrencyField emits a decimal string, not minor units; DateField uses a fixed
  format until `date_format` exists.
- **Done 2026-10-19: device pass in Expo Go. Result: all passed.** Covered
  fonts before first paint, the gallery in both themes and the live light/dark
  flip, Reduce Motion, the largest text size (including the segmented → Select
  fallback), FAB → modal → X, the discard prompt, and deep links on cold start
  and from the background. Result reported by Hassan on 2026-10-20; no
  screenshots or device details were recorded.

## Links

[[Sprint Map]] · [[Repo State]] · spec section 15


### 2026-11-29 Where display settings live

From building `09`'s Display group and Profile's theme control
([#215](https://github.com/hassan47khan/Capstone-Project/pull/215)).

Before this, nothing a user chose in Settings survived a restart: `PATCH /me`
accepted only `name` and `has_completed_first_run`, and Select Currency,
Confirm currency change and Select Time Zone were still placeholder screens.

**Decision.** `GET`/`PATCH /me/settings` carries `currency`, `timezone`,
`date_format` and `theme`. `PATCH /me` stays profile-only.

**Why a new path rather than extending `PATCH /me`.** Neither `04 §5` nor `09`
names one, so it had to be chosen. `/me/notification-rules` already set the
pattern of putting the caller's own settings under `/me`, and keeping the
profile endpoint to identity fields means a settings write can never
accidentally touch the name or the first-run flag.

**Open:** Chris owns `04` and the frozen contract, so this needs his
confirmation. If he would rather fold it into `PATCH /me`, the change is small
and the client reads one typed object either way — but it should be settled
before anything else is added to the contract, because additions are
additive-only.

Two related choices fell out of the same work, both recorded in root
`CLAUDE.md` rather than here because they are implementation rules, not team
decisions: time zone offsets are computed server-side (Hermes ships a cut-down
ICU, so `Intl` with a `timeZone` disagrees with Jest), and a currency switch is
previewed through `GET /analytics/summary?currency=` rather than recomputed on
the client, which would be a cent out.


### 2026-11-29 `10`, `11` and `04 §6a` move to Chris

`10`, `11` and `04 §6a` — the AI epic, Calendar, the system-state pass, Family,
and the extraction/Gmail/trials/shared-plans backend — move from Rafi to Chris.
Nothing else moved: `src/api` stays Hassan's and `07`–`09` stay Ankit's.

**Why this is less disruptive than it sounds.** Almost all of it is built and
merged: `11 §2` (the graded AI epic) including the eval suite, `11 §1`
(Calendar), the `11 §3` state components, and every part of `10` except its two
admin screens. So this is mainly a question of who owns and reviews that code,
not who writes it.

**Why it still needs watching.** Chris now holds `04`, `04 §6a`, `05`, `06`,
`10`, `11` and `src/navigation` — the contract everyone mocks against, both
backends, the auth screens, Home, Calendar and the graded requirement. Risk 1
in `12 §2` was already that whoever holds `04` sits on everyone's critical
path; that is now true of nearly the whole project. Two consequences worth
planning around:

- **Three seams collapsed into one person.** Settings rows → Shared plans /
  Connected email, the Trial AlertCard on Home, and the Analytics AI-insight
  card each had two owners. A seam inside one head needs no agreement,
  but it gets no second opinion either, so those are worth naming explicitly in
  review.
- **Review capacity is now the constraint, not authorship.** `main` takes one
  approval and nobody can approve their own work, so with three people the
  practical reviewers for any given pull request are one or two.

**The obvious cut.** Family's two remaining screens (`10 §3.2` Family settings,
`§3.7` Currency & billing). `10`'s own preamble recommends cutting Family, it
is not graded, and `11 §2` — the thing it said to spend the time on — is
finished. There is a row for this in *Still open* above.
