from rest_framework import serializers

from .models import User, UserSettings

# Minimum length only, the same rule client and server (handoff 04 §5, 05 §3).
PASSWORD_MIN_LENGTH = 8
PASSWORD_MESSAGE = f"Use at least {PASSWORD_MIN_LENGTH} characters."
EMAIL_MESSAGE = "Enter a valid email address."


class UserProfileSerializer(serializers.ModelSerializer):
    """Matches `UserProfile` in mobile/src/api/types.ts."""

    # ObjectId is not JSON; the client treats ids as opaque strings.
    id = serializers.CharField(read_only=True)
    email_verified = serializers.BooleanField(read_only=True)
    has_completed_first_run = serializers.BooleanField(
        read_only=True,
        required=False,
        help_text="False until the app has shown first-run onboarding; set with PATCH /me.",
    )

    class Meta:
        model = User
        fields = ["id", "email", "name", "email_verified", "has_completed_first_run"]
        read_only_fields = fields


class ProfileUpdateSerializer(serializers.Serializer):
    """PATCH /me. Every field is optional; send only what changes."""

    # "" (cleared) and null (never set) are different values (User.name).
    name = serializers.CharField(max_length=150, allow_null=True, allow_blank=True, required=False)
    has_completed_first_run = serializers.BooleanField(required=False)


def _email():
    return serializers.EmailField(
        error_messages={"invalid": EMAIL_MESSAGE, "required": EMAIL_MESSAGE, "blank": EMAIL_MESSAGE}
    )


def _new_password():
    return serializers.CharField(
        min_length=PASSWORD_MIN_LENGTH,
        max_length=128,
        trim_whitespace=False,
        style={"input_type": "password"},
        error_messages={
            "min_length": PASSWORD_MESSAGE,
            "required": PASSWORD_MESSAGE,
            "blank": PASSWORD_MESSAGE,
        },
    )


def _current_password():
    message = "Enter your current password."
    return serializers.CharField(
        max_length=128,
        trim_whitespace=False,
        style={"input_type": "password"},
        error_messages={"required": message, "blank": message},
    )


class RegisterSerializer(serializers.Serializer):
    email = _email()
    password = _new_password()


class RegisterResponseSerializer(serializers.Serializer):
    email = serializers.EmailField()
    verification_sent = serializers.BooleanField()


class LoginSerializer(serializers.Serializer):
    email = _email()
    password = serializers.CharField(
        trim_whitespace=False,
        style={"input_type": "password"},
        error_messages={"required": "Enter your password.", "blank": "Enter your password."},
    )


class PasswordChangeSerializer(serializers.Serializer):
    """POST /me/password."""

    current_password = _current_password()
    new_password = _new_password()


class AccountDeleteSerializer(serializers.Serializer):
    """POST /me/delete."""

    password = _current_password()


class ExportSerializer(serializers.Serializer):
    filename = serializers.CharField(help_text="e.g. subtrak-export-2026-10-01.csv")
    mime_type = serializers.CharField(help_text="text/csv or application/json")
    content = serializers.CharField(help_text="The whole file, as UTF-8 text.")


class TokenPairSerializer(serializers.Serializer):
    access = serializers.CharField(help_text="Short-lived access token (15 minutes).")
    refresh = serializers.CharField(
        help_text="Refresh token (7 days). Rotated on every refresh; keep it in secure storage."
    )


class RefreshSerializer(serializers.Serializer):
    refresh = serializers.CharField()


class EmailTokenSerializer(serializers.Serializer):
    token = serializers.CharField(help_text="The token from the emailed link.")


class EmailSerializer(serializers.Serializer):
    email = _email()


class CooldownSerializer(serializers.Serializer):
    cooldown_seconds = serializers.IntegerField(
        help_text="Keep Resend disabled for this long, with a visible countdown."
    )


class PasswordResetConfirmSerializer(serializers.Serializer):
    token = serializers.CharField(help_text="The token from the emailed link.")
    password = _new_password()


# Display settings (handoff 09 §1, §6) ---------------------------------------

# The formats the Date Format row offers (09 §1). Unicode date patterns, which
# both platforms and the client's formatter already speak. A fixed set, so the
# server never stores a pattern the client cannot render.
DATE_FORMATS = ("MMM d, yyyy", "MM/DD/YYYY", "DD/MM/YYYY", "YYYY-MM-DD")


class UserSettingsSerializer(serializers.Serializer):
    """The caller's display settings. Matches `UserSettings` in
    mobile/src/api/types.ts, plus 09's Date Format and App theme."""

    currency = serializers.CharField(
        source="display_currency", help_text="Display currency; billing currencies are per row."
    )
    timezone = serializers.SerializerMethodField(
        help_text='IANA name, e.g. "America/New_York". Null until the user picks one.'
    )
    timezone_set = serializers.SerializerMethodField(
        help_text="False while the server is treating the user as UTC (spec section 8)."
    )
    # Choices, not free text: the stored value is always one of these, so the
    # contract says so and the client gets a union instead of `string`.
    date_format = serializers.ChoiceField(choices=DATE_FORMATS)
    theme = serializers.ChoiceField(choices=UserSettings.Theme.choices)

    def get_timezone(self, prefs) -> str | None:
        return prefs.timezone or None

    def get_timezone_set(self, prefs) -> bool:
        return bool(prefs.timezone)


class UserSettingsUpdateSerializer(serializers.Serializer):
    """PATCH /me/settings. Every field optional: the screen saves one row at a time."""

    # Checked against the stored rates in the view, not here: "supported" and
    # "has a rate right now" are different failures with different messages.
    currency = serializers.CharField(required=False)
    # Null clears it, which puts the user back on UTC with the not-set flag.
    timezone = serializers.CharField(required=False, allow_null=True, allow_blank=True)
    date_format = serializers.ChoiceField(choices=DATE_FORMATS, required=False)
    theme = serializers.ChoiceField(choices=UserSettings.Theme.choices, required=False)


class CurrencyOptionSerializer(serializers.Serializer):
    """One row of SelectCurrency (09 §2). Matches `CurrencyOption` in types.ts."""

    code = serializers.CharField()
    name = serializers.CharField()
    symbol = serializers.CharField()
    rate_available = serializers.BooleanField(
        help_text="False when no rate is stored; the row is listed but cannot be chosen."
    )
    rate_as_of = serializers.DateField(
        allow_null=True,
        help_text="Date of the rate in use. Null for the base currency and when none is stored.",
    )


class CurrencyListSerializer(serializers.Serializer):
    provider = serializers.CharField(help_text="Named in the picker footer (09 §2).")
    results = CurrencyOptionSerializer(many=True)


class TimeZoneOptionSerializer(serializers.Serializer):
    """One row of SelectTimeZone (09 §4)."""

    name = serializers.CharField(help_text='IANA name, e.g. "America/New_York".')
    city = serializers.CharField(help_text='The last segment, spaced: "New York".')
    region = serializers.CharField(help_text="The group heading this row sits under.")
    abbreviation = serializers.CharField(
        help_text='Whatever is in force now, e.g. "EDT" in summer, "EST" in winter.'
    )
    utc_offset_minutes = serializers.IntegerField(
        help_text="Offset in force now. Add to UTC to get the zone's wall clock."
    )


class TimeZoneListSerializer(serializers.Serializer):
    regions = serializers.ListField(
        child=serializers.CharField(), help_text="Group headings, in display order."
    )
    results = TimeZoneOptionSerializer(many=True)
