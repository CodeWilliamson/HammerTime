"""Browser tests for the kiosk, admin and settings pages.

Two layers:

* behaviour/style assertions — always run (fast, deterministic, no pixels);
* screenshot baselines — marked ``visual``, opt-in (see ``conftest.py``).

The kiosk is CSS-class + CSS-variable driven, so both layers verify the same thing from
different angles: the right classes and config colours actually reach the screen.
"""

from __future__ import annotations

import io

import httpx
import pytest
from PIL import Image

from tests import support


def _text(page, selector: str) -> str:
    return " ".join(page.locator(selector).inner_text().split())


def _classes(page) -> set:
    return set(page.evaluate("Array.from(document.body.classList)"))


def _background(page) -> str:
    return page.evaluate("getComputedStyle(document.body).backgroundColor")


def _font_size(page, selector: str) -> float:
    return page.evaluate(
        "sel => parseFloat(getComputedStyle(document.querySelector(sel)).fontSize)", selector
    )


def _no_transitions(page) -> None:
    """Freeze animations before measuring.

    CSS transitions run on the compositor clock, not the faked JS clock the browser is
    pinned to, so a size read straight after load could catch the badge mid-animation.
    """
    page.add_style_tag(content="*{transition:none !important}")


def _log_in(context, server) -> None:
    response = context.request.post(
        f"{server.base_url}/auth/login",
        data={"username": "timer", "password": "timer"},
    )
    assert response.ok, response.text()


# ---------------------------------------------------------------------------
# Timer states
# ---------------------------------------------------------------------------

def test_waiting_state(kiosk):
    page = kiosk(support.WAITING)

    assert _text(page, "#label") == "Next draw: 6:30 PM"
    assert _text(page, "#timer") == ""
    assert _classes(page) == {"no-timer"}
    assert _background(page) == "rgb(0, 0, 0)"


def test_pre_draw_state(kiosk):
    page = kiosk(support.PRE_DRAW)

    # Exactly five minutes out: the pre-draw warning threshold (300 s) is not reached yet.
    assert _classes(page) == {"pre-draw-neutral"}
    assert _text(page, "#label") == "Draw starts in:"
    assert _text(page, "#timer") == "05:00"
    assert _text(page, "#message") == "Sheet 1-4"


def test_running_state(kiosk):
    page = kiosk(support.RUNNING)

    assert _classes(page) == {"running"}
    assert _text(page, "#label") == "Time Remaining"
    assert _text(page, "#timer") == "30:00"
    # The running colour comes from timer_config.background_color_running.
    assert _background(page) == "rgb(26, 219, 0)"


def test_warning_state(kiosk):
    page = kiosk(support.WARNING)

    assert _classes(page) == {"running", "warning"}
    assert _text(page, "#timer") == "10:00"
    assert _background(page) == "rgb(255, 174, 0)"


def test_complete_state(kiosk):
    page = kiosk(support.COMPLETE)

    assert _classes(page) == {"running", "critical"}
    assert _text(page, "#label") == "Time's Up!"
    assert _text(page, "#timer") == "0:00:00"
    assert _background(page) == "rgb(255, 0, 0)"


def test_idle_state(kiosk):
    page = kiosk(support.IDLE)

    assert _text(page, "#label") == "No more draws today"
    assert _text(page, "#timer") == ""
    assert _classes(page) == {"no-timer"}


def test_countdown_advances_with_the_clock(kiosk):
    page = kiosk(support.RUNNING)
    assert _text(page, "#timer") == "30:00"

    page.clock.fast_forward(1000)
    assert _text(page, "#timer") == "29:59"

    page.clock.fast_forward(60_000)
    assert _text(page, "#timer") == "28:59"


# ---------------------------------------------------------------------------
# End counter
# ---------------------------------------------------------------------------

def test_end_number_replaces_the_status_label(kiosk):
    page = kiosk(support.END_MID, configure=support.enable_end_counter)

    assert _text(page, "#label") == "END 4"
    assert page.locator("#label .end-badge").count() == 1
    # The countdown underneath is untouched.
    assert _text(page, "#timer") == "45:00"


def test_end_number_appears_when_end_two_starts(kiosk):
    # One second before END 2 there is nothing to show; the kiosk's own tick() flips it,
    # so the change does not wait for a server push.
    page = kiosk("2026-10-21T18:43:59", configure=support.enable_end_counter)
    assert _text(page, "#label") == "Time Remaining"

    page.clock.fast_forward(1000)
    assert _text(page, "#label") == "END 2"


def test_end_number_is_hidden_at_the_warning_threshold(kiosk):
    page = kiosk(support.WARNING, configure=support.enable_end_counter)

    # END 6 by the schedule, but only 10:00 remain (< the 900 s warning threshold).
    assert _text(page, "#label") == "Time Remaining"
    assert page.locator("#label .end-badge").count() == 0
    assert "end-highlight" not in _classes(page)


def test_end_number_is_not_shown_when_the_feature_is_off(kiosk):
    page = kiosk(support.END_MID)

    assert _text(page, "#label") == "Time Remaining"
    assert page.locator("#label .end-badge").count() == 0
    assert "end-highlight" not in _classes(page)


def test_end_number_is_enlarged_at_the_start_of_an_end(kiosk):
    # 19:15 is three minutes into END 4 (19:12–19:26), so still the first half.
    page = kiosk(support.END_MID, configure=support.enable_end_counter)
    _no_transitions(page)

    assert "end-highlight" in _classes(page)
    # Enlarged by 2× the 8vw status size; the countdown shrinks to 75% of its 32vw.
    assert _font_size(page, "#label") == pytest.approx(1280 * 0.08 * 2, rel=0.01)
    assert _font_size(page, "#timer") == pytest.approx(1280 * 0.32 * 0.75, rel=0.01)


def test_end_number_returns_to_normal_halfway_through_the_end(kiosk):
    # END 4's halfway point is 19:19; the kiosk's own tick() shrinks the badge. This is
    # the opt-in window: the shipped default (100) keeps it enlarged for the whole end.
    page = kiosk(
        support.END_HALF_BEFORE,
        configure=lambda db: support.enable_end_counter(db, highlight_percent=50),
    )
    _no_transitions(page)
    assert "end-highlight" in _classes(page)

    page.clock.fast_forward(1000)

    assert "end-highlight" not in _classes(page)
    assert _text(page, "#label") == "END 4"
    # Back to the plain status size and the configured countdown size.
    assert _font_size(page, "#label") == pytest.approx(1280 * 0.08, rel=0.01)
    assert _font_size(page, "#timer") == pytest.approx(1280 * 0.32, rel=0.01)


