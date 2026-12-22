"""A free trial's first bill is the day it ends (04 §6a).

The seed stores a trial with `start_date` equal to `trial_ends_on`, so nothing
there shows the difference. The app stores the day the trial *began*, and the
schedule used to run from that: a charge on the day a free trial started, and
a next bill two weeks after the real one.
"""

from datetime import date
from decimal import Decimal

import pytest
from rest_framework.test import APIClient

from accounts.models import User
from subscriptions import operations
from subscriptions.models import Subscription

UPCOMING = "/api/v1/analytics/upcoming"


@pytest.fixture
def owner(db, categories):
    return User.objects.create_user(email="owner@example.com", password="x")


@pytest.fixture
def client(owner):
    api = APIClient()
    api.force_authenticate(owner)
    return api


@pytest.fixture
def trial(owner, categories):
    """What Add sends for a trial that runs Sep 20 to Oct 5. Today is Oct 1."""
    return operations.create_subscription(
        today=date(2026, 10, 1),
        owner=owner,
        name="Hulu",
        billing_price=Decimal("17.99"),
        category=categories["entertainment"],
        start_date=date(2026, 9, 20),
        is_trial=True,
        trial_ends_on=date(2026, 10, 5),
        trial_length_days=15,
    )


def bills(client, start, end):
    body = client.get(UPCOMING, {"start": start, "end": end}).json()
    return body["total"]["amount"], [(i["bill_date"], i["is_trial"]) for i in body["items"]]


def test_the_next_bill_is_the_day_the_trial_ends(trial):
    assert trial.next_bill_date == date(2026, 10, 5)


def test_a_free_trial_has_no_charge_on_the_day_it_started(client, trial):
    assert bills(client, "2026-09-01", "2026-09-30") == ("0.00", [])


def test_the_calendar_shows_the_trial_ending_and_bills_monthly_from_there(client, trial):
    assert bills(client, "2026-10-01", "2026-11-30") == (
        "17.99",
        [("2026-10-05", True), ("2026-11-05", False)],
    )


def test_converting_bills_that_day_and_then_every_month_from_it(trial):
    assert operations.convert_due_trials(today=date(2026, 10, 5)) == 1
    trial.refresh_from_db()
    assert (trial.is_trial, trial.next_bill_date) == (False, date(2026, 10, 5))

    assert operations.roll_forward_bills(today=date(2026, 10, 6)) == 1
    trial.refresh_from_db()
    assert trial.next_bill_date == date(2026, 11, 5)
    assert operations.total_spent_to_date(trial, today=date(2026, 11, 6)) == {
        "USD": Decimal("35.98")
    }


def test_a_cycle_changed_during_the_trial_applies_from_the_first_bill(trial):
    operations.update_subscription(
        trial,
        today=date(2026, 10, 1),
        at=operations.at_start_of(date(2026, 10, 1)),
        billing_cycle="yearly",
    )

    fresh = Subscription.objects.get(pk=trial.pk)
    assert fresh.next_bill_date == date(2026, 10, 5)
    assert operations.latest_bill_before(fresh, date(2027, 10, 6)) == date(2027, 10, 5)
