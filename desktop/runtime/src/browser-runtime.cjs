"use strict";

const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { CdpPipeClient } = require("./cdp-pipe.cjs");
const { discoverChromiumBrowsers } = require("./chromium-discovery.cjs");

const DEFAULT_PROFILE_DIRNAME = "browser-profile";
const DEFAULT_DOWNLOADS_DIRNAME = "downloads";
const ALLOWED_WINDOW_STATES = Object.freeze(["normal", "minimized", "fullscreen"]);
const ALLOWED_DOWNLOAD_BEHAVIORS = Object.freeze(["allow", "allowAndName", "deny"]);
const SHUTDOWN_CDP_GRACE_MS = 1_500;
const SHUTDOWN_SIGTERM_GRACE_MS = 2_000;
const SHUTDOWN_SIGKILL_GRACE_MS = 1_000;
const READY_TIMEOUT_MS = 15_000;

const SYNC_DISCLOSURE =
  "Google sign-in and Chrome Sync are optional inside Ditto's browser profile. Sync stays off unless you turn it on in Chrome; if enabled, Chrome syncs bookmarks/passwords to your Google Account and revoking this Mac wipes only the local profile folder.";

function defaultDittoProfileDir(
  platform = process.platform,
  homeDir = os.homedir(),
  userDataDir = "",
  env = process.env,
) {
  if (userDataDir && (platform !== "darwin" || env?.DITTO_DESKTOP_USER_DATA_DIR)) {
    return path.join(userDataDir, DEFAULT_PROFILE_DIRNAME);
  }
  if (platform === "darwin") {
    return path.join(homeDir, "Library", "Application Support", "Ditto", DEFAULT_PROFILE_DIRNAME);
  }
  if (platform === "win32") {
    const appData =
      (typeof env?.APPDATA === "string" && env.APPDATA.trim()) ||
      path.join(homeDir, "AppData", "Roaming");
    return path.join(appData, "Ditto", DEFAULT_PROFILE_DIRNAME);
  }
  return path.join(homeDir, ".ditto", DEFAULT_PROFILE_DIRNAME);
}

function validateAppModeUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return "about:blank";
  const trimmed = raw.trim();
  if (trimmed === "about:blank") return trimmed;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid appMode URL: only http(s) URLs or about:blank are allowed.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Invalid appMode URL: only http(s) URLs or about:blank are allowed.");
  }
  return parsed.toString();
}

function normalizeWindowBoundsInput(bounds) {
  if (!bounds || typeof bounds !== "object" || Array.isArray(bounds)) {
    throw new Error("windowBounds must be an object with finite numeric geometry or windowState.");
  }
  const geometry = {};
  if (bounds.left !== undefined) {
    if (!Number.isFinite(bounds.left)) throw new Error("windowBounds.left must be finite.");
    geometry.left = Math.round(bounds.left);
  }
  if (bounds.top !== undefined) {
    if (!Number.isFinite(bounds.top)) throw new Error("windowBounds.top must be finite.");
    geometry.top = Math.round(bounds.top);
  }
  if (bounds.width !== undefined) {
    if (!Number.isFinite(bounds.width) || bounds.width < 100) {
      throw new Error("windowBounds.width must be a finite number >= 100.");
    }
    geometry.width = Math.round(bounds.width);
  }
  if (bounds.height !== undefined) {
    if (!Number.isFinite(bounds.height) || bounds.height < 100) {
      throw new Error("windowBounds.height must be a finite number >= 100.");
    }
    geometry.height = Math.round(bounds.height);
  }
  let windowState = "";
  if (bounds.windowState !== undefined) {
    const clean = typeof bounds.windowState === "string" ? bounds.windowState.trim().toLowerCase() : "";
    if (!ALLOWED_WINDOW_STATES.includes(clean)) {
      throw new Error(
        `Invalid windowState "${bounds.windowState}". Must be one of: ${ALLOWED_WINDOW_STATES.join(", ")}.`,
      );
    }
    windowState = clean;
  }
  if (Object.keys(geometry).length === 0 && !windowState) {
    throw new Error(
      "windowBounds must specify at least one of left, top, width, height, or windowState.",
    );
  }
  return { geometry, windowState };
}

/**
 * Ensures `profileDir` exists with 0700 permissions and rejects symlinks
 * anywhere on the leaf directory (matching desktop/identity/tailnet.ts hygiene).
 */
