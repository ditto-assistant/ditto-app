// Floating Ditto Pixel avatar view for Ditto Desktop Live Mode.
// Renders the exact same holographic SVG Pixel companion, 35 emotions, 7 head
// shapes, and physical micro-animations as web/mobile PixelCompanion, wrapped
// in a transparent click-through floating shell with unified live controls.

import {
  COMPANION_HEAD_SHAPES,
  computePixelRenderVals,
  defaultMotionForMood,
  liveMoodForState,
} from "./pixel-engine.js";

const LEVEL_STATES = new Set(["listening", "speaking"]);
const LEVEL_TICK_MS = 66;
const LEVEL_STEP = 0.05;
const GAZE_MIN_INTERVAL_MS = 66;
const GAZE_STEP_DEG = 2;
const DEFAULT_TINT = "#5CE1E6";
const DEFAULT_RIM = "#B9F6F8";
const DEFAULT_CORE = "#0B2236";

const LABELS = {
  connecting: "Connecting...",
  reconnecting: "Reconnecting...",
  listening: "Listening...",
  thinking: "Thinking...",
  tool_calling: "Thinking...",
  speaking: "Speaking...",
  acting: "Working on your computer",
  resume_unavailable: "Connection lost",
  error: "Something went wrong",
  idle: "Live mode",
};

const MIC_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>';
const MIC_OFF_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><line x1="2" x2="22" y1="2" y2="22"/><path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2"/><path d="M5 10v2a7 7 0 0 0 12 5"/><path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12"/><line x1="12" x2="12" y1="19" y2="22"/></svg>';
const MONITOR_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/></svg>';
const CAMERA_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>';
const CAMERA_OFF_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><line x1="2" x2="22" y1="2" y2="22"/><path d="M7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16"/><path d="M9.5 4h5L17 7h3a2 2 0 0 1 2 2v7.5"/><path d="M14.121 15.121A3 3 0 1 1 9.88 10.88"/></svg>';
const FOCUS_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>';
const RESTART_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>';
const END_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91"/><line x1="22" x2="2" y1="2" y2="22"/></svg>';

let nextUid = 0;

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function safeColor(value, fallback) {
  return typeof value === "string" && /^#[0-9a-fA-F]{3,8}$/.test(value.trim())
    ? value.trim()
    : fallback;
}

export function formatElapsed(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}

/**
 * Whether the controls stay visible without the pointer over Pixel. During a
 * call this window holds the only Computer Use button: the app hides its own
 * controls, and Ditto tells people to use the button. So it must show before
 * Computer Use is on, not only after (FB-167).
 */
export function controlsPinned(snapshot) {
  const state = snapshot.state;
  return Boolean(
    snapshot.muted ||
      snapshot.computerUseActive ||
      (snapshot.computerUseAvailable && state !== "idle") ||
      state === "acting" ||
      state === "error" ||
      state === "resume_unavailable" ||
      snapshot.pendingApproval,
  );
}

function bookImageHref() {
  try {
    return new URL("./openbook.png", import.meta.url).href;
  } catch {
    return "./client/openbook.png";
  }
}

