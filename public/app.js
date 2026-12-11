let timerState = {
  status: "idle",
  lastUpdated: Date.now(),
  timeRemaining: null,
  message: "",
  adminUrl: "",
  ipTimeout: null,
  show_admin_url: true,
  isLocal: false,
  // End counter primitives, refreshed from each timer_state payload.
  drawStartMs: null,
  endMinutes: null
};

const LOCAL_KEY = "localTimer"; // { targetTime (ms), startTime (ms), endMinutes, message }
const LOCAL_COMPLETE_MS = 10 * 60 * 1000; // matches the central 'complete' window

// Keep in sync with MAX_ENDS in hammertime/timer_state.py.
const MAX_ENDS = 10;

// The END badge is reused across renders rather than rebuilt every second. That keeps
// its decorations (the Christmas light string, added by christmas.js) and their CSS
// animations alive; rebuilding would restart the blink every tick.
let endBadge = null;
let endBadgeText = null;

function getLocalTimer() {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_KEY));
  } catch {
    return null;
  }
}

// Overrides timerState from local storage. Returns false when there is no active local timer.
function applyLocalTimer() {
  const local = getLocalTimer();
  if (local && Date.now() - local.targetTime >= LOCAL_COMPLETE_MS) {
    localStorage.removeItem(LOCAL_KEY);
    timerState.isLocal = false;
    timerState.drawStartMs = null;
    timerState.endMinutes = null;
    return false;
  }
  timerState.isLocal = !!local;
  if (!local) return false;

  timerState.targetTimestamp = local.targetTime;
  timerState.timeRemaining = Math.floor((local.targetTime - Date.now()) / 1000);
  timerState.status = timerState.timeRemaining > 0 ? "running" : "complete";
  timerState.label = timerState.status === "running" ? "Time Remaining" : "Time's Up!";
  timerState.message = local.message;
  // A local timer records when it started and its end length, so the END badge counts
  // ends here exactly as it does for a draw. Records saved before this existed have no
  // numbers and simply keep the plain label. A system-wide time per end wins over the
  // record's own value, exactly as it does for draws.
  timerState.drawStartMs = local.startTime || null;
  const overrideMinutes = window.use_system_end_minutes ? window.system_end_minutes : null;
  timerState.endMinutes = overrideMinutes || local.endMinutes || null;
  localDelete.hidden = !timerState.isLocal;
  return true;
}

function applyConfig(config) {
  // Set CSS variables for use in app (can be used in main.css or inline)
  const root = document.documentElement;
  for (const k in config) {
    if (
      k.endsWith('_color') ||
      k.endsWith('_running') ||
      k.endsWith('_warning') ||
      k.endsWith('_critical') ||
      k.endsWith('_font_size')
    ) {
      root.style.setProperty(`--${k.replace(/_/g, '-')}`, config[k]);
    }
    // else if k ends with _threshold, set javascript variable with same name for use in app.js
    else if (k.endsWith('_threshold')) {
      window[k] = config[k];
    }
  }
  document.getElementById("ip-display").hidden = config.show_admin_url === 0
  timerState.show_admin_url = config.show_admin_url !== 0
  window.dynamic_timer_format = config.dynamic_timer_format !== 0
  // Off by default, so unlike the flags above it must not be inferred from `undefined`.
  window.show_end_number = Boolean(config.show_end_number)

  // A system-wide time per end replaces every draw's own value (and the local timer's),
  // so the kiosk never has to know which draw is running. Invalid/blank values are
  // ignored, falling back to the per-draw primitive in the timer_state payload.
  const systemEndMinutes = Number(config.system_end_minutes)
  window.system_end_minutes =
    Number.isInteger(systemEndMinutes) && systemEndMinutes >= 1 && systemEndMinutes <= 120
      ? systemEndMinutes
      : null
  window.use_system_end_minutes = Boolean(config.use_system_end_minutes) && window.system_end_minutes !== null

  // How long the end number stays enlarged, how much bigger it gets and how much the
  // countdown shrinks to make room. Clamped here so a stale or hand-edited value can
  // never push the kiosk layout off the screen.
  window.end_highlight_percent = clampNumber(config.end_highlight_percent, 0, 100, 100)
  root.style.setProperty(
    "--end-highlight-scale",
    String(clampNumber(config.end_highlight_scale, 1, 3, 1.5))
  )
  root.style.setProperty(
    "--end-highlight-timer-scale",
    String(clampNumber(config.end_highlight_timer_percent, 50, 100, 75) / 100)
  )

  // Elf + snow config lives in christmas.js.
  if (window.ChristmasMode) window.ChristmasMode.onConfig(config)
}

