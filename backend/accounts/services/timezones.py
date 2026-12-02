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


# Obsolete names the picker must not offer (09 §4) ---------------------------
#
# `available_timezones()` returns every name in the tz database, and the
# database keeps old names working forever: "Asia/Calcutta" still resolves,
# beside "Asia/Kolkata". Listing both asks the user to choose between two
# identical rows, so the obsolete one is dropped.
#
# These are the aliases from four sections of the tz database's `backward`
# file — "Pre-1993 naming conventions", "Two-part names renamed to three-part
# names in 1995", "Non-zone.tab locations duplicating an existing location" and
# "Alternate names for the same location" — every one a superseded spelling of
# a zone this list still offers under its current name. Taken from tzdata
# 2026.5 (pinned in requirements.txt); `test_timezones.py` fails if any of them
# stops resolving or loses its replacement, which is what a tzdata bump would
# break.
#
# What is deliberately NOT here: the `backward` file's much larger "Pre-2013
# practice" section. Those aliases are real, distinct places that merely share
# another zone's rules — Europe/Amsterdam, Europe/Oslo, Europe/Stockholm,
# Asia/Kuala_Lumpur, Atlantic/Reykjavik and most African capitals among them.
# Filtering every `backward` name would take all of those out of the picker,
# which is far worse than the duplicates it set out to remove: someone in
# Amsterdam would find no Amsterdam. "Obsolete spelling" is the test, not
# "appears in `backward`".
#
# "UTC" is a `backward` alias too (of "Etc/UTC") and is kept on purpose: it is
# its own region in `_REGIONS` and the only zone a user can pick by offset.
_OBSOLETE_NAMES: frozenset[str] = frozenset(
    {
        # Pre-1993 naming conventions.
        "Australia/ACT",
        "Australia/LHI",
        "Australia/NSW",
        "Australia/North",
        "Australia/Queensland",
        "Australia/South",
        "Australia/Tasmania",
        "Australia/Victoria",
        "Australia/West",
        "Australia/Yancowinna",
        # Two-part names renamed to three-part names in 1995.
        "America/Buenos_Aires",
        "America/Catamarca",
        "America/Cordoba",
        "America/Indianapolis",
        "America/Jujuy",
        "America/Knox_IN",
        "America/Louisville",
        "America/Mendoza",
        "America/Virgin",
        "Pacific/Samoa",
        # Non-zone.tab locations duplicating an existing location.
        "Africa/Timbuktu",
        "America/Argentina/ComodRivadavia",
        "America/Atka",
        "America/Coral_Harbour",
        "America/Ensenada",
        "America/Fort_Wayne",
        "America/Montreal",
        "America/Nipigon",
        "America/Pangnirtung",
        "America/Porto_Acre",
        "America/Rainy_River",
        "America/Rosario",
        "America/Santa_Isabel",
        "America/Shiprock",
        "America/Thunder_Bay",
        "America/Yellowknife",
        "Asia/Choibalsan",
        "Asia/Chongqing",
        "Asia/Harbin",
        "Asia/Kashgar",
        "Asia/Tel_Aviv",
        "Atlantic/Jan_Mayen",
        "Australia/Canberra",
        "Australia/Currie",
        "Europe/Belfast",
        "Europe/Tiraspol",
        "Europe/Uzhgorod",
        "Europe/Zaporozhye",
        "Pacific/Enderbury",
        "Pacific/Johnston",
        "Pacific/Yap",
        # Alternate names for the same location.
        "Africa/Asmera",
        "America/Godthab",
        "Asia/Ashkhabad",
        "Asia/Calcutta",
        "Asia/Chungking",
        "Asia/Dacca",
        "Asia/Istanbul",
        "Asia/Katmandu",
        "Asia/Macao",
        "Asia/Rangoon",
        "Asia/Saigon",
        "Asia/Thimbu",
        "Asia/Ujung_Pandang",
        "Asia/Ulan_Bator",
        "Atlantic/Faeroe",
        "Europe/Kiev",
        "Europe/Nicosia",
        "Pacific/Ponape",
        "Pacific/Truk",
    }
)

