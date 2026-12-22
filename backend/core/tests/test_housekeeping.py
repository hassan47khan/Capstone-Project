"""The scheduled jobs on a deploy with no worker (core/housekeeping.py)."""

import os
import subprocess
import sys

import pytest
from django.conf import settings as django_settings
from django.test import Client

from core import housekeeping


class Clock:
    def __init__(self):
        self.now = 1000.0

    def monotonic(self):
        return self.now


@pytest.fixture
def clock(monkeypatch):
    clock = Clock()
    monkeypatch.setattr(housekeeping, "time", clock)
    housekeeping.reset()
    yield clock
    housekeeping.reset()


@pytest.fixture
def jobs(monkeypatch, clock):
    ran = []

    def fail():
        ran.append("broken")
        raise RuntimeError("no")

    monkeypatch.setattr(
        housekeeping,
        "_jobs",
        lambda: (
            ("broken", 60, fail),
            ("often", 60, lambda: ran.append("often")),
            ("rarely", 600, lambda: ran.append("rarely")),
        ),
    )
    return ran


@pytest.fixture
def inline(monkeypatch, settings):
    """Turned on, with the "thread" run in place so the test sees its effect."""
    settings.HOUSEKEEPING_IN_THREAD = True

    class Inline:
        def __init__(self, target, **_):
            self.start = target

    monkeypatch.setattr(housekeeping.threading, "Thread", Inline)
    monkeypatch.setattr(housekeeping.connections, "close_all", lambda: None)


def test_every_scheduled_job_has_a_fallback():
    # A job added to beat alone would never run on a deploy without a worker.
    scheduled = {
        row["task"].split(".")[-1] for row in django_settings.CELERY_BEAT_SCHEDULE.values()
    }
    assert {name for name, _, _ in housekeeping._jobs()} == scheduled


def test_each_job_runs_on_its_own_interval_and_a_failure_stops_nothing(jobs, clock, caplog):
    assert housekeeping.run_due_jobs() == ["broken", "often", "rarely"]
    assert "Housekeeping job broken failed." in caplog.text

    clock.now += 59
    assert housekeeping.run_due_jobs() == []
    clock.now += 1
    assert housekeeping.run_due_jobs() == ["broken", "often"]


def test_a_request_starts_whatever_is_due(jobs, clock, inline, db):
    Client().get("/api/v1/health/")
    assert jobs == ["broken", "often", "rarely"]

    Client().get("/api/v1/health/")
    assert len(jobs) == 3, "nothing was due again yet"

    clock.now += 60
    Client().get("/api/v1/health/")
    assert jobs[3:] == ["broken", "often"]


def test_only_one_run_at_a_time(jobs, inline):
    assert housekeeping._lock.acquire(blocking=False)
    try:
        assert housekeeping.start_if_due() is False
    finally:
        housekeeping._lock.release()
    assert housekeeping.start_if_due() is True


def test_it_is_off_unless_the_setting_is_on(jobs, settings):
    settings.HOUSEKEEPING_IN_THREAD = False
    assert housekeeping.start_if_due() is False
    assert jobs == []


@pytest.mark.parametrize(
    ("env", "expected"),
    [
        ({"RENDER": "true"}, "True"),
        # A worker runs the schedule, so the API must not.
        ({"RENDER": "true", "REDIS_URL": "redis://localhost:6379/0"}, "False"),
        # A demo pinned to the seed's date must not send mail or refresh rates.
        ({"RENDER": "true", "SUBTRAK_TODAY": "2026-10-01"}, "False"),
        ({}, "False"),
    ],
)
def test_it_is_on_only_for_a_real_deploy_with_no_worker(env, expected):
    clean = {k: v for k, v in os.environ.items() if k not in ("RENDER", "REDIS_URL")}
    result = subprocess.run(
        [
            sys.executable,
            "-c",
            "from config import settings; print(settings.HOUSEKEEPING_IN_THREAD)",
        ],
        cwd=django_settings.BASE_DIR,
        env={**clean, "REDIS_URL": "", "SUBTRAK_TODAY": "", **env},
        capture_output=True,
        text=True,
        check=True,
    )
    assert result.stdout.strip() == expected