def test_end_number_stays_enlarged_for_the_whole_end_by_default(kiosk):
    # 19:19 is the second half of END 4; the default end_highlight_percent of 100 keeps
    # the badge enlarged for the entire end.
    page = kiosk(support.END_SECOND_HALF, configure=support.enable_end_counter)
    _no_transitions(page)

    assert _text(page, "#label") == "END 4"
    assert "end-highlight" in _classes(page)
    assert _font_size(page, "#label") == pytest.approx(1280 * 0.08 * 2, rel=0.01)


def test_enlarged_end_number_does_not_press_against_the_edges(kiosk):
    # The kiosk is 1280x800 in the tests but a real display is 1080p, where the layout is
    # much tighter: the enlarged badge must still fit above the countdown.
    page = kiosk(support.END_MID, configure=support.enable_end_counter)
    _no_transitions(page)

    for width, height in [(1280, 800), (1920, 1080)]:
        page.set_viewport_size({"width": width, "height": height})
        top = page.evaluate(
            "document.querySelector('#label .end-badge').getBoundingClientRect().top"
        )
        bottom = page.evaluate("document.querySelector('#message').getBoundingClientRect().bottom")
        assert top >= 0, f"badge clipped at the top at {width}x{height}"
        assert bottom <= height, f"message pushed off the bottom at {width}x{height}"


# ---------------------------------------------------------------------------
# Live updates and interaction
# ---------------------------------------------------------------------------

def test_config_change_repaints_the_display_without_a_reload(open_page):
    page, server, _context = open_page(support.RUNNING, "/")
    page.wait_for_function("document.getElementById('label').textContent !== 'Loading...'")
    assert _background(page) == "rgb(26, 219, 0)"

    with httpx.Client(base_url=server.base_url, timeout=15) as http_client:
        http_client.post("/auth/login", json={"username": "timer", "password": "timer"})
        response = http_client.put(
            "/api/timer/config", json={"background_color_running": "#0044ff"}
        )
        assert response.status_code == 204

    # The kiosk repaints from the SSE `config` event — no reload, no polling.
    page.wait_for_function(
        "getComputedStyle(document.body).backgroundColor === 'rgb(0, 68, 255)'"
    )


def test_tapping_the_screen_starts_a_local_timer(kiosk):
    page = kiosk(support.WAITING)

    page.mouse.click(640, 400)
    page.wait_for_selector("#local-dialog[open]")

    # Prefilled with the closest draw's duration (the 18:30 draw runs 90 minutes).
    page.wait_for_function("document.getElementById('local-duration').value !== ''")
    page.click("#local-dialog button[value=start]")

    page.wait_for_selector("#local-badge:not([hidden])")
    assert _text(page, "#local-badge") == "LOCAL TIMER"
    assert _text(page, "#timer") == "1:30:00"

    stored = page.evaluate("JSON.parse(localStorage.getItem('localTimer'))")
    assert stored["targetTime"] > 0
    # The end counter is off, so no end length is asked for and none is stored.
    assert page.is_hidden("#local-end-row")
    assert stored["endMinutes"] is None


def test_local_timer_shows_the_end_number(kiosk):
    page = kiosk(
        support.WAITING,
        configure=lambda db: support.enable_end_counter(db, highlight_percent=50),
    )
    page.wait_for_function("window.show_end_number === true")

    page.mouse.click(640, 400)
    page.wait_for_selector("#local-dialog[open]")
    page.wait_for_function("document.getElementById('local-duration').value !== ''")

    # With the end counter on, the dialog asks for a time per end — left blank.
    assert page.is_visible("#local-end-minutes")
    assert page.input_value("#local-end-minutes") == ""
    page.evaluate("document.getElementById('local-end-minutes').value = '15'")
    page.click("#local-dialog button[value=start]")
    page.wait_for_selector("#local-badge:not([hidden])")
    _no_transitions(page)

    stored = page.evaluate("JSON.parse(localStorage.getItem('localTimer'))")
    assert stored["endMinutes"] == 15
    assert stored["startTime"] > 0
    # END 1 is never shown, so the first end keeps the plain label.
    assert _text(page, "#label") == "Time Remaining"

    # 15 minutes in: END 2 starts, enlarged like it is for a draw.
    page.clock.fast_forward(15 * 60 * 1000)
    assert _text(page, "#label") == "END 2"
    assert "end-highlight" in _classes(page)
    assert _font_size(page, "#label") == pytest.approx(1280 * 0.08 * 2, rel=0.01)

    # Halfway through the end it returns to the normal size.
    page.clock.fast_forward(8 * 60 * 1000)
    assert "end-highlight" not in _classes(page)
    assert _font_size(page, "#label") == pytest.approx(1280 * 0.08, rel=0.01)

    # The last 15 minutes are the warning window, where the badge is hidden again.
    page.clock.fast_forward(57 * 60 * 1000)
    assert _text(page, "#label") == "Time Remaining"
    assert page.locator("#label .end-badge").count() == 0


def test_local_timer_uses_the_system_time_per_end(kiosk):
    page = kiosk(support.WAITING, configure=support.enable_system_end_counter)
    page.wait_for_function("window.use_system_end_minutes === true")

    page.mouse.click(640, 400)
    page.wait_for_selector("#local-dialog[open]")
    page.wait_for_function("document.getElementById('local-duration').value !== ''")

    # The shared value replaces the per-timer field entirely.
    assert page.is_hidden("#local-end-minutes")
    page.click("#local-dialog button[value=start]")
    page.wait_for_selector("#local-badge:not([hidden])")

    stored = page.evaluate("JSON.parse(localStorage.getItem('localTimer'))")
    assert stored["endMinutes"] is None
    assert _text(page, "#label") == "Time Remaining"

    page.clock.fast_forward(9 * 60 * 1000)
    assert _text(page, "#label") == "END 2"


def test_kiosk_draw_uses_the_system_time_per_end(kiosk):
    page = kiosk(support.END_MID, configure=support.enable_system_end_counter)

    # 45 minutes into 9-minute ends is END 6 (the draw stores no end length of its own).
    assert _text(page, "#label") == "END 6"
    assert _text(page, "#timer") == "45:00"


