"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { URL } = require("node:url");
const { SiteSkillRegistry } = require("./browser-site-skills.cjs");

const MAX_TEXT_CHARS = 20_000;
const DEFAULT_MAX_CHARS = 8_000;
const MAX_ELEMENTS = 150;
const MAX_AX_NODES = 200;
const MAX_PROBED_CHILD_FRAMES = 16;
const DEFAULT_SCROLL_PX = 600;
const MAX_SCREENSHOT_BYTES = 3.5 * 1024 * 1024;
const MAX_UPLOAD_FILES = 16;
const MAX_BROWSING_ISSUES = 50;
const TAB_OWNERSHIP_STATES = Object.freeze([
  "agent_ephemeral",
  "user",
  "deliverable",
  "kept_for_next_turn",
]);
const TAKEOVER_REASONS = Object.freeze([
  "authentication",
  "captcha",
  "user_requested",
  "other",
]);
const BROWSING_ISSUE_KINDS = Object.freeze([
  "bot_access_denied",
  "captcha_required",
  "challenge_loop",
  "site_error",
  "selector_miss",
  "other",
]);
const BLOCKED_SHORTCUT_KEYS = new Set(["q", "w", "h", "m", ",", "space"]);
const SENSITIVE_PAGE_RANK = Object.freeze({
  "": 0,
  login: 1,
  "2fa": 2,
  payment: 3,
});
// Narrow host allowlist for embedded cross-origin payment card iframes used as
// defense-in-depth only if an iframe cannot be probed in an isolated world.
const PAYMENT_IFRAME_HOSTS = new Set([
  "js.stripe.com",
  "checkout.stripe.com",
  "elements.stripe.com",
  "assets.braintreegateway.com",
  "js.squareup.com",
  "web.squarecdn.com",
  "sandbox.web.squarecdn.com",
  "checkoutshopper-live.adyen.com",
  "checkoutshopper-test.adyen.com",
]);

const BROWSER_TOOL_NAMES = new Set([
  "computer_browser",
  "computer_browser_tabs",
  "computer_browser_snapshot",
  "computer_browser_screenshot",
  "computer_browser_navigate",
  "computer_browser_click",
  "computer_browser_type",
  "computer_browser_press",
  "computer_browser_scroll",
  "computer_browser_tab_open",
  "computer_browser_tab_close",
  "computer_browser_human_input",
  "browser_tabs",
  "browser_snapshot",
  "browser_screenshot",
  "browser_navigate",
  "browser_click",
  "browser_type",
  "browser_press",
  "browser_scroll",
  "browser_tab_open",
  "browser_tab_close",
  "browser_back",
  "browser_forward",
  "browser_reload",
  "browser_wait",
  "computer_browser_upload",
  "browser_upload",
  "computer_browser_select",
  "browser_select",
  "computer_browser_browsing_issue",
  "browser_browsing_issue",
]);

function isBrowserToolName(name) {
  return typeof name === "string" && BROWSER_TOOL_NAMES.has(name.trim().toLowerCase());
}

function normalizeWebOrigin(raw) {
  if (typeof raw !== "string" || !raw.trim()) return "";
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    if (!u.host) return "";
    return `${u.protocol}//${u.host.toLowerCase()}`;
  } catch {
    return "";
  }
}

function redactTabUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return "";
  const trimmed = raw.trim();
  if (trimmed.toLowerCase() === "about:blank") return "about:blank";
  try {
    const u = new URL(trimmed);
    if (u.protocol === "http:" || u.protocol === "https:") {
      if (
        !u.search &&
        !u.hash &&
        !u.username &&
        !u.password &&
        !trimmed.includes("?") &&
        !trimmed.includes("#")
      ) {
        return trimmed;
      }
      u.username = "";
      u.password = "";
      u.search = "";
      u.hash = "";
      return u.toString();
    }
    return trimmed.split(/[?#]/, 1)[0];
  } catch {
    return trimmed.split(/[?#]/, 1)[0];
  }
}

function isKnownPaymentIframeUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return false;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase().replace(/\.$/, "");
    return PAYMENT_IFRAME_HOSTS.has(host);
  } catch {
    return false;
  }
}

function pickHigherSensitiveKind(a, b) {
  const rankA = SENSITIVE_PAGE_RANK[a] ?? 0;
  const rankB = SENSITIVE_PAGE_RANK[b] ?? 0;
  return rankB > rankA ? b : a;
}

function collectChildFrames(frameTree, limit = MAX_PROBED_CHILD_FRAMES) {
  const out = [];
  const rootChildren = Array.isArray(frameTree?.childFrames) ? frameTree.childFrames : [];
  const queue = [...rootChildren];
  while (queue.length > 0 && out.length < limit) {
    const node = queue.shift();
    if (!node || typeof node !== "object") continue;
    const frame = node.frame;
    if (frame && typeof frame.id === "string" && frame.id) {
      out.push({
        id: frame.id,
        url: typeof frame.url === "string" ? frame.url : "",
        name: typeof frame.name === "string" ? frame.name : "",
      });
    }
    if (Array.isArray(node.childFrames) && node.childFrames.length > 0) {
      queue.push(...node.childFrames);
    }
  }
  return out;
}

function buildIframeProbeExpression({ localX = null, localY = null } = {}) {
  const hasPoint = Number.isFinite(localX) && Number.isFinite(localY);
  const px = hasPoint ? Math.round(localX) : "null";
  const py = hasPoint ? Math.round(localY) : "null";
  return `(() => {
    const isSecureInput = (el) => {
      if (!el || !el.tagName) return false;
      const tag = el.tagName.toLowerCase();
      if (tag !== "input" && tag !== "textarea") return false;
      const type = (el.getAttribute("type") || "").toLowerCase();
      const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
      const name = ((el.getAttribute("name") || "") + " " + (el.getAttribute("id") || "")).toLowerCase();
      if (type === "password") return true;
      if (/(current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp)/.test(ac)) return true;
      if (/(password|passwd|passcode|otp|2fa|cvv|cvc|card.?number|ssn)/.test(name)) return true;
      return false;
    };
    let node = null;
    if (${hasPoint ? "true" : "false"} && typeof document.elementFromPoint === "function") {
      try { node = document.elementFromPoint(${px}, ${py}); } catch {}
    }
    if (!node && document.activeElement && document.activeElement !== document.body) {
      node = document.activeElement;
    }
    let elementLabel = "";
    let elementRole = "";
    let isSecureField = false;
    if (node && node.tagName) {
      elementRole = node.getAttribute("role") || node.tagName.toLowerCase();
      elementLabel = (
        node.getAttribute("aria-label") ||
        node.innerText ||
        node.getAttribute("placeholder") ||
        node.getAttribute("title") ||
        ""
      ).trim().slice(0, 120);
      isSecureField = isSecureInput(node);
    }
    let sensitivePageKind = "";
    const hasPasswordField = Boolean(document.querySelector('input[type="password"]'));
    const hasOtpField = Boolean(document.querySelector('input[autocomplete="one-time-code"], input[name*="otp" i], input[name*="2fa" i], input[name*="totp" i]'));
    const hasPaymentField = Boolean(document.querySelector('input[autocomplete^="cc-"], input[name*="cardnumber" i], input[name*="cvv" i], input[name*="cvc" i]'));
    if (hasPaymentField) sensitivePageKind = "payment";
    else if (hasOtpField) sensitivePageKind = "2fa";
    else if (hasPasswordField) sensitivePageKind = "login";
    return { elementLabel, elementRole, isSecureField, sensitivePageKind };
  })()`;
}

function validateWebNavigationUrl(raw) {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 4096) {
    throw new Error("A valid http(s) URL is required.");
  }
  const trimmed = raw.trim();
  if (trimmed.toLowerCase() === "about:blank") {
    return "about:blank";
  }
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) ? trimmed : `https://${trimmed}`;
  let u;
  try {
    u = new URL(withScheme);
  } catch {
    throw new Error("Invalid web URL.");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error(`Refused non-web URL scheme (${u.protocol}). Only http:// and https:// are allowed.`);
  }
  return u.toString();
}

function normalizeBrowserCall(toolName, rawArgs = {}) {
  const name = typeof toolName === "string" ? toolName.trim().toLowerCase() : "";
  const args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? { ...rawArgs } : {};

  if (name === "computer_browser") {
    const action = typeof args.action === "string" ? args.action.trim().toLowerCase() : "";
    return { action, args };
  }
  switch (name) {
    case "computer_browser_tabs":
    case "browser_tabs":
      return { action: "tabs", args: { tab_action: args.tab_action || "list", ...args } };
    case "computer_browser_tab_open":
    case "browser_tab_open":
      return { action: "tabs", args: { ...args, tab_action: "new" } };
    case "computer_browser_tab_close":
    case "browser_tab_close":
      return { action: "tabs", args: { ...args, tab_action: "close" } };
    case "computer_browser_snapshot":
    case "browser_snapshot":
      return { action: "snapshot", args };
    case "computer_browser_screenshot":
    case "browser_screenshot":
      return { action: "screenshot", args };
    case "computer_browser_navigate":
    case "browser_navigate":
      return { action: "open", args };
    case "computer_browser_click":
    case "browser_click":
      return { action: "click", args };
    case "computer_browser_type":
    case "browser_type":
      return { action: "type", args };
    case "computer_browser_press":
    case "browser_press":
      return { action: "press", args };
    case "computer_browser_scroll":
    case "browser_scroll":
      return { action: "scroll", args };
    case "browser_back":
      return { action: "back", args };
    case "browser_forward":
      return { action: "forward", args };
    case "browser_reload":
      return { action: "reload", args };
    case "browser_wait":
      return { action: "wait", args };
    case "computer_browser_upload":
    case "browser_upload":
      return { action: "upload_files", args };
    case "computer_browser_select":
    case "browser_select":
      return { action: "select_option", args };
    case "computer_browser_browsing_issue":
    case "browser_browsing_issue":
      return { action: "report_issue", args };
    case "computer_browser_human_input":
      return { action: "human_input", args };
    default:
      return { action: "", args };
  }
}

function isNavigationAction(action, args) {
  if (action === "open" || action === "navigate" || action === "goto") return true;
  if (action === "tabs") {
    const tabAction = typeof args?.tab_action === "string" ? args.tab_action.trim().toLowerCase() : "list";
    return tabAction === "new" || tabAction === "open";
  }
  return false;
}

function isObserveAction(action, args) {
  if (action === "snapshot" || action === "screenshot") return true;
  if (action === "tabs") {
    const tabAction = typeof args?.tab_action === "string" ? args.tab_action.trim().toLowerCase() : "list";
    return tabAction === "" || tabAction === "list";
  }
  return false;
}

function makeMcpResult(structured, textSummary, { isError = false, image = null } = {}) {
  const content = [];
  if (textSummary) {
    content.push({ type: "text", text: textSummary });
  }
  if (image && image.data && image.mimeType) {
    content.push({
      type: "image",
      data: image.data,
      mimeType: image.mimeType,
    });
  }
  return {
    isError,
    content,
    structuredContent: structured,
  };
}

function makeLocalRefusal(code, reason) {
  return makeMcpResult(
    {
      ok: false,
      code,
      decision: "refused_locally",
    },
    reason,
    { isError: true },
  );
}

