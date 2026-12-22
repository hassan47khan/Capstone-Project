from django.contrib.auth.models import AbstractBaseUser, BaseUserManager, PermissionsMixin
from django.db import models
from django.utils import timezone

from .services.timezones import DEFAULT_SEND_TIME


class UserManager(BaseUserManager):
    def create_user(self, email, password=None, **extra_fields):
        if not email:
            raise ValueError("Users must have an email address.")
        # Spec section 4: emails are stored lower-cased so the unique index
        # treats Sam@Example.com and sam@example.com as one account.
        user = self.model(email=email.strip().lower(), **extra_fields)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_superuser(self, email, password=None, **extra_fields):
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        return self.create_user(email, password, **extra_fields)


class User(AbstractBaseUser, PermissionsMixin):
    """
    SubTrak account, keyed by email (spec sections 4 and 6).

    Settings and notification preferences live in their own collections
    (UserSettings, NotificationRule); this model holds identity and the token
    version. Failed logins are counted per email in LoginFailures, not here,
    so an email with no account locks out the same way.
    """

    email = models.EmailField(unique=True)
    # Nullable on purpose: the client's UserProfile types name as `string | null`,
    # and "never set" is different from "set to empty".
    name = models.CharField(max_length=150, null=True, blank=True)  # noqa: DJ001
    # A timestamp rather than a flag, as the spec's users collection defines;
    # the API exposes it as the boolean `email_verified`.
    email_verified_at = models.DateTimeField(null=True, blank=True)
    # Bumped by password reset. Every token carries it as a `tv` claim, and
    # accounts.tokens rejects a mismatch, so a bump ends every session at once
    # (spec section 6).
    token_version = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)
    is_staff = models.BooleanField(default=False)
    date_joined = models.DateTimeField(default=timezone.now)

    objects = UserManager()

    USERNAME_FIELD = "email"
    EMAIL_FIELD = "email"
    REQUIRED_FIELDS = []

    class Meta:
        db_table = "users"

    def __str__(self):
        return self.email

    @property
    def email_verified(self):
        return self.email_verified_at is not None

    @property
    def has_completed_first_run(self):
        return settings_for(self).has_completed_first_run


class UserSettings(models.Model):
    """One per user (handoff 04 §1). Created on first read by settings_for()."""

    class Theme(models.TextChoices):
        LIGHT = "light"
        DARK = "dark"
        SYSTEM = "system"

    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="settings")
    display_currency = models.CharField(max_length=3, default="USD")
    # IANA name; empty means "not set", which US-5 shows as UTC with a flag.
    timezone = models.CharField(max_length=64, blank=True, default="")
    date_format = models.CharField(max_length=20, default="MMM d, yyyy")
    theme = models.CharField(max_length=10, choices=Theme.choices, default=Theme.SYSTEM)
    locale = models.CharField(max_length=20, default="en-US")
    has_completed_first_run = models.BooleanField(default=False)

    class Meta:
        db_table = "user_settings"

    def __str__(self):
        return f"settings for {self.user}"


class NotificationRule(models.Model):
    """One per user (handoff 04 §1). Created on first read by rules_for()."""

    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="notification_rule")
    days_before_reminder = models.PositiveSmallIntegerField(default=3)
    reminder_time = models.TimeField(default=DEFAULT_SEND_TIME)
    send_push = models.BooleanField(default=True)
    send_email = models.BooleanField(default=False)
    # The lock screen shows "A subscription renews soon", never which one (spec
    # §11). The inbox and email still name it.
    hide_names_in_push = models.BooleanField(default=False)
    alert_on_any_price_change = models.BooleanField(default=True)
    # Only alert when a price rises by more than this, in the display currency
    # ("changes > $1.00", handoff 09 §5); null means any rise.
    price_alert_threshold = models.DecimalField(
        max_digits=10, decimal_places=2, null=True, blank=True
    )
    weekly_summary_enabled = models.BooleanField(default=False)
    monthly_report_enabled = models.BooleanField(default=False)
    # Day of the month the monthly report goes out, 1-28 so every month has it.
    report_delivery_day = models.PositiveSmallIntegerField(default=1)
    trial_alert_days_before = models.PositiveSmallIntegerField(default=2)
    # The day of the last one sent, so no summary goes out twice
    # (notifications/summaries.py). Never in the API.
    last_weekly_summary_on = models.DateField(null=True, blank=True, editable=False)
    last_monthly_report_on = models.DateField(null=True, blank=True, editable=False)

    class Meta:
        db_table = "notification_rules"

    def __str__(self):
        return f"notification rules for {self.user}"


class EmailLinkToken(models.Model):
    """A verification or password-reset link (spec section 6).

    Only the SHA-256 of the token is stored. A token is single-use, and issuing
    a new one for the same purpose ends the ones before it.
    """

    class Purpose(models.TextChoices):
        VERIFY_EMAIL = "verify_email"
        PASSWORD_RESET = "password_reset"

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="+")
    purpose = models.CharField(max_length=20, choices=Purpose.choices)
    digest = models.CharField(max_length=64, unique=True)
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "email_link_tokens"
        indexes = [models.Index(fields=["user", "purpose"], name="link_tokens_user_purpose")]

    def __str__(self):
        return f"{self.purpose} for {self.user}"


class RevokedRefreshToken(models.Model):
    """A refresh token that no longer works: rotated by /auth/refresh or ended
    by /auth/logout. simplejwt's blacklist app cannot run on MongoDB (its
    models hard-code integer ids), so this is the same idea keyed by `jti`.
    Password reset does not list tokens here; it bumps `token_version`."""

    jti = models.CharField(max_length=64, unique=True)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="+")
    # When the token would have expired anyway. A TTL index deletes the row then.
    expires_at = models.DateTimeField()
    revoked_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "revoked_refresh_tokens"

    def __str__(self):
        return self.jti


class LoginFailures(models.Model):
    """Failed logins for one email, and the lockout they caused: five inside
    the 10 minutes after the first lock it for 15 (spec section 6).

    Keyed by the SHA-256 of the normalized email, whether or not an account
    has it, so an unknown email locks exactly like a known one and the 423
    reveals nothing. The digest also keeps typed-in emails out of the database.

    `count` only ever changes by single atomic updates (accounts.auth), so
    parallel failures all count. A TTL index on `expires_at` (migration 0005)
    lets MongoDB delete a row once it no longer matters.
    """

    email_digest = models.CharField(max_length=64, unique=True)
    count = models.PositiveSmallIntegerField(default=0)
    # Failures count toward a lock until then; the first one after starts over.
    window_ends = models.DateTimeField()
    locked_until = models.DateTimeField(null=True, blank=True)
    # The later of window_ends and locked_until.
    expires_at = models.DateTimeField()

    class Meta:
        db_table = "login_failures"

    def __str__(self):
        return self.email_digest


def settings_for(user) -> UserSettings:
    return UserSettings.objects.get_or_create(user=user)[0]


def rules_for(user) -> NotificationRule:
    return NotificationRule.objects.get_or_create(user=user)[0]
