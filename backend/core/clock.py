"""What "today" means for a user: their local calendar date (US-5).

Every figure that depends on the date (next bills, trials, total spent, the
analytics windows) asks this module, so a whole request agrees on one day.
SUBTRAK_TODAY pins it for tests and demos, which run at SEED_TODAY (04 §4.1).
"""

from datetime import UTC, date, datetime, time, timedelta, tzinfo

from django.conf import settings
from django.utils import timezone

from accounts.models import settings_for
from accounts.services.timezones import resolve_timezone


def latest_today() -> date:
    """The latest date it can be anywhere right now.

    No zone is a full day ahead of UTC (the furthest is +14:00), so it is at
    most tomorrow in UTC.
    """
    pinned = getattr(settings, "SUBTRAK_TODAY", None)
    if pinned is not None:
        return pinned
    return timezone.now().astimezone(UTC).date() + timedelta(days=1)


def zone_for(user) -> tzinfo:
    """The user's time zone, UTC until they choose one."""
    return resolve_timezone(settings_for(user).timezone).zone


def event_day(at: datetime, zone: tzinfo) -> date:
    """The calendar day an event belongs to, comparable with `today_for`.

    An edit happens at an instant, so its day is the user's local one: 8 PM in
    New York is already tomorrow in UTC. An event recorded *on* a day (a
    confirmed charge, `operations.at_start_of`) is stored as midnight UTC
    exactly, and moving that into a zone west of UTC would lose a day.
    """
    at = at.astimezone(UTC)
    if at.time() == time.min:
        return at.date()
    return at.astimezone(zone).date()


def today_for(user) -> date:
    pinned = getattr(settings, "SUBTRAK_TODAY", None)
    if pinned is not None:
        return pinned
    return timezone.now().astimezone(zone_for(user)).date()
