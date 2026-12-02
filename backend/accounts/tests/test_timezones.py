from datetime import date, datetime
from zoneinfo import ZoneInfo

import pytest

from accounts.services.timezones import (
    OBSOLETE_REPLACEMENTS,
    is_valid_timezone,
    local_to_utc,
    zone_options,
)

NY = ZoneInfo("America/New_York")


def test_us5_delivery_uses_local_time_not_server_utc():
    utc, flagged = local_to_utc(date(2026, 10, 10), "America/New_York")
    assert utc == datetime(2026, 10, 10, 13, 0, tzinfo=ZoneInfo("UTC"))  # EDT is UTC-4
    assert flagged is False


@pytest.mark.parametrize(
    "day, expected_utc_hour",
    [
        (date(2026, 10, 31), 13),  # before DST ends: EDT, UTC-4
        (date(2026, 11, 2), 14),  # after DST ends: EST, UTC-5
        (date(2027, 3, 13), 14),  # before DST starts: EST
        (date(2027, 3, 15), 13),  # after DST starts: EDT
    ],
)
def test_us5_dst_keeps_local_wall_clock_at_9am(day, expected_utc_hour):
    utc, _ = local_to_utc(day, "America/New_York")
    assert utc.hour == expected_utc_hour
    assert utc.astimezone(NY).hour == 9


@pytest.mark.parametrize("tz_name", [None, "", "Mars/Olympus"])
def test_us5_unset_or_invalid_defaults_to_utc_and_is_flagged(tz_name):
    utc, flagged = local_to_utc(date(2026, 10, 10), tz_name)
    assert utc == datetime(2026, 10, 10, 9, 0, tzinfo=ZoneInfo("UTC"))
    assert flagged is True


def test_valid_and_invalid_zone_names():
    assert is_valid_timezone("Europe/London")
    assert not is_valid_timezone("Europe/Nowhere")
    assert not is_valid_timezone("")
    assert not is_valid_timezone(None)


# The picker offers each place once (09 §4) ---------------------------------
#
# The tz database keeps every old name working forever, so `available_timezones()`
# hands back "Asia/Calcutta" beside "Asia/Kolkata". A picker showing both asks
# the user to choose between two identical rows.

AT = datetime(2026, 10, 1, 12, 0, tzinfo=ZoneInfo("UTC"))


def _offered() -> set[str]:
    return {option.name for option in zone_options(AT)}


@pytest.mark.parametrize("obsolete, current", sorted(OBSOLETE_REPLACEMENTS.items()))
def test_obsolete_names_are_not_offered_but_their_replacement_is(obsolete, current):
    offered = _offered()
    assert obsolete not in offered
    # The point is to drop a duplicate row, never a place. If a tzdata bump
    # renames one of these, this half of the assertion is what fails.
    assert current in offered


@pytest.mark.parametrize("obsolete", sorted(OBSOLETE_REPLACEMENTS))
def test_an_obsolete_name_is_still_accepted_as_a_stored_zone(obsolete):
    # Hidden from the list, but a user whose zone was saved under the old
    # spelling must not be quietly reset to UTC.
    assert is_valid_timezone(obsolete) is True


def test_no_two_rows_are_the_same_place_in_the_same_region():
    rows = zone_options(AT)
    seen = [(option.region, option.city) for option in rows]
    assert len(seen) == len(set(seen))


@pytest.mark.parametrize(
    "name",
    [
        # Each of these is a `backward` alias too, but of the "pre-2013
        # practice" kind: a real, distinct place that merely shares another
        # zone's rules. Filtering every alias would leave someone in Amsterdam
        # with no Amsterdam, which is worse than the duplicates.
        "Europe/Amsterdam",
        "Europe/Oslo",
        "Europe/Stockholm",
        "Europe/Copenhagen",
        "Asia/Kuala_Lumpur",
        "Atlantic/Reykjavik",
        "Africa/Accra",
        "Africa/Kinshasa",
        "Pacific/Chuuk",
        # An alias of "Etc/UTC", kept because it is its own region.
        "UTC",
    ],
)
def test_distinct_places_that_share_rules_are_still_offered(name):
    assert name in _offered()