// Number(value) but with usable defaults: an absent/blank setting keeps `fallback`
// instead of collapsing to 0 (`Number(null) === 0`).
function clampNumber(value, min, max, fallback) {
  if (value === null || value === undefined || value === "") return fallback
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

function formatTime(seconds, dynamic=false) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;

  const hh = h.toString();
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');

  if (dynamic) {
    if (seconds < 60) {
      return ss;
    }
    if (seconds < 3600) {
      return `${mm}:${ss}`;
    }
  }
  return `${hh}:${mm}<span class="small-sec">:${ss}</span>`;
}

function formatTimeOfDay(date) {
  return date.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  });
}

// Which end is being played right now, and whether it is still in its "attention"
// window (the first end_highlight_percent % of it), or null when there is nothing to
// show. The end boundary, the enlarged/shrunk switch and the warning cutoff are all
// evaluated here (not on the server) so the badge appears, grows and shrinks on the
// exact second instead of waiting for the next 60s push.
function currentEnd() {
  if (!window.show_end_number) return null;
  if (timerState.status !== "running") return null;
  if (!timerState.drawStartMs || !timerState.endMinutes) return null;
  if (
    timerState.timeRemaining != null &&
    timerState.timeRemaining < (window['running_warning_threshold'] || 900)
  ) {
    return null;
  }

  const endMs = timerState.endMinutes * 60000;
  const elapsed = Date.now() - timerState.drawStartMs;
  const number = Math.floor(elapsed / endMs) + 1;
  // END 1 is never shown; the counter stops at the last end of a game.
  if (number < 2 || number > MAX_ENDS) return null;

  // 0 disables the enlargement entirely; 100 leaves the badge big for the whole end.
  const percent = window.end_highlight_percent || 0;
  return { number, highlighted: percent > 0 && elapsed % endMs < (endMs * percent) / 100 };
}

