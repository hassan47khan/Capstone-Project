# Final submission checklist (#80)

Due **Monday, December 7, 2026**. Every link below has to open for someone who isn't signed in to
GitHub, so check each one in a private window before submitting.

## Links to submit

| Deliverable | Link | Status |
| --- | --- | --- |
| GitHub repository | https://github.com/hassan47khan/capstone-project | Ready |
| README (setup, architecture, API, tests, AI eval) | [README.md](../../README.md) | Ready |
| API contract | [backend/schema.yml](../../backend/schema.yml) | Ready |
| Figma prototype | https://www.figma.com/design/pVxnsuxlBW2yPOxwysbn6q/SubTrak---Prototype--CSC-325-?node-id=0-1&t=9ZthyuNMbt0qsZIs-1 | Ready |
| Kanban board | https://github.com/users/hassan47khan/projects/2 | Check it opens logged out; if it 404s, Hassan sets it to Public |
| Proposal / project charter | _add the link_ | To do |
| System Design Specification | [docs/design/](../design/) (§0 lists what changed while building) | Ready |
| Threat model and dependency audit | [docs/security/threat-model.md](../security/threat-model.md) | Ready |
| AI eval results | [docs/ai/](../ai/) | Ready |
| Test coverage | [docs/qa/test-coverage.md](../qa/test-coverage.md) | In #216 |
| Cloud cost estimate | [docs/ops/cost-estimate.md](../ops/cost-estimate.md) | In #216 |
| AI-use log | [ai-use-log.md](ai-use-log.md) | Ready |
| Retrospective | [retrospective.md](retrospective.md) | Draft: team to edit |
| Final demo video | _add the YouTube (Unlisted) link_ | To record |
| Presentation slides | _add the Google Slides link_ | To build from the presentation plan |

## Before the presentation

- [ ] Merge #216 (prompt-injection fix, cost estimate, coverage) and this PR, then update Repo State.
- [ ] `main` pipeline green after the last merge (Test, Audit, Deploy).
- [ ] Seed the demo data on the deployed API (`python manage.py seed_demo`) and log in on the demo
      phone ahead of time.
- [ ] Reconnect Gmail on the demo account within a week of presenting (Google's Testing-mode tokens
      last 7 days) and run one scan the day before.
- [ ] Record the demo video: Home, add a subscription, Analytics, Connect email → review →
      Confirm and track, Family. Keep it under the time limit.
- [ ] Rehearse twice with a timer.
- [ ] Plan B ready: the app in mock mode (`npm run start:mocks`) works with no backend or Google
      sign-in, and every demo slide has a screenshot.

## Board

- [ ] Every card done in Sprint 4 sits in Done or In review.
- [ ] #55 (push on a real phone) and Epic #41 stay In review: real-device push wasn't tried.
