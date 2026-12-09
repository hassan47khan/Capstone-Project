"""The Gmail and Google OAuth client (spec section 7, handoff 11 §2.1).

Checked against Google's current references rather than memory:

* the code exchange and refresh are `POST https://oauth2.googleapis.com/token`
  (form-encoded, `code_verifier` for PKCE), and revoking is a form-encoded
  `POST https://oauth2.googleapis.com/revoke`. The token goes in the body, not
  the query string, because httpx logs every request URL at INFO;
* `users.messages.list` takes Gmail's own search syntax in `q`, which is
  unavailable under the narrower metadata scope -- so `gmail.readonly` is the
  smallest scope that can run a search at all;
* `users.getProfile` is allowed under `gmail.readonly`, so the connected
  address the contract shows costs no extra permission;
* message bodies come back base64url-encoded.

Every call has spec section 12's 10-second budget and goes through
`core.http.build_client`, whose `transport` is the test seam. Like
`subscriptions.fx`, a call without a transport refuses to run under pytest.
"""

import base64
import os
import re
from dataclasses import dataclass
from datetime import UTC, date, datetime
from email.utils import parseaddr
from html import unescape
from html.parser import HTMLParser

import httpx
from django.conf import settings

from core.http import build_client, call_with_retries

from . import pipeline

SCOPE = "https://www.googleapis.com/auth/gmail.readonly"
TOKEN_URL = "https://oauth2.googleapis.com/token"
REVOKE_URL = "https://oauth2.googleapis.com/revoke"
API_URL = "https://gmail.googleapis.com/gmail/v1/users/me"

TIMEOUT_SECONDS = 10

# Narrow on purpose (11 §2.1): receipts, trials and renewals from the last
# quarter, never the whole inbox. Promotions are left out because that is
# where "start your free trial" adverts live, and those are not subscriptions.
# GitHub's notifications are left out too: a repository whose issues say
# "subscription" (this one's do) fills the 25 places before any receipt does,
# and each costs a model call against the daily cap.
SEARCH_QUERY = (
    "newer_than:90d -category:promotions -from:notifications@github.com "
    "(subject:(receipt OR invoice OR subscription OR renewal OR renews "
    'OR "free trial" OR "trial ends" OR "your plan" OR "payment confirmation"))'
)
MAX_MESSAGES = 25


class GmailError(Exception):
    """Google answered, but not with what was needed."""


class GmailDenied(GmailError):
    """The code exchange failed, or the user did not grant Gmail access.

    The contract's 400 `gmail_denied`: "Access was denied or timed out."
    """


class GmailRevoked(GmailError):
    """The stored refresh token no longer works. Settings shows Reconnect."""


@dataclass(frozen=True)
class Tokens:
    access_token: str
    refresh_token: str
    scope: str


@dataclass(frozen=True)
class Email:
    """What the pipeline needs from one message. Held in memory only."""

    message_id: str
    sender: str
    subject: str
    text: str
    # "Ends in 18 days" counts from here.
    received_on: date | None = None
    # Reasons not to trust the text as read (`read_bodies`); every field is flagged.
    suspicion: tuple[str, ...] = ()


def _guard(transport: httpx.BaseTransport | None) -> None:
    if transport is None and os.environ.get("PYTEST_CURRENT_TEST"):
        raise RuntimeError("This would call Google for real. Tests must pass a transport.")


def _client(transport, access_token: str | None = None) -> httpx.Client:
    _guard(transport)
    headers = {"Authorization": f"Bearer {access_token}"} if access_token else None
    return build_client(timeout=TIMEOUT_SECONDS, headers=headers, transport=transport)


def _read(operation):
    """Reads are safe to repeat, so one retry on a dropped connection."""
    return call_with_retries(operation, retries=1, base_delay=0.5)


# OAuth ---------------------------------------------------------------------------


def exchange_code(
    code: str,
    redirect_uri: str,
    code_verifier: str | None = None,
    *,
    transport: httpx.BaseTransport | None = None,
) -> Tokens:
    """Trade the consent screen's code for tokens.

    Never retried: a code is single-use, so a retry after a timeout that had
    in fact succeeded would only come back `invalid_grant`.
    """
    if redirect_uri not in settings.GOOGLE_OAUTH_REDIRECT_URIS:
        # Exact match against the allowlist, so nobody can talk this backend
        # into redeeming a code against a URL the team never registered.
        raise GmailDenied("redirect_uri is not registered")
    form = {
        "client_id": settings.GOOGLE_OAUTH_CLIENT_ID,
        "client_secret": settings.GOOGLE_OAUTH_CLIENT_SECRET,
        "code": code,
        "grant_type": "authorization_code",
        "redirect_uri": redirect_uri,
    }
    if code_verifier:
        form["code_verifier"] = code_verifier
    try:
        with _client(transport) as client:
            response = client.post(TOKEN_URL, data=form)
    except httpx.TransportError as error:
        raise GmailDenied("timed out") from error
    if response.status_code != 200:
        raise GmailDenied(f"token endpoint answered {response.status_code}")
    body = response.json()
    scope = body.get("scope", "")
    # Google's consent screen lets a user untick a scope. Connected without
    # Gmail is not connected.
    if SCOPE not in scope.split():
        raise GmailDenied("Gmail access was not granted")
    # Only sent when the consent asked for offline access. Without it a scan
    # could run once and never again.
    if not body.get("refresh_token"):
        raise GmailDenied("no refresh token; request access_type=offline and prompt=consent")
    return Tokens(body["access_token"], body["refresh_token"], scope)