function render() {
  const label = document.getElementById("label");
  const timer = document.getElementById("timer");
  const message = document.getElementById("message");

  // While a draw (or a local timer) is running the end number replaces the redundant
  // "Time Remaining" label; every other status keeps its own text.
  const end = currentEnd();
  if (end == null) {
    endBadge = null;
    endBadgeText = null;
    label.textContent = timerState.label;
  } else {
    if (!endBadge) {
      label.textContent = "";
      endBadge = document.createElement("span");
      endBadge.className = "end-badge";
      endBadgeText = document.createElement("span");
      endBadgeText.className = "end-badge-text";
      endBadge.appendChild(endBadgeText);
      label.appendChild(endBadge);
    }
    // Only the text changes as the end advances; the badge (and its lights) stays put.
    endBadgeText.textContent = `END ${end.number}`;
  }
  // A body class (not an inline size) so CSS can animate both the badge growing and
  // the countdown shrinking to make room for it.
  document.body.classList.toggle("end-highlight", end != null && end.highlighted);
  message.textContent = timerState.message || "";
  document.getElementById("local-badge").hidden = !timerState.isLocal;

  timer.className = "";
  let showTimer = false;

  if (["pre_draw", "running", "complete"].includes(timerState.status)) {
    showTimer = true;
    if( timerState.status === "pre_draw" ){
      document.body.classList.add("pre-draw-neutral");
      document.body.classList.remove("running");
    }else{
      document.body.classList.remove("pre-draw-neutral");
      document.body.classList.add("running");
    }
    
    if ((timerState.status === "pre_draw" && timerState.timeRemaining <  (window['pre_draw_warning_threshold'] || 300)) || (timerState.status === "running" && timerState.timeRemaining < (window['running_warning_threshold'] || 900))) {
      document.body.classList.add("warning");
    }else{
      document.body.classList.remove("warning");
    }
    if ((timerState.status === "running" || timerState.status === "complete") && timerState.timeRemaining <= 0) {
      document.body.classList.add("critical");
    }else{
      document.body.classList.remove("critical");
    }
    const remaining = timerState.timeRemaining != null ? Math.max(timerState.timeRemaining, 0) : null;
    if (remaining == null) {
      timer.innerHTML = "--:--";
    } else {
      let useDynamic = window.dynamic_timer_format;
      if (timerState.status === "complete" && remaining === 0) {
        useDynamic = false;
      }
      timer.innerHTML = formatTime(remaining, useDynamic);
    }
  } else {
    timer.innerHTML = "";
    document.body.classList.remove("pre-draw-neutral");
    document.body.classList.remove("running");
    document.body.classList.remove("warning");
    document.body.classList.remove("critical");
  }

  // Adjust font size of label based on timer visibility
  document.body.classList.toggle("no-timer", !showTimer);

  // last: the body classes above are part of the elf's phase key.
  if (window.ChristmasMode) window.ChristmasMode.render()
}

function tick() {
  if (applyLocalTimer()) {
    render();
    return;
  }
  if (["pre_draw", "running", "complete"].includes(timerState.status)) {
    const now = Date.now();

    // Handle status transitions at the boundary before computing timeRemaining,
    // so that pre_draw -> running restarts the countdown at drawEnd instead of
    // leaving timeRemaining at 0 (which would trigger the "critical" styling
    // for one tick).
    if (timerState.status === "pre_draw" && now >= timerState.targetTimestamp) {
      timerState.status = "running";
      timerState.label = "Time Remaining";
      if (timerState.endTimestamp) {
        timerState.targetTimestamp = timerState.endTimestamp;
      }
    } else if (timerState.status === "running" && now >= timerState.targetTimestamp) {
      timerState.status = "complete";
      timerState.label = "Time's Up!";
    }
    // "complete" stays "complete"

    // tick() is the sole writer of timeRemaining during an active countdown.
    // syncState() only updates targetTimestamp; letting both loops write
    // timeRemaining was the root cause of the seconds flickering every 5s.
    timerState.timeRemaining = Math.max(Math.floor((timerState.targetTimestamp - now) / 1000), 0);

    render();
  }
}

// Last time the client saw a config update (used to ask the server for deltas on REST fallback)
let lastConfigSeenAt = null;

// --- Server-Sent Events connection (replaces the WebSocket + 5s poll) ---
// The browser's EventSource handles reconnection automatically (with its own
// backoff and Last-Event-ID semantics), so no manual reconnect/heartbeat
// code is needed here. The server pushes a full snapshot ("hello") on every
// (re)connect, then "timer_state" / "config" events as things change.
let es = null;
let reopenTimer = null;

