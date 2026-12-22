"""The weekly summary, the monthly report and hidden names (09 §5, spec §11)."""

from datetime import UTC, date, datetime, timedelta
from unittest import mock

import httpx
import pytest
from django.core import mail
from django.utils import timezone

from accounts.models import rules_for, settings_for
from notifications import push, summaries, tasks
from notifications.models import DeviceToken, Notification

RULES = "/api/v1/me/notification-rules"
# A Monday; 09:00 in New York, where Alex is, is 13:00 UTC.
MONDAY_9AM = datetime(2026, 10, 5, 13, tzinfo=UTC)


@pytest.fixture
def at(settings, monkeypatch):
    def at(moment):
        settings.SUBTRAK_TODAY = None
        monkeypatch.setattr(timezone, "now", lambda: moment)

    return at


@pytest.fixture
def rules(alex):
    prefs = settings_for(alex)
    prefs.timezone = "America/New_York"
    prefs.save(update_fields=["timezone"])
    return rules_for(alex)


def turn_on(rules, **fields):
    for name, value in fields.items():
        setattr(rules, name, value)
    rules.save()


def summary_rows():
    return Notification.objects.filter(kind="summary")


def test_the_weekly_summary_goes_out_once_on_monday_at_the_chosen_time(rules, at):
    turn_on(rules, weekly_summary_enabled=True, send_push=False)

    at(MONDAY_9AM - timedelta(minutes=1))
    assert tasks.send_spending_summaries() == 0
    at(MONDAY_9AM)
    assert tasks.send_spending_summaries() == 1
    at(MONDAY_9AM + timedelta(hours=1))
    assert tasks.send_spending_summaries() == 0
    at(MONDAY_9AM + timedelta(days=7))
    assert tasks.send_spending_summaries() == 1


def test_it_says_what_the_app_says(alex, api, rules, at):
    turn_on(rules, weekly_summary_enabled=True, send_push=False)
    at(MONDAY_9AM)
    tasks.send_spending_summaries()

    week = api.get("/api/v1/analytics/upcoming?start=2026-10-05&end=2026-10-11").json()
    monthly = api.get("/api/v1/analytics/summary").json()["monthly_total"]["amount"]
    assert len([i for i in week["items"] if not i["is_trial"]]) == 1
    row = summary_rows().get()
    assert row.title == "Your week ahead"
    assert row.body == (
        f"1 bill in the next 7 days, ${week['total']['amount']} in total. "
        f"Your subscriptions now cost ${monthly} a month."
    )


def test_the_monthly_report_covers_the_month_before(alex, api, rules, at):
    turn_on(rules, monthly_report_enabled=True, report_delivery_day=3, send_push=False)
    at(datetime(2026, 10, 3, 13, tzinfo=UTC))
    assert tasks.send_spending_summaries() == 1

    september = api.get("/api/v1/analytics/upcoming?start=2026-09-01&end=2026-09-30").json()
    row = summary_rows().get()
    assert row.title == "Your September report"
    assert f"in September, ${september['total']['amount']} in total." in row.body


def test_a_quiet_week_and_a_missing_rate_are_said_plainly(alex, rules, at):
    at(MONDAY_9AM)
    with mock.patch.object(
        summaries.analytics, "upcoming", return_value={"items": [], "total": None}
    ):
        assert summaries.weekly_copy(alex, date(2026, 10, 5))[1].startswith("No bills in the next")
        assert summaries.monthly_copy(alex, date(2026, 10, 5))[1].startswith("No bills in Sept")
    one = {"items": [{"is_trial": False}], "total": None}
    with mock.patch.object(summaries.analytics, "upcoming", return_value=one):
        assert summaries.weekly_copy(alex, date(2026, 10, 5))[1].startswith("1 bill in the next 7")
        assert summaries.monthly_copy(alex, date(2026, 10, 5))[1].startswith("1 bill in Sept")


def test_a_late_one_still_goes_out_but_not_a_stale_one(rules, at):
    turn_on(rules, weekly_summary_enabled=True, monthly_report_enabled=True, send_push=False)
    at(MONDAY_9AM + timedelta(hours=49))
    assert tasks.send_spending_summaries() == 0
    at(MONDAY_9AM + timedelta(hours=47))
    assert tasks.send_spending_summaries() == 1


