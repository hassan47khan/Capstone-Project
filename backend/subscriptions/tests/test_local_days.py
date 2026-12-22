"""Dates belong to the user, not to UTC (US-5).

8:30 PM on Sep 30 in New York is already Oct 1 in UTC. Everything here happens
at that moment, when the two disagree about the day.
"""

from datetime import UTC, date, datetime, time
from decimal import Decimal

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User, rules_for, settings_for
from core.clock import event_day, zone_for
from notifications.models import Reminder
from subscriptions import operations
from subscriptions.tasks import convert_expired_trials

EVENING = datetime(2026, 10, 1, 0, 30, tzinfo=UTC)
TODAY = date(2026, 9, 30)


@pytest.fixture
def owner(db, categories, settings, monkeypatch):
    settings.SUBTRAK_TODAY = None
    monkeypatch.setattr(timezone, "now", lambda: EVENING)
    user = User.objects.create_user(email="ny@example.com", password="x")
    prefs = settings_for(user)
    prefs.timezone = "America/New_York"
    prefs.save(update_fields=["timezone"])
    return user


@pytest.fixture
def client(owner):
    api = APIClient()
    api.force_authenticate(owner)
    return api


@pytest.fixture
def make(owner, categories):
    def make(**fields):
        defaults = {
            "owner": owner,
            "name": "Figma",
            "billing_price": Decimal("15.00"),
            "start_date": date(2026, 1, 12),
            "category": categories["productivity"],
            "at": datetime(2026, 1, 12, 15, tzinfo=UTC),
        }
        return operations.create_subscription(today=TODAY, **{**defaults, **fields})

    return make


def test_an_event_happens_on_the_users_day_and_a_dated_one_on_its_date(owner):
    zone = zone_for(owner)
    assert event_day(EVENING, zone) == TODAY
    # Recorded "on" Oct 1 (a confirmed charge): midnight UTC, and still Oct 1.
    assert event_day(operations.at_start_of(date(2026, 10, 1)), zone) == date(2026, 10, 1)


def test_an_evening_price_change_shows_up_that_evening(client, make):
    sub = make()
    client.patch(f"/api/v1/subscriptions/{sub.pk}", {"billing_price": "20.00"}, format="json")

    changes = client.get("/api/v1/analytics/price-changes?months=12").json()["items"]
    assert [(c["effective_on"], c["is_upcoming"]) for c in changes] == [("2026-09-30", False)]


def test_an_evening_price_change_keeps_the_trend_and_the_total_equal(client, make):
    sub = make()
    client.patch(f"/api/v1/subscriptions/{sub.pk}", {"billing_price": "20.00"}, format="json")

    total = client.get("/api/v1/analytics/summary").json()["monthly_total"]
    trend = client.get("/api/v1/analytics/spend-over-time?months=2").json()["current"]
    assert total == trend == {"amount": "20.00", "currency": "USD"}


def test_a_trial_converts_on_its_end_date_where_the_user_is(make, monkeypatch):
    trial = make(
        start_date=date(2026, 9, 1),
        is_trial=True,
        trial_ends_on=date(2026, 10, 1),
        trial_length_days=30,
    )
    assert convert_expired_trials() == 0

    monkeypatch.setattr(timezone, "now", lambda: datetime(2026, 10, 1, 4, 5, tzinfo=UTC))
    assert convert_expired_trials() == 1
    trial.refresh_from_db()
    assert trial.is_trial is False


def test_one_bad_trial_does_not_stop_the_others(make, monkeypatch, caplog):
    ends = {"is_trial": True, "trial_ends_on": TODAY, "trial_length_days": 30}
    bad, good = make(name="Bad", **ends), make(name="Good", **ends)
    real = operations.refresh_next_bill_date

    def refresh(sub, **kwargs):
        if sub.pk == bad.pk:
            raise ValueError("broken row")
        return real(sub, **kwargs)

    monkeypatch.setattr(operations, "refresh_next_bill_date", refresh)

    assert operations.convert_due_trials() == 1
    good.refresh_from_db()
    assert good.is_trial is False
    assert f"Could not convert trial {bad.pk}" in caplog.text


def test_changing_the_time_zone_moves_the_reminders(client, owner, make):
    make()  # Bills Oct 12, so the reminder is Oct 9 at 09:00.
    rules = rules_for(owner)
    assert rules.reminder_time == time(9, 0)
    assert Reminder.objects.get().due_at == datetime(2026, 10, 9, 13, tzinfo=UTC)

    client.patch("/api/v1/me/settings", {"timezone": "Asia/Tokyo"}, format="json")

    assert Reminder.objects.get().due_at == datetime(2026, 10, 9, 0, tzinfo=UTC)