def test_admin_can_log_in_and_create_a_draw(open_page):
    page, _server, _context = open_page(support.DEFAULT_INSTANT, "/login.html")

    page.fill("#username", "timer")
    page.fill("#password", "timer")
    page.click("#loginForm button[type=submit]")
    page.wait_for_url("**/admin.html")
    page.wait_for_selector(".draw-card-abs")

    assert page.locator(".day-wrapper").count() == 7
    assert "Bonspiel Draw 1" in _text(page, ".calendar-grid")

    # The create form posts to `/api/draws/` (trailing slash) — the endpoint the
    # trailing-slash middleware exists for.
    page.click(".add-btn")
    page.fill("input[name=title]", "UI Draw")
    page.select_option("select[name=day_of_week]", "Saturday")
    page.fill("input[name=start_time]", "08:00")
    page.fill("input[name=duration_minutes]", "45")
    page.click("#drawForm button[type=submit]")

    page.wait_for_selector("text=UI Draw")


def test_admin_time_per_end_field_follows_the_setting(open_page):
    # Hidden while the end counter is off, shown once it is enabled.
    page, server, context = open_page(support.DEFAULT_INSTANT, "/login.html")
    _log_in(context, server)
    page.goto(server.base_url + "/admin.html")
    page.wait_for_selector(".draw-card-abs")
    page.click(".add-btn")
    assert not page.is_visible("#endMinutesContainer")

    page, server, context = open_page(
        support.DEFAULT_INSTANT, "/login.html", support.enable_end_counter
    )
    _log_in(context, server)
    page.goto(server.base_url + "/admin.html")
    page.wait_for_selector(".draw-card-abs")
    page.click(".add-btn")
    assert page.is_visible("#endMinutesContainer")


def test_admin_time_per_end_field_is_hidden_when_a_system_value_is_used(open_page):
    page, server, context = open_page(
        support.DEFAULT_INSTANT, "/login.html", support.enable_system_end_counter
    )
    _log_in(context, server)
    page.goto(server.base_url + "/admin.html")
    page.wait_for_selector(".draw-card-abs")
    page.click(".add-btn")

    # The shared value applies to every draw, so the per-draw field is not shown.
    assert not page.is_visible("#endMinutesContainer")


def test_admin_saves_a_time_per_end(open_page):
    page, server, context = open_page(
        support.DEFAULT_INSTANT, "/login.html", support.enable_end_counter
    )
    _log_in(context, server)
    page.goto(server.base_url + "/admin.html")
    page.wait_for_selector(".draw-card-abs")

    page.click(".add-btn")
    page.fill("input[name=title]", "End Counter Draw")
    page.select_option("select[name=day_of_week]", "Saturday")
    page.fill("input[name=start_time]", "08:00")
    page.fill("input[name=duration_minutes]", "90")
    page.fill("input[name=end_minutes]", "12")
    page.click("#drawForm button[type=submit]")
    page.wait_for_selector("text=End Counter Draw")

    draws = context.request.get(f"{server.base_url}/api/draws").json()["drawsForWeek"]
    saved = next(draw for draw in draws if draw["title"] == "End Counter Draw")
    assert saved["end_minutes"] == 12


def test_end_tuning_fields_follow_the_end_counter_setting(open_page):
    page, server, context = open_page(support.DEFAULT_INSTANT, "/login.html")
    _log_in(context, server)
    page.goto(server.base_url + "/settings.html")
    page.wait_for_selector("#configForm")

    # Nothing to tune while the end counter is off.
    assert page.is_disabled("#end_highlight_percent_num")
    assert page.is_disabled("#end_highlight_scale")
    assert page.is_disabled("#end_highlight_timer_percent_num")

    page.check("#show_end_number")
    assert page.is_enabled("#end_highlight_percent_num")
    assert page.is_enabled("#end_highlight_scale")
    assert page.is_enabled("#end_highlight_timer_percent_num")

    # Their values are still saved while disabled, so switching it off keeps the tuning.
    page.uncheck("#show_end_number")
    assert page.input_value("#end_highlight_percent_num") == "100"
    assert page.is_disabled("#end_highlight_percent_num")


def test_system_end_minutes_fields_follow_the_toggles(open_page):
    page, server, context = open_page(support.DEFAULT_INSTANT, "/login.html")
    _log_in(context, server)
    page.goto(server.base_url + "/settings.html")
    page.wait_for_selector("#configForm")

    # Both the override toggle and its value are hidden with the end counter off.
    assert not page.is_checked("#show_end_number")
    assert page.is_hidden("#use_system_end_minutes")
    assert page.is_hidden("#system_end_minutes")

    page.check("#show_end_number")
    assert page.is_visible("#use_system_end_minutes")
    assert page.is_hidden("#system_end_minutes")

    page.check("#use_system_end_minutes")
    assert page.is_visible("#system_end_minutes")
    assert page.is_enabled("#system_end_minutes")
    assert page.get_attribute("#system_end_minutes", "required") is not None

    page.fill("#system_end_minutes", "9")
    page.uncheck("#use_system_end_minutes")
    assert page.is_hidden("#system_end_minutes")
    assert page.is_disabled("#system_end_minutes")
    # The value survives so re-enabling the override does not require retyping it.
    assert page.input_value("#system_end_minutes") == "9"


def test_system_end_minutes_is_required_to_save(open_page):
    page, server, context = open_page(support.DEFAULT_INSTANT, "/login.html")
    _log_in(context, server)
    page.goto(server.base_url + "/settings.html")
    page.wait_for_selector("#configForm")

    page.check("#show_end_number")
    page.check("#use_system_end_minutes")
    page.click("#saveBtn")

    assert "Minutes per end must be a whole number between 1 and 120" in _text(page, "#configStatus")
    config = context.request.get(f"{server.base_url}/api/timer/config").json()
    assert config["use_system_end_minutes"] == 0
    assert config["system_end_minutes"] is None

    page.fill("#system_end_minutes", "9")
    page.click("#saveBtn")
    page.wait_for_selector("#configStatus:has-text('Saved')")

    config = context.request.get(f"{server.base_url}/api/timer/config").json()
    assert config["use_system_end_minutes"] == 1
    assert config["system_end_minutes"] == 9


