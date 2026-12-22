from datetime import date

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models
from django_mongodb_backend.fields import (
    EmbeddedModelArrayField,
    EmbeddedModelField,
    ObjectIdField,
)
from django_mongodb_backend.indexes import EmbeddedFieldIndex
from django_mongodb_backend.managers import MongoManager
from django_mongodb_backend.models import EmbeddedModel

from .services.cycles import CUSTOM_UNITS, CYCLES, Cycle
from .services.validation import (
    PAYMENT_LABEL_MAX,
    PRICE_MESSAGE,
    currency_precision_message,
    fits_currency,
    is_valid_price,
    looks_like_card_number,
)

# Money columns. DecimalField is stored as BSON Decimal128, which round-trips
# Python's Decimal exactly (asserted in test_models), so no float ever touches
# a price. Two places are enough for every stored price; computed values such
# as Headspace's 6.495 are never stored (handoff 04 §2).
PRICE_DIGITS = {"max_digits": 10, "decimal_places": 2}


class Category(models.Model):
    """One taxonomy, used everywhere: exactly the seven system slugs (handoff 04 §1)."""

    slug = models.SlugField(max_length=40, unique=True)
    display_name = models.CharField(max_length=60)
    # A key into the mobile theme's category palette, never a hex value.
    color_token_key = models.CharField(max_length=40)
    is_system = models.BooleanField(default=False)

    class Meta:
        db_table = "categories"

    def __str__(self):
        return self.display_name


class ServiceCatalogEntry(models.Model):
    """Prefill for the Add Subscription picker (handoff 04 §4.7, 07 §2)."""

    name = models.CharField(max_length=100, unique=True)
    default_price = models.DecimalField(**PRICE_DIGITS)
    default_currency = models.CharField(max_length=3, default="USD")
    billing_cycle = models.CharField(max_length=10, default="monthly")
    custom_cycle_count = models.PositiveSmallIntegerField(null=True, blank=True)
    custom_cycle_unit = models.CharField(max_length=10, null=True, blank=True)  # noqa: DJ001
    category = models.ForeignKey(Category, on_delete=models.PROTECT, related_name="+")
    brand_hex = models.CharField(max_length=7)
    tint_hex = models.CharField(max_length=7)
    mark = models.CharField(max_length=2)

    class Meta:
        db_table = "service_catalog"

    def __str__(self):
        return self.name


class FxRate(models.Model):
    """Units of `currency` per one US dollar, for display conversion only."""

    currency = models.CharField(max_length=3, unique=True)
    rate = models.DecimalField(max_digits=18, decimal_places=8)
    as_of = models.DateTimeField()

    class Meta:
        db_table = "fx_rates"

    def __str__(self):
        return f"USD->{self.currency} {self.rate}"


class Participant(EmbeddedModel):
    email = models.EmailField()
    # Filled in when a verified user with this email claims the invitation.
    user_id = ObjectIdField(null=True, blank=True)


class Sharing(EmbeddedModel):
    split_method = models.CharField(max_length=20, default="equal")
    # Spec section 4 caps a shared plan at 20 participants.
    participants = EmbeddedModelArrayField(Participant, max_size=20, default=list)


class VisibleSubscriptionManager(MongoManager):
    """Leaves soft-deleted subscriptions out, so no screen can forget to (handoff 04 §2)."""

    def get_queryset(self):
        return super().get_queryset().exclude(status=Subscription.Status.DELETED)


