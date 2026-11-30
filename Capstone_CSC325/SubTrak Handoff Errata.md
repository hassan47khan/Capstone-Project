# SubTrak handoff errata (use these over any older handoff copy)

1. Home comes from Figma frame 4:2901 in the ORIGINAL file kyUS7F8bg4x7GpcPEF4UDN.
   Never build 113:641 ("2 - Dashboard") or 113:765 ("1b - Connect Email (failed)").
   All other screens use the newer file IKYivyJtmBYzJNQ7g8qPGc.
2. Delete is a soft delete (status=deleted, history kept) with a 6-second Undo toast
   that calls POST /subscriptions/{id}/restore. It is not a hard delete.
3. Active trials never count toward monthly or annual totals until they convert.
   Alex's monthly total stays $129.20 (EUR 118.56 at 0.9177).
4. color.danger is only for errors and destructive actions. Never use it on urgency
   chips or data. Use the warning tokens instead.
5. Stack: expo-router, React Native StyleSheet with tokens, TanStack Query,
   TypeScript strict, simplejwt.
6. Open questions: Adobe CC price ($59.99 in the Analytics frame vs $54.99 in the
   dataset), paywall, Family in/out, email provider, target platforms.

## Since this note was written

**2026-10-20. Checked `03-navigation.md` against `main` at `2bbcdef`** (navigation
landed in #83, `23e8ff3`). I re-ran `npx jest src/navigation` on 2026-10-20 and
got 38/38 passing. That number is from the run, not copied from a commit message.

**Item 5 is wrong about the router.** The app uses **React Navigation 7**
(`@react-navigation/native`, `native-stack`, `bottom-tabs`), not expo-router. The
code and [[Repo State]] agree on this, so the code wins. The rest of item 5 still
holds: TanStack Query, TypeScript strict, simplejwt, and tokens through
`makeStyles`/`useTheme`, which wraps StyleSheet.

**What matches 03**
- §1: all eight Auth screens are there. MainTabs has Home, Calendar, Analytics
  and Settings. The modal group has AddSubscription, SubscriptionDetail,
  EditSubscription, EditHistory, SelectCurrency, ConfirmCurrencyChange (as a
  transparent sheet), SelectTimeZone, NotificationRules and ProfileAccount.
  `DevGallery` is an extra route, registered in `__DEV__` builds only.
- §2: `TabBar` is one instance passed through `tabBar`. Its sizes come from
  tokens: 72 + inset, tab width 72, 20px icons, 4px gap. Tabs fill the full
  72pt height. The FAB is 56/48/24 and placed after two tabs. It is
  `role="button"`, labelled "Add subscription", and never marked selected.
- §3: modals sit beside MainTabs, so the selected tab underneath doesn't change.
  AddSubscription has an X. `useDiscardGuard` blocks a dirty form on
  `beforeRemove` and lets a pristine one close.
- §4: titles are left-aligned and can't be centred. Back/close is 32pt to look
  at and 44pt to touch (hitSlop).
- §5: `useAuthGate` handles all five cases. The splash renders `null`, so
  there's no flash of the Auth stack. An offline `/me` still lets the user in.
- §6: all three links work, using the singular `subscription/:id`. They're
  tested on cold start and from the background. A link that arrives while
  signed out is saved in `pendingLink.ts` and opened after sign-in.
- §7: none of the excluded screens has a route.

**Gaps: 03 isn't done**
- [ ] **Calendar should be a stack** (Calendar → TrialShield, 11 §2.5). Right now
      it's a single screen, and TrialShield has no route.
- [ ] **Settings should be a stack** (Settings → SharedPlans, ConnectEmail,
      11 §2.6). It's a single screen and neither route exists. The comment in
      `TabNavigator.tsx` treats `SharedPlanScreen` as Family (handoff 10,
      stretch) and leaves it unregistered on purpose. That mixes up two things:
      SharedPlans belongs to the AI epic (graded, Chris, 12), and only Family is a
      stretch goal. Rename the screen to `SharedPlans` when it gets registered.
- [ ] **ReviewExtraction is missing from the modal group** (11 §2.4).
      `features/extraction/` contains only an `index.ts`.
- [ ] **The header title is 24, not 20.** `Header` uses `typography.displayMd`
      (24). 03 §4 normalizes it to 20. `displaySm` (20/28) exists but is
      documented as the bottom-sheet title. This isn't in the deviation list in
      `GalleryScreen.tsx` or the [[Open Decisions#2026-10-19 Figma retheme and handoffs 01-03|2026-10-19 decision record]]. Either switch to 20 or record it as
      a deliberate deviation.
- [x] Device pass done 2026-10-19, all passed (see the [[Open Decisions#2026-10-19 Figma retheme and handoffs 01-03|2026-10-19 decision record]]).

Stack is React Navigation 7, not expo-router; 03-navigation.md and CLAUDE.md corrected.

**2026-10-20, later. #85 (`4c1d8fb`) closed the first four gaps above.**
These are code-read checks, not a re-run of the tests.
- Calendar is a stack, with `TrialShield` registered in `TabNavigator.tsx`.
- Settings is a stack, with `SharedPlans` and `ConnectEmail` registered. The
  screen is now `SharedPlansScreen` in `features/sharing/`.
  `SharedPlanScreen` no longer exists, so ignore the rename note above.
- `ReviewExtraction` is registered in the modal group in `AppNavigator.tsx`.
- `Header` titles use `typography.displaySm` (20/28).

The device pass for handoffs 01–03 was done on 2026-10-19 and passed.

**2026-11-07. 11 §3.4 offline banner: two deliberate deviations (#176).**
- **Position.** §3.4 says "below the header". The banner sits under each tab's
  content, just above the tab bar. Every screen draws its own `Header`, so
  "below the header" would mean adding the banner to every screen and working
  around each one's safe area. Don't "fix" this back without that plumbing.
- **Copy.** §3.4's "Showing data from {time}" can't be true app-wide: tabs stay
  mounted, so the cache holds several screens' data from different times. The
  banner says "You're offline. Some of what you see is from as early as
  {time}.", using the oldest answer any mounted screen is reading. Home keeps
  its own exact stale line (`home-stale`).

**2026-11-11. Price-increase alerts (#185) depart from the design spec's §9 in three ways.**
- **What a charge is compared with.** §9 says a confirmed amount is compared with "the previous
  confirmed amount for that subscription". We compare it with the price on file when the bill
  went by (`Charge.expected_amount`). §9 contradicts itself here: comparing with the last
  confirmed charge would alert on a price the user typed in themselves between two bills, and
  §9 says a direct edit never alerts. Don't "fix" `_outcome` in `subscriptions/charges.py`
  back to the previous confirmed charge.
- **Only the latest bill.** When several bills went by unrecorded, roll-forward records only
  the last one before today. A charge older than that is history: confirming it records the
  amount but neither alerts nor moves the price, because a revision dated months back would
  reprice every figure since. This is §9's "backfilled past events never trigger alerts".
- **Names.** §8 calls the collection `billing_events`, with a `source` field. Here it is
  `charges`, without `source`, because only the roll-forward job writes one so far. Add
  `source` when manual entry (US-16 backfill, `GET, POST /subscriptions/{id}/billing-events`)
  is built. `expected_amount` and `outcome` are additions.

**2026-11-11. 06 §8 focus order: the charge prompt (#186).** Home has a
"Was the charge different?" section (US-19) between urgent and upcoming, so the
focus order is greeting → spend figure → category legend → urgent rows →
charge cards → upcoming rows → "View all". It sits above upcoming on purpose:
it asks about a bill that already went by. Each card reads as one sentence
("Spotify billed on September 4, 2026. We expected $10.99. Was the charge
different?") and its two buttons stay separately focusable.

**2026-11-19. 08 §2.0 AI insight card (#195): the label isn't always "AI insight".**
§2.0 labels the card "AI insight". It says that only when the model wrote the
sentence (`generated: true`). For the template fallback (`generated: false`: no
model key, the model is unavailable, or its sentence failed the number check)
it says "Insight". Labelling a template sentence "AI insight" would claim an AI
wrote something it didn't. Don't "fix" `InsightCard.tsx` back to one label.

**2026-11-18. 11 §3.5 dark theme: catalog brand marks get a dark pair (#104).** The
catalog's service marks (`service_mark.tint_hex` / `brand_hex`) are drawn for the
cream theme, so in dark a pale tint like Netflix's `#ffecee` was the brightest
thing in a list row. `brandColorsFor` (`src/theme/tokens.ts`) leaves light alone;
in dark it mixes the brand colour 20% over `surface` for the tile and lifts the
ink towards `text` until it reads 3:1 on that tile. A pair that is already dark
(Family passes the dark service palette) is untouched. The API still sends one
pair; nothing server-side changed.
