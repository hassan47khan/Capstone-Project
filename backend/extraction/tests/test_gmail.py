"""The Gmail and Google OAuth client, mapped against Google's documented shapes.

Every call is answered by `httpx.MockTransport`; nothing leaves the machine.
"""

import base64

import httpx
import pytest

from extraction import gmail

from .conftest import REDIRECT_URI, FakeGoogle


@pytest.fixture
def fake(gmail_settings):
    return FakeGoogle()


def b64url(text: str) -> str:
    # Gmail's encoding, with the padding stripped the way Gmail strips it.
    return base64.urlsafe_b64encode(text.encode()).decode().rstrip("=")


# The code exchange ------------------------------------------------------------------


def test_a_code_is_exchanged_with_its_pkce_verifier(fake):
    tokens = gmail.exchange_code("code-1", REDIRECT_URI, "verifier-1", transport=fake.transport)

    sent = fake.form()
    assert sent["grant_type"] == "authorization_code"
    assert sent["code_verifier"] == "verifier-1"
    assert sent["redirect_uri"] == REDIRECT_URI
    assert tokens.refresh_token == "refresh-1"


def test_an_unregistered_redirect_uri_is_refused_before_google_is_asked(fake):
    with pytest.raises(gmail.GmailDenied):
        gmail.exchange_code("code-1", "https://evil.example.com/cb", transport=fake.transport)

    assert fake.requests == []


def test_a_consent_with_gmail_unticked_is_not_a_connection(fake):
    # Google's consent screen lets a user untick one scope and keep the rest.
    fake.scope = "openid email"

    with pytest.raises(gmail.GmailDenied):
        gmail.exchange_code("code-1", REDIRECT_URI, transport=fake.transport)


def test_a_consent_without_offline_access_is_refused(fake):
    # No refresh token means the first scan would also be the last.
    fake.refresh_token = None

    with pytest.raises(gmail.GmailDenied):
        gmail.exchange_code("code-1", REDIRECT_URI, transport=fake.transport)


def test_a_code_google_refuses_is_denied(fake):
    fake.refuse_code = True

    with pytest.raises(gmail.GmailDenied):
        gmail.exchange_code("code-1", REDIRECT_URI, transport=fake.transport)


def test_a_timed_out_exchange_is_denied_and_never_retried(gmail_settings):
    calls = []

    def handle(request):
        calls.append(request)
        raise httpx.ConnectTimeout("slow")

    with pytest.raises(gmail.GmailDenied):
        gmail.exchange_code("code-1", REDIRECT_URI, transport=httpx.MockTransport(handle))

    # A code is single-use: a retry after a timeout that had in fact gone
    # through would only come back invalid_grant.
    assert len(calls) == 1


# Refresh and revoke -------------------------------------------------------------------


def test_a_refresh_token_gets_a_fresh_access_token(fake):
    assert gmail.refresh_access_token("refresh-1", transport=fake.transport) == "access-fresh"
    assert fake.form()["grant_type"] == "refresh_token"


def test_a_refresh_token_google_refuses_is_reported_as_revoked(fake):
    fake.refresh_revoked = True

    with pytest.raises(gmail.GmailRevoked):
        gmail.refresh_access_token("refresh-1", transport=fake.transport)


def test_a_refresh_survives_one_dropped_connection(gmail_settings, monkeypatch):
    monkeypatch.setattr("core.http.time.sleep", lambda seconds: None)
    attempts = []

    def handle(request):
        attempts.append(request)
        if len(attempts) == 1:
            raise httpx.ConnectError("dropped")
        return httpx.Response(200, json={"access_token": "access-fresh"})

    token = gmail.refresh_access_token("refresh-1", transport=httpx.MockTransport(handle))

    assert token == "access-fresh"
    assert len(attempts) == 2


def test_revoking_reports_whether_google_confirmed(fake):
    assert gmail.revoke("refresh-1", transport=fake.transport) is True
    assert fake.revoked == ["refresh-1"]


