"use strict";

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_SYNC_THROTTLE_MS = 32;
const DEFAULT_FOCUS_COOLDOWN_MS = 250;
const MIN_DOCK_WIDTH = 100;
const MIN_DOCK_HEIGHT = 100;
const DOCK_PREFS_FILENAME = "local-browser-dock.json";

const BLOCKED_OMNIBOX_SCHEMES = new Set([
  "chrome:",
  "chrome-extension:",
  "chrome-untrusted:",
  "devtools:",
  "edge:",
  "brave:",
  "vivaldi:",
  "file:",
  "javascript:",
  "data:",
  "view-source:",
  "vbscript:",
  "blob:",
]);

/**
 * Normalizes user-typed omnibox input into a safe `http(s)` or `about:blank` URL.
 * Rejects privileged browser and script schemes (`chrome:`, `file:`, `javascript:`, etc.).
 */
function normalizeOmniboxInput(raw) {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new Error("Enter a web address or search query.");
  }
  const trimmed = raw.trim();
  if (/[\r\n\0]/.test(trimmed)) {
    throw new Error("URL cannot contain control characters.");
  }
  if (trimmed.toLowerCase() === "about:blank") {
    return "about:blank";
  }

  // Check for an explicit scheme (e.g. `https:`, `javascript:`, `chrome:`),
  // while distinguishing `localhost:3000` or `example.com:8080` host:port forms.
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):(.*)$/.exec(trimmed);
  if (schemeMatch) {
    const scheme = `${schemeMatch[1].toLowerCase()}:`;
    const rest = schemeMatch[2] || "";
    const looksLikeHostPort =
      !rest.startsWith("//") &&
      /^\d+(?:[/?#].*)?$/.test(rest) &&
      (schemeMatch[1].toLowerCase() === "localhost" ||
        schemeMatch[1].includes("."));

    if (!looksLikeHostPort) {
      if (BLOCKED_OMNIBOX_SCHEMES.has(scheme) || (scheme !== "http:" && scheme !== "https:")) {
        throw new Error("Only http(s) URLs or about:blank are allowed.");
      }
      let parsed;
      try {
        parsed = new URL(trimmed);
      } catch {
        throw new Error("Enter a valid http(s) URL.");
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("Only http(s) URLs or about:blank are allowed.");
      }
      return parsed.toString();
    }
  }

  // Hostname / IP / localhost without scheme (no whitespace).
  const isLocalHost =
    /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#].*)?$/i.test(trimmed);
  const ipv4Match =
    /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::\d+)?(?:[/?#].*)?$/.exec(
      trimmed,
    );
  const isBareIpv4 =
    Boolean(ipv4Match) &&
    ipv4Match.slice(1, 5).every((octet) => Number(octet) <= 255);
  const looksLikeDomain =
    !/\s/.test(trimmed) &&
    /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?::\d+)?(?:[/?#].*)?$/.test(trimmed);

  if (isLocalHost || isBareIpv4 || looksLikeDomain) {
    const prefix = isLocalHost || isBareIpv4 ? "http://" : "https://";
    try {
      const parsed = new URL(`${prefix}${trimmed}`);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.toString();
      }
    } catch {
      // Fall through to search query.
    }
  }

  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

function isFiniteRect(rect) {
  return (
    Boolean(rect) &&
    typeof rect === "object" &&
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height)
  );
}

function rectsIntersect(a, b) {
  return (
    a.left < b.x + b.width &&
    a.left + a.width > b.x &&
    a.top < b.y + b.height &&
    a.top + a.height > b.y
  );
}

function snapToScaleFactor(value, scaleFactor) {
  if (!Number.isFinite(scaleFactor) || scaleFactor <= 1) {
    return Math.round(value);
  }
  return Math.round(Math.round(value * scaleFactor) / scaleFactor);
}

/**
 * Converts a renderer-measured content rect (CSS pixels inside Electron's
 * BrowserWindow content area) and the host Electron BrowserWindow's screen
 * content bounds (virtual desktop DIP coordinates) into Chrome CDP
 * `Browser.setWindowBounds` coordinates, accounting for zoom factor, display
 * scaleFactor, and multi-display negative/offset coordinates.
 */
function computeDockedChromeBounds(hostContentBounds, rendererRect, displayInfo = null, options = {}) {
  if (!isFiniteRect(hostContentBounds)) {
    return { valid: false, reason: "invalid_host_bounds" };
  }
  if (!isFiniteRect(rendererRect)) {
    return { valid: false, reason: "invalid_renderer_rect" };
  }

  const zoom =
    Number.isFinite(options.zoomFactor) && options.zoomFactor > 0
      ? options.zoomFactor
      : Number.isFinite(rendererRect.zoomFactor) && rendererRect.zoomFactor > 0
        ? rendererRect.zoomFactor
        : 1;

  const rawWidth = rendererRect.width * zoom;
  const rawHeight = rendererRect.height * zoom;
  if (rawWidth < MIN_DOCK_WIDTH || rawHeight < MIN_DOCK_HEIGHT) {
    return {
      valid: false,
      reason: "rect_too_small",
      dipBounds: {
        left: Math.round(hostContentBounds.x + rendererRect.x * zoom),
        top: Math.round(hostContentBounds.y + rendererRect.y * zoom),
        width: Math.round(rawWidth),
        height: Math.round(rawHeight),
      },
    };
  }

  const scaleFactor =
    Number.isFinite(displayInfo?.scaleFactor) && displayInfo.scaleFactor > 0
      ? displayInfo.scaleFactor
      : 1;

  let dipLeft = snapToScaleFactor(hostContentBounds.x + rendererRect.x * zoom, scaleFactor);
  let dipTop = snapToScaleFactor(hostContentBounds.y + rendererRect.y * zoom, scaleFactor);
  let dipWidth = Math.max(MIN_DOCK_WIDTH, snapToScaleFactor(rawWidth, scaleFactor));
  let dipHeight = Math.max(MIN_DOCK_HEIGHT, snapToScaleFactor(rawHeight, scaleFactor));

  const dipRect = { left: dipLeft, top: dipTop, width: dipWidth, height: dipHeight };

  // If the target rect has zero intersection with the resolved display bounds
  // (e.g. a secondary display was unplugged), clamp it onto the display workArea.
  // Keep partially off-screen drags intact so Chrome tracks the Ditto window
  // instead of sliding inward over Ditto's sidebar/chat pane.
  const displayBounds = isFiniteRect(displayInfo?.bounds) ? displayInfo.bounds : null;
  const workArea = isFiniteRect(displayInfo?.workArea) ? displayInfo.workArea : displayBounds;
  if (displayBounds && workArea && !rectsIntersect(dipRect, displayBounds)) {
    const maxW = Math.max(MIN_DOCK_WIDTH, Math.round(workArea.width));
    const maxH = Math.max(MIN_DOCK_HEIGHT, Math.round(workArea.height));
    dipWidth = Math.min(dipWidth, maxW);
    dipHeight = Math.min(dipHeight, maxH);
    const minX = Math.round(workArea.x);
    const maxX = Math.round(workArea.x + workArea.width - dipWidth);
    const minY = Math.round(workArea.y);
    const maxY = Math.round(workArea.y + workArea.height - dipHeight);
    dipLeft = Math.min(Math.max(dipLeft, minX), Math.max(minX, maxX));
    dipTop = Math.min(Math.max(dipTop, minY), Math.max(minY, maxY));
  }

  const normalizedDip = {
    left: Math.round(dipLeft),
    top: Math.round(dipTop),
    width: Math.max(MIN_DOCK_WIDTH, Math.round(dipWidth)),
    height: Math.max(MIN_DOCK_HEIGHT, Math.round(dipHeight)),
  };

  const coordinateSpace =
    options.coordinateSpace === "physical" ? "physical" : "dip";

  let bounds = normalizedDip;
  if (coordinateSpace === "physical") {
    if (typeof options.dipToScreenRect === "function") {
      const converted = options.dipToScreenRect({
        x: normalizedDip.left,
        y: normalizedDip.top,
        width: normalizedDip.width,
        height: normalizedDip.height,
      });
      if (isFiniteRect(converted)) {
        bounds = {
          left: Math.round(converted.x),
          top: Math.round(converted.y),
          width: Math.max(MIN_DOCK_WIDTH, Math.round(converted.width)),
          height: Math.max(MIN_DOCK_HEIGHT, Math.round(converted.height)),
        };
      }
    } else {
      const originX = displayBounds ? displayBounds.x : 0;
      const originY = displayBounds ? displayBounds.y : 0;
      bounds = {
        left: Math.round(originX + (normalizedDip.left - originX) * scaleFactor),
        top: Math.round(originY + (normalizedDip.top - originY) * scaleFactor),
        width: Math.max(MIN_DOCK_WIDTH, Math.round(normalizedDip.width * scaleFactor)),
        height: Math.max(MIN_DOCK_HEIGHT, Math.round(normalizedDip.height * scaleFactor)),
      };
    }
  }

  return {
    valid: true,
    bounds,
    dipBounds: normalizedDip,
    scaleFactor,
    displayId: displayInfo?.id ?? null,
    coordinateSpace,
  };
}

function isWindowGoneError(err) {
  const msg = err instanceof Error ? err.message : String(err || "");
  return /no active browser window target|not running|pipe is closed|target closed|no target with given id|browser window not found|window not found/i.test(
    msg,
  );
}

function boundsEqual(a, b) {
  if (!a || !b) return false;
  return (
    a.left === b.left &&
    a.top === b.top &&
    a.width === b.width &&
    a.height === b.height &&
    (a.windowState || "normal") === (b.windowState || "normal")
  );
}

function tabsEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (
      a[i].targetId !== b[i].targetId ||
      a[i].url !== b[i].url ||
      a[i].title !== b[i].title ||
      a[i].active !== b[i].active
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Coordinates docking the Ditto-profile Chrome window (`--app` mode) inside
 * the Ditto Desktop Electron window behind the `BrowserRuntime` seam.
 *
 * Responsibilities:
 * - Persisted user setting `dockEnabled` ("Dock browser inside Ditto", default ON)
 *   with one-click undock fallback to a standalone Chrome window.
 * - Throttled, single-flight CDP `Browser.setWindowBounds` syncing tracked to
 *   Electron BrowserWindow move, resize, minimize, restore, fullscreen, and
 *   multi-display / scaleFactor / macOS Space changes.
 * - Window ordering & focus coordination with anti-ping-pong cooldown and
 *   renderer input-focus suppression.
 * - Graceful recovery when the user closes the Chrome window directly.
 * - Tab strip & navigation toolbar wiring over CDP (`Target.*` and `Page.*`).
 */
class DockController {
  constructor({
    runtime,
    userDataDir = "",
    platform = process.platform,
    coordinateSpace = null,
    syncThrottleMs = DEFAULT_SYNC_THROTTLE_MS,
    focusCooldownMs = DEFAULT_FOCUS_COOLDOWN_MS,
    now = () => Date.now(),
    setTimeoutFn = setTimeout,
    clearTimeoutFn = clearTimeout,
    orderChromeWindow = null,
    onChange = () => {},
    logError = () => {},
  } = {}) {
    if (!runtime) {
      throw new Error("DockController requires a BrowserRuntime instance.");
    }
    this.runtime = runtime;
    this.userDataDir = typeof userDataDir === "string" ? userDataDir : "";
    this.prefsPath = this.userDataDir
      ? path.join(this.userDataDir, DOCK_PREFS_FILENAME)
      : "";
    this.platform = platform;
    // Windows CDP window bounds use physical pixels while Electron content
    // bounds are DIP; default win32 to physical conversion unless overridden.
    this.coordinateSpace =
      coordinateSpace === "physical" || coordinateSpace === "dip"
        ? coordinateSpace
        : platform === "win32"
          ? "physical"
          : "dip";
    this.syncThrottleMs = Math.max(0, Number(syncThrottleMs) || 0);
    this.focusCooldownMs = Math.max(0, Number(focusCooldownMs) || 0);
    this.now = typeof now === "function" ? now : () => Date.now();
    this.setTimeoutFn = setTimeoutFn;
    this.clearTimeoutFn = clearTimeoutFn;
    this.orderChromeWindow =
      typeof orderChromeWindow === "function" ? orderChromeWindow : null;
    this.onChange = typeof onChange === "function" ? onChange : () => {};
    this.logError = typeof logError === "function" ? logError : () => {};

    this.dockEnabled = this._loadDockPreference();
    this.mode = "idle"; // "idle" | "docking" | "docked" | "undocking" | "undocked" | "closed_by_user" | "error"
    this.chromeWindowId = null;
    this.contentRect = null;
    this.lastAppliedBounds = null;
    this.displayId = null;
    this.scaleFactor = 1;
    this.hostMinimized = false;
    this.hostFullScreen = false;
    this.hostFocused = false;
    this.inputFocusSuppressed = false;
    this.tabs = [];
    this.activeTargetId = "";
    this.canGoBack = false;
    this.canGoForward = false;
    this.userClosedAt = null;
    this.lastError = "";

    this.hostWindow = null;
    this.screenAdapter = null;
    this.hostCleanups = [];
    this.cdpCleanups = [];
    this.tabSessions = new Map(); // targetId -> sessionId
    this.tabAttachPromises = new Map(); // targetId -> Promise<sessionId>

    this.syncTimer = null;
    this.syncInFlight = null;
    this.pendingSync = false;
    this.pendingForce = false;
    this.pendingStateOp = null; // "minimize" | "restore" | null
    this.lastSyncAt = -Infinity;
    this.lastFocusRaiseAt = -Infinity;
    this.expectingRuntimeTransition = false;
    this.dockGeneration = 0;
    this.disposed = false;
  }

  _loadDockPreference() {
    if (!this.prefsPath) return true;
    try {
      const stat = fs.lstatSync(this.prefsPath);
      if (stat.isSymbolicLink() || !stat.isFile()) return true;
      const parsed = JSON.parse(fs.readFileSync(this.prefsPath, "utf8"));
      if (parsed && typeof parsed.dockEnabled === "boolean") {
        return parsed.dockEnabled;
      }
      return true;
    } catch {
      return true;
    }
  }

  _saveDockPreference(enabled) {
    if (!this.prefsPath) return;
    try {
      fs.mkdirSync(this.userDataDir, { recursive: true, mode: 0o700 });
      try {
        const stat = fs.lstatSync(this.prefsPath);
        if (stat.isSymbolicLink()) {
          throw new Error("Refusing to write symlinked dock preferences file.");
        }
      } catch (err) {
        if (err?.code !== "ENOENT") throw err;
      }
      const tmp = `${this.prefsPath}.tmp-${process.pid}-${Math.random().toString(16).slice(2, 8)}`;
      const payload = JSON.stringify(
        { dockEnabled: Boolean(enabled), updatedAt: new Date(this.now()).toISOString() },
        null,
        2,
      );
      fs.writeFileSync(tmp, `${payload}\n`, { mode: 0o600 });
      fs.renameSync(tmp, this.prefsPath);
    } catch (err) {
      this.logError("Failed to persist docked browser preference", err);
    }
  }

  getPreference() {
    return { dockEnabled: this.dockEnabled };
  }

  status() {
    return {
      dockEnabled: this.dockEnabled,
      mode: this.mode,
      docked: this.mode === "docked",
      chromeWindowId: this.chromeWindowId,
      contentRect: this.contentRect ? { ...this.contentRect } : null,
      lastAppliedBounds: this.lastAppliedBounds ? { ...this.lastAppliedBounds } : null,
      hostMinimized: this.hostMinimized,
      hostFullScreen: this.hostFullScreen,
      hostFocused: this.hostFocused,
      displayId: this.displayId,
      scaleFactor: this.scaleFactor,
      platform: this.platform,
      tabs: this.tabs.map((t) => ({ ...t })),
      activeTargetId: this.activeTargetId,
      canGoBack: this.canGoBack,
      canGoForward: this.canGoForward,
      userClosedAt: this.userClosedAt,
      error: this.lastError,
    };
  }

  _emitChange() {
    if (this.disposed) return;
    try {
      this.onChange(this.status());
    } catch (err) {
      this.logError("DockController onChange callback failed", err);
    }
  }

  async setDockEnabled(enabled) {
    const next = Boolean(enabled);
    if (this.dockEnabled === next) {
      return this.status();
    }
    this.dockEnabled = next;
    this._saveDockPreference(next);
    if (!next && (this.mode === "docked" || this.mode === "docking")) {
      await this.undock({ persistPreference: false });
      return this.status();
    }
    this._emitChange();
    return this.status();
  }

  setInputFocusSuppressed(suppressed) {
    this.inputFocusSuppressed = Boolean(suppressed);
  }

  /**
   * Attaches Electron `BrowserWindow` + `screen` event listeners so the docked
   * Chrome window tracks move, resize, minimize, restore, fullscreen, focus,
   * and display changes.
   */
  attachHostWindow(hostWindow, screenAdapter = null) {
    if (!hostWindow) return;
    if (this.hostWindow === hostWindow && this.screenAdapter === screenAdapter) {
      return;
    }
    this._detachHostWindow();
    this.hostWindow = hostWindow;
    this.screenAdapter = screenAdapter || null;

    this.hostMinimized = Boolean(hostWindow.isMinimized?.());
    this.hostFullScreen = Boolean(hostWindow.isFullScreen?.());
    this.hostFocused = Boolean(hostWindow.isFocused?.());

    const bind = (emitter, event, fn) => {
      if (!emitter || typeof emitter.on !== "function") return;
      emitter.on(event, fn);
      this.hostCleanups.push(() => {
        if (typeof emitter.removeListener === "function") {
          emitter.removeListener(event, fn);
        } else if (typeof emitter.off === "function") {
          emitter.off(event, fn);
        }
      });
    };

    bind(hostWindow, "move", () => this._scheduleBoundsSync({ reason: "move" }));
    bind(hostWindow, "moved", () =>
      this._scheduleBoundsSync({ reason: "moved", force: true }),
    );
    bind(hostWindow, "resize", () => this._scheduleBoundsSync({ reason: "resize" }));
    bind(hostWindow, "resized", () =>
      this._scheduleBoundsSync({ reason: "resized", force: true }),
    );
    bind(hostWindow, "minimize", () => this._handleHostMinimize());
    bind(hostWindow, "hide", () => this._handleHostMinimize());
    bind(hostWindow, "restore", () => this._handleHostRestore());
    bind(hostWindow, "show", () => this._handleHostRestore());
    bind(hostWindow, "focus", () => this._handleHostFocus());
    bind(hostWindow, "blur", () => {
      this.hostFocused = false;
    });
    bind(hostWindow, "enter-full-screen", () => this._handleHostEnterFullScreen());
    bind(hostWindow, "enter-html-full-screen", () => this._handleHostEnterFullScreen());
    bind(hostWindow, "leave-full-screen", () => this._handleHostLeaveFullScreen());
    bind(hostWindow, "leave-html-full-screen", () => this._handleHostLeaveFullScreen());
    bind(hostWindow, "closed", () => this._handleHostClosed());

    if (screenAdapter) {
      bind(screenAdapter, "display-metrics-changed", () => this._handleDisplayChange());
      bind(screenAdapter, "display-added", () => this._handleDisplayChange());
      bind(screenAdapter, "display-removed", () => this._handleDisplayChange());
    }
  }

  _detachHostWindow() {
    for (const cleanup of this.hostCleanups) {
      try {
        cleanup();
      } catch {
        // Ignore teardown errors.
      }
    }
    this.hostCleanups = [];
    this.hostWindow = null;
    this.screenAdapter = null;
  }

  _detachCdpListeners() {
    for (const cleanup of this.cdpCleanups) {
      try {
        cleanup();
      } catch {
        // Ignore teardown errors.
      }
    }
    this.cdpCleanups = [];
    this.tabSessions.clear();
    this.tabAttachPromises.clear();
  }

  _clearSyncTimer() {
    if (this.syncTimer !== null) {
      this.clearTimeoutFn(this.syncTimer);
      this.syncTimer = null;
    }
  }

  _resolveDisplayForRect(dipRect) {
    if (!this.screenAdapter) return null;
    try {
      if (typeof this.screenAdapter.getDisplayMatching === "function") {
        return this.screenAdapter.getDisplayMatching({
          x: Math.round(dipRect.x),
          y: Math.round(dipRect.y),
          width: Math.max(1, Math.round(dipRect.width)),
          height: Math.max(1, Math.round(dipRect.height)),
        });
      }
      if (typeof this.screenAdapter.getPrimaryDisplay === "function") {
        return this.screenAdapter.getPrimaryDisplay();
      }
    } catch {
      // Ignore display lookup errors on headless/torn-down screens.
    }
    return null;
  }

  _computeCurrentBounds() {
    if (!this.contentRect || !this.hostWindow || this.hostWindow.isDestroyed?.()) {
      return { valid: false, reason: "no_host_or_rect" };
    }
    const hostContentBounds = this.hostWindow.getContentBounds?.();
    if (!isFiniteRect(hostContentBounds)) {
      return { valid: false, reason: "invalid_host_bounds" };
    }
    const webZoom = this.hostWindow.webContents?.getZoomFactor?.();
    const zoomFactor =
      Number.isFinite(this.contentRect.zoomFactor) && this.contentRect.zoomFactor > 0
        ? this.contentRect.zoomFactor
        : Number.isFinite(webZoom) && webZoom > 0
          ? webZoom
          : 1;

    const roughDip = {
      x: hostContentBounds.x + this.contentRect.x * zoomFactor,
      y: hostContentBounds.y + this.contentRect.y * zoomFactor,
      width: Math.max(1, this.contentRect.width * zoomFactor),
      height: Math.max(1, this.contentRect.height * zoomFactor),
    };
    const displayInfo = this._resolveDisplayForRect(roughDip);
    const dipToScreenRect =
      this.coordinateSpace === "physical" &&
      this.screenAdapter &&
      typeof this.screenAdapter.dipToScreenRect === "function"
        ? (rect) => this.screenAdapter.dipToScreenRect(this.hostWindow, rect)
        : null;

    return computeDockedChromeBounds(hostContentBounds, this.contentRect, displayInfo, {
      zoomFactor,
      platform: this.platform,
      coordinateSpace: this.coordinateSpace,
      dipToScreenRect,
    });
  }

  updateContentRect(rect) {
    if (!isFiniteRect(rect)) {
      throw new Error("contentRect must include finite numeric x, y, width, and height.");
    }
    const zoomFactor =
      Number.isFinite(rect.zoomFactor) && rect.zoomFactor > 0 ? rect.zoomFactor : 1;
    this.contentRect = {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      zoomFactor,
    };
    if (this.mode === "docked" && !this.hostMinimized) {
      this._scheduleBoundsSync({ reason: "content_rect" });
    }
    return this.status();
  }

  async dock({ initialUrl = "", contentRect = null, binaryPath = "" } = {}) {
    if (contentRect) {
      if (!isFiniteRect(contentRect)) {
        throw new Error("contentRect must include finite numeric x, y, width, and height.");
      }
      this.contentRect = {
        x: contentRect.x,
        y: contentRect.y,
        width: contentRect.width,
        height: contentRect.height,
        zoomFactor:
          Number.isFinite(contentRect.zoomFactor) && contentRect.zoomFactor > 0
            ? contentRect.zoomFactor
            : 1,
      };
    }

    const gen = ++this.dockGeneration;
    this.mode = "docking";
    this.lastError = "";
    this.userClosedAt = null;
    this.lastAppliedBounds = null;
    this._clearSyncTimer();
    this._emitChange();

    const computed = this._computeCurrentBounds();
    const initialBounds = computed.valid ? computed.bounds : undefined;
    if (computed.valid) {
      this.scaleFactor = computed.scaleFactor;
      this.displayId = computed.displayId;
    }

    try {
      const cleanInitialUrl = initialUrl ? normalizeOmniboxInput(initialUrl) : "";
      const launchOpts = {
        appMode: cleanInitialUrl || true,
        ...(cleanInitialUrl ? { initialUrl: cleanInitialUrl } : {}),
        ...(initialBounds ? { windowBounds: initialBounds } : {}),
        ...(binaryPath ? { binaryPath } : {}),
      };

      const rtStatus = this.runtime.status?.() || {};
      const alreadyRunning =
        typeof this.runtime.isRunning === "function"
          ? this.runtime.isRunning()
          : Boolean(rtStatus.running);

      if (alreadyRunning && rtStatus.appMode) {
        // On macOS, closing the last Chrome window leaves the process running
        // with zero page targets. Relaunch in --app mode so Chrome opens a
        // borderless app window rather than a full tabbed browser window.
        const existingTargets = await this.runtime
          .sendCdp("Target.getTargets")
          .then((res) =>
            (Array.isArray(res?.targetInfos) ? res.targetInfos : []).filter(
              (t) => t.type === "page",
            ),
          )
          .catch(() => []);
        if (existingTargets.length === 0) {
          this.expectingRuntimeTransition = true;
          try {
            await this.runtime.relaunch(launchOpts);
          } finally {
            this.expectingRuntimeTransition = false;
          }
        } else if (cleanInitialUrl) {
          // Navigate active tab if a specific URL was requested.
          await this.navigate(cleanInitialUrl).catch(() => {});
        }
      } else if (alreadyRunning && !rtStatus.appMode) {
        // Preserve active URL if none specified before switching into --app mode.
        let preserveUrl = cleanInitialUrl;
        if (!preserveUrl) {
          preserveUrl = await this._readFirstWebTabUrl();
        }
        this.expectingRuntimeTransition = true;
        try {
          await this.runtime.relaunch({
            ...launchOpts,
            appMode: preserveUrl || true,
            ...(preserveUrl ? { initialUrl: preserveUrl } : {}),
          });
        } finally {
          this.expectingRuntimeTransition = false;
        }
      } else {
        this.expectingRuntimeTransition = true;
        try {
          await this.runtime.launch(launchOpts);
        } finally {
          this.expectingRuntimeTransition = false;
        }
      }

      if (gen !== this.dockGeneration || this.disposed) {
        return this.status();
      }

      await this._attachCdpTargetListeners();
      let winInfo;
      const readyTimeoutMs =
        Number.isFinite(this.runtime.readyTimeoutMs) && this.runtime.readyTimeoutMs > 0
          ? this.runtime.readyTimeoutMs
          : 10000;
      const targetDeadline = this.now() + readyTimeoutMs;
      while (!winInfo) {
        if (gen !== this.dockGeneration || this.disposed) {
          return this.status();
        }
        try {
          winInfo = await this.runtime.getWindowBounds();
        } catch (err) {
          if (gen !== this.dockGeneration || this.disposed) {
            return this.status();
          }
          const remainingMs = targetDeadline - this.now();
          if (
            !/no active browser window target/i.test(String(err?.message || err)) ||
            remainingMs <= 0
          ) {
            throw err;
          }
          await new Promise((resolve) => {
            const handle = this.setTimeoutFn(resolve, Math.min(100, remainingMs));
            handle?.unref?.();
          });
        }
      }
      if (gen !== this.dockGeneration || this.disposed) {
        return this.status();
      }
      this.chromeWindowId = winInfo.windowId;
      this.activeTargetId = winInfo.targetId || this.activeTargetId;

      this.mode = "docked";
      if (this.hostMinimized) {
        await this.runtime
          .setWindowState("minimized", this.activeTargetId || undefined)
          .catch(() => {});
      } else if (computed.valid) {
        await this._applyBoundsNow({ force: true });
      }
      await this.refreshTabs({ silent: true });
      this._emitChange();
      return this.status();
    } catch (err) {
      if (gen === this.dockGeneration) {
        this._detachCdpListeners();
        this.mode = "error";
        this.lastError = err instanceof Error ? err.message : String(err);
        this._emitChange();
      }
      throw err;
    }
  }

  async _readFirstWebTabUrl() {
    try {
      const res = await this.runtime.sendCdp("Target.getTargets");
      const targets = Array.isArray(res?.targetInfos) ? res.targetInfos : [];
      const page = targets.find(
        (t) =>
          t.type === "page" &&
          typeof t.url === "string" &&
          (t.url.startsWith("http://") || t.url.startsWith("https://")),
      );
      return page?.url || "";
    } catch {
      return "";
    }
  }

  async undock({ persistPreference = false } = {}) {
    this.dockGeneration += 1;
    this._clearSyncTimer();
    this.pendingSync = false;
    this.pendingForce = false;
    this.pendingStateOp = null;
    this.mode = "undocking";
    this._emitChange();

    if (persistPreference && this.dockEnabled) {
      this.dockEnabled = false;
      this._saveDockPreference(false);
    }

    const rtStatus = this.runtime.status?.() || {};
    const running =
      typeof this.runtime.isRunning === "function"
        ? this.runtime.isRunning()
        : Boolean(rtStatus.running);

    let activeUrl = "";
    if (running) {
      activeUrl =
        this.tabs.find((t) => t.targetId === this.activeTargetId)?.url ||
        (await this._readFirstWebTabUrl());
    }

    this._detachCdpListeners();
    this.chromeWindowId = null;
    this.lastAppliedBounds = null;
    this.userClosedAt = null;
    this.lastError = "";

    if (running && rtStatus.appMode) {
      this.expectingRuntimeTransition = true;
      try {
        const safeUrl =
          activeUrl &&
          (activeUrl.startsWith("http://") || activeUrl.startsWith("https://"))
            ? activeUrl
            : undefined;
        await this.runtime.relaunch({
          appMode: false,
          windowBounds: undefined,
          ...(safeUrl ? { initialUrl: safeUrl } : {}),
        });
      } catch (err) {
        this.mode = "error";
        this.tabs = [];
        this.activeTargetId = "";
        this.canGoBack = false;
        this.canGoForward = false;
        this.lastError = err instanceof Error ? err.message : String(err);
        this._emitChange();
        throw err;
      } finally {
        this.expectingRuntimeTransition = false;
      }
    }

    this.mode = "undocked";
    this._emitChange();
    return this.status();
  }

  async closeDocked() {
    this.dockGeneration += 1;
    this._clearSyncTimer();
    this.pendingSync = false;
    this.pendingForce = false;
    this.pendingStateOp = null;
    this._detachCdpListeners();

    this.expectingRuntimeTransition = true;
    try {
      await this.runtime.close("dock_closed");
    } catch (err) {
      this.mode = "error";
      this.chromeWindowId = null;
      this.lastAppliedBounds = null;
      this.tabs = [];
      this.activeTargetId = "";
      this.canGoBack = false;
      this.canGoForward = false;
      this.lastError = err instanceof Error ? err.message : String(err);
      this._emitChange();
      throw err;
    } finally {
      this.expectingRuntimeTransition = false;
    }

    this.mode = "idle";
    this.chromeWindowId = null;
    this.lastAppliedBounds = null;
    this.tabs = [];
    this.activeTargetId = "";
    this.canGoBack = false;
    this.canGoForward = false;
    this.userClosedAt = null;
    this.lastError = "";
    this._emitChange();
    return this.status();
  }

  /**
   * Called by `localBrowser.ts` whenever the underlying `BrowserRuntime`
   * emits a status change. Detects user-initiated Chrome window/app closes.
   */
  handleRuntimeStatusChange(rtStatus) {
    if (this.disposed || this.expectingRuntimeTransition) return
    if (!rtStatus) return
    if (rtStatus.running) {
      if (!rtStatus.appMode && this.mode === "closed_by_user") {
        this.mode = "undocked"
        this.userClosedAt = null
        this.lastError = ""
        this._emitChange()
      }
      if (this.mode === "docked") {
        void this._attachCdpTargetListeners().catch(() => {});
      }
      return
    }
    if (this.mode !== "docked" && this.mode !== "docking") return

    // Pausing automation disconnects the CDP driver without closing Chrome,
    // and relaunching emits a transient non-running "starting" status.
    if (
      (rtStatus.automationPaused === true && rtStatus.state !== "crashed") ||
      rtStatus.state === "starting"
    ) {
      return
    }

    // During an in-flight dock(), let missing_browser propagate through dock()'s
    // own catch path so it enters error mode with the install prompt instead of
    // being misclassified as closed_by_user.
    if (this.mode === "docking" && rtStatus.state === "missing_browser") {
      return
    }

    const reason =
      rtStatus.state === "crashed" || rtStatus.state === "missing_browser"
        ? rtStatus.error ||
          (rtStatus.state === "missing_browser"
            ? "Google Chrome is not installed."
            : "Chrome exited unexpectedly.")
        : ""
    this._markClosedByUser(reason)
  }

  _markClosedByUser(errorMsg = "") {
    if (this.mode === "closed_by_user") return;
    this.dockGeneration += 1;
    this._clearSyncTimer();
    this.pendingSync = false;
    this.pendingForce = false;
    this.pendingStateOp = null;
    this._detachCdpListeners();
    this.mode = "closed_by_user";
    this.chromeWindowId = null;
    this.lastAppliedBounds = null;
    this.tabs = [];
    this.activeTargetId = "";
    this.canGoBack = false;
    this.canGoForward = false;
    this.userClosedAt = this.now();
    this.lastError = errorMsg;
    this._emitChange();
  }

  async _attachCdpTargetListeners() {
    this._detachCdpListeners();
    if (typeof this.runtime.onCdpEvent !== "function") return;

    const unsubCreated = this.runtime.onCdpEvent("Target.targetCreated", (params) => {
      if (params?.targetInfo?.type === "page") {
        void this.refreshTabs().catch(() => {});
      }
    });
    const unsubChanged = this.runtime.onCdpEvent("Target.targetInfoChanged", (params) => {
      if (params?.targetInfo?.type === "page") {
        void this.refreshTabs().catch(() => {});
      }
    });
    const unsubDestroyed = this.runtime.onCdpEvent("Target.targetDestroyed", (params) => {
      const deadId = params?.targetId || "";
      if (deadId) {
        this.tabSessions.delete(deadId);
      }
      void this._handleTargetDestroyed(deadId).catch(() => {});
    });
    const unsubDetached = this.runtime.onCdpEvent("Target.detachedFromTarget", (params) => {
      const sid = params?.sessionId || "";
      if (sid) {
        for (const [tid, mapped] of this.tabSessions.entries()) {
          if (mapped === sid) this.tabSessions.delete(tid);
        }
      }
    });
    const unsubNavigated = this.runtime.onCdpEvent("Page.frameNavigated", (params) => {
      if (!params?.frame?.parentId) {
        void this.refreshTabs().catch(() => {});
      }
    });
    const unsubInDoc = this.runtime.onCdpEvent("Page.navigatedWithinDocument", () => {
      void this.refreshTabs().catch(() => {});
    });

    this.cdpCleanups.push(
      unsubCreated,
      unsubChanged,
      unsubDestroyed,
      unsubDetached,
      unsubNavigated,
      unsubInDoc,
    );

    await this.runtime
      .sendCdp("Target.setDiscoverTargets", { discover: true })
      .catch(() => {});
  }

  async _handleTargetDestroyed(deadTargetId) {
    if (this.mode !== "docked" || this.expectingRuntimeTransition) return;
    if (deadTargetId && this.activeTargetId === deadTargetId) {
      this.activeTargetId = "";
    }
    try {
      const res = await this.runtime.sendCdp("Target.getTargets");
      const pages = (Array.isArray(res?.targetInfos) ? res.targetInfos : []).filter(
        (t) => t.type === "page",
      );
      if (pages.length === 0) {
        // Classic macOS behavior: user pressed Cmd+W on last Chrome window;
        // Chrome process stays alive with 0 page targets.
        this._markClosedByUser("");
        return;
      }
      await this.refreshTabs();
    } catch (err) {
      if (isWindowGoneError(err)) {
        this._markClosedByUser("");
      }
    }
  }

  _scheduleBoundsSync({ force = false } = {}) {
    if (this.disposed || this.mode !== "docked" || this.hostMinimized) return;
    this.pendingSync = true;
    if (force) this.pendingForce = true;

    if (this.syncInFlight) return;

    const elapsed = this.now() - this.lastSyncAt;
    if (this.syncThrottleMs === 0 || elapsed >= this.syncThrottleMs) {
      this._clearSyncTimer();
      void this._drainSyncQueue();
      return;
    }

    if (this.syncTimer === null) {
      const waitMs = Math.max(1, this.syncThrottleMs - elapsed);
      this.syncTimer = this.setTimeoutFn(() => {
        this.syncTimer = null;
        void this._drainSyncQueue();
      }, waitMs);
      this.syncTimer?.unref?.();
    }
  }

  async _drainSyncQueue({ ignoreThrottle = false } = {}) {
    if (this.disposed || this.syncInFlight) return;
    const run = (async () => {
      while (!this.disposed && this.mode === "docked") {
        if (this.pendingStateOp === "minimize") {
          this.pendingStateOp = null;
          this.pendingSync = false;
          this.pendingForce = false;
          try {
            await this.runtime.setWindowState(
              "minimized",
              this.activeTargetId || undefined,
            );
            if (this.lastAppliedBounds) {
              this.lastAppliedBounds = {
                ...this.lastAppliedBounds,
                windowState: "minimized",
              };
            }
          } catch (err) {
            if (isWindowGoneError(err)) {
              this._markClosedByUser("");
              return;
            }
            this.logError("Failed to minimize docked Chrome window", err);
          }
          continue;
        }

        if (this.pendingStateOp === "restore") {
          this.pendingStateOp = null;
          this.pendingSync = false;
          this.pendingForce = false;
          await this._applyBoundsNow({ force: true, restoreNormal: true });
          if (this.mode === "docked" && !this.hostMinimized) {
            await this._raiseChromeWindow();
          }
          continue;
        }

        if (!this.pendingSync || this.hostMinimized) {
          break;
        }
        const elapsed = this.now() - this.lastSyncAt;
        if (
          !ignoreThrottle &&
          !this.pendingForce &&
          this.syncThrottleMs > 0 &&
          elapsed < this.syncThrottleMs
        ) {
          break;
        }
        const force = this.pendingForce;
        this.pendingSync = false;
        this.pendingForce = false;
        await this._applyBoundsNow({ force });
      }
    })();

    this.syncInFlight = run;
    try {
      await run;
    } finally {
      if (this.syncInFlight === run) {
        this.syncInFlight = null;
      }
      if (
        !this.disposed &&
        this.mode === "docked" &&
        (this.pendingStateOp !== null || (this.pendingSync && !this.hostMinimized))
      ) {
        if (this.pendingStateOp !== null) {
          void this._drainSyncQueue();
        } else {
          this._scheduleBoundsSync({ force: this.pendingForce });
        }
      }
    }
  }

  async _applyBoundsNow({ force = false, restoreNormal = false } = {}) {
    if (this.disposed || this.mode !== "docked") return;
    const computed = this._computeCurrentBounds();
    if (!computed.valid) return;

    const targetBounds = {
      ...computed.bounds,
      ...(restoreNormal ? { windowState: "normal" } : {}),
    };

    const scaleChanged =
      computed.scaleFactor !== this.scaleFactor || computed.displayId !== this.displayId;
    this.scaleFactor = computed.scaleFactor;
    this.displayId = computed.displayId;

    const comparable = { ...computed.bounds, windowState: "normal" };
    if (!force && !scaleChanged && !restoreNormal && boundsEqual(this.lastAppliedBounds, comparable)) {
      return;
    }

    this.lastSyncAt = this.now();
    try {
      const result = await this.runtime.setWindowBounds(
        targetBounds,
        this.activeTargetId || undefined,
      );
      if (this.mode !== "docked") return;
      if (typeof result?.windowId === "number") {
        this.chromeWindowId = result.windowId;
      }
      this.lastAppliedBounds = comparable;
      if (scaleChanged) {
        this._emitChange();
      }
    } catch (err) {
      if (isWindowGoneError(err)) {
        this._markClosedByUser("");
        return;
      }
      this.logError("Failed to sync docked Chrome window bounds", err);
    }
  }

  async _raiseChromeWindow() {
    if (this.disposed || this.mode !== "docked" || this.hostMinimized) return;
    if (this.inputFocusSuppressed) return;
    const elapsed = this.now() - this.lastFocusRaiseAt;
    if (elapsed < this.focusCooldownMs) return;
    this.lastFocusRaiseAt = this.now();

    try {
      if (this.orderChromeWindow) {
        await this.orderChromeWindow({
          targetId: this.activeTargetId,
          windowId: this.chromeWindowId,
          runtime: this.runtime,
        });
        return;
      }
      if (this.activeTargetId) {
        await this.runtime.sendCdp("Target.activateTarget", {
          targetId: this.activeTargetId,
        });
      }
    } catch (err) {
      if (isWindowGoneError(err)) {
        this._markClosedByUser("");
      }
    }
  }

  _handleHostMinimize() {
    if (this.hostMinimized) return;
    this.hostMinimized = true;
    this._clearSyncTimer();
    this.pendingSync = false;
    this.pendingForce = false;
    if (this.mode === "docked") {
      this.pendingStateOp = "minimize";
      void this._drainSyncQueue();
    }
    this._emitChange();
  }

  _handleHostRestore() {
    const wasMinimized = this.hostMinimized;
    this.hostMinimized = false;
    if (this.mode === "docked") {
      if (wasMinimized) {
        this.pendingStateOp = "restore";
        void this._drainSyncQueue();
      } else {
        this._scheduleBoundsSync({ force: true });
      }
    }
    this._emitChange();
  }

  _handleHostFocus() {
    this.hostFocused = true;
    if (this.mode !== "docked" || this.hostMinimized) return;
    this._scheduleBoundsSync({ force: false });
    void this._raiseChromeWindow();
  }

  _handleHostEnterFullScreen() {
    this.hostFullScreen = true;
    this._emitChange();
    if (this.mode === "docked" && !this.hostMinimized && this.platform !== "darwin") {
      this._scheduleBoundsSync({ force: true });
    }
  }

  _handleHostLeaveFullScreen() {
    this.hostFullScreen = false;
    this._emitChange();
    if (this.mode === "docked" && !this.hostMinimized) {
      this.pendingStateOp = "restore";
      void this._drainSyncQueue();
    }
  }

  _handleDisplayChange() {
    if (this.mode !== "docked" || this.hostMinimized) return;
    this._scheduleBoundsSync({ force: true });
  }

  handleSpaceChange() {
    if (this.disposed || this.mode !== "docked" || this.hostMinimized) return;
    this._scheduleBoundsSync({ force: true });
  }

  _handleHostClosed() {
    this._clearSyncTimer();
    this._detachHostWindow();
    this._detachCdpListeners();
    if (this.mode === "docked" || this.mode === "docking") {
      this.mode = "idle";
      this.chromeWindowId = null;
      this.lastAppliedBounds = null;
      this.tabs = [];
      this.activeTargetId = "";
      this.canGoBack = false;
      this.canGoForward = false;
      this._emitChange();
    }
  }

  /**
   * Flushes any scheduled throttled bounds sync immediately (useful for tests
   * and final settle checkpoints).
   */
  async flushSync() {
    this._clearSyncTimer();
    if (this.syncInFlight) {
      await this.syncInFlight;
    }
    if (this.pendingStateOp !== null || (this.pendingSync && !this.hostMinimized)) {
      await this._drainSyncQueue({ ignoreThrottle: true });
    }
    if (this.syncInFlight) {
      await this.syncInFlight;
    }
  }

  // ---------------------------------------------------------------------------
  // Tab Strip & Navigation Toolbar CDP Wiring
  // ---------------------------------------------------------------------------

  async _ensureTabSession(targetId) {
    const existing = this.tabSessions.get(targetId);
    if (existing) return existing;
    const inFlight = this.tabAttachPromises.get(targetId);
    if (inFlight) return inFlight;
    const attachPromise = (async () => {
      const attached = await this.runtime.sendCdp("Target.attachToTarget", {
        targetId,
        flatten: true,
      });
      const sessionId = attached?.sessionId || "";
      if (!sessionId) {
        throw new Error("Could not attach CDP session to browser tab.");
      }
      this.tabSessions.set(targetId, sessionId);
      await this.runtime.sendCdp("Page.enable", {}, { sessionId }).catch(() => {});
      return sessionId;
    })();
    this.tabAttachPromises.set(targetId, attachPromise);
    try {
      return await attachPromise;
    } finally {
      if (this.tabAttachPromises.get(targetId) === attachPromise) {
        this.tabAttachPromises.delete(targetId);
      }
    }
  }

  async _sendTabCdp(targetId, method, params = {}) {
    let sessionId = await this._ensureTabSession(targetId);
    try {
      return await this.runtime.sendCdp(method, params, { sessionId });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || "");
      if (/session with given id not found/i.test(msg)) {
        this.tabSessions.delete(targetId);
        sessionId = await this._ensureTabSession(targetId);
        return this.runtime.sendCdp(method, params, { sessionId });
      }
      throw err;
    }
  }

  async _readNavHistoryFlags(targetId) {
    if (!targetId) return { canGoBack: false, canGoForward: false };
    try {
      const hist = await this._sendTabCdp(targetId, "Page.getNavigationHistory");
      const entries = Array.isArray(hist?.entries) ? hist.entries : [];
      const currentIndex = Number.isInteger(hist?.currentIndex) ? hist.currentIndex : 0;
      return {
        canGoBack: currentIndex > 0,
        canGoForward: currentIndex >= 0 && currentIndex < entries.length - 1,
      };
    } catch {
      return { canGoBack: false, canGoForward: false };
    }
  }

  async refreshTabs({ silent = false } = {}) {
    if (!this.runtime.isRunning?.()) {
      return this.status();
    }
    const res = await this.runtime.sendCdp("Target.getTargets");
    const pages = (Array.isArray(res?.targetInfos) ? res.targetInfos : []).filter(
      (t) => t.type === "page",
    );
    if (pages.length === 0 && this.mode === "docked") {
      this._markClosedByUser("");
      return this.status();
    }
    if (!pages.some((p) => p.targetId === this.activeTargetId)) {
      this.activeTargetId = pages[0]?.targetId || "";
    }
    const nextTabs = pages.map((p) => ({
      targetId: p.targetId,
      url: p.url || "",
      title: p.title || "",
      active: p.targetId === this.activeTargetId,
    }));
    const navFlags = await this._readNavHistoryFlags(this.activeTargetId);
    const changed =
      !tabsEqual(this.tabs, nextTabs) ||
      this.canGoBack !== navFlags.canGoBack ||
      this.canGoForward !== navFlags.canGoForward;

    this.tabs = nextTabs;
    this.canGoBack = navFlags.canGoBack;
    this.canGoForward = navFlags.canGoForward;
    if (changed && !silent) {
      this._emitChange();
    }
    return this.status();
  }

  async newTab(rawUrl = "") {
    const url = rawUrl ? normalizeOmniboxInput(rawUrl) : "about:blank";
    const created = await this.runtime.sendCdp("Target.createTarget", { url });
    if (created?.targetId) {
      this.activeTargetId = created.targetId;
      await this.runtime
        .sendCdp("Target.activateTarget", { targetId: created.targetId })
        .catch(() => {});
    }
    await this.refreshTabs({ silent: true });
    if (this.mode === "docked" && !this.hostMinimized) {
      this._scheduleBoundsSync({ force: true });
    }
    this._emitChange();
    return this.status();
  }

  async activateTab(targetId) {
    if (typeof targetId !== "string" || !targetId.trim()) {
      throw new Error("targetId is required to activate a tab.");
    }
    const cleanId = targetId.trim();
    await this.runtime.sendCdp("Target.activateTarget", { targetId: cleanId });
    this.activeTargetId = cleanId;
    await this.refreshTabs({ silent: true });
    this._emitChange();
    return this.status();
  }

  async closeTab(targetId) {
    const victimId =
      typeof targetId === "string" && targetId.trim()
        ? targetId.trim()
        : this.activeTargetId;
    if (!victimId) {
      throw new Error("No tab to close.");
    }
    this.tabSessions.delete(victimId);
    await this.runtime.sendCdp("Target.closeTarget", { targetId: victimId });
    if (this.activeTargetId === victimId) {
      this.activeTargetId = "";
    }
    await this.refreshTabs({ silent: true });
    this._emitChange();
    return this.status();
  }

  async _resolveActiveTabId(targetId) {
    if (typeof targetId === "string" && targetId.trim()) {
      return targetId.trim();
    }
    if (this.activeTargetId) return this.activeTargetId;
    await this.refreshTabs({ silent: true });
    if (!this.activeTargetId) {
      throw new Error("No active browser tab.");
    }
    return this.activeTargetId;
  }

  async navigate(rawUrl, targetId = "") {
    const url = normalizeOmniboxInput(rawUrl);
    const tid = await this._resolveActiveTabId(targetId);
    const navRes = await this._sendTabCdp(tid, "Page.navigate", { url });
    if (navRes?.errorText) {
      throw new Error(`Navigation failed: ${navRes.errorText}`);
    }
    this.activeTargetId = tid;
    this.tabs = this.tabs.map((t) =>
      t.targetId === tid ? { ...t, url, active: true } : { ...t, active: false },
    );
    await this.refreshTabs({ silent: true });
    this._emitChange();
    return this.status();
  }

  async goBack(targetId = "") {
    return this._stepHistory(-1, targetId);
  }

  async goForward(targetId = "") {
    return this._stepHistory(1, targetId);
  }

  async _stepHistory(delta, targetId = "") {
    const tid = await this._resolveActiveTabId(targetId);
    const hist = await this._sendTabCdp(tid, "Page.getNavigationHistory");
    const entries = Array.isArray(hist?.entries) ? hist.entries : [];
    const nextIndex = (Number.isInteger(hist?.currentIndex) ? hist.currentIndex : 0) + delta;
    if (nextIndex < 0 || nextIndex >= entries.length) {
      return this.status();
    }
    await this._sendTabCdp(tid, "Page.navigateToHistoryEntry", {
      entryId: entries[nextIndex].id,
    });
    await this.refreshTabs({ silent: true });
    this._emitChange();
    return this.status();
  }

  async reload(targetId = "") {
    const tid = await this._resolveActiveTabId(targetId);
    await this._sendTabCdp(tid, "Page.reload", {});
    await this.refreshTabs({ silent: true });
    this._emitChange();
    return this.status();
  }

  dispose() {
    this.disposed = true;
    this.dockGeneration += 1;
    this._clearSyncTimer();
    this._detachHostWindow();
    this._detachCdpListeners();
  }
}

module.exports = {
  DOCK_PREFS_FILENAME,
  DEFAULT_FOCUS_COOLDOWN_MS,
  DEFAULT_SYNC_THROTTLE_MS,
  MIN_DOCK_HEIGHT,
  MIN_DOCK_WIDTH,
  DockController,
  computeDockedChromeBounds,
  normalizeOmniboxInput,
};