function connectStream() {
  es = new EventSource("/events");

  es.onopen = () => {
    if (reopenTimer) {
      clearTimeout(reopenTimer);
      reopenTimer = null;
    }
  };

  es.onerror = () => {
    // Network blips: EventSource retries on its own with no help from us.
    // But a non-2xx response (e.g. server coming back as a 500) makes
    // EventSource give up permanently (readyState === CLOSED), so reopen
    // on a delay instead of leaving the kiosk dark.
    if (es && es.readyState === EventSource.CLOSED && !reopenTimer) {
      reopenTimer = setTimeout(() => {
        reopenTimer = null;
        connectStream();
      }, 10000);
    }
  };

  es.addEventListener("hello", (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.config) {
        applyConfig(msg.config);
        lastConfigSeenAt = new Date(msg.config.updated_at || Date.now());
      }
      applyTimerState(msg.timer_state);
    } catch {
      // ignore malformed messages
    }
  });

  es.addEventListener("timer_state", (event) => {
    try {
      applyTimerState(JSON.parse(event.data));
    } catch {
      // ignore malformed messages
    }
  });

  es.addEventListener("config", (event) => {
    try {
      const msg = JSON.parse(event.data);
      applyConfig(msg);
      lastConfigSeenAt = new Date(msg.updated_at || Date.now());
    } catch {
      // ignore malformed messages
    }
  });
}

// One-shot REST fetch (priming / fallback when the event stream is unavailable)
async function fetchState() {
  try {
    const params = new URLSearchParams();
    if (lastConfigSeenAt) {
      params.set("lastConfigSeenAt", lastConfigSeenAt.toISOString());
    }

    const res = await fetch(`/api/timer/state?${params.toString()}`);
    const data = await res.json();

    if (data.config) {
      applyConfig(data.config); // your custom styling logic
      lastConfigSeenAt = new Date(data.config.updated_at);
    }
    applyTimerState(data);
  } catch (e) {
    console.error("Timer sync failed", e);
  }
}

// Apply a timer state object (from WS or REST) to the UI
function applyTimerState(data) {
  // Local timer replaces the central state, but config and admin URL still sync
  if (applyLocalTimer()) {
    showAdminUrl(data);
    render();
    return;
  }

    const oldStatus = timerState.status;
    const statusChanged = data.status !== oldStatus;

    timerState.status = data.status;
    timerState.lastUpdated = Date.now();
    // Always adopt the authoritative target timestamp from the server so that
    // duration changes (e.g. a draw is extended/shortened) are picked up.
    // tick() computes timeRemaining from targetTimestamp each second, so this
    // stays smooth — no 5s snap-jump of the seconds.
    timerState.targetTimestamp = new Date(data.targetTime).getTime();

    // End counter primitives. Absent (feature off, no time per end, or not running)
    // means "no END badge", so these are always assigned rather than conditionally.
    timerState.drawStartMs = data.drawStart ? new Date(data.drawStart).getTime() : null;
    timerState.endMinutes = data.endMinutes || null;
    

    // Remember the draw's end time so tick() can switch the countdown target
    // when pre_draw transitions to running (no server round-trip needed).
    if (data.endTime) {
      timerState.endTimestamp = new Date(data.endTime).getTime();
    }

    // Only initialize timeRemaining from the server when the phase changes.
    // During an active countdown, tick() owns timeRemaining (no flicker).
    if (statusChanged) {
      //timerState.timeRemaining = Math.max(data.timeRemaining ?? 0, 0);
      timerState.timeRemaining = Math.max(Math.floor((timerState.targetTimestamp - Date.now()) / 1000), 0);
    }

    // Detect transition from pre_draw to running
    // if ((oldStatus === "pre_draw" || oldStatus === "waiting") && data.status === "running") {
    //   document.getElementById("firstcall").play().catch(err => {
    //     console.warn("Autoplay failed:", err);
    //   });
    // }

  if (data.status === "waiting") {
    timerState.label = `Next draw: ${formatTimeOfDay(new Date(data.nextDrawStart))}`;
    timerState.message = data.nextDrawMessage || "";
  } else {
    timerState.label = {
      pre_draw: "Draw starts in:",
      running: "Time Remaining",
      complete: "Time's Up!",
    }[data.status] || "No more draws today";

    timerState.message = data.drawMessage || "";
  }

  // admin url
  showAdminUrl(data);

  render();
}

