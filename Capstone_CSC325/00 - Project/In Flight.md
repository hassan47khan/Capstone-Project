---
status: current
owner: Hassan
updated: 2026-11-29
---

# In Flight

What is open right now and who is blocked on what. [[Repo State]] describes
only `main`; this note covers the pull requests that have not landed, so it
goes stale fast — check the dates and the PR list before trusting a row.

Written 2026-11-29 after an audit of handoffs `01`–`12` against `main`.

**Ownership change, same day:** `10`, `11` and `04 §6a` moved to Chris.
Recorded in root `CLAUDE.md`, `12 §1` and
[[Open Decisions#2026-11-29 10, 11 and 04 §6a move to Chris]]. Almost all of
that work is already built and merged, so what moved is ownership and review,
not a backlog — but it does leave Chris holding everything except Hassan's
`00`–`03`/`src/api` and Ankit's `07`–`09`.

## Open pull requests

| PR | What | Author | State |
| --- | --- | --- | --- |
| [#212](https://github.com/hassan47khan/Capstone-Project/pull/212) | Review banner, tappable category bars, Title Case labels | Chris | **Changes requested** (Hassan) |
| [#213](https://github.com/hassan47khan/Capstone-Project/pull/213) | Subscriptions: save offline and sync on reconnect (`07`, `11 §3.4`) | Ankit | **Changes requested** (Hassan) |
| [#214](https://github.com/hassan47khan/Capstone-Project/pull/214) | EAS Build for Android: `eas.json`, project link, dev client | Hassan | CI green, **needs a reviewer** |
| [#215](https://github.com/hassan47khan/Capstone-Project/pull/215) | Settings persist; Gmail Reconnect; Split this plan; the `11 §3.6` smoke test | Hassan | CI green, **needs a reviewer** |

`main` is protected and takes one approval, so #214 and #215 cannot land until
someone other than Hassan approves them. Both are green on every check.

## What each of us needs to do next

### Chris

- **Confirm or change the settings endpoint path.** #215 adds
  `GET`/`PATCH /me/settings` rather than extending `PATCH /me`. You own `04`
  and the frozen contract, so this is yours to settle; the reasoning is in
  [[Open Decisions#2026-11-29 Where display settings live]]. Contract additions
  are additive-only, so it is worth settling before more is added.
- **#215 touches your folders:** `backend/accounts`, `backend/subscriptions`,
  `src/navigation/types.ts`, `App.tsx`, and two placeholder titles in
  `navigation.test.tsx`. Flagged rather than assumed — say if you want any of
  it split out.
- **#212 has changes requested.** Two real bugs: the Category screen's back
  button says "Home" but returns to Analytics, and Home's category bars fall
  under the 44pt touch minimum once a user has 7+ categories, because nothing
  caps the list and `06 §2.3` asks for the tail to be grouped into "Other".

**Now also yours (`10`, `11`, `04 §6a`):**

- **Gmail "Reconnect" is built** (`11 §2.8`). The backend already marked a
  withdrawn grant revoked — its own comment said *"so Settings can show
  Reconnect"* — but there was no endpoint to ask, so nothing could. #215 adds
  `GET /integrations/gmail` with three states (never connected, connected,
  withdrawn) and wires both Settings and Connect email. The folders are
  `features/extraction`, `features/sharing` and `backend/extraction`.
- **Family is all but done, and the recommendation is to leave it cut.**
  Everything in `10` is built except the two admin screens (`§3.2` Family
  settings, `§3.7` Currency & billing). `10` opens by recommending Family be
  cut in favour of `11 §2`, which is finished. There is an Open Decisions row
  asking the team to make that official.
- **Three seams are now inside your own head** — Settings rows → Shared plans /
  Connected email, the Trial AlertCard on Home, and the Analytics AI-insight
  card. Each had a second owner before. No agreement needed any more, but no
  second opinion either, so worth calling out in review.

### Ankit

- **#213 has changes requested, and one finding is data loss.** Signing out or
  switching accounts mid-sync writes an empty list under the old user's key, so
  their other queued saves are never sent. A failed storage read also looks
  like an empty queue, and tapping **Fix** deletes the stored copy before the
  corrected save succeeds. Worth fixing before the rest.
- **The three Settings pickers are built** in #215 — Select Currency, Confirm
  currency change, Select Time Zone — plus the Date Format row and theme
  persistence. They are in your folder; please look at them as the owner.
- **Your five findings on #215 are all fixed** (review of 2026-11-30):
  - The theme is applied **once per signed-in session** now, so a save's
    response can no longer pull it back to an earlier choice. That one change
    also fixes the "will reset next time you open the app" toast, which a
    later refetch used to make a lie. `StoredTheme.tsx` is now
    `StoredPreferences.tsx`, because it applies the date format too.
  - `goBack` moved out of both mutations' options and onto the `mutate` call,
    which react-query drops once the screen has gone, and closing is blocked
    while a save is in flight. Two quick zone taps now send one write.
  - **Date Format is wired in**, which was the open question. `src/api/format.ts`
    holds the chosen pattern and `formatDateShort` / `formatDateLong` read it,
    so one setting changes every date without threading a pattern through
    callers in four people's folders. Spoken dates deliberately stay in words.
    The trade-off (mutable module state, and a cache sweep on save so open
    screens re-render) is argued in that file's header — **worth a second
    opinion**.
  - The confirm sheet now renders the rate age when the rates predate today
    (`09 §8`), from `rates_as_of` on the preview it already fetches.
- **Still unbuilt in `09`, and not for want of trying:** Export Data, Change
  password and Delete account have **no endpoints**, so three DoD boxes cannot
  be ticked. Someone has to write the backend first — see
  [[Open Decisions]], where that row is now flagged overdue.
- **Subscription detail gained "Split this plan"** (`11 §2.6`), hidden once a
  subscription is cancelled.

### Everyone

- **Nothing has been verified against the real API on a device.** Every suite
  runs against the mock transport. `src/test/smoke.test.tsx` runs the whole
  add → edit → history → cancel chain through the real navigator, but it
  deliberately does **not** assert Home's total, because the mock returns the
  canonical summary instead of recomputing and a second money engine in the
  test suite would be free to drift. See `11 §3.6`.
- **No deployed backend URL is recorded anywhere in the repo** — only
  `render.yaml` and `docs/ops/backend-deploy.md`. If the API is live, write the
  URL into [[Repo State]]; if it is not, that is the next blocker.

## Hassan's recommendation for what comes next

Stop adding features and prove the app works end to end on a phone. In order:

1. Review and merge #214 and #215 (both green, both need an approver).
2. Deploy the backend, or record the URL if it is already up.
3. Point the Android dev build at it with mocks off and walk the path by hand:
   register → verify → add → check Home's total → edit the price → history →
   cancel. That is the claim every DoD list keeps asking for and none of the
   ~3100 tests can make.
4. Confirm a push reaches the phone, which closes US-13.

Then Export / Change password / Delete account, and leave Family cut.

## When you merge #214 or #215

Per [[CLAUDE]], whoever merges updates [[Repo State]] right after, in a small
follow-up PR. Those PRs could not update it themselves, because Repo State
describes only `main`. What will need saying:

- **Mobile:** Settings is real — the three pickers, a Date Format that every
  date on every screen follows, and a theme that persists and is applied at
  launch (`StoredPreferences.tsx`). Gmail Reconnect and "Split this plan" are
  in. `src/test/smoke.test.tsx` is the first end-to-end flow test. Figures
  from #215: **1412 Jest tests in 61 suites**.
- **Backend:** `GET`/`PATCH /me/settings`, `GET /currencies`, `GET /timezones`,
  `GET /integrations/gmail`, and an additive `?currency=` preview on
  `GET /analytics/summary`. Figures from #215: **1725 tests, 97.74% coverage**.
- **Docs:** the `05`, `06`, `07`, `08`, `09` and part of the `11`
  Definition-of-done lists are now ticked with per-box evidence.
- **Infra:** `mobile/eas.json` with development, preview and production
  profiles, and the app config carrying the EAS project id so a build started
  from GitHub can find the project.
- **A CI flake is fixed.** The spend chart's draw animation was sampled on real
  timers, so a loaded worker finished the 300ms draw before the assertion and
  the run went red naming a different suite each time. If you saw random
  failures this month, that was it.

**Two ownership lines in [[Repo State]] are now wrong** and need fixing in the
same rewrite: the Backend row still assigns the `04 §6a` endpoints to Rafi
(they are Chris's, and they no longer answer from `backend/mocks.py` either —
that file is gone), and the note predates both slice-owner changes. Those lines
were left alone deliberately: Repo State describes `main` and is the merger's
to rewrite.

Repo State also still carries a backlog of merged-but-unwritten-up PRs
(#200–#202, #208, #209 and others). Whoever next rewrites it should clear that
list rather than adding another "not written up yet" paragraph.
