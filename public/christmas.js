/* Christmas mode for the kiosk: the visiting elf, the falling snow, and the C9 light
 * string round the END badge.
 *
 * Kept apart from app.js so the whole seasonal feature lives in two files — this one and
 * christmas.css — which index.html loads with a plain <script> and <link> (no build step).
 *
 * It reads a few kiosk globals that app.js owns (timerState, currentEnd(), MAX_ENDS and
 * window.show_end_number), and app.js calls the two hooks at the bottom of this file:
 * onConfig() from applyConfig(), render() at the end of every render().
 */
(function () {
  "use strict";

  /* Injected here rather than sitting in index.html, so the markup, styles and behaviour
     of the feature all live together. */
  const MARKUP = `
  <!-- Falling snow while no draw is being timed: idle, waiting for the next draw, or the
       run-up to one (updateSnow()). Empty here: app.js builds the flakes so the count and
       stagger live in one place. -->
  <div id="snow" aria-hidden="true"></div>

  <!-- Christmas elf (Display Settings → Christmas elf). Inline SVG so he stays crisp at
       any kiosk size and works offline. Depth comes from paint order: the right arm and
       leg sit behind the body, the left ones in front, which reads as a stride toward the
       camera. The broom is drawn last so it crosses in front of everything. -->
  <div id="elf" data-character="elf" aria-hidden="true">
    <div class="elf-travel">
      <div class="elf-bob">
        <svg viewBox="0 0 150 170" id="elf-art-elf">
          <defs>
            <pattern id="elf-candy" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(24)">
              <rect width="10" height="10" fill="#FFF8F0" />
              <rect width="5" height="10" fill="#D63A2C" />
            </pattern>
          </defs>
          <g class="elf-arm elf-arm-r">
            <rect x="77" y="88" width="11" height="30" rx="5.5" fill="#D63A2C" />
            <rect x="77" y="112" width="11" height="6" rx="3" fill="#FFF8F0" />
            <circle cx="82.5" cy="121" r="6" fill="#1E8A5B" />
          </g>
          <g class="elf-leg elf-leg-r">
            <rect x="62" y="120" width="11" height="32" rx="5.5" fill="url(#elf-candy)" />
            <rect x="62" y="149" width="17" height="11" rx="5.5" fill="#B12C21" />
          </g>
          <g class="elf-leg elf-leg-l">
            <rect x="47" y="120" width="11" height="32" rx="5.5" fill="url(#elf-candy)" />
            <rect x="41" y="149" width="17" height="11" rx="5.5" fill="#B12C21" />
          </g>
          <path d="M44 84 Q40 104 45 122 Q60 129 75 122 Q80 104 76 84 Q60 77 44 84 Z" fill="#D63A2C" />
          <rect x="44" y="112" width="32" height="7" rx="3" fill="#A8291F" />
          <rect x="56" y="110.5" width="8" height="10" rx="2" fill="#F4B942" />
          <rect x="58.5" y="113" width="3" height="5" rx="1" fill="#A8291F" />
          <path d="M69 84 q8 6 6 16 q-1 6 -8 7 q5 -8 2 -23 z" fill="#1E8A5B" />
          <rect x="51" y="79" width="18" height="7" rx="3.5" fill="#1E8A5B" />
          <path d="M42 60 C34 56 28 54 26 56 C24 58 26 62 30 65 C34 67 38 67 42 66 Z" fill="#F7C9A3" />
          <path d="M78 60 C86 56 92 54 94 56 C96 58 94 62 90 65 C86 67 82 67 78 66 Z" fill="#F7C9A3" />
          <rect x="40" y="44" width="40" height="40" rx="18" fill="#F7C9A3" />
          <path d="M42 50 Q46 44 52 47 Q54 43 60 44 Q66 43 68 47 Q74 44 78 50 Q70 48 60 48 Q50 48 42 50 Z" fill="#7C4A2C" />
          <circle cx="52" cy="62" r="3" fill="#2A1A16" />
          <circle cx="68" cy="62" r="3" fill="#2A1A16" />
          <circle cx="52.9" cy="61.1" r="1" fill="#FFFFFF" />
          <circle cx="68.9" cy="61.1" r="1" fill="#FFFFFF" />
          <ellipse cx="60" cy="68" rx="3" ry="2.5" fill="#EFB18D" />
          <circle cx="47" cy="70" r="3.6" fill="#F29B86" opacity=".75" />
          <circle cx="73" cy="70" r="3.6" fill="#F29B86" opacity=".75" />
          <path d="M55 74 Q60 78 65 74" fill="none" stroke="#A4513E" stroke-width="1.8" stroke-linecap="round" />
          <path d="M38 45 L52 12 Q58 5 66 9 L88 22 Q94 26 90 31 Q84 36 80 27 L80 45 Z" fill="#D63A2C" />
          <rect x="35" y="42" width="50" height="10" rx="5" fill="#FFF8F0" />
          <circle cx="88" cy="28" r="7" fill="#FFF8F0" />
          <g class="elf-arm elf-arm-l">
            <rect x="32" y="88" width="11" height="30" rx="5.5" fill="#D63A2C" />
            <rect x="32" y="112" width="11" height="6" rx="3" fill="#FFF8F0" />
            <circle cx="37.5" cy="121" r="6" fill="#1E8A5B" />
          </g>
          <!-- Curling corn broom: pale tapered shaft, dark wrapped collar, a narrow
               head with a wide black binding and one red stitched row. Same build as
               Santa's, scaled to the elf's frame; held in the right hand and swung on
               the slap. -->
          <g class="elf-broom">
            <g transform="translate(82.5 121) rotate(30) scale(0.85)">
              <path d="M-2.1 2 L2.1 2 L2.6 -74 L-2.6 -74 Z" fill="#DCC79A" />
              <path d="M0.4 2 L2.1 2 L2.6 -74 L1.2 -74 Z" fill="#EFE2C4" />
              <rect x="-2.7" y="-66" width="5.4" height="3.4" rx="1.7" fill="#E8C33A" />
              <path d="M-6.5 -80 Q-8.2 -92 -8.8 -104 L-9.6 -126 L9.6 -126 L8.8 -104 Q8.2 -92 6.5 -80 Z" fill="#EBC477" stroke="#FFF8F0" stroke-width="2" />
              <g stroke="#D4A94F" stroke-width="1.2" stroke-linecap="round">
                <path d="M-5 -84 L-7.6 -124" /><path d="M-2.5 -84 L-3.8 -125" /><path d="M0 -84 L0 -125" />
                <path d="M2.5 -84 L3.8 -125" /><path d="M5 -84 L7.6 -124" />
              </g>
              <g stroke="#F6DCA6" stroke-width="1" stroke-linecap="round">
                <path d="M-3.8 -84 L-5.8 -124" /><path d="M-1.3 -84 L-1.9 -125" />
                <path d="M1.3 -84 L1.9 -125" /><path d="M3.8 -84 L5.8 -124" />
              </g>
              <path d="M-9.2 -112 L9.2 -112" stroke="#B03A2A" stroke-width="2" stroke-linecap="round" />
              <path d="M-9.5 -92 Q-9.6 -97 -9.5 -102 L9.5 -102 Q9.6 -97 9.5 -92 Z" fill="#22201E" />
              <path d="M-2.9 -70 L2.9 -70 L6.6 -82 L-6.6 -82 Z" fill="#4A2E18" />
              <path d="M-3.6 -73.5 L5.4 -73.5 M-4.6 -77 L6.2 -77" stroke="#6E4726" stroke-width="1.3" />
              <path d="M-9.6 -126 L9.6 -126 L9.2 -122.5 L-9.2 -122.5 Z" fill="#D4A94F" />
              <path d="M-8 -124 L-10.5 -131" stroke="#D4A94F" stroke-width="1.2" stroke-linecap="round" />
              <path d="M8 -124 L10 -130" stroke="#D4A94F" stroke-width="1.1" stroke-linecap="round" />
            </g>
            <circle cx="82.5" cy="121" r="6" fill="#1E8A5B" />
          </g>
        </svg>
        <!-- Santa: same rig as the elf, so every visit kind works for both. The limbs and
             broom are grouped so the walk cycle and the slap can pivot them; the pivots live
             in christmas.css, keyed by data-character. -->
        <svg viewBox="0 0 150 170" id="elf-art-santa" hidden>
          <g class="elf-leg elf-leg-l">
            <rect x="55" y="134" width="15" height="24" rx="7" fill="#B12C21" />
            <rect x="46" y="152" width="28" height="17" rx="9" fill="#2A1A16" />
          </g>
          <g class="elf-leg elf-leg-r">
            <rect x="80" y="134" width="15" height="24" rx="7" fill="#B12C21" />
            <rect x="76" y="152" width="28" height="17" rx="9" fill="#2A1A16" />
          </g>
          <path d="M75 76 C 53 76 45 96 37 116 C 33 134 51 150 75 150 C 99 150 117 134 113 116 C 105 96 97 76 75 76 Z" fill="#D63A2C" />
          <rect x="37" y="137" width="76" height="15" rx="7.5" fill="#FFF8F0" />
          <rect x="37" y="116" width="76" height="13" fill="#2A1A16" />
          <rect x="64" y="112" width="22" height="21" rx="4" fill="#F4B942" />
          <rect x="70" y="118" width="10" height="10" rx="2" fill="#2A1A16" />
          <g class="elf-arm elf-arm-l">
            <line x1="53" y1="88" x2="35" y2="118" stroke="#D63A2C" stroke-width="16" stroke-linecap="round" />
            <circle cx="33" cy="121" r="9" fill="#FFF8F0" />
            <circle cx="32" cy="130" r="8" fill="#B12C21" />
          </g>
          <g class="elf-arm elf-arm-r">
            <line x1="97" y1="88" x2="115" y2="118" stroke="#D63A2C" stroke-width="16" stroke-linecap="round" />
            <circle cx="117" cy="121" r="9" fill="#FFF8F0" />
            <circle cx="118" cy="130" r="8" fill="#B12C21" />
          </g>
          <ellipse cx="75" cy="54" rx="26" ry="25" fill="#F7C9A3" />
          <circle cx="56" cy="59" r="5" fill="#F29B86" opacity=".7" />
          <circle cx="94" cy="59" r="5" fill="#F29B86" opacity=".7" />
          <path d="M49 62 C 42 86 50 106 60 112 C 68 116 82 116 90 112 C 100 106 108 86 101 62 C 94 74 86 76 75 76 C 64 76 56 74 49 62 Z" fill="#F1EBE1" />
          <ellipse cx="67" cy="70" rx="10.5" ry="6" fill="#FFFFFF" transform="rotate(-16 67 70)" />
          <ellipse cx="83" cy="70" rx="10.5" ry="6" fill="#FFFFFF" transform="rotate(16 83 70)" />
          <ellipse cx="75" cy="60" rx="9" ry="7.5" fill="#E8926F" />
          <ellipse cx="72" cy="57.5" rx="2.6" ry="1.9" fill="#F6C3A8" opacity=".85" />
          <circle cx="65" cy="52" r="3.2" fill="#2A1A16" />
          <circle cx="85" cy="52" r="3.2" fill="#2A1A16" />
          <circle cx="66.1" cy="51" r="1.1" fill="#FFFFFF" />
          <circle cx="86.1" cy="51" r="1.1" fill="#FFFFFF" />
          <ellipse cx="65" cy="43" rx="7.5" ry="3.6" fill="#FFFFFF" transform="rotate(-8 65 43)" />
          <ellipse cx="85" cy="43" rx="7.5" ry="3.6" fill="#FFFFFF" transform="rotate(8 85 43)" />
          <path d="M46 28 L58 5 Q64 -1 72 2 L102 13 Q110 17 106 23 Q100 29 96 20 L99 28 Z" fill="#D63A2C" />
          <rect x="44" y="24" width="58" height="12" rx="6" fill="#FFF8F0" />
          <circle cx="104" cy="11" r="8.5" fill="#FFF8F0" />
          <g class="elf-broom">
            <g transform="translate(118 130) rotate(20)">
              <path d="M-2.1 2 L2.1 2 L2.6 -74 L-2.6 -74 Z" fill="#DCC79A" />
              <path d="M0.4 2 L2.1 2 L2.6 -74 L1.2 -74 Z" fill="#EFE2C4" />
              <rect x="-2.7" y="-66" width="5.4" height="3.4" rx="1.7" fill="#E8C33A" />
              <path d="M-6.5 -80 Q-8.2 -92 -8.8 -104 L-9.6 -126 L9.6 -126 L8.8 -104 Q8.2 -92 6.5 -80 Z" fill="#EBC477" stroke="#FFF8F0" stroke-width="2" />
              <g stroke="#D4A94F" stroke-width="1.2" stroke-linecap="round">
                <path d="M-5 -84 L-7.6 -124" /><path d="M-2.5 -84 L-3.8 -125" /><path d="M0 -84 L0 -125" />
                <path d="M2.5 -84 L3.8 -125" /><path d="M5 -84 L7.6 -124" />
              </g>
              <g stroke="#F6DCA6" stroke-width="1" stroke-linecap="round">
                <path d="M-3.8 -84 L-5.8 -124" /><path d="M-1.3 -84 L-1.9 -125" />
                <path d="M1.3 -84 L1.9 -125" /><path d="M3.8 -84 L5.8 -124" />
              </g>
              <path d="M-9.2 -112 L9.2 -112" stroke="#B03A2A" stroke-width="2" stroke-linecap="round" />
              <path d="M-9.5 -92 Q-9.6 -97 -9.5 -102 L9.5 -102 Q9.6 -97 9.5 -92 Z" fill="#22201E" />
              <path d="M-2.9 -70 L2.9 -70 L6.6 -82 L-6.6 -82 Z" fill="#4A2E18" />
              <path d="M-3.6 -73.5 L5.4 -73.5 M-4.6 -77 L6.2 -77" stroke="#6E4726" stroke-width="1.3" />
              <path d="M-9.6 -126 L9.6 -126 L9.2 -122.5 L-9.2 -122.5 Z" fill="#D4A94F" />
              <path d="M-8 -124 L-10.5 -131" stroke="#D4A94F" stroke-width="1.2" stroke-linecap="round" />
              <path d="M8 -124 L10 -130" stroke="#D4A94F" stroke-width="1.1" stroke-linecap="round" />
              <!-- his mitten rides inside the broom group so it stays on the shaft -->
              <circle cx="0" cy="0" r="8" fill="#B12C21" />
            </g>
          </g>
        </svg>
      </div>
      <!-- Snow puff at the point the broom lands; JS bursts it on the impact frame. It
           lives inside .elf-travel so it rides up with the leap instead of staying at
           ground level. -->
      <div class="elf-puff" aria-hidden="true">
        <i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i>
      </div>
    </div>
    <!-- "HURRY HARD!" board, flipped up on the finale only. Outside the run cycle so it
         never mirrors with the walk. -->
    <div class="elf-sign" aria-hidden="true">HURRY HARD!</div>
  </div>

  <!-- One reusable old-fashioned C9 bulb, used by the light string round the END badge
       (see updateEndLights()). Inline SVG so it stays crisp at any kiosk size and works
       offline. The glass is currentColor, so each bulb only needs a --bulb colour; the
       screw base is the same silver on every bulb. Glass and base are separate groups so
       the blink can dim the glass while the socket stays lit. -->
  <svg width="0" height="0" aria-hidden="true" focusable="false" style="position:absolute">
    <defs>
      <linearGradient id="c9-metal" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#f6f6f2"/>
        <stop offset=".22" stop-color="#b9b9b2"/>
        <stop offset=".46" stop-color="#eeeede"/>
        <stop offset=".66" stop-color="#8e8e86"/>
        <stop offset=".84" stop-color="#d9d9d0"/>
        <stop offset="1" stop-color="#a9a9a0"/>
      </linearGradient>
      <linearGradient id="c9-shade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#fff" stop-opacity=".4"/>
        <stop offset=".32" stop-color="#fff" stop-opacity="0"/>
        <stop offset=".74" stop-color="#000" stop-opacity="0"/>
        <stop offset="1" stop-color="#000" stop-opacity=".3"/>
      </linearGradient>
      <radialGradient id="c9-core" cx=".48" cy=".4" r=".55">
        <stop offset="0" stop-color="#fff" stop-opacity=".42"/>
        <stop offset=".55" stop-color="#fff" stop-opacity=".06"/>
        <stop offset="1" stop-color="#fff" stop-opacity="0"/>
      </radialGradient>
      <g id="c9-bulb-glass">
        <path d="M20 2 C10.8 8.4 5 20 5 34 C5 49.5 11 63 20 70.5 C29 63 35 49.5 35 34 C35 20 29.2 8.4 20 2Z" fill="currentColor"/>
        <path d="M20 2 C10.8 8.4 5 20 5 34 C5 49.5 11 63 20 70.5 C29 63 35 49.5 35 34 C35 20 29.2 8.4 20 2Z" fill="url(#c9-shade)"/>
        <ellipse cx="19" cy="31" rx="12" ry="17" fill="url(#c9-core)"/>
        <path d="M14.4 17.4 C11.9 23.4 10.9 30.4 11.1 38.2" stroke="#fff" stroke-width="3.1" stroke-linecap="round" opacity=".46" fill="none"/>
        <path d="M15.8 14.2 C14.7 17.1 13.9 20.1 13.7 23" stroke="#fff" stroke-width="1.5" stroke-linecap="round" opacity=".62" fill="none"/>
        <ellipse cx="26.2" cy="29" rx="1.3" ry="4.6" fill="#fff" opacity=".17"/>
        <ellipse cx="20" cy="62" rx="10" ry="5" fill="#000" opacity=".1"/>
        <path d="M20 2 C10.8 8.4 5 20 5 34 C5 49.5 11 63 20 70.5 C29 63 35 49.5 35 34 C35 20 29.2 8.4 20 2Z" fill="none" stroke="#000" stroke-opacity=".2" stroke-width=".85"/>
      </g>
      <!-- The socket stays lit while the glass blinks, so it is a separate group. -->
      <g id="c9-bulb-base">
        <rect x="12.6" y="67" width="14.8" height="6.6" rx="2.4" fill="#e7e7df"/>
        <rect x="12.6" y="70.4" width="14.8" height="3.2" rx="1.6" fill="#bdbdb4"/>
        <path d="M12 72.5 H28 V83.5 Q28 85 26.5 85 H13.5 Q12 85 12 83.5 Z" fill="url(#c9-metal)"/>
        <path d="M12 74.4 H28 M12 77.1 H28 M12 79.8 H28 M12 82.5 H28" stroke="#6d6d64" stroke-width=".9" opacity=".62"/>
        <path d="M12.6 72.7 H27.4" stroke="#fff" stroke-width=".8" opacity=".6"/>
        <path d="M12 83.9 Q12 85 13.5 85 H26.5 Q28 85 28 83.9 L28 83.3 H12 Z" fill="#b3b3a9"/>
        <rect x="16" y="84.8" width="8" height="2.1" rx="1" fill="#5c5c54"/>
        <rect x="18.2" y="86" width="3.6" height="1.5" rx=".7" fill="#2c2c27"/>
      </g>
    </defs>
  </svg>
  `;
  document.body.insertAdjacentHTML("beforeend", MARKUP);

  // --- Christmas elf --------------------------------------------------------------
  // A cartoon elf wanders across the display every so often and, when the slap setting is
  // on, winds up so his broom lands exactly on a state change: a draw starting, a new END,
  // the running warning beginning, and time's up. Ported from the home dashboard's ambient
  // view (inline SVG + CSS keyframes there, same idea here).
  //
  // Two guards keep him from hitting himself twice: one visit at a time (elfMode), and a
  // cooldown after a slap, so the pre-emptive timer and the phase-change fallback cannot
  // both fire for the same transition.
  //: The slap is a staged sequence: stride in, stop under the digits, leap and swing, land
  //: back in the lane, then walk off — or, at time's up, hold up the sign and dash off.
  //: Each phase is a class with its own CSS animation; these durations must stay in step
  //: with christmas.css.
  const ELF_APPROACH_MS = 2400; // is-approach
  const ELF_JUMP_MS = 1600; // is-jump
  const ELF_CHEER_MS = 2600; // is-cheer
  //: The walk-off (is-depart) is timed from the distance left, at the approach's pace, so
  //: it is set per slap rather than being a constant here. christmas.css keeps 2200ms as
  //: the CSS fallback.
  //: Where the swing lands inside the leap (the elf-jump-swing keyframes in christmas.css).
  const ELF_JUMP_IMPACT = 0.45;
  //: Start the whole sequence this early, so the broom lands on the state change itself.
  const ELF_LEAD_MS = ELF_APPROACH_MS + ELF_JUMP_MS * ELF_JUMP_IMPACT;
  //: A slap noticed too late to stride in starts at the leap, so this is all the warning
  //: the swing needs.
  const ELF_LATE_LEAD_MS = ELF_JUMP_MS * ELF_JUMP_IMPACT;
  const ELF_SLAP_COOLDOWN_MS = 6000;
  const ELF_DEFAULT_FREQUENCY_MINUTES = 8;
  const ELF_EDGES = ["left", "right", "top", "bottom"];

  let elfTimer = null; // next casual wander
  let elfSlapTimer = null; // next pre-emptive slap
  let elfHideTimer = null;
  let elfHitTimer = null;
  let elfPhaseTimers = []; // the pending steps of the slap sequence
  let elfMode = null; // null | "wander" | "slap"
  let elfLastSlapAt = 0;
  let elfPhase = null; // previous display phase, for the late-slap fallback

  function elfEl() {
    return document.getElementById("elf");
  }

  // Kept local so this file has no dependency on app.js helpers: the preview page loads
  // it on its own. Same rule as clampNumber() in app.js — blank/absent keeps the default.
  function elfFrequencySetting(value) {
    if (value === null || value === undefined || value === "") {
      return ELF_DEFAULT_FREQUENCY_MINUTES;
    }
    const minutes = Number(value);
    if (!Number.isFinite(minutes)) return ELF_DEFAULT_FREQUENCY_MINUTES;
    return Math.min(60, Math.max(1, minutes));
  }

  function elfEnabled() {
    if (!window.show_elf) return false;
    // Christmas only by default, so nobody has to remember to switch him off in January.
    if (window.elf_december_only !== false && new Date().getMonth() !== 11) return false;
    return true;
  }

  // Defaults to on: a config written before this setting existed should still slap.
  function elfSlapsOn() {
    return window.elf_slaps !== false;
  }

  function elfReducedMotion() {
    return (
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  }

  function elfFrequencyMs() {
    const minutes = Number(window.elf_frequency_minutes);
    const safe =
      Number.isFinite(minutes) && minutes >= 1 && minutes <= 60
        ? minutes
        : ELF_DEFAULT_FREQUENCY_MINUTES;
    return safe * 60000;
  }

  // The state the elf reacts to. render() has already applied the body classes, so the
  // warning/critical phase and the END badge are part of the key. END 1 is never shown, so
  // it does not appear here either.
  function phaseKey() {
    const end = currentEnd();
    return [
      timerState.status,
      document.body.classList.contains("warning") ? 1 : 0,
      end ? end.number : 0,
    ].join("|");
  }

  function triggerBetween(previous, next) {
    const [prevStatus, prevWarning, prevEnd] = previous.split("|");
    const [status, warning, end] = next.split("|");
    if (prevStatus === "pre_draw" && status === "running") return "start";
    if (prevStatus === "running" && status === "complete") return "time-up";
    if (
      prevStatus === "running" &&
      status === "running" &&
      prevWarning === "0" &&
      warning === "1"
    ) {
      return "warning";
    }
    if (Number(end) > Number(prevEnd) && Number(end) >= 2) return "end";
    return null;
  }

  // When the END badge next flips, or null when it will not (counter off, feature off,
  // or already inside the warning window where the badge is hidden).
  function nextEndBoundary(now) {
    if (!window.show_end_number || timerState.status !== "running") return null;
    if (!timerState.drawStartMs || !timerState.endMinutes) return null;

    const endMs = timerState.endMinutes * 60000;
    const elapsed = now - timerState.drawStartMs;
    if (elapsed < 0) return null;

    const index = Math.floor(elapsed / endMs) + 1; // the end that starts at this boundary
    let boundary = timerState.drawStartMs + index * endMs;
    if (boundary <= now) boundary += endMs;

    const number = Math.round((boundary - timerState.drawStartMs) / endMs) + 1;
    if (number < 2 || number > MAX_ENDS) return null;

    const warningMs = (Number(window["running_warning_threshold"]) || 900) * 1000;
    if (timerState.targetTimestamp && boundary > timerState.targetTimestamp - warningMs) {
      return null;
    }
    return boundary;
  }

  // The next moment worth slapping for, as { at, kind }, or null. `kind` decides what he
  // aims at: "end" leaps to the END badge above the countdown, everything else at the
  // digits, and "time-up" adds the HURRY HARD sign.
  function nextSlapMoment() {
    if (!elfSlapsOn()) return null;
    const now = Date.now();
    const target = timerState.targetTimestamp;
    const warningMs = (Number(window["running_warning_threshold"]) || 900) * 1000;
    const moments = [];
    const push = (at, kind) => {
      if (at && at > now) moments.push({ at, kind });
    };

    if (timerState.status === "pre_draw") {
      push(target, "start"); // the draw starts
    }
    if (timerState.status === "running") {
      if (warningMs > 0) push(target - warningMs, "warning");
      push(target, "time-up");
      push(nextEndBoundary(now), "end");
    }

    if (!moments.length) return null;
    return moments.reduce((earliest, moment) => (moment.at < earliest.at ? moment : earliest));
  }

  function slapSoon(ms) {
    const moment = nextSlapMoment();
    return moment !== null && moment.at - Date.now() <= ms;
  }

  function scheduleSlap() {
    clearTimeout(elfSlapTimer);
    elfSlapTimer = null;
    if (!elfEnabled() || elfReducedMotion() || elfMode === "slap") return;

    const moment = nextSlapMoment();
    if (moment === null) return;
    // Starting LEAD ms early is what puts the broom on the transition itself. If the page
    // woke up too late for that, slap immediately (and late) rather than not at all.
    const startIn = moment.at - ELF_LEAD_MS - Date.now();
    elfSlapTimer = setTimeout(function () {
      elfSlapTimer = null;
      slapScreen(startIn < 0, moment.kind);
    }, Math.max(0, startIn));
  }

  function scheduleWander() {
    clearTimeout(elfTimer);
    elfTimer = null;
    if (!elfEnabled() || elfReducedMotion()) return;

    // Roughly the configured gap, jittered so he does not feel like a metronome.
    const delay = Math.max(20000, elfFrequencyMs() * (0.7 + Math.random() * 0.8));
    elfTimer = setTimeout(function () {
      elfTimer = null;
      // Never start a wander that a slap is about to interrupt.
      if (elfMode === null && !slapSoon(ELF_LEAD_MS + 6000)) showElf();
      scheduleWander();
    }, delay);
  }

  // One character per visit, picked at random: the elf or Santa. Both share the rig
  // (.elf-travel / .elf-bob / the limb and broom classes), so every visit kind — run,
  // peek, wave, slap, finale — works for either without special cases.
  let forcedCharacter = null; // set by christmas-preview.html, so a clip can name who comes out

  function pickCharacter() {
    const santa = forcedCharacter ? forcedCharacter === "santa" : Math.random() < 0.5;
    forcedCharacter = null;
    const el = elfEl();
    if (el) el.dataset.character = santa ? "santa" : "elf";
    // `hidden` is not a reflected property on SVG elements, so this has to be the
    // attribute (assigning .hidden would only set an expando and change nothing).
    const elfArt = document.getElementById("elf-art-elf");
    const santaArt = document.getElementById("elf-art-santa");
    if (elfArt) elfArt.toggleAttribute("hidden", santa);
    if (santaArt) santaArt.toggleAttribute("hidden", !santa);
  }

  function elfSpot(edge, elfW, elfH) {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const margin = 40;
    if (edge === "left" || edge === "right") {
      return {
        x: edge === "left" ? 0 : width - elfW,
        y: margin + Math.random() * Math.max(0, height - elfH - margin * 2),
      };
    }
    return {
      y: edge === "top" ? 0 : height - elfH,
      x: margin + Math.random() * Math.max(0, width - elfW - margin * 2),
    };
  }

  function placeElf(el, x, y) {
    el.style.setProperty("--elf-x", `${Math.round(x)}px`);
    el.style.setProperty("--elf-y", `${Math.round(y)}px`);
  }

  // A casual visit: run across (bottom lane, or now and then across the middle) or lean in
  // from an edge. He is allowed anywhere, but a run keeps his boots on a lane so he does not
  // hover over the countdown for the whole crossing.
  function showElf(forced) {
    const el = elfEl();
    if (!el || elfMode !== null || !elfEnabled() || elfReducedMotion()) return;

    pickCharacter();

    const elfW = el.offsetWidth || 160;
    const elfH = el.offsetHeight || 230;
    const running = forced && forced.running != null ? forced.running : Math.random() < 0.72;
    const fromLeft = forced && forced.fromLeft != null ? forced.fromLeft : Math.random() < 0.5;
    const edge =
      forced && forced.edge
        ? forced.edge
        : running
          ? fromLeft
            ? "left"
            : "right"
          : ELF_EDGES[Math.floor(Math.random() * ELF_EDGES.length)];

    let x = 0;
    let y = 0;
    if (running) {
      // Walking always happens along the bottom edge, whether he is crossing or slapping.
      y = window.innerHeight - elfH;
    } else {
      const spot = elfSpot(edge, elfW, elfH);
      x = spot.x;
      y = spot.y;
    }
    placeElf(el, x, y);

    el.className = "elf"; // reset first so the animation restarts from the beginning
    void el.offsetWidth;
    // A right-to-left crossing mirrors the sprite so the leading arm and leg swap sides.
    const mirror = running && !fromLeft;
    el.className =
      `elf is-on ${running ? "is-running is-walking" : "is-peeking is-waving"} from-${edge}` +
      (mirror ? " is-mirrored" : "");
    elfMode = "wander";

    clearTimeout(elfHideTimer);
    elfHideTimer = setTimeout(
      function () {
        el.className = "elf";
        elfMode = null;
        scheduleWander();
      },
      running ? 7400 : 4800
    );
  }

  // He strides in along the bottom lane, stops under his target, leaps and swings the
  // broom, lands back in the lane, and carries on walking off. At time's up (the `finale`)
  // he holds up the HURRY HARD sign instead of walking straight off, then dashes away.
  //
  // The phases are separate classes rather than one long keyframe so the walk cycle can
  // stop for the leap and start again when he lands: CSS cannot pause a looping animation
  // part-way through a single timeline.
  function clearElfPhases() {
    elfPhaseTimers.forEach(clearTimeout);
    elfPhaseTimers = [];
  }

  function elfAfter(ms, step) {
    elfPhaseTimers.push(setTimeout(step, ms));
  }

  function slapScreen(late, kind) {
    const el = elfEl();
    if (!el || !elfEnabled() || elfReducedMotion()) return;
    if (elfMode === "slap") return;

    const now = Date.now();
    if (now - elfLastSlapAt < ELF_SLAP_COOLDOWN_MS) return;
    elfLastSlapAt = now;
    // A slap starting from idle gets its own character; a slap that interrupts a wander
    // keeps whoever is already out, so the art never swaps mid-visit.
    if (elfMode === null) pickCharacter();

    clearTimeout(elfHideTimer);
    clearTimeout(elfHitTimer);
    clearElfPhases();
    elfMode = "slap";

    const finale = kind === "time-up";
    const elfW = el.offsetWidth || 160;
    const elfH = el.offsetHeight || 230;
    // His mark: the bottom lane, just left of centre, so the leap crosses the display.
    const x = Math.max(0, Math.min(window.innerWidth - elfW, window.innerWidth / 2 - elfW * 0.85));
    const y = Math.max(0, window.innerHeight - elfH);
    placeElf(el, x, y);

    // How high to leap. The broom head sits at ~45% of his height and a little past his
    // right edge, so aiming that point at the target puts the swing on it: the END badge
    // lives above the countdown, so that jump is a good deal higher than a normal one.
    const aim = document.getElementById(kind === "end" ? "label" : "timer");
    const aimRect = aim ? aim.getBoundingClientRect() : null;
    const targetY = aimRect ? aimRect.top + aimRect.height / 2 : window.innerHeight / 2;
    const lift = Math.max(
      0,
      Math.min(
        y + elfH * 0.45 - targetY,
        y + elfH * 0.45 - 16 // never let him leave the top of the screen
      )
    );
    el.style.setProperty("--elf-lift", `${Math.round(lift)}px`);

    // Walk off at the pace he walked in, over whatever distance is left. He walked in from
    // off the left edge, so that distance is his mark plus his own width (the CSS starts
    // the approach one sprite-width outside the screen).
    const approachPx = x + elfW;
    const departPx = window.innerWidth - x + 60;
    const departMs = Math.min(4000, Math.round((ELF_APPROACH_MS * departPx) / Math.max(1, approachPx)));
    el.style.setProperty("--elf-depart-ms", `${departMs}ms`);

    const base = "elf is-on is-slapping" + (finale ? " is-finale" : "");
    el.className = "elf"; // reset first so the first phase starts from the beginning
    void el.offsetWidth;

    // A slap noticed too late to stride in lands straight in the leap instead.
    el.className = late ? `${base} is-jump` : `${base} is-approach is-walking`;

    const jumpAt = late ? 0 : ELF_APPROACH_MS;
    if (!late) {
      elfAfter(jumpAt, function () {
        el.className = `${base} is-jump`; // stop walking: he is airborne
      });
    }
    elfAfter(jumpAt + ELF_JUMP_MS * ELF_JUMP_IMPACT, function () {
      shakeScreen(kind);
    });
    elfAfter(jumpAt + ELF_JUMP_MS, function () {
      el.className = `${base} ${finale ? "is-cheer" : "is-depart is-walking"}`;
    });
    elfAfter(jumpAt + ELF_JUMP_MS + (finale ? ELF_CHEER_MS : departMs), function () {
      el.className = "elf";
      elfMode = null;
      scheduleWander();
    });
  }

  // The screen takes the hit: digits, label and message shudder together on one keyframe,
  // and a snow puff bursts where the broom landed. An END hit also gets the stronger
  // .elf-hit-end class, which only shakes the END badge and the clock.
  function shakeScreen(kind) {
    document.body.classList.remove("elf-hit", "elf-hit-end");
    void document.body.offsetWidth; // restart a shudder that is already running
    document.body.classList.add("elf-hit");
    if (kind === "end") document.body.classList.add("elf-hit-end");

    const el = elfEl();
    if (el) {
      el.classList.remove("is-puff");
      void el.offsetWidth;
      el.classList.add("is-puff");
    }

    clearTimeout(elfHitTimer);
    elfHitTimer = setTimeout(function () {
      elfHitTimer = null;
      document.body.classList.remove("elf-hit", "elf-hit-end");
      if (el) el.classList.remove("is-puff");
    }, 1000);
  }

  // Called from render(): compare the phase with the last one and re-arm the slap timer.
  // The timer is re-armed every second because tick() is what advances the countdown, so
  // the remaining time to the next transition keeps changing.
  function trackElfPhase() {
    if (!elfEnabled() || elfReducedMotion()) {
      elfPhase = null;
      return;
    }

    const next = phaseKey();
    const previous = elfPhase;
    elfPhase = next;

    const trigger =
      previous !== null && previous !== next && elfSlapsOn()
        ? triggerBetween(previous, next)
        : null;
    if (trigger) {
      // The scheduled slap normally covers this; reaching here means the page was asleep or
      // the tick landed late. The cooldown keeps a normal transition from slapping twice.
      slapScreen(true, trigger);
    }
    scheduleSlap();
  }

  function hideElf() {
    clearTimeout(elfHideTimer);
    clearTimeout(elfHitTimer);
    clearElfPhases();
    elfHideTimer = null;
    elfHitTimer = null;
    elfMode = null;
    elfPhase = null;
    const el = elfEl();
    if (el) el.className = "elf";
    document.body.classList.remove("elf-hit", "elf-hit-end");
  }

  // Re-read the settings: start or stop everything the elf does.
  function syncElf() {
    clearTimeout(elfTimer);
    clearTimeout(elfSlapTimer);
    elfTimer = null;
    elfSlapTimer = null;

    if (!elfEnabled() || elfReducedMotion()) {
      hideElf();
      return;
    }
    scheduleWander();
    scheduleSlap();
  }

  // --- Snow ----------------------------------------------------------------------
  // Falls only while no draw is being timed (idle, waiting for the next draw, or the
  // 10-minute run-up to one), as part of Christmas mode. Thirty flakes in three depth
  // layers; they are built once here so the count and the stagger live in one place
  // rather than in thirty CSS rules.
  const SNOW_FLAKES = 30;

  function buildSnow() {
    const host = document.getElementById("snow");
    if (!host || host.childElementCount) return;

    const step = 100 / SNOW_FLAKES;
    for (let i = 0; i < SNOW_FLAKES; i++) {
      const flake = document.createElement("span");
      flake.className = "flake";
      // Spread them across the width, then jitter inside each slot so no two line up.
      flake.style.left = `${(i * step + Math.random() * step).toFixed(2)}%`;
      // Stagger the fall and the sway so they do not all drop in a wave.
      flake.style.setProperty("--start", (0.04 + Math.random() * 0.96).toFixed(3));
      host.appendChild(flake);
    }
  }

  function snowOn() {
    // Quiet states only: no snow over a running countdown or the "time's up" window.
    const quiet = ["idle", "waiting", "pre_draw"];
    return elfEnabled() && !elfReducedMotion() && quiet.includes(timerState.status);
  }

  function updateSnow() {
    const host = document.getElementById("snow");
    if (host) host.classList.toggle("is-on", snowOn());
  }

  // Snowflakes are built once; the class toggle in updateSnow() shows and hides them.
  buildSnow();

  // --- END badge light string ---------------------------------------------------
  // 22 old-fashioned C9 bulbs round the end badge, part of Christmas mode like the elf
  // and the snow. The bulb is centred on the badge border: glass outside, screw base
  // inside, so a big bulb still stays clear of the countdown (the base lands on the
  // badge's horizontal padding). Sizes live in christmas.css; keep the two in step.
  const SVG_NS = "http://www.w3.org/2000/svg";
  // The classic five-colour mix from an old C9 set.
  const END_BULB_COLORS = ["#ef2a1e", "#ffa51f", "#2bb43f", "#2f6be0", "#fff6e0"];
  // Clockwise round the badge, so adjacent bulbs always differ in colour. [x, y,
  // rotation] — rotation 0 points the glass up. The blink timing itself is random per
  // bulb (see buildEndLights), so the dark beats do not chase round this order.
  const END_BULB_ANCHORS = [
    ["2%", "6%", -45],
    ["12%", "0%", 0],
    ["27%", "0%", 0],
    ["42%", "0%", 0],
    ["58%", "0%", 0],
    ["73%", "0%", 0],
    ["88%", "0%", 0],
    ["98%", "6%", 45],
    ["100%", "22%", 90],
    ["100%", "50%", 90],
    ["100%", "78%", 90],
    ["98%", "94%", 135],
    ["88%", "100%", 180],
    ["73%", "100%", 180],
    ["58%", "100%", 180],
    ["42%", "100%", 180],
    ["27%", "100%", 180],
    ["12%", "100%", 180],
    ["2%", "94%", -135],
    ["0%", "78%", -90],
    ["0%", "50%", -90],
    ["0%", "22%", -90],
  ];

  // The blink runs on a low-rate timer instead of a CSS animation: a CSS animation is
  // evaluated every display frame even when steps(1, end) only changes the value twice
  // per period, so it keeps the compositor/main thread repainting 22 SVG bulbs
  // continuously. Toggling .is-dim on a 3 fps tick only invalidates anything when a
  // bulb actually changes state (measured ~6–10× cheaper, essentially free next to the
  // steady string). One tick per 2–4 s period is dark, like an old flasher bulb.
  const END_BLINK_FPS = 3;
  const END_BLINK_TICK_MS = Math.round(1000 / END_BLINK_FPS);
  const END_BLINK_PERIODS = [6, 7, 8, 9, 10, 11, 12]; // ticks at 3 fps: 2–4 s
  let endBlinkTimer = null;
  let endBlinkTick = 0;

  // One [period, offset] pair per bulb, drawn without repeats from the 63 possible
  // combinations (shuffled per badge build), so the dark beats scatter round the border.
  function blinkSchedule(count) {
    const combos = [];
    END_BLINK_PERIODS.forEach(function (period) {
      for (let offset = 0; offset < period; offset++) combos.push([period, offset]);
    });
    for (let i = combos.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const swap = combos[i];
      combos[i] = combos[j];
      combos[j] = swap;
    }
    return combos.slice(0, count);
  }

  function buildEndLights() {
    const lights = document.createElement("span");
    lights.className = "end-lights";
    lights.setAttribute("aria-hidden", "true");
    lights.dataset.fps = String(END_BLINK_FPS);
    const schedule = blinkSchedule(END_BULB_ANCHORS.length);
    END_BULB_ANCHORS.forEach(function (anchor, i) {
      const bulb = document.createElementNS(SVG_NS, "svg");
      bulb.setAttribute("class", "bulb");
      bulb.setAttribute("viewBox", "0 0 40 88");
      bulb.setAttribute("aria-hidden", "true");
      bulb.style.setProperty("--x", anchor[0]);
      bulb.style.setProperty("--y", anchor[1]);
      bulb.style.setProperty("--rot", anchor[2] + "deg");
      bulb.style.setProperty("--bulb", END_BULB_COLORS[i % END_BULB_COLORS.length]);
      // Two references: the blink dims the glass only, leaving the screw base lit.
      const glass = document.createElementNS(SVG_NS, "use");
      glass.setAttribute("class", "c9-glass");
      glass.setAttribute("href", "#c9-bulb-glass");
      glass.dataset.blinkPeriod = String(schedule[i][0]);
      glass.dataset.blinkOffset = String(schedule[i][1]);
      const base = document.createElementNS(SVG_NS, "use");
      base.setAttribute("class", "c9-base");
      base.setAttribute("href", "#c9-bulb-base");
      bulb.appendChild(glass);
      bulb.appendChild(base);
      lights.appendChild(bulb);
    });
    return lights;
  }

  function applyEndLightBlink(tick) {
    const glasses = document.querySelectorAll("#label .end-lights .c9-glass");
    if (!glasses.length) {
      stopEndLightBlink();
      return;
    }
    // Respect reduced motion even if the media query changes after the badge appeared;
    // the CSS media rule also forces the glass steady before the next tick.
    const steady = elfReducedMotion();
    glasses.forEach(function (glass) {
      const period = Number(glass.dataset.blinkPeriod) || 9;
      const offset = Number(glass.dataset.blinkOffset) || 0;
      const dim = !steady && (tick + offset) % period === 0;
      if (glass.classList.contains("is-dim") !== dim) {
        glass.classList.toggle("is-dim", dim);
      }
    });
  }

  function stopEndLightBlink() {
    if (endBlinkTimer !== null) {
      clearInterval(endBlinkTimer);
      endBlinkTimer = null;
    }
  }

  function startEndLightBlink() {
    stopEndLightBlink();
    endBlinkTick = 0;
    applyEndLightBlink(endBlinkTick);
    endBlinkTimer = setInterval(function () {
      endBlinkTick += 1;
      applyEndLightBlink(endBlinkTick);
    }, END_BLINK_TICK_MS);
  }

  // Called from onConfig() and render(). The string exists only while Christmas mode is
  // on and the kiosk is showing an END badge; app.js reuses that badge node, so the
  // bulbs (and their blink) survive the once-a-second render.
  function updateEndLights() {
    const badge = document.querySelector("#label .end-badge");
    const existing = badge && badge.querySelector(".end-lights");
    if (!badge || !elfEnabled()) {
      if (existing) existing.remove();
      if (badge) badge.classList.remove("has-lights");
      stopEndLightBlink();
      return;
    }
    if (existing) return;
    badge.appendChild(buildEndLights());
    badge.classList.add("has-lights");
    startEndLightBlink();
  }

  // --- Hooks called by app.js -------------------------------------------------
  function onConfig(config) {
    // Christmas elf. Off unless the setting says so, like the end counter. The visit
    // frequency is clamped here as well, so a hand-edited config cannot schedule a visit
    // every millisecond. `slaps` defaults to on for configs written before it existed.
    window.show_elf = Boolean(config.show_elf)
    window.elf_slaps = config.elf_slaps !== 0
    window.elf_december_only = config.elf_december_only !== 0
    window.elf_frequency_minutes = elfFrequencySetting(config.elf_frequency_minutes)
    syncElf()
    updateEndLights()
  }

  function onRender() {
    trackElfPhase();
    updateSnow();
    updateEndLights();
  }

  window.ChristmasMode = {
    onConfig: onConfig,
    render: onRender,
    // Used by christmas-preview.html to replay one animation at a time.
    demo: {
      character: function (name) {
        forcedCharacter = name;
      },
      show: showElf,
      slap: slapScreen,
      busy: function () {
        return elfMode !== null;
      },
    },
  };
})();
