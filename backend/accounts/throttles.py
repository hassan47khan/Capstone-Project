"""Rate limits on login, register and both resend endpoints (handoff 04 §5),
per IP and per email (spec section 5). Rates are in REST_FRAMEWORK settings.
The login lockout and the resend cooldown are separate rules, in accounts.auth.

The per-IP bucket is keyed on REMOTE_ADDR. DRF's default `get_ident` trusts
the client's X-Forwarded-For when NUM_PROXIES is unset, so rotating that header
would reset the bucket. Behind a proxy REMOTE_ADDR is the proxy, which would put
every user in one bucket, so settings.CLIENT_IP_HEADER can name one header that
the proxy itself overwrites. Never X-Forwarded-For: Render appends to what the
client sent, so its first entry can be forged."""

import hashlib
import ipaddress

from django.conf import settings
from rest_framework.throttling import SimpleRateThrottle


def client_ip(request) -> str:
    """The caller's address: the proxy's header if one is trusted and holds an
    address, REMOTE_ADDR otherwise."""
    if settings.CLIENT_IP_HEADER:
        try:
            return str(ipaddress.ip_address(request.headers.get(settings.CLIENT_IP_HEADER, "")))
        except ValueError:
            pass
    return request.META.get("REMOTE_ADDR") or "unknown"


class AuthIPThrottle(SimpleRateThrottle):
    scope = "auth_ip"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": client_ip(request)}


class AccountPasswordThrottle(SimpleRateThrottle):
    """Per account, on the endpoints that ask a signed-in user for their
    password, so a phone left unlocked can't be used to guess it."""

    scope = "account_password"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": request.user.pk}


class AuthEmailThrottle(SimpleRateThrottle):
    scope = "auth_email"

    def get_cache_key(self, request, view):
        email = request.data.get("email") if hasattr(request.data, "get") else None
        if not isinstance(email, str) or not email.strip():
            return None  # The serializer rejects it; nothing to count.
        ident = hashlib.sha256(email.strip().lower().encode()).hexdigest()
        return self.cache_format % {"scope": self.scope, "ident": ident}