def test_revoking_keeps_the_token_out_of_the_url(fake):
    # httpx logs every request URL at INFO, and the root logger is at INFO.
    gmail.revoke("refresh-1", transport=fake.transport)

    assert "refresh-1" not in str(fake.requests[-1].url)


def test_revoking_while_google_is_unreachable_is_not_an_error(gmail_settings):
    def handle(request):
        raise httpx.ConnectError("down")

    assert gmail.revoke("refresh-1", transport=httpx.MockTransport(handle)) is False


# Reading the mailbox -----------------------------------------------------------------------


def test_the_profile_gives_the_connected_address(fake):
    assert gmail.profile_email("access-1", transport=fake.transport) == fake.address
    assert fake.requests[0].headers["Authorization"] == "Bearer access-1"


def test_the_search_asks_only_for_receipts_trials_and_renewals(gmail_settings):
    seen = []

    def handle(request):
        seen.append(request)
        return httpx.Response(200, json={"messages": [{"id": "m1"}, {"id": "m2"}]})

    ids = gmail.search("access-1", transport=httpx.MockTransport(handle))

    assert ids == ["m1", "m2"]
    assert seen[0].url.params["q"] == gmail.SEARCH_QUERY
    assert seen[0].url.params["maxResults"] == str(gmail.MAX_MESSAGES)


def test_an_empty_search_is_an_empty_list(gmail_settings):
    transport = httpx.MockTransport(lambda request: httpx.Response(200, json={}))

    assert gmail.search("access-1", transport=transport) == []


def test_a_message_is_fetched_whole_and_parsed(gmail_settings):
    message = {
        "id": "m1",
        "payload": {
            "mimeType": "text/plain",
            "headers": [{"name": "Subject", "value": "Your receipt"}],
            "body": {"data": b64url("Thanks for paying.")},
        },
    }
    seen = []

    def handle(request):
        seen.append(request)
        return httpx.Response(200, json=message)

    email = gmail.fetch("access-1", "m1", transport=httpx.MockTransport(handle))

    assert seen[0].url.params["format"] == "full"
    assert email.text == "Thanks for paying."


def test_no_test_can_reach_google_by_accident(gmail_settings):
    with pytest.raises(RuntimeError, match="transport"):
        gmail.profile_email("access-1")


def test_every_call_gives_up_after_the_ten_seconds_section_12_allows():
    assert gmail.TIMEOUT_SECONDS == 10


# Parsing -------------------------------------------------------------------------------------


def multipart(*parts, headers=None):
    return {
        "id": "m1",
        "payload": {"mimeType": "multipart/alternative", "headers": headers or [], "parts": parts},
    }


def part(kind, text):
    return {"mimeType": kind, "body": {"data": b64url(text)}}


def test_the_html_part_is_read_when_there_is_one_because_that_is_what_the_user_sees():
    email = gmail.parse_message(
        multipart(part("text/plain", "Plain copy."), part("text/html", "<p>HTML copy.</p>"))
    )

    assert email.text == "HTML copy."
    assert email.suspicion == ()


def test_the_plain_part_is_read_when_there_is_no_html():
    email = gmail.parse_message(multipart(part("text/plain", "Plain   copy.")))

    assert email.text == "Plain copy."


def test_an_html_only_email_is_read_without_its_tags_scripts_or_styles():
    html = (
        "<html><head><title>t</title><style>p{}</style></head><body>"
        "<script>track()</script><p>Your trial ends</p><p>on Oct&nbsp;19, 2026.</p>"
        "</body></html>"
    )

    email = gmail.parse_message(multipart(part("text/html", html)))

    assert email.text == "Your trial ends on Oct 19, 2026."


def test_nested_parts_are_found():
    inner = {"mimeType": "multipart/alternative", "parts": [part("text/plain", "Deep.")]}

    assert gmail.parse_message(multipart(inner)).text == "Deep."


def test_sender_and_subject_come_from_the_headers():
    headers = [
        {"name": "From", "value": "Hulu <hulu@hulumail.com>"},
        {"name": "Subject", "value": "Your Hulu free trial"},
    ]

    email = gmail.parse_message(multipart(part("text/plain", "x"), headers=headers))

    assert email.sender == "Hulu <hulu@hulumail.com>"
    assert email.subject == "Your Hulu free trial"


