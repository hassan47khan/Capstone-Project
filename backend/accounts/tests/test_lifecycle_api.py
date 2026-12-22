"""Change password, export and delete account (handoff 09 §6)."""

import csv
import io
import json
from datetime import timedelta
from decimal import Decimal

import pytest
from django.apps import apps
from django.utils import timezone
from rest_framework.test import APIClient

from accounts import auth
from accounts.models import EmailLinkToken, User
from accounts.throttles import AccountPasswordThrottle
from extraction import service as gmail
from extraction.models import GmailConnection
from family.models import Family, Invitation, Membership
from notifications.models import DeviceToken
from subscriptions import operations, seed
from subscriptions.models import SharedPlanParticipant, Subscription

API = "/api/v1"
PASSWORD = f"{API}/me/password"
EXPORT = f"{API}/me/export"
DELETE = f"{API}/me/delete"
OLD = seed.DEMO_PASSWORD
NEW = "a brand new password"


def bearer(access):
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {access}")
    return client


def login(password, email=seed.ALEX.email):
    return APIClient().post(
        f"{API}/auth/login", {"email": email, "password": password}, format="json"
    )


def change(client, current=OLD, new=NEW):
    return client.post(PASSWORD, {"current_password": current, "new_password": new}, format="json")


# Change password --------------------------------------------------------------------


def test_the_new_password_works_and_the_old_one_does_not(alex, contract):
    phone = login(OLD).json()
    contract(change(bearer(phone["access"])), "/me/password")

    assert login(OLD).status_code == 401
    assert login(NEW).status_code == 200


def test_every_other_session_ends_and_this_one_goes_on(alex):
    phone, tablet = login(OLD).json(), login(OLD).json()
    pair = change(bearer(phone["access"])).json()

    assert bearer(tablet["access"]).get(f"{API}/me").status_code == 401
    refreshed = APIClient().post(
        f"{API}/auth/refresh", {"refresh": tablet["refresh"]}, format="json"
    )
    assert refreshed.status_code == 401
    assert bearer(pair["access"]).get(f"{API}/me").status_code == 200


def test_a_wrong_current_password_changes_nothing(alex, api, contract):
    response = change(api, current="not it")

    # 400, not 401: the app would refresh a good session and try again.
    assert response.status_code == 400
    error = contract(response, "/me/password")["error"]
    assert error["code"] == "password_incorrect"
    assert error["fields"] == {"current_password": ["That isn't your current password."]}
    assert login(OLD).status_code == 200


def test_the_new_password_follows_the_same_rule_as_sign_up(alex, api):
    error = change(api, new="short").json()["error"]
    assert error["fields"] == {"new_password": ["Use at least 8 characters."]}


def test_a_reset_link_from_before_the_change_stops_working(alex, api):
    token = auth.issue_link(alex, EmailLinkToken.Purpose.PASSWORD_RESET)
    assert change(api).status_code == 200

    response = APIClient().post(
        f"{API}/auth/password-reset/confirm",
        {"token": token, "password": "someone else's"},
        format="json",
    )
    assert response.status_code == 400
    assert login(NEW).status_code == 200


def test_guessing_the_password_from_a_signed_in_phone_is_limited(alex, api, monkeypatch):
    monkeypatch.setattr(AccountPasswordThrottle, "THROTTLE_RATES", {"account_password": "2/hour"})

    tries = [change(api, current="guess").status_code for _ in range(2)]
    # One count for both endpoints, or the other would be a second set of tries.
    last = api.post(DELETE, {"password": "guess"}, format="json")

    assert (tries, last.status_code) == ([400, 400], 429)
    assert int(last.headers["Retry-After"]) > 0


# Export -----------------------------------------------------------------------------


def rows(file):
    return list(csv.DictReader(io.StringIO(file["content"])))


