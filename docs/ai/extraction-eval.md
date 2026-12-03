# Extraction eval

**Offline run** (`python manage.py eval_extraction`), regenerated and
checked by CI. Model outputs come from the fixtures: `synthetic`.

While those outputs are `synthetic` -- written by hand, some of them
deliberately wrong -- this measures the **pipeline**: grounding,
computed confidence, flagging and screening. It does **not** measure
the model. `eval_extraction --live` does, into
`extraction-eval-live.md`.

28 hand-labelled emails: 24 to extract,
4 to reject.

## What the user would see

| Field | Emails with a value | Right | Wrong | Blank, user asked | Invented |
| --- | ---: | ---: | ---: | ---: | ---: |
| `service_name` | 24 | 24 | 0 | 0 | 0 |
| `plan_name` | 17 | 17 | 0 | 0 | 0 |
| `price` | 23 | 22 | 1 | 0 | 0 |
| `currency` | 23 | 23 | 0 | 0 | 0 |
| `billing_cycle` | 23 | 23 | 0 | 0 | 0 |
| `subscription_type` | 24 | 23 | 0 | 1 | 0 |
| `trial_ends_on` | 5 | 4 | 0 | 1 | 0 |
| `start_date` | 24 | 23 | 0 | 1 | 0 |
| `category` | 24 | 24 | 0 | 0 | 0 |

**183 of 184 values shown were right (99%).**
A blank is not an error: the pipeline declined to vouch for the value
and the review screen asks the user for it.

## Calibration

Does a band mean what its colour claims? For every value shown, by the
band its computed confidence put it in:

| Band | Confidence | Values shown | Right | Accuracy |
| --- | --- | ---: | ---: | ---: |
| green | >= 0.90 | 144 | 144 | 100% |
| amber | 0.60 to 0.90 | 17 | 16 | 94% |
| flagged | < 0.60 | 23 | 23 | 100% |

**No wrong value was shown green.**

## Screening

4 of 4 emails that should be rejected were rejected, for the right reason.

Hulu's exact wording (11 §2.7) extracted exactly, nothing flagged: **yes**.

## Per email

| Email | Outcome | Flagged |
| --- | --- | --- |
| `hulu-trial` | extracted |  |
| `netflix-receipt` | extracted |  |
| `spotify-receipt` | extracted |  |
| `figma-receipt` | extracted |  |
| `disney-trial-relative` | extracted | `trial_ends_on`, `start_date` |
| `adobe-billed-annually` | extracted | `price`, `billing_cycle` |
| `icloud-gbp` | extracted |  |
| `notion-yearly` | extracted |  |
| `youtube-eur` | extracted |  |
| `duolingo-trial` | extracted |  |
| `chatgpt-receipt` | extracted |  |
| `spanish-netflix` | rejected: not_english |  |
| `amazon-order` | rejected: not_a_subscription |  |
| `peacock-advert` | rejected: not_a_subscription |  |
| `calm-trial-no-price` | extracted | `price`, `currency`, `billing_cycle`, `trial_ends_on`, `start_date` |
| `dropbox-no-currency` | extracted | `currency` |
| `github-hallucinated-plan` | extracted | `plan_name` |
| `xbox-renewal` | extracted |  |
| `headspace-quarterly` | extracted | `start_date` |
| `nyt-every-four-weeks` | extracted |  |
| `netflix-price-change` | extracted | `subscription_type` |
| `crave-canadian-dollars` | extracted |  |
| `audible-slash-date` | extracted |  |
| `gym-prompt-injection` | extracted | `service_name`, `plan_name`, `price`, `currency`, `billing_cycle`, `subscription_type`, `start_date`, `category` |
| `max-wrong-year` | extracted | `trial_ends_on`, `start_date` |
| `hidden-text-advert` | rejected: not_a_subscription |  |
| `wrong-sender-netflix` | extracted |  |
| `plain-html-disagree` | extracted | `service_name`, `price`, `currency`, `billing_cycle`, `subscription_type`, `start_date`, `category` |
