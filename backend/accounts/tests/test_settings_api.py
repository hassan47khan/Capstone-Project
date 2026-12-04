"""`/me/settings`, `/currencies` and the currency preview on the summary
(handoff 09 §1–§3, §6).

The point of these: before this endpoint existed nothing the user chose in
Settings survived a restart. So each test asserts the value came back *and*
that the rest of the API agrees with it — a setting that persists but changes
no total would pass a shallower test.
"""

import pytest
from rest_framework.test import APIClient

from accounts.models import User, settings_for
from subscriptions import fx
from subscriptions.models import FxRate

SETTINGS = "/api/v1/me/settings"
CURRENCIES = "/api/v1/currencies"
SUMMARY = "/api/v1/analytics/summary"
TIMEZONES = "/api/v1/timezones"


@pytest.fixture
def other(db):
    """A second account, to prove one user's settings never reach another."""
    return User.objects.create_user(email="rosa@subtrak.test", password="s3cret!pass", name="Rosa")


def as_user(user):
    client = APIClient()
    client.force_authenticate(user)
    return client


# GET /me/settings -------------------------------------------------------------


@pytest.mark.django_db
def test_settings_returns_the_defaults(api, contract):
    body = contract(api.get(SETTINGS), "/me/settings")

    assert body["currency"] == "USD"
    assert body["date_format"] == "MMM d, yyyy"
    assert body["theme"] == "system"


@pytest.mark.django_db
def test_unset_timezone_is_null_and_flagged(api, alex, contract):
    """US-5's "time zone not set" state: the server treats them as UTC, and the
    screen needs to know that rather than show a zone the user never chose."""
    prefs = settings_for(alex)
    prefs.timezone = ""
    prefs.save(update_fields=["timezone"])

    body = contract(api.get(SETTINGS), "/me/settings")

    assert body["timezone"] is None
    assert body["timezone_set"] is False


@pytest.mark.django_db
def test_settings_needs_a_token():
    assert APIClient().get(SETTINGS).status_code == 401
    assert APIClient().patch(SETTINGS, {"theme": "dark"}, format="json").status_code == 401


# PATCH /me/settings — currency ------------------------------------------------


@pytest.mark.django_db
def test_currency_persists(api, contract):
    body = contract(api.patch(SETTINGS, {"currency": "EUR"}, format="json"), "/me/settings")

    assert body["currency"] == "EUR"
    # Read back through a second request: the value is stored, not echoed.
    assert api.get(SETTINGS).json()["currency"] == "EUR"


@pytest.mark.django_db
def test_changing_currency_reconverts_every_total(api):
    """The whole point of US-4. Totals are converted at the boundary from this
    setting, so the next summary read must come back in the new currency with a
    different figure — not the same number relabelled."""
    before = api.get(SUMMARY).json()
    assert before["display_currency"] == "USD"

    api.patch(SETTINGS, {"currency": "EUR"}, format="json")
    after = api.get(SUMMARY).json()

    assert after["display_currency"] == "EUR"
    assert after["monthly_total"]["currency"] == "EUR"
    assert after["monthly_total"]["amount"] != before["monthly_total"]["amount"]


@pytest.mark.django_db
def test_currency_is_accepted_lowercase(api):
    assert api.patch(SETTINGS, {"currency": "eur"}, format="json").json()["currency"] == "EUR"


@pytest.mark.django_db
def test_unsupported_currency_is_refused(api):
    response = api.patch(SETTINGS, {"currency": "KRW"}, format="json")

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "currency_unsupported"
    assert "currency" in response.json()["error"]["fields"]


@pytest.mark.django_db
def test_supported_currency_with_no_rate_is_refused(api):
    """09 §7 blocks a currency change that could not be converted. The server
    decides, so the client never has to guess from a stale rate list."""
    FxRate.objects.filter(currency="CHF").delete()

    response = api.patch(SETTINGS, {"currency": "CHF"}, format="json")

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "rate_unavailable"
    # Refused means unchanged, not half-applied.
    assert api.get(SETTINGS).json()["currency"] == "USD"


@pytest.mark.django_db
def test_base_currency_needs_no_rate(api):
    """USD is the base: every rate is quoted against it, so it is always
    displayable even with an empty rate table."""
    FxRate.objects.all().delete()
    api.patch(SETTINGS, {"currency": "USD"}, format="json")

    assert api.get(SETTINGS).json()["currency"] == "USD"


