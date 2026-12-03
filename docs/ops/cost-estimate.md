# Cloud cost estimate

What SubTrak costs to run per month at three sizes, from the services in
`render.yaml` and the runbook (`docs/ops/backend-deploy.md`). List prices were
checked on 2026-12-02 from each provider's pricing page (links at the end). All
figures are USD per month and rounded up.

## What we pay for

| Line item | Service | What drives the bill |
| --- | --- | --- |
| API hosting | Render web service `subtrak-api` | Instance size. The free plan sleeps after 15 idle minutes. |
| Background jobs | Render worker `subtrak-worker` (Celery + beat) | Render has no free worker, so this is the one fixed cost from day one. |
| Queue and cache | Render Key Value `subtrak-redis` | Memory. Free is 25 MB. |
| Database | MongoDB Atlas | Cluster tier. M0 is free up to 512 MB. |
| Email (verify, reset, reminders) | Resend | Emails per month, and the free plan's 100-a-day limit. |
| Push notifications | Expo push service | Free. |
| Email access | Gmail API (read-only) | Free, within Google's per-user quota. |
| AI extraction and insights | Claude API, `claude-haiku-5-5` | Tokens per call times calls per user. |

## Assumptions per active user per month

- **Email:** about 4 (sign-up verification, the odd password reset, and
  reminder emails for users who have push turned off).
- **AI calls:** about 14 (10 extractions from Gmail scans plus 4 insight calls).
  One call is roughly 2,500 input and 500 output tokens. At Haiku's $0.10 / $0.50
  per million tokens (the rates in `backend/extraction/eval_suite.py`), that is
  about **$0.0005 a call**, or **$0.007 per user per month**. This matches the
  live eval: about 60 calls cost about $0.01 to $0.02.
- **Data:** about 20 KB per user (subscriptions, price history, charges,
  reminders). 10,000 users is about 200 MB.

## The three sizes

| Line item | 100 users | 1,000 users | 10,000 users |
| --- | ---: | ---: | ---: |
| API (Render) | $7 (0.5 CPU, kept awake) | $7 (0.5 CPU) | $50 (2 × 1 CPU) |
| Worker (Render) | $7 (0.5 CPU) | $7 (0.5 CPU) | $25 (1 CPU) |
| Redis (Render Key Value) | $0 (free, 25 MB) | $10 (256 MB) | $10 (256 MB) |
| MongoDB Atlas | $0 (M0) | $15 (Flex, $8–$30) | $57 (M10) |
| Resend | $0 (free, ~400 emails) | $20 (Pro, ~4,000 emails) | $20 (Pro, ~40,000 of 50,000) |
| Expo push | $0 | $0 | $0 |
| Gmail API | $0 | $0 | $0 |
| Claude Haiku | $1 | $7 | $70 |
| **Total** | **≈ $15** | **≈ $66** | **≈ $232** |
| Per user | $0.15 | $0.07 | $0.02 |

The class demo runs on the 100-user column with the API on the free plan,
which comes to **about $8 a month**: the $7 worker plus a few cents of AI.

## Free-tier limits that decide when we pay

- **Render worker:** there is no free plan. $7 is the floor whenever reminders,
  emails, rate refreshes and Gmail scans have to run.
- **Render API free plan:** sleeps after 15 idle minutes, and the first request
  then waits about a minute. Fine for a demo, but not for real users.
- **Atlas M0:** 512 MB, shared, with no backups. Storage alone would fit 10,000
  users, but we would move to Flex for backups well before then.
- **Resend free:** 3,000 emails a month, and **at most 100 a day**. A busy day of
  sign-ups hits the daily limit first, which is why 1,000 users means Pro.
- **Render Key Value free:** 25 MB, and nothing survives a restart. That is
  acceptable because MongoDB is the system of record and lost tasks are sent
  again.
- **Gmail OAuth in Testing mode:** free, but limited to 100 test users, and
  grants expire after 7 days. Going past that needs Google's verification for
  a restricted scope, which costs time rather than money.

## Biggest cost driver

At small sizes it is the **fixed hosting** (the worker and a kept-awake API).
At 10,000 users it is **compute plus the database** (about $140 of the $232), with
**AI second** at about $70. AI is the only line that grows with how much people
use the app instead of how many there are. So it is also the only line that
could spike, and that is the risk to watch:

- **What bounds it:** `EXTRACTION_DAILY_CAP` (30 model calls per user per rolling
  24 hours) and the circuit breaker in `backend/extraction/circuit.py`. Worst
  case, one user who maxes the cap every day costs about 30 × 30 × $0.0005 ≈
  **$0.45 a month**. That is the hard ceiling per user, about $4,500 if every one
  of 10,000 users did it.
- **What keeps it cheap:** every call uses the cheapest model (`claude-haiku-5-5`),
  and the live eval only runs when it is asked for, never on every push.
- **If it grew:** lower the cap, and batch several emails into one call.

## Not monthly, but worth knowing

- Google Play developer account: $25, once.
- Apple Developer Program: $99 a year. It is required for real iOS push and for
  the App Store, and we have skipped it for the class project.
- A custom domain: about $12 a year (optional; Render gives a free
  `onrender.com` address).

## Sources

- Render pricing: https://render.com/pricing
- MongoDB Atlas pricing: https://www.mongodb.com/pricing
- Resend pricing: https://resend.com/pricing
- Claude model rates: `PRICES` in `backend/extraction/eval_suite.py`
