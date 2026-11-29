"""Time zone rules for US-5. Pure Python: no Django, database, or network."""

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from functools import lru_cache
from zoneinfo import ZoneInfo, available_timezones

UTC = ZoneInfo("UTC")
DEFAULT_SEND_TIME = time(9, 0)  # spec section 8: reminders go out at 09:00 local


@lru_cache(maxsize=1)
def _valid_names() -> frozenset[str]:
    return frozenset(available_timezones())


def is_valid_timezone(name: str | None) -> bool:
    """True only for real IANA names such as "America/New_York"."""
    return bool(name) and name in _valid_names()


@dataclass(frozen=True)
class ResolvedZone:
    zone: ZoneInfo
    label: str
    flagged: bool  # True means "time zone not set"


def resolve_timezone(name: str | None) -> ResolvedZone:
    """Use the user's zone, or fall back to UTC and flag it."""
    if is_valid_timezone(name):
        return ResolvedZone(ZoneInfo(name), name, False)
    return ResolvedZone(UTC, "UTC", True)


# The picker's zone list (09 §4) --------------------------------------------

# Regions the picker groups by, in the order it shows them, keyed by the first
# segment of the IANA name. Only the continental prefixes: the country aliases
# ("US/Hawaii", "Japan", "GB") and the "Etc/" offsets are deliberately left
# out, because each duplicates a canonical zone under an older name and a
# picker that lists both asks the user to choose between two identical rows.
# "Americas" reads better as a heading than "America".
_REGIONS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("Americas", ("America",)),
    ("Europe", ("Europe", "Atlantic")),
    ("Asia", ("Asia", "Indian")),
    ("Africa", ("Africa",)),
    ("Australia & Pacific", ("Australia", "Pacific")),
    ("UTC", ("UTC",)),
)


@dataclass(frozen=True)
class ZoneOption:
    """One row of SelectTimeZone."""

    name: str  # "America/New_York"
    city: str  # "New York"
    region: str  # "Americas"
    abbreviation: str  # "EDT" — whatever is in force on `at`
    utc_offset_minutes: int  # -240


def _region_of(name: str) -> str | None:
    head = name.split("/")[0]
    for region, prefixes in _REGIONS:
        if head in prefixes:
            return region
    return None


def zone_options(at: datetime) -> list[ZoneOption]:
    """Every zone the picker offers, with the offset in force at `at`.

    The offset is computed here rather than in the app: Hermes ships a
    cut-down ICU, so `Intl` with a `timeZone` gives different answers on a
    phone and under Jest (see mobile/src/api/format.ts). The client adds these
    minutes to its own clock, which is plain arithmetic and testable.

    Sorted by offset then city, so the list reads west to east within a region.
    """
    options = []
    for name in sorted(_valid_names()):
        region = _region_of(name)
        if region is None:
            continue
        zone = ZoneOption(
            name=name,
            city=name.split("/")[-1].replace("_", " "),
            region=region,
            abbreviation=at.astimezone(ZoneInfo(name)).tzname() or "",
            utc_offset_minutes=int(
                (at.astimezone(ZoneInfo(name)).utcoffset() or timedelta()).total_seconds() // 60
            ),
        )
        options.append(zone)
    order = {region: index for index, (region, _) in enumerate(_REGIONS)}
    return sorted(options, key=lambda z: (order[z.region], z.utc_offset_minutes, z.city))


def zone_regions() -> list[str]:
    """The group headings, in the order the picker shows them."""
    return [region for region, _ in _REGIONS]


def local_to_utc(
    local_date: date, tz_name: str | None, send_time: time = DEFAULT_SEND_TIME
) -> tuple[datetime, bool]:
    """Turn a local calendar date plus send time into a UTC instant.

    Returns (utc_datetime, flagged). Building from local wall-clock time is
    what keeps reminders at the right local hour across DST changes.
    """
    resolved = resolve_timezone(tz_name)
    local_dt = datetime.combine(local_date, send_time, tzinfo=resolved.zone)
    return local_dt.astimezone(UTC), resolved.flagged
