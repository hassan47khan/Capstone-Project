# Design notes

How the visual prototype maps onto the app, where it deliberately differs from
the specification, and what it does not cover.

## Sources of truth

| Document | Where | What it governs |
| --- | --- | --- |
| **Figma prototype** | Figma `IKYivyJtmBYzJNQ7g8qPGc`, page "Full Integrated Prototype Epic A, B, C". Home (`4:2901`) is only in the original file `kyUS7F8bg4x7GpcPEF4UDN` | Layout, hierarchy, copy tone, spacing, colour, type |
| **SubTrak — System Design Specification** | `docs/design/SubTrak — System Design Specification.md` | Architecture, data model, API contract, business rules |

Where they disagree: the specification wins on **behaviour**, Figma wins on
**appearance**. The cases where that mattered are listed below.

**Since 2026-10-19:** Figma replaced the PDF prototype (`SubTrak prototype.pdf`)
as the appearance source, following developer handoff `01-design-tokens.md`. The
app now uses DM Serif Display and DM Sans, the Figma colour variables, and
radius 6, with a designed dark theme. The page map below still uses the PDF's
page numbers for screen names. Every token that differs from Figma, and why, is
in `mobile/src/theme/CONTRAST.md`.

## Route map

The app's screens follow developer handoff `03-navigation.md` (since
2026-10-19). That replaced the PDF prototype's page list. Every screen below
exists and is navigable, and each is a placeholder until its handoff file is
built.

| Route | Where | Handoff | Stories |
| --- | --- | --- | --- |
| Login | Auth stack (first screen) | 05 | US-2 |
| Register | Auth stack | 05 | US-1 |
| VerifyEmailSent | Auth stack; first screen for an unverified session | 05 | US-1 |
| EmailConfirmed | Auth stack; `subtrak://verify-email?token=` | 05 | US-1 |
| ForgotPassword → ResetLinkSent → CreateNewPassword → PasswordResetSuccess | Auth stack; `subtrak://reset-password?token=` opens CreateNewPassword | 05 | US-3 |
| Home | Tab | 06 | US-6, US-8 |
| Calendar | Tab | 11 §1 | — |
| Analytics | Tab | 08 | US-8, US-17 |
| Settings | Tab | 09 | US-4, US-5 |
| AddSubscription | Modal, opened only by the tab-bar FAB | 07 | US-7 |
| SubscriptionDetail | Modal; `subtrak://subscription/:id` | 07 | US-7, US-16, US-19 |
| EditSubscription, EditHistory | Modal | 07 | US-7, US-16 |
| SelectCurrency → ConfirmCurrencyChange (sheet), SelectTimeZone, NotificationRules, ProfileAccount | Modal, from Settings | 09 | US-4, US-5, US-12, US-13, US-18 |

**Deliberately not built (03 §7):**
- the Welcome/landing page;
- the dashboard preview and the 6-card feature tour;
- Admin Log In;
- the Paywall;
- the Family tab (handoff 10, a stretch goal; no route. Shared Plans is a
  separate AI-epic screen, `SharedPlansScreen` in the Settings stack).

The navigation rules (03 §3):
- The FAB is the only add affordance.
- Modals close with an X and leave the tab beneath unchanged.
- A dirty form asks before it is discarded.

## Where the design and the specification disagree

Deliberate overrides. Each follows section 7 of the build prompt.

### 1. Settings has three rows that do not exist

The prototype's Settings screen shows **Date format**, **Weekly summary** and
**Export data**. None appears in the specification.

**All three are omitted.** Date format has no API field and the app formats dates
from the user's time zone instead. Weekly summary is not among the reminder kinds
in specification section 8. Data export is an *open decision* in section 15 —
shipping a button for an undecided feature would be worse than not having it.

### 2. One category taxonomy (changed 2026-10-19)

The original specification enum (streaming, software, fitness, cloud storage,
insurance, utilities, other) is **replaced** by the seven categories in handoff
`04-data-and-money.md`, which match the categories the Figma prototype uses:

> entertainment, productivity, ai-tools, cloud-storage, news-media,
> health-wellness, other

The prototype also had Gaming, Food & Delivery and a separate "Fitness &
Wellness". Those existed only on abandoned frames and are dropped. A subscription
with no category renders as **"Uncategorized"**, coloured like `other`.

Each category has one muted fill per theme in `mobile/src/theme/tokens.ts`. Every
fill reaches 3:1 on `surface`, `surface2` and `bg`, and none equals the danger
red. Service tiles use the service's brand colour, not the category colour.
`src/theme/tokens.test.ts` checks all of this.

### 3. The price-increase banner is Epic H

The prototype shows "Netflix is going up to $17.99 on Oct 3" on Home and on the
detail screen. Price-change detection is **US-19, Epic H** and is not built.

`NoticeBanner` exists and renders **only when the API supplies a notice**
(`Dashboard.notice`, currently always null). Hard-coding the banner would put a
permanent fictional warning in front of every user.

### 4. Title Case labels, category charts and the review banner (2026-11-25)

