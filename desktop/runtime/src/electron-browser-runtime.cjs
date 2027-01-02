"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  ALLOWED_DOWNLOAD_BEHAVIORS,
  ALLOWED_WINDOW_STATES,
  DEFAULT_DOWNLOADS_DIRNAME,
  DEFAULT_PROFILE_DIRNAME,
  SYNC_DISCLOSURE,
  defaultDittoProfileDir,
  ensureSafeProfileDir,
  normalizeWindowBoundsInput,
  validateAppModeUrl,
} = require("./browser-runtime.cjs");
const { BrowserExtensionManager } = require("./browser-extension-manager.cjs");
const { FRAME_NAVIGATED_EVENT, pageSite } = require("./browser-page-site.cjs");
const {
  attachChromeExtensionsToSession,
  attachChromeWebStoreToSession,
} = require("./browser-extensions-bridge.cjs");

const CHROME_WEB_STORE_URL = "https://chromewebstore.google.com/";
const DEFAULT_ELECTRON_PARTITION = "persist:ditto-browser";
const DEFAULT_WINDOW_WIDTH = 1280;
const DEFAULT_WINDOW_HEIGHT = 800;
const CHROME_TOOLBAR_HEIGHT = 76;
const CHROME_ACTION_CHANNEL = "ditto-browser-chrome:action";
const CHROME_STATE_CHANNEL = "ditto-browser-chrome:state";
const CDP_PROTOCOL_VERSION = "1.3";
const MAX_RECENT_DOWNLOADS = 50;
const INITIAL_LOAD_TIMEOUT_MS = 15_000;
/**
 * Electron's debugger never times out by itself. A page that is busy, hidden
 * or gone would otherwise hold the browser driver's queue forever.
 */
const DEFAULT_CDP_TIMEOUT_MS = 30_000;
/** For questions to single frames. One that hangs must not hold up the page around it. */
const FRAME_TIMEOUT_MS = 2_000;
const CDP_TIMEOUT_MS_BY_METHOD = Object.freeze({
  "Page.captureScreenshot": 10_000,
  "Page.navigate": 60_000,
});
const TAB_WEB_PREFERENCES = Object.freeze({
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  spellcheck: true,
});
/** Permissions Chrome grants without a prompt. Every other one needs the person. */
const PROMPT_FREE_PERMISSIONS = Object.freeze(
  new Set([
    "clipboard-sanitized-write",
    "fullscreen",
    "mediaKeySystem",
    "pointerLock",
    "storage-access",
    "top-level-storage-access",
  ]),
);
/** Permissions a person can grant to a site. Anything unlisted is refused. */
const ASKABLE_PERMISSIONS = Object.freeze(
  new Set(["clipboard-read", "geolocation", "media", "notifications"]),
);
/** Commands the browser process answers, so they still work on a crashed page. */
const CRASH_SAFE_CDP_METHODS = Object.freeze(
  new Set([
    "Page.getNavigationHistory",
    "Page.navigate",
    "Page.navigateToHistoryEntry",
    "Page.reload",
  ]),
);

/**
 * Origin-scoped CDP method allowlist active by default (Developer Mode off).
 * Blocks dedicated cookie and network response-body CDP methods (`Storage.getCookies`,
 * `Network.getCookies`, `Network.getAllCookies`, `Network.getResponseBody`, etc.)
 * on the agent-facing `sendCdp()` path unless the user explicitly enables
 * `developerFullCdp`. Note: `Runtime.evaluate` / `Runtime.callFunctionOn` remain
 * allowlisted for DOM automation and are governed by origin policy and isolated
 * worlds rather than this method filter alone.
 */
const DEFAULT_ALLOWED_CDP_METHODS = Object.freeze(
  new Set([
    "Accessibility.disable",
    "Accessibility.enable",
    "Accessibility.getFullAXTree",
    "Accessibility.getPartialAXTree",
    "Accessibility.queryAXTree",
    "Browser.getVersion",
    "Browser.getWindowBounds",
    "Browser.getWindowForTarget",
    "Browser.setDownloadBehavior",
    "Browser.setWindowBounds",
    "DOM.describeNode",
    "DOM.disable",
    "DOM.enable",
    "DOM.focus",
    "DOM.getBoxModel",
    "DOM.getDocument",
    "DOM.getNodeForLocation",
    "DOM.querySelector",
    "DOM.querySelectorAll",
    "DOM.resolveNode",
    "DOM.setFileInputFiles",
    "Emulation.setDeviceMetricsOverride",
    "Emulation.setFocusEmulationEnabled",
    "Emulation.setUserAgentOverride",
    "Input.dispatchKeyEvent",
    "Input.dispatchMouseEvent",
    "Input.insertText",
    "Page.bringToFront",
    "Page.captureScreenshot",
    "Page.createIsolatedWorld",
    "Page.disable",
    "Page.enable",
    "Page.getFrameTree",
    "Page.getLayoutMetrics",
    "Page.getNavigationHistory",
    "Page.handleJavaScriptDialog",
    "Page.navigate",
    "Page.navigateToHistoryEntry",
    "Page.reload",
    "Page.screencastFrameAck",
    "Page.setInterceptFileChooserDialog",
    "Page.startScreencast",
    "Page.stopLoading",
    "Page.stopScreencast",
    "Runtime.disable",
    "Runtime.enable",
    "Runtime.evaluate",
    "Target.activateTarget",
    "Target.attachToTarget",
    "Target.closeTarget",
    "Target.createTarget",
    "Target.detachFromTarget",
    "Target.getTargetInfo",
    "Target.getTargets",
  ]),
);

const SENSITIVE_CDP_DENYLIST = Object.freeze(
  new Set([
    "Network.deleteCookies",
    "Network.getAllCookies",
    "Network.getCookies",
    "Network.getResponseBody",
    "Network.getResponseBodyForInterception",
    "Storage.getCookies",
    "Storage.setCookies",
  ]),
);

const TRUSTED_IMPORTER_CDP_METHODS = Object.freeze(
  new Set([
    "Network.deleteCookies",
    "Storage.getCookies",
    "Storage.setCookies",
  ]),
);

/**
 * Strips Electron/<ver> and desktop app tokens from Chromium's default UA so
 * third-party sites see a standard Chrome UA string (per-host UA scoping).
 */
function buildCleanChromeUserAgent(rawUA = "", appName = "") {
  if (typeof rawUA !== "string" || !rawUA.trim()) {
    return "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36";
  }
  let cleaned = rawUA.replace(/\s+Electron\/[^\s]+/g, "");
  const trimmedApp = typeof appName === "string" ? appName.trim() : "";
  if (trimmedApp) {
    const escaped = trimmedApp.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    cleaned = cleaned.replace(new RegExp(`\\s+${escaped}/[^\\s]+`, "gi"), "");
  }
  cleaned = cleaned.replace(/\s+Ditto(?:Desktop)?\/[^\s]+/gi, "");
  return cleaned.replace(/\s{2,}/g, " ").trim();
}