def test_preview_shows_the_end_number_with_the_counter_on(open_page):
    page, server, context = open_page(support.DEFAULT_INSTANT, "/login.html")
    _log_in(context, server)
    page.goto(server.base_url + "/settings.html")
    page.wait_for_selector("#configForm")

    running = '.preview-tile[data-state="running"] .p-status'
    warning = '.preview-tile[data-state="warning"] .p-status'

    # Off by default: every tile keeps its status text.
    assert _text(page, running) == "Time Remaining"
    assert page.locator(".p-end-badge").count() == 0

    # A draw's own time per end is enough: this config has no shared "minutes per end"
    # value, so the preview must not wait for one to be supplied.
    page.check("#show_end_number")
    assert _text(page, running) == "END 2"
    assert page.locator(".p-end-badge").count() == 1

    # The warning sample has only 28 s left, inside the running warning threshold, where
    # the kiosk hides the badge again. A finished countdown never shows it either.
    assert _text(page, warning) == "Time Remaining"
    assert _text(page, '.preview-tile[data-state="critical"] .p-status') == "Time's Up!"

    page.uncheck("#show_end_number")
    assert _text(page, running) == "Time Remaining"
    assert page.locator(".p-end-badge").count() == 0


def test_preview_end_number_follows_the_running_warning_threshold(open_page):
    page, server, context = open_page(support.DEFAULT_INSTANT, "/login.html")
    _log_in(context, server)
    page.goto(server.base_url + "/settings.html")
    page.wait_for_selector("#configForm")
    page.check("#show_end_number")

    warning = '.preview-tile[data-state="warning"] .p-status'
    assert _text(page, warning) == "Time Remaining"

    # The warning sample sits at 28 s, so a 28 s threshold still counts as "above" it.
    page.fill("#running_warning_threshold", "28")
    assert _text(page, warning) == "END 2"


def test_end_percent_fields_are_sliders_for_whole_percents(open_page):
    page, server, context = open_page(
        support.DEFAULT_INSTANT, "/login.html", support.enable_end_counter
    )
    _log_in(context, server)
    page.goto(server.base_url + "/settings.html")
    page.wait_for_selector("#configForm")

    percent = page.locator('.size-control[data-size-field="end_highlight_percent"] input[type="range"]')
    timer_percent = page.locator(
        '.size-control[data-size-field="end_highlight_timer_percent"] input[type="range"]'
    )

    # The slider and the stepper both write the hidden field the form submits.
    percent.fill("30")
    assert page.input_value("#end_highlight_percent_num") == "30"
    assert page.input_value('input[name="end_highlight_percent"]') == "30"

    # A typed fraction snaps to a whole percent, like the slider does.
    page.fill("#end_highlight_timer_percent_num", "60.4")
    page.locator("#end_highlight_timer_percent_num").blur()
    assert page.input_value("#end_highlight_timer_percent_num") == "60"
    assert timer_percent.input_value() == "60"

    # ...and so does an out-of-range value.
    page.fill("#end_highlight_percent_num", "150")
    page.locator("#end_highlight_percent_num").blur()
    assert page.input_value("#end_highlight_percent_num") == "100"
    assert percent.input_value() == "100"

    page.click("#saveBtn")
    page.wait_for_selector("#configStatus:has-text('Saved')")
    config = context.request.get(f"{server.base_url}/api/timer/config").json()
    assert config["end_highlight_percent"] == 100
    assert config["end_highlight_timer_percent"] == 60


def test_settings_page_loads_the_current_config(open_page):
    page, server, context = open_page(support.DEFAULT_INSTANT, "/login.html")
    _log_in(context, server)
    page.goto(server.base_url + "/settings.html")

    page.wait_for_selector("#configForm")
    assert page.input_value("#running_warning_threshold") == "900"
    assert page.input_value("#pre_draw_warning_threshold") == "300"
    assert page.is_checked("#show_admin_url")
    assert page.is_checked("#dynamic_timer_format")
    # The end counter ships off, with the enlarged-end defaults behind it.
    assert not page.is_checked("#show_end_number")
    assert page.input_value("#end_highlight_percent_num") == "100"
    assert page.input_value("#end_highlight_scale") == "2"
    assert page.input_value("#end_highlight_timer_percent_num") == "75"
    assert page.is_disabled("#end_highlight_percent_num")
    # The idle message colour is the base column; its input name must match it exactly.
    assert page.input_value('input[name="message_color"]') == "#eeeeee"

    # Save is disabled until something actually changes, then reports success.
    assert page.is_disabled("#saveBtn")
    page.fill("#running_warning_threshold", "600")
    assert page.is_enabled("#saveBtn")
    page.click("#saveBtn")
    page.wait_for_selector("#configStatus:has-text('Saved')")


# ---------------------------------------------------------------------------
# Screenshot baselines (opt-in: pytest -m visual)
# ---------------------------------------------------------------------------

@pytest.mark.visual
@pytest.mark.parametrize(
    ("instant", "name"),
    [
        (support.WAITING, "waiting"),
        (support.PRE_DRAW, "pre-draw"),
        (support.RUNNING, "running"),
        (support.WARNING, "warning"),
        (support.COMPLETE, "complete"),
        (support.IDLE, "idle"),
    ],
)
def test_kiosk_state_screenshot(kiosk, screenshot, instant, name):
    screenshot(kiosk(instant), f"kiosk-{name}")


@pytest.mark.visual
def test_kiosk_end_number_screenshot(kiosk, screenshot):
    page = kiosk(support.END_MID, configure=support.enable_end_counter)
    screenshot(page, "kiosk-end-number")


@pytest.mark.visual
def test_kiosk_end_number_second_half_screenshot(kiosk, screenshot):
    # The second-half "back to normal size" state only exists with an opt-in window;
    # the default (100) keeps the badge enlarged for the whole end.
    page = kiosk(
        support.END_SECOND_HALF,
        configure=lambda db: support.enable_end_counter(db, highlight_percent=50),
    )
    screenshot(page, "kiosk-end-second-half")


@pytest.mark.visual
def test_admin_page_screenshot(open_page, screenshot):
    page, server, context = open_page(support.DEFAULT_INSTANT, "/login.html")
    _log_in(context, server)
    page.goto(server.base_url + "/admin.html")
    page.wait_for_selector(".draw-card-abs")

    screenshot(page, "admin-calendar")


@pytest.mark.visual
def test_settings_page_screenshot(open_page, screenshot):
    page, server, context = open_page(support.DEFAULT_INSTANT, "/login.html")
    _log_in(context, server)
    page.goto(server.base_url + "/settings.html")
    page.wait_for_selector("#configForm")

    screenshot(page, "settings")