def refresh_access_token(
    refresh_token: str, *, transport: httpx.BaseTransport | None = None
) -> str:
    """A fresh hour-long access token, or GmailRevoked if Google says no."""
    form = {
        "client_id": settings.GOOGLE_OAUTH_CLIENT_ID,
        "client_secret": settings.GOOGLE_OAUTH_CLIENT_SECRET,
        "grant_type": "refresh_token",
        "refresh_token": refresh_token,
    }

    def post():
        with _client(transport) as client:
            return client.post(TOKEN_URL, data=form)

    response = _read(post)
    if response.status_code == 400 and response.json().get("error") == "invalid_grant":
        raise GmailRevoked("refresh token revoked or expired")
    response.raise_for_status()
    return response.json()["access_token"]


def revoke(token: str, *, transport: httpx.BaseTransport | None = None) -> bool:
    """Ask Google to forget the grant. True if Google confirmed it.

    Best effort: disconnect deletes our copy either way, and a token Google
    already considers dead answers 400, which is the outcome we wanted.
    """
    try:
        with _client(transport) as client:
            response = client.post(REVOKE_URL, data={"token": token})
    except httpx.TransportError:
        return False
    return response.status_code == 200


# Gmail ---------------------------------------------------------------------------


def profile_email(access_token: str, *, transport: httpx.BaseTransport | None = None) -> str:
    def get():
        with _client(transport, access_token) as client:
            response = client.get(f"{API_URL}/profile")
            response.raise_for_status()
            return response.json()["emailAddress"]

    return _read(get)


def search(
    access_token: str,
    *,
    query: str = SEARCH_QUERY,
    limit: int = MAX_MESSAGES,
    transport: httpx.BaseTransport | None = None,
) -> list[str]:
    """Message ids matching `query`, newest first, at most `limit`."""

    def get():
        with _client(transport, access_token) as client:
            response = client.get(f"{API_URL}/messages", params={"q": query, "maxResults": limit})
            response.raise_for_status()
            return [row["id"] for row in response.json().get("messages") or []]

    return _read(get)


def fetch(
    access_token: str, message_id: str, *, transport: httpx.BaseTransport | None = None
) -> Email:
    def get():
        with _client(transport, access_token) as client:
            response = client.get(f"{API_URL}/messages/{message_id}", params={"format": "full"})
            response.raise_for_status()
            return response.json()

    return parse_message(_read(get))


# Parsing ---------------------------------------------------------------------------


def _decode(data: str) -> str:
    # base64url, and Gmail drops the padding.
    raw = base64.urlsafe_b64decode(data + "=" * (-len(data) % 4))
    return raw.decode("utf-8", errors="replace")


# Hidden text (issue #205) --------------------------------------------------------------
#
# A mail app shows the HTML part and never shows the plain one, and CSS can hide
# text inside the HTML too. Whatever the user can't see, the model must not read:
# otherwise an advert that looks harmless in Gmail can carry a fake receipt that
# grounding then vouches for, because the values really are "in the email".

# Elements with no end tag. Pushing one on the stack would hide everything after it.
_VOID = frozenset("area base br col embed hr img input link meta source track wbr".split())
_NAMED_COLOURS = {"white": "#ffffff", "black": "#000000"}
_ZERO = re.compile(r"^0*(?:\.0+)?(?:px|pt|em|rem|%)?$")
_TINY = re.compile(r"^(?:0*\.\d+|1)(?:px|pt)$")
_CLASS_RULE = re.compile(r"\.([\w-]+)\s*\{([^}]*)\}")


def _style(declarations: str) -> dict[str, str]:
    """`"color: #FFF; display:none"` -> {"color": "#fff", "display": "none"}."""
    out = {}
    for item in declarations.split(";"):
        name, _, value = item.partition(":")
        if value:
            value = value.replace("!important", "").strip().casefold()
            out[name.strip().casefold()] = value
    return out


