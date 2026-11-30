// Floating Ditto Pixel window entry point.
// In unified Live Mode (Ditto Desktop), the main window's LiveModeContext owns
// the single realtime session and mirrors state/emotions/controls into this
// window via `live.onMirrorState`, while user interactions forward back via
// `aura.action(...)`. When mounted standalone (e.g. dev.html or legacy bridge
// start commands), it also supports running a local `createLiveSession`.

import { createAudioEngine } from "./audio.js";
import { createPixelView } from "./pixel-view.js";
import { createLiveSession } from "./session.js";

export function mountAura({
  live = globalThis.dittoLive,
  aura = globalThis.dittoAura,
  host = document.getElementById("aura-orb"),
  audio = createAudioEngine(),
  WebSocket = globalThis.WebSocket,
  frameIntervalMs,
  idlePauseMs,
} = {}) {
  if (!live) throw new Error("window.dittoLive is not available in this window");

  const log = (...args) => console.info("[ditto-live]", ...args);
  let session = null;
  let mirrorMode = false;

  const dispatchAction = (action, payload) => {
    if (mirrorMode && typeof aura?.action === "function") {
      aura.action(action, payload);
      return true;
    }
    return false;
  };

  const view = createPixelView({
    root: host || document.body,
    embedded: Boolean(host),
    levels: {
      input: () => (mirrorMode ? 0 : audio.inputLevel()),
      output: () => (mirrorMode ? 0 : audio.outputLevel()),
    },
    onMute: () => {
      if (dispatchAction("toggle-mute")) return;
      session?.toggleMute();
    },
    onStop: () => {
      if (dispatchAction("stop")) return;
      if (session?.active) void session.stop("user");
      else live.stop("user");
    },
    onRestart: () => {
      if (dispatchAction("restart")) return;
      void session?.start();
    },
    onToggleComputer: () => {
      dispatchAction("toggle-computer-use");
    },
    onToggleCamera: () => {
      dispatchAction("toggle-camera");
    },
    onFocusApp: () => {
      dispatchAction("focus-app");
    },
    onApproval: (approved, approvalId) => {
      dispatchAction(approved ? "approve" : "decline", approvalId);
    },
    onInteractive: (interactive) => live.setInteractive(interactive),
  });

  // Subtle 3D gaze toward the pointer when hovered over the floating Pixel window.
  const onPointerMove = (event) => {
    const rect = (host || document.body).getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = (event.clientX - cx) / (rect.width / 2);
    const dy = (event.clientY - cy) / (rect.height / 2);
    view.setGaze(dx * 12, -dy * 8);
  };
  const onPointerLeave = () => view.setGaze(0, 0);
  document.addEventListener("pointermove", onPointerMove, { passive: true });
  document.addEventListener("pointerleave", onPointerLeave, { passive: true });

  session = createLiveSession({
    live,
    audio,
    WebSocket,
    log,
    frameIntervalMs,
    idlePauseMs,
    onState: (state) => {
      if (!mirrorMode) view.setState(state);
    },
    onMuted: (value) => {
      if (!mirrorMode) view.setMuted(value);
    },
  });

  const unsubscribeMirror =
    typeof live.onMirrorState === "function"
      ? live.onMirrorState((snapshot) => {
          mirrorMode = true;
          view.setSnapshot(snapshot);
        })
      : () => {};

  const unsubscribeCommand = live.onCommand((command) => {
    switch (command && command.type) {
      case "start":
        mirrorMode = false;
        void session.start();
        break;
      case "stop":
        if (!mirrorMode) void session.stop("command");
        break;
      case "mute":
        if (mirrorMode) dispatchAction("toggle-mute");
        else session.setMuted(true);
        break;
      case "unmute":
        if (mirrorMode) dispatchAction("toggle-mute");
        else session.setMuted(false);
        break;
      case "context_changed":
        if (!mirrorMode) session.contextChanged();
        break;
      case "client_context":
        if (!mirrorMode) session.relayContext(command.message);
        break;
    }
  });

  const onPageHide = () => {
    if (!mirrorMode && session.active) void session.stop("window_closed");
  };
  addEventListener("pagehide", onPageHide);

  return {
    session,
    view,
    destroy() {
      unsubscribeMirror();
      unsubscribeCommand();
      removeEventListener("pagehide", onPageHide);
      document.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerleave", onPointerLeave);
      if (!mirrorMode && session.active) void session.stop("destroyed");
      view.destroy();
    },
  };
}

// dev.html mounts manually with mocks; the real floating Pixel window mounts here.
if (globalThis.dittoLive && !globalThis.dittoLiveDev) {
  const start = () => mountAura();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
}