async function ensureSafeProfileDir(profileDir) {
  const resolved = path.resolve(profileDir);
  const parent = path.dirname(resolved);
  await fsp.mkdir(parent, { recursive: true, mode: 0o700 });
  try {
    const stat = await fsp.lstat(resolved);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error(`Refusing unsafe browser profile path: ${resolved}`);
    }
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
    await fsp.mkdir(resolved, { mode: 0o700 });
  }
  await fsp.chmod(resolved, 0o700).catch(() => {
    // POSIX permissions are ignored on Windows.
  });
  const realParent = await fsp.realpath(parent);
  const realProfile = await fsp.realpath(resolved);
  const expected = path.join(realParent, path.basename(resolved));
  const matches =
    process.platform === "win32"
      ? realProfile.toLowerCase() === expected.toLowerCase()
      : realProfile === expected;
  if (!matches) {
    throw new Error(`Refusing symlinked browser profile path: ${resolved}`);
  }
  return realProfile;
}

/**
 * Builds Chrome launch arguments for Ditto's isolated daily-driver profile.
 *
 * Security & product invariants (local-browser-decision.md §3.4 & §6.2):
 * - ALWAYS uses `--user-data-dir=<profileDir>` and `--remote-debugging-pipe`
 *   (zero TCP debug port, zero DevToolsActivePort).
 * - NEVER passes `--remote-debugging-port`.
 * - NEVER passes `--enable-automation`, which shows the automated-test infobar.
 *   Sites can still see `navigator.webdriver === true`: the debugging pipe
 *   turns it on by itself.
 * - NEVER passes `--disable-sync` (Google Sign-In and Chrome Sync remain
 *   user-opt-in with disclosure).
 * - Supports `appMode` (`--app=<url>`) and initial `windowBounds` so docked
 *   mode can position and size the Chrome window without rework.
 */
function buildSystemChromeArgs(profileDir, options = {}) {
  const args = [
    `--user-data-dir=${profileDir}`,
    "--remote-debugging-pipe",
    "--no-first-run",
    "--no-default-browser-check",
  ];

  if (options.windowBounds) {
    const { geometry: b } = normalizeWindowBoundsInput(options.windowBounds);
    if (b.left !== undefined && b.top !== undefined) {
      args.push(`--window-position=${b.left},${b.top}`);
    }
    if (b.width !== undefined && b.height !== undefined) {
      args.push(`--window-size=${b.width},${b.height}`);
    }
  }

  if (options.headless) {
    args.push("--headless=new", "--disable-gpu");
    if (options.noSandbox) {
      args.push("--no-sandbox");
    }
  }

  if (options.appMode) {
    const appUrl =
      typeof options.appMode === "string"
        ? validateAppModeUrl(options.appMode)
        : validateAppModeUrl(options.initialUrl || "about:blank");
    args.push(`--app=${appUrl}`);
  } else if (typeof options.initialUrl === "string" && options.initialUrl.trim()) {
    args.push(validateAppModeUrl(options.initialUrl));
  }

  return args;
}

function delay(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
  });
}

function waitForExit(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      child.removeListener("exit", onExit);
      resolve(false);
    }, timeoutMs);
    timer.unref?.();
    child.once("exit", onExit);
  });
}

/**
 * Terminates ONLY the child process (or detached process group) spawned by
 * this BrowserRuntime instance. Never kills by binary name or touches any
 * other Chrome profile or user window.
 */
function signalSpawnedTree(child, signal, detached, deps = {}) {
  if (!child || typeof child.pid !== "number" || child.pid <= 1) return;
  const platform = deps.platform ?? process.platform;
  const execFileImpl = deps.execFile ?? execFile;
  if (platform === "win32" && signal === "SIGKILL") {
    try {
      execFileImpl(
        "taskkill",
        ["/PID", String(child.pid), "/T", "/F"],
        { windowsHide: true, timeout: 3_000 },
        (error) => {
          if (error) {
            try {
              child.kill(signal);
            } catch {
              // Already exited.
            }
          }
        },
      );
    } catch {
      try {
        child.kill(signal);
      } catch {
        // Already exited.
      }
    }
    return;
  }
  if (detached && platform !== "win32") {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // Fall through to direct child signal if process group already exited.
    }
  }
  try {
    child.kill(signal);
  } catch {
    // Already exited.
  }
}