class Subscription(models.Model):
    class Status(models.TextChoices):
        ACTIVE = "active"
        CANCELLED = "cancelled"
        DELETED = "deleted"

    class TrialDecision(models.TextChoices):
        NONE = "none"
        KEEP = "keep"
        REMIND = "remind"

    # A ForeignKey rather than a bare ObjectId so ownership is enforced by
    # Django and queries can filter on owner directly. Stored as `owner_id`.
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="subscriptions"
    )
    name = models.CharField(max_length=100)
    billing_price = models.DecimalField(**PRICE_DIGITS)
    billing_currency = models.CharField(max_length=3, default="USD")
    billing_cycle = models.CharField(
        max_length=10, choices=[(c, c) for c in CYCLES], default="monthly"
    )
    custom_cycle_count = models.PositiveSmallIntegerField(null=True, blank=True)
    custom_cycle_unit = models.CharField(  # noqa: DJ001 - null means "not a custom cycle"
        max_length=10, choices=[(u, u) for u in CUSTOM_UNITS], null=True, blank=True
    )
    # The first charge. Shares its day-of-month with every later bill.
    start_date = models.DateField()
    # Derived from start_date + cycle by operations.refresh_next_bill_date;
    # stored only so lists can sort and filter on it in MongoDB.
    next_bill_date = models.DateField(null=True, blank=True)
    category = models.ForeignKey(
        Category, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    notes = models.TextField(blank=True, default="")
    # Display only, e.g. "Visa ••4242". Never a card number (handoff 04 §1).
    payment_label = models.CharField(max_length=PAYMENT_LABEL_MAX, blank=True, default="")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.ACTIVE)
    # What Restore (the Undo toast) puts back after a soft delete.
    status_before_delete = models.CharField(  # noqa: DJ001 - null means "not deleted"
        max_length=10, choices=Status.choices, null=True, blank=True
    )
    cancelled_on = models.DateField(null=True, blank=True)
    # Trials (handoff 04 §6a). billing_price is the price after the trial.
    is_trial = models.BooleanField(default=False)
    trial_ends_on = models.DateField(null=True, blank=True)
    trial_length_days = models.PositiveSmallIntegerField(null=True, blank=True)
    trial_reminder_enabled = models.BooleanField(default=True)
    trial_decision = models.CharField(
        max_length=10, choices=TrialDecision.choices, default=TrialDecision.NONE
    )
    # Family privacy (10 §2, option A): still counted in the family total, but
    # shown to everyone else in the family as "Private subscription", no name.
    is_private = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    # Embedded: participants are always read with their plan and are bounded.
    sharing = EmbeddedModelField(Sharing, null=True, blank=True)

    # The first manager is Django's default, so the filtered one goes first.
    objects = VisibleSubscriptionManager()
    # Includes soft-deleted rows. Only Restore, purge and history should use it.
    # DJ012 is a false positive: ruff reads VisibleSubscriptionManager() above
    # as a field, not a manager.
    all_objects = MongoManager()  # noqa: DJ012

    class Meta:
        db_table = "subscriptions"
        base_manager_name = "all_objects"
        indexes = [
            # Serves claiming invitations at registration (spec section 4).
            # Since backend 6.1, an index on a field inside an embedded model
            # must be declared here, on the top-level model, with
            # EmbeddedFieldIndex; a plain Index rejects the dotted path.
            EmbeddedFieldIndex(
                fields=["sharing.participants.email"],
                name="subs_participant_email",
            ),
            # The default list: a user's subscriptions by status, soonest bill first.
            models.Index(
                fields=["owner", "status", "next_bill_date"], name="subs_owner_status_bill"
            ),
            models.Index(fields=["owner", "category"], name="subs_owner_category"),
            # The trial-conversion job.
            models.Index(fields=["is_trial", "trial_ends_on"], name="subs_trial_ends"),
        ]

    def __str__(self):
        return self.name

    @property
    def cycle(self) -> Cycle:
        return Cycle(self.billing_cycle, self.custom_cycle_count, self.custom_cycle_unit)

    @property
    def first_bill_on(self) -> date:
        """The day billing starts, which every later bill is counted from.

        `start_date`, except after a free trial: nothing is charged on the day
        a trial begins, and the first bill is the day it ends (04 §6a).
        """
        if self.trial_ends_on is None:
            return self.start_date
        return max(self.start_date, self.trial_ends_on)

    def clean(self):
        errors = {}
        self.name = (self.name or "").strip()
        if not self.name:
            errors["name"] = "Enter a name."
        if not is_valid_price(self.billing_price):
            errors["billing_price"] = PRICE_MESSAGE
        elif not fits_currency(self.billing_price, self.billing_currency):
            # Checked here so POST, PATCH (a currency change too) and Confirm
            # and track all refuse it.
            errors["billing_price"] = currency_precision_message(self.billing_currency)
        if self.start_date is None:
            errors["start_date"] = "Choose a start date."
        if self.category_id is None:
            errors["category"] = "Choose a category."
        if self.payment_label and looks_like_card_number(self.payment_label):
            errors["payment_label"] = "Enter a label such as 'Visa ••4242', not a card number."
        try:
            self.cycle  # noqa: B018 - validates the cycle fields together
        except ValueError as error:
            errors["billing_cycle"] = str(error)
        if self.is_trial and (self.trial_ends_on is None or not self.trial_length_days):
            errors["trial_ends_on"] = "A trial needs an end date and a length."
        if errors:
            raise ValidationError(errors)