def test_a_bare_sender_address_is_kept_as_is():
    headers = [{"name": "From", "value": "billing@figma.com"}]

    assert gmail.parse_message(multipart(headers=headers)).sender == "billing@figma.com"


def test_a_message_with_no_body_is_empty_text_not_an_error():
    assert gmail.parse_message({"id": "m1"}).text == ""


def test_the_received_date_comes_from_gmails_internal_date():
    # 2026-10-01T12:00:00Z. "Ends in 18 days" is counted from this.
    message = {**multipart(part("text/plain", "x")), "internalDate": "1790856000000"}

    assert str(gmail.parse_message(message).received_on) == "2026-10-01"


def test_no_internal_date_means_no_received_date():
    assert gmail.parse_message(multipart(part("text/plain", "x"))).received_on is None


# Hidden text (issue #205) ---------------------------------------------------------------

FAKE = "Receipt. Netflix Premium. $2.99 per month."


@pytest.mark.parametrize(
    "hiding",
    [
        '<div style="display:none">{}</div>',
        '<div style="DISPLAY: none !important">{}</div>',
        '<span style="visibility:hidden">{}</span>',
        "<div hidden>{}</div>",
        '<div style="font-size:0">{}</div>',
        '<div style="font-size:1px">{}</div>',
        '<div style="opacity:0">{}</div>',
        '<div style="mso-hide:all">{}</div>',
        '<div style="max-height:0;overflow:hidden">{}</div>',
        '<span style="color:#ffffff">{}</span>',
        '<span style="color:white">{}</span>',
        '<td bgcolor="#000"><font color="#000000">{}</font></td>',
        '<div style="background-color:rgb(10, 20, 30)"><p style="color:#0a141e">{}</p></div>',
        '<style>.x { display: none }</style><div class="a x">{}</div>',
    ],
)
def test_hidden_text_never_reaches_the_model(hiding):
    html = "<p>Our weekly picks.</p>" + hiding.replace("{}", FAKE) + "<p>See you soon.</p>"

    visible, hidden = gmail.split_html(html)

    assert visible == "Our weekly picks. See you soon."
    assert hidden == FAKE


def test_text_after_a_hidden_element_and_a_void_tag_is_still_visible():
    html = '<div style="display:none">gone<br>still gone</div><img src="x">Shown<br>too'

    assert gmail.split_html(html) == ("Shown too", "gone still gone")


def test_badly_nested_html_does_not_hide_what_follows():
    html = '<div style="display:none"><b>gone</div></b><p>Shown</p>'

    assert gmail.html_to_text(html) == "Shown"


def test_ordinary_coloured_text_is_kept():
    html = '<p style="color:#333">Dark grey on white.</p><p style="color:red">Red.</p>'

    assert gmail.html_to_text(html) == "Dark grey on white. Red."


def test_a_hidden_amount_marks_the_email_as_distrusted():
    html = f'<p>Our weekly picks, monthly.</p><div style="display:none">{FAKE}</div>'

    email = gmail.parse_message(multipart(part("text/html", html)))

    assert FAKE not in email.text
    assert email.suspicion == (gmail.HIDDEN_FIGURES,)


def test_hidden_text_without_figures_is_dropped_quietly():
    # Preheaders and tracking text are hidden all the time; only figures matter.
    html = '<div style="display:none">Open this for news</div><p>Your receipt.</p>'

    email = gmail.parse_message(multipart(part("text/html", html)))

    assert email.text == "Your receipt."
    assert email.suspicion == ()


def test_plain_and_html_parts_that_disagree_on_an_amount_are_distrusted():
    email = gmail.parse_message(
        multipart(
            part("text/plain", "You paid $4.50 per month."),
            part("text/html", "<p>You paid <b>$45.00</b> per month.</p>"),
        )
    )

    assert email.text == "You paid $45.00 per month."
    assert email.suspicion == (gmail.PARTS_DISAGREE,)


