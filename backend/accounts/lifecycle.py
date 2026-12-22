"""Changing the password, exporting the data and deleting the account
(handoff 09 §6, spec §11 "Data lifecycle").
"""

import csv
import io
import json
import logging

from django.utils import timezone
from django_mongodb_backend import transaction
from rest_framework import status

from core.contract import ApiError
from extraction import service as gmail
from extraction.models import GmailConnection
from family import service as family
from family.models import Invitation, Membership
from subscriptions import presenters
from subscriptions.models import Charge, SharedPlan, SharedPlanParticipant, Subscription

from . import tokens
from .auth import clear_failures, end_links
from .models import EmailLinkToken, User, rules_for, settings_for

logger = logging.getLogger(__name__)

WRONG_PASSWORD = "That isn't your current password."


def _check_password(user: User, password: str, field: str) -> None:
    """400, not 401: the session is fine, and a 401 would make the app refresh
    it and send the wrong password a second time."""
    if not user.check_password(password):
        raise ApiError(
            status.HTTP_400_BAD_REQUEST,
            "password_incorrect",
            WRONG_PASSWORD,
            fields={field: [WRONG_PASSWORD]},
        )


# Change password --------------------------------------------------------------------


def change_password(user: User, current: str, new: str) -> dict:
    """Set a new password and end every other session, as a reset does.

    Returns a new pair, so the device that made the change stays signed in. A
    reset link emailed earlier stops working: it was asked for before this.
    """
    _check_password(user, current, "current_password")
    user.set_password(new)
    user.token_version += 1
    user.save(update_fields=["password", "token_version"])
    end_links(user, EmailLinkToken.Purpose.PASSWORD_RESET)
    clear_failures(user.email)
    return tokens.issue_pair(user)


# Export -----------------------------------------------------------------------------

CSV_COLUMNS = (
    "name",
    "status",
    "price",
    "currency",
    "billing_cycle",
    "custom_cycle_count",
    "custom_cycle_unit",
    "start_date",
    "next_bill_date",
    "cancelled_on",
    "category",
    "is_trial",
    "trial_ends_on",
    "payment_label",
    "is_private",
    "notes",
)

# A cell that starts with one of these is a formula to Excel and Sheets, so a
# subscription named "=HYPERLINK(...)" would run when the file is opened.
_FORMULA_STARTS = ("=", "+", "-", "@", "\t", "\r")


def _cell(value) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "yes" if value else "no"
    text = str(value)
    return f"'{text}" if text.startswith(_FORMULA_STARTS) else text


def _subscriptions(user: User):
    return (
        Subscription.objects.filter(owner=user)
        .select_related("category")
        .order_by("name", "start_date")
    )


def _csv(user: User) -> str:
    """One row per subscription. With none it is still a valid file: the
    headers alone (09 §7)."""
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(CSV_COLUMNS)
    for sub in _subscriptions(user):
        row = {
            "price": sub.billing_price,
            "currency": sub.billing_currency,
            "category": sub.category.display_name,
        }
        writer.writerow([_cell(row.get(c, getattr(sub, c, None))) for c in CSV_COLUMNS])
    return out.getvalue()


def _json(user: User, *, today) -> str:
    """Everything the account holds that is the user's own: their profile and
    settings, subscriptions with every change and charge, shared plans, and the
    family they are in. No password, token or other person's subscriptions."""
    ctx = presenters.Context.for_user(user, today=today)
    prefs, rules = settings_for(user), rules_for(user)
    membership = Membership.objects.filter(user=user).select_related("family").first()
    connection = GmailConnection.objects.filter(user=user).first()
    subscriptions = [
        {
            **presenters.subscription(sub, ctx),
            "history": presenters.history(sub),
            "charges": [
                {
                    "charged_on": charge.charged_on,
                    "expected_amount": charge.expected_amount,
                    "amount": charge.amount,
                    "currency": charge.currency,
                    "confirmed": charge.confirmed,
                }
                for charge in Charge.objects.filter(subscription=sub).order_by("charged_on")
            ],
        }
        for sub in _subscriptions(user)
    ]
    for row in subscriptions:
        # The app's drawing of the logo, not the user's data.
        del row["service_mark"]
    data = {
        "exported_at": timezone.now(),
        "profile": {"email": user.email, "name": user.name, "joined_at": user.date_joined},
        "settings": {
            "currency": prefs.display_currency,
            "timezone": prefs.timezone or None,
            "date_format": prefs.date_format,
            "theme": prefs.theme,
        },
        "notification_rules": {
            field: getattr(rules, field)
            for field in (
                "days_before_reminder",
                "reminder_time",
                "send_push",
                "send_email",
                "hide_names_in_push",
                "alert_on_any_price_change",
                "price_alert_threshold",
                "weekly_summary_enabled",
                "monthly_report_enabled",
                "report_delivery_day",
                "trial_alert_days_before",
            )
        },
        "connected_email": connection.email if connection else None,
        "family": {"name": membership.family.name, "role": membership.role} if membership else None,
        "subscriptions": subscriptions,
        "shared_plans": [
            {
                "subscription_id": plan.subscription_id,
                "participants": [
                    {"display_name": p.display_name, "email": p.email, "is_owner": p.is_owner}
                    for p in plan.participants.order_by("position")
                ],
            }
            for plan in SharedPlan.objects.filter(owner=user)
        ],
    }
    # Decimals, dates and ids as text, exactly: never through a float.
    return json.dumps(data, indent=2, ensure_ascii=False, default=_text)


def _text(value) -> str:
    return value.isoformat() if hasattr(value, "isoformat") else str(value)


def export(user: User, kind: str, *, today) -> dict:
    """The file as text, with the name and type to save it under."""
    content = _csv(user) if kind == "csv" else _json(user, today=today)
    return {
        "filename": f"subtrak-export-{today.isoformat()}.{kind}",
        "mime_type": "text/csv" if kind == "csv" else "application/json",
        "content": content,
    }


# Delete account ---------------------------------------------------------------------


def delete_account(user: User, password: str) -> None:
    """Delete the user and everything that is theirs, for good (09 §6).

    Order matters. The family rule comes first, because it can refuse and
    nothing may have changed yet. Google is told next, while the token that
    names the grant still exists. Then every row goes in one transaction: the
    user's own by the cascade, and what other people hold about them by hand.
    """
    _check_password(user, password, "password")
    family.check_can_leave(user)
    # Best effort, like Disconnect: our copy of the token goes either way.
    gmail.disconnect(user)
    email = user.email
    with transaction.atomic():
        family.leave_for_good(user)
        # Someone else's shared plan keeps the name they typed, or their shares
        # would change under them. The address is this user's, so it goes.
        SharedPlanParticipant.objects.filter(email__iexact=email).update(email=None)
        Invitation.objects.filter(email__iexact=email).delete()
        user.delete()
    clear_failures(email)
    # No id or address: the log must not keep what the user asked us to forget.
    logger.info("An account was deleted.")