/**
 * SystemChromeCdpRuntime implements the swappable `BrowserRuntime` interface
 * backed by the user's installed Google Chrome (or Brave/Edge/Vivaldi fallback)
 * in a dedicated `0700` Ditto profile over `--remote-debugging-pipe`.
 *
 * Clean seams left for follow-up phases:
 * - P4c (Chrome importer): `getProfileDir()`, `sendCdp("Storage.setCookies", ...)`
 * - P4d (Side panel / Companion Extension / Launcher shim):
 *   `getCompanionExtensionSeam()`, `registerExtensionBridge(bridge)`
 * - Docked mode: `launch({ appMode, windowBounds })`, `getWindowBounds()`,
 *   `setWindowBounds()`, `setWindowState()`
 */
class SystemChromeCdpRuntime {
  constructor({
    profileDir = "",
    downloadsDir = "",
    downloadBehavior = "allow",
    userDataDir = "",
    platform = process.platform,
    homeDir = os.homedir(),
    discover = discoverChromiumBrowsers,
    spawnProcess = null,
    createCdpClient = null,
    onChange = () => {},
    logError = () => {},
    readyTimeoutMs = READY_TIMEOUT_MS,
  } = {}) {
    this.platform = platform;
    this.homeDir = homeDir;
    this.userDataDir = userDataDir;
    this.profileDir = profileDir || defaultDittoProfileDir(platform, homeDir, userDataDir);
    const cleanBehavior =
      typeof downloadBehavior === "string" ? downloadBehavior.trim() : "allow";
    if (!ALLOWED_DOWNLOAD_BEHAVIORS.includes(cleanBehavior)) {
      throw new Error(
        `Invalid downloadBehavior "${downloadBehavior}". Must be one of: ${ALLOWED_DOWNLOAD_BEHAVIORS.join(", ")}.`,
      );
    }
    this.downloadBehavior = cleanBehavior;
    this.downloadsDir =
      typeof downloadsDir === "string" && downloadsDir.trim()
        ? downloadsDir.trim()
        : path.join(this.profileDir, DEFAULT_DOWNLOADS_DIRNAME);
    this.discover = typeof discover === "function" ? discover : discoverChromiumBrowsers;
    this.spawnProcess = typeof spawnProcess === "function" ? spawnProcess : null;
    this.createCdpClient =
      typeof createCdpClient === "function"
        ? createCdpClient
        : (w, r) => new CdpPipeClient(w, r);
    this.onChange = typeof onChange === "function" ? onChange : () => {};
    this.logError = typeof logError === "function" ? logError : () => {};
    this.readyTimeoutMs = readyTimeoutMs;

    this.state = "stopped"; // "stopped" | "starting" | "running" | "crashed" | "missing_browser"
    this.child = null;
    this.childDetached = false;
    this.cdp = null;
    this.launchPromise = null;
    this.generation = 0;
    this.binaryPath = "";
    this.browserName = "";
    this.appMode = false;
    this.lastLaunchOptions = {};
    this.lastError = "";
    this.lastExitCode = null;
    this.lastExitSignal = null;
    this.automationPaused = false;
    this.extensionBridge = null; // Seam for P4d Companion Extension / Native Messaging
  }

  getProfileDir() {
    return this.profileDir;
  }

  getDownloadsDir() {
    return this.downloadsDir;
  }

  getCompanionExtensionSeam() {
    return {
      profileDir: this.profileDir,
      bridgeConnected: Boolean(this.extensionBridge),
      syncDisclosure: SYNC_DISCLOSURE,
    };
  }

  registerExtensionBridge(bridge) {
    this.extensionBridge = bridge || null;
  }

  discoverBrowsers() {
    return this.discover({
      platform: this.platform,
      homeDir: this.homeDir,
    });
  }

  isRunning() {
    return this.state === "running" && Boolean(this.cdp) && !this.cdp.isClosed;
  }

