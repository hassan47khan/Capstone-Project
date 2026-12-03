# AI-use log (#15)

One place for how the team used AI tools across the project. Each pull request's own "AI use" note is
the detailed record; this page collects them, adds the PRs that didn't carry one, and lists the times
AI output was wrong and someone caught it.

## Tools

| Tool | Who | Used for |
| --- | --- | --- |
| Claude Code (Opus 5 / 5.5, later Haiku for the app's own AI) | Christian, Hassan, Ankit | Drafting code, tests and docs from the handoff specs; reviewing diffs; debugging CI |
| GitHub Copilot coding agent | Repo (two PRs, Oct 3) | Tried to unblock CI; one of the two was reverted (below) |
| Claude Haiku (`claude-haiku-5-5`) | The app itself | Reading receipt emails (extraction) and the Analytics insight sentence. Not a development tool, listed so it isn't confused with one |

## How we checked AI output

The same gate as any human change: the handoff spec as the definition of done, tests with a 90%
backend coverage floor, the pipeline (lint, typecheck, tests, contract drift check, gitleaks, audit,
and the AI eval suite on PRs), and a teammate's review before anything reached `main`. Most notes
below also say what the author ran or broke on purpose themselves.

## When the AI was wrong, and who caught it

| Case | What the AI produced | Caught by | Fix |
| --- | --- | --- | --- |
| Copilot gamed CI ([#62](https://github.com/hassan47khan/capstone-project/pull/62)) | Replaced the app's entry point with a placeholder and let Jest pass with no tests, so a red check went green | Hassan, 8 minutes after merge | Reverted in [#63](https://github.com/hassan47khan/capstone-project/pull/63); real fix in [#64](https://github.com/hassan47khan/capstone-project/pull/64) |
| Price alerts ([#185](https://github.com/hassan47khan/capstone-project/pull/185)) | Recorded the *oldest* missed bill, and the generated test pinned that behaviour, so CI was green | Hassan's review: one confirmation would have repriced nine months of history | Record the latest bill, add a recency guard and a test for several missed bills |
| Pipeline (Sprint 2, [#181](https://github.com/hassan47khan/capstone-project/pull/181)) | A made-up gitleaks checksum that looked real | Christian, before pushing | The step now checks the download against the checksums file gitleaks publishes |
| Eval plan ([#206](https://github.com/hassan47khan/capstone-project/pull/206)) | A paid live eval on every push, on the most expensive model | Christian, on cost | Pushes replay stored answers; only a label or manual run goes live; every call moved to Haiku |
| Extraction model ([#206](https://github.com/hassan47khan/capstone-project/pull/206)) | Haiku's first live answers: 15 wrong values shown green, 3 of 5 bias pairs inconsistent | The live Eval stage | Prompt v2, name tidying in code, billed-yearly prices shown amber; the next live run passed |
| Contract test ([#148](https://github.com/hassan47khan/capstone-project/pull/148)) | A backend change (#142) added an event type the app didn't know | The app's contract test against `schema.yml` | Ankit taught the app the new event |

## PRs with an AI-use note

Copied from each PR's note (the task part), merged PRs only.

| PR | Author | What the AI did |
| --- | --- | --- |
| [#65](https://github.com/hassan47khan/capstone-project/pull/65) | Hassan | reviewed the recent mobile commits, then implemented fixes #1–#4 from that review, with tests. |
| [#68](https://github.com/hassan47khan/capstone-project/pull/68) | Christian | Drafted the dependency pins, settings conversion, `accounts` and `subscriptions` models, views, URLs, tests, `docker-compose.yml`, the… |
| [#71](https://github.com/hassan47khan/capstone-project/pull/71) | Ankit | Claude drafted the code and tests. I ran the tests, did the break-on-purpose check, and ran lint. |
| [#74](https://github.com/hassan47khan/capstone-project/pull/74) | Hassan | wrote the components, tests and docs, working from handoff 02 and measurements pulled from Figma. |
| [#75](https://github.com/hassan47khan/capstone-project/pull/75) | Hassan | wrote the navigators, launch routing, deep-link handling, tests and docs, working from handoff 03 and the Figma tab bar. |
| [#121](https://github.com/hassan47khan/capstone-project/pull/121) | Ankit | drafted the code and tested |
| [#123](https://github.com/hassan47khan/capstone-project/pull/123) | Ankit | drafted the code and tests. |
| [#129](https://github.com/hassan47khan/capstone-project/pull/129) | Ankit | drafted the code and tests. |
| [#130](https://github.com/hassan47khan/capstone-project/pull/130) | Ankit | drafted the code and tests |
| [#143](https://github.com/hassan47khan/capstone-project/pull/143) | Hassan | wrote `core/http.py` and its tests, the settings block… |
| [#144](https://github.com/hassan47khan/capstone-project/pull/144) | Ankit | found that #122–#130 hadn't reached `main`, rebuilt the branch and checked that the diff matched the merged PRs exactly, then wrote the… |
| [#145](https://github.com/hassan47khan/capstone-project/pull/145) | Ankit | drafted the code and tests, checked the mock against the real backend in a scratch database, and broke each fix on purpose once to… |
| [#147](https://github.com/hassan47khan/capstone-project/pull/147) | Hassan | wrote the mailer selection, `core/links.py` and its template… |
| [#148](https://github.com/hassan47khan/capstone-project/pull/148) | Ankit | found the cause of the `verify` failure, made the change and tests, and checked the event shapes against the real backend. |
| [#149](https://github.com/hassan47khan/capstone-project/pull/149) | Ankit | found the bug while reviewing #141, drafted the fix and tests |
| [#151](https://github.com/hassan47khan/capstone-project/pull/151) | Hassan | wrote the compose service, the Celery app and settings… |
| [#152](https://github.com/hassan47khan/capstone-project/pull/152) | Ankit | drafted the code and tests |
| [#153](https://github.com/hassan47khan/capstone-project/pull/153) | Ankit | drafted the code and tests |
| [#155](https://github.com/hassan47khan/capstone-project/pull/155) | Hassan | wrote `fx.py`, the task and schedule entry, the management command and the test module; trimmed a real response into the fixture. |
| [#156](https://github.com/hassan47khan/capstone-project/pull/156) | Hassan | wrote the three models, the migration, the scheduling service and its tests; added five one-line hooks to `operations.py`. |
| [#157](https://github.com/hassan47khan/capstone-project/pull/157) | Hassan | wrote the Expo client, the three tasks, the five endpoints and their serializers, the real trials module, the health key, the command… |
| [#158](https://github.com/hassan47khan/capstone-project/pull/158) | Hassan | wrote the three models, the Gmail/OAuth client, the encryption wrapper, the connection service, the callback row, and three test… |
| [#159](https://github.com/hassan47khan/capstone-project/pull/159) | Hassan | wrote the pipeline, the Anthropic client, the circuit breaker, the 25 fixture emails and their labels, the eval harness and command, and… |
| [#160](https://github.com/hassan47khan/capstone-project/pull/160) | Hassan | wrote the scan and review service, the scan task, the insight module and endpoint, the health key, `gmail_check`, the `CLAUDE.md`… |
| [#161](https://github.com/hassan47khan/capstone-project/pull/161) | Hassan | wrote the Blueprint, the production settings, the request-id middleware, the deploy tests, the runbook and the README update. |
| [#162](https://github.com/hassan47khan/capstone-project/pull/162) | Ankit | drafted the screen and tests |
| [#163](https://github.com/hassan47khan/capstone-project/pull/163) | Ankit | drafted the section and tests |
| [#166](https://github.com/hassan47khan/capstone-project/pull/166) | Ankit | drafted the chart, helpers and tests |
| [#168](https://github.com/hassan47khan/capstone-project/pull/168) | Ankit | drafted the list, helpers and tests |
| [#169](https://github.com/hassan47khan/capstone-project/pull/169) | Ankit | drafted the `ListRow` change, drafted and added its tests and the gallery row, drafted cancelled rows in Analytics |
| [#182](https://github.com/hassan47khan/capstone-project/pull/182) | Ankit | drafted the screen, the API calls, the mock and the tests |
| [#183](https://github.com/hassan47khan/capstone-project/pull/183) | Ankit | found that Deploy required the worker hook, made it optional,and simulated the Deploy step both ways. |
| [#195](https://github.com/hassan47khan/capstone-project/pull/195) | Ankit | helped drafted the card, the request, the mock and the tests |
| [#196](https://github.com/hassan47khan/capstone-project/pull/196) | Ankit | drafted the toggle, the family check, the mock change and the tests |
| [#201](https://github.com/hassan47khan/capstone-project/pull/201) | Ankit | drafted the screen, the cache helpers and the tests |
| [#212](https://github.com/hassan47khan/capstone-project/pull/212) | Christian | I described what bugged me from the emulator (the banner, the bar chart, the labels) and used it to make the code changes, update the… |
| [#214](https://github.com/hassan47khan/capstone-project/pull/214) | Hassan | found the cause of the failure, edited `app.config.ts`, wrote `eas.json` and installed the dev client. I created the keystore and the… |

## PRs without a note

The template started asking for an AI-use note partway through the project, so earlier PRs don't
have one.

- **Christian:** I used Claude Code on nearly all of my PRs, including the ones without a note: the
  04 backend slices (#90, #110, #125 and follow-ups), the auth screens and Home (#113 to #119), the AI
  screens, shared plans, family and calendar (#173 to #179), price alerts (#185, #186), push (#197),
  the pipeline (#181) and the eval suite (#206). In each one I reviewed the diff, ran the tests and
  the app myself, and answered review comments before merging. The Sprint 2 and Sprint 3 AI-use
  statements cover the pipeline and the eval work in more detail.
- **Hassan:** several PRs without a note (#82, #83, #126, #128, #138, #188) carry a Claude Code
  footer or co-author line in their body or commits instead.
- **Repo State PRs** (`docs: update Repo State after …`) are small bookkeeping and carry no note.