def test_csv_has_one_row_per_subscription_at_its_own_price(alex, api, contract):
    file = contract(api.get(EXPORT, {"type": "csv"}), "/me/export")

    assert (file["filename"], file["mime_type"]) == (
        "subtrak-export-2026-10-01.csv",
        "text/csv",
    )
    exported = {r["name"]: r for r in rows(file)}
    assert set(exported) == set(
        Subscription.objects.filter(owner=alex).values_list("name", flat=True)
    )
    netflix = Subscription.objects.get(owner=alex, name="Netflix")
    assert (exported["Netflix"]["price"], exported["Netflix"]["currency"]) == (
        str(netflix.billing_price),
        "USD",
    )
    assert exported["Netflix"]["next_bill_date"] == netflix.next_bill_date.isoformat()


def test_with_no_subscriptions_the_csv_is_just_its_headers(db):
    user = User.objects.create_user(email="new@example.com", password="x")
    client = APIClient()
    client.force_authenticate(user)
    content = client.get(EXPORT).json()["content"]
    assert content.startswith("name,status,price,currency")
    assert content.count("\r\n") == 1


def test_a_name_that_looks_like_a_formula_is_kept_as_text(alex, api, categories):
    operations.create_subscription(
        today=seed.SEED_TODAY,
        owner=alex,
        name='=HYPERLINK("http://evil.example")',
        billing_price=Decimal("1.00"),
        start_date=seed.SEED_TODAY,
        category=categories["other"],
    )
    names = [r["name"] for r in rows(api.get(EXPORT).json())]
    assert '\'=HYPERLINK("http://evil.example")' in names


def test_json_holds_the_whole_account_and_no_secrets(alex, api, contract):
    file = contract(api.get(EXPORT, {"type": "json"}), "/me/export")
    data = json.loads(file["content"])

    assert data["profile"]["email"] == alex.email
    assert data["family"]["role"] == "admin"
    netflix = next(s for s in data["subscriptions"] if s["name"] == "Netflix")
    assert [e["event_type"] for e in netflix["history"]][-1] == "created"
    assert len(data["shared_plans"][0]["participants"]) == 3
    alex.refresh_from_db()
    assert alex.password not in file["content"]


def test_an_export_never_holds_anyone_elses_subscriptions(alex, api):
    jordan = User.objects.get(email=seed.JORDAN.email)
    Subscription.objects.filter(owner=jordan).update(notes="jordan's own note")
    for kind in ("csv", "json"):
        assert "jordan's own note" not in api.get(EXPORT, {"type": kind}).json()["content"]


def test_an_unknown_file_type_is_refused(api, contract):
    response = api.get(EXPORT, {"type": "pdf"})
    assert response.status_code == 400
    contract(response, "/me/export")


# Delete account ---------------------------------------------------------------------


@pytest.fixture
def jordan(alex):
    return User.objects.get(email=seed.JORDAN.email)


def delete(client, password=OLD):
    return client.post(DELETE, {"password": password}, format="json")


def signed_in(user):
    client = APIClient()
    client.force_authenticate(user)
    return client


def rows_naming(user_id):
    """Every row, in every collection, that still points at this user."""
    found = []
    for model in apps.get_models():
        for field in model._meta.concrete_fields:
            if field.is_relation and field.related_model is User:
                found += list(model._base_manager.filter(**{field.name: user_id}))
    return found


def test_deleting_leaves_no_row_that_names_the_user(alex, jordan, contract):
    operations.soft_delete(Subscription.objects.filter(owner=jordan).first())
    DeviceToken.objects.create(user=jordan, token="ExponentPushToken[j]", platform="ios")
    auth.issue_link(jordan, EmailLinkToken.Purpose.PASSWORD_RESET)
    pk = jordan.pk
    subs = list(Subscription.all_objects.filter(owner=pk).values_list("pk", flat=True))
    assert subs and rows_naming(pk)

    contract(delete(signed_in(jordan)), "/me/delete")

    assert not User.objects.filter(pk=pk).exists()
    assert rows_naming(pk) == []
    # The soft-deleted one too.
    assert not Subscription.all_objects.filter(pk__in=subs).exists()
    assert login(OLD, seed.JORDAN.email).status_code == 401