  status() {
    const discovery = this.discoverBrowsers();
    return {
      runtimeKind: "system-chrome-cdp-pipe",
      state: this.state,
      running: this.isRunning(),
      pid: this.child?.pid ?? null,
      binaryPath: this.binaryPath || discovery.recommended?.binaryPath || "",
      browserName: this.browserName || discovery.recommended?.name || "",
      chromeInstalled: discovery.chromeInstalled,
      fallbackBrowsers: discovery.fallbacks.map((b) => ({
        id: b.id,
        name: b.name,
        binaryPath: b.binaryPath,
      })),
      installPrompt: discovery.installPrompt,
      profileDir: this.profileDir,
      downloadsDir: this.downloadsDir,
      downloadBehavior: this.downloadBehavior,
      appMode: this.appMode,
      automationPaused: this.automationPaused,
      syncDisclosure: SYNC_DISCLOSURE,
      lastExitCode: this.lastExitCode,
      lastExitSignal: this.lastExitSignal,
      error: this.lastError,
    };
  }

  _emitChange() {
    try {
      this.onChange(this.status());
    } catch (err) {
      this.logError("BrowserRuntime onChange callback failed", err);
    }
  }

  /**
   * Launches the single Ditto-controlled Chrome instance (or returns the
   * existing running instance if already alive). Concurrent launch calls
   * coalesce onto one startup promise so only one browser runs per Mac.
   */
  async launch(options = {}) {
    if (this.isRunning()) {
      this.automationPaused = false;
      if (options.windowBounds) {
        await this.setWindowBounds(options.windowBounds).catch(() => {});
      }
      return this.status();
    }
    if (this.launchPromise) {
      const requestedBinary = typeof options.binaryPath === "string" ? options.binaryPath.trim() : "";
      const incompatBinary =
        requestedBinary &&
        this.lastLaunchOptions?.binaryPath &&
        requestedBinary !== this.lastLaunchOptions.binaryPath;
      const incompatAppMode =
        options.appMode !== undefined &&
        Boolean(options.appMode) !== Boolean(this.lastLaunchOptions?.appMode);
      const incompatUrl =
        typeof options.initialUrl === "string" &&
        options.initialUrl.trim() &&
        options.initialUrl.trim() !== (this.lastLaunchOptions?.initialUrl || "");
      if (incompatBinary || incompatAppMode || incompatUrl) {
        const err = new Error(
          "A browser launch with different startup options is already in progress; call relaunch() after it completes.",
        );
        err.code = "incompatible_launch_options";
        throw err;
      }
      const status = await this.launchPromise;
      if (options.windowBounds && this.isRunning()) {
        await this.setWindowBounds(options.windowBounds).catch(() => {});
      }
      return status;
    }

    const gen = ++this.generation;
    const run = this._launchInternal(gen, options);
    this.launchPromise = run;
    try {
      return await run;
    } finally {
      if (this.launchPromise === run) {
        this.launchPromise = null;
      }
    }
  }

  async ensureRunning(options = {}) {
    if (this.isRunning()) return this.status();
    return this.launch({ ...this.lastLaunchOptions, ...options });
  }

  async relaunch(options = {}) {
    await this.close("relaunch");
    return this.launch({ ...this.lastLaunchOptions, ...options });
  }