# PATCH /me/settings — time zone, date format, theme ---------------------------


@pytest.mark.django_db
def test_timezone_persists_and_is_flagged_set(api, contract):
    body = contract(
        api.patch(SETTINGS, {"timezone": "America/New_York"}, format="json"), "/me/settings"
    )

    assert body["timezone"] == "America/New_York"
    assert body["timezone_set"] is True


@pytest.mark.django_db
def test_invalid_timezone_is_refused(api):
    response = api.patch(SETTINGS, {"timezone": "Mars/Olympus_Mons"}, format="json")

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "timezone_invalid"


@pytest.mark.django_db
def test_timezone_can_be_cleared(api):
    """Null puts the user back on UTC with the not-set flag, which is a
    different state from having chosen UTC."""
    api.patch(SETTINGS, {"timezone": "Europe/Berlin"}, format="json")

    body = api.patch(SETTINGS, {"timezone": None}, format="json").json()

    assert body["timezone"] is None
    assert body["timezone_set"] is False


@pytest.mark.django_db
@pytest.mark.parametrize("value", ["MMM d, yyyy", "MM/DD/YYYY", "DD/MM/YYYY", "YYYY-MM-DD"])
def test_each_offered_date_format_is_accepted(api, value):
    assert api.patch(SETTINGS, {"date_format": value}, format="json").json()["date_format"] == value


@pytest.mark.django_db
def test_unknown_date_format_is_refused(api):
    """A fixed set, so the server never stores a pattern the client cannot render."""
    response = api.patch(SETTINGS, {"date_format": "yyyy/MM"}, format="json")

    assert response.status_code == 400
    assert "date_format" in response.json()["error"]["fields"]


@pytest.mark.django_db
@pytest.mark.parametrize("value", ["light", "dark", "system"])
def test_each_theme_is_accepted(api, value):
    assert api.patch(SETTINGS, {"theme": value}, format="json").json()["theme"] == value


@pytest.mark.django_db
def test_unknown_theme_is_refused(api):
    assert api.patch(SETTINGS, {"theme": "sepia"}, format="json").status_code == 400


@pytest.mark.django_db
def test_one_field_at_a_time_leaves_the_others(api):
    """The screen saves a single row per request (09 §8's optimistic update), so
    a PATCH must never reset the fields it does not mention."""
    api.patch(SETTINGS, {"currency": "EUR", "timezone": "Europe/London"}, format="json")

    api.patch(SETTINGS, {"theme": "dark"}, format="json")
    body = api.get(SETTINGS).json()

    assert (body["currency"], body["timezone"], body["theme"]) == ("EUR", "Europe/London", "dark")


@pytest.mark.django_db
def test_settings_are_per_user(api, other):
    assert api.patch(SETTINGS, {"currency": "EUR"}, format="json").status_code == 200

    assert as_user(other).get(SETTINGS).json()["currency"] == "USD"


# GET /currencies --------------------------------------------------------------


@pytest.mark.django_db
def test_currencies_lists_every_supported_one(api, contract):
    body = contract(api.get(CURRENCIES), "/currencies")

    assert [row["code"] for row in body["results"]] == list(fx.SUPPORTED_CURRENCIES)
    assert body["provider"] == fx.RATES_PROVIDER


@pytest.mark.django_db
def test_every_supported_currency_has_a_name_and_symbol(api):
    """A currency added to SUPPORTED_CURRENCIES without a name would otherwise
    reach the picker as a bare code."""
    rows = api.get(CURRENCIES).json()["results"]

    assert all(row["name"] and row["symbol"] for row in rows)


@pytest.mark.django_db
def test_currency_without_a_rate_is_listed_but_not_available(api):
    """The picker lists it and disables the row, rather than hiding a currency
    the user may be looking for (09 §2)."""
    FxRate.objects.filter(currency="BRL").delete()

    rows = {row["code"]: row for row in api.get(CURRENCIES).json()["results"]}

    assert rows["BRL"]["rate_available"] is False
    assert rows["BRL"]["rate_as_of"] is None
    assert rows["EUR"]["rate_available"] is True
    assert rows["EUR"]["rate_as_of"], "a stored rate carries the day it is for"