// function to display admin url
function showAdminUrl(data) {
  document.getElementById("ip-display").textContent = data.adminUrl || "";
  // if ip has changed
  if (timerState.adminUrl !== data.adminUrl) {
    document.getElementById("ip-display").hidden = false;
    if (timerState.ipTimeout) {
      clearTimeout(timerState.ipTimeout);
      timerState.ipTimeout = null;
    }
    timerState.ipTimeout = setTimeout(() => {
      document.getElementById("ip-display").hidden = timerState.show_admin_url === false;
    }, 10000);
  }else if(!timerState.ipTimeout){
    document.getElementById("ip-display").hidden = timerState.show_admin_url === false;
  }
  timerState.adminUrl = data.adminUrl || "";
}

const localDialog = document.getElementById("local-dialog");
// const localAsk = document.getElementById("local-ask");
const localForm = document.getElementById("local-form");
const localDuration = document.getElementById("local-duration");
const localEndRow = document.getElementById("local-end-row");
const localEndMinutes = document.getElementById("local-end-minutes");
const localMessage = document.getElementById("local-message");
const localDelete = document.getElementById("local-delete");
let deleteTimeout = null;


// show the form, pre-filled with the closest central draw's duration
async function showLocalForm() {
  localDialog.returnValue = "";
  localForm.hidden = true;
  localForm.reset();
  // Minutes per end only matter with the end counter on, so the field follows that
  // setting. It is hidden entirely when Display Settings supplies one shared value for
  // every draw (that value wins over anything the local timer could store). It is
  // deliberately left blank otherwise: there is no sensible default, and a wrong guess
  // would label the display with ends the sheet is not playing.
  localEndRow.hidden = !window.show_end_number || window.use_system_end_minutes;
  localEndMinutes.disabled = localEndRow.hidden;
  localEndMinutes.value = "";
  localDialog.showModal();

  localForm.hidden = false;
  try {
    const res = await fetch("/api/timer/closest-draw-duration");
    const { durationMinutes } = await res.json();
    if (durationMinutes && !localDuration.value) localDuration.value = durationMinutes;
    else localDuration.value = "110";
  } catch (e) {
    console.error("Duration prefill failed", e);
  }
}

function startLocalTimer() {
  const minutes = Number(localDuration.value);
  const startTime = Date.now();
  // No end length when the field is hidden (end counter off): the timer then shows the
  // plain label, and turning the setting on later cannot invent ends mid-game.
  const endMinutes = localEndRow.hidden ? null : Number(localEndMinutes.value) || null;
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify({
      targetTime: startTime + minutes * 60000,
      startTime,
      endMinutes,
      message: localMessage?.value?.trim()
    }));
    revealDeleteButton();
  } catch (e) {
    console.error("Could not save local timer", e);
  }
  tick();
}

// Reveals the small delete button briefly so it is not hit by accident
function revealDeleteButton() {
  localDelete.hidden = false;
  clearTimeout(deleteTimeout);
  //deleteTimeout = setTimeout(() => { localDelete.hidden = true; }, 5000);
}

// document.getElementById("local-yes").addEventListener("click", showLocalForm);
localDialog.addEventListener("close", () => {
  if (localDialog.returnValue === "start") startLocalTimer();
});

localDelete.addEventListener("click", () => {
  if (!confirm("Delete the local timer and return to the main timer?")) return;
  localStorage.removeItem(LOCAL_KEY);
  // Drop the local timer's end primitives so the central timer's own values are not
  // inherited between the delete and the /api/timer/state round-trip.
  timerState.drawStartMs = null;
  timerState.endMinutes = null;
  localDelete.hidden = true;
  fetchState();
});

document.body.addEventListener("click", (e) => {
  if (e.target.closest("dialog, #local-delete")) return;
  // if (timerState.isLocal) revealDeleteButton();
  if(!timerState.isLocal) showLocalForm();
});

function startTimer() {
  setInterval(tick, 1000);
  connectStream(); // open SSE stream; replaces the 5-second poll
  fetchState();    // prime with REST in case the stream is slow to connect
}

startTimer();