  async _launchInternal(gen, options) {
    // If a previous stopAutomation({ closeBrowser: false }) retained a live
    // Chrome child on this profile, terminate it before spawning a replacement
    // so we neither lose child ownership nor collide on the Chrome profile lock.
    if (this.child) {
      const retainedChild = this.child;
      const retainedDetached = this.childDetached;
      const retainedCdp = this.cdp;
      this.child = null;
      this.childDetached = false;
      this.cdp = null;
      await this._terminateChild(retainedChild, retainedDetached, retainedCdp);
      if (gen !== this.generation) {
        throw new Error("Browser launch cancelled.");
      }
    }

    this.automationPaused = false;
    this.lastError = "";
    this.lastExitCode = null;
    this.lastExitSignal = null;

    const discovery = this.discoverBrowsers();
    let binaryPath = typeof options.binaryPath === "string" ? options.binaryPath.trim() : "";
    let browserName = "";
    if (binaryPath) {
      const matched = discovery.all.find((b) => b.binaryPath === binaryPath);
      if (!matched) {
        const err = new Error("Requested browser binary does not match any verified installed browser.");
        err.code = "unverified_browser_binary";
        this.lastError = err.message;
        this._emitChange();
        throw err;
      }
      browserName = matched.name;
    } else if (discovery.recommended) {
      binaryPath = discovery.recommended.binaryPath;
      browserName = discovery.recommended.name;
    }

    if (!binaryPath) {
      this.state = "missing_browser";
      this.lastError = discovery.installPrompt.message;
      this._emitChange();
      const err = new Error(discovery.installPrompt.message);
      err.code = "browser_not_installed";
      err.installPrompt = discovery.installPrompt;
      throw err;
    }

    const safeProfileDir = await ensureSafeProfileDir(this.profileDir);
    if (gen !== this.generation) {
      throw new Error("Browser launch cancelled.");
    }
    let safeDownloadsDir = "";
    if (this.downloadBehavior !== "deny") {
      safeDownloadsDir = await ensureSafeProfileDir(this.downloadsDir);
      if (gen !== this.generation) {
        throw new Error("Browser launch cancelled.");
      }
    }

    const args = buildSystemChromeArgs(safeProfileDir, options);
    this.state = "starting";
    this.binaryPath = binaryPath;
    this.browserName = browserName;
    this.appMode = Boolean(options.appMode);
    this.lastLaunchOptions = {
      binaryPath: options.binaryPath,
      appMode: options.appMode,
      initialUrl: options.initialUrl,
      headless: Boolean(options.headless),
      noSandbox: Boolean(options.noSandbox),
      windowBounds: options.windowBounds,
    };
    this._emitChange();

    const detached = this.platform !== "win32" && !this.spawnProcess;
    let child;
    try {
      if (this.spawnProcess) {
        child = this.spawnProcess(binaryPath, args, {
          stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"],
          detached: false,
        });
      } else {
        child = spawn(binaryPath, args, {
          stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"],
          detached,
          windowsHide: false,
        });
      }
    } catch (err) {
      this.state = "stopped";
      this.lastError = err instanceof Error ? err.message : "Failed to spawn browser.";
      this._emitChange();
      throw err;
    }

    if (!child || !child.stdio || !child.stdio[3] || !child.stdio[4]) {
      signalSpawnedTree(child, "SIGTERM", detached);
      this.state = "stopped";
      this.lastError = "Browser did not expose CDP pipe streams (fd 3/4).";
      this._emitChange();
      throw new Error(this.lastError);
    }

    this.child = child;
    this.childDetached = detached;

    let stderrTail = "";
    child.stderr?.on("data", (chunk) => {
      if (stderrTail.length < 4096) {
        stderrTail += chunk.toString("utf8");
      }
    });

    const cdp = this.createCdpClient(child.stdio[3], child.stdio[4]);
    this.cdp = cdp;

    const handleUnexpectedExit = (code, signal) => {
      if (this.child !== child) return;
      const wasRunning = this.state === "running";
      this.child = null;
      this.childDetached = false;
      this.lastExitCode = code;
      this.lastExitSignal = signal;
      if (this.cdp === cdp) {
        this.cdp = null;
        cdp.close("Browser process exited.");
      }
      if (gen !== this.generation) {
        this.state = "stopped";
      } else if (wasRunning && (code !== 0 || signal !== null)) {
        this.state = "crashed";
        this.lastError = `Browser exited unexpectedly (code=${code}, signal=${signal}).`;
      } else {
        this.state = "stopped";
      }
      this._emitChange();
    };

    child.once("error", (err) => {
      if (this.child !== child) return;
      this.lastError = err instanceof Error ? err.message : "Browser process error.";
      handleUnexpectedExit(-1, null);
    });
    child.once("exit", handleUnexpectedExit);
    cdp.onClose(() => {
      if (this.cdp !== cdp) return;
      this.cdp = null;
      if (this.state === "running") {
        this.state = this.child ? "crashed" : "stopped";
        this._emitChange();
      }
    });

    try {
      // Prove CDP pipe is responsive and wait for at least one browser version handshake.
      await cdp.send("Browser.getVersion", {}, { timeoutMs: this.readyTimeoutMs });
      if (gen !== this.generation || this.cdp !== cdp) {
        throw new Error("Browser launch cancelled.");
      }
      // Enforce Ditto-owned download directory or deny policy before any page action runs (DITTO-3589).
      const downloadParams =
        this.downloadBehavior === "deny"
          ? { behavior: "deny" }
          : { behavior: this.downloadBehavior, downloadPath: safeDownloadsDir };
      await cdp.send("Browser.setDownloadBehavior", downloadParams, {
        timeoutMs: this.readyTimeoutMs,
      });
      if (gen !== this.generation || this.cdp !== cdp) {
        throw new Error("Browser launch cancelled.");
      }
      // Verify no DevToolsActivePort TCP file was created by this launch.
      const tcpPortFile = path.join(safeProfileDir, "DevToolsActivePort");
      if (fs.existsSync(tcpPortFile)) {
        await fsp.rm(tcpPortFile, { force: true }).catch(() => {});
      }
      this.state = "running";
      this._emitChange();

      if (options.windowBounds) {
        await this.setWindowBounds(options.windowBounds).catch(() => {});
      }
      return this.status();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const formattedErr = stderrTail.trim()
        ? `${msg} (${stderrTail.trim().slice(0, 300)})`
        : msg;
      // If stopAutomation() or a newer launch superseded this generation, do
      // not kill the retained/replacement child or overwrite newer runtime state.
      if (gen !== this.generation) {
        throw new Error(formattedErr);
      }
      await this._terminateChild(child, detached, cdp);
      if (gen !== this.generation) {
        throw new Error(formattedErr);
      }
      this.lastError = formattedErr;
      if (this.child === child) this.child = null;
      if (this.cdp === cdp) this.cdp = null;
      this.state = "stopped";
      this._emitChange();
      throw new Error(this.lastError);
    }
  }