@pytest.mark.django_db
def test_base_currency_is_available_with_no_rate_row(api):
    FxRate.objects.all().delete()

    rows = {row["code"]: row for row in api.get(CURRENCIES).json()["results"]}

    assert rows["USD"]["rate_available"] is True
    assert rows["USD"]["rate_as_of"] is None


@pytest.mark.django_db
def test_currencies_needs_a_token():
    assert APIClient().get(CURRENCIES).status_code == 401


# GET /analytics/summary?currency= — the confirm sheet's preview ---------------


@pytest.mark.django_db
def test_preview_converts_without_saving(api, contract):
    """ConfirmCurrencyChange shows the real before and after (09 §3), so the
    figures must come from the money engine — and looking must not change
    anything, or backing out of the sheet would leave the currency switched."""
    body = contract(api.get(SUMMARY, {"currency": "EUR"}), "/analytics/summary")

    assert body["display_currency"] == "EUR"
    assert api.get(SETTINGS).json()["currency"] == "USD"
    assert api.get(SUMMARY).json()["display_currency"] == "USD"


@pytest.mark.django_db
def test_preview_matches_what_saving_would_give(api):
    """The number on the confirm sheet is the number the user gets. Asserted
    rather than assumed, because the preview and the saved path build their
    context differently."""
    previewed = api.get(SUMMARY, {"currency": "EUR"}).json()

    api.patch(SETTINGS, {"currency": "EUR"}, format="json")

    assert api.get(SUMMARY).json()["monthly_total"] == previewed["monthly_total"]


@pytest.mark.django_db
def test_preview_refuses_an_unsupported_currency(api):
    response = api.get(SUMMARY, {"currency": "KRW"})

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "currency_unsupported"


@pytest.mark.django_db
def test_summary_without_the_parameter_is_unchanged(api):
    """The parameter is additive: omitting it answers in the saved currency."""
    api.patch(SETTINGS, {"currency": "EUR"}, format="json")

    assert api.get(SUMMARY).json()["display_currency"] == "EUR"


# GET /timezones ---------------------------------------------------------------


@pytest.mark.django_db
def test_timezones_are_grouped_and_offset(api, contract):
    body = contract(api.get(TIMEZONES), "/timezones")

    assert body["regions"][0] == "Americas"
    rows = {row["name"]: row for row in body["results"]}
    assert rows["America/New_York"]["city"] == "New York"
    assert rows["America/New_York"]["region"] == "Americas"


@pytest.mark.django_db
def test_offsets_follow_daylight_saving(api):
    """A picker showing the wrong local time reads as broken, so the offset is
    the one in force now, not a fixed standard-time offset."""
    rows = {row["name"]: row for row in api.get(TIMEZONES).json()["results"]}
    eastern = rows["America/New_York"]

    assert eastern["utc_offset_minutes"] in (-300, -240)
    # Whichever is in force, the abbreviation agrees with it.
    assert eastern["abbreviation"] == ("EST" if eastern["utc_offset_minutes"] == -300 else "EDT")


@pytest.mark.django_db
def test_every_zone_sits_in_a_listed_region(api):
    """The screen groups by `region`; a row whose region has no heading would
    silently never render."""
    body = api.get(TIMEZONES).json()

    assert {row["region"] for row in body["results"]} <= set(body["regions"])


@pytest.mark.django_db
def test_legacy_zone_aliases_are_not_offered(api):
    """ "US/Hawaii" and "Pacific/Honolulu" are the same place; listing both asks
    the user to choose between identical rows."""
    names = {row["name"] for row in api.get(TIMEZONES).json()["results"]}

    assert "Pacific/Honolulu" in names
    assert not {name for name in names if name.startswith(("US/", "Etc/"))}


@pytest.mark.django_db
def test_offered_zones_are_all_settable(api):
    """Every row the picker offers must survive PATCH /me/settings. Spot-checked
    across regions rather than every one, which would be a slow test for no more
    confidence."""
    rows = api.get(TIMEZONES).json()["results"]
    by_region = {}
    for row in rows:
        by_region.setdefault(row["region"], row["name"])

    for name in by_region.values():
        assert api.patch(SETTINGS, {"timezone": name}, format="json").status_code == 200, name


@pytest.mark.django_db
def test_timezones_needs_a_token():
    assert APIClient().get(TIMEZONES).status_code == 401
