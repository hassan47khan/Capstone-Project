"""Auth endpoints (handoff 04 §5). The rules are in accounts.auth and the
session tokens in accounts.tokens; these views validate and serialize."""

import math

from django.utils import timezone as django_timezone
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import serializers, status
from rest_framework.generics import RetrieveAPIView
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from core.clock import today_for
from core.contract import ApiError, errors
from notifications.scheduling import reschedule_for_user
from subscriptions import fx
from subscriptions.models import FxRate

from . import auth, lifecycle, tokens
from .models import settings_for
from .serializers import (
    AccountDeleteSerializer,
    CooldownSerializer,
    CurrencyListSerializer,
    EmailSerializer,
    EmailTokenSerializer,
    ExportSerializer,
    LoginSerializer,
    PasswordChangeSerializer,
    PasswordResetConfirmSerializer,
    ProfileUpdateSerializer,
    RefreshSerializer,
    RegisterResponseSerializer,
    RegisterSerializer,
    TimeZoneListSerializer,
    TokenPairSerializer,
    UserProfileSerializer,
    UserSettingsSerializer,
    UserSettingsUpdateSerializer,
)
from .services.timezones import is_valid_timezone, zone_options, zone_regions
from .throttles import AccountPasswordThrottle, AuthEmailThrottle, AuthIPThrottle

NO_CONTENT = OpenApiResponse(description="Done; no body.")


class MeView(RetrieveAPIView):
    """The signed-in user's profile. Authentication comes from the defaults."""

    serializer_class = UserProfileSerializer

    def get_object(self):
        return self.request.user


class ProfileView(MeView):
    """GET and PATCH /me."""

    @extend_schema(
        operation_id="me_update",
        tags=["me"],
        request=ProfileUpdateSerializer,
        responses={200: UserProfileSerializer, **errors(400, 401)},
    )
    def patch(self, request):
        """Change the name, or record that first-run onboarding is done."""
        serializer = ProfileUpdateSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        user = request.user
        if "name" in data:
            user.name = data["name"]
            user.save(update_fields=["name"])
        if "has_completed_first_run" in data:
            prefs = settings_for(user)
            prefs.has_completed_first_run = data["has_completed_first_run"]
            prefs.save(update_fields=["has_completed_first_run"])
        return Response(UserProfileSerializer(user).data)


class SettingsView(APIView):
    """`/me/settings` — the display settings behind handoff 09's Display group
    and Profile's theme control.

    Like `/me/notification-rules`, neither `04 §5` nor `09` names a path, so
    this is the one chosen here: under `/me` with the rest of the caller's own
    settings. Called out in the pull request.

    Changing the currency needs no other work: every total is converted at the
    boundary from `settings_for(user).display_currency`
    (`subscriptions/presenters.py`), so the next read of any analytics endpoint
    comes back in the new currency.
    """

    @extend_schema(
        operation_id="me_settings_retrieve",
        tags=["me"],
        responses={200: UserSettingsSerializer, **errors(401)},
    )
    def get(self, request):
        """The caller's display settings (handoff 09 §1, §6)."""
        return Response(UserSettingsSerializer(settings_for(request.user)).data)

    @extend_schema(
        operation_id="me_settings_update",
        tags=["me"],
        request=UserSettingsUpdateSerializer,
        responses={200: UserSettingsSerializer, **errors(400, 401)},
    )
    def patch(self, request):
        """Change one or more display settings.

        400 `currency_unsupported`: not a currency SubTrak offers.
        400 `rate_unavailable`: supported, but no exchange rate is stored, so
        totals could not be converted (09 §7 keeps this off the client's guess).
        400 `timezone_invalid`: not an IANA zone name.
        """
        serializer = UserSettingsUpdateSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        changes = serializer.validated_data
        prefs = settings_for(request.user)
        fields = []
        if "currency" in changes:
            prefs.display_currency = fx.check_display_currency(changes["currency"])
            fields.append("display_currency")
        moved = False
        if "timezone" in changes:
            zone = _checked_timezone(changes["timezone"])
            moved = zone != prefs.timezone
            prefs.timezone = zone
            fields.append("timezone")
        for field in ("date_format", "theme"):
            if field in changes:
                setattr(prefs, field, changes[field])
                fields.append(field)
        if fields:
            prefs.save(update_fields=fields)
        if moved:
            # Reminders are stored as UTC instants for a local hour, so a new
            # zone moves every one still to come (US-5).
            reschedule_for_user(request.user, today=today_for(request.user))
        return Response(UserSettingsSerializer(prefs).data)


def _checked_timezone(name: str | None) -> str:
    """An IANA name, or "" to clear it and go back to UTC."""
    if not name:
        return ""
    if not is_valid_timezone(name):
        raise ApiError(
            400,
            "timezone_invalid",
            "That is not a known time zone.",
            fields={"timezone": ["Choose a time zone from the list."]},
        )
    return name