def _colour(value: str | None) -> str | None:
    """A colour in one spelling, so white, #fff and rgb(255,255,255) compare equal."""
    if not value:
        return None
    value = value.strip().casefold().replace(" ", "")
    if value in ("transparent", "none", "inherit", "initial", "currentcolor"):
        return None
    value = _NAMED_COLOURS.get(value, value)
    if re.fullmatch(r"#[0-9a-f]{3}", value):
        value = "#" + "".join(ch * 2 for ch in value[1:])
    rgb = re.fullmatch(r"rgba?\((\d+),(\d+),(\d+)(?:,[\d.]+)?\)", value)
    if rgb:
        value = "#" + "".join(f"{int(n):02x}" for n in rgb.groups())
    return value


def _hidden_by(style: dict[str, str], background: str | None) -> bool:
    if style.get("display") == "none" or style.get("visibility") in ("hidden", "collapse"):
        return True
    if style.get("mso-hide") == "all" or style.get("opacity", "1") in ("0", "0.0"):
        return True
    size = style.get("font-size", "")
    if size and (_ZERO.match(size) or _TINY.match(size)):
        return True
    for box in ("max-height", "height", "max-width", "width"):
        if _ZERO.match(style.get(box, "x")) and style.get("overflow") == "hidden":
            return True
    colour = _colour(style.get("color"))
    return colour is not None and colour == background


class _Visible(HTMLParser):
    """Splits an HTML body into what a mail app shows and what it hides.

    Hidden means `display:none`, `visibility:hidden`, the `hidden` attribute,
    zero opacity, a zero or 1px font, a zero-size box with overflow hidden, or
    text the same colour as its background. Inline styles and simple class
    rules from `<style>` both count, for the background as well as for the
    hiding: white text on a brand-coloured band is text the user can see.
    Scripts, styles and the head are neither: they are not text.
    """

    _SKIP = frozenset({"script", "style", "head", "title"})
    _BREAKS = frozenset({"br", "p", "div", "tr", "td", "li", "h1", "h2", "h3"})

    def __init__(self, class_styles: dict[str, dict[str, str]] | None = None):
        super().__init__(convert_charrefs=True)
        self.visible: list[str] = []
        self.hidden: list[str] = []
        self._class_styles = class_styles or {}
        # One entry per open element: (tag, hidden, background colour).
        self._stack: list[tuple[str, bool, str | None]] = []
        self._skipping = 0

    def _state(self) -> tuple[bool, str | None]:
        if self._stack:
            _, hidden, background = self._stack[-1]
            return hidden, background
        return False, "#ffffff"  # mail apps draw on white unless told otherwise

    def handle_starttag(self, tag, attrs):
        if tag in self._SKIP:
            self._skipping += 1
            return
        if tag in self._BREAKS:
            (self.hidden if self._state()[0] else self.visible).append(" ")
        if tag in _VOID:
            return
        attrs = dict(attrs)
        # A `<style>` class rule, then the inline style, which wins over it.
        style: dict[str, str] = {}
        for name in (attrs.get("class") or "").split():
            style.update(self._class_styles.get(name, {}))
        style.update(_style(attrs.get("style") or ""))
        hidden, background = self._state()
        # Every way a background can be declared, including a class rule and a
        # background image. Anything `_colour` cannot read becomes a value no
        # text colour can equal, so the same-colour test simply does not fire.
        declared = (
            style.get("background-color")
            or style.get("background")
            or attrs.get("bgcolor")
            or attrs.get("background")
        )
        if declared:  # "transparent" and the like read as None: keep inheriting
            background = _colour(declared) or background
        if not style.get("color") and attrs.get("color"):  # <font color=...>
            style["color"] = attrs["color"]
        hidden = hidden or "hidden" in attrs or _hidden_by(style, background)
        self._stack.append((tag, hidden, background))

    def handle_endtag(self, tag):
        if tag in self._SKIP:
            self._skipping = max(0, self._skipping - 1)
            return
        # Email HTML is often badly nested: close up to the matching tag, if open.
        for index in range(len(self._stack) - 1, -1, -1):
            if self._stack[index][0] == tag:
                del self._stack[index:]
                break

    def handle_data(self, data):
        if not self._skipping:
            (self.hidden if self._state()[0] else self.visible).append(data)


def _class_styles(html: str) -> dict[str, dict[str, str]]:
    """What a `<style>` block declares per class, from simple rules like
    `.x{display:none}` or `.hero{background-color:#e50914}`."""
    found: dict[str, dict[str, str]] = {}
    for block in re.findall(r"<style[^>]*>(.*?)</style>", html, flags=re.S | re.I):
        for name, body in _CLASS_RULE.findall(block):
            found.setdefault(name, {}).update(_style(body))
    return found