function isAllowedBrowserUrl(raw) {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === "about:blank") return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function normalizeToolbarUrlInput(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (
    !/\s/.test(trimmed) &&
    (/^localhost(?::\d+)?(?:[/?#]|$)/i.test(trimmed) ||
      /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?::\d+)?(?:[/?#]|$)/.test(
        trimmed,
      ))
  ) {
    const candidate = `http://${trimmed}`;
    return isAllowedBrowserUrl(candidate) ? candidate : "";
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return isAllowedBrowserUrl(trimmed) ? trimmed : "";
  }
  if (!/\s/.test(trimmed) && trimmed.includes(".")) {
    const candidate = `https://${trimmed}`;
    return isAllowedBrowserUrl(candidate) ? candidate : "";
  }
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

function sanitizeDownloadFilename(rawName) {
  // oxlint-disable-next-line no-control-regex -- strip ASCII control characters from downloaded filenames
  const base = path.basename(String(rawName || "download")).replace(/[\u0000-\u001f<>:"/\\|?*]+/g, "_").trim();
  if (!base || base === "." || base === "..") {
    return `download-${Date.now()}`;
  }
  return base.slice(0, 180);
}

function resolveBrowserChromePreloadPath() {
  const builtPreload = path.resolve(
    __dirname,
    "../../../dist-electron/preload/browser-chrome-preload.cjs",
  );
  if (fs.existsSync(builtPreload)) {
    return builtPreload;
  }
  return path.join(__dirname, "browser-chrome-preload.cjs");
}

function resolveElectronModules(injected) {
  if (injected && typeof injected === "object") {
    return injected;
  }
  // Lazy require so this module can be imported and unit-tested under plain Node.
  return require("electron");
}

function pageCrashedError() {
  const err = new Error("This page crashed. Open or reload it to continue.");
  err.code = "page_crashed";
  return err;
}

/**
 * ElectronBrowserRuntime implements the swappable `BrowserRuntime` interface
 * backed by Ditto Desktop's own Electron Chromium process via in-process
 * `webContents.debugger` (CDP 1.3):
 * - Zero CLI debugging switches (`--remote-debugging-pipe`, `--remote-debugging-port`,
 *   `--enable-automation`), zero TCP debug port, zero DevToolsActivePort.
 * - `navigator.webdriver === false` out of the box.
 * - Persistent isolated Chromium partition (`persist:ditto-browser`).
 * - Clean Chrome UA on third-party origins with optional per-host overrides.
 * - Strict `http:`/`https:` navigation gate (blocks `chrome://`, `file://`, etc.).
 * - Allowlisted CDP method gate by default with explicit `developerFullCdp` opt-in.
 */
class ElectronBrowserRuntime {
  constructor({
    profileDir = "",
    downloadsDir = "",
    downloadBehavior = "allow",
    userDataDir = "",
    partition = DEFAULT_ELECTRON_PARTITION,
    platform = process.platform,
    homeDir = os.homedir(),
    developerFullCdp = false,
    perHostUserAgents = null,
    showWindow = true,
    electronModules = null,
    chromeExtensionsModule = null,
    chromeWebStoreModule = null,
    browserSettings = null,
    installManualPasskeys = null,
    confirmDownload = null,
    confirmExtensionInstall = null,
    confirmSitePermission = null,
    isAutomationDriving = null,
    waitForWidevineReady = null,
    initialLoadTimeoutMs = INITIAL_LOAD_TIMEOUT_MS,
    cdpTimeoutMs = 0,
    onChange = () => {},
    onDownloadComplete = () => {},
    logError = () => {},
  } = {}) {
    this.installManualPasskeys = installManualPasskeys;
    this.removeManualPasskeys = null;
    this.platform = platform;
    this.homeDir = homeDir;
    this.userDataDir = userDataDir;
    this.partition = typeof partition === "string" && partition.trim() ? partition.trim() : DEFAULT_ELECTRON_PARTITION;
    this.profileDir = profileDir || defaultDittoProfileDir(platform, homeDir, userDataDir);
    const cleanBehavior = typeof downloadBehavior === "string" ? downloadBehavior.trim() : "allow";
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
    this.developerFullCdp = Boolean(developerFullCdp);
    this.perHostUserAgents =
      perHostUserAgents && typeof perHostUserAgents === "object" ? { ...perHostUserAgents } : {};
    this.showWindow = showWindow !== false;
    this._electronModules = electronModules;
    this._chromeExtensionsModule = chromeExtensionsModule;
    this._chromeWebStoreModule = chromeWebStoreModule;
    this.browserSettings =
      browserSettings && typeof browserSettings === "object" ? browserSettings : null;
    this.confirmDownload =
      typeof confirmDownload === "function" ? confirmDownload : null;
    this.confirmExtensionInstall =
      typeof confirmExtensionInstall === "function" ? confirmExtensionInstall : null;
    this.confirmSitePermission =
      typeof confirmSitePermission === "function" ? confirmSitePermission : null;
    /** @type {Map<string, Promise<boolean>>} "origin permission" -> the person's answer, until Ditto quits */
    this.sitePermissionAnswers = new Map();
    /** @type {Set<string>} the same keys, once granted, for the synchronous check */
    this.grantedSitePermissions = new Set();
    this.isAutomationDriving =
      typeof isAutomationDriving === "function" ? isAutomationDriving : () => false;
    this.waitForWidevineReady =
      typeof waitForWidevineReady === "function" ? waitForWidevineReady : null;
    this.initialLoadTimeoutMs = initialLoadTimeoutMs;
    this.cdpTimeoutMs = cdpTimeoutMs;
    this.onChange = typeof onChange === "function" ? onChange : () => {};
    this.onDownloadComplete =
      typeof onDownloadComplete === "function" ? onDownloadComplete : () => {};
    this.logError = typeof logError === "function" ? logError : () => {};

    this.state = "stopped"; // "stopped" | "starting" | "running" | "crashed"
    this.automationPaused = false;
    this.appMode = false;
    this.lastLaunchOptions = {};
    this.lastError = "";
    this.extensionBridge = null;
    this.launchPromise = null;
    this.generation = 0;

    /** @type {Map<string, { targetId: string, windowId: number, win: any, webContents: any, debuggerAttached: boolean, messageHandler: any, detachHandler: any }>} */
    this.targets = new Map();
    /** @type {Map<string, string>} sessionId -> targetId */
    this.sessions = new Map();
    /** @type {Map<string, Set<number>>} targetId -> isolated executionContextIds created via Page.createIsolatedWorld */
    this.isolatedContextIds = new Map();
    /** @type {Map<string, number>} targetId -> monotonic navigation epoch invalidating in-flight createIsolatedWorld */
    this.targetNavEpochs = new Map();
    /** @type {Map<string, Set<Function>>} method -> listeners */
    this.cdpListeners = new Map();
    this.requiresIsolatedEval = true;
    this.nextTargetSeq = 1;
    this.nextSessionSeq = 1;
    this.nextWindowId = 1;
    this.activeTargetId = "";
    this.shellWin = null;
    this.shellChromeHandlerBound = false;
    this.sessionRef = null;
    this.downloadHandlerBound = false;
    this.inFlightDownloadPaths = new Set();
    this.recentDownloads = [];
    this.cleanUserAgent = "";
    this._chromeExtensions = null;
    this._webStoreReadyPromise = null;
    this._extensionEventsBound = false;
    this.extensionManager = new BrowserExtensionManager({
      getSession: () => this.getSession(),
      getExtensionsDir: () => this.getExtensionsDir(),
      chromeWebStoreModule: this._chromeWebStoreModule,
      logError: this.logError,
    });
  }

  getExtensionsDir() {
    return path.join(this.profileDir, "Extensions");
  }

  _isLoadedExtensionUrl(rawUrl) {
    if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
    let parsed;
    try {
      parsed = new URL(rawUrl.trim());
    } catch {
      return false;
    }
    if (parsed.protocol !== "chrome-extension:") return false;
    const hostId = parsed.hostname.toLowerCase();
    if (!hostId) return false;
    return this.extensionManager.listExtensions().some((ext) => ext.id.toLowerCase() === hostId);
  }

  _findEntryByWebContents(wc) {
    if (!wc) return null;
    for (const entry of this.targets.values()) {
      if (entry.webContents === wc) return entry;
    }
    return null;
  }

  _setupExtensionSupport(electron, sess) {
    const canLoadExtensions =
      Boolean(this._chromeExtensionsModule) || Boolean(process.versions?.electron);
    if (canLoadExtensions && !this._chromeExtensions) {
      try {
        const uiSessions = [];
        if (electron?.session?.defaultSession) {
          uiSessions.push(electron.session.defaultSession);
        }
        if (this.shellWin?.webContents?.session && !uiSessions.includes(this.shellWin.webContents.session)) {
          uiSessions.push(this.shellWin.webContents.session);
        }
        this._chromeExtensions = attachChromeExtensionsToSession(
          sess,
          {
            createTab: async (details = {}) => {
              if (this.targets.size === 0 && this.state !== "running") {
                throw new Error("Ditto Browser is not running.");
              }
              const rawUrl =
                typeof details.url === "string" && details.url.trim()
                  ? details.url.trim()
                  : "about:blank";
              const entry = await this._createTargetWindow(rawUrl, {
                show: this.showWindow,
                expectedGen: this.generation,
                allowExtensionUrl: true,
                activate: details.active !== false,
              });
              return [entry.webContents, entry.win];
            },
            selectTab: (tabWc) => {
              const entry = this._findEntryByWebContents(tabWc);
              if (!entry) return;
              this.activeTargetId = entry.targetId;
              if (entry.view) {
                this._layoutShellViews();
                this._broadcastChromeState();
              }
              if (typeof entry.win?.focus === "function" && this.showWindow) {
                entry.win.focus();
              }
              this._chromeExtensions?.selectTab?.(entry.webContents);
            },
            removeTab: (tabWc) => {
              const entry = this._findEntryByWebContents(tabWc);
              if (entry) {
                this._closeTargetEntry(entry);
              }
            },
            createWindow: async (details = {}) => {
              const urls = Array.isArray(details.url)
                ? details.url
                : typeof details.url === "string" && details.url.trim()
                  ? [details.url.trim()]
                  : ["about:blank"];
              const firstUrl = typeof urls[0] === "string" && urls[0].trim() ? urls[0].trim() : "about:blank";
              const entry = await this._createTargetWindow(firstUrl, {
                show: this.showWindow,
                expectedGen: this.generation,
                allowExtensionUrl: true,
                activate: details.focused !== false,
              });
              return entry.win;
            },
            removeWindow: (win) => {
              if (win && win === this.shellWin) {
                void this.close("extension_removed_window");
              }
            },
          },
          {
            uiSessions,
            chromeExtensionsModule: this._chromeExtensionsModule,
            logError: this.logError,
          },
        );
      } catch (err) {
        this.logError("Failed to attach electron-chrome-extensions to Ditto Browser session", err);
      }
    }

    const canLoadWebStore =
      Boolean(this._chromeWebStoreModule) || Boolean(process.versions?.electron);
    if (canLoadWebStore && !this._webStoreReadyPromise) {
      try {
        this._webStoreReadyPromise = attachChromeWebStoreToSession(sess, {
          extensionsPath: this.getExtensionsDir(),
          autoUpdate: true,
          loadExtensions: true,
          minimumManifestVersion: 3,
          chromeWebStoreModule: this._chromeWebStoreModule,
          logError: this.logError,
          beforeInstall: async (details) => {
            if (this.isAutomationDriving()) {
              return { action: "deny" };
            }
            if (this.confirmExtensionInstall) {
              const allowed = await this.confirmExtensionInstall(details);
              return { action: allowed === true ? "allow" : "deny" };
            }
            return { action: "allow" };
          },
        });
      } catch (err) {
        this.logError("Failed to attach electron-chrome-web-store to Ditto Browser session", err);
      }
    }

    const extApi = sess?.extensions || sess;
    if (!this._extensionEventsBound && typeof extApi?.on === "function") {
      this._extensionEventsBound = true;
      const onExtChanged = () => {
        this._broadcastChromeState();
        this._emitChange();
      };
      extApi.on("extension-loaded", onExtChanged);
      extApi.on("extension-unloaded", onExtChanged);
    }
  }

  getSession() {
    if (this.sessionRef) return this.sessionRef;
    try {
      const electron = resolveElectronModules(this._electronModules);
      if (electron?.session?.fromPartition) {
        return this._configureSession(electron);
      }
    } catch {
      return null;
    }
    return null;
  }

  async setDownloadsDir(nextDir) {
    const cleaned = typeof nextDir === "string" ? nextDir.trim() : "";
    if (!cleaned) {
      this.downloadsDir = path.join(this.profileDir, DEFAULT_DOWNLOADS_DIRNAME);
      return this.downloadsDir;
    }
    const resolved = await ensureSafeProfileDir(path.resolve(cleaned));
    this.downloadsDir = resolved;
    return this.downloadsDir;
  }

  listExtensions() {
    return this.extensionManager.listExtensions();
  }

  async loadUnpackedExtension(dirPath, opts = {}) {
    const loaded = await this.extensionManager.loadUnpackedExtension(dirPath, opts);
    this._broadcastChromeState();
    return loaded;
  }

  async installWebStoreExtension(extensionIdOrUrl, opts = {}) {
    const sess = this.getSession();
    if (!sess) {
      const err = new Error("Active browser runtime does not expose an Electron session for extensions.");
      err.code = "extensions_unsupported";
      throw err;
    }
    await ensureSafeProfileDir(this.getExtensionsDir());
    const installed = await this.extensionManager.installWebStoreExtension(extensionIdOrUrl, opts);
    this._broadcastChromeState();
    return installed;
  }

  async openChromeWebStore(extensionId = "") {
    let targetUrl = CHROME_WEB_STORE_URL;
    if (typeof extensionId === "string" && extensionId.trim()) {
      const { getChromeWebStoreInstallUrl } = require("./browser-extension-manager.cjs");
      targetUrl = getChromeWebStoreInstallUrl(extensionId.trim());
    }
    if (!this.isRunning()) {
      await this.launch({ initialUrl: targetUrl });
      return { opened: true, url: targetUrl };
    }
    await this._createTargetWindow(targetUrl, {
      show: this.showWindow,
      expectedGen: this.generation,
      activate: true,
    });
    if (typeof this.shellWin?.focus === "function" && this.showWindow) {
      this.shellWin.focus();
    }
    return { opened: true, url: targetUrl };
  }

  async removeExtension(extensionId) {
    const removed = await this.extensionManager.removeExtension(extensionId);
    this._broadcastChromeState();
    return removed;
  }

  _reserveDownloadPath(rawFilename) {
    const safeName = sanitizeDownloadFilename(rawFilename);
    const parsed = path.parse(safeName);
    const baseName = parsed.name || "download";
    const ext = parsed.ext || "";
    for (let idx = 0; idx < 10_000; idx++) {
      const candidateName = idx === 0 ? safeName : `${baseName} (${idx})${ext}`;
      const candidatePath = path.join(this.downloadsDir, candidateName);
      if (!this.inFlightDownloadPaths.has(candidatePath) && !fs.existsSync(candidatePath)) {
        this.inFlightDownloadPaths.add(candidatePath);
        return { filename: candidateName, destPath: candidatePath };
      }
    }
    const fallbackName = `${baseName}-${Date.now()}${ext}`;
    const fallbackPath = path.join(this.downloadsDir, fallbackName);
    this.inFlightDownloadPaths.add(fallbackPath);
    return { filename: fallbackName, destPath: fallbackPath };
  }

  getProfileDir() {
    return this.profileDir;
  }

  getDownloadsDir() {
    return this.downloadsDir;
  }

  getRecentDownloads() {
    return this.recentDownloads.map((item) => ({ ...item }));
  }

  getDeveloperFullCdp() {
    return this.developerFullCdp;
  }

  setDeveloperFullCdp(enabled) {
    this.developerFullCdp = Boolean(enabled);
    this._emitChange();
    return { developerFullCdp: this.developerFullCdp };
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
    const chromeVersion = process.versions?.chrome || "";
    const electronVersion = process.versions?.electron || "";
    const entry = {
      id: "ditto-electron",
      name: chromeVersion ? `Ditto Browser (Chromium ${chromeVersion})` : "Ditto Browser",
      binaryPath: process.execPath || "ditto-electron",
      version: chromeVersion,
      electronVersion,
      bundled: true,
    };
    return {
      chromeInstalled: true,
      recommended: entry,
      all: [entry],
      fallbacks: [],
      installPrompt: {
        needed: false,
        message: "",
      },
    };
  }

  isRunning() {
    return this.state === "running" && this.targets.size > 0 && !this.automationPaused;
  }

  status() {
    const chromeVersion = process.versions?.chrome || "";
    const electronVersion = process.versions?.electron || "";
    return {
      runtimeKind: "ditto-electron-debugger",
      engine: "ditto-electron",
      state: this.state,
      running: this.isRunning(),
      pid: process.pid,
      binaryPath: process.execPath || "",
      browserName: chromeVersion ? `Ditto Browser (Chromium ${chromeVersion})` : "Ditto Browser",
      chromeVersion,
      electronVersion,
      chromeInstalled: true,
      fallbackBrowsers: [],
      installPrompt: { needed: false, message: "" },
      profileDir: this.profileDir,
      partition: this.partition,
      downloadsDir: this.downloadsDir,
      downloadBehavior: this.downloadBehavior,
      developerFullCdp: this.developerFullCdp,
      appMode: this.appMode,
      automationPaused: this.automationPaused,
      tabCount: this.targets.size,
      syncDisclosure: SYNC_DISCLOSURE,
      lastExitCode: null,
      lastExitSignal: null,
      error: this.lastError,
    };
  }

  _emitChange() {
    try {
      this.onChange(this.status());
    } catch (err) {
      this.logError("ElectronBrowserRuntime onChange callback failed", err);
    }
  }

  _emitCdpEvent(method, params, sessionId = "") {
    const set = this.cdpListeners.get(method);
    if (!set || set.size === 0) return;
    for (const listener of Array.from(set)) {
      try {
        listener(params, sessionId);
      } catch (err) {
        this.logError(`ElectronBrowserRuntime CDP listener error (${method})`, err);
      }
    }
  }

  onCdpEvent(method, listener) {
    if (typeof method !== "string" || typeof listener !== "function") {
      return () => {};
    }
    let set = this.cdpListeners.get(method);
    if (!set) {
      set = new Set();
      this.cdpListeners.set(method, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }

  _assertCdpMethodAllowed(method) {
    if (typeof method !== "string" || !method.trim()) {
      throw new Error("CDP method name is required.");
    }
    const clean = method.trim();
    if (this.developerFullCdp) {
      return clean;
    }
    if (SENSITIVE_CDP_DENYLIST.has(clean) || !DEFAULT_ALLOWED_CDP_METHODS.has(clean)) {
      const err = new Error(
        `CDP method "${clean}" is blocked unless Developer Mode (full CDP access) is enabled.`,
      );
      err.code = "cdp_method_blocked";
      throw err;
    }
    return clean;
  }

  _resolveUserAgentForUrl(rawUrl) {
    if (typeof rawUrl === "string" && rawUrl) {
      try {
        const host = new URL(rawUrl).hostname.toLowerCase();
        if (this.perHostUserAgents[host]) {
          return this.perHostUserAgents[host];
        }
      } catch {
        // Fall through to clean Chrome UA.
      }
    }
    return this.cleanUserAgent;
  }

  _configureSession(electron) {
    const sess = electron.session.fromPartition(this.partition);
    this.sessionRef = sess;
    const rawUA = typeof sess.getUserAgent === "function" ? sess.getUserAgent() : "";
    const appName = typeof electron.app?.getName === "function" ? electron.app.getName() : "";
    this.cleanUserAgent = buildCleanChromeUserAgent(rawUA, appName);
    if (typeof sess.setUserAgent === "function") {
      sess.setUserAgent(this.cleanUserAgent);
    }

    if (sess.webRequest && typeof sess.webRequest.onBeforeSendHeaders === "function") {
      sess.webRequest.onBeforeSendHeaders((details, callback) => {
        const headers = { ...(details?.requestHeaders || {}) };
        const ua = this._resolveUserAgentForUrl(details?.url || "");
        if (ua) {
          headers["User-Agent"] = ua;
        }
        callback({ requestHeaders: headers });
      });
    }

    if (!this.downloadHandlerBound && typeof sess.on === "function") {
      this.downloadHandlerBound = true;
      sess.on("will-download", (_event, item, sourceContents) => {
        if (!item) return;
        const sourceEntry = this._findEntryByWebContents(sourceContents);
        if (sourceEntry) sourceEntry.startedDownload = true;
        const downloadUrl = typeof item.getURL === "function" ? String(item.getURL() || "") : "";
        if (this.downloadBehavior === "deny") {
          try {
            item.cancel?.();
          } catch {
            // Best effort.
          }
          return;
        }
        let needsConfirm = false;
        let ruleUrl = downloadUrl;
        if (
          this.browserSettings &&
          typeof this.browserSettings.checkPermission === "function"
        ) {
          const rule = this._downloadRule(downloadUrl, sourceContents);
          const { decision } = rule;
          ruleUrl = rule.url;
          if (decision === "deny") {
            try {
              item.cancel?.();
            } catch {
              // Best effort.
            }
            return;
          }
          if (decision === "ask") {
            if (!this.confirmDownload) {
              try {
                item.cancel?.();
              } catch {
                // Best effort.
              }
              return;
            }
            needsConfirm = true;
          }
        }
        const rawFilename =
          this.downloadBehavior === "allowAndName"
            ? crypto.randomUUID()
            : typeof item.getFilename === "function"
              ? item.getFilename()
              : "download";
        const { filename: safeName, destPath } = this._reserveDownloadPath(rawFilename);
        if (typeof item.setSavePath === "function") {
          item.setSavePath(destPath);
        }
        if (needsConfirm) {
          try {
            item.pause?.();
          } catch {
            // Best effort.
          }
        }
        if (typeof item.once === "function") {
          item.once("done", (_doneEvent, state) => {
            this.inFlightDownloadPaths.delete(destPath);
            const record = {
              filename: safeName,
              path: destPath,
              savePath: destPath,
              url: typeof item.getURL === "function" ? item.getURL() : "",
              state: String(state || "completed"),
              completedAt: new Date().toISOString(),
            };
            this.recentDownloads.unshift(record);
            if (this.recentDownloads.length > MAX_RECENT_DOWNLOADS) {
              this.recentDownloads.length = MAX_RECENT_DOWNLOADS;
            }
            try {
              this.onDownloadComplete(record);
            } catch (err) {
              this.logError("Failed to record completed browser download", err);
            }
          });
        } else {
          this.inFlightDownloadPaths.delete(destPath);
        }
        if (needsConfirm) {
          void Promise.resolve()
            .then(() =>
              this.confirmDownload({
                url: ruleUrl,
                filename: rawFilename,
              }),
            )
            .then((allowed) => {
              if (allowed === true) {
                item.resume?.();
              } else {
                this.inFlightDownloadPaths.delete(destPath);
                item.cancel?.();
                void fsp.rm(destPath, { force: true }).catch(() => {});
              }
            })
            .catch(() => {
              this.inFlightDownloadPaths.delete(destPath);
              try {
                item.cancel?.();
              } catch {
                // Best effort.
              }
              void fsp.rm(destPath, { force: true }).catch(() => {});
            });
        }
      });
    }

    this._setupExtensionSupport(electron, sess);
    this._setupSitePermissions(sess);

    return sess;
  }

  /** Without these handlers Electron grants every permission to every site. */
  _setupSitePermissions(sess) {
    sess.setPermissionRequestHandler?.((wc, permission, callback, details) => {
      const url = details?.securityOrigin || details?.requestingUrl || wc?.getURL?.() || "";
      const kinds = permission === "media" ? details?.mediaTypes || [] : [];
      this._decideSitePermission(url, permission, kinds).then(callback, (err) => {
        this.logError("Failed to ask about a site permission", err);
        callback(false);
      });
    });
    sess.setPermissionCheckHandler?.((_wc, permission, requestingOrigin, details) => {
      if (PROMPT_FREE_PERMISSIONS.has(permission)) return true;
      if (this._isLoadedExtensionUrl(requestingOrigin)) return true;
      const kinds = permission === "media" && details?.mediaType ? [details.mediaType] : [];
      return this._hasSitePermissions(this._sitePermissionKeys(requestingOrigin, permission, kinds));
    });
  }

  /**
   * Camera and microphone are separate answers, although Electron calls both
   * "media". Empty when the page has no web address of its own, such as a
   * `data:` page: every such page would share one answer, so none gets any.
   */
  _sitePermissionKeys(url, permission, kinds) {
    let origin;
    try {
      const parsed = new URL(url);
      if (!/^https?:$/.test(parsed.protocol)) return [];
      origin = parsed.origin;
    } catch {
      return [];
    }
    const names = permission === "media" ? (kinds.length > 0 ? kinds : ["video", "audio"]) : [permission];
    return names.map((name) => `${origin} ${name}`);
  }

  _hasSitePermissions(keys) {
    return keys.length > 0 && keys.every((key) => this.grantedSitePermissions.has(key));
  }

  async _decideSitePermission(url, permission, kinds) {
    if (PROMPT_FREE_PERMISSIONS.has(permission)) return true;
    if (this._isLoadedExtensionUrl(url)) return true;
    if (!ASKABLE_PERMISSIONS.has(permission) || !this.confirmSitePermission) return false;
    const keys = this._sitePermissionKeys(url, permission, kinds);
    if (keys.length === 0) return false;
    if (this._hasSitePermissions(keys)) return true;
    // Nobody may be watching while the agent drives, and it must not decide this.
    if (this.isAutomationDriving()) return false;
    const answerKey = keys.join(",");
    let answer = this.sitePermissionAnswers.get(answerKey);
    if (!answer) {
      const [origin] = keys[0].split(" ");
      answer = Promise.resolve(this.confirmSitePermission({ origin, permission, kinds })).then(
        (allowed) => allowed === true,
      );
      this.sitePermissionAnswers.set(answerKey, answer);
      answer.catch(() => this.sitePermissionAnswers.delete(answerKey));
    }
    const allowed = await answer;
    if (allowed) for (const key of keys) this.grantedSitePermissions.add(key);
    return allowed;
  }

  _supportsSharedShell(electron) {
    return (
      typeof electron?.WebContentsView === "function" &&
      typeof electron?.BrowserWindow === "function"
    );
  }

  _buildChromeState() {
    const tabs = [];
    for (const entry of this.targets.values()) {
      const wc = entry.webContents;
      const url = typeof wc?.getURL === "function" ? String(wc.getURL() || "") : "";
      const title = typeof wc?.getTitle === "function" ? String(wc.getTitle() || "") : "";
      let host = "";
      try {
        if (url && url !== "about:blank") host = new URL(url).hostname;
      } catch {
        host = "";
      }
      tabs.push({
        targetId: entry.targetId,
        title: title || host || "New Tab",
        url: url || "about:blank",
        host,
      });
    }
    const active = this._resolveEntry({});
    const activeWc = active?.webContents;
    const navHistory = activeWc?.navigationHistory;
    const canGoBack =
      typeof navHistory?.canGoBack === "function"
        ? Boolean(navHistory.canGoBack())
        : typeof activeWc?.canGoBack === "function"
          ? Boolean(activeWc.canGoBack())
          : false;
    const canGoForward =
      typeof navHistory?.canGoForward === "function"
        ? Boolean(navHistory.canGoForward())
        : typeof activeWc?.canGoForward === "function"
          ? Boolean(activeWc.canGoForward())
          : false;
    const showFullUrl =
      typeof this.browserSettings?.getSettings === "function"
        ? Boolean(this.browserSettings.getSettings()?.showFullUrl)
        : true;
    return {
      tabs,
      activeTargetId: active?.targetId || "",
      activeWebContentsId: typeof activeWc?.id === "number" ? activeWc.id : null,
      partition: this.partition,
      url: typeof activeWc?.getURL === "function" ? String(activeWc.getURL() || "") : "",
      canGoBack,
      canGoForward,
      loading: typeof activeWc?.isLoading === "function" ? Boolean(activeWc.isLoading()) : false,
      showFullUrl,
    };
  }

  refreshChromeState() {
    this._broadcastChromeState();
  }

  _broadcastChromeState() {
    if (!this.shellWin || this.appMode) return;
    if (typeof this.shellWin.isDestroyed === "function" && this.shellWin.isDestroyed()) return;
    try {
      this.shellWin.webContents?.send?.(CHROME_STATE_CHANNEL, this._buildChromeState());
    } catch {
      // Ignore send errors while toolbar window is tearing down.
    }
  }

  _layoutShellViews() {
    if (!this.shellWin) return;
    if (typeof this.shellWin.isDestroyed === "function" && this.shellWin.isDestroyed()) return;
    const size =
      typeof this.shellWin.getContentSize === "function"
        ? this.shellWin.getContentSize()
        : [DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT];
    const cw = Math.max(0, Number(size?.[0]) || DEFAULT_WINDOW_WIDTH);
    const ch = Math.max(0, Number(size?.[1]) || DEFAULT_WINDOW_HEIGHT);
    const topOffset = this.appMode ? 0 : CHROME_TOOLBAR_HEIGHT;
    const contentHeight = Math.max(0, ch - topOffset);
    for (const entry of this.targets.values()) {
      if (!entry.view) continue;
      const isActive = entry.targetId === this.activeTargetId;
      if (isActive) {
        entry.view.setBounds?.({ x: 0, y: topOffset, width: cw, height: contentHeight });
        entry.view.setVisible?.(true);
      } else {
        entry.view.setVisible?.(false);
      }
    }
  }

  _unregisterShellChromeIpc() {
    if (!this.shellChromeHandlerBound) return;
    this.shellChromeHandlerBound = false;
    try {
      const electron = resolveElectronModules(this._electronModules);
      electron?.ipcMain?.removeHandler?.(CHROME_ACTION_CHANNEL);
    } catch {
      // Ignore cleanup errors.
    }
  }

  async _handleChromeAction(payload) {
    if (!payload || typeof payload !== "object") return this._buildChromeState();
    const type = typeof payload.type === "string" ? payload.type : "";
    const active = this._resolveEntry({});
    const activeWc = active?.webContents;
    switch (type) {
      case "get-state":
        return this._buildChromeState();
      case "activate-tab": {
        const targetId = typeof payload.targetId === "string" ? payload.targetId : "";
        if (targetId && this.targets.has(targetId)) {
          this.activeTargetId = targetId;
          const nextEntry = this.targets.get(targetId);
          this._layoutShellViews();
          this._chromeExtensions?.selectTab?.(nextEntry?.webContents);
          this._broadcastChromeState();
        }
        return this._buildChromeState();
      }
      case "close-tab": {
        const targetId = typeof payload.targetId === "string" ? payload.targetId : "";
        const entry = targetId ? this.targets.get(targetId) : null;
        if (entry) {
          this._closeTargetEntry(entry);
        }
        return this._buildChromeState();
      }
      case "new-tab": {
        if (this.state === "running") {
          await this._createTargetWindow("about:blank", {
            show: this.showWindow,
            expectedGen: this.generation,
          });
        }
        return this._buildChromeState();
      }
      case "navigate": {
        const nextUrl = normalizeToolbarUrlInput(payload.url);
        if (nextUrl && activeWc && typeof activeWc.loadURL === "function") {
          await activeWc.loadURL(nextUrl);
        }
        return this._buildChromeState();
      }
      case "back": {
        if (activeWc?.navigationHistory?.canGoBack?.()) {
          activeWc.navigationHistory.goBack();
        } else if (activeWc?.canGoBack?.()) {
          activeWc.goBack();
        }
        return this._buildChromeState();
      }
      case "forward": {
        if (activeWc?.navigationHistory?.canGoForward?.()) {
          activeWc.navigationHistory.goForward();
        } else if (activeWc?.canGoForward?.()) {
          activeWc.goForward();
        }
        return this._buildChromeState();
      }
      case "reload": {
        activeWc?.reload?.();
        return this._buildChromeState();
      }
      case "stop": {
        activeWc?.stop?.();
        return this._buildChromeState();
      }
      default:
        return this._buildChromeState();
    }
  }

  _handleShellWindowClosed() {
    this._unregisterShellChromeIpc();
    this.shellWin = null;
    const ids = Array.from(this.targets.keys());
    for (const id of ids) {
      this._removeTargetEntry(id);
    }
  }

  async _ensureShellWindow(electron, { windowBounds = null, show = this.showWindow } = {}) {
    if (
      this.shellWin &&
      (typeof this.shellWin.isDestroyed !== "function" || !this.shellWin.isDestroyed())
    ) {
      return this.shellWin;
    }
    const geometry = windowBounds ? normalizeWindowBoundsInput(windowBounds).geometry : {};
    const winOpts = {
      width: geometry.width ?? DEFAULT_WINDOW_WIDTH,
      height: geometry.height ?? DEFAULT_WINDOW_HEIGHT,
      ...(geometry.left !== undefined ? { x: geometry.left } : {}),
      ...(geometry.top !== undefined ? { y: geometry.top } : {}),
      show: Boolean(show),
      ...(this.appMode ? { frame: false } : {}),
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        preload: resolveBrowserChromePreloadPath(),
      },
    };
    const win = new electron.BrowserWindow(winOpts);
    this.shellWin = win;
    // The toolbar page can drive the browser, so nothing may replace it.
    win.webContents?.setWindowOpenHandler?.(() => ({ action: "deny" }));
    for (const event of ["will-navigate", "will-redirect"]) {
      win.webContents?.on?.(event, (navigation) => navigation.preventDefault?.());
    }

    if (electron.ipcMain && typeof electron.ipcMain.handle === "function") {
      try {
        electron.ipcMain.removeHandler?.(CHROME_ACTION_CHANNEL);
      } catch {
        // Ignore if no previous handler exists.
      }
      this.shellChromeHandlerBound = true;
      electron.ipcMain.handle(CHROME_ACTION_CHANNEL, async (event, payload) => {
        if (!this.shellWin || event?.sender !== this.shellWin.webContents) {
          throw new Error("Unauthorized browser chrome action sender.");
        }
        return this._handleChromeAction(payload);
      });
    }

    if (typeof win.on === "function") {
      win.on("resize", () => {
        this._layoutShellViews();
      });
      win.on("closed", () => {
        if (this.shellWin === win) {
          this._handleShellWindowClosed();
        }
      });
    }

    if (!this.appMode && typeof win.loadFile === "function") {
      const toolbarPath = path.join(__dirname, "browser-chrome-toolbar.html");
      await win.loadFile(toolbarPath).catch((err) => {
        this.logError("Failed to load Ditto Browser standalone toolbar", err);
      });
    }

    return win;
  }

  _closeTargetEntry(entry) {
    if (!entry) return;
    const wasSharedView = Boolean(entry.view);
    this._removeTargetEntry(entry.targetId);
    if (wasSharedView) {
      try {
        this.shellWin?.contentView?.removeChildView?.(entry.view);
      } catch {
        // Ignore if shell window is already closing.
      }
      try {
        entry.webContents?.close?.();
      } catch {
        // Ignore already closed WebContents.
      }
      if (this.targets.size > 0) {
        this._layoutShellViews();
        this._broadcastChromeState();
      } else if (
        this.shellWin &&
        (typeof this.shellWin.isDestroyed !== "function" || !this.shellWin.isDestroyed())
      ) {
        this._unregisterShellChromeIpc();
        const win = this.shellWin;
        this.shellWin = null;
        win.destroy?.();
      }
      return;
    }
    if (typeof entry.win.isDestroyed === "function" ? !entry.win.isDestroyed() : true) {
      entry.win.destroy?.();
    }
  }

  async _createTargetWindow(
    initialUrl = "about:blank",
    {
      windowBounds = null,
      show = this.showWindow,
      expectedGen = null,
      allowExtensionUrl = false,
      activate = true,
    } = {},
  ) {
    const createGen = expectedGen ?? this.generation;
    const rawInitialUrl = typeof initialUrl === "string" && initialUrl.trim() ? initialUrl.trim() : "about:blank";
    const electron = resolveElectronModules(this._electronModules);
    if (!this.sessionRef) {
      this._configureSession(electron);
    }
    const safeUrl =
      allowExtensionUrl && this._isLoadedExtensionUrl(rawInitialUrl)
        ? rawInitialUrl
        : validateAppModeUrl(rawInitialUrl);

    const useSharedShell = this._supportsSharedShell(electron);
    let win;
    let view = null;
    let wc;
    if (useSharedShell) {
      win = await this._ensureShellWindow(electron, { windowBounds, show });
      if (createGen !== this.generation) {
        throw new Error("Browser launch cancelled.");
      }
      view = new electron.WebContentsView({
        webPreferences: { partition: this.partition, ...TAB_WEB_PREFERENCES },
      });
      wc = view.webContents;
      win.contentView?.addChildView?.(view);
    } else {
      const geometry = windowBounds ? normalizeWindowBoundsInput(windowBounds).geometry : {};
      const winOpts = {
        width: geometry.width ?? DEFAULT_WINDOW_WIDTH,
        height: geometry.height ?? DEFAULT_WINDOW_HEIGHT,
        ...(geometry.left !== undefined ? { x: geometry.left } : {}),
        ...(geometry.top !== undefined ? { y: geometry.top } : {}),
        show: Boolean(show),
        webPreferences: { partition: this.partition, ...TAB_WEB_PREFERENCES },
      };
      win = new electron.BrowserWindow(winOpts);
      wc = win.webContents;
    }

    const entry = this._registerTarget(electron, { win, view, wc, activate });

    const loader = useSharedShell ? wc : win;
    entry.loadError = await this._loadInitialUrl(loader, safeUrl);
    // Cancellation guard: if stopAutomation() or close() bumped generation while
    // loadURL() was awaiting, never attach the debugger afterwards.
    if (createGen !== this.generation) {
      if (!this.automationPaused) {
        this._closeTargetEntry(entry);
      }
      throw new Error("Browser launch cancelled.");
    }
    await this._ensureDebuggerAttached(entry);
    if (useSharedShell) {
      this._layoutShellViews();
      this._broadcastChromeState();
    }
    this._emitCdpEvent("Target.targetInfoChanged", { targetInfo: this._targetInfo(entry) }, "");
    return entry;
  }

  /**
   * Opens a page's popup as a tab and keeps its link to the page that opened it.
   * Popup sign-in needs `window.opener` to hand its result back.
   */
  _adoptPopup(electron, opener, options, activate) {
    const view = new electron.WebContentsView({
      ...(options.webContents ? { webContents: options.webContents } : {}),
      webPreferences: {
        ...options.webPreferences,
        partition: this.partition,
        ...TAB_WEB_PREFERENCES,
      },
    });
    const wc = view.webContents;
    opener.win.contentView?.addChildView?.(view);
    const entry = this._registerTarget(electron, {
      win: opener.win,
      view,
      wc,
      activate,
      openerTargetId: opener.targetId,
    });
    if (this.isRunning()) {
      this._ensureDebuggerAttached(entry).catch((err) => {
        this.logError("Failed to attach to a popup in Ditto Browser", err);
      });
    }
    return wc;
  }

  /** Adds a page to Ditto's tabs and wires its events. The caller loads it. */
  _registerTarget(electron, { win, view, wc, activate = true, openerTargetId = "" }) {
    const useSharedShell = Boolean(view);
    const targetId = `ditto-tab-${this.nextTargetSeq++}`;
    const windowId = typeof win.id === "number" ? win.id : this.nextWindowId++;

    const entry = {
      targetId,
      openerTargetId,
      windowId,
      win,
      view,
      webContents: wc,
      debuggerAttached: false,
      messageHandler: null,
      detachHandler: null,
      crashed: false,
      startedDownload: false,
      pendingRejects: new Set(),
    };

    // Enforce strict http(s) navigation gate inside the renderer process too.
    // Electron reports server redirects as will-redirect, not will-navigate.
    if (typeof wc.on === "function") {
      const webPagesOnly = (event, navUrl) => {
        if (isAllowedBrowserUrl(navUrl)) return;
        const currentUrl = typeof wc.getURL === "function" ? String(wc.getURL() || "") : "";
        if (this._isLoadedExtensionUrl(currentUrl) && this._isLoadedExtensionUrl(navUrl)) {
          try {
            if (new URL(currentUrl).origin === new URL(navUrl).origin) {
              return;
            }
          } catch {
            // Fall through and block malformed URL.
          }
        }
        event.preventDefault?.();
      };
      wc.on("will-navigate", webPagesOnly);
      wc.on("will-redirect", webPagesOnly);
      const notifyTabChange = () => {
        if (!this.targets.has(targetId)) return;
        this._emitCdpEvent("Target.targetInfoChanged", { targetInfo: this._targetInfo(entry) }, "");
        this._broadcastChromeState();
      };
      wc.on("render-process-gone", (_event, details) => {
        if (!this.targets.has(targetId)) return;
        entry.crashed = true;
        this.isolatedContextIds.delete(targetId);
        this._rejectPendingCdp(entry, pageCrashedError());
        this.logError(`Ditto Browser page process ended (${details?.reason || "unknown"})`);
      });
      wc.on("did-navigate", () => {
        entry.crashed = false;
      });
      wc.on("will-prevent-unload", (event) => {
        // Calling preventDefault() here leaves the page. Without it Electron
        // cancels the navigation and shows nothing.
        if (this.isAutomationDriving() || this._confirmLeavePage(electron, win)) {
          event.preventDefault?.();
        }
      });
      // CDP reports nothing here about frames in other processes.
      wc.on("did-frame-navigate", (_event, url, _code, _status, isMainFrame, processId, routingId) => {
        if (isMainFrame || !this.targets.has(targetId)) return;
        const frame = this._listFrames(wc).find(
          (item) => item.processId === processId && item.routingId === routingId,
        );
        // A frame that is already gone still counts by its address.
        const securityOrigin = frame?.securityOrigin || "";
        this._emitCdpEvent(FRAME_NAVIGATED_EVENT, { targetId, frame: { url, securityOrigin } }, "");
      });
      wc.on("did-navigate", notifyTabChange);
      wc.on("did-navigate-in-page", notifyTabChange);
      wc.on("page-title-updated", notifyTabChange);
      wc.on("did-start-loading", notifyTabChange);
      wc.on("did-stop-loading", notifyTabChange);
    }
    if (typeof wc.setWindowOpenHandler === "function") {
      wc.setWindowOpenHandler(({ url, disposition }) => {
        if (!isAllowedBrowserUrl(url)) {
          return { action: "deny" };
        }
        if (useSharedShell) {
          return {
            action: "allow",
            // Otherwise Electron closes this tab along with the page that opened it.
            outlivesOpener: true,
            createWindow: (options) =>
              this._adoptPopup(electron, entry, options, disposition !== "background-tab"),
          };
        }
        if (this.automationPaused || this.state !== "running") {
          return { action: "deny" };
        }
        // Keep popups inside Ditto's managed target set rather than leaking unattached windows.
        void this._createTargetWindow(url, {
          show: this.showWindow,
          expectedGen: this.generation,
        }).catch((err) => {
          this.logError("Failed to open popup target inside Ditto Browser", err);
        });
        return { action: "deny" };
      });
    }

    if (useSharedShell) {
      // The page closed itself, as sign-in popups do.
      wc.once?.("destroyed", () => {
        if (this.targets.get(targetId) === entry) this._closeTargetEntry(entry);
      });
    }
    if (!useSharedShell && typeof win.on === "function") {
      win.on("closed", () => {
        this._removeTargetEntry(targetId);
      });
    }

    this.targets.set(targetId, entry);
    if (activate || !this.activeTargetId || !this.targets.has(this.activeTargetId)) {
      this.activeTargetId = targetId;
    }
    this._chromeExtensions?.addTab?.(wc, win);
    if (this.activeTargetId === targetId) {
      this._chromeExtensions?.selectTab?.(wc);
    }
    if (useSharedShell) {
      this._layoutShellViews();
      this._broadcastChromeState();
    }
    this._emitCdpEvent("Target.targetCreated", { targetInfo: this._targetInfo(entry) }, "");
    return entry;
  }

  /**
   * Waits for a new tab's first page, but only up to a limit: `loadURL()` stays
   * pending until every image and frame is done, which some pages never reach.
   * A failed load is returned, not thrown, so the browser can still open.
   */
  async _loadInitialUrl(loader, url) {
    if (typeof loader.loadURL !== "function") return null;
    let timer;
    const loaded = Promise.resolve(loader.loadURL(url)).then(
      () => null,
      (err) => err,
    );
    const timedOut = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), this.initialLoadTimeoutMs);
    });
    try {
      return await Promise.race([loaded, timedOut]);
    } finally {
      clearTimeout(timer);
    }
  }

  _confirmLeavePage(electron, win) {
    if (typeof electron?.dialog?.showMessageBoxSync !== "function") return false;
    return (
      electron.dialog.showMessageBoxSync(win, {
        type: "question",
        buttons: ["Leave", "Stay"],
        defaultId: 0,
        cancelId: 1,
        message: "Leave this page?",
        detail: "Changes you made may not be saved.",
      }) === 0
    );
  }

  _rejectPendingCdp(entry, err) {
    const rejects = Array.from(entry.pendingRejects || []);
    entry.pendingRejects?.clear();
    for (const reject of rejects) reject(err);
  }

  /** Sends one debugger command that always settles: result, timeout, crash or closed tab. */
  _sendDebuggerCommand(entry, method, params, timeoutMs) {
    return this._withTimeout(entry, [method, params], timeoutMs);
  }

  async _withTimeout(entry, command, timeoutMs) {
    const [method] = command;
    let timer;
    let rejectPending;
    const interrupted = new Promise((_, reject) => {
      rejectPending = reject;
      timer = setTimeout(
        () => reject(new Error(`The page did not respond in time (${method}).`)),
        timeoutMs,
      );
    });
    entry.pendingRejects.add(rejectPending);
    try {
      return await Promise.race([
        entry.webContents.debugger.sendCommand(...command),
        interrupted,
      ]);
    } finally {
      clearTimeout(timer);
      entry.pendingRejects.delete(rejectPending);
    }
  }

  _clearDebuggerListeners(entry) {
    const dbg = entry?.webContents?.debugger;
    if (!dbg) return;
    if (entry.messageHandler) {
      dbg.removeListener?.("message", entry.messageHandler);
      entry.messageHandler = null;
    }
    if (entry.detachHandler) {
      dbg.removeListener?.("detach", entry.detachHandler);
      entry.detachHandler = null;
    }
  }

  async _ensureDebuggerAttached(entry) {
    if (!entry || !entry.webContents) return;
    const dbg = entry.webContents.debugger;
    if (!dbg) {
      throw new Error("Electron WebContents does not expose debugger API.");
    }
    if (entry.debuggerAttached && dbg.isAttached?.() && entry.messageHandler) {
      return;
    }
    this._clearDebuggerListeners(entry);
    if (!dbg.isAttached?.()) {
      dbg.attach(CDP_PROTOCOL_VERSION);
    }
    entry.debuggerAttached = true;

    entry.followsFrames = false;
    entry.followingFrames = new Set();
    entry.frameTargets = new Map(); // sessionId of a frame in its own process -> ID of the frame around it
    entry.messageHandler = (_event, method, params, frameSessionId) => {
      if (this._handleFrameMessage(entry, method, params, frameSessionId)) return;
      // Relay events to every session attached to this target (plus empty sessionId fallback).
      let matched = false;
      for (const [sessionId, mappedTargetId] of this.sessions.entries()) {
        if (mappedTargetId === entry.targetId) {
          matched = true;
          this._emitCdpEvent(method, params, sessionId);
        }
      }
      if (!matched) {
        this._emitCdpEvent(method, params, "");
      }
    };
    entry.detachHandler = () => {
      entry.debuggerAttached = false;
      this._clearDebuggerListeners(entry);
    };
    dbg.on?.("message", entry.messageHandler);
    dbg.on?.("detach", entry.detachHandler);

    await dbg.sendCommand("Page.enable", {}).catch(() => {});
    await dbg.sendCommand("Runtime.enable", {}).catch(() => {});
    await dbg.sendCommand("Accessibility.enable", {}).catch(() => {});
  }

  _removeTargetEntry(targetId) {
    const entry = this.targets.get(targetId);
    if (!entry) return;
    this._rejectPendingCdp(entry, new Error("This browser tab was closed."));
    // A destroyed page throws on `.debugger`, and the extension library throws if given one.
    const alive = !entry.webContents?.isDestroyed?.();
    if (alive && entry.webContents?.debugger) {
      try {
        this._clearDebuggerListeners(entry);
        if (entry.webContents.debugger.isAttached?.()) {
          entry.webContents.debugger.detach();
        }
      } catch {
        // Ignore teardown failures on destroyed WebContents.
      }
    }
    if (alive) this._chromeExtensions?.removeTab?.(entry.webContents);
    this.targets.delete(targetId);
    if (this.targets.size === 0) {
      this.removeManualPasskeys?.();
      this.removeManualPasskeys = null;
    }
    this.isolatedContextIds.delete(targetId);
    this.targetNavEpochs.delete(targetId);
    this._emitCdpEvent("Target.targetDestroyed", { targetId }, "");
    for (const [sid, tid] of Array.from(this.sessions.entries())) {
      if (tid === targetId) this.sessions.delete(sid);
    }
    if (this.activeTargetId === targetId) {
      const first = this.targets.keys().next();
      this.activeTargetId = this.targets.has(entry.openerTargetId)
        ? entry.openerTargetId
        : first.done
          ? ""
          : first.value;
      if (this.activeTargetId) {
        const nextActive = this.targets.get(this.activeTargetId);
        this._chromeExtensions?.selectTab?.(nextActive?.webContents);
      }
    }
    if (this.targets.size === 0 && this.state === "running") {
      this.state = "stopped";
      this._emitChange();
    }
  }

  async launch(options = {}) {
    this.removeManualPasskeys?.();
    this.removeManualPasskeys = null;
    if (this.isRunning()) {
      this.automationPaused = false;
      if (options.windowBounds) {
        await this.setWindowBounds(options.windowBounds).catch(() => {});
      }
      return this.status();
    }
    if (this.launchPromise) {
      return this.launchPromise;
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

  async _launchInternal(gen, options = {}) {
    this.automationPaused = false;
    this.lastError = "";
    this.state = "starting";
    this.appMode = Boolean(options.appMode);
    this.lastLaunchOptions = {
      appMode: options.appMode,
      initialUrl: options.initialUrl,
      windowBounds: options.windowBounds,
    };
    this._emitChange();

    try {
      await ensureSafeProfileDir(this.profileDir);
      if (this.downloadBehavior !== "deny") {
        await ensureSafeProfileDir(this.downloadsDir);
      }
      if (gen !== this.generation) {
        throw new Error("Browser launch cancelled.");
      }

      if (this.waitForWidevineReady) {
        await Promise.race([
          Promise.resolve()
            .then(() => this.waitForWidevineReady())
            .catch(() => {}),
          new Promise((resolveTimer) => {
            const timer = setTimeout(resolveTimer, 5_000);
            timer.unref?.();
          }),
        ]);
        if (gen !== this.generation) {
          throw new Error("Browser launch cancelled.");
        }
      }

      const initialUrl =
        typeof options.appMode === "string"
          ? options.appMode
          : typeof options.initialUrl === "string" && options.initialUrl.trim()
            ? options.initialUrl.trim()
            : "about:blank";

      if (this.targets.size === 0) {
        await this._createTargetWindow(initialUrl, {
          windowBounds: options.windowBounds || null,
          show: options.headless ? false : this.showWindow,
          expectedGen: gen,
        });
      } else {
        for (const entry of this.targets.values()) {
          if (gen !== this.generation) {
            throw new Error("Browser launch cancelled.");
          }
          await this._ensureDebuggerAttached(entry);
        }
        const activeEntry = this._resolveEntry({});
        if (activeEntry && initialUrl && initialUrl !== "about:blank") {
          const safeResumeUrl = validateAppModeUrl(initialUrl);
          const resumeLoader = activeEntry.view ? activeEntry.webContents : activeEntry.win;
          if (typeof resumeLoader?.loadURL === "function") {
            await resumeLoader.loadURL(safeResumeUrl);
          }
        }
        if (this.shellWin) {
          this._layoutShellViews();
          this._broadcastChromeState();
        }
      }

      if (gen !== this.generation) {
        throw new Error("Browser launch cancelled.");
      }

      this.state = "running";
      this._emitChange();
      if (options.windowBounds) {
        await this.setWindowBounds(options.windowBounds).catch(() => {});
      }
      return this.status();
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      if (this.targets.size === 0 || this.state === "starting") {
        this.state = "stopped";
      }
      this._emitChange();
      throw err;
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

  /**
   * The page in a tab, then every frame inside it, including frames in other
   * processes. CDP reports an opaque origin for some frames that Electron
   * itself can attribute, so this is the better source.
   */
  listFrames(targetId) {
    return this._listFrames(this.targets.get(targetId)?.webContents);
  }

  _listFrames(webContents) {
    const listed = [];
    const add = (frame) => {
      listed.push({
        url: String(frame.url || ""),
        name: String(frame.name || ""),
        securityOrigin: String(frame.origin || ""),
        processId: frame.processId,
        routingId: frame.routingId,
      });
      for (const inner of frame.frames || []) add(inner);
    };
    if (webContents?.mainFrame) add(webContents.mainFrame);
    return listed;
  }

  /**
   * The frame tree of each process that draws part of a tab, with the IDs that
   * CDP uses for frames. `listFrames` knows better which site a frame belongs
   * to, but not its ID.
   */
  async readFrameTrees(targetId) {
    const entry = this.targets.get(targetId);
    if (!entry) throw new Error("This browser tab was closed.");
    await this._ensureDebuggerAttached(entry);
    if (!entry.followsFrames) {
      entry.followsFrames = true;
      this._followFrames(entry);
    }
    // A frame can bring frames of its own.
    while (entry.followingFrames.size > 0) await Promise.all(entry.followingFrames);
    const read = async (sessionId, parentId) => {
      try {
        const { frameTree } = await this._sendToFrame(entry, sessionId, "Page.getFrameTree");
        return { frameTree, parentId, sessionId };
      } catch (err) {
        if (!sessionId || !/session with given id not found/i.test(err.message)) throw err;
        entry.frameTargets.delete(sessionId); // It went away with the frame around it.
        return null;
      }
    };
    const trees = await Promise.all([
      read("", ""),
      ...[...entry.frameTargets].map(([sessionId, parentId]) => read(sessionId, parentId)),
    ]);
    return trees.filter(Boolean);
  }

  /** Makes a frame's process answer as if its window were in front. */
  async emulateFocusInFrame(targetId, { sessionId }, enabled) {
    const entry = this.targets.get(targetId);
    if (!entry) throw new Error("This browser tab was closed.");
    await this._sendToFrame(entry, sessionId, "Emulation.setFocusEmulationEnabled", { enabled });
  }

  /** Runs a script in a frame from `readFrameTrees`, apart from the page's own scripts. */
  async evaluateInFrame(targetId, { id, sessionId }, expression) {
    const entry = this.targets.get(targetId);
    if (!entry) throw new Error("This browser tab was closed.");
    const world = await this._sendToFrame(entry, sessionId, "Page.createIsolatedWorld", {
      frameId: id,
      worldName: "ditto-policy-probe",
    });
    const { result } = await this._sendToFrame(entry, sessionId, "Runtime.evaluate", {
      expression,
      contextId: world.executionContextId,
      returnByValue: true,
    });
    return result.value;
  }

  _sendToFrame(entry, sessionId, method, params = {}) {
    const command = [method, params, ...(sessionId ? [sessionId] : [])];
    return this._withTimeout(entry, command, this.cdpTimeoutMs || FRAME_TIMEOUT_MS);
  }

  _followFrames(entry, sessionId = "") {
    const filter = [{ type: "iframe", exclude: false }];
    const params = { autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter };
    const following = this._sendToFrame(entry, sessionId, "Target.setAutoAttach", params)
      .catch(() => {
        // Ask again next time. Until then the frames may not all be known.
        if (!sessionId) entry.followsFrames = false;
      })
      .then(() => entry.followingFrames.delete(following));
    entry.followingFrames.add(following);
  }

  /** True for messages about, or from, a frame in its own process. They are not the tab's. */
  _handleFrameMessage(entry, method, params, frameSessionId) {
    if (method === "Target.attachedToTarget") {
      if (params.targetInfo?.type === "iframe") {
        entry.frameTargets.set(params.sessionId, params.targetInfo.parentFrameId || "");
        this._followFrames(entry, params.sessionId);
      }
      return true;
    }
    if (method === "Target.detachedFromTarget") return entry.frameTargets.delete(params.sessionId) || true;
    return Boolean(frameSessionId);
  }

  /**
   * Which download rule applies, and the address to name when asking. A data:
   * file names no site, and Electron reports the tab it came from but not the
   * frame. The page's site counts then, unless a frame in it has a stricter rule
   * of its own. When not even the page is known, such as a popup that closed
   * right away, no site's stricter rule may be passed over: the person decides.
   */
  _downloadRule(url, sourceContents) {
    if (!url) return { decision: "deny", url };
    const settings = this.browserSettings;
    const check = (address) => settings.checkPermission(address, "downloads");
    if (pageSite({ url })) return { decision: check(url), url };
    const strictness = { allow: 0, ask: 1, deny: 2 };
    let sites = [];
    try {
      sites = this._listFrames(sourceContents).map(pageSite);
    } catch {
      // The tab is already gone.
    }
    const [page = "", ...embedded] = sites;
    const strictestOf = (addresses, first) =>
      addresses.reduce((found, next) => (strictness[check(next)] > strictness[check(found)] ? next : found), first);
    const ruled = embedded.filter(
      (site) => site && settings.resolveSitePermissions?.(site).matchedPattern !== "default",
    );
    const strictest = strictestOf(ruled, page || url);
    const decision = check(strictest);
    const passesOver = (rule) => strictness[rule.downloads] > strictness[decision];
    if (!page && decision === "allow" && (settings.getSettings?.().sitePermissions || []).some(passesOver))
      return { decision: "ask", url };
    return { decision, url: strictest };
  }

  _targetInfo(entry) {
    const wc = entry.webContents;
    const url = typeof wc.getURL === "function" ? String(wc.getURL() || "") : "";
    const title = typeof wc.getTitle === "function" ? String(wc.getTitle() || "") : "";
    return {
      targetId: entry.targetId,
      type: "page",
      title,
      url: url || "about:blank",
      attached: entry.debuggerAttached,
      canAccessOpener: false,
      ...(entry.openerTargetId ? { openerId: entry.openerTargetId } : {}),
      browserContextId: this.partition,
    };
  }

  _resolveEntry({ targetId = "", sessionId = "" } = {}) {
    const cleanSessionId = typeof sessionId === "string" ? sessionId.trim() : "";
    if (cleanSessionId) {
      const mapped = this.sessions.get(cleanSessionId);
      if (!mapped) return null;
      return this.targets.get(mapped) || null;
    }
    const cleanTargetId = typeof targetId === "string" ? targetId.trim() : "";
    if (cleanTargetId) {
      return this.targets.get(cleanTargetId) || null;
    }
    if (this.activeTargetId && this.targets.has(this.activeTargetId)) {
      return this.targets.get(this.activeTargetId);
    }
    const first = this.targets.values().next();
    return first.done ? null : first.value;
  }

  _readBoundsFromWindow(entry) {
    const win = entry.win;
    const raw = typeof win.getBounds === "function" ? win.getBounds() : { x: 0, y: 0, width: DEFAULT_WINDOW_WIDTH, height: DEFAULT_WINDOW_HEIGHT };
    let windowState = "normal";
    if (typeof win.isFullScreen === "function" && win.isFullScreen()) {
      windowState = "fullscreen";
    } else if (typeof win.isMinimized === "function" && win.isMinimized()) {
      windowState = "minimized";
    }
    return {
      left: raw.x ?? 0,
      top: raw.y ?? 0,
      width: raw.width ?? DEFAULT_WINDOW_WIDTH,
      height: raw.height ?? DEFAULT_WINDOW_HEIGHT,
      windowState,
    };
  }

  async sendCdp(method, params = {}, opts = {}) {
    if (!this.isRunning()) {
      throw new Error("Local browser runtime is not running.");
    }
    const cleanMethod = this._assertCdpMethodAllowed(method);

    // Browser-level and Target-level commands handled in-process across Electron windows.
    switch (cleanMethod) {
      case "Browser.getVersion":
        return {
          protocolVersion: CDP_PROTOCOL_VERSION,
          product: `Chrome/${process.versions?.chrome || "150.0.0.0"}`,
          revision: process.versions?.electron || "",
          userAgent: this.cleanUserAgent,
          jsVersion: process.versions?.v8 || "",
        };

      case "Browser.setDownloadBehavior": {
        const behavior = typeof params.behavior === "string" ? params.behavior.trim() : "allow";
        if (!ALLOWED_DOWNLOAD_BEHAVIORS.includes(behavior)) {
          throw new Error(`Invalid download behavior: ${behavior}`);
        }
        this.downloadBehavior = behavior;
        if (typeof params.downloadPath === "string" && params.downloadPath.trim()) {
          const requestedPath = path.resolve(params.downloadPath.trim());
          const allowedRoot = path.resolve(this.profileDir);
          const rel = path.relative(allowedRoot, requestedPath);
          if (rel.startsWith("..") || path.isAbsolute(rel)) {
            const err = new Error(
              `Refused downloadPath outside Ditto browser profile directory: ${requestedPath}`,
            );
            err.code = "download_path_outside_profile";
            throw err;
          }
          this.downloadsDir = await ensureSafeProfileDir(requestedPath);
        }
        return {};
      }

      case "Target.getTargets": {
        const targetInfos = Array.from(this.targets.values()).map((e) => this._targetInfo(e));
        return { targetInfos };
      }

      case "Target.getTargetInfo": {
        const entry = this._resolveEntry({ targetId: params.targetId });
        if (!entry) throw new Error(`Unknown targetId: ${params.targetId || "(none)"}`);
        return { targetInfo: this._targetInfo(entry) };
      }

      case "Target.createTarget": {
        const url = validateAppModeUrl(params.url || "about:blank");
        const created = await this._createTargetWindow(url, {
          show: this.showWindow,
          expectedGen: this.generation,
        });
        if (created.loadError && !created.startedDownload) {
          this._closeTargetEntry(created);
          const reason = created.loadError.code || created.loadError.message;
          throw new Error(`Navigation failed: ${reason}`);
        }
        return { targetId: created.targetId };
      }

      case "Target.attachToTarget": {
        const entry = this._resolveEntry({ targetId: params.targetId });
        if (!entry) throw new Error(`Cannot attach to unknown target: ${params.targetId || "(none)"}`);
        await this._ensureDebuggerAttached(entry);
        const sessionId = `ditto-sess-${this.nextSessionSeq++}`;
        this.sessions.set(sessionId, entry.targetId);
        return { sessionId };
      }

      case "Target.detachFromTarget": {
        if (typeof params.sessionId === "string" && params.sessionId) {
          this.sessions.delete(params.sessionId);
        }
        return {};
      }

      case "Target.activateTarget": {
        const entry = this._resolveEntry({ targetId: params.targetId });
        if (!entry) throw new Error(`Cannot activate unknown target: ${params.targetId || "(none)"}`);
        this.activeTargetId = entry.targetId;
        this._chromeExtensions?.selectTab?.(entry.webContents);
        if (entry.view) {
          this._layoutShellViews();
          this._broadcastChromeState();
        }
        if (typeof entry.win.focus === "function" && this.showWindow) {
          entry.win.focus();
        }
        return {};
      }

      case "Target.closeTarget": {
        const entry = this._resolveEntry({ targetId: params.targetId });
        if (!entry) return { success: false };
        this._closeTargetEntry(entry);
        return { success: true };
      }

      case "Browser.getWindowForTarget": {
        const entry = this._resolveEntry({ targetId: params.targetId });
        if (!entry) throw new Error("No active browser window target found.");
        return {
          windowId: entry.windowId,
          bounds: this._readBoundsFromWindow(entry),
        };
      }

      case "Browser.getWindowBounds": {
        const hasWindowId = params.windowId !== undefined && params.windowId !== null;
        const entry = hasWindowId
          ? Array.from(this.targets.values()).find((e) => e.windowId === params.windowId) || null
          : this._resolveEntry({});
        if (!entry) {
          throw new Error(
            hasWindowId ? `Unknown browser windowId: ${params.windowId}` : "No active browser window found.",
          );
        }
        return { bounds: this._readBoundsFromWindow(entry) };
      }

      case "Browser.setWindowBounds": {
        const hasWindowId = params.windowId !== undefined && params.windowId !== null;
        const entry = hasWindowId
          ? Array.from(this.targets.values()).find((e) => e.windowId === params.windowId) || null
          : this._resolveEntry({});
        if (!entry) {
          throw new Error(
            hasWindowId ? `Unknown browser windowId: ${params.windowId}` : "No active browser window found.",
          );
        }
        const b = params.bounds || {};
        if (b.windowState === "minimized") {
          entry.win.minimize?.();
        } else if (b.windowState === "fullscreen") {
          entry.win.setFullScreen?.(true);
        } else if (b.windowState === "normal") {
          if (entry.win.isFullScreen?.()) entry.win.setFullScreen?.(false);
          if (entry.win.isMinimized?.()) entry.win.restore?.();
        }
        if (
          b.left !== undefined ||
          b.top !== undefined ||
          b.width !== undefined ||
          b.height !== undefined
        ) {
          const cur = this._readBoundsFromWindow(entry);
          entry.win.setBounds?.({
            x: b.left !== undefined ? Math.round(b.left) : cur.left,
            y: b.top !== undefined ? Math.round(b.top) : cur.top,
            width: b.width !== undefined ? Math.round(b.width) : cur.width,
            height: b.height !== undefined ? Math.round(b.height) : cur.height,
          });
        }
        return {};
      }
    }

    // Enforce strict scheme gate on Page.navigate before passing to webContents.debugger.
    if (cleanMethod === "Page.navigate") {
      const targetUrl = typeof params.url === "string" ? params.url : "";
      validateAppModeUrl(targetUrl);
    }

    const entry = this._resolveEntry({ sessionId: opts.sessionId, targetId: params.targetId });
    if (!entry) {
      if (typeof opts.sessionId === "string" && opts.sessionId.trim()) {
        throw new Error(`Session with given id not found (${opts.sessionId.trim()}).`);
      }
      throw new Error(`No browser target available for CDP command ${cleanMethod}.`);
    }

    // With Developer Mode off, require Runtime.evaluate to target an isolated
    // execution context created via Page.createIsolatedWorld (never main world).
    if (cleanMethod === "Runtime.evaluate" && !this.developerFullCdp) {
      const ctxId = params?.contextId;
      const allowedSet = this.isolatedContextIds.get(entry.targetId);
      if (!Number.isInteger(ctxId) || !allowedSet || !allowedSet.has(ctxId)) {
        const err = new Error(
          "Runtime.evaluate requires an isolated world contextId created via Page.createIsolatedWorld unless Developer Mode (full CDP access) is enabled.",
        );
        err.code = "cdp_isolated_context_required";
        throw err;
      }
    }
    if (entry.crashed && !CRASH_SAFE_CDP_METHODS.has(cleanMethod)) {
      throw pageCrashedError();
    }
    await this._ensureDebuggerAttached(entry);

    const startEpoch = this.targetNavEpochs.get(entry.targetId) || 0;
    if (cleanMethod === "Page.navigate" || cleanMethod === "Page.reload") {
      this.targetNavEpochs.set(entry.targetId, startEpoch + 1);
      this.isolatedContextIds.delete(entry.targetId);
    }

    const timeoutMs =
      typeof opts.timeoutMs === "number" && opts.timeoutMs > 0
        ? opts.timeoutMs
        : this.cdpTimeoutMs || CDP_TIMEOUT_MS_BY_METHOD[cleanMethod] || DEFAULT_CDP_TIMEOUT_MS;
    const result = await this._sendDebuggerCommand(entry, cleanMethod, params || {}, timeoutMs);
    if (cleanMethod === "Page.createIsolatedWorld" && Number.isInteger(result?.executionContextId)) {
      const currentEpoch = this.targetNavEpochs.get(entry.targetId) || 0;
      if (currentEpoch === startEpoch && this.targets.has(entry.targetId)) {
        let set = this.isolatedContextIds.get(entry.targetId);
        if (!set) {
          set = new Set();
          this.isolatedContextIds.set(entry.targetId, set);
        }
        set.add(result.executionContextId);
      }
    }
    if (cleanMethod === "Page.navigate" || cleanMethod === "Page.reload") {
      this.targetNavEpochs.set(entry.targetId, (this.targetNavEpochs.get(entry.targetId) || 0) + 1);
      this.isolatedContextIds.delete(entry.targetId);
    }
    return result;
  }

  /**
   * Trusted internal seam for `BrowserProfileImporter` cookie import/readback/cleanup.
   * Keeps `Storage.setCookies`, `Storage.getCookies`, and `Network.deleteCookies`
   * blocked on the agent-facing `sendCdp()` path when Developer Mode is off.
   */
  async sendTrustedImporterCdp(method, params = {}, opts = {}) {
    if (!this.isRunning()) {
      throw new Error("Local browser runtime is not running.");
    }
    const cleanMethod = typeof method === "string" ? method.trim() : "";
    if (!TRUSTED_IMPORTER_CDP_METHODS.has(cleanMethod)) {
      const err = new Error(`CDP method "${cleanMethod}" is not permitted on the trusted importer path.`);
      err.code = "cdp_method_blocked";
      throw err;
    }
    const entry = this._resolveEntry({ sessionId: opts.sessionId, targetId: params.targetId });
    if (!entry) {
      throw new Error(`No browser target available for importer CDP command ${cleanMethod}.`);
    }
    await this._ensureDebuggerAttached(entry);
    return entry.webContents.debugger.sendCommand(cleanMethod, params || {});
  }

  async getWindowBounds(targetId) {
    const entry = this._resolveEntry({ targetId });
    if (!entry) throw new Error("No active browser window target found.");
    return {
      windowId: entry.windowId,
      targetId: entry.targetId,
      bounds: this._readBoundsFromWindow(entry),
    };
  }

  async setWindowBounds(bounds, targetId) {
    const { geometry, windowState } = normalizeWindowBoundsInput(bounds);
    const current = await this.getWindowBounds(targetId);
    if (Object.keys(geometry).length > 0) {
      if (current.bounds.windowState !== "normal") {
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

  async stopAutomation(_reason = "stopped", { closeBrowser = false } = {}) {
    this.removeManualPasskeys?.();
    this.removeManualPasskeys = null;
    this.automationPaused = true;
    this.generation += 1;
    this.launchPromise = null;
    if (closeBrowser) {
      await this.close("stopped");
      return this.status();
    }
    // Detach debugger cleanly from all tabs while keeping windows open for the user.
    for (const entry of this.targets.values()) {
      this._clearDebuggerListeners(entry);
      if (entry.debuggerAttached && entry.webContents?.debugger?.isAttached?.()) {
        try {
          entry.webContents.debugger.detach();
        } catch {
          // Ignore already detached debugger.
        }
      }
      entry.debuggerAttached = false;
    }
    // Never let an attached or background target drive the native account picker.
    if (this.installManualPasskeys && this.sessionRef && this.targets.size) {
      this.removeManualPasskeys = this.installManualPasskeys(this.sessionRef, () => {
        if (!this.automationPaused) return [];
        return Array.from(this.targets.values())
          .filter(({ win, webContents }) => !win.isDestroyed() && win.isFocused() && !webContents.debugger.isAttached())
          .map(({ win }) => win);
      });
    }
    this.sessions.clear();
    if (this.state === "running" || this.state === "starting") {
      this.state = "stopped";
    }
    this._emitChange();
    return this.status();
  }

  async close(_reason = "closed") {
    this.removeManualPasskeys?.();
    this.removeManualPasskeys = null;
    this.generation += 1;
    this.launchPromise = null;
    this._unregisterShellChromeIpc();
    const entries = Array.from(this.targets.values());
    for (const entry of entries) {
      this._removeTargetEntry(entry.targetId);
      if (entry.view) {
        try {
          this.shellWin?.contentView?.removeChildView?.(entry.view);
        } catch {
          // Ignore teardown errors.
        }
        try {
          entry.webContents?.close?.();
        } catch {
          // Ignore already closed WebContents.
        }
      } else {
        try {
          if (typeof entry.win.isDestroyed === "function" ? !entry.win.isDestroyed() : true) {
            entry.win.destroy?.();
          }
        } catch {
          // Ignore already destroyed window.
        }
      }
    }
    if (this.shellWin) {
      const win = this.shellWin;
      this.shellWin = null;
      try {
        if (typeof win.isDestroyed === "function" ? !win.isDestroyed() : true) {
          win.destroy?.();
        }
      } catch {
        // Ignore already destroyed shell window.
      }
    }
    this.targets.clear();
    this.sessions.clear();
    this.activeTargetId = "";
    this.state = "stopped";
    this._emitChange();
    return this.status();
  }

  async _safeRemoveDir(dirPath) {
    if (!dirPath) return;
    const resolved = path.resolve(dirPath);
    let stat;
    try {
      stat = await fsp.lstat(resolved);
    } catch (err) {
      if (err?.code === "ENOENT") return;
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
  }

  _resolvePartitionStoragePath() {
    if (this.sessionRef && typeof this.sessionRef.getStoragePath === "function") {
      const storagePath = this.sessionRef.getStoragePath();
      if (typeof storagePath === "string" && storagePath.trim()) {
        return path.resolve(storagePath.trim());
      }
    }
    if (this.userDataDir && this.partition.startsWith("persist:")) {
      const partitionName = this.partition.slice("persist:".length).trim();
      if (partitionName && !partitionName.includes("/") && !partitionName.includes("\\") && partitionName !== "..") {
        return path.resolve(this.userDataDir, "Partitions", partitionName);
      }
    }
    return "";
  }

  async wipeProfile() {
    await this.close("profile_wipe");
    if (this.sessionRef && typeof this.sessionRef.clearStorageData === "function") {
      await this.sessionRef.clearStorageData().catch(() => {});
    }
    if (this.sessionRef && typeof this.sessionRef.clearCache === "function") {
      await this.sessionRef.clearCache().catch(() => {});
    }
    this.recentDownloads = [];
    this.sitePermissionAnswers.clear();
    this.grantedSitePermissions.clear();
    this.inFlightDownloadPaths.clear();
    const resolved = path.resolve(this.profileDir);
    await this._safeRemoveDir(resolved);
    const partitionDir = this._resolvePartitionStoragePath();
    if (partitionDir && partitionDir !== resolved) {
      await this._safeRemoveDir(partitionDir);
    }
    return { wiped: true, profileDir: resolved, ...(partitionDir ? { partitionDir } : {}) };
  }
}

module.exports = {
  CDP_PROTOCOL_VERSION,
  CHROME_ACTION_CHANNEL,
  CHROME_STATE_CHANNEL,
  CHROME_TOOLBAR_HEIGHT,
  DEFAULT_ALLOWED_CDP_METHODS,
  DEFAULT_ELECTRON_PARTITION,
  DEFAULT_PROFILE_DIRNAME,
  ElectronBrowserRuntime,
  SENSITIVE_CDP_DENYLIST,
  buildCleanChromeUserAgent,
  isAllowedBrowserUrl,
  normalizeToolbarUrlInput,
  sanitizeDownloadFilename,
};