export function buildPixelSvgMarkup(vals, { shape = "round", rimColor = DEFAULT_RIM, coreColor = DEFAULT_CORE } = {}) {
  const head = COMPANION_HEAD_SHAPES[shape] ?? COMPANION_HEAD_SHAPES.round;
  const uid = esc(vals.uid);
  const tint = esc(vals.tint);
  const rim = esc(rimColor);
  const core = esc(coreColor);
  const mouth = esc(vals.mouth);
  const fillId = esc(vals.fillId);
  const rimId = esc(vals.rimId);

  const fxFaceMarkup = vals.fxFace
    .map(
      (p) =>
        `<g class="${esc(p.cls)}" style="animation-delay:${esc(p.delay)}"><path d="${esc(p.d)}" transform="${esc(p.tf)}" fill="${esc(p.fill)}" stroke="${esc(p.edge)}" stroke-width="${esc(p.sw)}" stroke-linecap="round" stroke-linejoin="round" filter="url(#${uid}-glow)"/></g>`,
    )
    .join("");

  const bitsMarkup = vals.bits
    .map(
      (b) =>
        `<g transform="${esc(b.tf)}"><g class="${esc(b.cls)}" style="animation-duration:${esc(b.dur)};animation-delay:${esc(b.delay)}"><rect transform="${esc(b.un)}" x="${esc(b.o)}" y="${esc(b.o)}" width="${esc(b.s)}" height="${esc(b.s)}" fill="${esc(b.fill)}"/></g></g>`,
    )
    .join("");

  const bookMarkup = vals.bookOn
    ? `<image href="${esc(vals.f.bookImg)}" x="13.2" y="33.1" width="92" height="92"/><g class="pxhand"><path d="${esc(vals.bookHands)}" fill="url(#${fillId})" stroke="${tint}" stroke-width="2" filter="url(#${uid}-glow)"/><path d="${esc(vals.bookShine)}" fill="#FFFFFF" opacity="0.45"/></g>`
    : "";

  const mathBitsMarkup = vals.mathBits
    .map(
      (m) =>
        `<g class="pxmath" style="--dx:${esc(m.dx)}px;--dy:${esc(m.dy)}px;--o:${esc(m.o)};animation-duration:${esc(m.dur)}s;animation-delay:${esc(m.delay)}s"><image href="${esc(m.src)}" x="${esc(m.ix)}" y="${esc(m.iy)}" width="${esc(m.iw)}" height="${esc(m.ih)}" transform="rotate(${esc(m.rot)} ${esc(m.x)} ${esc(m.y)})" filter="url(#${uid}-glow)"/></g>`,
    )
    .join("");

  const mathLinesMarkup = vals.mathLines
    .map(
      (m) =>
        `<g class="pxmath" style="--dx:${esc(m.dx)}px;--dy:${esc(m.dy)}px;--o:${esc(m.o)};animation-duration:${esc(m.dur)}s;animation-delay:${esc(m.delay)}s"><path d="${esc(m.d)}" stroke="${esc(m.fill)}" stroke-width="0.9" fill="none" stroke-linecap="round" stroke-dasharray="${esc(m.dash)}" filter="url(#${uid}-glow)"/></g>`,
    )
    .join("");

  const fxFloatMarkup = vals.fxFloat
    .map(
      (p) =>
        `<g class="${esc(p.cls)}" style="animation-delay:${esc(p.delay)}"><path d="${esc(p.d)}" transform="${esc(p.tf)}" fill="${esc(p.fill)}" stroke="${esc(p.edge)}" stroke-width="${esc(p.sw)}" stroke-linecap="round" stroke-linejoin="round" filter="url(#${uid}-glow)"/></g>`,
    )
    .join("");

  return `<svg id="${uid}" class="pixel-companion-svg" viewBox="0 0 124 132" width="${esc(vals.w)}" height="${esc(vals.h)}" role="img" aria-label="${esc(vals.label)}" style="display:block;overflow:visible">
    <defs>
      <filter id="${uid}-glow" x="-50%" y="-50%" width="200%" height="200%">
        <feGaussianBlur stdDeviation="2" result="b"/>
        <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
      </filter>
      <radialGradient id="${fillId}" cx="50%" cy="50%" r="72%">
        <stop offset="0" stop-color="${tint}" stop-opacity="0.6"/>
        <stop offset="0.45" stop-color="${tint}" stop-opacity="0.5"/>
        <stop offset="0.78" stop-color="${core}" stop-opacity="0.73"/>
        <stop offset="1" stop-color="${core}" stop-opacity="0.82"/>
      </radialGradient>
      <radialGradient id="${rimId}" cx="50%" cy="50%" r="50%">
        <stop offset="0" stop-color="${tint}" stop-opacity="0"/>
        <stop offset="0.7" stop-color="${tint}" stop-opacity="0"/>
        <stop offset="0.9" stop-color="${tint}" stop-opacity="0.3"/>
        <stop offset="1" stop-color="#E8FEFF" stop-opacity="0.6"/>
      </radialGradient>
      <linearGradient id="${uid}-cloud-fade" x1="0" y1="1" x2="0" y2="0">
        <stop offset="0" stop-color="#EEF2FF" stop-opacity="0.95"/>
        <stop offset="0.45" stop-color="#EEF2FF" stop-opacity="0.45"/>
        <stop offset="0.8" stop-color="#EEF2FF" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="${uid}-cloud-fill" x1="0" y1="1" x2="0" y2="0">
        <stop offset="0" stop-color="#EEF2FF" stop-opacity="0.28"/>
        <stop offset="0.6" stop-color="#EEF2FF" stop-opacity="0"/>
      </linearGradient>
      <clipPath id="${uid}-clip"><path d="${head.outer}"/></clipPath>
    </defs>
    <g class="pxbob" style="animation-delay:${esc(vals.animDelay)}">
      <g class="pxflick">
        ${head.extras ? `<path d="${head.extras}" fill="url(#${fillId})"/>` : ""}
        <path d="${head.outer}" fill="url(#${fillId})"/>
        <path clip-path="url(#${uid}-clip)" d="${esc(vals.gridBack)}" stroke="#FFFFFF" stroke-opacity="0.035" stroke-width="0.7" fill="none"/>
        <path clip-path="url(#${uid}-clip)" d="${esc(vals.gridFront)}" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="0.8" fill="none"/>
        <path d="${head.outer}" fill="url(#${rimId})"/>
        <path d="${head.outer}" stroke="${tint}" stroke-width="2.4" stroke-linejoin="round" fill="none" filter="url(#${uid}-glow)"/>
        <path d="${head.inner}" stroke="#E8FEFF" stroke-width="0.8" stroke-opacity="0.7" stroke-linejoin="round" fill="none"/>
        <path d="${esc(vals.f.cheeks)}" fill="${mouth}" opacity="0.35"/>
        <g filter="url(#${uid}-glow)" fill="none" stroke-linecap="round" stroke-linejoin="round">
          <g class="${esc(vals.f.browAnim)}"><path d="${esc(vals.f.brows)}" stroke="${rim}" stroke-width="${esc(vals.browWidth)}" stroke-opacity="${esc(vals.browOpacity)}"/></g>
          <g class="${esc(vals.f.eyeAnim)}">
            <g class="${esc(vals.eyeCls)}" style="animation-delay:${esc(vals.animDelay)}">
              <path d="${esc(vals.f.eyesFill)}" stroke="#FFFFFF" stroke-width="2.4"/>
            </g>
            <path class="${esc(vals.shutCls)}" style="animation-delay:${esc(vals.animDelay)}" d="${esc(vals.f.eyesShut)}" stroke="#FFFFFF" stroke-width="2.4"/>
            <path d="${esc(vals.f.eyesStroke)}" stroke="#FFFFFF" stroke-width="2.6"/>
          </g>
          <path d="${esc(vals.f.bags)}" stroke="#B9F6F8" stroke-width="1.6" stroke-opacity="0.5"/>
          <path d="${esc(vals.f.mouthStroke)}" stroke="${mouth}" stroke-width="2.6" transform="translate(0 5)"/>
          <path d="${esc(vals.f.mouthFill)}" stroke="${mouth}" stroke-width="2.4" transform="translate(0 5)"/>
        </g>
        ${bookMarkup}
        <g class="pxpop" style="animation-delay:0.7s" display="${esc(vals.cloudDisp)}">
          <g class="pxcloud">
            <path transform="translate(4 -6)" d="M104 8q-5 0-5-5t5-5q0-7 7-7q2-6 9-5q7 1 8 7q5 1 5 6t-5 5q-2 4-7 3q-3 3-8 1q-4 3-9 0z" fill="url(#${uid}-cloud-fill)" stroke="url(#${uid}-cloud-fade)" stroke-width="1.8" filter="url(#${uid}-glow)"/>
          </g>
        </g>
        ${fxFaceMarkup}
        ${bitsMarkup}
      </g>
    </g>
    ${mathBitsMarkup}
    ${mathLinesMarkup}
    <g class="pxbobfx" style="animation-delay:${esc(vals.fxDelay)}">${fxFloatMarkup}</g>
  </svg>`;
}