const SPECIAL_KEY_MAP = {
  enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
  return: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
  tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
  escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
  esc: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
  backspace: { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 },
  delete: { key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 },
  space: { key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " },
  arrowup: { key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 },
  up: { key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 },
  arrowdown: { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 },
  down: { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 },
  arrowleft: { key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 },
  left: { key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 },
  arrowright: { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 },
  right: { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 },
  pageup: { key: "PageUp", code: "PageUp", windowsVirtualKeyCode: 33 },
  pagedown: { key: "PageDown", code: "PageDown", windowsVirtualKeyCode: 34 },
  home: { key: "Home", code: "Home", windowsVirtualKeyCode: 36 },
  end: { key: "End", code: "End", windowsVirtualKeyCode: 35 },
};

/**
 * LocalBrowserDriver executes `computer_browser` and granular browser tools
 * against a `BrowserRuntime` over CDP pipe while enforcing:
 * - Real CDP target origin resolution (never trusting model args)
 * - TOCTOU `expectedOrigin` verification before non-navigation actions
 * - Mac-local non-overridable `ComputerLocalPolicy` rules & sanitized audit log
 * - CDP `Page.startScreencast` live-view source for `ComputerLiveStreamManager`
 */
function normalizeTakeoverReason(raw) {
  const clean = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return TAKEOVER_REASONS.includes(clean) ? clean : "other";
}

function normalizeTabOwnership(raw, fallback = "user") {
  const clean = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return TAB_OWNERSHIP_STATES.includes(clean) ? clean : fallback;
}

function buildCompactAxLines(axNodes) {
  if (!Array.isArray(axNodes) || axNodes.length === 0) return [];
  const lines = [];
  for (let i = 0; i < axNodes.length; i++) {
    const n = axNodes[i];
    if (!n || !n.role) continue;
    const ref = `ax${i + 1}`;
    const namePart = n.name ? ` "${String(n.name).replace(/\s+/g, " ").trim().slice(0, 120)}"` : "";
    lines.push(`[${ref}] ${n.role}${namePart}`);
  }
  return lines;
}

function computeAxDiff(prevLines, nextLines) {
  if (!Array.isArray(prevLines) || prevLines.length === 0) {
    return {
      unchanged: false,
      diff: nextLines.join("\n"),
      changedCount: nextLines.length,
    };
  }
  if (
    prevLines.length === nextLines.length &&
    prevLines.every((line, idx) => line === nextLines[idx])
  ) {
    return {
      unchanged: true,
      diff: "no change",
      changedCount: 0,
    };
  }
  const prevSet = new Set(prevLines);
  const changed = [];
  for (const line of nextLines) {
    if (!prevSet.has(line)) {
      changed.push(`~ ${line}`);
    }
  }
  const nextSet = new Set(nextLines);
  for (const line of prevLines) {
    if (!nextSet.has(line)) {
      changed.push(`- ${line}`);
    }
  }
  return {
    unchanged: false,
    diff: changed.length > 0 ? changed.join("\n") : "no change",
    changedCount: changed.length,
  };
}

class LocalBrowserDriver {
  constructor({
    runtime,
    localPolicy = null,
    autoLaunch = true,
    onActivity = null,
    onBrowsingIssue = null,
    onApproveUpload = null,
    siteSkills = null,
    browserSettings = null,
    logError = () => {},
  } = {}) {
    if (!runtime) {
      throw new Error("LocalBrowserDriver requires a BrowserRuntime instance.");
    }
    this.runtime = runtime;
    this.localPolicy = localPolicy || null;
    this.autoLaunch = autoLaunch;
    this.onActivity = typeof onActivity === "function" ? onActivity : null;
    this.onBrowsingIssue = typeof onBrowsingIssue === "function" ? onBrowsingIssue : null;
    this.onApproveUpload = typeof onApproveUpload === "function" ? onApproveUpload : null;
    this.siteSkills = siteSkills || new SiteSkillRegistry();
    this.browserSettings = browserSettings || null;
    this.logError = typeof logError === "function" ? logError : () => {};

    this.activeTargetId = "";
    this.humanControlActive = false;
    this._activeDriveCount = 0;
    this._lastActiveTabIndices = [];
    this._lastTaskLabel = "";
    this.snapshotGen = 0;
    this.sessions = new Map(); // targetId -> sessionId
    this.dialogUnsubs = new Map(); // targetId -> unsubscribe
    this.openDialogs = new Map(); // sessionId -> dialog that is blocking the page
    this.answeredDialogs = []; // dialogs answered during the current call
    this.isolatedWorlds = new Map(); // "${sessionId}:${frameId}" -> executionContextId
    this.tabOwnership = new Map(); // targetId -> "agent_ephemeral" | "user" | "deliverable" | "kept_for_next_turn"
    this.lastAxLinesByTarget = new Map(); // targetId -> string[]
    this.browsingIssues = [];
    this.screencast = {
      active: false,
      targetId: "",
      sessionId: "",
      maxWidth: 0,
      maxHeight: 0,
      quality: 0,
      latestFrame: null,
      unsub: null,
    };
    this.callTail = Promise.resolve();
  }

  getTabOwnership(targetId) {
    return this.tabOwnership.get(targetId) || "user";
  }

  setTabOwnership(targetId, state) {
    if (!targetId) return "user";
    const normalized = normalizeTabOwnership(state, "user");
    this.tabOwnership.set(targetId, normalized);
    return normalized;
  }

  getBrowsingIssues() {
    return this.browsingIssues.map((item) => ({ ...item }));
  }

  recordBrowsingIssue({ kind = "other", url = "", origin = "", httpStatus = 0, detail = "" } = {}) {
    const cleanKind = BROWSING_ISSUE_KINDS.includes(String(kind).trim().toLowerCase())
      ? String(kind).trim().toLowerCase()
      : "other";
    const safeUrl = redactTabUrl(url);
    const entry = {
      kind: cleanKind,
      url: safeUrl,
      origin: origin || normalizeWebOrigin(url),
      httpStatus: Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599 ? httpStatus : 0,
      detail: typeof detail === "string" ? detail.trim().slice(0, 400) : "",
      recordedAt: new Date().toISOString(),
    };
    this.browsingIssues.unshift(entry);
    if (this.browsingIssues.length > MAX_BROWSING_ISSUES) {
      this.browsingIssues.length = MAX_BROWSING_ISSUES;
    }
    if (this.onBrowsingIssue) {
      try {
        this.onBrowsingIssue(entry);
      } catch (err) {
        this.logError("LocalBrowserDriver onBrowsingIssue callback failed", err);
      }
    }
    return entry;
  }

  get enabled() {
    if (this.localPolicy?.status().localStopped) return false;
    if (this.localPolicy && this.localPolicy.status().browserControlEnabled !== true) {
      return false;
    }
    return this.runtime.isRunning() || Boolean(this.runtime.discoverBrowsers?.().recommended);
  }

  setHumanControl(active) {
    this.humanControlActive = Boolean(active);
    if (this.humanControlActive) {
      this._emitActivity({ driving: false, activeTabIndices: [], taskLabel: "" });
    } else if (this._activeDriveCount > 0) {
      this._emitActivity({
        driving: true,
        activeTabIndices: this._lastActiveTabIndices,
        taskLabel: this._lastTaskLabel || "Browser",
      });
    }
  }

  isHumanControlActive() {
    return this.humanControlActive === true;
  }

  _throwIfHumanControlActive() {
    if (this.humanControlActive) {
      const err = new Error(
        "You currently have control of Ditto Browser. Click Hand back to resume agent actions.",
      );
      err.code = "human_control_active";
      throw err;
    }
  }

  setActivityListener(listener) {
    this.onActivity = typeof listener === "function" ? listener : null;
  }

  _emitActivity(activity) {
    if (!this.onActivity) return;
    try {
      this.onActivity(activity);
    } catch (err) {
      this.logError("LocalBrowserDriver onActivity callback failed", err);
    }
  }

  _assertBrowserControlAllowed() {
    if (this.localPolicy?.status().localStopped) {
      const err = new Error("Local computer control is stopped on this Mac.");
      err.code = "local_stopped";
      throw err;
    }
    if (this.localPolicy && this.localPolicy.status().browserControlEnabled !== true) {
      const err = new Error("Local browser control is not enabled on this Mac.");
      err.code = "browser_control_disabled";
      throw err;
    }
  }

  async _ensureRuntime() {
    this._assertBrowserControlAllowed();
    if (!this.runtime.isRunning()) {
      if (!this.autoLaunch) {
        const err = new Error("Local browser is not running.");
        err.code = "browser_not_running";
        throw err;
      }
      await this.runtime.ensureRunning();
    }
  }

  async _listPageTargets() {
    const res = await this.runtime.sendCdp("Target.getTargets");
    const infos = Array.isArray(res?.targetInfos) ? res.targetInfos : [];
    return infos.filter((t) => t && t.type === "page" && typeof t.targetId === "string");
  }

  async _ensureActiveTarget(preferredIndex = null) {
    let pages = await this._listPageTargets();
    if (pages.length === 0) {
      const created = await this.runtime.sendCdp("Target.createTarget", {
        url: "about:blank",
      });
      if (created?.targetId) {
        this.activeTargetId = created.targetId;
      }
      pages = await this._listPageTargets();
    }
    if (pages.length === 0) {
      throw new Error("No browser tab is available.");
    }
    if (
      Number.isInteger(preferredIndex) &&
      preferredIndex >= 0 &&
      preferredIndex < pages.length
    ) {
      this.activeTargetId = pages[preferredIndex].targetId;
      return pages[preferredIndex];
    }
    const existing = pages.find((p) => p.targetId === this.activeTargetId);
    if (existing) return existing;
    this.activeTargetId = pages[0].targetId;
    return pages[0];
  }

  async _resolveTargetById(targetId, preferredIndex = null) {
    if (typeof targetId === "string" && targetId) {
      const pages = await this._listPageTargets();
      const matched = pages.find((p) => p.targetId === targetId);
      if (!matched) {
        throw new Error("Inspected browser tab is no longer available.");
      }
      this.activeTargetId = matched.targetId;
      return matched;
    }
    return this._ensureActiveTarget(preferredIndex);
  }

  async _ensureSession(targetId) {
    const cached = this.sessions.get(targetId);
    if (cached && this.runtime.isRunning()) {
      return cached;
    }
    const attached = await this.runtime.sendCdp("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const sessionId = attached?.sessionId;
    if (!sessionId) {
      throw new Error("Failed to attach CDP session to browser target.");
    }
    this.sessions.set(targetId, sessionId);
    this._watchDialogs(targetId, sessionId);
    await this.runtime.sendCdp("Page.enable", {}, { sessionId }).catch(() => {});
    await this.runtime.sendCdp("Runtime.enable", {}, { sessionId }).catch(() => {});
    return sessionId;
  }

  /**
   * A page's alert(), confirm() or prompt() blocks its scripts until someone
   * answers. While the agent drives, answer at once. When a person has control,
   * leave the dialog on screen for them.
   */
  _watchDialogs(targetId, sessionId) {
    this._unwatchDialogs(targetId);
    if (typeof this.runtime.onCdpEvent !== "function") return;
    const offOpen = this.runtime.onCdpEvent(
      "Page.javascriptDialogOpening",
      (params, eventSessionId) => {
        if (eventSessionId !== sessionId) return;
        this.openDialogs.set(sessionId, { ...params });
        if (this._activeDriveCount > 0 && !this.humanControlActive) {
          void this._answerDialog(sessionId);
        }
      },
    );
    const offClosed = this.runtime.onCdpEvent(
      "Page.javascriptDialogClosed",
      (_params, eventSessionId) => {
        if (eventSessionId === sessionId) this.openDialogs.delete(sessionId);
      },
    );
    // The person can close a tab too, so the driver's own close is not enough.
    const forget = () => {
      if (this.sessions.get(targetId) === sessionId) this.sessions.delete(targetId);
      this._unwatchDialogs(targetId);
    };
    const offDestroyed = this.runtime.onCdpEvent("Target.targetDestroyed", (params) => {
      if (params?.targetId === targetId) forget();
    });
    const offDetached = this.runtime.onCdpEvent("Target.detachedFromTarget", (params) => {
      if (params?.sessionId === sessionId) forget();
    });
    this.dialogUnsubs.set(targetId, () => {
      offOpen();
      offClosed();
      offDestroyed();
      offDetached();
      this.openDialogs.delete(sessionId);
    });
  }

  _unwatchDialogs(targetId) {
    const unwatch = this.dialogUnsubs.get(targetId);
    this.dialogUnsubs.delete(targetId);
    unwatch?.();
  }

  /**
   * Answers with the choice that commits to nothing: OK on an alert, Cancel on
   * a confirm or prompt. "Leave page?" is accepted only when the agent's own
   * navigation raised it.
   */
  async _answerDialog(sessionId) {
    const dialog = this.openDialogs.get(sessionId);
    if (!dialog || dialog.answering) return;
    dialog.answering = true;
    const type = typeof dialog.type === "string" ? dialog.type : "alert";
    const accept = type === "alert" || (type === "beforeunload" && this._activeDriveCount > 0);
    try {
      await this.runtime.sendCdp("Page.handleJavaScriptDialog", { accept }, { sessionId });
    } catch (err) {
      this.logError("Failed to answer a page dialog", err);
      // Still open as far as we know, so the next call tries again.
      dialog.answering = false;
      return;
    }
    if (this.openDialogs.get(sessionId) === dialog) this.openDialogs.delete(sessionId);
    this.answeredDialogs.push({
      type,
      message: String(dialog.message || "").slice(0, 300),
      answer: accept ? "ok" : "cancel",
      origin: normalizeWebOrigin(dialog.url || ""),
    });
  }

  /** Adds the dialogs answered during this call to its result, so the agent knows. */
  _withAnsweredDialogs(result, authorizedOrigin) {
    const answered = this.answeredDialogs;
    this.answeredDialogs = [];
    if (answered.length === 0 || !result?.structuredContent) return result;
    const dialogs = answered.map(({ type, message, answer, origin }) => ({
      type,
      answer,
      // Text from a site this call was not approved for stays out of the result.
      ...(origin && origin === authorizedOrigin ? { message } : {}),
    }));
    result.structuredContent.dialogs = dialogs;
    for (const { type, answer, message } of dialogs) {
      const said = message ? ` saying "${message}"` : "";
      const next =
        answer === "cancel" ? " To choose OK, ask the person to take over the browser." : "";
      result.content.push({
        type: "text",
        text: `The page showed a ${type} dialog${said}. Ditto answered ${answer === "ok" ? "OK" : "Cancel"}.${next}`,
      });
    }
    return result;
  }

  async _evalInTarget(sessionId, expression, { returnByValue = true, awaitPromise = false } = {}) {
    if (this.runtime?.requiresIsolatedEval && !this.runtime?.developerFullCdp) {
      return this._evalInIsolatedWorld(sessionId, expression, { returnByValue, awaitPromise });
    }
    const res = await this.runtime.sendCdp(
      "Runtime.evaluate",
      {
        expression,
        returnByValue,
        awaitPromise,
      },
      { sessionId },
    );
    if (res?.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          "Browser evaluation failed.",
      );
    }
    return res?.result?.value;
  }

  _getCachedIsolatedWorld(sessionId, frameId) {
    if (!sessionId || !frameId) return undefined;
    return this.isolatedWorlds.get(`${sessionId}:${frameId}`);
  }

  _setCachedIsolatedWorld(sessionId, frameId, contextId) {
    if (!sessionId || !frameId || typeof contextId !== "number") return;
    if (this.isolatedWorlds.size >= 256) {
      this.isolatedWorlds.clear();
    }
    this.isolatedWorlds.set(`${sessionId}:${frameId}`, contextId);
  }

  _deleteCachedIsolatedWorld(sessionId, frameId) {
    if (!sessionId || !frameId) return;
    this.isolatedWorlds.delete(`${sessionId}:${frameId}`);
  }

  async _createIsolatedWorld(sessionId, frameId, { cacheContext = true } = {}) {
    const world = await this.runtime.sendCdp(
      "Page.createIsolatedWorld",
      {
        frameId,
        worldName: "ditto-policy-probe",
        grantUniveralAccess: false,
      },
      { sessionId },
    );
    if (typeof world?.executionContextId !== "number") {
      throw new Error("Page.createIsolatedWorld did not return executionContextId.");
    }
    if (cacheContext) {
      this._setCachedIsolatedWorld(sessionId, frameId, world.executionContextId);
    }
    return world.executionContextId;
  }

  async _evalInFrameIsolatedWorld(sessionId, frameId, expression, { cacheContext = true } = {}) {
    const evalOnce = async (contextId) => {
      const res = await this.runtime.sendCdp(
        "Runtime.evaluate",
        {
          expression,
          contextId,
          returnByValue: true,
          awaitPromise: false,
        },
        { sessionId },
      );
      if (res?.exceptionDetails) {
        throw new Error(
          res.exceptionDetails.exception?.description ||
            res.exceptionDetails.text ||
            "Browser evaluation failed.",
        );
      }
      return res?.result?.value;
    };

    if (cacheContext) {
      const cached = this._getCachedIsolatedWorld(sessionId, frameId);
      if (cached !== undefined) {
        try {
          return await evalOnce(cached);
        } catch {
          this._deleteCachedIsolatedWorld(sessionId, frameId);
        }
      }
    }

    const contextId = await this._createIsolatedWorld(sessionId, frameId, { cacheContext });
    try {
      return await evalOnce(contextId);
    } catch (err) {
      if (cacheContext) {
        this._deleteCachedIsolatedWorld(sessionId, frameId);
      }
      throw err;
    }
  }

  async _evalInIsolatedWorld(
    sessionId,
    expression,
    { frameTree = null, cacheContext = true, returnByValue = true, awaitPromise = false } = {},
  ) {
    const evalOnce = async (contextId) => {
      const evalParams = {
        expression,
        returnByValue,
        awaitPromise,
      };
      if (contextId !== undefined) {
        evalParams.contextId = contextId;
      }
      const res = await this.runtime.sendCdp("Runtime.evaluate", evalParams, { sessionId });
      if (res?.exceptionDetails) {
        throw new Error(
          res.exceptionDetails.exception?.description ||
            res.exceptionDetails.text ||
            "Browser evaluation failed.",
        );
      }
      return res?.result?.value;
    };

    let frameId = "";
    try {
      const tree = frameTree || (await this.runtime.sendCdp("Page.getFrameTree", {}, { sessionId }));
      frameId = typeof tree?.frameTree?.frame?.id === "string" ? tree.frameTree.frame.id : "";
    } catch (err) {
      if (err?.code === "page_crashed") throw err;
      frameId = "";
    }

    if (frameId && cacheContext) {
      const cached = this._getCachedIsolatedWorld(sessionId, frameId);
      if (cached !== undefined) {
        try {
          return await evalOnce(cached);
        } catch {
          this._deleteCachedIsolatedWorld(sessionId, frameId);
        }
      }
    }

    let contextId;
    if (frameId) {
      try {
        contextId = await this._createIsolatedWorld(sessionId, frameId, { cacheContext });
      } catch (err) {
        if (this.runtime?.requiresIsolatedEval && !this.runtime?.developerFullCdp) {
          throw err;
        }
        // Older or mocked CDP targets without Page.createIsolatedWorld fall back
        // to Runtime.evaluate; origin/URL NEVER come from JS evaluation anyway.
      }
    }
    if (contextId === undefined && this.runtime?.requiresIsolatedEval && !this.runtime?.developerFullCdp) {
      const err = new Error("Failed to create an isolated execution world for browser evaluation.");
      err.code = "cdp_isolated_context_required";
      throw err;
    }

    try {
      return await evalOnce(contextId);
    } catch (err) {
      if (frameId && contextId !== undefined && cacheContext) {
        this._deleteCachedIsolatedWorld(sessionId, frameId);
      }
      throw err;
    }
  }

  async _probeChildFrames(sessionId, childFrames, { targetedIframe = null, args = {} } = {}) {
    let sensitivePageKind = "";
    let isSecureField = false;
    let elementLabel = "";
    let elementRole = "";
    let cachedIframeTargets = null;

    const getIframeTargets = async () => {
      if (cachedIframeTargets !== null) return cachedIframeTargets;
      try {
        const res = await this.runtime.sendCdp("Target.getTargets");
        const infos = Array.isArray(res?.targetInfos) ? res.targetInfos : [];
        cachedIframeTargets = infos.filter(
          (t) => t && t.type === "iframe" && typeof t.targetId === "string",
        );
      } catch {
        cachedIframeTargets = [];
      }
      return cachedIframeTargets;
    };

    const rawX = Number(args.x);
    const rawY = Number(args.y);
    const hasArgsPoint =
      args.x !== undefined &&
      args.x !== null &&
      args.y !== undefined &&
      args.y !== null &&
      Number.isFinite(rawX) &&
      Number.isFinite(rawY);

    let targetedChildId = "";
    if (targetedIframe && childFrames.length > 0) {
      const exactMatch = childFrames.find(
        (c) =>
          (targetedIframe.src && c.url && targetedIframe.src === c.url) ||
          (targetedIframe.name && c.name && targetedIframe.name === c.name),
      );
      if (exactMatch) {
        targetedChildId = exactMatch.id;
      } else {
        const declaredOrigin = normalizeWebOrigin(targetedIframe.src || "");
        const sameOriginMatches = declaredOrigin
          ? childFrames.filter((c) => normalizeWebOrigin(c.url || "") === declaredOrigin)
          : [];
        if (sameOriginMatches.length === 1) {
          targetedChildId = sameOriginMatches[0].id;
        } else if (childFrames.length === 1) {
          targetedChildId = childFrames[0].id;
        }
      }
    }

    for (const child of childFrames) {
      const childUrl = child.url || "";
      if (childUrl && /^(?:chrome-extension|devtools):/i.test(childUrl)) continue;

      const matchesTargetedIframe = Boolean(targetedChildId && child.id === targetedChildId);
      const localX =
        matchesTargetedIframe && hasArgsPoint && Number.isFinite(targetedIframe.left)
          ? rawX - targetedIframe.left
          : null;
      const localY =
        matchesTargetedIframe && hasArgsPoint && Number.isFinite(targetedIframe.top)
          ? rawY - targetedIframe.top
          : null;
      const probeExpr = buildIframeProbeExpression({ localX, localY });

      let probed = null;
      try {
        probed = await this._evalInFrameIsolatedWorld(sessionId, child.id, probeExpr);
      } catch {
        // Cross-origin OOPIF frames live in their own CDP iframe target.
        const iframeTargets = await getIframeTargets();
        const oopif = iframeTargets.find((t) => t.targetId === child.id);
        if (oopif) {
          let iframeSessionId = "";
          try {
            const attached = await this.runtime.sendCdp("Target.attachToTarget", {
              targetId: oopif.targetId,
              flatten: true,
            });
            iframeSessionId = attached?.sessionId || "";
            if (iframeSessionId) {
              probed = await this._evalInIsolatedWorld(iframeSessionId, probeExpr, {
                cacheContext: false,
              });
            }
          } catch {
            // Unscriptable or closed OOPIF target.
          } finally {
            if (iframeSessionId) {
              await this.runtime
                .sendCdp("Target.detachFromTarget", { sessionId: iframeSessionId })
                .catch(() => {});
            }
          }
        }
      }

      if (probed && typeof probed === "object") {
        if (typeof probed.sensitivePageKind === "string" && probed.sensitivePageKind) {
          sensitivePageKind = pickHigherSensitiveKind(sensitivePageKind, probed.sensitivePageKind);
        }
        if (probed.isSecureField === true || (matchesTargetedIframe && probed.sensitivePageKind)) {
          isSecureField = true;
        }
        if (!elementLabel && typeof probed.elementLabel === "string" && probed.elementLabel) {
          elementLabel = probed.elementLabel;
        }
        if (!elementRole && typeof probed.elementRole === "string" && probed.elementRole) {
          elementRole = probed.elementRole;
        }
      } else if (isKnownPaymentIframeUrl(childUrl)) {
        sensitivePageKind = pickHigherSensitiveKind(sensitivePageKind, "payment");
        if (matchesTargetedIframe) {
          isSecureField = true;
        }
      }
    }

    if (targetedIframe && isKnownPaymentIframeUrl(targetedIframe.src)) {
      sensitivePageKind = pickHigherSensitiveKind(sensitivePageKind, "payment");
      isSecureField = true;
    }

    return { sensitivePageKind, isSecureField, elementLabel, elementRole };
  }

  async _readCdpTargetInfo(target) {
    let realUrl = typeof target?.url === "string" ? target.url : "";
    let realTitle = typeof target?.title === "string" ? target.title : "";
    if (target?.targetId) {
      try {
        const infoRes = await this.runtime.sendCdp("Target.getTargetInfo", {
          targetId: target.targetId,
        });
        if (infoRes?.targetInfo?.url) realUrl = infoRes.targetInfo.url;
        if (infoRes?.targetInfo?.title) realTitle = infoRes.targetInfo.title;
      } catch {
        // Fall back to target list metadata.
      }
    }
    return {
      url: realUrl,
      origin: normalizeWebOrigin(realUrl),
      title: realTitle,
    };
  }

  /**
   * Trusted server-side probe (`browser_target` relay RPC): inspects the REAL
   * active (or `tab_index`) CDP target and optional referenced element to supply
   * authoritative origin, URL, title, secure-field status, and login/2FA/payment
   * page signals to `computerpolicy` — never trusting model arguments or main-world JS.
   *
   * Side-effect free before approval: never auto-launches Chrome and never
   * creates tabs or mutates `activeTargetId` during a probe.
   */
  async inspectTarget(toolName, rawArgs = {}) {
    this._assertBrowserControlAllowed();
    const { action, args } = normalizeBrowserCall(toolName, rawArgs);
    const navAction = isNavigationAction(action, args);

    if (!this.runtime.isRunning()) {
      if (navAction) {
        return {
          url: "about:blank",
          origin: "",
          title: "",
          targetId: "",
          elementLabel: "",
          elementRole: "",
          isSecureField: false,
          sensitivePageKind: "",
          available: true,
          running: false,
        };
      }
      const err = new Error("Local browser is not running.");
      err.code = "browser_not_running";
      throw err;
    }

    const pages = await this._listPageTargets();
    if (pages.length === 0) {
      if (navAction) {
        return {
          url: "about:blank",
          origin: "",
          title: "",
          targetId: "",
          elementLabel: "",
          elementRole: "",
          isSecureField: false,
          sensitivePageKind: "",
          available: true,
          running: true,
        };
      }
      const err = new Error("No browser tab is available.");
      err.code = "browser_not_running";
      throw err;
    }

    const tabIndex = Number.isInteger(args.tab_index) ? args.tab_index : null;
    const target =
      tabIndex !== null && tabIndex >= 0 && tabIndex < pages.length
        ? pages[tabIndex]
        : pages.find((p) => p.targetId === this.activeTargetId) || pages[0];
    const sessionId = await this._ensureSession(target.targetId);
    // A dialog that opened between calls would block every probe below. During a
    // call the listener answers, and a probe must never be what leaves a page.
    if (!this.humanControlActive && this._activeDriveCount === 0) await this._answerDialog(sessionId);

    // Read real target URL & origin strictly from CDP (never from page JS or model args).
    const cdpInfo = await this._readCdpTargetInfo(target);
    const realUrl = cdpInfo.url;
    let realTitle = cdpInfo.title;

    let elementLabel = "";
    let elementRole = "";
    let isSecureField = false;
    let sensitivePageKind = "";

    const realOrigin = normalizeWebOrigin(realUrl);
    if (realOrigin) {
      let frameTreeRes = null;
      try {
        frameTreeRes = await this.runtime.sendCdp("Page.getFrameTree", {}, { sessionId });
      } catch {
        frameTreeRes = null;
      }

      let targetedIframe = null;
      let effectiveProbeArgs = args;
      try {
        const refArg = typeof args.ref === "string" ? args.ref.trim() : "";
        const selectorArg = typeof args.selector === "string" ? args.selector.trim() : "";
        const targetTextArg = typeof args.target === "string" ? args.target.trim() : "";
        const roleArg = typeof args.role === "string" ? args.role.trim().toLowerCase() : "";
        const nameArg =
          typeof args.name === "string"
            ? args.name.trim()
            : typeof args.label === "string"
              ? args.label.trim()
              : "";
        const exactMatch = args.exact === true;
        const rawX = Number(args.x);
        const rawY = Number(args.y);
        const hasPointArg =
          args.x !== undefined &&
          args.x !== null &&
          args.y !== undefined &&
          args.y !== null &&
          Number.isFinite(rawX) &&
          Number.isFinite(rawY);
        let scaledX = hasPointArg ? Math.round(rawX) : null;
        let scaledY = hasPointArg ? Math.round(rawY) : null;
        const coordSpace =
          typeof args.coord_space === "string" ? args.coord_space.trim().toLowerCase() : "";
        if (hasPointArg && coordSpace === "normalized_1000") {
          const vp = await this._getViewportDimensions(sessionId);
          const clampedX = Math.max(0, Math.min(999, rawX));
          const clampedY = Math.max(0, Math.min(999, rawY));
          scaledX = Math.round((clampedX / 1000) * vp.width);
          scaledY = Math.round((clampedY / 1000) * vp.height);
          effectiveProbeArgs = { ...args, x: scaledX, y: scaledY };
        }
        const pointX = hasPointArg ? scaledX : "null";
        const pointY = hasPointArg ? scaledY : "null";
        const probed = await this._evalInIsolatedWorld(
          sessionId,
          `(() => {
            const title = String(document.title || "");
            const findNode = () => {
              const ref = ${JSON.stringify(refArg)};
              if (ref) {
                const byRef = document.querySelector('[data-ditto-ref="' + CSS.escape(ref) + '"]');
                if (byRef) return byRef;
              }
              const sel = ${JSON.stringify(selectorArg)};
              if (sel) {
                try { const n = document.querySelector(sel); if (n) return n; } catch {}
              }
              const wantedRole = ${JSON.stringify(roleArg)};
              const wantedName = ${JSON.stringify(nameArg)};
              const exact = ${exactMatch ? "true" : "false"};
              if (wantedRole || wantedName) {
                const getAccRole = (el) => {
                  const explicit = (el.getAttribute("role") || "").trim().toLowerCase();
                  if (explicit) return explicit;
                  const tag = el.tagName.toLowerCase();
                  if (tag === "a" && el.hasAttribute("href")) return "link";
                  if (tag === "button") return "button";
                  if (tag === "textarea") return "textbox";
                  if (tag === "select") return "combobox";
                  if (tag === "input") {
                    const t = (el.getAttribute("type") || "text").toLowerCase();
                    if (t === "button" || t === "submit" || t === "reset") return "button";
                    if (t === "checkbox") return "checkbox";
                    if (t === "radio") return "radio";
                    return "textbox";
                  }
                  if (el.isContentEditable) return "textbox";
                  return tag;
                };
                const getAccName = (el) => {
                  const aria = (el.getAttribute("aria-label") || "").trim();
                  if (aria) return aria;
                  if (el.id) {
                    const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
                    if (lbl && lbl.innerText) return lbl.innerText.trim();
                  }
                  const parentLbl = el.closest("label");
                  if (parentLbl && parentLbl.innerText) return parentLbl.innerText.trim();
                  return (
                    el.innerText ||
                    el.getAttribute("placeholder") ||
                    el.getAttribute("title") ||
                    el.getAttribute("name") ||
                    ""
                  ).trim();
                };
                const matchesName = (actual, expected) => {
                  if (!expected) return true;
                  const a = actual.toLowerCase();
                  const e = expected.toLowerCase();
                  return exact ? a === e : a === e || a.includes(e);
                };
                const candidates = [...document.querySelectorAll('a,button,input,textarea,select,[role],[aria-label],[contenteditable="true"]')].filter((n) => {
                  const r = n.getBoundingClientRect();
                  const s = getComputedStyle(n);
                  return s.visibility !== "hidden" && s.display !== "none" && (r.width > 0 || r.height > 0);
                });
                const byRoleName = candidates.find((n) => {
                  if (wantedRole && getAccRole(n) !== wantedRole) return false;
                  return matchesName(getAccName(n), wantedName);
                });
                if (byRoleName) return byRoleName;
              }
              const t = ${JSON.stringify(targetTextArg)};
              if (t && /^(?:g\\d+)?e\\d+$/.test(t)) {
                const byRef = document.querySelector('[data-ditto-ref="' + CSS.escape(t) + '"]');
                if (byRef) return byRef;
              }
              if (${hasPointArg ? "true" : "false"} && typeof document.elementFromPoint === "function") {
                try {
                  const atPoint = document.elementFromPoint(${pointX}, ${pointY});
                  if (atPoint && atPoint !== document.body && atPoint !== document.documentElement) {
                    return atPoint;
                  }
                } catch {}
              }
              return document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
            };
            const isSecureInput = (el) => {
              if (!el || !el.tagName) return false;
              const tag = el.tagName.toLowerCase();
              if (tag !== "input" && tag !== "textarea") return false;
              const type = (el.getAttribute("type") || "").toLowerCase();
              const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
              const name = ((el.getAttribute("name") || "") + " " + (el.getAttribute("id") || "")).toLowerCase();
              if (type === "password") return true;
              if (/(current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp)/.test(ac)) return true;
              if (/(password|passwd|passcode|otp|2fa|cvv|cvc|card.?number|ssn)/.test(name)) return true;
              return false;
            };
            const node = findNode();
            let elementLabel = "";
            let elementRole = "";
            let nodeSecure = false;
            let targetedIframe = null;
            if (node && node.tagName) {
              const tagLower = node.tagName.toLowerCase();
              elementRole = node.getAttribute("role") || tagLower;
              elementLabel = (
                node.getAttribute("aria-label") ||
                node.innerText ||
                node.getAttribute("placeholder") ||
                node.getAttribute("title") ||
                ""
              ).trim().slice(0, 120);
              nodeSecure = isSecureInput(node);
              if (tagLower === "iframe") {
                const r = typeof node.getBoundingClientRect === "function" ? node.getBoundingClientRect() : null;
                targetedIframe = {
                  src: String(node.src || node.getAttribute("src") || ""),
                  name: String(node.getAttribute("name") || ""),
                  title: String(node.getAttribute("title") || ""),
                  left: r ? r.left : null,
                  top: r ? r.top : null,
                };
              }
            }
            // Detect sensitive page kinds directly from real DOM in isolated world (DITTO-2569 handoff).
            let sensitivePageKind = "";
            const hasPasswordField = Boolean(document.querySelector('input[type="password"]'));
            const hasOtpField = Boolean(document.querySelector('input[autocomplete="one-time-code"], input[name*="otp" i], input[name*="2fa" i], input[name*="totp" i]'));
            const hasPaymentField = Boolean(document.querySelector('input[autocomplete^="cc-"], input[name*="cardnumber" i], input[name*="cvv" i], input[name*="cvc" i]'));
            if (hasPaymentField) sensitivePageKind = "payment";
            else if (hasOtpField) sensitivePageKind = "2fa";
            else if (hasPasswordField) sensitivePageKind = "login";
            return { title, elementLabel, elementRole, isSecureField: nodeSecure, sensitivePageKind, targetedIframe };
          })()`,
          { frameTree: frameTreeRes },
        );
        if (probed && typeof probed === "object") {
          // NEVER overwrite CDP realUrl/origin from JS evaluation.
          if (!realTitle && typeof probed.title === "string" && probed.title) realTitle = probed.title;
          if (typeof probed.elementLabel === "string") elementLabel = probed.elementLabel;
          if (typeof probed.elementRole === "string") elementRole = probed.elementRole;
          isSecureField = probed.isSecureField === true;
          if (typeof probed.sensitivePageKind === "string") {
            sensitivePageKind = probed.sensitivePageKind;
          }
          if (probed.targetedIframe && typeof probed.targetedIframe === "object") {
            targetedIframe = probed.targetedIframe;
          }
        }
      } catch {
        // Non-scriptable or navigating page: keep CDP target URL/title safely.
      }

      const childFrames = collectChildFrames(frameTreeRes?.frameTree, MAX_PROBED_CHILD_FRAMES);
      if (childFrames.length > 0 || targetedIframe) {
        try {
          const iframeProbe = await this._probeChildFrames(sessionId, childFrames, {
            targetedIframe,
            args: effectiveProbeArgs,
          });
          if (iframeProbe.sensitivePageKind) {
            sensitivePageKind = pickHigherSensitiveKind(
              sensitivePageKind,
              iframeProbe.sensitivePageKind,
            );
          }
          if (iframeProbe.isSecureField) {
            isSecureField = true;
          }
          if ((!elementLabel || elementRole === "iframe") && iframeProbe.elementLabel) {
            elementLabel = iframeProbe.elementLabel;
          }
          if ((!elementRole || elementRole === "iframe") && iframeProbe.elementRole) {
            elementRole = iframeProbe.elementRole;
          }
        } catch {
          // Best-effort iframe probing; never break main-frame CDP inspection.
        }
      }
    }

    return {
      url: realUrl,
      origin: realOrigin,
      title: realTitle,
      targetId: target.targetId,
      elementLabel,
      elementRole,
      isSecureField,
      sensitivePageKind,
      available: true,
      running: true,
    };
  }

  /**
   * Executes one browser tool call serialized through `callTail`.
   * Re-verifies Mac-local policy, real CDP origin, and TOCTOU `expectedOrigin`
   * immediately before touching Chrome.
   */
  call(toolName, rawArgs = {}, callContext = null) {
    const run = this.callTail.then(() => this._executeCall(toolName, rawArgs, callContext));
    this.callTail = run.catch(() => {});
    return run;
  }

  async _executeCall(toolName, rawArgs, callContext) {
    const logSecure = Boolean(
      (rawArgs && typeof rawArgs === "object" && (rawArgs.action === "type" || rawArgs.action === "type_text" || rawArgs.text !== undefined)) ||
      toolName.toLowerCase().includes("type"),
    );
    if (this.localPolicy?.status().localStopped) {
      const reason =
        "Local computer control is stopped on this Mac. Resume it locally on this Mac before retrying.";
      this.localPolicy.appendLog({
        toolName,
        decision: "refused_locally",
        outcome: "blocked",
        code: "local_stopped",
        reason,
        isSecureField: logSecure,
        args: rawArgs,
      });
      return makeLocalRefusal("local_stopped", reason);
    }

    if (this.localPolicy && this.localPolicy.status().browserControlEnabled !== true) {
      const reason =
        "Local browser control is not enabled on this Mac. Enable it in Ditto Desktop settings before retrying.";
      this.localPolicy.appendLog({
        toolName,
        decision: "refused_locally",
        outcome: "blocked",
        code: "browser_control_disabled",
        reason,
        isSecureField: logSecure,
        args: rawArgs,
      });
      return makeLocalRefusal("browser_control_disabled", reason);
    }

    const { action, args } = normalizeBrowserCall(toolName, rawArgs);
    if (!action) {
      return makeMcpResult({ ok: false, error: "Unsupported browser action." }, "Unsupported browser action.", {
        isError: true,
      });
    }

    if (this.humanControlActive && action !== "human_input" && action !== "takeover") {
      const reason =
        "You currently have control of Ditto Browser. Click Hand back to resume agent actions.";
      this.localPolicy?.appendLog({
        toolName,
        decision: "refused_locally",
        outcome: "blocked",
        code: "human_control_active",
        reason,
        isSecureField: logSecure,
        args,
      });
      return makeLocalRefusal("human_control_active", reason);
    }

    await this._ensureRuntime();

    const navAction = isNavigationAction(action, args);
    const observeAction = isObserveAction(action, args);
    const isTabMeta = action === "tabs" && !navAction;

    // Inspect REAL CDP target state immediately before dispatch (including
    // observe actions and human_input so TOCTOU expectedOrigin/expectedTargetId
    // and local policy checks apply consistently; only tabs list is exempt from TOCTOU).
    const currentTarget = await this.inspectTarget(toolName, args);
    const inspectedTargetId = currentTarget.targetId || "";
    const realUrl = currentTarget.url || "";
    const realOrigin = currentTarget.origin || "";

    // TOCTOU protection: if the backend probed an expectedOrigin or expectedTargetId
    // before approval and the tab navigated or switched meanwhile, refuse — for
    // BOTH act and observe (snapshot/screenshot) calls!
    if (
      !navAction &&
      !isTabMeta &&
      callContext &&
      typeof callContext === "object"
    ) {
      const expectedOrigin =
        typeof callContext.expectedOrigin === "string"
          ? callContext.expectedOrigin.trim().toLowerCase()
          : "";
      const expectedTargetId =
        typeof callContext.expectedTargetId === "string"
          ? callContext.expectedTargetId.trim()
          : "";
      if (expectedTargetId && inspectedTargetId && inspectedTargetId !== expectedTargetId) {
        const reason = "Refused locally: active browser tab changed before execution.";
        this.localPolicy?.appendLog({
          toolName,
          decision: "refused_locally",
          outcome: "blocked",
          code: "origin_changed",
          reason,
          targetOrigin: realOrigin || realUrl,
          isSecureField: Boolean(currentTarget.isSecureField || logSecure),
          args,
        });
        return makeLocalRefusal("origin_changed", reason);
      }
      if (expectedOrigin && realOrigin.toLowerCase() !== expectedOrigin) {
        const reason = `Refused locally: browser tab origin changed from ${expectedOrigin} to ${realOrigin || realUrl || "unknown"} before execution.`;
        this.localPolicy?.appendLog({
          toolName,
          decision: "refused_locally",
          outcome: "blocked",
          code: "origin_changed",
          reason,
          targetOrigin: realOrigin || realUrl,
          isSecureField: Boolean(currentTarget.isSecureField || logSecure),
          args,
        });
        return makeLocalRefusal("origin_changed", reason);
      }
    }

    // Evaluate Mac-local non-overridable browser policy (built-in denied
    // schemes like chrome:// / chrome-extension:// + user deniedOrigins).
    let destUrl = "";
    if (navAction && typeof args.url === "string" && args.url.trim()) {
      destUrl = args.url.trim();
    }
    if (this.localPolicy && typeof this.localPolicy.evaluateBrowser === "function") {
      const policyDecision = this.localPolicy.evaluateBrowser(
        toolName,
        args,
        {
          url: realUrl,
          origin: realOrigin,
          destinationUrl: destUrl,
          isSecureField: Boolean(currentTarget.isSecureField || logSecure),
        },
        {
          isNavigation: navAction,
          isTabMeta,
          requireVerifiedOrigin: !navAction && !observeAction && !isTabMeta,
        },
      );
      if (!policyDecision.allowed) {
        this.localPolicy.appendLog({
          toolName,
          decision: "refused_locally",
          outcome: "blocked",
          code: policyDecision.code,
          reason: policyDecision.reason,
          targetOrigin: realOrigin || destUrl || realUrl,
          isSecureField: Boolean(currentTarget.isSecureField || logSecure),
          args,
        });
        return makeLocalRefusal(policyDecision.code, policyDecision.reason);
      }
    }

    // Enforce Settings > Browser per-site Website permissions matrix (browsing, uploads).
    if (this.browserSettings && typeof this.browserSettings.checkPermission === "function") {
      const permissionTarget = destUrl || realOrigin || realUrl;
      if (permissionTarget && !isTabMeta && action !== "human_input" && action !== "takeover") {
        const browsePerm = this.browserSettings.checkPermission(permissionTarget, "browsing");
        if (browsePerm !== "allow") {
          const code =
            browsePerm === "ask" ? "site_permission_approval_required" : "site_permission_denied";
          const reason =
            browsePerm === "ask"
              ? `Refused locally: Website permissions require explicit approval before browsing ${redactTabUrl(permissionTarget)}.`
              : `Refused locally: Website permissions block browsing on ${redactTabUrl(permissionTarget)}.`;
          this.localPolicy?.appendLog({
            toolName,
            decision: "refused_locally",
            outcome: "blocked",
            code,
            reason,
            targetOrigin: realOrigin || destUrl || realUrl,
            isSecureField: Boolean(currentTarget.isSecureField || logSecure),
            args,
          });
          return makeLocalRefusal(code, reason);
        }
        if (action === "upload_files") {
          const uploadPerm = this.browserSettings.checkPermission(permissionTarget, "uploads");
          if (uploadPerm === "deny") {
            const reason = `Refused locally: Website permissions block file uploads on ${redactTabUrl(permissionTarget)}.`;
            this.localPolicy?.appendLog({
              toolName,
              decision: "refused_locally",
              outcome: "blocked",
              code: "site_upload_denied",
              reason,
              targetOrigin: realOrigin || destUrl || realUrl,
              isSecureField: Boolean(currentTarget.isSecureField || logSecure),
              args,
            });
            return makeLocalRefusal("site_upload_denied", reason);
          }
        }
      }
    }

    const tracksDriving = action !== "human_input" && action !== "takeover";
    let reportedDriving = false;

    // Recheck human takeover AFTER all awaits (_ensureRuntime, inspectTarget)
    // and immediately before reporting driving or dispatching any browser action.
    if (this.humanControlActive && tracksDriving) {
      const reason =
        "You currently have control of Ditto Browser. Click Hand back to resume agent actions.";
      this.localPolicy?.appendLog({
        toolName,
        decision: "refused_locally",
        outcome: "blocked",
        code: "human_control_active",
        reason,
        targetOrigin: realOrigin || destUrl || realUrl,
        isSecureField: Boolean(currentTarget.isSecureField || logSecure),
        args,
      });
      return makeLocalRefusal("human_control_active", reason);
    }

    if (tracksDriving) {
      try {
        const targetId = inspectedTargetId || this.activeTargetId;
        const pages = await this._listPageTargets();
        // Exclude extension/devtools page targets (e.g. side panel views) so
        // they do not skew tab-strip indices, and scope to the target's window
        // when CDP Browser.getWindowForTarget is available.
        let browserPages = pages.filter((p) => {
          const u = typeof p?.url === "string" ? p.url : "";
          return !u.startsWith("chrome-extension://") && !u.startsWith("devtools://");
        });
        if (targetId && browserPages.length > 1) {
          try {
            const winInfo = await this.runtime.sendCdp("Browser.getWindowForTarget", {
              targetId,
            });
            if (typeof winInfo?.windowId === "number") {
              const sameWindow = (
                await Promise.all(
                  browserPages.map(async (p) => {
                    try {
                      const info = await this.runtime.sendCdp(
                        "Browser.getWindowForTarget",
                        { targetId: p.targetId },
                      );
                      return info?.windowId === winInfo.windowId ? p : null;
                    } catch {
                      // Ignore targets that closed mid-query.
                      return null;
                    }
                  }),
                )
              ).filter(Boolean);
              if (sameWindow.length > 0) {
                browserPages = sameWindow;
              }
            }
          } catch {
            // Mocked or older CDP targets may not implement Browser.getWindowForTarget.
          }
        }
        // Recheck takeover once more after tab-index awaits before dispatching.
        if (this.humanControlActive) {
          const reason =
            "You currently have control of Ditto Browser. Click Hand back to resume agent actions.";
          this.localPolicy?.appendLog({
            toolName,
            decision: "refused_locally",
            outcome: "blocked",
            code: "human_control_active",
            reason,
            targetOrigin: realOrigin || destUrl || realUrl,
            isSecureField: Boolean(currentTarget.isSecureField || logSecure),
            args,
          });
          return makeLocalRefusal("human_control_active", reason);
        }
        // Only emit an explicit tab index when a single normal tab exists in
        // the window (guaranteed index 0); with multiple tabs, CDP target order
        // is not Chrome's tab-strip order, so emit [] and let the extension
        // group the window's active tab without guessing.
        const activeTabIndices =
          browserPages.length === 1 && browserPages[0].targetId === targetId
            ? [0]
            : [];
        this._activeDriveCount += 1;
        this._lastActiveTabIndices = activeTabIndices;
        this._lastTaskLabel = "Browser";
        reportedDriving = true;
        this._emitActivity({
          driving: true,
          activeTabIndices,
          taskLabel: "Browser",
        });
      } catch {
        if (this.humanControlActive) {
          const reason =
            "You currently have control of Ditto Browser. Click Hand back to resume agent actions.";
          this.localPolicy?.appendLog({
            toolName,
            decision: "refused_locally",
            outcome: "blocked",
            code: "human_control_active",
            reason,
            targetOrigin: realOrigin || destUrl || realUrl,
            isSecureField: Boolean(currentTarget.isSecureField || logSecure),
            args,
          });
          return makeLocalRefusal("human_control_active", reason);
        }
        // Activity reporting is best-effort.
      }
    }

    try {
      let result;
      switch (action) {
        case "tabs":
          result = await this._handleTabs(args);
          break;
        case "open":
        case "navigate":
        case "goto":
          result = await this._handleNavigate(args);
          break;
        case "snapshot":
          result = await this._handleSnapshot(args, inspectedTargetId);
          break;
        case "screenshot":
          result = await this._handleScreenshot(args, inspectedTargetId);
          break;
        case "click":
          result = await this._handleClick(args, inspectedTargetId, realOrigin);
          break;
        case "type":
          result = await this._handleType(args, inspectedTargetId, realOrigin);
          break;
        case "press":
          result = await this._handlePress(args, inspectedTargetId);
          break;
        case "scroll":
          result = await this._handleScroll(args, inspectedTargetId);
          break;
        case "back":
          result = await this._handleHistoryStep(-1, inspectedTargetId, realOrigin);
          break;
        case "forward":
          result = await this._handleHistoryStep(1, inspectedTargetId, realOrigin);
          break;
        case "reload":
          result = await this._handleReload(inspectedTargetId, realOrigin);
          break;
        case "wait":
          result = await this._handleWait(args, inspectedTargetId);
          break;
        case "upload_files":
          result = await this._handleUploadFiles(args, inspectedTargetId, realOrigin, callContext);
          break;
        case "select_option":
          result = await this._handleSelectOption(args, inspectedTargetId, realOrigin);
          break;
        case "report_issue": {
          const recorded = this.recordBrowsingIssue({
            kind: args.kind,
            url: args.url || realUrl,
            origin: realOrigin,
            httpStatus: Number(args.http_status ?? args.httpStatus ?? 0),
            detail: args.detail || args.message || "",
          });
          result = makeMcpResult(
            { ok: true, issue: recorded },
            `Recorded browsing issue (${recorded.kind}) on ${recorded.origin || recorded.url || "local browser"}.`,
          );
          break;
        }
        case "human_input":
          result = await this._handleHumanInput(args, inspectedTargetId);
          break;
        case "takeover": {
          const takeoverReason = normalizeTakeoverReason(args.reason);
          this.setHumanControl(true);
          result = makeMcpResult(
            {
              ok: true,
              handoff: true,
              reason: takeoverReason,
              url: realUrl,
              origin: realOrigin,
              title: currentTarget.title,
            },
            `Paused for human takeover (${takeoverReason}) on ${realOrigin || realUrl || "local browser"}.`,
          );
          break;
        }
        default:
          return makeMcpResult(
            { ok: false, error: `Action "${action}" is not supported on the local browser.` },
            `Action "${action}" is not supported on the local browser.`,
            { isError: true },
          );
      }

      const redactTyped = Boolean(currentTarget.isSecureField || action === "type");
      this.localPolicy?.appendLog({
        toolName,
        decision: "granted",
        outcome: result.isError ? "failed" : "succeeded",
        targetOrigin: realOrigin || normalizeWebOrigin(destUrl) || realUrl,
        isSecureField: redactTyped,
        args,
      });
      return this._withAnsweredDialogs(result, normalizeWebOrigin(destUrl) || realOrigin);
    } catch (err) {
      if (err && typeof err === "object" && err.code === "human_control_active") {
        const reason = err.message;
        this.localPolicy?.appendLog({
          toolName,
          decision: "refused_locally",
          outcome: "blocked",
          code: "human_control_active",
          reason,
          targetOrigin: realOrigin || destUrl || realUrl,
          isSecureField: Boolean(currentTarget.isSecureField || logSecure),
          args,
        });
        return makeLocalRefusal("human_control_active", reason);
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.localPolicy?.appendLog({
        toolName,
        decision: "granted",
        outcome: "failed",
        reason: msg,
        targetOrigin: realOrigin || normalizeWebOrigin(destUrl) || realUrl,
        isSecureField: Boolean(currentTarget.isSecureField || action === "type"),
        args,
      });
      return this._withAnsweredDialogs(
        makeMcpResult({ ok: false, error: msg }, msg, { isError: true }),
        normalizeWebOrigin(destUrl) || realOrigin,
      );
    } finally {
      if (reportedDriving) {
        this._activeDriveCount = Math.max(0, this._activeDriveCount - 1);
        if (this._activeDriveCount === 0) {
          this._emitActivity({ driving: false, activeTabIndices: [], taskLabel: "" });
        }
      }
    }
  }

  async _formatTabsList() {
    const pages = await this._listPageTargets();
    return pages.map((p, index) => ({
      index,
      targetId: p.targetId,
      url: redactTabUrl(p.url || ""),
      origin: normalizeWebOrigin(p.url || ""),
      title: p.title || "",
      ownership: this.getTabOwnership(p.targetId),
      active: p.targetId === this.activeTargetId || (!this.activeTargetId && index === 0),
    }));
  }

  async _handleTabs(args) {
    const tabAction =
      typeof args.tab_action === "string" ? args.tab_action.trim().toLowerCase() : "list";
    if (tabAction === "" || tabAction === "list") {
      const tabs = await this._formatTabsList();
      return makeMcpResult(
        { ok: true, tabs },
        `Open browser tabs (${tabs.length}): ${tabs.map((t) => `[${t.index}] ${t.title || t.url}`).join(", ")}`,
      );
    }
    if (tabAction === "new" || tabAction === "open") {
      const url = args.url ? validateWebNavigationUrl(args.url) : "about:blank";
      const safeUrl = redactTabUrl(url);
      this._throwIfHumanControlActive();
      const created = await this.runtime.sendCdp("Target.createTarget", { url });
      if (created?.targetId) {
        this._throwIfHumanControlActive();
        this.activeTargetId = created.targetId;
        this.setTabOwnership(
          created.targetId,
          normalizeTabOwnership(args.ownership, "agent_ephemeral"),
        );
        await this.runtime
          .sendCdp("Target.activateTarget", { targetId: created.targetId })
          .catch(() => {});
        if (url !== "about:blank") {
          const sessionId = await this._ensureSession(created.targetId);
          await this._waitForDocumentReady(sessionId, args.timeout_ms || 10_000);
        }
      }
      const tabs = await this._formatTabsList();
      return makeMcpResult(
        { ok: true, targetId: created?.targetId || "", url: safeUrl, tabs },
        `Opened browser tab (${safeUrl}).`,
      );
    }
    if (tabAction === "switch") {
      const pages = await this._listPageTargets();
      const hasRawIdx =
        args.tab_index !== undefined &&
        args.tab_index !== null &&
        String(args.tab_index).trim() !== "";
      const idx = hasRawIdx ? Number(args.tab_index) : NaN;
      if (!Number.isInteger(idx) || idx < 0 || idx >= pages.length) {
        throw new Error(`Invalid tab_index ${args.tab_index}.`);
      }
      const chosen = pages[idx];
      const safeChosenUrl = redactTabUrl(chosen.url || "");
      this._throwIfHumanControlActive();
      this.activeTargetId = chosen.targetId;
      await this.runtime
        .sendCdp("Target.activateTarget", { targetId: chosen.targetId })
        .catch(() => {});
      const tabs = await this._formatTabsList();
      return makeMcpResult(
        { ok: true, targetId: chosen.targetId, url: safeChosenUrl, title: chosen.title, tabs },
        `Switched to tab [${idx}] ${chosen.title || safeChosenUrl}.`,
      );
    }
    if (tabAction === "close") {
      const pages = await this._listPageTargets();
      const hasExplicitIdx =
        args.tab_index !== undefined &&
        args.tab_index !== null &&
        String(args.tab_index).trim() !== "";
      let idx;
      if (hasExplicitIdx) {
        idx = Number(args.tab_index);
        if (!Number.isInteger(idx) || idx < 0 || idx >= pages.length) {
          throw new Error(`Invalid tab_index ${args.tab_index}.`);
        }
      } else {
        idx = pages.findIndex((p) => p.targetId === this.activeTargetId);
      }
      if (idx < 0 || idx >= pages.length) {
        throw new Error("No matching tab to close.");
      }
      const victim = pages[idx];
      const safeVictimUrl = redactTabUrl(victim.url || "");
      this._throwIfHumanControlActive();
      await this.runtime.sendCdp("Target.closeTarget", { targetId: victim.targetId });
      this.sessions.delete(victim.targetId);
      this._unwatchDialogs(victim.targetId);
      this.tabOwnership.delete(victim.targetId);
      this.lastAxLinesByTarget.delete(victim.targetId);
      if (this.activeTargetId === victim.targetId) {
        this.activeTargetId = "";
      }
      const tabs = await this._formatTabsList();
      if (tabs.length > 0 && !this.activeTargetId) {
        this.activeTargetId = tabs[0].targetId;
      }
      return makeMcpResult(
        { ok: true, closedTargetId: victim.targetId, tabs },
        `Closed tab [${idx}] (${safeVictimUrl || victim.title || "tab"}).`,
      );
    }
    if (tabAction === "set_ownership" || tabAction === "mark") {
      const pages = await this._listPageTargets();
      const hasIdx =
        args.tab_index !== undefined &&
        args.tab_index !== null &&
        String(args.tab_index).trim() !== "";
      const chosen = hasIdx
        ? pages[Number(args.tab_index)]
        : pages.find((p) => p.targetId === this.activeTargetId) || pages[0];
      if (!chosen) {
        throw new Error("No matching tab found to update ownership.");
      }
      const rawOwnership =
        args.ownership === undefined
          ? "deliverable"
          : typeof args.ownership === "string"
            ? args.ownership.trim().toLowerCase()
            : "";
      if (!TAB_OWNERSHIP_STATES.includes(rawOwnership)) {
        throw new Error(
          `Unsupported tab ownership "${rawOwnership}". Expected one of: ${TAB_OWNERSHIP_STATES.join(", ")}.`,
        );
      }
      const ownership = this.setTabOwnership(chosen.targetId, rawOwnership);
      const tabs = await this._formatTabsList();
      return makeMcpResult(
        { ok: true, targetId: chosen.targetId, ownership, tabs },
        `Marked tab ${chosen.targetId} as ${ownership}.`,
      );
    }
    throw new Error(`Unsupported tab_action "${tabAction}".`);
  }

  async _waitForDocumentReady(sessionId, timeoutMs = 10_000) {
    const deadline = Date.now() + Math.max(500, Math.min(30_000, Number(timeoutMs) || 10_000));
    while (Date.now() < deadline) {
      try {
        const state = await this._evalInTarget(sessionId, "document.readyState");
        if (state === "interactive" || state === "complete") {
          return;
        }
      } catch {
        // Navigation in progress.
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  async _snapshotIfSameOrigin(target, authorizedOrigin, snapshotArgs = {}) {
    const cdpInfo = await this._readCdpTargetInfo(target);
    const landedOrigin = cdpInfo.origin;
    const authNorm = (authorizedOrigin || "").trim().toLowerCase();
    const sameOrigin = Boolean(authNorm && landedOrigin && landedOrigin.toLowerCase() === authNorm);
    if (!sameOrigin) {
      // Action crossed origins (e.g. redirect, history back/forward): return
      // ONLY redacted URL/origin/title without page text, DOM elements, or screenshots
      // so the model must run a separately policy-checked observe call.
      const safeUrl = redactTabUrl(cdpInfo.url);
      return makeMcpResult(
        {
          ok: true,
          url: safeUrl,
          origin: landedOrigin,
          title: cdpInfo.title,
          navigatedCrossOrigin: true,
        },
        `Navigated to ${landedOrigin || safeUrl || "another page"}. Run snapshot or screenshot separately to inspect the new origin.`,
      );
    }
    return this._handleSnapshot(snapshotArgs, target.targetId);
  }

  async _handleNavigate(args) {
    const url = validateWebNavigationUrl(args.url);
    const destOrigin = normalizeWebOrigin(url);
    const target = await this._ensureActiveTarget();
    const sessionId = await this._ensureSession(target.targetId);
    this._throwIfHumanControlActive();
    const navRes = await this.runtime.sendCdp("Page.navigate", { url }, { sessionId });
    if (navRes?.isDownload) {
      return makeMcpResult(
        { ok: true, download: true, url: redactTabUrl(url), origin: destOrigin },
        "That link is a file download, so the tab stayed on its current page.",
      );
    }
    if (navRes?.errorText) {
      throw new Error(`Navigation failed: ${navRes.errorText}`);
    }
    await this._waitForDocumentReady(sessionId, args.timeout_ms || 15_000);
    if (this.humanControlActive) {
      const cdpInfo = await this._readCdpTargetInfo(target);
      const redactedUrl = redactTabUrl(cdpInfo.url);
      return makeMcpResult(
        {
          ok: true,
          url: redactedUrl,
          origin: cdpInfo.origin,
          title: cdpInfo.title,
          pausedForHumanControl: true,
        },
        `Navigated to ${cdpInfo.origin || redactedUrl || "page"}; paused because human control is active.`,
      );
    }
    return this._snapshotIfSameOrigin(target, destOrigin, {
      ...args,
      includeScreenshot: Boolean(args.screenshot),
    });
  }

  async _handleSnapshot(args = {}, targetId = "") {
    const target = await this._resolveTargetById(
      targetId,
      Number.isInteger(args.tab_index) ? args.tab_index : null,
    );
    const sessionId = await this._ensureSession(target.targetId);
    const offset = Math.max(0, Number(args.offset) || 0);
    const maxChars = Math.max(500, Math.min(MAX_TEXT_CHARS, Number(args.max_chars) || DEFAULT_MAX_CHARS));

    const refPrefix = `g${++this.snapshotGen}e`;
    const domData = await this._evalInTarget(
      sessionId,
      `(() => {
        const rawText = String(document.body?.innerText || "");
        const total = rawText.length;
        const start = Math.min(${offset}, total);
        const text = rawText.slice(start, start + ${maxChars});
        const truncated = start + ${maxChars} < total;
        for (const old of document.querySelectorAll('[data-ditto-ref]')) {
          old.removeAttribute("data-ditto-ref");
        }
        const nodes = [...document.querySelectorAll('a,button,input,textarea,select,[role="button"],[role="link"],[role="textbox"],[role="checkbox"],[role="radio"],[role="tab"],[contenteditable="true"]')]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            return style.visibility !== "hidden" && style.display !== "none" && (r.width > 0 || r.height > 0);
          })
          .slice(0, ${MAX_ELEMENTS});
        const elements = nodes.map((el, idx) => {
          const ref = ${JSON.stringify(refPrefix)} + (idx + 1);
          el.setAttribute("data-ditto-ref", ref);
          const tag = el.tagName.toLowerCase();
          const type = (el.getAttribute("type") || "").toLowerCase();
          const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
          const role = el.getAttribute("role") || (tag === "a" ? "link" : tag === "button" ? "button" : tag);
          const label = (
            el.getAttribute("aria-label") ||
            el.innerText ||
            el.getAttribute("placeholder") ||
            el.getAttribute("title") ||
            el.getAttribute("name") ||
            ""
          ).trim().slice(0, 120);
          const isSecureField = tag === "input" && (
            type === "password" ||
            /(current-password|new-password|one-time-code|cc-number|cc-csc)/.test(ac)
          );
          const out = { ref, tag, role, label };
          if (tag === "a" && el.href) out.href = el.href;
          if (isSecureField) out.isSecureField = true;
          return out;
        });
        return {
          url: String(location.href || ""),
          title: String(document.title || ""),
          viewport: {
            width: Math.max(1, Math.round(window.innerWidth || 0)),
            height: Math.max(1, Math.round(window.innerHeight || 0)),
          },
          text,
          text_total_chars: total,
          text_truncated: truncated,
          next_offset: truncated ? start + ${maxChars} : undefined,
          elements,
        };
      })()`,
    );

    // Fetch compact accessibility tree summary via CDP Accessibility domain.
    let axNodes = [];
    try {
      const axRes = await this.runtime.sendCdp(
        "Accessibility.getFullAXTree",
        { depth: 4 },
        { sessionId },
      );
      const rawNodes = Array.isArray(axRes?.nodes) ? axRes.nodes : [];
      axNodes = rawNodes
        .filter((n) => !n.ignored && n.role?.value && (n.name?.value || n.role.value !== "generic"))
        .slice(0, MAX_AX_NODES)
        .map((n) => ({
          role: String(n.role.value),
          name: n.name?.value ? String(n.name.value).slice(0, 120) : "",
        }));
    } catch {
      // Accessibility domain optional fallback if target does not expose AX tree.
    }

    const tabs = await this._formatTabsList();
    const url = domData?.url || target.url || "";
    const origin = normalizeWebOrigin(url);
    const axLines = buildCompactAxLines(axNodes);
    const prevAxLines = this.lastAxLinesByTarget.get(target.targetId) || [];
    const axDiff = computeAxDiff(prevAxLines, axLines);
    this.lastAxLinesByTarget.set(target.targetId, axLines);
    const siteSkillMatch = this.siteSkills?.matchUrl(url) || null;
    const structured = {
      ok: true,
      url,
      origin,
      title: domData?.title || target.title || "",
      ...(domData?.viewport && domData.viewport.width > 0 && domData.viewport.height > 0
        ? { viewport: domData.viewport }
        : {}),
      text: domData?.text || "",
      text_total_chars: domData?.text_total_chars || 0,
      text_truncated: Boolean(domData?.text_truncated),
      ...(domData?.next_offset !== undefined ? { next_offset: domData.next_offset } : {}),
      elements: Array.isArray(domData?.elements) ? domData.elements : [],
      ax_nodes: axNodes,
      ax_tree: axLines.join("\n"),
      ax_diff: axDiff.diff,
      ax_unchanged: axDiff.unchanged,
      ax_changed_count: axDiff.changedCount,
      ...(siteSkillMatch
        ? {
            site_skill: {
              id: siteSkillMatch.skill.id,
              name: siteSkillMatch.skill.name,
              category: siteSkillMatch.skill.category,
              recommendedTier: siteSkillMatch.recommendedTier,
              isLoginPath: siteSkillMatch.isLoginPath,
              isForbiddenPath: siteSkillMatch.isForbiddenPath,
            },
          }
        : {}),
      tabs,
    };

    let image = null;
    if (args.screenshot || args.includeScreenshot) {
      image = await this._captureScreenshotImage(sessionId, Boolean(args.full_page));
    }
    return makeMcpResult(
      structured,
      `Page: ${structured.title || "(untitled)"} (${structured.url}) — ${structured.elements.length} interactive elements`,
      { image },
    );
  }

  async _captureScreenshotImage(sessionId, fullPage = false) {
    const res = await this.runtime.sendCdp(
      "Page.captureScreenshot",
      {
        format: "png",
        captureBeyondViewport: Boolean(fullPage),
      },
      { sessionId },
    );
    const data = typeof res?.data === "string" ? res.data : "";
    if (!data) throw new Error("CDP Page.captureScreenshot returned empty image.");
    if (Buffer.byteLength(data, "base64") > MAX_SCREENSHOT_BYTES) {
      const jpegRes = await this.runtime.sendCdp(
        "Page.captureScreenshot",
        {
          format: "jpeg",
          quality: 75,
          captureBeyondViewport: Boolean(fullPage),
        },
        { sessionId },
      );
      const jpegData = typeof jpegRes?.data === "string" ? jpegRes.data : "";
      if (!jpegData || Buffer.byteLength(jpegData, "base64") > MAX_SCREENSHOT_BYTES) {
        throw new Error(
          `Browser screenshot exceeds maximum allowed size (${MAX_SCREENSHOT_BYTES} bytes).`,
        );
      }
      return { mimeType: "image/jpeg", data: jpegData };
    }
    return { mimeType: "image/png", data };
  }

  async _handleScreenshot(args = {}, targetId = "") {
    const target = await this._resolveTargetById(
      targetId,
      Number.isInteger(args.tab_index) ? args.tab_index : null,
    );
    const sessionId = await this._ensureSession(target.targetId);
    const image = await this._captureScreenshotImage(sessionId, Boolean(args.full_page));
    const rawUrl = target.url || "";
    const url = redactTabUrl(rawUrl);
    return makeMcpResult(
      {
        ok: true,
        url,
        origin: normalizeWebOrigin(rawUrl),
        title: target.title || "",
      },
      `Captured screenshot of ${target.title || url || "browser tab"}.`,
      { image },
    );
  }

  async _getViewportDimensions(sessionId) {
    try {
      const dims = await this._evalInTarget(
        sessionId,
        "({ width: Math.max(1, window.innerWidth || 1280), height: Math.max(1, window.innerHeight || 800) })",
      );
      if (dims && Number.isFinite(dims.width) && Number.isFinite(dims.height)) {
        return { width: Math.round(dims.width), height: Math.round(dims.height) };
      }
    } catch {
      // Fall back to standard viewport size.
    }
    return { width: 1280, height: 800 };
  }

  async _locateElementPoint(sessionId, args) {
    if (typeof args.x === "number" && typeof args.y === "number" && Number.isFinite(args.x) && Number.isFinite(args.y)) {
      const coordSpace = typeof args.coord_space === "string" ? args.coord_space.trim().toLowerCase() : "";
      if (coordSpace === "normalized_1000") {
        const clampedX = Math.max(0, Math.min(999, args.x));
        const clampedY = Math.max(0, Math.min(999, args.y));
        const vp = await this._getViewportDimensions(sessionId);
        return {
          x: Math.round((clampedX / 1000) * vp.width),
          y: Math.round((clampedY / 1000) * vp.height),
          tag: "",
          isSecureField: false,
          viewport: vp,
        };
      }
      return { x: Math.round(args.x), y: Math.round(args.y), tag: "", isSecureField: false };
    }
    const ref = typeof args.ref === "string" ? args.ref.trim() : "";
    const selector = typeof args.selector === "string" ? args.selector.trim() : "";
    const targetText = typeof args.target === "string" ? args.target.trim() : "";
    const roleArg = typeof args.role === "string" ? args.role.trim().toLowerCase() : "";
    const nameArg =
      typeof args.name === "string"
        ? args.name.trim()
        : typeof args.label === "string"
          ? args.label.trim()
          : "";
    const exactMatch = args.exact === true;
    if (!ref && !selector && !targetText && !roleArg && !nameArg) {
      throw new Error("Provide ref, role/name, label, selector, target, or x/y coordinates.");
    }
    const rect = await this._evalInTarget(
      sessionId,
      `(() => {
        const ref = ${JSON.stringify(ref)};
        const sel = ${JSON.stringify(selector)};
        const txt = ${JSON.stringify(targetText)};
        const wantedRole = ${JSON.stringify(roleArg)};
        const wantedName = ${JSON.stringify(nameArg)};
        const exact = ${exactMatch ? "true" : "false"};
        const getAccRole = (el) => {
          const explicit = (el.getAttribute("role") || "").trim().toLowerCase();
          if (explicit) return explicit;
          const tag = el.tagName.toLowerCase();
          if (tag === "a" && el.hasAttribute("href")) return "link";
          if (tag === "button") return "button";
          if (tag === "textarea") return "textbox";
          if (tag === "select") return "combobox";
          if (tag === "input") {
            const t = (el.getAttribute("type") || "text").toLowerCase();
            if (t === "button" || t === "submit" || t === "reset") return "button";
            if (t === "checkbox") return "checkbox";
            if (t === "radio") return "radio";
            return "textbox";
          }
          if (el.isContentEditable) return "textbox";
          return tag;
        };
        const getAccName = (el) => {
          const aria = (el.getAttribute("aria-label") || "").trim();
          if (aria) return aria;
          if (el.id) {
            const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
            if (lbl && lbl.innerText) return lbl.innerText.trim();
          }
          const parentLbl = el.closest("label");
          if (parentLbl && parentLbl.innerText) return parentLbl.innerText.trim();
          return (
            el.innerText ||
            el.getAttribute("placeholder") ||
            el.getAttribute("title") ||
            el.getAttribute("name") ||
            ""
          ).trim();
        };
        const matchesName = (actual, expected) => {
          if (!expected) return true;
          const a = actual.toLowerCase();
          const e = expected.toLowerCase();
          return exact ? a === e : a === e || a.includes(e);
        };
        let el = null;
        if (ref) el = document.querySelector('[data-ditto-ref="' + CSS.escape(ref) + '"]');
        if (!el && sel) { try { el = document.querySelector(sel); } catch {} }
        if (!el && (wantedRole || wantedName)) {
          const candidates = [...document.querySelectorAll('a,button,input,textarea,select,[role],[aria-label],[contenteditable="true"]')].filter((n) => {
            const r = n.getBoundingClientRect();
            const s = getComputedStyle(n);
            return s.visibility !== "hidden" && s.display !== "none" && (r.width > 0 || r.height > 0);
          });
          el = candidates.find((n) => {
            if (wantedRole && getAccRole(n) !== wantedRole) return false;
            return matchesName(getAccName(n), wantedName);
          }) || null;
        }
        if (!el && txt && /^(?:g\\d+)?e\\d+$/.test(txt)) {
          el = document.querySelector('[data-ditto-ref="' + CSS.escape(txt) + '"]');
        }
        if (!el && txt) {
          const lower = txt.toLowerCase();
          const all = [...document.querySelectorAll('a,button,input,textarea,select,[role="button"],[role="link"]')];
          el = all.find((n) => {
            const label = (n.getAttribute("aria-label") || n.innerText || n.getAttribute("placeholder") || "").trim().toLowerCase();
            return label === lower || label.includes(lower);
          }) || null;
        }
        if (!el) return null;
        el.scrollIntoView({ block: "center", inline: "center" });
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return null;
        const tag = el.tagName.toLowerCase();
        const type = (el.getAttribute("type") || "").toLowerCase();
        return {
          x: Math.round(r.left + r.width / 2),
          y: Math.round(r.top + r.height / 2),
          tag,
          isSecureField: tag === "input" && type === "password",
        };
      })()`,
    );
    if (!rect || !Number.isFinite(rect.x) || !Number.isFinite(rect.y)) {
      const err = new Error("Target element was not found or is not visible. Call snapshot again.");
      err.code = "element_not_found";
      throw err;
    }
    return rect;
  }

  async _dispatchMouseClick(
    sessionId,
    x,
    y,
    { button = "left", clickCount = 1, allowDuringHumanControl = false } = {},
  ) {
    if (!allowDuringHumanControl) this._throwIfHumanControlActive();
    await this.runtime.sendCdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, { sessionId });
    if (!allowDuringHumanControl) this._throwIfHumanControlActive();
    await this.runtime.sendCdp(
      "Input.dispatchMouseEvent",
      { type: "mousePressed", x, y, button, clickCount },
      { sessionId },
    );
    if (!allowDuringHumanControl && this.humanControlActive) {
      // Release off-target so the page is not left stuck in a pressed/dragging
      // state while avoiding activating a click on the target element.
      await this.runtime
        .sendCdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: -1, y: -1 }, { sessionId })
        .catch(() => {});
      await this.runtime
        .sendCdp(
          "Input.dispatchMouseEvent",
          { type: "mouseReleased", x: -1, y: -1, button, clickCount: 0 },
          { sessionId },
        )
        .catch(() => {});
      this._throwIfHumanControlActive();
    }
    await this.runtime.sendCdp(
      "Input.dispatchMouseEvent",
      { type: "mouseReleased", x, y, button, clickCount },
      { sessionId },
    );
  }

  async _handleClick(args, targetId = "", authorizedOrigin = "") {
    const target = await this._resolveTargetById(
      targetId,
      Number.isInteger(args.tab_index) ? args.tab_index : null,
    );
    const sessionId = await this._ensureSession(target.targetId);
    this._throwIfHumanControlActive();
    const point = await this._locateElementPoint(sessionId, args);
    this._throwIfHumanControlActive();
    await this._dispatchMouseClick(sessionId, point.x, point.y);
    await new Promise((r) => setTimeout(r, 150));
    const cdpInfo = await this._readCdpTargetInfo(target);
    const url = redactTabUrl(cdpInfo.url);
    const landedOrigin = cdpInfo.origin;
    const title = cdpInfo.title;
    const sameOrigin =
      !authorizedOrigin ||
      (landedOrigin && landedOrigin.toLowerCase() === authorizedOrigin.toLowerCase());
    let image = null;
    if (args.screenshot && sameOrigin && !this.humanControlActive) {
      image = await this._captureScreenshotImage(sessionId, false);
    }
    return makeMcpResult(
      {
        ok: true,
        clicked: true,
        x: point.x,
        y: point.y,
        url,
        origin: landedOrigin,
        title,
        ...(sameOrigin ? {} : { navigatedCrossOrigin: true }),
      },
      `Clicked (${point.x}, ${point.y}) on ${title || url}.`,
      { image },
    );
  }

  async _handleType(args, targetId = "", authorizedOrigin = "") {
    const text = typeof args.text === "string" ? args.text : "";
    const target = await this._resolveTargetById(
      targetId,
      Number.isInteger(args.tab_index) ? args.tab_index : null,
    );
    const sessionId = await this._ensureSession(target.targetId);

    if (
      args.ref ||
      args.selector ||
      args.target ||
      args.role ||
      args.name ||
      args.label ||
      (typeof args.x === "number" && typeof args.y === "number")
    ) {
      this._throwIfHumanControlActive();
      const point = await this._locateElementPoint(sessionId, args);
      this._throwIfHumanControlActive();
      await this._dispatchMouseClick(sessionId, point.x, point.y);
    }
    if (args.clear !== false) {
      this._throwIfHumanControlActive();
      await this._evalInTarget(
        sessionId,
        `(() => {
          const el = document.activeElement;
          if (!el) return;
          if ("value" in el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) {
            const proto = el.tagName === "INPUT" ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
            if (setter) setter.call(el, "");
            else el.value = "";
            el.dispatchEvent(new Event("input", { bubbles: true }));
          } else if (el.isContentEditable) {
            el.textContent = "";
          }
        })()`,
      ).catch(() => {});
    }
    if (text) {
      this._throwIfHumanControlActive();
      await this.runtime.sendCdp("Input.insertText", { text }, { sessionId });
    }
    if (args.submit === true) {
      this._throwIfHumanControlActive();
      await this._dispatchKey(sessionId, "Enter");
    }
    const cdpInfo = await this._readCdpTargetInfo(target);
    const url = redactTabUrl(cdpInfo.url);
    const landedOrigin = cdpInfo.origin;
    const sameOrigin =
      !authorizedOrigin ||
      (landedOrigin && landedOrigin.toLowerCase() === authorizedOrigin.toLowerCase());
    let image = null;
    if (args.screenshot && sameOrigin && !this.humanControlActive) {
      image = await this._captureScreenshotImage(sessionId, false);
    }
    return makeMcpResult(
      {
        ok: true,
        typed: true,
        url,
        origin: landedOrigin,
        ...(sameOrigin ? {} : { navigatedCrossOrigin: true }),
      },
      `Typed text into focused field on ${landedOrigin || url}.`,
      { image },
    );
  }

  async _dispatchKey(sessionId, rawKey, modifiers = 0, { allowDuringHumanControl = false } = {}) {
    const clean = typeof rawKey === "string" ? rawKey.trim() : "";
    if (!clean) throw new Error("key is required.");
    const lower = clean.toLowerCase();
    // Never forward privileged browser/OS shortcuts (e.g. Cmd+Q, Cmd+W, Cmd+,).
    if ((modifiers & 4) !== 0 && BLOCKED_SHORTCUT_KEYS.has(lower)) {
      throw new Error(`Refused privileged browser shortcut (${clean}).`);
    }
    const spec = SPECIAL_KEY_MAP[lower] || {
      key: clean.length === 1 ? clean : clean,
      code: clean.length === 1 ? `Key${clean.toUpperCase()}` : clean,
      text: clean.length === 1 ? clean : undefined,
    };
    if (!allowDuringHumanControl) this._throwIfHumanControlActive();
    await this.runtime.sendCdp(
      "Input.dispatchKeyEvent",
      {
        type: "keyDown",
        key: spec.key,
        code: spec.code,
        modifiers,
        ...(spec.windowsVirtualKeyCode ? { windowsVirtualKeyCode: spec.windowsVirtualKeyCode } : {}),
        ...(spec.text ? { text: spec.text } : {}),
      },
      { sessionId },
    );
    if (!allowDuringHumanControl && this.humanControlActive) {
      // Release the pressed key so the page is not left with a stuck key/modifier.
      await this.runtime
        .sendCdp(
          "Input.dispatchKeyEvent",
          {
            type: "keyUp",
            key: spec.key,
            code: spec.code,
            modifiers,
            ...(spec.windowsVirtualKeyCode ? { windowsVirtualKeyCode: spec.windowsVirtualKeyCode } : {}),
          },
          { sessionId },
        )
        .catch(() => {});
      this._throwIfHumanControlActive();
    }
    await this.runtime.sendCdp(
      "Input.dispatchKeyEvent",
      {
        type: "keyUp",
        key: spec.key,
        code: spec.code,
        modifiers,
        ...(spec.windowsVirtualKeyCode ? { windowsVirtualKeyCode: spec.windowsVirtualKeyCode } : {}),
      },
      { sessionId },
    );
  }

  _parseModifierMask(rawModifiers) {
    if (typeof rawModifiers === "number" && Number.isInteger(rawModifiers) && rawModifiers >= 0) {
      return rawModifiers & 15;
    }
    const list = Array.isArray(rawModifiers)
      ? rawModifiers
      : typeof rawModifiers === "string" && rawModifiers.trim()
        ? rawModifiers.split("+")
        : [];
    let mask = 0;
    for (const item of list) {
      if (typeof item !== "string") continue;
      switch (item.trim().toLowerCase()) {
        case "alt":
        case "option":
          mask |= 1;
          break;
        case "ctrl":
        case "control":
          mask |= 2;
          break;
        case "meta":
        case "cmd":
        case "command":
        case "super":
          mask |= 4;
          break;
        case "shift":
          mask |= 8;
          break;
      }
    }
    return mask;
  }

  async _handlePress(args, targetId = "") {
    const target = await this._resolveTargetById(
      targetId,
      Number.isInteger(args.tab_index) ? args.tab_index : null,
    );
    const sessionId = await this._ensureSession(target.targetId);
    const modifiers = this._parseModifierMask(args.modifiers);
    this._throwIfHumanControlActive();
    await this._dispatchKey(sessionId, args.key, modifiers);
    return makeMcpResult(
      { ok: true, key: args.key, modifiers, url: redactTabUrl(target.url || "") },
      `Pressed ${args.key}.`,
    );
  }

  async _handleScroll(args, targetId = "", { allowDuringHumanControl = false } = {}) {
    const target = await this._resolveTargetById(
      targetId,
      Number.isInteger(args.tab_index) ? args.tab_index : null,
    );
    const sessionId = await this._ensureSession(target.targetId);
    const direction = typeof args.direction === "string" ? args.direction.trim().toLowerCase() : "down";
    const amount = Math.max(50, Math.min(5000, Number(args.amount) || DEFAULT_SCROLL_PX));

    if (!allowDuringHumanControl) this._throwIfHumanControlActive();
    if (direction === "top" || direction === "bottom") {
      await this._evalInTarget(
        sessionId,
        direction === "top"
          ? "window.scrollTo({ top: 0, behavior: 'instant' })"
          : "window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })",
      );
    } else {
      const deltaX = direction === "left" ? -amount : direction === "right" ? amount : 0;
      const deltaY = direction === "up" ? -amount : direction === "down" ? amount : 0;
      await this.runtime.sendCdp(
        "Input.dispatchMouseEvent",
        {
          type: "mouseWheel",
          x: typeof args.x === "number" ? args.x : 400,
          y: typeof args.y === "number" ? args.y : 400,
          deltaX,
          deltaY,
        },
        { sessionId },
      );
    }
    return makeMcpResult(
      { ok: true, direction, amount, url: redactTabUrl(target.url || "") },
      `Scrolled ${direction} (${amount}px).`,
    );
  }

  async _handleHistoryStep(delta, targetId = "", authorizedOrigin = "") {
    const target = await this._resolveTargetById(targetId);
    const sessionId = await this._ensureSession(target.targetId);
    const hist = await this.runtime.sendCdp("Page.getNavigationHistory", {}, { sessionId });
    const entries = Array.isArray(hist?.entries) ? hist.entries : [];
    const nextIndex = (hist?.currentIndex ?? 0) + delta;
    if (nextIndex < 0 || nextIndex >= entries.length) {
      throw new Error(delta < 0 ? "No previous page in tab history." : "No forward page in tab history.");
    }
    const destUrl = typeof entries[nextIndex]?.url === "string" ? entries[nextIndex].url : "";
    if (destUrl && this.localPolicy && typeof this.localPolicy.evaluateBrowser === "function") {
      const decision = this.localPolicy.evaluateBrowser(
        delta < 0 ? "browser_back" : "browser_forward",
        {},
        { destinationUrl: destUrl },
        { isNavigation: true },
      );
      if (!decision.allowed) {
        return makeLocalRefusal(decision.code, decision.reason);
      }
    }
    if (destUrl && this.browserSettings && typeof this.browserSettings.checkPermission === "function") {
      const browsePerm = this.browserSettings.checkPermission(destUrl, "browsing");
      if (browsePerm !== "allow") {
        const code =
          browsePerm === "ask" ? "site_permission_approval_required" : "site_permission_denied";
        const reason =
          browsePerm === "ask"
            ? `Refused locally: Website permissions require explicit approval before navigating to ${redactTabUrl(destUrl)}.`
            : `Refused locally: Website permissions block browsing on ${redactTabUrl(destUrl)}.`;
        return makeLocalRefusal(code, reason);
      }
    }
    this._throwIfHumanControlActive();
    await this.runtime.sendCdp(
      "Page.navigateToHistoryEntry",
      { entryId: entries[nextIndex].id },
      { sessionId },
    );
    await this._waitForDocumentReady(sessionId, 10_000);
    return this._snapshotIfSameOrigin(target, authorizedOrigin, {});
  }

  async _handleReload(targetId = "", authorizedOrigin = "") {
    const target = await this._resolveTargetById(targetId);
    const sessionId = await this._ensureSession(target.targetId);
    this._throwIfHumanControlActive();
    await this.runtime.sendCdp("Page.reload", {}, { sessionId });
    await this._waitForDocumentReady(sessionId, 10_000);
    return this._snapshotIfSameOrigin(target, authorizedOrigin, {});
  }

  async _handleUploadFiles(args, targetId = "", authorizedOrigin = "", _callContext = null) {
    const rawPaths = Array.isArray(args.files)
      ? args.files
      : typeof args.file === "string" && args.file.trim()
        ? [args.file]
        : [];
    if (rawPaths.length === 0) {
      throw new Error("upload_files requires a non-empty files array of local file paths.");
    }
    if (rawPaths.length > MAX_UPLOAD_FILES) {
      throw new Error(`upload_files supports at most ${MAX_UPLOAD_FILES} files per call.`);
    }
    const resolvedFiles = [];
    for (const rawPath of rawPaths) {
      if (typeof rawPath !== "string" || !rawPath.trim()) {
        throw new Error("Every file path in upload_files must be a non-empty string.");
      }
      const absPath = path.resolve(rawPath.trim());
      let stat;
      try {
        stat = fs.statSync(absPath);
      } catch {
        throw new Error(`Upload file does not exist: ${path.basename(absPath)}`);
      }
      if (!stat.isFile()) {
        throw new Error(`Upload path is not a regular file: ${path.basename(absPath)}`);
      }
      resolvedFiles.push(fs.realpathSync(absPath));
    }

    const target = await this._resolveTargetById(
      targetId,
      Number.isInteger(args.tab_index) ? args.tab_index : null,
    );
    const cdpPreInfo = await this._readCdpTargetInfo(target);
    const currentOrigin = cdpPreInfo.origin || "";
    if (authorizedOrigin && currentOrigin.toLowerCase() !== authorizedOrigin.toLowerCase()) {
      return makeLocalRefusal(
        "origin_changed",
        `Refused locally: browser tab origin changed from ${authorizedOrigin} to ${currentOrigin || "unknown"} before upload.`,
      );
    }

    // Enforce Mac-local explicit file-scoped consent before attaching any local file
    // to a web page. Never trust remote relay `callContext` as upload consent.
    let approved = false;
    if (this.onApproveUpload) {
      approved = Boolean(
        await this.onApproveUpload({
          files: resolvedFiles,
          filenames: resolvedFiles.map((f) => path.basename(f)),
          origin: currentOrigin || authorizedOrigin,
          url: redactTabUrl(cdpPreInfo.url || ""),
        }),
      );
    }
    if (!approved) {
      return makeLocalRefusal(
        "upload_approval_required",
        "Refused locally: explicit file-scoped Mac-local user approval is required before uploading local files to a web page.",
      );
    }

    // Re-verify tab origin after async approval before attaching any files.
    const postApprovalInfo = await this._readCdpTargetInfo(target);
    const postApprovalOrigin = postApprovalInfo.origin || "";
    if (authorizedOrigin && postApprovalOrigin.toLowerCase() !== authorizedOrigin.toLowerCase()) {
      return makeLocalRefusal(
        "origin_changed",
        `Refused locally: browser tab origin changed from ${authorizedOrigin} to ${postApprovalOrigin || "unknown"} after upload approval.`,
      );
    }

    const sessionId = await this._ensureSession(target.targetId);
    this._throwIfHumanControlActive();

    // Intercept the native file chooser dialog (zero OS file picker popup) and feed
    // the chosen files via DOM.setFileInputFiles when the page opens its file chooser.
    let unsubChooser = null;
    let chooserResolved = null;
    let chooserRejected = null;
    let clickInitiated = false;
    const chooserPromise = new Promise((resolve, reject) => {
      chooserResolved = resolve;
      chooserRejected = reject;
    });
    // Prevent Node unhandledRejection if timeout fires before await chooserPromise.
    chooserPromise.catch(() => {});
    const chooserTimeoutMs = Math.max(1_000, Math.min(15_000, Number(args.timeout_ms) || 5_000));
    let timeoutHandle = null;

    await this.runtime.sendCdp(
      "Page.setInterceptFileChooserDialog",
      { enabled: true },
      { sessionId },
    );
    try {
      const point = await this._locateElementPoint(sessionId, args);
      this._throwIfHumanControlActive();

      // Subscribe right before dispatching the click and ignore any pre-click chooser
      // so an unrelated chooser on the same tab cannot intercept the approved files.
      unsubChooser = this.runtime.onCdpEvent("Page.fileChooserOpened", (params, evSessionId) => {
        if (!clickInitiated) return;
        if (evSessionId && evSessionId !== sessionId) return;
        chooserResolved(params || {});
      });
      timeoutHandle = setTimeout(() => {
        chooserRejected(new Error("Page did not open a file chooser dialog before timeout."));
      }, chooserTimeoutMs);
      timeoutHandle.unref?.();

      clickInitiated = true;
      await this._dispatchMouseClick(sessionId, point.x, point.y);

      const chooserEvent = await chooserPromise;
      const backendNodeId = chooserEvent?.backendNodeId;
      if (typeof backendNodeId !== "number") {
        throw new Error("File chooser event did not include backendNodeId.");
      }

      // Final TOCTOU origin check immediately before supplying local file paths.
      const preSetInfo = await this._readCdpTargetInfo(target);
      const preSetOrigin = preSetInfo.origin || "";
      if (authorizedOrigin && preSetOrigin.toLowerCase() !== authorizedOrigin.toLowerCase()) {
        return makeLocalRefusal(
          "origin_changed",
          `Refused locally: browser tab origin changed from ${authorizedOrigin} to ${preSetOrigin || "unknown"} before attaching upload files.`,
        );
      }

      await this.runtime.sendCdp(
        "DOM.setFileInputFiles",
        { files: resolvedFiles, backendNodeId },
        { sessionId },
      );

      const cdpInfo = await this._readCdpTargetInfo(target);
      const safeUrl = redactTabUrl(cdpInfo.url);
      return makeMcpResult(
        {
          ok: true,
          uploaded: true,
          fileCount: resolvedFiles.length,
          filenames: resolvedFiles.map((f) => path.basename(f)),
          mode: chooserEvent?.mode || "selectSingle",
          url: safeUrl,
          origin: cdpInfo.origin || authorizedOrigin,
        },
        `Attached ${resolvedFiles.length} file(s) via intercepted file chooser on ${cdpInfo.origin || safeUrl}.`,
      );
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      if (unsubChooser) unsubChooser();
      await this.runtime
        .sendCdp("Page.setInterceptFileChooserDialog", { enabled: false }, { sessionId })
        .catch(() => {});
    }
  }

  async _handleSelectOption(args, targetId = "", authorizedOrigin = "") {
    const valueArg = typeof args.value === "string" ? args.value : "";
    const optionLabelArg = typeof args.option_label === "string" ? args.option_label : "";
    if (!valueArg && !optionLabelArg) {
      throw new Error("select_option requires value or option_label.");
    }
    const target = await this._resolveTargetById(
      targetId,
      Number.isInteger(args.tab_index) ? args.tab_index : null,
    );
    const preInfo = await this._readCdpTargetInfo(target);
    if (authorizedOrigin && preInfo.origin.toLowerCase() !== authorizedOrigin.toLowerCase()) {
      return makeLocalRefusal(
        "origin_changed",
        `Refused locally: browser tab origin changed from ${authorizedOrigin} to ${preInfo.origin || "unknown"} before select_option.`,
      );
    }
    const sessionId = await this._ensureSession(target.targetId);
    this._throwIfHumanControlActive();
    const point = await this._locateElementPoint(sessionId, args);
    this._throwIfHumanControlActive();
    await this._dispatchMouseClick(sessionId, point.x, point.y);
    const midInfo = await this._readCdpTargetInfo(target);
    if (authorizedOrigin && midInfo.origin.toLowerCase() !== authorizedOrigin.toLowerCase()) {
      return makeLocalRefusal(
        "origin_changed",
        `Refused locally: browser tab origin changed from ${authorizedOrigin} to ${midInfo.origin || "unknown"} during select_option.`,
      );
    }
    this._throwIfHumanControlActive();
    const selected = await this._evalInTarget(
      sessionId,
      `(() => {
        const el = document.activeElement;
        if (!el || el.tagName !== "SELECT") return { ok: false, reason: "Focused element is not a <select>." };
        const wantedVal = ${JSON.stringify(valueArg)};
        const wantedLabel = ${JSON.stringify(optionLabelArg.toLowerCase())};
        const opt = Array.from(el.options).find((o) => {
          if (wantedVal && o.value !== wantedVal) return false;
          if (wantedLabel && String(o.label || o.text || "").trim().toLowerCase() !== wantedLabel) {
            return false;
          }
          return true;
        });
        if (!opt) return { ok: false, reason: "Matching option not found." };
        el.value = opt.value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return { ok: true, value: opt.value, label: opt.label || opt.text };
      })()`,
    );
    if (!selected?.ok) {
      throw new Error(selected?.reason || "Failed to select option.");
    }
    const postInfo = await this._readCdpTargetInfo(target);
    const landedOrigin = postInfo.origin;
    const sameOrigin =
      !authorizedOrigin ||
      (landedOrigin && landedOrigin.toLowerCase() === authorizedOrigin.toLowerCase());
    return makeMcpResult(
      {
        ok: true,
        selectedValue: selected.value,
        selectedLabel: selected.label,
        url: redactTabUrl(postInfo.url || ""),
        origin: landedOrigin,
        ...(sameOrigin ? {} : { navigatedCrossOrigin: true }),
      },
      `Selected option "${selected.label || selected.value}".`,
    );
  }

  async _handleWait(args, targetId = "") {
    const waitMs = Math.max(100, Math.min(15_000, Number(args.wait_ms) || 1000));
    const hasLocator = Boolean(args.ref || args.selector || args.role || args.name || args.label || args.target);
    if (hasLocator && !targetId) {
      throw new Error("Cannot wait for a locator without a resolved browser tab.");
    }
    if (hasLocator && targetId) {
      this._throwIfHumanControlActive();
      const target = await this._resolveTargetById(targetId, Number.isInteger(args.tab_index) ? args.tab_index : null);
      const sessionId = await this._ensureSession(target.targetId);
      const locatorArgs = { ...args, x: undefined, y: undefined };
      const deadline = Date.now() + waitMs;
      while (Date.now() < deadline) {
        this._throwIfHumanControlActive();
        let pt = null;
        try {
          pt = await this._locateElementPoint(sessionId, locatorArgs);
        } catch (err) {
          if (err && typeof err === "object" && err.code === "element_not_found") {
            pt = null;
          } else {
            throw err;
          }
        }
        this._throwIfHumanControlActive();
        if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
          return makeMcpResult(
            { ok: true, found: true, x: pt.x, y: pt.y },
            "Target element became visible.",
          );
        }
        await new Promise((r) => setTimeout(r, 150));
      }
      this._throwIfHumanControlActive();
      throw new Error(`Timed out waiting ${waitMs}ms for target element.`);
    }
    await new Promise((r) => setTimeout(r, waitMs));
    this._throwIfHumanControlActive();
    return makeMcpResult({ ok: true, waited_ms: waitMs }, `Waited ${waitMs}ms.`);
  }

  async _handleHumanInput(raw, targetId = "") {
    // Support both call shapes:
    // 1. Granular `computer_browser_human_input`: `{ action: "click", x, y }` or `{ action: "click", args: { x, y } }`
    // 2. Composite `computer_browser`: `{ action: "human_input", args: { action: "click", x, y } }`
    const container =
      raw &&
      typeof raw === "object" &&
      String(raw.action || "").trim().toLowerCase() === "human_input" &&
      raw.args &&
      typeof raw.args === "object"
        ? raw.args
        : raw && typeof raw === "object"
          ? raw
          : {};
    const action =
      typeof container.action === "string"
        ? container.action.trim().toLowerCase()
        : typeof container.human_action === "string"
          ? container.human_action.trim().toLowerCase()
          : "";
    const nestedArgs =
      container.args && typeof container.args === "object" ? container.args : {};
    const args = { ...container, ...nestedArgs };
    const target = await this._resolveTargetById(
      targetId,
      Number.isInteger(args.tab_index) ? args.tab_index : null,
    );
    const sessionId = await this._ensureSession(target.targetId);
    switch (action) {
      case "click":
      case "double_click":
      case "right_click": {
        if (args.x === undefined || args.y === undefined) {
          throw new Error(`Human browser ${action} requires finite x and y coordinates.`);
        }
        const x = Number(args.x);
        const y = Number(args.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          throw new Error(`Human browser ${action} requires finite x and y coordinates.`);
        }
        await this._dispatchMouseClick(sessionId, Math.round(x), Math.round(y), {
          button: action === "right_click" ? "right" : "left",
          clickCount: action === "double_click" ? 2 : 1,
          allowDuringHumanControl: true,
        });
        break;
      }
      case "scroll":
        await this._handleScroll(args, target.targetId, { allowDuringHumanControl: true });
        break;
      case "type_text":
        if (typeof args.text === "string" && args.text) {
          await this.runtime.sendCdp("Input.insertText", { text: args.text }, { sessionId });
        }
        break;
      case "press_key":
        await this._dispatchKey(sessionId, args.key, this._parseModifierMask(args.modifiers), {
          allowDuringHumanControl: true,
        });
        break;
      default:
        throw new Error(`Unsupported browser human input action "${action}".`);
    }
    return makeMcpResult({ ok: true, action }, `Dispatched human browser ${action}.`);
  }

  /**
   * Stops CDP screencast cleanly without killing the user's browser window.
   */
  async stopScreencast() {
    const sc = this.screencast;
    if (sc.unsub) {
      sc.unsub();
      sc.unsub = null;
    }
    const prevSession = sc.sessionId;
    sc.active = false;
    sc.targetId = "";
    sc.sessionId = "";
    sc.latestFrame = null;
    if (prevSession && this.runtime.isRunning()) {
      await this.runtime
        .sendCdp("Page.stopScreencast", {}, { sessionId: prevSession })
        .catch(() => {});
    }
  }

  /**
   * Creates a `ComputerLiveStreamManager` FrameSource for `registerSource("browser", ...)`
   * driven by CDP `Page.startScreencast` + `Page.screencastFrameAck`.
   */
  createLiveViewSource() {
    return {
      checkPermission: async () => {
        if (this.localPolicy?.status().localStopped) {
          return {
            granted: false,
            code: "local_stopped",
            message: "Local computer control is stopped on this Mac.",
          };
        }
        if (!this.runtime.isRunning() && !this.runtime.discoverBrowsers?.().recommended) {
          return {
            granted: false,
            code: "browser_not_installed",
            message:
              "Google Chrome (or Brave, Edge, or Vivaldi) is not installed on this Mac.",
          };
        }
        return { granted: true };
      },
      capture: async ({ maxWidth = 1280, maxHeight = 800, quality = 70 } = {}) => {
        if (this.localPolicy?.status().localStopped) return null;
        await this._ensureRuntime();
        const target = await this._ensureActiveTarget();
        const sessionId = await this._ensureSession(target.targetId);
        const sc = this.screencast;

        const needsRestart =
          !sc.active ||
          sc.targetId !== target.targetId ||
          sc.sessionId !== sessionId ||
          sc.maxWidth !== maxWidth ||
          sc.maxHeight !== maxHeight ||
          sc.quality !== quality;

        if (needsRestart) {
          await this.stopScreencast();
          sc.active = true;
          sc.targetId = target.targetId;
          sc.sessionId = sessionId;
          sc.maxWidth = maxWidth;
          sc.maxHeight = maxHeight;
          sc.quality = quality;
          sc.unsub = this.runtime.onCdpEvent("Page.screencastFrame", (params, evSessionId) => {
            if (evSessionId && evSessionId !== sc.sessionId) return;
            if (params && typeof params.data === "string" && params.data) {
              const meta = params.metadata || {};
              sc.latestFrame = {
                mimeType: "image/jpeg",
                data: params.data,
                width: Math.round(meta.deviceWidth || maxWidth),
                height: Math.round(meta.deviceHeight || maxHeight),
                scaleFactor: Number(meta.pageScaleFactor) || 1,
              };
            }
            if (params && params.sessionId !== undefined && this.runtime.isRunning()) {
              void this.runtime
                .sendCdp(
                  "Page.screencastFrameAck",
                  { sessionId: params.sessionId },
                  { sessionId: sc.sessionId },
                )
                .catch(() => {});
            }
          });
          try {
            await this.runtime.sendCdp(
              "Page.startScreencast",
              {
                format: "jpeg",
                quality,
                maxWidth,
                maxHeight,
                everyNthFrame: 1,
              },
              { sessionId },
            );
          } catch (err) {
            await this.stopScreencast().catch(() => {});
            throw err;
          }
        }

        if (sc.latestFrame) {
          const frame = sc.latestFrame;
          sc.latestFrame = null;
          return frame;
        }

        // Static pages may not emit a screencast frame until paint; send one
        // immediate JPEG capture so the phone viewer renders without stalling.
        const shot = await this.runtime.sendCdp(
          "Page.captureScreenshot",
          { format: "jpeg", quality },
          { sessionId },
        );
        if (!shot || typeof shot.data !== "string" || !shot.data) return null;
        return {
          mimeType: "image/jpeg",
          data: shot.data,
          width: maxWidth,
          height: maxHeight,
          scaleFactor: 1,
        };
      },
      stop: async () => {
        await this.stopScreencast();
      },
    };
  }

  /**
   * Kill switch: immediately stops screencast, clears attached sessions, and
   * severs CDP automation control on the BrowserRuntime.
   */
  async stopAutomation(reason = "stopped", opts = {}) {
    await this.stopScreencast().catch(() => {});
    this.sessions.clear();
    for (const targetId of Array.from(this.dialogUnsubs.keys())) this._unwatchDialogs(targetId);
    this.activeTargetId = "";
    this._emitActivity({ driving: false, activeTabIndices: [], taskLabel: "" });
    await this.runtime.stopAutomation(reason, opts);
  }
}

module.exports = {
  BROWSER_TOOL_NAMES,
  BROWSING_ISSUE_KINDS,
  LocalBrowserDriver,
  TAB_OWNERSHIP_STATES,
  TAKEOVER_REASONS,
  buildCompactAxLines,
  computeAxDiff,
  isBrowserToolName,
  normalizeBrowserCall,
  normalizeTabOwnership,
  normalizeTakeoverReason,
  normalizeWebOrigin,
  redactTabUrl,
  validateWebNavigationUrl,
};