  async sendCdp(method, params = {}, opts = {}) {
    if (!this.isRunning()) {
      throw new Error("Local browser runtime is not running.");
    }
    return this.cdp.send(method, params, opts);
  }

  onCdpEvent(method, listener) {
    if (!this.cdp) return () => {};
    return this.cdp.onEvent(method, listener);
  }

  /**
   * Resolves a page target ID (or the first available page target when omitted)
   * for window-placement CDP commands.
   */
  async _resolveWindowTargetId(targetId) {
    if (typeof targetId === "string" && targetId.trim()) {
      return targetId.trim();
    }
    const res = await this.sendCdp("Target.getTargets");
    const targets = Array.isArray(res?.targetInfos) ? res.targetInfos : [];
    const page = targets.find((t) => t.type === "page") || targets[0];
    if (!page || !page.targetId) {
      throw new Error("No active browser window target found.");
    }
    return page.targetId;
  }

  /**
   * Returns `{ windowId, bounds: { left, top, width, height, windowState } }`
   * via CDP `Browser.getWindowForTarget` (seam for future docked mode).
   */
  async getWindowBounds(targetId) {
    const resolvedTargetId = await this._resolveWindowTargetId(targetId);
    const res = await this.sendCdp("Browser.getWindowForTarget", {
      targetId: resolvedTargetId,
    });
    if (!res || typeof res.windowId !== "number" || !res.bounds) {
      throw new Error("CDP Browser.getWindowForTarget returned invalid window bounds.");
    }
    return {
      windowId: res.windowId,
      targetId: resolvedTargetId,
      bounds: {
        left: res.bounds.left,
        top: res.bounds.top,
        width: res.bounds.width,
        height: res.bounds.height,
        windowState: res.bounds.windowState || "normal",
      },
    };
  }

  /**
   * Positions and/or resizes the Ditto-profile Chrome window via CDP
   * `Browser.getWindowForTarget` + `Browser.setWindowBounds`.
   */
  async setWindowBounds(bounds, targetId) {
    const { geometry, windowState } = normalizeWindowBoundsInput(bounds);
    const current = await this.getWindowBounds(targetId);
    const hasGeometry = Object.keys(geometry).length > 0;
    if (hasGeometry) {
      // Chromium rejects geometry updates while minimized or fullscreen; normalize first.
      if (current.bounds.windowState && current.bounds.windowState !== "normal") {
        await this.sendCdp("Browser.setWindowBounds", {
          windowId: current.windowId,
          bounds: { windowState: "normal" },
        });
      }
      await this.sendCdp("Browser.setWindowBounds", {
        windowId: current.windowId,
        bounds: geometry,
      });
    }
    if (windowState) {
      await this.sendCdp("Browser.setWindowBounds", {
        windowId: current.windowId,
        bounds: { windowState },
      });
    }
    return this.getWindowBounds(current.targetId);
  }