After testing the build, these depart from the handoffs on purpose (PR #212).
Where a handoff quotes the old wording or style, this note wins.

- **Title Case for anything that acts as a title**: screen titles, section
  headers, row and field labels, and buttons ("Connected Email", "Spending by
  Category", "Confirm and Track", "Monthly Total"). Sentences, empty-state
  messages, toasts and spoken accessibility sentences stay sentence case.
  Button labels drawn by `src/components` (`ErrorState`'s "Try again" and "Go
  back", `ListRow`'s "Next bill") are not changed yet, so "Try again" and "Go
  back" stay sentence case everywhere until they are.
- **Home's Spending by Category** (06 §2.3) is a vertical bar chart with a
  colour legend, in a section that a chevron beside the heading folds away.
  Each category is its own bordered box, and the chart scrolls sideways rather
  than letting a column drop under 44pt. No "Other" grouping: that would mean
  adding amounts on the client.
- **Analytics' Spending by Category** (08 §2.2) rows are bordered boxes that
  open the same Category screen as Home.
- **The review banner** (11 §2.4, "Nothing is saved until you confirm.") is
  bold 14 with a 2px `warning` border and icon instead of 12 Medium, because
  it was easy to miss. Amber, not `danger`: nothing has gone wrong.

## What the design omitted

The graded critique required by section 10 of the prompt, checked against the
state inventory in specification section 10.

The prototype draws **twelve happy paths and nothing else**. That is normal for a
visual prototype and is exactly the gap a wireframe critique is meant to find:
loading, empty, error, offline, lockout, expired-link and permission-denied
states are where a real app spends a surprising share of its time, and none of
them is drawn.

### Missing across every screen

| State | Drawn? | How it is handled |
| --- | --- | --- |
| **Loading** | No | `Skeleton` / `SkeletonRow`, shaped like the eventual content so the layout does not jump. One "Loading" announcement per group, not per block. |
| **Empty** | No | `EmptyState` — title, one sentence, and a call to action only where one makes sense. |
| **Error with retry** | No | `ErrorState`, variant `error`. |
| **Offline** | No | `ErrorState`, variant `offline`. Deliberately distinct: a Retry button that fails instantly is worse than useless, so the copy differs. |
| **Not found / not yours** | No | `ErrorState`, variant `notFound`. Copy never mentions permission — that would confirm the record exists. |

### Missing per screen

| Screen | What is not drawn | Resolution |
| --- | --- | --- |
| Create account | Inline password-rule failures; duplicate email (409) | `TextField` error state; the API returns the unmet rule, shown under the field |
| Log in | Generic 401; **lockout (423)**; unverified account | Three distinct messages. Lockout is its own path — it is not a wrong password |
| Confirm email | Screen absent entirely | Designed in-system: address, Resend with a cooldown, expired-link path |
| Forgot / Reset password | Screens absent entirely | Designed in-system. Reset always shows the generic confirmation, so the endpoint reveals nothing about who has an account |
| Home | Empty state; trial badge; **"if trials convert" line**; missing exchange rate | Specification section 9 keeps trials out of totals, on their own line. `Dashboard.trial_conversion_total` |
| Subscriptions | Empty state; a search matching nothing; long names | `EmptyState`; rows wrap to two lines rather than truncating a name |
| Detail | Delete confirmation; no billing history yet | Confirmation before a destructive action; the history list is Epic G |
| New subscription | Field errors; disabled Save while submitting; **custom cycle** | `Button` blocks presses while `loading`. The prototype shows only Weekly/Monthly/Quarterly/Yearly, but specification section 4 requires `{unit, count}` — so a Custom option is added |
| Insights | No data yet; the note that trials are excluded | `EmptyState`; footnote |
| Settings | **Currency with no exchange rate**; **time zone not set** | US-4: a currency with no rate is not offered. US-5: an unset zone is treated as UTC and said so |
| Currency | Search matching nothing; the rate's as-of date | Footnote carries `rate_as_of` so the user knows how fresh a conversion is |

### Two things the prototype shows that the data model does not support

- **"Payment method — Visa ····4242"** on the detail screen (page 7). SubTrak's
  privacy promise is that it never asks for card details, and there is no such
  field in specification section 4. **Not built.** This is worth raising with the
  Product Owner, because it appears in a design someone may have signed off.
- **A monthly spending limit** ("$30.61 left of your $250.00 limit", page 10).
  No budget feature exists in any epic. Part of the out-of-scope Family screen.

### Accessibility gaps in the prototype

- Several figures are communicated by **colour position alone** — the stacked bar
  and its legend. Every chart in the app now carries the same numbers as text.
- The prototype shows no **focus or pressed states**. Added via `opacity.pressed`.
- Contrast was not stated. Every pair is now computed from the tokens and
  asserted in `src/theme/tokens.test.ts` for **both** themes. The tightest are
  the `entertainment` bar on its `surface2` track at 3.03:1 (needs 3.0) and
  `textMuted` on `bg` at 4.76:1 (needs 4.5). Two Figma values failed and were
  darkened (`productivity`, `healthWellness`); a third, `textSubtle`, was dropped
  altogether because handoff 01 §1 bans it for text and text was its only use.
  The full report and designer flags are in `mobile/src/theme/CONTRAST.md`.