@pytest.mark.visual
def test_settings_end_counter_screenshot(open_page, screenshot):
    # The end-counter card sits below the fold, so scroll it into view and baseline that.
    page, server, context = open_page(
        support.DEFAULT_INSTANT, "/login.html", support.enable_end_counter
    )
    _log_in(context, server)
    page.goto(server.base_url + "/settings.html")
    page.wait_for_selector("#configForm")
    page.locator("#end_highlight_timer_percent_num").scroll_into_view_if_needed()

    screenshot(page, "settings-end-counter")
# ---------------------------------------------------------------------------
# Christmas elf
# ---------------------------------------------------------------------------

def test_elf_is_off_by_default(kiosk):
    """The feature is opt-in: with the setting off nothing is ever scheduled."""
    page = kiosk(support.WAITING)

    assert page.locator("#elf.is-on").count() == 0
    # It is in the DOM but invisible, and it must never swallow a click: the body click
    # is what opens the local-timer dialog.
    assert page.evaluate(
        "getComputedStyle(document.getElementById('elf')).pointerEvents"
    ) == "none"
    page.clock.run_for(120000)
    assert page.locator("#elf.is-on").count() == 0


def test_elf_wanders_when_enabled(open_page):
    page, server, context = open_page(
        support.DECEMBER_WAITING, "/", lambda db: support.enable_elf(db, frequency_minutes=1)
    )
    page.wait_for_function("document.getElementById('label').textContent !== 'Loading...'")

    # The gap is jittered around the configured minute, so step the fake clock rather
    # than guessing the exact instant. The visit itself lasts ~7 s, longer than a step.
    appeared = False
    for _ in range(20):
        page.clock.run_for(5000)
        if page.locator("#elf.is-on").count():
            appeared = True
            break
    assert appeared, "the elf never wandered in within 100 s at a 1-minute frequency"
    # A casual visit is either a run or a peek, never a slap.
    assert page.locator("#elf.is-slapping").count() == 0


def test_elf_only_appears_in_december(kiosk):
    """December-only is the default, so the club does not have to switch him off in January."""
    october = kiosk(support.WAITING, lambda db: support.enable_elf(db, frequency_minutes=1))
    october.clock.run_for(130000)
    assert october.locator("#elf.is-on").count() == 0

    # The switch still exists: with the seasonal window off he visits all year.
    year_round = kiosk(
        support.WAITING,
        lambda db: support.enable_elf(db, frequency_minutes=1, december_only=False),
    )
    appeared = False
    for _ in range(20):
        year_round.clock.run_for(5000)
        if year_round.locator("#elf.is-on").count():
            appeared = True
            break
    assert appeared, "the elf never wandered in with the December-only window switched off"


def test_elf_walk_cycle_matches_his_direction(kiosk):
    """Right-to-left mirrors the sprite, and the broom pivots with the arm holding it."""
    page = kiosk(support.DECEMBER_WAITING, lambda db: support.enable_elf(db))

    # Mirrored: the art flips, so the leading arm and leg swap sides. Without it a
    # right-to-left crossing reads as walking backwards.
    flipped = page.evaluate(
        """() => {
            const el = document.getElementById('elf');
            el.className = 'elf is-on is-running from-right is-mirrored';
            return getComputedStyle(el.querySelector('.elf-bob svg')).transform;
        }"""
    )
    assert flipped.startswith("matrix(-1"), flipped

    plain = page.evaluate(
        """() => {
            const el = document.getElementById('elf');
            el.className = 'elf is-on is-running from-left';
            return getComputedStyle(el.querySelector('.elf-bob svg')).transform;
        }"""
    )
    assert plain in ("", "none"), plain

    # The broom must ride along with the hand that holds it, not hang in place.
    animations = page.evaluate(
        """() => {
            const el = document.getElementById('elf');
            el.className = 'elf is-on is-walking';
            const arm = getComputedStyle(el.querySelector('.elf-arm-r'));
            const broom = getComputedStyle(el.querySelector('.elf-broom'));
            return {
                arm: arm.animationName,
                broom: broom.animationName,
                broomOrigin: broom.transformOrigin,
            };
        }"""
    )
    assert animations["broom"] == animations["arm"] != "none"
    # Same pivot as the shoulder the arm turns on, so the two cannot drift apart.
    assert "82.5" in animations["broomOrigin"]


def test_elf_slaps_when_the_draw_starts(kiosk):
    """He winds up before the start and his broom lands on the new state."""
    page = kiosk(support.DECEMBER_DRAW_START, lambda db: support.enable_elf(db))
    assert _text(page, "#label") == "Draw starts in:"
    # The sign belongs to the finale only.
    assert page.evaluate(
        "getComputedStyle(document.querySelector('.elf-sign')).opacity"
    ) == "0"

    # 2400 ms stride in + 720 ms to the swing = the sequence starts 3120 ms early.
    page.clock.run_for(2000)
    assert page.locator("#elf.is-on.is-approach").count() == 1
    assert page.locator("#elf.is-walking").count() == 1
    assert page.locator("#elf.is-finale").count() == 0
    assert _text(page, "#label") == "Draw starts in:"

    # Airborne under the digits, just before the swing lands.
    page.clock.run_for(2400)
    assert page.locator("#elf.is-jump").count() == 1
    assert page.locator("#elf.is-walking").count() == 0
    assert "elf-hit" not in _classes(page)

    # The swing coincides with the flip to running, so the screen shudders on it.
    page.clock.run_for(700)
    assert _text(page, "#label") == "Time Remaining"
    assert "elf-hit" in _classes(page)
    # Only an END hit gets the louder shake of the badge and clock.
    assert "elf-hit-end" not in _classes(page)

    # He lands and carries on walking off the far edge.
    page.clock.run_for(1300)
    assert page.locator("#elf.is-depart").count() == 1
    assert page.locator("#elf.is-walking").count() == 1

    # The walk-off is paced like the walk-in, so it takes a few seconds to clear.
    page.clock.run_for(4000)
    assert page.locator("#elf.is-on").count() == 0
    assert "elf-hit" not in _classes(page)


def test_elf_does_not_slap_when_slaps_are_off(kiosk):
    page = kiosk(
        support.DECEMBER_DRAW_START,
        lambda db: support.enable_elf(db, slaps=False),
    )

    page.clock.run_for(6000)
    assert _text(page, "#label") == "Time Remaining"
    assert page.locator("#elf.is-slapping").count() == 0