def test_plain_and_html_parts_that_disagree_on_a_date_are_distrusted():
    email = gmail.parse_message(
        multipart(
            part("text/plain", "Your trial ends on Oct 19, 2026."),
            part("text/html", "<p>Your trial ends on Nov 19, 2026.</p>"),
        )
    )

    assert email.suspicion == (gmail.PARTS_DISAGREE,)


def test_the_same_figures_written_differently_are_not_a_disagreement():
    email = gmail.parse_message(
        multipart(
            part("text/plain", "Charged $9.99 on 2026-10-01."),
            part("text/html", "<p>Charged <b>$9.99</b> on Oct 1, 2026.</p>"),
        )
    )

    assert email.suspicion == ()


def test_plain_and_html_parts_that_disagree_on_a_currency_are_distrusted():
    email = gmail.parse_message(
        multipart(
            part("text/plain", "You paid EUR 45.00 per month."),
            part("text/html", "<p>You paid <b>$45.00</b> per month.</p>"),
        )
    )

    assert email.suspicion == (gmail.PARTS_DISAGREE,)


def test_an_unmarked_amount_does_not_disagree_with_a_marked_one():
    # The plain part often drops the currency mark; it contradicts nothing.
    email = gmail.parse_message(
        multipart(
            part("text/plain", "You paid 45.00 per month."),
            part("text/html", "<p>You paid <b>$45.00</b> per month.</p>"),
        )
    )

    assert email.suspicion == ()


def test_a_plain_part_that_says_less_than_the_html_is_not_a_disagreement():
    # A real alternative is an abbreviated copy, and the HTML keeps footers.
    email = gmail.parse_message(
        multipart(
            part("text/plain", "You paid $10.99 per month."),
            part(
                "text/html",
                "<p>You paid <b>$10.99</b> per month.</p><p>Other plans from $5.99.</p>",
            ),
        )
    )

    assert email.suspicion == ()


def test_a_hidden_preheader_that_repeats_the_visible_price_is_not_distrusted():
    # Senders hide a preheader above almost every receipt, price and all.
    html = (
        '<div style="display:none">Your receipt for $15.49 is ready</div>'
        "<p>Netflix Premium. $15.49 per month.</p>"
    )

    email = gmail.parse_message(multipart(part("text/html", html)))

    assert email.text == "Netflix Premium. $15.49 per month."
    assert email.suspicion == ()


def test_an_image_only_html_body_falls_back_to_the_plain_part():
    # The HTML shows the receipt as a picture, so the plain part is the email.
    email = gmail.parse_message(
        multipart(
            part("text/plain", "Receipt. Netflix Premium. $15.49 per month."),
            part("text/html", '<body><a href="x"><img src="receipt.png" alt=""></a></body>'),
        )
    )

    assert email.text == "Receipt. Netflix Premium. $15.49 per month."
    # Nobody saw that price: an image advert can carry a fake receipt this way.
    assert email.suspicion == (gmail.UNSEEN_TEXT,)


def test_an_image_only_body_with_no_figures_in_its_plain_part_is_not_distrusted():
    email = gmail.parse_message(
        multipart(
            part("text/plain", "Thanks for being a member."),
            part("text/html", '<img src="banner.png">'),
        )
    )

    assert email.suspicion == ()


def test_white_text_on_a_dark_band_from_a_class_rule_is_still_visible():
    html = (
        "<style>.hero { background-color: #e50914; padding: 8px }</style>"
        '<td class="hero"><p style="color:#ffffff">Netflix Premium. $15.49 per month.</p></td>'
    )

    assert gmail.html_to_text(html) == "Netflix Premium. $15.49 per month."


def test_white_text_over_a_background_image_is_still_visible():
    html = '<td background="hero.png"><p style="color:#fff">Paid $15.49.</p></td>'

    assert gmail.html_to_text(html) == "Paid $15.49."


def test_the_search_leaves_out_github_notifications():
    # This repository's issues say "subscription"; they filled the 25 places.
    assert "-from:notifications@github.com" in gmail.SEARCH_QUERY