# Each obsolete name above and the current name that replaces it. Kept so a
# test can prove the picker still offers the replacement rather than silently
# losing a place.
OBSOLETE_REPLACEMENTS: dict[str, str] = {
    "Africa/Asmera": "Africa/Nairobi",
    "Africa/Timbuktu": "Africa/Abidjan",
    "America/Argentina/ComodRivadavia": "America/Argentina/Catamarca",
    "America/Atka": "America/Adak",
    "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
    "America/Catamarca": "America/Argentina/Catamarca",
    "America/Coral_Harbour": "America/Panama",
    "America/Cordoba": "America/Argentina/Cordoba",
    "America/Ensenada": "America/Tijuana",
    "America/Fort_Wayne": "America/Indiana/Indianapolis",
    "America/Godthab": "America/Nuuk",
    "America/Indianapolis": "America/Indiana/Indianapolis",
    "America/Jujuy": "America/Argentina/Jujuy",
    "America/Knox_IN": "America/Indiana/Knox",
    "America/Louisville": "America/Kentucky/Louisville",
    "America/Mendoza": "America/Argentina/Mendoza",
    "America/Montreal": "America/Toronto",
    "America/Nipigon": "America/Toronto",
    "America/Pangnirtung": "America/Iqaluit",
    "America/Porto_Acre": "America/Rio_Branco",
    "America/Rainy_River": "America/Winnipeg",
    "America/Rosario": "America/Argentina/Cordoba",
    "America/Santa_Isabel": "America/Tijuana",
    "America/Shiprock": "America/Denver",
    "America/Thunder_Bay": "America/Toronto",
    "America/Virgin": "America/Puerto_Rico",
    "America/Yellowknife": "America/Edmonton",
    "Asia/Ashkhabad": "Asia/Ashgabat",
    "Asia/Calcutta": "Asia/Kolkata",
    "Asia/Choibalsan": "Asia/Ulaanbaatar",
    "Asia/Chongqing": "Asia/Shanghai",
    "Asia/Chungking": "Asia/Shanghai",
    "Asia/Dacca": "Asia/Dhaka",
    "Asia/Harbin": "Asia/Shanghai",
    "Asia/Istanbul": "Europe/Istanbul",
    "Asia/Kashgar": "Asia/Urumqi",
    "Asia/Katmandu": "Asia/Kathmandu",
    "Asia/Macao": "Asia/Macau",
    "Asia/Rangoon": "Asia/Yangon",
    "Asia/Saigon": "Asia/Ho_Chi_Minh",
    "Asia/Tel_Aviv": "Asia/Jerusalem",
    "Asia/Thimbu": "Asia/Thimphu",
    "Asia/Ujung_Pandang": "Asia/Makassar",
    "Asia/Ulan_Bator": "Asia/Ulaanbaatar",
    "Atlantic/Faeroe": "Atlantic/Faroe",
    "Atlantic/Jan_Mayen": "Europe/Berlin",
    "Australia/ACT": "Australia/Sydney",
    "Australia/Canberra": "Australia/Sydney",
    "Australia/Currie": "Australia/Hobart",
    "Australia/LHI": "Australia/Lord_Howe",
    "Australia/NSW": "Australia/Sydney",
    "Australia/North": "Australia/Darwin",
    "Australia/Queensland": "Australia/Brisbane",
    "Australia/South": "Australia/Adelaide",
    "Australia/Tasmania": "Australia/Hobart",
    "Australia/Victoria": "Australia/Melbourne",
    "Australia/West": "Australia/Perth",
    "Australia/Yancowinna": "Australia/Broken_Hill",
    "Europe/Belfast": "Europe/London",
    "Europe/Kiev": "Europe/Kyiv",
    "Europe/Nicosia": "Asia/Nicosia",
    "Europe/Tiraspol": "Europe/Chisinau",
    "Europe/Uzhgorod": "Europe/Kyiv",
    "Europe/Zaporozhye": "Europe/Kyiv",
    "Pacific/Enderbury": "Pacific/Kanton",
    "Pacific/Johnston": "Pacific/Honolulu",
    "Pacific/Ponape": "Pacific/Guadalcanal",
    "Pacific/Samoa": "Pacific/Pago_Pago",
    "Pacific/Truk": "Pacific/Port_Moresby",
    "Pacific/Yap": "Pacific/Port_Moresby",
}


def is_valid_timezone(name: str | None) -> bool:
    """True for any real IANA name, such as "America/New_York".

    Deliberately wider than what the picker offers: an obsolete spelling is
    hidden from the list (`_OBSOLETE_NAMES`) but still accepted here, so a
    user whose zone was stored as "Asia/Calcutta" before keeps working instead
    of being silently reset to UTC.
    """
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
# Obsolete names that DO carry a continental prefix ("Asia/Calcutta") are
# dropped by `_OBSOLETE_NAMES` above, which this prefix test cannot catch.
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
        if name in _OBSOLETE_NAMES:
            continue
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