def test_elf_slaps_at_a_new_end(kiosk):
    """END 2 begins 14 minutes into the 18:30 draw; the badge and the slap share the tick."""
    def configure(db):
        support.enable_end_counter(db, end_minutes=14)
        support.enable_elf(db)

    page = kiosk(support.DECEMBER_END_TWO, configure)
    assert _text(page, "#label") == "Time Remaining"

    page.clock.run_for(2000)
    assert page.locator("#elf.is-approach").count() == 1
    # The leap is measured from the label down: the END badge sits above the countdown,
    # so his broom has to reach that much higher than it does for a normal change.
    aim = page.evaluate(
        """() => {
            const el = document.getElementById('elf');
            const lift = parseFloat(getComputedStyle(el).getPropertyValue('--elf-lift'));
            const laneTop = el.getBoundingClientRect().top;
            const broomAt = laneTop + el.offsetHeight * 0.45;
            const label = document.getElementById('label').getBoundingClientRect();
            const timer = document.getElementById('timer').getBoundingClientRect();
            return {
                broomY: broomAt - lift,
                labelTop: label.top,
                labelBottom: label.bottom,
                timerTop: timer.top,
            };
        }"""
    )
    assert aim["labelTop"] - 12 <= aim["broomY"] <= aim["labelBottom"] + 12, aim
    # Well above where a countdown slap would have landed.
    assert aim["broomY"] < aim["timerTop"], aim

    page.clock.run_for(1500)
    assert page.locator("#elf.is-slapping").count() == 1

    page.clock.run_for(1800)
    assert _text(page, "#label") == "END 2"
    assert "elf-hit" in _classes(page)
    # Smacking END shakes the badge (inside #label) and the countdown with the strong
    # animation, and bursts the full smoke cloud.
    assert "elf-hit-end" in _classes(page)
    assert page.evaluate(
        "getComputedStyle(document.getElementById('label')).animationName"
    ) == "elf-shudder-end"
    assert page.evaluate(
        "getComputedStyle(document.getElementById('timer')).animationName"
    ) == "elf-shudder-end"
    assert page.locator("#elf.is-puff .elf-puff i").count() == 9


def test_elf_characters_are_at_least_four_fifths_of_the_screen(kiosk):
    """All visit kinds share the --elf-size box, which must read across the rink."""
    page = kiosk(support.DECEMBER_WAITING, lambda db: support.enable_elf(db))

    for width, height in [(1280, 800), (1920, 1080)]:
        page.set_viewport_size({"width": width, "height": height})
        for classes in [
            "elf is-on is-running from-left is-walking",
            "elf is-on is-peeking from-top",
            "elf is-on is-slapping is-approach is-walking",
            "elf is-on is-slapping is-jump",
        ]:
            size = page.evaluate(
                """(classes) => {
                    const el = document.getElementById('elf');
                    el.className = classes;
                    return { height: el.offsetHeight, viewport: window.innerHeight };
                }""",
                classes,
            )
            assert size["height"] >= size["viewport"] * 0.8 - 1, (width, height, classes, size)


def test_elf_slap_smoke_covers_about_half_the_screen(kiosk):
    page = kiosk(support.DECEMBER_END_TWO, lambda db: support.enable_elf(db))
    cloud = page.evaluate(
        """() => {
            const puffs = Array.from(document.querySelectorAll('#elf .elf-puff i'));
            const styles = puffs.map((p) => getComputedStyle(p));
            const vmin = Math.min(window.innerWidth, window.innerHeight) / 100;
            const blob = parseFloat(styles[0].width);
            const spread = parseFloat(
                getComputedStyle(puffs[0].parentElement).getPropertyValue('--puff-spread')
            ) * vmin;
            const span = (key) => {
                const values = styles.map((s) => parseFloat(s.getPropertyValue(key)));
                return (Math.max(...values) - Math.min(...values)) * spread + blob * 1.2;
            };
            return {
                count: puffs.length,
                width: span('--puff-x'),
                height: span('--puff-y'),
                vw: window.innerWidth,
                vh: window.innerHeight,
            };
        }"""
    )
    assert cloud["count"] >= 8
    assert cloud["width"] >= cloud["vw"] * 0.5, cloud
    assert cloud["height"] >= cloud["vh"] * 0.9, cloud


def test_elf_raises_the_sign_at_time_up(kiosk):
    """Time's up runs the longer finale: the slap, then HURRY HARD!, then he dashes off."""
    page = kiosk(support.DECEMBER_TIME_UP, lambda db: support.enable_elf(db))

    # Same walk-in and leap (3120 ms of warning) before the draw ends at 20:20:00.
    page.clock.run_for(2000)
    assert page.locator("#elf.is-slapping.is-finale.is-approach").count() == 1

    page.clock.run_for(3100)  # 5.1 s: the swing lands as the countdown hits zero
    assert _text(page, "#label") == "Time's Up!"
    assert "elf-hit" in _classes(page)

    # …then he stays for the sign instead of walking straight off.
    page.clock.run_for(1300)
    assert page.locator("#elf.is-cheer").count() == 1
    assert page.locator("#elf.is-depart").count() == 0

    page.clock.run_for(1600)  # 8.0 s: still holding it up, about to dash
    assert page.locator("#elf.is-cheer").count() == 1

    page.clock.run_for(700)
    assert page.locator("#elf.is-on").count() == 0


def test_elf_settings_follow_the_switch(open_page):
    page, server, context = open_page(support.DEFAULT_INSTANT, "/login.html")
    _log_in(context, server)
    page.goto(server.base_url + "/settings.html")
    page.wait_for_selector("#configForm")

    # Nothing to tune while the elf is off.
    assert page.is_disabled("#elf_frequency_minutes")
    assert page.is_disabled("#elf_slaps")
    assert page.is_disabled("#elf_december_only")

    page.check("#show_elf")
    assert page.is_enabled("#elf_frequency_minutes")
    assert page.is_enabled("#elf_slaps")
    assert page.is_enabled("#elf_december_only")
    assert page.is_checked("#elf_december_only")
    assert page.input_value("#elf_frequency_minutes") == "8"

    # Its value survives switching the feature off, the same way the end tuning does.
    page.fill("#elf_frequency_minutes", "15")
    page.uncheck("#show_elf")
    assert page.is_disabled("#elf_frequency_minutes")
    assert page.input_value("#elf_frequency_minutes") == "15"


