# HammerTime

Curling rink draw timer for Raspberry Pi kiosk displays. Python 3.11+ (FastAPI + Uvicorn) + SQLite (`sqlite3`), vanilla JS frontend.

This codebase is a **1-1 Python port of the original Node/Express server**. The `public/` frontend was not modified, so the browser is the contract: HTTP status codes, headers, JSON bodies and SSE frames must stay identical. The quirks that contract depends on are pinned by the test suite (`tests/test_api.py`, `tests/test_db.py`, `tests/visual/`).

## Developer commands

Run from the repo root. All paths (`data/`, `public/`, `db_migrations/`) are resolved relative to the working directory — same requirement as the Node version.

| Command | Purpose |
|---|---|
| `python3 -m venv .venv` | Create the virtualenv (once) |
| `./.venv/bin/python -m pip install -r requirements.txt` | Install runtime deps |
| `./.venv/bin/python -m pip install -r requirements-dev.txt` | Install test deps (pytest, httpx, Playwright) |
| `./.venv/bin/python -m playwright install chromium` | Fetch the browser for the visual tests (once) |
| `./.venv/bin/python -m hammertime.migrate` | Apply pending SQL migrations from `db_migrations/`; creates `data/schedule.db` and seeds the default admin user |
| `./.venv/bin/python -m hammertime` | Start the server, port `PORT` or `3000` |
| `./.venv/bin/python -m pytest` | Fast test suite (~35 s, incl. browser checks) |
| `./.venv/bin/python -m pytest -m slow` | Adds the 20 s heartbeat / 60 s state-tick checks (~3 min) |
| `./.venv/bin/python -m pytest -m visual` | Adds the screenshot-baseline comparisons (opt-in) |

**Required order:** create venv → install → `python -m hammertime.migrate` → `python -m hammertime`. The app fails on import if the DB schema doesn't exist (`hammertime/db.py` opens `./data/schedule.db` at import, like `db.js` did).

**Required env:** set `PORT` and `JWT_SECRET` (default `timertimertimer` — change in production). `.env` is gitignored but exists locally.

## Module map (old → new)

| Node | Python |
|---|---|
| `index.js` | `hammertime/main.py` + `hammertime/__main__.py` |
| `db.js` | `hammertime/db.py` |
| `auth.js` | `hammertime/auth.py` |
| `timerState.js` | `hammertime/timer_state.py` |
| `broadcast.js` | `hammertime/broadcast.py` |
| `util.js` | `hammertime/util.py` |
| `db_migrate.js` | `hammertime/migrate.py` |
| `routes/*.js` | `hammertime/routes/*.py` |
| `package.json` version | `hammertime/__init__.py` `__version__` |

## Database