def split_html(html: str) -> tuple[str, str]:
    """(visible text, hidden text) of an HTML body, each on one line."""
    parser = _Visible(_class_styles(html))
    parser.feed(html)
    parser.close()

    def tidy(parts):
        return " ".join(unescape("".join(parts)).split())

    return tidy(parser.visible), tidy(parser.hidden)


def html_to_text(html: str) -> str:
    """The text a mail app shows: no tags, scripts, styles or hidden elements."""
    return split_html(html)[0]


# Why an email's text can't be taken at face value. The pipeline flags every
# field of an email that carries one.
PARTS_DISAGREE = "parts_disagree"
HIDDEN_FIGURES = "hidden_figures"
UNSEEN_TEXT = "unseen_text"


def _contradict(one: tuple[frozenset, ...], other: tuple[frozenset, ...]) -> bool:
    """Whether two readings of one email conflict, rather than one of them
    simply saying less than the other.

    A plain-text alternative is usually an abbreviated copy of the HTML, and
    the HTML keeps footers ("plans from $5.99") that the plain part drops, so
    a figure on one side alone is ordinary. Only a figure that each side has
    and the other lacks means the two versions tell different stories.
    """
    return any(mine - theirs and theirs - mine for mine, theirs in zip(one, other, strict=True))


def _hides_a_figure(hidden: str, visible: str) -> bool:
    """Whether hidden text carries an amount the visible text does not show.

    Senders hide a preheader above almost every receipt, and it often repeats
    the email's own price. Repeating a figure the user can already see tells
    them nothing new; an amount that exists only where they cannot see it is
    the attack in issue #205.
    """
    if not hidden:
        return False
    shown = {m.amount for m in pipeline.amounts(pipeline.normalise(visible))}
    return any(m.amount not in shown for m in pipeline.amounts(pipeline.normalise(hidden)))


def read_bodies(
    plain: list[str], html: list[str], received_on: date | None
) -> tuple[str, tuple[str, ...]]:
    """The text to read from an email's bodies, and any reasons to distrust it.

    The HTML part wins whenever it has text, because that is what the user
    sees; the plain part is read when there is no HTML, and when the HTML
    shows no text at all (an image-only body), where it is all there is. When
    both parts have text and they contradict each other about an amount, a
    date or a currency, or when hidden HTML carries an amount the user cannot
    see, the email gets a reason, and every field the pipeline shows from it
    is flagged.
    """
    plain_text = " ".join(" ".join(plain).split())
    if not html:
        return plain_text, ()
    visible, hidden = split_html("\n".join(html))
    if not visible:
        # An image-only HTML body has no text to read and none to compare:
        # the plain part is the email, so read it rather than hand the model
        # an empty one and screen the message out. But the user never sees the
        # plain part, so a price in it can't be checked against what they saw:
        # an image advert with a fake receipt in the plain part is issue #205
        # again. Its figures are read, and flagged.
        has_figures = bool(pipeline.amounts(pipeline.normalise(plain_text)))
        return plain_text, (UNSEEN_TEXT,) if has_figures else ()
    reasons = []
    day = received_on or date.today()
    if plain_text and _contradict(
        pipeline.figures(plain_text, day), pipeline.figures(visible, day)
    ):
        reasons.append(PARTS_DISAGREE)
    if _hides_a_figure(hidden, visible):
        reasons.append(HIDDEN_FIGURES)
    return visible, tuple(reasons)


def _bodies(part: dict, kind: str) -> list[str]:
    """Every body of MIME type `kind` in the part tree, in document order."""
    found = []
    if part.get("mimeType") == kind and (part.get("body") or {}).get("data"):
        found.append(_decode(part["body"]["data"]))
    for child in part.get("parts") or []:
        found.extend(_bodies(child, kind))
    return found


def parse_message(message: dict) -> Email:
    """A Gmail `format=full` message as the text a mail app would show (see `read_bodies`)."""
    payload = message.get("payload") or {}
    headers = {h["name"].lower(): h["value"] for h in payload.get("headers") or []}
    name, address = parseaddr(headers.get("from", ""))
    sender = f"{name} <{address}>" if name and address else (address or name)
    # internalDate is when Google accepted the message, in epoch milliseconds.
    millis = message.get("internalDate")
    received = datetime.fromtimestamp(int(millis) / 1000, tz=UTC).date() if millis else None
    text, reasons = read_bodies(
        _bodies(payload, "text/plain"), _bodies(payload, "text/html"), received
    )
    return Email(
        message_id=message["id"],
        sender=sender,
        subject=headers.get("subject", ""),
        text=text,
        received_on=received,
        suspicion=reasons,
    )