def test_elf_leans_in_facing_the_right_way(kiosk):
    """He hangs upside down from the top, lies horizontal from a side, and stands from below."""
    page = kiosk(support.DECEMBER_WAITING, lambda db: support.enable_elf(db))

    def bob(edge):
        return page.evaluate(
            """(edge) => {
                const el = document.getElementById('elf');
                el.className = 'elf is-on is-peeking from-' + edge;
                return getComputedStyle(el.querySelector('.elf-bob')).transform;
            }""",
            edge,
        )

    assert bob("bottom") in ("", "none")
    # matrix(a, b, c, d, tx, ty): rotate(180) flips both axes, rotate(90) swings his head
    # to the right (leaning in from the left), rotate(-90) mirrors that for the right edge.
    assert bob("top").startswith("matrix(-1, 0, 0, -1")
    assert bob("left").startswith("matrix(0, 1, -1, 0")
    assert bob("right").startswith("matrix(0, -1, 1, 0")


def test_elf_always_walks_along_the_bottom(open_page):
    """Crossings stay in the bottom lane; only a peek visits the rest of the screen."""
    page, server, context = open_page(
        support.DECEMBER_WAITING, "/", lambda db: support.enable_elf(db, frequency_minutes=1)
    )
    page.wait_for_function("document.getElementById('label').textContent !== 'Loading...'")
    # Pin the visit kind: any value below 0.72 is a run, and below 0.5 comes from the left.
    page.evaluate("Math.random = () => 0.1")

    for _ in range(20):
        page.clock.run_for(5000)
        if page.locator("#elf.is-running").count():
            break
    assert page.locator("#elf.is-running").count() == 1, "he never crossed the screen"

    lane = page.evaluate(
        """() => {
            const el = document.getElementById('elf');
            return {
                y: parseFloat(getComputedStyle(el).getPropertyValue('--elf-y')),
                bottom: window.innerHeight - el.offsetHeight,
            };
        }"""
    )
    assert abs(lane["y"] - lane["bottom"]) <= 1, lane


def test_snow_falls_only_when_no_draw_is_being_timed(kiosk):
    """Snow is part of Christmas mode, and only while a draw is not being timed."""
    christmas = lambda db: support.enable_elf(db)  # noqa: E731

    pre_draw = kiosk("2026-12-02T18:25:00", christmas)
    assert pre_draw.locator("#snow.is-on").count() == 1
    assert pre_draw.locator("#snow .flake").count() == 30
    # It must never intercept the body click that opens the local-timer dialog.
    assert pre_draw.evaluate(
        "getComputedStyle(document.getElementById('snow')).pointerEvents"
    ) == "none"
    # The near layer has to read from across the rink, not just on the bench.
    assert pre_draw.evaluate(
        "parseFloat(getComputedStyle(document.querySelector('#snow .flake:nth-child(3)')).width)"
    ) >= 20

    # "waiting" shows the next draw; the snow falls there too.
    waiting = kiosk(support.DECEMBER_WAITING, christmas)
    assert waiting.locator("#snow.is-on").count() == 1

    # Friday 2026-12-04 has nothing scheduled: idle, so it snows.
    idle = kiosk("2026-12-04T12:00:00", christmas)
    assert idle.locator("#snow.is-on").count() == 1

    # A running draw has the screen to itself.
    running = kiosk("2026-12-02T19:00:00", christmas)
    assert running.locator("#snow.is-on").count() == 0


def test_snow_off_when_christmas_mode_is_off(kiosk):
    page = kiosk("2026-12-02T18:25:00")  # elf/snow shipped off by default
    assert page.locator("#snow .flake").count() == 30  # built, but not shown
    assert page.locator("#snow.is-on").count() == 0


def test_elf_and_santa_take_turns(open_page):
    """One character comes out per visit, picked at random; both share the same rig."""
    page, server, context = open_page(
        support.DECEMBER_WAITING, "/", lambda db: support.enable_elf(db, frequency_minutes=1)
    )
    page.wait_for_function("document.getElementById('label').textContent !== 'Loading...'")

    # Exactly one artwork is in flow at a time, and the elf is the default.
    assert page.locator("#elf-art-elf").is_visible()
    assert page.locator("#elf-art-santa").is_hidden()

    # Pin the coin toss to Santa (anything below 0.5), then let a visit start.
    page.evaluate("Math.random = () => 0.1")
    for _ in range(25):
        page.clock.run_for(5000)
        if page.locator("#elf.is-on").count():
            break

    assert page.locator("#elf.is-on").count() == 1
    assert page.evaluate("document.getElementById('elf').dataset.character") == "santa"
    assert page.locator("#elf-art-santa").is_visible()
    assert page.locator("#elf-art-elf").is_hidden()


# ---------------------------------------------------------------------------
# Christmas light string round the END badge
# ---------------------------------------------------------------------------

def _end_lights_on(db):
    support.enable_end_counter(db)
    support.enable_elf(db)


def test_end_lights_are_off_without_christmas_mode(kiosk):
    page = kiosk(support.DECEMBER_END_MID, configure=support.enable_end_counter)

    assert _text(page, "#label") == "END 2"
    assert page.locator("#label .end-lights").count() == 0
    assert page.locator("#label .end-badge.has-lights").count() == 0


def test_end_lights_need_the_end_badge(kiosk):
    page = kiosk(support.DECEMBER_END_MID, configure=support.enable_elf)

    assert _text(page, "#label") == "Time Remaining"
    assert page.locator("#label .end-lights").count() == 0


def test_end_lights_wrap_the_end_badge_in_christmas_mode(kiosk):
    page = kiosk(support.DECEMBER_END_MID, configure=_end_lights_on)

    assert _text(page, "#label") == "END 2"
    assert page.locator("#label .end-badge.has-lights").count() == 1
    assert page.locator("#label .end-lights .bulb").count() == 22
    assert page.evaluate("document.querySelector('#label .end-lights').dataset.fps") == "3"
    # The blink is low-rate JS-driven, so there is no CSS animation ticking every frame
    # and no per-bulb drop-shadow filter forcing a re-rasterise on each repaint.
    assert page.evaluate(
        "getComputedStyle(document.querySelector('#label .end-lights .c9-glass')).animationName"
    ) == "none"
    assert page.evaluate(
        "getComputedStyle(document.querySelector('#label .end-lights .c9-base')).animationName"
    ) == "none"
    assert page.evaluate(
        "getComputedStyle(document.querySelector('#label .end-lights .bulb')).filter"
    ) == "none"