class PriceHistoryEvent(models.Model):
    """Append-only history; drives the price chart, Edit History and price alerts.

    Values are JSON with money as decimal strings, e.g. {"price": "13.99",
    "currency": "USD"}. A price_change never crosses currencies: any change
    of currency is one currency_change from the old price and currency to the
    new ones, even if the price changed in the same edit. price_change events
    written before currency was recorded have only "price"
    (operations.price_events works out theirs).
    Kept when a subscription is soft-deleted; removed only by a purge.
    """

    class EventType(models.TextChoices):
        CREATED = "created"
        PRICE_CHANGE = "price_change"
        CURRENCY_CHANGE = "currency_change"
        CATEGORY_CHANGE = "category_change"
        CYCLE_CHANGE = "cycle_change"
        CANCELLED = "cancelled"

    subscription = models.ForeignKey(Subscription, on_delete=models.CASCADE, related_name="history")
    event_type = models.CharField(max_length=20, choices=EventType.choices)
    occurred_at = models.DateTimeField()
    old_value = models.JSONField(null=True, blank=True)
    new_value = models.JSONField(null=True, blank=True)

    # MongoManager adds raw_aggregate, which the analytics pipelines use.
    objects = MongoManager()

    class Meta:
        db_table = "price_history_events"
        ordering = ["occurred_at"]
        indexes = [
            models.Index(fields=["subscription", "occurred_at"], name="history_sub_time"),
            models.Index(fields=["event_type", "occurred_at"], name="history_type_time"),
        ]

    def __str__(self):
        return f"{self.event_type} @ {self.occurred_at:%Y-%m-%d}"


class Charge(models.Model):
    """One bill that went by, waiting for the user to say what it really was.

    The system design spec's `billing_events`, named `charges` here and
    without `source` until manual entry exists (errata, 2026-11-11). Built
    for US-19; US-16's history and backfill are not. When a renewal date
    passes, the roll-forward job writes the latest bill here at the price on
    file, unconfirmed, and the app asks "Was the charge different?". Confirming it,
    as is or with the real amount, is the only thing that can raise a
    price-increase alert: an edit to the price is the user's own change and
    never alerts (spec, billing events and price-change detection).

    `expected_amount` is the price on file when the bill went by, kept apart
    from `amount` so the comparison survives the user's correction.
    """

    class Outcome(models.TextChoices):
        HIGHER = "higher"
        LOWER = "lower"
        SAME = "same"
        # The subscription changed currency since this bill, so the two
        # amounts cannot be compared without an exchange rate faking a change.
        NEEDS_REVIEW = "needs_review"

    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    subscription = models.ForeignKey(Subscription, on_delete=models.CASCADE, related_name="charges")
    charged_on = models.DateField()
    expected_amount = models.DecimalField(**PRICE_DIGITS)
    amount = models.DecimalField(**PRICE_DIGITS)
    # The billing currency on the day; amount and expected_amount are both in it.
    currency = models.CharField(max_length=3)
    confirmed = models.BooleanField(default=False)
    outcome = models.CharField(  # noqa: DJ001 - null until confirmed
        max_length=12, choices=Outcome.choices, null=True, blank=True
    )
    confirmed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "charges"
        ordering = ["-charged_on"]
        constraints = [
            # One per bill, so the hourly job running twice writes nothing new.
            models.UniqueConstraint(
                fields=["subscription", "charged_on"], name="charge_unique_per_bill"
            )
        ]
        indexes = [models.Index(fields=["owner", "confirmed"], name="charge_owner_confirmed")]

    def __str__(self):
        return f"{self.amount} {self.currency} on {self.charged_on}"


