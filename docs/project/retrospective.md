# Final retrospective (#15)

**Draft for the team to edit before submitting.** The facts and numbers are from the repository; the
opinions are a starting point, so change anything you see differently and add your own.

## By the numbers

- 5 sprints (0 to 4) across 14 weeks; 12 handoff specs, one owner each.
- 113 merged pull requests: Christian 57, Hassan 32, Ankit 22, plus 2 from the Copilot agent.
- Backend: about 1,700 tests at roughly 98% coverage, with a 90% floor in CI.
  Mobile: 1,335 Jest tests.
- AI extraction: 28 hand-labelled emails and 7 checks, run on every pull request; the live run on
  Claude Haiku costs about a cent.

## What went well

- **Specs before code.** Writing the handoff specs and freezing the API contract (`schema.yml`) early
  let the mobile screens be built against a mock while the backend caught up, and the contract test
  caught drift before users would have (#148).
- **The pipeline as the definition of done.** Nothing reached `main` without a green Test and a
  teammate's review. It caught real bugs, including AI-written ones (see the
  [AI-use log](ai-use-log.md)).
- **Server-computed money.** One rule, "the client never sums", plus Decimal end to end, meant totals
  agreed everywhere and multi-currency didn't turn into a rewrite.
- **An AI feature you can check.** Grounding, computed confidence and "nothing saves until you
  confirm" made the extraction safe to demo, and the eval suite showed when a prompt change helped.

## What didn't

- **Work was concentrated.** Two people wrote most of the code, and one person's cards were
  reassigned partway through Sprint 3. We should have noticed earlier and rebalanced at sprint
  planning instead of mid-sprint.
- **Late device testing.** Most work was verified with tests and an emulator. Push on a real phone was
  never tried (#55), and iOS wasn't run at all.
- **Board drift.** Cards sometimes lagged the code (merged but still In progress), which made scrum
  updates slower than they needed to be.
- **Repo State bookkeeping.** A follow-up PR after every merge kept `main`'s notes accurate but added
  a lot of small PRs.

## What we'd do differently

1. Rebalance ownership at every sprint planning, based on what's actually merged.
2. Get the app onto a real phone in Sprint 1 and keep one test device per person.
3. Move cards as part of merging, not afterwards.
4. Start the AI eval golden set in Sprint 1, as the design spec suggested, instead of Sprint 3.

## What's next if we kept going

- Contract-term reminders (US-18), account deletion and export, and discreet notifications.
- Outlook as a second email source, and reading Gmail's SPF/DMARC result for sender checks.
- Push on real devices, then an iOS build.