class CurrenciesView(APIView):
    """`GET /currencies` — the display currencies SelectCurrency offers (09 §2).

    The list comes from the server, not the frame: `fx.SUPPORTED_CURRENCIES` is
    the one place it is defined, and `rate_available` tells the picker which
    rows can be chosen rather than letting it find out on save.
    """

    @extend_schema(
        operation_id="currencies_list",
        tags=["me"],
        responses={200: CurrencyListSerializer, **errors(401)},
    )
    def get(self, request):
        """Every supported display currency, with the date of the rate in use."""
        as_of = {
            rate.currency: rate.as_of.date()
            for rate in FxRate.objects.filter(currency__in=fx.SUPPORTED_CURRENCIES)
        }
        results = []
        for code in fx.SUPPORTED_CURRENCIES:
            name, symbol = fx.CURRENCY_NAMES[code]
            base = code == fx.BASE
            results.append(
                {
                    "code": code,
                    "name": name,
                    "symbol": symbol,
                    # The base currency needs no rate to be displayable.
                    "rate_available": base or code in as_of,
                    "rate_as_of": as_of.get(code),
                }
            )
        return Response(
            CurrencyListSerializer({"provider": fx.RATES_PROVIDER, "results": results}).data
        )


class TimeZonesView(APIView):
    """`GET /timezones` — the zones SelectTimeZone offers (09 §4).

    Each row carries the offset in force right now, so the app can show a
    live local clock by adding minutes to its own `Date.now()`. The offset is
    computed here because Hermes ships a cut-down ICU: `Intl` with a `timeZone`
    answers differently on a phone and under Jest (mobile/src/api/format.ts),
    and a time zone picker showing the wrong time reads as broken.

    The consequence to know: the offsets are correct as of this response. A
    client holding it across a DST change shows an hour-old offset until it
    refetches, which is why the app treats the list as cacheable-but-refreshed
    rather than stored.
    """

    @extend_schema(
        operation_id="timezones_list",
        tags=["me"],
        responses={200: TimeZoneListSerializer, **errors(401)},
    )
    def get(self, request):
        """Every offered zone, grouped by region, with its current offset."""
        rows = zone_options(django_timezone.now())
        return Response(
            TimeZoneListSerializer(
                {"regions": zone_regions(), "results": [vars(row) for row in rows]}
            ).data
        )


class AuthMeView(MeView):
    @extend_schema(
        operation_id="auth_me", tags=["auth"], responses={200: UserProfileSerializer, **errors(401)}
    )
    def get(self, request, *args, **kwargs):
        """The signed-in user's profile."""
        return super().get(request, *args, **kwargs)


class CredentialView(APIView):
    """Anything that takes a password or an email: one body check and one 429."""

    def throttled(self, request, wait):
        wait = math.ceil(wait or 60)
        minutes = math.ceil(wait / 60)
        unit = "minute" if minutes == 1 else "minutes"
        message = f"Too many attempts. Try again in {minutes} {unit}."  # 05 §5
        raise ApiError(429, "throttled", message, retry_after=wait)

    @staticmethod
    def valid(serializer_class, request) -> dict:
        serializer = serializer_class(data=request.data)
        serializer.is_valid(raise_exception=True)
        return serializer.validated_data


class PublicView(CredentialView):
    """Reached without a token; a stale Authorization header must not cause a 401."""

    authentication_classes = []
    permission_classes = [AllowAny]


class LimitedView(PublicView):
    """Rate limited per IP and per email."""

    throttle_classes = [AuthIPThrottle, AuthEmailThrottle]


class PasswordChangeView(CredentialView):
    """`/me/password`. Neither `04 §5` nor `09 §6` names a path for this, the
    export or the deletion, so they sit under `/me` like the settings."""

    throttle_classes = [AccountPasswordThrottle]

    @extend_schema(
        operation_id="me_password_change",
        tags=["me"],
        request=PasswordChangeSerializer,
        responses={200: TokenPairSerializer, **errors(400, 401, 429)},
    )
    def post(self, request):
        """Change the password (09 §6). Every other session ends; the new tokens
        keep this one. 400 `password_incorrect` for a wrong current password."""
        data = self.valid(PasswordChangeSerializer, request)
        pair = lifecycle.change_password(
            request.user, data["current_password"], data["new_password"]
        )
        return Response(TokenPairSerializer(pair).data)


class AccountDeleteView(CredentialView):
    throttle_classes = [AccountPasswordThrottle]

    @extend_schema(
        operation_id="me_delete",
        tags=["me"],
        request=AccountDeleteSerializer,
        responses={204: NO_CONTENT, **errors(400, 401, 409, 429)},
    )
    def post(self, request):
        """Delete the account and everything in it, for good (09 §6). A POST,
        because it needs a body and DELETE bodies get dropped along the way.

        400 `password_incorrect`. 409 `last_admin`: make someone else the
        family's admin first."""
        data = self.valid(AccountDeleteSerializer, request)
        lifecycle.delete_account(request.user, data["password"])
        return Response(status=status.HTTP_204_NO_CONTENT)