export function createPixelView({
  root,
  levels,
  embedded = false,
  size = 112,
  onMute = () => {},
  onStop = () => {},
  onRestart = () => {},
  onToggleComputer = () => {},
  onToggleCamera = () => {},
  onFocusApp = () => {},
  onApproval = () => {},
  onInteractive = () => {},
}) {
  const uid = `dpx-${++nextUid}`;
  const el = document.createElement("div");
  el.className = embedded ? "ditto-pixel-live is-embedded" : "ditto-pixel-live";
  el.dataset.state = "idle";
  el.dataset.mood = "warm";
  el.innerHTML = `
    <div class="ditto-pixel-card aura-hit" hidden>
      <div class="ditto-pixel-approval" hidden>
        <div class="ditto-pixel-approval-title"></div>
        <div class="ditto-pixel-approval-summary"></div>
        <div class="ditto-pixel-approval-actions">
          <button type="button" class="ditto-pixel-approve-btn is-primary">Approve</button>
          <button type="button" class="ditto-pixel-decline-btn">Decline</button>
        </div>
      </div>
      <div class="ditto-pixel-status-wrap">
        <div class="ditto-pixel-status-row">
          <span class="ditto-pixel-dot" aria-hidden="true"></span>
          <span class="ditto-pixel-status" role="status" aria-live="polite"></span>
          <span class="ditto-pixel-screen-badge" title="Seeing your screen — click Computer Use to turn off" hidden>Screen</span>
          <button type="button" class="ditto-pixel-agent" hidden></button>
          <span class="ditto-pixel-timer" hidden></span>
        </div>
        <p class="ditto-pixel-caption" hidden></p>
      </div>
    </div>
    <div class="ditto-pixel-stage aura-hit" data-drag-handle="true">
      <div class="ditto-pixel-halo" aria-hidden="true"></div>
      <div class="ditto-pixel-ring" aria-hidden="true"></div>
      <div class="ditto-pixel-fx">
        <div class="ditto-pixel-host"></div>
      </div>
    </div>
    <div class="ditto-pixel-controls aura-hit" role="group" aria-label="Live mode">
      <button type="button" class="ditto-pixel-btn ditto-pixel-computer" aria-pressed="false" aria-label="Turn on Computer Use" title="Turn on Computer Use" hidden>${MONITOR_ICON}</button>
      <button type="button" class="ditto-pixel-btn ditto-pixel-camera" aria-pressed="false" aria-label="Turn on camera" title="Turn on camera" hidden>${CAMERA_OFF_ICON}</button>
      <button type="button" class="ditto-pixel-btn ditto-pixel-restart" aria-label="Start new call" title="Start new call" hidden>${RESTART_ICON}</button>
      <button type="button" class="ditto-pixel-btn ditto-pixel-mute" aria-pressed="false" aria-label="Mute microphone" title="Mute microphone">${MIC_ICON}</button>
      <button type="button" class="ditto-pixel-btn ditto-pixel-focus" aria-label="Open Ditto" title="Open Ditto">${FOCUS_ICON}</button>
      <button type="button" class="ditto-pixel-btn ditto-pixel-end" aria-label="End live mode" title="End live mode">${END_ICON}</button>
    </div>`;
  root.append(el);

  const cardEl = el.querySelector(".ditto-pixel-card");
  const approvalEl = el.querySelector(".ditto-pixel-approval");
  const approvalTitleEl = el.querySelector(".ditto-pixel-approval-title");
  const approvalSummaryEl = el.querySelector(".ditto-pixel-approval-summary");
  const approveBtn = el.querySelector(".ditto-pixel-approve-btn");
  const declineBtn = el.querySelector(".ditto-pixel-decline-btn");
  const statusWrapEl = el.querySelector(".ditto-pixel-status-wrap");
  const statusEl = el.querySelector(".ditto-pixel-status");
  const screenBadgeEl = el.querySelector(".ditto-pixel-screen-badge");
  const agentBtn = el.querySelector(".ditto-pixel-agent");
  const timerEl = el.querySelector(".ditto-pixel-timer");
  const captionEl = el.querySelector(".ditto-pixel-caption");
  const haloEl = el.querySelector(".ditto-pixel-halo");
  const fxEl = el.querySelector(".ditto-pixel-fx");
  const hostEl = el.querySelector(".ditto-pixel-host");
  const computerBtn = el.querySelector(".ditto-pixel-computer");
  const cameraBtn = el.querySelector(".ditto-pixel-camera");
  const restartBtn = el.querySelector(".ditto-pixel-restart");
  const muteBtn = el.querySelector(".ditto-pixel-mute");
  const focusBtn = el.querySelector(".ditto-pixel-focus");
  const endBtn = el.querySelector(".ditto-pixel-end");

  const reducedMotion =
    globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  const bookHref = bookImageHref();

  let current = {
    state: "idle",
    mood: "warm",
    motion: "",
    emoteSeq: 0,
    level: 0,
    muted: false,
    status: "",
    caption: null,
    agent: null,
    shape: "round",
    tint: DEFAULT_TINT,
    rimColor: DEFAULT_RIM,
    coreColor: DEFAULT_CORE,
    startedAt: null,
    cameraOn: false,
    cameraVisible: false,
    cameraAvailable: false,
    computerUseAvailable: false,
    computerUseEnabled: false,
    computerUseActive: false,
    pendingApproval: null,
  };

  let yaw = 0;
  let pitch = 0;
  let pendingGaze = null;
  let gazeRaf = null;
  let gazeTimer = null;
  let lastGazeRenderAt = 0;
  let lastRenderKey = "";
  let lastAnimatedKey = "";
  let lieAnim = null;
  let frame = null;
  let elapsedTimer = null;
  let shown = 0;
  let drawn = 0;

  function renderPixel(force = false) {
    const mood = current.mood || liveMoodForState(current.state);
    const shape = COMPANION_HEAD_SHAPES[current.shape] ? current.shape : "round";
    const tint = safeColor(current.tint, DEFAULT_TINT);
    const rimColor = safeColor(current.rimColor, DEFAULT_RIM);
    const coreColor = safeColor(current.coreColor, DEFAULT_CORE);
    const key = `${mood}|${shape}|${tint}|${rimColor}|${coreColor}|${yaw}|${pitch}|${size}`;
    if (!force && key === lastRenderKey) return;
    lastRenderKey = key;

    el.dataset.mood = mood;
    el.dataset.shape = shape;
    el.style.setProperty("--pixel-tint", tint);
    el.style.setProperty("--pixel-rim", rimColor);
    el.style.setProperty("--pixel-core", coreColor);

    const vals = computePixelRenderVals({
      mood,
      yaw,
      pitch,
      size,
      uid,
      tint,
      bookImgSrc: bookHref,
      animPhaseSeconds:
        typeof performance !== "undefined" ? performance.now() / 1000 : 0,
    });
    hostEl.innerHTML = buildPixelSvgMarkup(vals, { shape, rimColor, coreColor });
    animateMoodTransition(mood, current.emoteSeq, current.motion);
  }

  function animateMoodTransition(mood, seq, explicitMotion) {
    const animKey = `${mood}:${seq}`;
    if (animKey === lastAnimatedKey) return;
    lastAnimatedKey = animKey;
    if (reducedMotion || typeof hostEl.animate !== "function") return;

    if (mood !== "flat" && mood !== "sleepy") {
      hostEl.animate(
        [
          { transform: "scale(0.9, 1.09)" },
          { transform: "scale(1.06, 0.95)", offset: 0.55 },
          { transform: "scale(1)" },
        ],
        { duration: 280, easing: "ease-out" },
      );
    }

    const motion = explicitMotion || defaultMotionForMood(mood);
    if (motion === "lie") {
      if (!lieAnim && typeof fxEl.animate === "function") {
        lieAnim = fxEl.animate(
          [
            { transform: "rotate(0deg)" },
            { transform: "rotate(-96deg)", offset: 0.7 },
            { transform: "rotate(-86deg)" },
          ],
          {
            duration: 620,
            easing: "cubic-bezier(0.5, 0, 0.75, 0.6)",
            fill: "forwards",
          },
        );
      }
      return;
    }
    if (lieAnim) {
      lieAnim.cancel();
      lieAnim = null;
      if (typeof fxEl.animate === "function") {
        fxEl.animate(
          [
            { transform: "rotate(-86deg)" },
            { transform: "rotate(6deg)", offset: 0.7 },
            { transform: "rotate(0deg)" },
          ],
          { duration: 380, easing: "ease-out" },
        );
      }
    }
    if (typeof fxEl.animate !== "function") return;
    if (motion === "hop") {
      fxEl.animate(
        [
          { transform: "translateY(0)" },
          { transform: "translateY(-11px)", offset: 0.4, easing: "ease-in" },
          { transform: "translateY(0)" },
        ],
        { duration: 420, easing: "ease-out" },
      );
    } else if (motion === "nod") {
      fxEl.animate(
        [
          { transform: "rotate(0deg)" },
          { transform: "rotate(5deg)" },
          { transform: "rotate(-3deg)" },
          { transform: "rotate(0deg)" },
        ],
        { duration: 520, easing: "ease-in-out" },
      );
    } else if (motion === "shake") {
      fxEl.animate(
        [0, -3, 3, -3, 3, -2, 2, 0].map((x) => ({ transform: `translateX(${x}px)` })),
        { duration: 520 },
      );
    }
  }

  function applyLevel(value) {
    const clamped = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
    const step = Math.round(clamped / LEVEL_STEP) * LEVEL_STEP;
    if (step === drawn) return;
    drawn = step;
    el.style.setProperty("--live-level", String(step));
    if (!reducedMotion) {
      haloEl.style.transform = `scale(${1 + step * 0.28})`;
      haloEl.style.opacity = String(0.45 + step * 0.5);
    }
  }

  let mirrorMode = false;

  function tickLevels() {
    if (!levels && !mirrorMode) return;
    const target = mirrorMode
      ? current.muted && current.state !== "speaking"
        ? 0
        : current.level
      : current.state === "speaking"
        ? levels.output()
        : current.muted
          ? 0
          : levels.input();
    shown += (target - shown) * (target > shown ? 0.6 : 0.3);
    applyLevel(shown);
  }

  function syncLevelLoop() {
    if (!levels && !mirrorMode) return;
    const wants =
      !reducedMotion &&
      LEVEL_STATES.has(current.state) &&
      !(current.state === "listening" && current.muted);
    if (wants && frame === null) frame = setInterval(tickLevels, LEVEL_TICK_MS);
    if (!wants && frame !== null) {
      clearInterval(frame);
      frame = null;
      shown = 0;
      applyLevel(0);
      haloEl.style.transform = "";
      haloEl.style.opacity = "";
    }
  }

  function renderTimer() {
    if (typeof current.startedAt === "number" && Number.isFinite(current.startedAt)) {
      timerEl.hidden = false;
      const next = formatElapsed(Date.now() - current.startedAt);
      if (timerEl.textContent !== next) timerEl.textContent = next;
    } else {
      timerEl.hidden = true;
      if (timerEl.textContent !== "") timerEl.textContent = "";
    }
  }

  function syncTimer() {
    renderTimer();
    const wants =
      typeof current.startedAt === "number" &&
      Number.isFinite(current.startedAt) &&
      current.state !== "idle";
    if (wants && elapsedTimer === null) {
      elapsedTimer = setInterval(renderTimer, 1000);
    } else if (!wants && elapsedTimer !== null) {
      clearInterval(elapsedTimer);
      elapsedTimer = null;
    }
  }

  function syncChrome() {
    const st = current.state;
    const lost = st === "resume_unavailable";
    const statusText = current.status || LABELS[st] || LABELS.idle;

    el.dataset.state = st;
    el.dataset.computerActive = current.computerUseActive ? "true" : "false";
    el.classList.toggle("is-muted", current.muted);
    el.classList.toggle("is-computer-active", Boolean(current.computerUseEnabled || current.computerUseActive));
    el.classList.toggle("is-pinned-controls", controlsPinned(current));

    const approval = current.pendingApproval;
    if (approval && approval.id) {
      cardEl.hidden = false;
      approvalEl.hidden = false;
      statusWrapEl.hidden = true;
      const nextTitle = approval.title || "Approve this action?";
      const nextSummary = approval.summary || "";
      if (approvalTitleEl.textContent !== nextTitle) approvalTitleEl.textContent = nextTitle;
      if (approvalSummaryEl.textContent !== nextSummary) approvalSummaryEl.textContent = nextSummary;
      approvalSummaryEl.hidden = !approval.summary;
    } else {
      approvalEl.hidden = true;
      statusWrapEl.hidden = false;
      if (statusEl.textContent !== statusText) statusEl.textContent = statusText;
      if (screenBadgeEl) screenBadgeEl.hidden = !current.computerUseActive;

      if (current.agent) {
        agentBtn.hidden = false;
        const nextAgent = `with ${current.agent}`;
        if (agentBtn.textContent !== nextAgent) agentBtn.textContent = nextAgent;
        agentBtn.setAttribute("aria-label", `Back to chat with ${current.agent}`);
      } else {
        agentBtn.hidden = true;
      }

      if (current.caption) {
        captionEl.hidden = false;
        if (captionEl.textContent !== current.caption) captionEl.textContent = current.caption;
      } else {
        captionEl.hidden = true;
        if (captionEl.textContent !== "") captionEl.textContent = "";
      }

      // Show the status card whenever active so the user has clear feedback,
      // and hide only when idle without a caption.
      cardEl.hidden = st === "idle" && !current.caption;
    }

    // Mute vs Restart
    restartBtn.hidden = !lost;
    muteBtn.hidden = lost;
    muteBtn.setAttribute("aria-pressed", String(current.muted));
    const muteLabel = current.muted ? "Unmute microphone" : "Mute microphone";
    muteBtn.setAttribute("aria-label", muteLabel);
    muteBtn.title = muteLabel;
    muteBtn.innerHTML = current.muted ? MIC_OFF_ICON : MIC_ICON;

    // Computer Use button (desktop-only capability)
    computerBtn.hidden = !current.computerUseAvailable;
    const compOn = Boolean(current.computerUseEnabled || current.computerUseActive);
    computerBtn.setAttribute("aria-pressed", String(compOn));
    const compLabel = compOn ? "Turn off Computer Use" : "Turn on Computer Use";
    computerBtn.setAttribute("aria-label", compLabel);
    computerBtn.title = compLabel;

    // Camera button (shown when available on the surface)
    cameraBtn.hidden = !current.cameraVisible;
    cameraBtn.disabled = !current.cameraOn && !current.cameraAvailable;
    cameraBtn.setAttribute("aria-pressed", String(current.cameraOn));
    const camLabel = current.cameraOn ? "Turn off camera" : "Turn on camera";
    cameraBtn.setAttribute("aria-label", camLabel);
    cameraBtn.title = camLabel;
    cameraBtn.innerHTML = current.cameraOn ? CAMERA_ICON : CAMERA_OFF_ICON;

    syncTimer();
    syncLevelLoop();
  }

  // Wire controls
  muteBtn.addEventListener("click", () => onMute());
  endBtn.addEventListener("click", () => onStop());
  restartBtn.addEventListener("click", () => onRestart());
  computerBtn.addEventListener("click", () => onToggleComputer());
  cameraBtn.addEventListener("click", () => onToggleCamera());
  focusBtn.addEventListener("click", () => onFocusApp());
  agentBtn.addEventListener("click", () => onFocusApp());
  approveBtn.addEventListener("click", () => {
    const id = current.pendingApproval?.id;
    if (id) onApproval(true, id);
  });
  declineBtn.addEventListener("click", () => {
    const id = current.pendingApproval?.id;
    if (id) onApproval(false, id);
  });

  if (!embedded) {
    el.addEventListener("pointerenter", () => onInteractive(true));
    el.addEventListener("pointerleave", () => onInteractive(false));
  }

  // Initial render
  renderPixel(true);
  syncChrome();

  return {
    setState(next) {
      mirrorMode = false;
      current.state = next;
      current.mood = liveMoodForState(next);
      current.motion = "";
      renderPixel();
      syncChrome();
    },
    setMuted(value) {
      current.muted = value === true;
      syncChrome();
    },
    setSnapshot(snapshot) {
      if (!snapshot || typeof snapshot !== "object") return;
      mirrorMode = true;
      const nextState = typeof snapshot.state === "string" ? snapshot.state : current.state;
      const nextMood =
        typeof snapshot.mood === "string" && snapshot.mood
          ? snapshot.mood
          : liveMoodForState(nextState);
      current = {
        ...current,
        ...snapshot,
        state: nextState,
        mood: nextMood,
      };
      if (typeof snapshot.level === "number") {
        const target = current.muted && nextState !== "speaking" ? 0 : snapshot.level;
        shown = target;
        applyLevel(target);
      }
      renderPixel();
      animateMoodTransition(current.mood, current.emoteSeq, current.motion);
      syncChrome();
    },
    setGaze(nextYaw, nextPitch) {
      if (reducedMotion) return;
      const quantize = (value, max) =>
        Math.max(-max, Math.min(max, Math.round(value / GAZE_STEP_DEG) * GAZE_STEP_DEG));
      const y = quantize(nextYaw, 16);
      const p = quantize(nextPitch, 10);
      if (y === yaw && p === pitch && !pendingGaze) return;
      pendingGaze = { y, p };

      const flushGaze = () => {
        gazeRaf = null;
        gazeTimer = null;
        if (!pendingGaze) return;
        const target = pendingGaze;
        pendingGaze = null;
        if (target.y === yaw && target.p === pitch) return;
        yaw = target.y;
        pitch = target.p;
        lastGazeRenderAt = Date.now();
        renderPixel();
      };

      if (gazeRaf !== null || gazeTimer !== null) return;
      const elapsed = Date.now() - lastGazeRenderAt;
      const waitMs = Math.max(0, GAZE_MIN_INTERVAL_MS - elapsed);
      const scheduleFrame = () => {
        gazeTimer = null;
        if (typeof globalThis.requestAnimationFrame === "function") {
          gazeRaf = globalThis.requestAnimationFrame(flushGaze);
        } else {
          flushGaze();
        }
      };
      if (waitMs > 0) {
        gazeTimer = setTimeout(scheduleFrame, waitMs);
      } else {
        scheduleFrame();
      }
    },
    destroy() {
      if (frame !== null) clearInterval(frame);
      if (elapsedTimer !== null) clearInterval(elapsedTimer);
      if (gazeTimer !== null) clearTimeout(gazeTimer);
      if (gazeRaf !== null && typeof globalThis.cancelAnimationFrame === "function") {
        globalThis.cancelAnimationFrame(gazeRaf);
      }
      frame = null;
      elapsedTimer = null;
      gazeTimer = null;
      gazeRaf = null;
      pendingGaze = null;
      lieAnim?.cancel();
      lieAnim = null;
      el.remove();
    },
  };
}