class IdempotencyKey(models.Model):
    """An `Idempotency-Key` a client sent with POST /subscriptions, and what it
    created (system design spec, data integrity practices).

    A retry with the same key and the same body gets the original subscription
    back instead of a second one. Keys are per user, unique on (owner, key),
    and a TTL index on `expires_at` (migration 0003) drops them after a day.
    """

    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    key = models.CharField(max_length=255)
    # SHA-256 of the request body, so a reused key with a different body is caught.
    request_digest = models.CharField(max_length=64)
    subscription = models.ForeignKey(Subscription, on_delete=models.CASCADE, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()

    class Meta:
        db_table = "idempotency_keys"
        constraints = [
            models.UniqueConstraint(fields=["owner", "key"], name="idempotency_key_per_owner")
        ]

    def __str__(self):
        return self.key


# Shared plans (handoff 04 §6a, 11 §2.6) ------------------------------------------------
#
# Three collections, as 04 §6a names them. Separate from the embedded
# `Subscription.sharing` above, which is the spec's invitation model for
# SubTrak users; these participants are named contacts who may never sign up.
# Nothing here is ever read by the totals: a shared bill still counts in full
# for its owner (11 §2.6).


class SharedPlan(models.Model):
    class SplitMode(models.TextChoices):
        EQUAL = "equal"

    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="shared_plans"
    )
    subscription = models.ForeignKey(
        Subscription, on_delete=models.CASCADE, related_name="shared_plans"
    )
    split_mode = models.CharField(max_length=10, choices=SplitMode.choices, default=SplitMode.EQUAL)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "shared_plans"
        constraints = [
            # One plan per subscription: a second POST is 409 `already_shared`.
            models.UniqueConstraint(fields=["subscription"], name="shared_plan_per_subscription")
        ]
        indexes = [models.Index(fields=["owner", "created_at"], name="shared_plan_owner")]

    def __str__(self):
        return f"shared plan {self.pk}"


class SharedPlanParticipant(models.Model):
    plan = models.ForeignKey(SharedPlan, on_delete=models.CASCADE, related_name="participants")
    display_name = models.CharField(max_length=60)
    email = models.EmailField(null=True, blank=True)  # noqa: DJ001 - null means "no address"
    # 0 is the owner, who absorbs any extra cent of the split.
    position = models.PositiveSmallIntegerField()
    is_owner = models.BooleanField(default=False)

    class Meta:
        db_table = "shared_plan_participants"
        constraints = [
            models.UniqueConstraint(fields=["plan", "position"], name="participant_position")
        ]

    def __str__(self):
        return self.display_name


class SharedPlanPayment(models.Model):
    """One participant's share for one billing period (YYYY-MM)."""

    class Status(models.TextChoices):
        PAID = "paid"
        PENDING = "pending"

    participant = models.ForeignKey(
        SharedPlanParticipant, on_delete=models.CASCADE, related_name="payments"
    )
    period = models.CharField(max_length=7)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    paid_at = models.DateTimeField(null=True, blank=True)
    last_reminded_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "shared_plan_payments"
        constraints = [
            models.UniqueConstraint(
                fields=["participant", "period"], name="payment_per_participant_period"
            )
        ]

    def __str__(self):
        return f"{self.participant_id} {self.period} {self.status}"