def test_nobody_who_left_them_off_gets_one(rules, at):
    at(MONDAY_9AM)
    assert tasks.send_spending_summaries() == 0


def test_turning_it_on_waits_for_the_next_one(api, rules, at):
    at(MONDAY_9AM + timedelta(hours=20))
    api.patch(RULES, {"weekly_summary_enabled": True, "send_push": False}, format="json")
    assert tasks.send_spending_summaries() == 0
    at(MONDAY_9AM + timedelta(days=7))
    assert tasks.send_spending_summaries() == 1


def test_email_and_push_follow_the_channels(alex, rules, at):
    turn_on(rules, weekly_summary_enabled=True, send_email=True)
    DeviceToken.objects.create(user=alex, token="ExponentPushToken[a]", platform="ios")
    at(MONDAY_9AM)
    ticket = push.Ticket(token="ExponentPushToken[a]", status="ok", receipt_id="r1")
    with mock.patch.object(push, "send", return_value=[ticket]) as send:
        tasks.send_spending_summaries()

    (message,) = send.call_args.args[0]
    assert (message["title"], message["data"]) == ("Your week ahead", {"kind": "summary"})
    assert [m.subject for m in mail.outbox] == ["Your week ahead"]
    assert summary_rows().get().push_status == "sent"


def test_a_failed_push_is_flagged_missed_and_not_sent_again(alex, rules, at):
    turn_on(rules, weekly_summary_enabled=True)
    DeviceToken.objects.create(user=alex, token="ExponentPushToken[a]", platform="ios")
    at(MONDAY_9AM)
    with mock.patch.object(push, "send", side_effect=httpx.ConnectError("down")):
        assert tasks.send_spending_summaries() == 1
        assert tasks.send_spending_summaries() == 0
    row = summary_rows().get()
    assert (row.missed, row.push_status) == (True, "failed")


def test_one_broken_account_does_not_cost_the_rest_theirs(rules, at, caplog):
    turn_on(rules, weekly_summary_enabled=True)
    at(MONDAY_9AM)
    with mock.patch.dict(summaries.COPY, {summaries.WEEKLY: mock.Mock(side_effect=ValueError)}):
        assert tasks.send_spending_summaries() == 0
    assert "Could not send a summary" in caplog.text
    # Nothing was claimed, so the next run still sends it.
    assert tasks.send_spending_summaries() == 1


def test_summary_rows_match_the_contract(alex, api, contract):
    Notification.objects.create(user=alex, kind="summary", title="t", body="b")
    body = contract(api.get("/api/v1/notifications"), "/notifications")
    row = next(r for r in body["results"] if r["kind"] == "summary")
    assert row["subscription_id"] is None


# Hidden names -----------------------------------------------------------------------


@pytest.mark.parametrize("kind", [k for k, _ in Notification.KINDS])
def test_with_names_hidden_the_push_never_says_which_subscription(alex, kind):
    DeviceToken.objects.create(user=alex, token="ExponentPushToken[a]", platform="ios")
    turn_on(rules_for(alex), hide_names_in_push=True)
    row = Notification.objects.create(
        user=alex, kind=kind, title="Netflix price increase", body="Netflix is $15.49."
    )
    ticket = push.Ticket(token="ExponentPushToken[a]", status="ok", receipt_id="r1")
    with mock.patch.object(push, "send", return_value=[ticket]) as send:
        tasks._push_to_devices(row, {"kind": kind})

    (message,) = send.call_args.args[0]
    assert "Netflix" not in message["title"] + message["body"]
    # The inbox, behind the phone's lock, still says it.
    row.refresh_from_db()
    assert row.title == "Netflix price increase"


def test_hiding_names_is_off_until_it_is_turned_on(client, alex, api, contract):
    assert contract(api.get(RULES), "/me/notification-rules")["hide_names_in_push"] is False
    api.patch(RULES, {"hide_names_in_push": True}, format="json")
    assert api.get(RULES).json()["hide_names_in_push"] is True