def test_everyone_else_keeps_their_family_and_their_figures(alex, jordan, api):
    before = api.get(f"{API}/analytics/summary").json()
    delete(signed_in(jordan))

    assert api.get(f"{API}/analytics/summary").json() == before
    emails = [m["email"] for m in api.get(f"{API}/family").json()["members"]]
    assert emails == [seed.ALEX.email, seed.SAM.email]


def test_their_address_leaves_other_peoples_plans_and_invitations(alex, jordan, api):
    family = Family.objects.get(owner=alex)
    Invitation.objects.create(
        family=family,
        email=jordan.email,
        digest="d",
        expires_at=timezone.now() + timedelta(days=1),
        invited_by=alex,
        sent_at=timezone.now(),
    )
    assert SharedPlanParticipant.objects.filter(email=jordan.email).exists()
    plan = api.get(f"{API}/shared-plans").json()["results"][0]

    delete(signed_in(jordan))

    assert not SharedPlanParticipant.objects.filter(email=jordan.email).exists()
    assert not Invitation.objects.filter(email=jordan.email).exists()
    # The split itself is Alex's, and does not move.
    after = api.get(f"{API}/shared-plans").json()["results"][0]
    assert [p["share"] for p in after["participants"]] == [p["share"] for p in plan["participants"]]


def test_the_only_admin_has_to_hand_the_family_over_first(alex, jordan, api, contract):
    GmailConnection.objects.create(
        user=alex,
        email="alex@gmail.com",
        refresh_token_encrypted="x",
        scopes="",
        connected_at=timezone.now(),
    )
    response = delete(api)
    assert contract(response, "/me/delete")["error"]["code"] == "last_admin"
    assert User.objects.filter(pk=alex.pk).exists()
    # Refused before anything was touched, the Gmail grant included.
    assert GmailConnection.objects.filter(user=alex).exists()

    Membership.objects.filter(user=jordan).update(role="admin")
    family = Family.objects.get(owner=alex)
    invite = Invitation.objects.create(
        family=family,
        email="riley@example.com",
        digest="d",
        expires_at=timezone.now() + timedelta(days=1),
        invited_by=alex,
        sent_at=timezone.now(),
    )
    assert delete(api).status_code == 204
    family.refresh_from_db()
    invite.refresh_from_db()
    assert (family.owner_id, invite.invited_by_id) == (jordan.pk, jordan.pk)


def test_a_family_of_one_goes_with_its_only_member(db):
    user = User.objects.create_user(email="solo@example.com", password="x")
    client = signed_in(user)
    client.post(f"{API}/family", {"name": "Just me"}, format="json")
    assert Family.objects.count() == 1

    assert delete(client, "x").status_code == 204
    assert not Family.objects.exists()


def test_google_is_told_before_the_token_is_gone(alex, jordan, monkeypatch):
    revoked = []
    monkeypatch.setattr(
        gmail, "_revoke_stored", lambda connection, **_: revoked.append(connection.email)
    )
    GmailConnection.objects.create(
        user=jordan,
        email="jordan@gmail.com",
        refresh_token_encrypted="x",
        scopes="",
        connected_at=timezone.now(),
    )
    delete(signed_in(jordan))
    assert revoked == ["jordan@gmail.com"]


def test_a_wrong_password_deletes_nothing(alex, jordan):
    response = delete(signed_in(jordan), "nope")
    assert response.status_code == 400
    assert response.json()["error"]["fields"] == {"password": ["That isn't your current password."]}
    assert User.objects.filter(pk=jordan.pk).exists()


def test_the_same_email_can_sign_up_again(alex, jordan):
    delete(signed_in(jordan))
    response = APIClient().post(
        f"{API}/auth/register", {"email": seed.JORDAN.email, "password": NEW}, format="json"
    )
    assert response.status_code == 201


@pytest.mark.parametrize("url", [PASSWORD, EXPORT, DELETE])
def test_each_needs_a_signed_in_user(db, url):
    client = APIClient()
    response = client.get(url) if url == EXPORT else client.post(url, {}, format="json")
    assert response.status_code == 401