- SQLite file: `./data/schedule.db` (relative to cwd — always run commands from the repo root)
- Migrations: `db_migrations/*.sql`, named by semver (e.g. `1.0.0.sql`, `1.5.0.sql`). `python -m hammertime.migrate` applies only migrations newer than the tracked `schema_version` and `<=` the version in `hammertime/__init__.py`; re-running is safe. **Bump `__version__` when adding a migration** — it gates which migrations apply.
- The connection is autocommit (`isolation_level=None`) and `PRAGMA foreign_keys = ON`, matching better-sqlite3's defaults. Row results are converted to plain dicts with `sqlite3.Row`.
- `data/.gitkeep` is tracked; `data/schedule.db` is local/untracked — **do not commit it**. It contains the club's real data, so be careful with mutating requests when smoke testing against it.
- Schema: `draws` (recurring weekly draws), `draw_overrides` (date-specific, e.g. bonspiels), `timer_config`, `users`. Draws carry an optional `end_minutes` (the end counter's "time per end"); `NULL` means the counter is off for that draw unless the system-wide override in `timer_config` supplies one.
- `tests/test_migrations.py` asserts the schema is byte-identical to the original Node migrator's output and that running migrations on a copy of an up-to-date database changes nothing.

## Auth

- JWT in an httpOnly cookie named `token` (1 hour, `SameSite=Strict`), signed HS256 with `JWT_SECRET`. `require_auth` is a FastAPI dependency that raises `AuthError`, rendered as `403 {"error": ...}`.
- Token expiry is checked against `hammertime.clock.now()` (not PyJWT's internal wall clock) so it behaves like `jsonwebtoken`'s `Date.now()` and stays testable.
- Default admin credentials: `timer` / `timer` (change after first login). Seeded by the `1.0.0` migration (bcrypt hash, cost 10 — compatible with Python `bcrypt`).
- The `/events` SSE stream, `/api/timer/state` and `/api/timer/closest-draw-duration` are **public** (the kiosk display must work without a login).
- `.env`'s `JWT_SECRET` **is** honoured (the Node version read it before `dotenv.config()` ran, so it always used the default).

## Real-time updates: Server-Sent Events

Live updates use SSE at `GET /events` (`hammertime/broadcast.py`). There are **no WebSockets** — the `ws` dependency was removed in Oct 2026 after a poll→WS→SSE migration history. Don't reintroduce polling or WS without a strong reason.

- Events are named snapshots, sent as `event: <type>` + `data: <json>`:
  - `hello` — full snapshot on every (re)connect: `{ timer_state, config, adminUrl }`.
  - `timer_state` — current timer state; consumed by the kiosk (`public/app.js`).
  - `config` — display config; consumed by `public/settings.js`.
- **Snapshots, not an event log**: there is no `Last-Event-ID` replay. On reconnect the server just resends current state, which is both simpler and correct. Keep payloads full-state, never diffs.
- Server pushes (`broadcast_timer_state()` / `broadcast_config()`):
  - after every draw/override/config mutation (routes in `hammertime/routes/*.py`) — this is what lets kiosks react to admin edits instantly.
  - a **60s unconditional** `broadcast_timer_state()` (started lazily with the first SSE client by `_start_timers()`). Time-driven transitions (running → complete → next draw's pre_draw) are not tied to any REST write, so without this the kiosk freezes on "Time's Up!" forever. Do not remove it.
- Fan-out: one `asyncio.Queue` per connected page; broadcasts are `put_nowait` of pre-serialized frames (`json.dumps(..., ensure_ascii=False, separators=(",", ":"))` to stay byte-identical with `JSON.stringify`).
- Client-side reconnection: `EventSource` handles blips automatically. Both clients have a 10s reopen guard for the one fatal case — a non-2xx response permanently closes an `EventSource` (e.g. catching the server mid-restart as a 500).
- SSE caveats: each open stream permanently consumes one of the browser's **6 HTTP/1.1 connections per origin** (WS was exempt from this). One tab per kiosk display is fine; 7+ tabs of timer/settings pages in one browser would starve. A REST fallback poll is the agreed remedy if this ever bites.
- `heartbeat()` pushes `: keep-alive\n\n` into every client queue every 20s; responses set `X-Accel-Buffering: no` in case a reverse proxy is ever added.
- `DEBUG` (any non-empty value) logs SSE connect/disconnect and every broadcast — useful when troubleshooting a display that "isn't updating".

## Timer state machine

- `get_timer_state()` in `hammertime/timer_state.py` is the **single source of truth** (statuses: `idle`, `waiting`, `pre_draw`, `running`, `complete`). Both `/api/timer/state` and the SSE broadcasts compute through it.
- Windows: `pre_draw` starts 10 min before a draw; `complete` lingers 10 min after one ends; then `waiting` (next draw known) or `idle` (none left today).
- Per-status payload key sets differ and the kiosk depends on them: `running` has no `endTime`, `pre_draw` does; `waiting` uses `nextDrawStart/nextDrawTitle/nextDrawMessage`; `targetTime` is formatted like `Date#toISOString()` (`2026-10-21T19:00:00.000Z`) via `js_isoformat()`.
- The kiosk (`public/app.js`) mirrors transitions locally in a 1s `tick()` so the display is smooth and survives disconnects, **but `tick()` is the sole writer of `timeRemaining` during a countdown** — letting both `tick()` and server pushes write it caused visible flicker (see commit history). Server pushes only re-adopt `timeRemaining` on a status change.
- `fetchState()` (REST, `/api/timer/state?lastConfigSeenAt=…`) primes the kiosk on load and provides config deltas; it is not a poll loop.

## End counter ("END n")

While a draw is running the kiosk can replace the `Time Remaining` label with an outlined `END n` badge. **The countdown is never covered**, so there is no cycle interval to configure.

- Two settings, both opt-in: `timer_config.show_end_number` (Display Settings → **End counter**) and an end length. By default that length is per draw (`end_minutes`; `NULL`/blank = off for that draw, prefilled `14` in the admin form), so enabling the global flag alone changes nothing.
- Alternatively, `timer_config.use_system_end_minutes` + `system_end_minutes` (whole minutes, 1–120) apply one end length to **every** draw, including date-specific overrides and local timers, and the admin's per-draw "Time per end" field is hidden. `system_end_minutes` is required while the override is on; both the settings page and `PUT /api/timer/config` reject a blank/out-of-range value. The override is resolved at read time by `effective_end_minutes()` in `hammertime/timer_state.py`, so stored per-draw values are never modified and reappear when it is switched off. A missing/invalid shared value falls back to the draw's own value.
- `hammertime/timer_state.py` adds `drawStart`, `endMinutes` and (once there is one) `endNumber` to the `running` payload **only** when both are set — with the feature off the payload is byte-identical to before. `MAX_ENDS = 10` caps the number; END 1 is never shown.
- The primitives are sent even before END 2, because the end boundary is evaluated in the kiosk's `tick()` (`currentEnd()`), not on the server: the badge must flip (and resize) on the exact second rather than on the next 60s push.
- The badge is hidden once `timeRemaining < running_warning_threshold`, so the warning palette and the end counter change at the same instant. That check is client-side for the same reason. `MAX_ENDS` is duplicated in `public/app.js` — keep them in sync.
- The Display Settings preview tiles mirror it: with the counter on, the **Running** sample shows `END 2` instead of "Time Remaining" (the **Warning** sample keeps its text until the threshold is lowered past its 45 s), and no system-wide time-per-end value is needed — like a real draw, the preview supplies its own end length. `updatePreview()` in `public/settings.js` only knows `show_end_number` and the threshold, so keep it in step with `currentEnd()`.
- Local timers (`localStorage`) show an end number too, using the same rules: `startLocalTimer()` records `startTime` and `endMinutes` next to `targetTime`, `applyLocalTimer()` hands them to `timerState.drawStartMs` / `timerState.endMinutes`, and `currentEnd()` therefore needs no local-timer special case. The dialog's **Minutes per end** field is only shown when `show_end_number` is on and the system-wide override is **off** (mirroring the admin's "Time per end") and is deliberately left blank — there is no sensible default, and a leftover value would label the sheet with the wrong ends. With the override on, the field is hidden and `applyLocalTimer()` uses the shared value even for records that already store their own `endMinutes`; switching the override off falls back to that stored value. Leaving the field blank starts a timer with no badge; records saved before this existed behave the same way.
- The badge inherits the label's colour and `label_font_size`, so there is no end-specific colour setting.

### Enlarged at the start of an end

Each new end starts with the badge enlarged to draw attention, then it animates back to normal size partway through. Three settings on the same Display Settings → End counter card:

| field | meaning | default |
|---|---|---|
| `end_highlight_percent` | how much of each end stays enlarged (`100` = entire end, `50` = first half, `0` = never) | `100` |
| `end_highlight_scale` | how much bigger, relative to `label_font_size` | `2` |
| `end_highlight_timer_percent` | the countdown's size while enlarged, so it shrinks to make room | `75` |

- The tense part is the layout: at the club's `32vw / 8vw / 8vw` on a 1080p screen the centred column is within ~15 px of the top edge, so an enlarged badge without a shrinking countdown **clips off the top**. That is what `end_highlight_timer_percent` is for, and `tests/visual/test_visual.py` asserts the badge and message stay inside the viewport at 1280×800 *and* 1920×1080. Re-check that test before changing any default. The badge's padding (`0.12em` vertical, `0.16em` horizontal) is deliberately tight for the same reason.
- `render()` toggles a single `body.end-highlight` class; `public/index.html` turns it into the sizes (`calc(var(--label-font-size) * var(--end-highlight-scale))` on `#label`, same shape on `#timer`). The badge scales because it is sized in `em`. Colours and the animation are inherited: `#label` and `#timer` both transition `font-size` for 0.3 s.
- The enlargement is a **body class, not an inline size**: `render()` reuses the badge node (only its `.end-badge-text` changes), and the class is what animates the label and the countdown together. Reusing the node also keeps the Christmas light string's blink from restarting every tick.
- `applyConfig()` clamps all three values, so a hand-edited config can't produce an invalid `calc()` or a scale that eats the display.
- The tuning rows and the system-wide override are **hidden**, not dimmed, while `show_end_number` is off: `settings.js` sets the `hidden` attribute, and `settings.css` adds a `:has(#show_end_number:not(:checked)) ~ .end-tuning` rule so CSS alone hides them even before the script runs (or against a stale cached copy). The shared **Minutes per end** row is additionally hidden by `:has(#use_system_end_minutes:not(:checked)) ~ .end-system-minutes`. Their values are still saved — `getFormData()` walks `form.elements`, which includes disabled controls — so switching the counter or the override off and on again keeps them.
- All three settings-page checkboxes are rendered as toggle switches by restyling the real `<input type="checkbox">` (`appearance: none` + a `::before` knob), so labels, keyboard use and `form.elements` keep working.


## Christmas mode (elf, Santa and snow)

A cartoon **elf or Santa** (inline SVG built by `public/christmas.js`, so they stay crisp and work offline) wanders across the kiosk display now and then and, on a state change, winds up and smacks the screen with a corn broom. The whole feature — markup, styles and behaviour — lives in **`public/christmas.js` + `public/christmas.css`**; `index.html` only links them, and `app.js` calls two hooks (`ChristmasMode.onConfig()` from `applyConfig()`, `ChristmasMode.render()` at the end of `render()`). It is **client-side**: no server payload changes, and `get_timer_state()` is untouched. `christmas.js` reads `timerState`, `currentEnd()`, `MAX_ENDS` and the `window.show_*` flags that `app.js` owns.

- **One character per visit**, picked 50/50 by `pickCharacter()` at the start of a visit: `#elf[data-character]` also carries the pick, and the two `<svg>`s (ids `elf-art-elf` and `elf-art-santa`) are shown/hidden with the **attribute** — `hidden` is not a reflected property on SVG elements, so `svg.hidden = true` silently does nothing.
- Both characters share one rig, so every visit kind works for either: `.elf-travel` (the phase animation) > `.elf-bob` (run cycle, peek rotation, mirror) > the artwork, with `.elf-leg-l/r`, `.elf-arm-l/r` and `.elf-broom` grouped inside the drawing. **Pivots are per character** and live in `christmas.css` keyed by `data-character`, because the two have different limb positions; the bare `.elf-*` origin rules are the elf's.
- `public/christmas-preview.html` is a standalone demo page: it stubs `timerState`/`MAX_ENDS`/`currentEnd()` and drives `ChristmasMode.demo` (`character`, `show`, `slap`, `busy`) to replay every animation for both characters. Use it whenever you touch the art or the timings.

- Four config fields on `timer_config` (Display Settings → **Christmas characters**): `show_elf` (master switch, ships off), `elf_frequency_minutes` (whole minutes 1–60, **required while the characters are on**, validating the same way as `system_end_minutes` in `PUT /api/timer/config`), `elf_slaps` (default on) and `elf_december_only` (default on, so nobody has to remember to switch him off in January; unchecking lets him visit all year).
- **Slap triggers**, computed from a phase key of `status | warning class | END number`: `pre_draw → running`, a new END (only when the end counter is on and the badge is visible), `running → warning`, and `running → complete`. Local timers go through the same transitions, so they get slaps too.
- **The slap is a staged sequence**, not one animation (`slapScreen()` in `christmas.js` drives it): stride in along the bottom lane (`is-approach`, 2400 ms), leap and swing (`is-jump`, 1600 ms), land, then carry on walking off in the same direction at the same pace (`is-depart`; its duration is `--elf-depart-ms`, computed from the distance left so it takes longer than the walk-in, capped at 4 s). At time's up he holds up a **"HURRY HARD!"** board instead (`is-cheer`, 2600 ms) and dashes off. The phases are separate classes because CSS cannot pause a looping walk cycle part-way through a single timeline. `is-walking` is the run cycle, deliberately separate from `is-running` (a casual crossing), so the slap can walk him in and out while the leap freezes his legs.
- **The leap is aimed, not fixed.** `slapScreen()` measures the target and sets `--elf-lift`: an `end` trigger leaps to `#label`, because the END badge sits *above* the countdown, while every other trigger leaps to `#timer`. That is why the broom visibly reaches the badge on a new end instead of hitting mid-air.
- **It is pre-emptive.** `ELF_LEAD_MS = ELF_APPROACH_MS + ELF_JUMP_MS * ELF_JUMP_IMPACT` (3120 ms), and the swing lands at **45%** of the leap, so the broom hits on the transition rather than after it. **Changing any phase duration means changing `ELF_LEAD_MS` with it.** `render()` re-arms the timer every second because `tick()` keeps moving the remaining time.
- A transition that arrives too late to stride in still gets a jump-only slap (`ELF_LATE_LEAD_MS`). One visit at a time (`elfMode`) plus a 6 s cooldown stop the pre-emptive timer and the phase-change fallback from slapping twice for one change.
- A right-to-left crossing mirrors the sprite (`is-mirrored` flips the SVG, not a wrapper, so the travel animation and the sign are unaffected) — the art is a front view, so without that he reads as walking backwards. The broom is a sibling of the arm, but shares its `elf-step-a` animation and shoulder `transform-origin` while walking, so it travels with the hand holding it.
- **He is oriented by the edge he leans in from**: `is-peeking.from-top` hangs him upside down, `from-left` / `from-right` lay him horizontal with his head into the screen, `from-bottom` keeps him upright. The rotation is on `.elf-bob` (the run-cycle layer) because a peek never walks, so it can never fight the walk animation. **Walking only ever happens in the bottom lane**; the rest of the screen is for peeks. A peek is equally likely from **any of the four edges**, waves with the free (left) hand (`is-waving`), pops in with a small overshoot bounce, then retracts straight back out along the same axis, opaque and 120% clear of the edge — so the class reset at the end is invisible and the exit is quick.
- `--elf-size` (default `80vh` — four fifths of the screen height, the minimum that reads from across the rink) is the one knob for how big they are; every visit kind uses the same box. The slap's smoke puff is sized in viewport units (`~116vmin` across) so it swallows more than half the screen. An END slap adds `body.elf-hit-end`, which shakes `#label` (the END badge) and `#timer` harder than the ordinary shudder.
- **Snow** (`#snow`) falls in the quiet states — `idle`, `waiting` (next draw) and `pre_draw` — never during a draw or the "time's up" window. `buildSnow()` in `app.js` creates the 30 flakes (count and stagger in one place, not thirty CSS rules) and `updateSnow()` toggles `.is-on` from `render()`. It rides on the same master switch as the elf, so it inherits the December window and there is no separate flag. The technique is the two-transform flake: each `.flake` is a full-height column that falls, and the visible dot on `::before` sways on its own animation, so neither transform overwrites the other. Three `:nth-child(3n…)` depths differ in size, fall and sway; `--snow-scale` sets the flake size, and the near layer is `2.3×` it (~74 px at 1080p) so it reads from across the rink. `#snow` is `pointer-events: none` at `z-index: 1`, and `#label`/`#timer`/`#message` are lifted to `z-index: 2` so the countdown stays readable on top of it.
- **END badge lights** (`updateEndLights()`): Christmas mode also wraps the end-counter badge in 22 old-fashioned C9 bulbs — markup and `buildEndLights()` in `christmas.js`, styles in `christmas.css`. They ride on the same master switch and December window as the elf/snow, so there is no new setting, server payload or migration. `.has-lights` turns the badge outline into a thin dark power cord while keeping its original `0.15em` padding, `white-space: nowrap` and text size; each 0.45em bulb is centred on the cord (glass outside, screw base inside) and overlaps the letters a little rather than widening the badge and wrapping END.
- **Only the glass blinks, and at a low rate.** The bulb art is two groups, `#c9-bulb-glass` and `#c9-bulb-base`; each bulb references both with separate `<use>` elements, and the blink toggles `.is-dim` on the glass reference only, so the metal socket stays lit. It is JS-driven at 3 fps (333 ms tick; not a CSS animation: those tick every display frame even with `steps()`, which kept re-rasterising the bulbs and was ~6–10× more expensive), and `buildEndLights()` gives every bulb its own distinct period (2–4 s) and phase, so the dark beats scatter instead of chasing round the border; reduced motion keeps the glass steady. The per-bulb CSS `drop-shadow` glow was dropped because the blink forced a filter re-rasterise on every change.
- **The label needs horizontal room.** The kiosk's flex column clips overflow horizontally at the label's box, which cut the outside half off every left/right bulb. `#label:has(.end-badge.has-lights)` adds `0.27em` horizontal padding (sized to the 0.45em bulb overhang) plus `0.08em` extra bottom margin so the whole glass paints and stays clear of the countdown. `app.js` reuses the badge node so the blink is not restarted by the 1 s render. `tests/visual/test_visual.py` pins the gating, the bulb count, the bigger size, the single-line END text, the glass-only blink, the countdown clearance at 1280×800 and 1920×1080, persistence into the next end, reduced motion, and a pixel probe that the side bulb is painted outside the badge.
- He is `pointer-events: none`. That is load-bearing: a click anywhere on the body opens the local-timer dialog, and an elf-shaped hit target would swallow it.
- The kiosk background is bright (`#44ff00` while running), so the art carries a dark `drop-shadow` outline; the broom head additionally has a cream stroke so it reads against the black countdown digits. Keep both if you re-colour the elf.
- `prefers-reduced-motion: reduce` disables him entirely (JS and a matching CSS `@media` rule).
- `tests/visual/test_visual.py` pins the default-off behaviour, the wander, the December window, the mirrored walk cycle and the broom following the arm, the slap landing on `pre_draw → running` (frozen clock), the slap on a new END, the no-slap flag, the time's-up finale, the peek orientations, and the settings rows following the switch. It also pins which statuses get snow. Note that **CSS animations run on the browser's real clock**, not Playwright's faked one, so assert classes, not frames; the elf scenarios therefore live on December instants (`DECEMBER_*` in `tests/support.py`).

## Frontend

- `public/` is served statically by Starlette (`hammertime/responses.py::StaticFiles`, which restores Express's content types, e.g. `application/json; charset=utf-8`). No build step — edit HTML/CSS/JS directly.
- Entry pages: `index.html` (kiosk timer, public), `login.html`, `admin.html`, `settings.html`.
- `public/app.js` (kiosk): SSE stream + 1s `tick()` + local timer feature. **Local timer**: stored in `localStorage` (`localTimer`), overrides the central timer per-browser (curling sheets without a networked display); expires `LOCAL_COMPLETE_MS` (10 min) after its target. The record is `{ targetTime, startTime, endMinutes, message }`. Christmas mode lives next door in `public/christmas.js`/`christmas.css` (loaded by `index.html` after `app.js`) and hooks in through `window.ChristmasMode`.
- `public/admin.js`: has **no live connection** — it fetches the schedule via REST (`loadDraws()`) on load/resize and immediately after its own save/delete. Other admins' changes only appear on next page load (accepted trade-off; the schedule is not broadcast). It also reads `/api/timer/config` once on load, only to decide whether the "Time per end" field is shown — that field is hidden unless the end counter is enabled in Display Settings and no system-wide override is on.
- `public/settings.js`: SSE for `config` only, so config edits sync across clients live.
- Most DOM elements are fetched at module scope — client JS requires the DOM element ids in its HTML to exist; check both when adding UI.

## Testing (no Node.js required)

```sh
./.venv/bin/python -m pytest            # fast suite: units, db, api, sse, migrations, browser
./.venv/bin/python -m pytest -m slow    # adds the 20 s heartbeat / 60 s state-tick checks
./.venv/bin/python -m pytest -m visual  # opt-in screenshot baselines
```

- `tests/support.py` — sandbox helpers: builds a database from `db_migrations/` in a temp dir, seeds `WEEKLY_DRAWS`/`OVERRIDES`, and starts the server on a free port with `HAMMERTIME_FAKE_NOW`. Frozen instants (`WAITING`, `PRE_DRAW`, `RUNNING`, `WARNING`, `COMPLETE`, `LATE_RUNNING`, `IDLE`) live here; add a scenario here rather than hand-testing.
- `tests/conftest.py` — fixtures: `template_db` (session), `server`/`server_factory`, `client`, `auth_client`, `db` (swaps `hammertime.db._conn` to a sandbox copy for in-process tests), `freeze`. It also pins `TZ=America/Toronto` before `hammertime` is imported, so frozen instants mean the same thing everywhere.
- `tests/test_db.py`, `test_timer_state.py`, `test_api.py`, `test_sse.py`, `test_migrations.py` — the named module is the thing under test.
- `tests/visual/` — Playwright/Chromium. The browser clock is frozen (`page.clock.install` + `pause_at`) at the same instant as the server's, so countdown digits and colours can be asserted exactly. Behaviour assertions run by default; screenshots are `visual`-marked and compared with a pixel tolerance against `tests/visual/baselines/` (`--update-baselines` regenerates; baselines are machine-specific).
- Never point the tests at `data/schedule.db`; they always build a database in a temp directory from the migrations.
- Odd original behaviours (nested `{"id":{"id":N}}`, override-before-weekly ordering, week-view `start_time` dedupe, 204-on-missing-draw) are pinned as ordinary assertions in `test_db.py`/`test_api.py` — keep them when refactoring.

Smoke test:

```sh
DEBUG=1 PORT=3999 ./.venv/bin/python -m hammertime
curl -N http://localhost:3999/events          # should print an "event: hello" snapshot
```

To exercise a broadcast: log in (`curl -c cookies -X POST /auth/login -H 'Content-Type: application/json' -d '{"username":"timer","password":"timer"}'`), then `PUT /api/timer/config` with an existing value — the connected `/events` client should receive `event: config` and `event: timer_state`. Prefer writing back existing config values so the club's display settings aren't altered.

## What does NOT exist

- No linter, formatter or typecheck. `ruff`, `black`, `mypy` are not configured — don't run them.
- No CI beyond deployment: `.github/workflows/main.yml` runs on push to `main` on a self-hosted Raspberry Pi (`git pull`, venv + `pip install`, `python -m hammertime.migrate`, `sudo systemctl restart curling-timer.service`).
- `install.sh` is the supported Pi install/upgrade path: it installs the **latest GitHub release** (release tarball via the GitHub API, falling back to the newest semver tag), records it in `<dir>/.release`, swaps the app tree in place (keeping `data/`, `.env`, `.venv`), then does deps → backup → migrations → systemd → nginx → health check. It **deletes `.git`**, so the `git pull` deployment above only works on a directory that was never release-installed. `--check` exits 0/10 (up to date/update available); `--tag` pins a release; `--no-nginx` skips the reverse proxy; migrations still gate on `__version__`.
- The installer also installs/refreshes nginx as a reverse proxy on **port 80** → `127.0.0.1:$PORT` (`/etc/nginx/sites-available/hammertime.conf`, Debian `default` site disabled, `nginx -t` must pass or the old config is restored). Its proxy block disables buffering/caching and raises the read timeout, because buffering `/events` freezes the kiosk; keep those directives if you edit the template.

## Gotchas

- `get_current_draw()` uses the **local timezone** for the current date — behavior depends on the host's TZ (and each kiosk's own clock for `tick()`; the server's `targetTime` is authoritative). Weekday names come from a hardcoded English tuple, not `strftime`, so locale can't change them.
- Weekly draws overlapping a same-day override are excluded for that date (overlap test). The **admin week view** instead suppresses a weekly draw when an override has the *same `start_time`* — that inconsistency is original behaviour and is pinned by `tests/test_db.py`.
- `get_current_draw()` puts override rows (rowid order, no `ORDER BY`) before weekly draws; that order decides which draw counts as "next". Don't "tidy" it.
- `POST /api/draws` / `POST /api/draw-overrides` respond with a nested id — `{"id": {"id": 5, "override": false}}` — because the original handler wrapped the data-layer return value. Preserved for the browser contract; the admin UI ignores it.
- Anything that must move the kiosk's display **over time** (not triggered by a write) has to go through a server-side push (`broadcast_timer_state`) — the client will not re-derive new draws on its own.
- Draw validation: weekly draws may not overlap other weekly draws (`validate_weekly_draw`); overrides may overlap anything and take precedence on their date.
- Known, accepted differences from the Node version (framework-level only): unmatched URLs and malformed JSON bodies return a JSON error instead of Express's HTML page; `HEAD` requests get 405 (Express routes them to the GET handler); `SameSite`/content-type attribute casing differs internally; DST fold/gap handling of wall-clock draw times uses naive local datetimes. No client depends on any of these.
- Trailing slashes: `hammertime/middleware.py` rewrites `/api/draws/` → `/api/draws` before routing because Express's non-strict routing accepts both. This matters — `public/admin.js` POSTs to `/api/draws/` when creating a draw, and without the rewrite the static mount answers it with 405. Don't remove that middleware.
