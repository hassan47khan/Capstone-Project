"""The weekly spending summary and the monthly report (handoff 09 §5).

Both are off until the user turns them on, and go out at the reminder time
they chose, in their own time zone: the weekly one on Mondays, about the seven
days ahead, and the monthly one on their delivery day, about the month before.

Neither is a Reminder: a reminder belongs to one subscription, and these belong
to none. What stops a second copy is the date of the last one, on the user's
NotificationRule, moved by a conditional update before anything is sent.

Every figure is one the app already shows (`analytics.upcoming` and
`analytics.summary`), so an email never disagrees with the screen.
"""

import logging
from datetime import date, datetime, timedelta
from decimal import Decimal

from django.db.models import Q
from django.utils import timezone

from accounts.models import NotificationRule, settings_for
from accounts.services.timezones import local_to_utc
from core.clock import today_for, zone_for
from subscriptions import analytics
from subscriptions.presenters import Context
from subscriptions.services.cycles import add_months
from subscriptions.services.money import label

logger = logging.getLogger(__name__)

WEEKLY = "last_weekly_summary_on"
MONTHLY = "last_monthly_report_on"

MONDAY = 0
# As for reminders: later than this, last Monday's summary is old news.
LATE_LIMIT = timedelta(hours=48)


def _amount(money: dict) -> str:
    return label(Decimal(money["amount"]), money["currency"])


def _bills(result: dict) -> tuple[int, str | None]:
    """How many bills count toward the window's total, and the total. None when
    one of them has no exchange rate: a total missing a bill would be wrong."""
    count = len([item for item in result["items"] if not item["is_trial"]])
    return count, _amount(result["total"]) if result["total"] else None


def _count(n: int) -> str:
    return "1 bill" if n == 1 else f"{n} bills"


def weekly_copy(user, on: date) -> tuple[str, str]:
    ctx = Context.for_user(user, today=today_for(user))
    count, total = _bills(analytics.upcoming(user, ctx, on, on + timedelta(days=6)))
    if not count:
        week = "No bills in the next 7 days."
    elif total is None:
        week = f"{_count(count)} in the next 7 days."
    else:
        week = f"{_count(count)} in the next 7 days, {total} in total."
    return "Your week ahead", f"{week} {_monthly_line(user, ctx)}"


def monthly_copy(user, on: date) -> tuple[str, str]:
    ctx = Context.for_user(user, today=today_for(user))
    this_month = on.replace(day=1)
    first = add_months(this_month, -1)
    count, total = _bills(analytics.upcoming(user, ctx, first, this_month - timedelta(days=1)))
    if not count:
        month = f"No bills in {first:%B}."
    elif total is None:
        month = f"{_count(count)} in {first:%B}."
    else:
        month = f"{_count(count)} in {first:%B}, {total} in total."
    return f"Your {first:%B} report", f"{month} {_monthly_line(user, ctx)}"


def _monthly_line(user, ctx: Context) -> str:
    total = analytics.summary(user, ctx, "current_month")["monthly_total"]
    return f"Your subscriptions now cost {_amount(total)} a month."


def _latest_weekly(today: date, _rules) -> date:
    return today - timedelta(days=(today.weekday() - MONDAY) % 7)


def _latest_monthly(today: date, rules) -> date:
    this_month = today.replace(day=rules.report_delivery_day)
    return this_month if this_month <= today else add_months(this_month, -1)


def _claim(rules: NotificationRule, field: str, on: date) -> bool:
    """Record this one as sent. Only one caller gets True for a given day."""
    not_sent = Q(**{field: None}) | Q(**{f"{field}__lt": on})
    return bool(NotificationRule.objects.filter(not_sent, pk=rules.pk).update(**{field: on}))


def due_for(rules: NotificationRule, now: datetime) -> list[tuple[str, date]]:
    """(field, day) for each summary whose moment has come and is not too old."""
    user = rules.user
    today = now.astimezone(zone_for(user)).date()
    tz_name = settings_for(user).timezone
    due = []
    for enabled, field, latest in (
        (rules.weekly_summary_enabled, WEEKLY, _latest_weekly),
        (rules.monthly_report_enabled, MONTHLY, _latest_monthly),
    ):
        if not enabled:
            continue
        on = latest(today, rules)
        moment, _ = local_to_utc(on, tz_name, rules.reminder_time)
        last = getattr(rules, field)
        if moment <= now <= moment + LATE_LIMIT and (last is None or last < on):
            due.append((field, on))
    return due


COPY = {WEEKLY: weekly_copy, MONTHLY: monthly_copy}


def send_due(deliver, *, now: datetime | None = None) -> int:
    """Hand every due summary to `deliver(user, rules, title, body)`.

    Each user stands alone, so one bad account never costs the rest theirs.
    """
    now = now or timezone.now()
    enabled = NotificationRule.objects.filter(
        Q(weekly_summary_enabled=True) | Q(monthly_report_enabled=True)
    ).select_related("user")
    sent = 0
    for rules in enabled:
        try:
            for field, on in due_for(rules, now):
                # Written before the claim, so a failure here is tried again.
                title, body = COPY[field](rules.user, on)
                if _claim(rules, field, on):
                    deliver(rules.user, rules, title, body)
                    sent += 1
        except Exception:
            logger.exception("Could not send a summary for rules %s.", rules.pk)
    return sent


def starting_now(rules: NotificationRule, changes: dict, today: date) -> dict:
    """What to set when a summary is switched on: count today as already sent,
    or turning it on on a Tuesday would send Monday's at once."""
    return {
        field: today
        for switch, field in (
            ("weekly_summary_enabled", WEEKLY),
            ("monthly_report_enabled", MONTHLY),
        )
        if changes.get(switch) and not getattr(rules, switch)
    }