def test_end_lights_are_bigger_without_wrapping_the_text(kiosk):
    page = kiosk(support.DECEMBER_END_MID, configure=_end_lights_on)
    _no_transitions(page)

    for width, height in [(1280, 800), (1920, 1080)]:
        page.set_viewport_size({"width": width, "height": height})
        layout = page.evaluate(
            """() => {
                const badge = document.querySelector('#label .end-badge');
                const bulb = document.querySelector('#label .end-lights .bulb');
                const text = badge.querySelector('.end-badge-text');
                return {
                    lines: text.getClientRects().length,
                    whiteSpace: getComputedStyle(badge).whiteSpace,
                    bulbHeight: bulb.getBoundingClientRect().height,
                    font: parseFloat(getComputedStyle(badge).fontSize),
                };
            }"""
        )
        # Single line however big the string gets, and the bulbs are 0.45em tall.
        assert layout["lines"] == 1, (width, height, layout)
        assert layout["whiteSpace"] == "nowrap", (width, height, layout)
        assert layout["bulbHeight"] >= 0.44 * layout["font"], (width, height, layout)


def test_end_lights_blink_independently(kiosk):
    # Each glass follows its own low-rate on/off schedule (one 333 ms tick = 3 fps,
    # 2–4 s periods), so the dark beats scatter instead of marching round the border.
    # Only the glass is dimmed; the screw base stays lit.
    page = kiosk(support.DECEMBER_END_MID, configure=_end_lights_on)
    page.clock.run_for(333)

    samples = []
    for _ in range(24):
        samples.append(
            page.evaluate(
                """() => Array.from(
                  document.querySelectorAll('#label .end-lights .c9-glass')
                ).map((glass) => (glass.classList.contains('is-dim') ? 1 : 0))"""
            )
        )
        page.clock.run_for(333)

    histories = {tuple(sample[i] for sample in samples) for i in range(22)}
    # Every bulb goes dark at least once and stays lit at least once, and the bulbs do
    # not all share one pattern.
    assert all(0 < sum(history) < len(samples) for history in histories)
    assert len(histories) >= 10
    # Only the glass dims; the base has no state class at all.
    assert page.locator("#label .end-lights .c9-base.is-dim").count() == 0


def test_end_lights_are_december_only(kiosk):
    page = kiosk(support.END_MID, configure=_end_lights_on)

    assert _text(page, "#label") == "END 4"
    assert page.locator("#label .end-lights").count() == 0


def test_end_lights_stay_on_as_the_end_advances(kiosk):
    # 18:50 is END 2 of the December draw; eight minutes later END 3 starts. The badge
    # text changes in place, so the string must still be there (app.js reuses the badge
    # node rather than rebuilding it every second, which is also what keeps the blink).
    page = kiosk(support.DECEMBER_END_MID, configure=_end_lights_on)
    _no_transitions(page)
    assert _text(page, "#label") == "END 2"

    page.clock.fast_forward(8 * 60_000)

    assert _text(page, "#label") == "END 3"
    assert page.locator("#label .end-lights .bulb").count() == 22


def test_end_lights_stay_clear_of_the_countdown(kiosk):
    page = kiosk(support.DECEMBER_END_MID, configure=_end_lights_on)
    _no_transitions(page)

    for width, height in [(1280, 800), (1920, 1080)]:
        page.set_viewport_size({"width": width, "height": height})
        box = page.evaluate(
            """() => {
              const bulbs = Array.from(
                document.querySelectorAll('#label .end-lights .bulb')
              ).map((bulb) => bulb.getBoundingClientRect());
              const timer = document.querySelector('#timer');
              return {
                top: Math.min(...bulbs.map((b) => b.top)),
                bottom: Math.max(...bulbs.map((b) => b.bottom)),
                timerTop: timer.getBoundingClientRect().top,
                timerFont: parseFloat(getComputedStyle(timer).fontSize),
              };
            }"""
        )
        assert box["top"] >= 0, f"lights clipped at the top at {width}x{height}"
        # The screw bases sit in the countdown's leading; the glass must stay off the
        # digits themselves (the leading is roughly 0.06em of the countdown size).
        assert box["bottom"] <= box["timerTop"] + 0.06 * box["timerFont"]


def test_end_lights_are_not_clipped_at_the_sides(kiosk):
    # The kiosk's flex column clips horizontal overflow at the label's box. The label
    # gets padding when the lights are on, so the outer half of a side bulb must paint
    # outside the badge (sample a point just outside its left border).
    page = kiosk(support.DECEMBER_END_MID, configure=_end_lights_on)
    _no_transitions(page)
    # Pin the glass bright so the pixel probe measures clipping, not the blink state.
    page.add_style_tag(content="#label .end-lights .c9-glass{opacity:1 !important}")

    point = page.evaluate(
        """() => {
          const badge = document.querySelector('#label .end-badge');
          const bulb = Array.from(document.querySelectorAll('#label .end-lights .bulb')).find(
            (b) => b.style.getPropertyValue('--x') === '0%' &&
                   b.style.getPropertyValue('--y') === '50%'
          );
          const b = badge.getBoundingClientRect();
          const r = bulb.getBoundingClientRect();
          return {x: Math.round(b.left - 10), y: Math.round(r.top + r.height / 2)};
        }"""
    )
    shot = page.screenshot(
        clip={"x": point["x"], "y": point["y"], "width": 1, "height": 1}
    )
    pixel = Image.open(io.BytesIO(shot)).convert("RGB").getpixel((0, 0))
    # #44ff00 is the running background: that would mean the bulb was clipped away.
    assert pixel != (0x44, 0xFF, 0x00)


def test_end_lights_do_not_blink_with_reduced_motion(kiosk):
    page = kiosk(support.DECEMBER_END_MID, configure=_end_lights_on)
    page.emulate_media(reduced_motion="reduce")
    page.clock.run_for(2000)

    opacities = page.evaluate(
        """() => Array.from(
          document.querySelectorAll('#label .end-lights .c9-glass')
        ).map((glass) => getComputedStyle(glass).opacity)"""
    )
    assert set(opacities) == {"1"}
    assert page.locator("#label .end-lights .c9-glass.is-dim").count() == 0
