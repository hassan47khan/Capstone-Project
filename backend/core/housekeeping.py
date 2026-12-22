"""The scheduled jobs, for a deploy that has no worker.

Trials convert, bills roll forward and reminders go out from Celery beat
(CELERY_BEAT_SCHEDULE). Render has no free worker, so the deployed API ran
without one and none of it ever happened: a trial never became a subscription,
and a renewal alert was never sent.

With no worker, the API runs the same jobs itself, on a thread beside whichever
request finds one due. It is a fallback and not a second scheduler. Nothing
runs while the service is asleep, so alerts can be late, and the first request
after a sleep catches up. A real worker is still the better answer: set
REDIS_URL and this turns itself off (settings.HOUSEKEEPING_IN_THREAD).

Every job is safe to run twice, which is what lets each process keep its own
timetable: conversions and roll-forwards are conditional updates, and a
reminder is claimed before it is sent.
"""

import logging
import threading
import time

from django.conf import settings
from django.db import connections

logger = logging.getLogger(__name__)

MINUTE = 60
HOUR = 60 * MINUTE


def _jobs() -> tuple:
    # Imported here: the tasks import models, which aren't ready when the
    # middleware is loaded.
    from notifications import tasks as notifications
    from subscriptions import tasks as subscriptions

    # Conversions and roll-forwards first: they write the reminders that the
    # dispatcher then sends.
    return (
        ("convert_expired_trials", HOUR, subscriptions.convert_expired_trials),
        ("roll_forward_renewals", HOUR, subscriptions.roll_forward_renewals),
        ("send_spending_summaries", HOUR, notifications.send_spending_summaries),
        ("dispatch_due_reminders", 5 * MINUTE, notifications.dispatch_due_reminders),
        ("check_push_receipts", 15 * MINUTE, notifications.check_push_receipts),
        ("refresh_exchange_rates", 12 * HOUR, subscriptions.refresh_exchange_rates),
    )


_lock = threading.Lock()
# When each job is next due, by time.monotonic(). In memory on purpose: a
# restart runs everything once, which is what catching up after a sleep needs.
_due: dict[str, float] = {}
# When any job is next due, so nearly every request only compares two numbers.
_next_check = 0.0


def run_due_jobs() -> list[str]:
    """Run every job that is due and return their names. One failure is logged
    and never stops the others."""
    global _next_check
    ran = []
    for name, interval, job in _jobs():
        now = time.monotonic()
        if _due.get(name, now) > now:
            continue
        _due[name] = now + interval
        try:
            job()
        except Exception:
            logger.exception("Housekeeping job %s failed.", name)
        ran.append(name)
    _next_check = min(_due.values())
    return ran


def _run() -> None:
    try:
        run_due_jobs()
    finally:
        # The thread's own database connection, which nothing else closes.
        connections.close_all()
        _lock.release()


def start_if_due() -> bool:
    """Start the jobs on a thread if any is due and none is running."""
    if not settings.HOUSEKEEPING_IN_THREAD or time.monotonic() < _next_check:
        return False
    if not _lock.acquire(blocking=False):
        return False
    try:
        threading.Thread(target=_run, name="housekeeping", daemon=True).start()
    except RuntimeError:  # No thread to be had; the next request tries again.
        _lock.release()
        return False
    return True


def reset() -> None:
    """Make every job due again. For tests."""
    global _next_check
    _due.clear()
    _next_check = 0.0


class HousekeepingMiddleware:
    """Looks for due jobs after each response, the health check's included."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        start_if_due()
        return response