  /**
   * Sets the Ditto-profile Chrome window state (`"normal"`, `"minimized"`, or
   * `"fullscreen"`) via CDP `Browser.getWindowForTarget` + `Browser.setWindowBounds`.
   */
  async setWindowState(windowState, targetId) {
    const clean = typeof windowState === "string" ? windowState.trim().toLowerCase() : "";
    if (!ALLOWED_WINDOW_STATES.includes(clean)) {
      throw new Error(
        `Invalid windowState "${windowState}". Must be one of: ${ALLOWED_WINDOW_STATES.join(", ")}.`,
      );
    }
    const current = await this.getWindowBounds(targetId);
    await this.sendCdp("Browser.setWindowBounds", {
      windowId: current.windowId,
      bounds: { windowState: clean },
    });
    return this.getWindowBounds(current.targetId);
  }

  /**
   * Kill switch: immediately severs CDP automation control and cancels all
   * pending CDP calls without touching any other Chrome profile or user window.
   * By default keeps manual user tabs open or closes only the Ditto pipe;
   * pass `{ closeBrowser: true }` to also shut down our spawned Ditto Chrome tree.
   */
  async stopAutomation(reason = "stopped", { closeBrowser = false } = {}) {
    this.automationPaused = true;
    this.generation += 1;
    this.launchPromise = null;
    if (closeBrowser) {
      await this.close(reason);
      return this.status();
    }
    const cdp = this.cdp;
    this.cdp = null;
    if (cdp) {
      cdp.close(`Automation stopped: ${reason}`);
    }
    if (this.state === "running" || this.state === "starting") {
      this.state = "stopped";
    }
    this._emitChange();
    return this.status();
  }

  /**
   * Cleanly shuts down ONLY the Ditto-profile Chrome process tree launched by
   * this runtime (CDP Browser.close -> SIGTERM -> SIGKILL on our child PID/PGID).
   * Never touches the user's everyday Chrome windows or profiles.
   */
  async close(reason = "closed") {
    this.generation += 1;
    this.launchPromise = null;
    const child = this.child;
    const detached = this.childDetached;
    const cdp = this.cdp;
    this.child = null;
    this.childDetached = false;
    this.cdp = null;
    await this._terminateChild(child, detached, cdp, reason);
    this.state = "stopped";
    this._emitChange();
    return this.status();
  }

  async _terminateChild(child, detached, cdp, reason = "shutdown") {
    let sentCdpClose = false;
    if (cdp && !cdp.isClosed) {
      sentCdpClose = true;
      try {
        await Promise.race([
          cdp.send("Browser.close", {}, { timeoutMs: SHUTDOWN_CDP_GRACE_MS }),
          delay(SHUTDOWN_CDP_GRACE_MS),
        ]);
      } catch {
        // Fall through to signal termination.
      }
      cdp.close(reason);
    }
    if (!child) return;
    if (child.exitCode !== null || child.signalCode !== null) return;
    if (sentCdpClose && (await waitForExit(child, SHUTDOWN_SIGTERM_GRACE_MS))) return;
    signalSpawnedTree(child, "SIGTERM", detached);
    if (await waitForExit(child, SHUTDOWN_SIGTERM_GRACE_MS)) return;
    signalSpawnedTree(child, "SIGKILL", detached);
    await waitForExit(child, SHUTDOWN_SIGKILL_GRACE_MS);
  }

  /**
   * Device revocation / user reset: shuts down our spawned Ditto Chrome tree
   * and deletes the dedicated Ditto profile directory (`0700` symlink-safe).
   */
  async wipeProfile() {
    await this.close("profile_wipe");
    const resolved = path.resolve(this.profileDir);
    let stat;
    try {
      stat = await fsp.lstat(resolved);
    } catch (err) {
      if (err?.code === "ENOENT") return { wiped: true, profileDir: resolved };
      throw err;
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing to wipe symlinked browser profile path: ${resolved}`);
    }
    await fsp.rm(resolved, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 150,
    });
    return { wiped: true, profileDir: resolved };
  }
}

module.exports = {
  ALLOWED_DOWNLOAD_BEHAVIORS,
  ALLOWED_WINDOW_STATES,
  DEFAULT_DOWNLOADS_DIRNAME,
  DEFAULT_PROFILE_DIRNAME,
  SYNC_DISCLOSURE,
  SystemChromeCdpRuntime,
  buildSystemChromeArgs,
  defaultDittoProfileDir,
  ensureSafeProfileDir,
  normalizeWindowBoundsInput,
  signalSpawnedTree,
  validateAppModeUrl,
};