class ExportQuery(serializers.Serializer):
    # Not `format`: DRF reads that one itself, to pick a renderer.
    type = serializers.ChoiceField(choices=["csv", "json"], default="csv")


class ExportView(APIView):
    @extend_schema(
        operation_id="me_export",
        tags=["me"],
        parameters=[ExportQuery],
        responses={200: ExportSerializer, **errors(400, 401)},
    )
    def get(self, request):
        """The caller's data as a file to save (09 §6): `csv` is one row per
        subscription, `json` is everything the account holds."""
        query = ExportQuery(data=request.query_params)
        query.is_valid(raise_exception=True)
        file = lifecycle.export(
            request.user, query.validated_data["type"], today=today_for(request.user)
        )
        return Response(ExportSerializer(file).data)


class RegisterView(LimitedView):
    @extend_schema(
        operation_id="auth_register",
        tags=["auth"],
        request=RegisterSerializer,
        responses={201: RegisterResponseSerializer, **errors(400, 409, 429)},
    )
    def post(self, request):
        """Create an unverified account and email a verification link. Returns no tokens.

        409 `duplicate_email`: "An account with this email already exists."
        """
        data = self.valid(RegisterSerializer, request)
        body = auth.register(data["email"], data["password"])
        return Response(RegisterResponseSerializer(body).data, status=status.HTTP_201_CREATED)


class VerifyEmailView(PublicView):
    @extend_schema(
        operation_id="auth_verify_email",
        tags=["auth"],
        request=EmailTokenSerializer,
        responses={200: TokenPairSerializer, **errors(400)},
    )
    def post(self, request):
        """Verify the email from the link and sign the user in.

        400 `token_expired` ("This link has expired.") or `token_invalid`.
        """
        data = self.valid(EmailTokenSerializer, request)
        return Response(TokenPairSerializer(auth.verify_email(data["token"])).data)


class ResendVerificationView(LimitedView):
    @extend_schema(
        operation_id="auth_resend_verification",
        tags=["auth"],
        request=EmailSerializer,
        responses={200: CooldownSerializer, **errors(400, 429)},
    )
    def post(self, request):
        """Send a new verification link. Always 200 for a well-formed email, so it
        cannot be used to discover accounts."""
        data = self.valid(EmailSerializer, request)
        return Response(CooldownSerializer(auth.resend_verification(data["email"])).data)


class LoginView(LimitedView):
    @extend_schema(
        operation_id="auth_login",
        tags=["auth"],
        request=LoginSerializer,
        responses={200: TokenPairSerializer, **errors(400, 401, 403, 423, 429)},
    )
    def post(self, request):
        """Exchange email and password for tokens.

        401 `invalid_credentials`: "Email or password is incorrect." (never says which).
        403 `email_not_verified`: route to VerifyEmailSent. 423 `account_locked`.
        429 `throttled`: "Too many attempts. Try again in {n} minutes."
        """
        data = self.valid(LoginSerializer, request)
        return Response(TokenPairSerializer(auth.login(data["email"], data["password"])).data)


class RefreshView(PublicView):
    @extend_schema(
        operation_id="auth_refresh",
        tags=["auth"],
        request=RefreshSerializer,
        responses={200: TokenPairSerializer, **errors(400, 401)},
    )
    def post(self, request):
        """Exchange a refresh token for a new pair. The old refresh token stops working."""
        data = self.valid(RefreshSerializer, request)
        return Response(TokenPairSerializer(tokens.rotate(data["refresh"])).data)


class LogoutView(PublicView):
    @extend_schema(
        operation_id="auth_logout",
        tags=["auth"],
        request=RefreshSerializer,
        responses={204: NO_CONTENT, **errors(400)},
    )
    def post(self, request):
        """Revoke this device's refresh token. Works with an expired access token."""
        data = self.valid(RefreshSerializer, request)
        tokens.revoke(data["refresh"])
        return Response(status=status.HTTP_204_NO_CONTENT)


class PasswordResetRequestView(LimitedView):
    @extend_schema(
        operation_id="auth_password_reset_request",
        tags=["auth"],
        request=EmailSerializer,
        responses={200: CooldownSerializer, **errors(400, 429)},
    )
    def post(self, request):
        """Email a reset link if the account exists. Always 200: no account enumeration."""
        data = self.valid(EmailSerializer, request)
        return Response(CooldownSerializer(auth.request_password_reset(data["email"])).data)


class PasswordResetConfirmView(PublicView):
    @extend_schema(
        operation_id="auth_password_reset_confirm",
        tags=["auth"],
        request=PasswordResetConfirmSerializer,
        responses={204: NO_CONTENT, **errors(400)},
    )
    def post(self, request):
        """Set a new password from the emailed token, then sign in again.

        400 `token_expired` ("This link has expired.") or `token_invalid`
        ("This link has already been used.").
        """
        data = self.valid(PasswordResetConfirmSerializer, request)
        auth.confirm_password_reset(data["token"], data["password"])
        return Response(status=status.HTTP_204_NO_CONTENT)
