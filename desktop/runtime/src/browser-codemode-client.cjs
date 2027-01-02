"use strict";

const DEFAULT_MAX_STEPS_PER_SCRIPT = 50;
const HARD_MAX_STEPS_PER_SCRIPT = 250;

/**
 * Typed async browser helper surface exposed to Code Mode scripts.
 * Every action routes strictly through `LocalBrowserDriver.callTool(...)` so
 * Mac-local policy, Website permissions, TOCTOU checks, kill-switch, and
 * human-approval gates are enforced identically to direct tool calls.
 */
const CODEMODE_BROWSER_SIGNATURES = Object.freeze([
  "browser.tabs(): Promise<TabListResult>",
  "browser.open(url: string, opts?: { background?: boolean }): Promise<TabResult>",
  "browser.navigate(url: string, opts?: { targetId?: string }): Promise<NavigateResult>",
  "browser.snapshot(opts?: { targetId?: string; maxChars?: number }): Promise<SnapshotResult>",
  "browser.screenshot(opts?: { targetId?: string; fullPage?: boolean }): Promise<ScreenshotResult>",
  "browser.click(target: TargetSpec, opts?: { targetId?: string; button?: string }): Promise<ActionResult>",
  "browser.type(target: TargetSpec, text: string, opts?: { targetId?: string; clear?: boolean; submit?: boolean }): Promise<ActionResult>",
  "browser.press(key: string, opts?: { targetId?: string; modifiers?: string[] }): Promise<ActionResult>",
  "browser.selectOption(target: TargetSpec, value: string, opts?: { targetId?: string }): Promise<ActionResult>",
  "browser.scroll(opts?: { targetId?: string; deltaX?: number; deltaY?: number }): Promise<ActionResult>",
  "browser.back(opts?: { targetId?: string }): Promise<ActionResult>",
  "browser.forward(opts?: { targetId?: string }): Promise<ActionResult>",
  "browser.reload(opts?: { targetId?: string }): Promise<ActionResult>",
  "browser.wait(opts?: { targetId?: string; ms?: number; text?: string; ref?: string; selector?: string; role?: string; name?: string }): Promise<ActionResult>",
  "browser.uploadFiles(target: TargetSpec, files: string[], opts?: { targetId?: string }): Promise<ActionResult>",
  "browser.setOwnership(ownership: 'agent_ephemeral' | 'user' | 'deliverable' | 'kept_for_next_turn', opts?: { targetId?: string }): Promise<ActionResult>",
  "browser.requestTakeover(reason: 'authentication' | 'captcha' | 'user_requested' | 'other', opts?: { targetId?: string; note?: string }): Promise<ActionResult>",
  "browser.reportIssue(issue: { kind: string; summary: string; url?: string }, opts?: { targetId?: string }): Promise<ActionResult>",
  "browser.closeTab(targetId?: string): Promise<ActionResult>",
]);

function normalizeTargetSpec(target) {
  if (typeof target === "string") {
    const trimmed = target.trim();
    if (!trimmed) {
      throw new Error("Browser target reference or selector is required.");
    }
    if (/^e\d+$/i.test(trimmed)) {
      return { ref: trimmed };
    }
    return { selector: trimmed };
  }
  if (!target || typeof target !== "object" || Array.isArray(target)) {
    throw new Error("Browser target must be a ref string, selector string, or locator object.");
  }
  const out = {};
  if (typeof target.ref === "string" && target.ref.trim()) out.ref = target.ref.trim();
  if (typeof target.selector === "string" && target.selector.trim()) out.selector = target.selector.trim();
  if (typeof target.role === "string" && target.role.trim()) out.role = target.role.trim();
  if (typeof target.name === "string" && target.name.trim()) out.name = target.name.trim();
  if (typeof target.text === "string" && target.text.trim()) out.text = target.text.trim();
  if (typeof target.label === "string" && target.label.trim()) out.label = target.label.trim();
  if (typeof target.placeholder === "string" && target.placeholder.trim()) out.placeholder = target.placeholder.trim();
  if (typeof target.testId === "string" && target.testId.trim()) out.testId = target.testId.trim();
  if (Number.isFinite(target.x) && Number.isFinite(target.y)) {
    out.x = Number(target.x);
    out.y = Number(target.y);
  }
  if (Object.keys(out).length === 0) {
    throw new Error("Browser target locator object must specify at least one locator field or x/y coordinates.");
  }
  return out;
}

function sanitizeStepArgs(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const copy = { ...raw };
  // Never allow caller script arguments to smuggle local upload approval flags.
  delete copy.approvedUploadFiles;
  delete copy.localApprovalGranted;
  return copy;
}

function createBrowserCodeModeClient({
  driver,
  defaultContext = {},
  maxStepsPerScript = DEFAULT_MAX_STEPS_PER_SCRIPT,
  signal = null,
  onStep = null,
} = {}) {
  if (!driver || typeof driver.call !== "function") {
    throw new Error("createBrowserCodeModeClient requires a LocalBrowserDriver instance with call().");
  }
  const parsedBudget = Number.isInteger(maxStepsPerScript) && maxStepsPerScript > 0
    ? Math.min(maxStepsPerScript, HARD_MAX_STEPS_PER_SCRIPT)
    : DEFAULT_MAX_STEPS_PER_SCRIPT;

  const baseCtx = defaultContext && typeof defaultContext === "object" ? { ...defaultContext } : {};
  let stepsUsed = 0;

  async function invoke(toolName, rawArgs = {}, callOpts = {}) {
    if (signal?.aborted) {
      const err = new Error("Browser Code Mode script aborted.");
      err.code = "aborted";
      throw err;
    }
    if (stepsUsed >= parsedBudget) {
      const err = new Error(
        `Browser Code Mode step budget exceeded (${parsedBudget} steps). Split the task or request a fresh turn.`,
      );
      err.code = "codemode_step_budget_exceeded";
      throw err;
    }
    stepsUsed += 1;
    const args = sanitizeStepArgs(rawArgs);
    const mergedCtx = {
      ...baseCtx,
      ...(callOpts && typeof callOpts === "object" ? { targetId: callOpts.targetId ?? baseCtx.targetId } : {}),
      source: "codemode",
      stepIndex: stepsUsed,
    };
    // Ensure remote/script callers cannot inject local upload approval overrides into context.
    delete mergedCtx.approvedUploadFiles;

    if (typeof onStep === "function") {
      onStep({ stepIndex: stepsUsed, toolName, targetId: args.targetId || mergedCtx.targetId || "" });
    }
    return driver.call(toolName, args, mergedCtx);
  }

  return Object.freeze({
    get stepsUsed() {
      return stepsUsed;
    },
    get maxSteps() {
      return parsedBudget;
    },
    tabs: () => invoke("browser_tabs", {}),
    open: (url, opts = {}) =>
      invoke("browser_tab_open", {
        url: String(url || ""),
        ...(opts.background !== undefined ? { background: Boolean(opts.background) } : {}),
      }),
    navigate: (url, opts = {}) =>
      invoke("browser_navigate", {
        url: String(url || ""),
        ...(opts.targetId ? { targetId: String(opts.targetId) } : {}),
      }),
    snapshot: (opts = {}) =>
      invoke("browser_snapshot", {
        ...(opts.targetId ? { targetId: String(opts.targetId) } : {}),
        ...(Number.isFinite(opts.maxChars) ? { maxChars: Number(opts.maxChars) } : {}),
      }),
    screenshot: (opts = {}) =>
      invoke("browser_screenshot", {
        ...(opts.targetId ? { targetId: String(opts.targetId) } : {}),
        ...(opts.fullPage !== undefined ? { fullPage: Boolean(opts.fullPage) } : {}),
      }),
    click: (target, opts = {}) =>
      invoke("browser_click", {
        ...normalizeTargetSpec(target),
        ...(opts.targetId ? { targetId: String(opts.targetId) } : {}),
        ...(opts.button ? { button: String(opts.button) } : {}),
      }),
    type: (target, text, opts = {}) =>
      invoke("browser_type", {
        ...normalizeTargetSpec(target),
        text: String(text ?? ""),
        ...(opts.targetId ? { targetId: String(opts.targetId) } : {}),
        ...(opts.clear !== undefined ? { clear: Boolean(opts.clear) } : {}),
        ...(opts.submit !== undefined ? { submit: Boolean(opts.submit) } : {}),
      }),
    press: (key, opts = {}) =>
      invoke("browser_press", {
        key: String(key || ""),
        ...(opts.targetId ? { targetId: String(opts.targetId) } : {}),
        ...(Array.isArray(opts.modifiers) ? { modifiers: opts.modifiers.map(String) } : {}),
      }),
    selectOption: (target, value, opts = {}) =>
      invoke("browser_select", {
        ...normalizeTargetSpec(target),
        value: String(value ?? ""),
        ...(opts.targetId ? { targetId: String(opts.targetId) } : {}),
      }),
    scroll: (opts = {}) =>
      invoke("browser_scroll", {
        ...(opts.targetId ? { targetId: String(opts.targetId) } : {}),
        ...(Number.isFinite(opts.deltaX) ? { deltaX: Number(opts.deltaX) } : {}),
        ...(Number.isFinite(opts.deltaY) ? { deltaY: Number(opts.deltaY) } : {}),
      }),
    back: (opts = {}) =>
      invoke("browser_back", {
        ...(opts.targetId ? { targetId: String(opts.targetId) } : {}),
      }),
    forward: (opts = {}) =>
      invoke("browser_forward", {
        ...(opts.targetId ? { targetId: String(opts.targetId) } : {}),
      }),
    reload: (opts = {}) =>
      invoke("browser_reload", {
        ...(opts.targetId ? { targetId: String(opts.targetId) } : {}),
      }),
    wait: (opts = {}) =>
      invoke("browser_wait", {
        ...(opts.targetId ? { targetId: String(opts.targetId) } : {}),
        ...(Number.isFinite(opts.ms) ? { ms: Number(opts.ms) } : {}),
        ...(opts.text ? { text: String(opts.text) } : {}),
        ...(opts.ref ? { ref: String(opts.ref) } : {}),
        ...(opts.selector ? { selector: String(opts.selector) } : {}),
        ...(opts.role ? { role: String(opts.role) } : {}),
        ...(opts.name ? { name: String(opts.name) } : {}),
      }),
    uploadFiles: (target, files, opts = {}) => {
      if (!Array.isArray(files) || files.length === 0) {
        throw new Error("uploadFiles requires a non-empty array of local file paths.");
      }
      return invoke("browser_upload", {
        ...normalizeTargetSpec(target),
        files: files.map(String),
        ...(opts.targetId ? { targetId: String(opts.targetId) } : {}),
      });
    },
    setOwnership: (ownership, opts = {}) =>
      invoke("computer_browser", {
        action: "set_ownership",
        ownership: String(ownership || ""),
        ...(opts.targetId ? { targetId: String(opts.targetId) } : {}),
      }),
    requestTakeover: (reason, opts = {}) =>
      invoke("computer_browser", {
        action: "takeover",
        reason: String(reason || "user_requested"),
        ...(opts.note ? { note: String(opts.note) } : {}),
        ...(opts.targetId ? { targetId: String(opts.targetId) } : {}),
      }),
    reportIssue: (issue, opts = {}) => {
      const payload = issue && typeof issue === "object" ? issue : {};
      return invoke("browser_browsing_issue", {
        kind: String(payload.kind || "other"),
        summary: String(payload.summary || ""),
        ...(payload.url ? { url: String(payload.url) } : {}),
        ...(opts.targetId ? { targetId: String(opts.targetId) } : {}),
      });
    },
    closeTab: (targetId = "") =>
      invoke("browser_tab_close", {
        ...(targetId ? { targetId: String(targetId) } : {}),
      }),
  });
}

module.exports = {
  CODEMODE_BROWSER_SIGNATURES,
  DEFAULT_MAX_STEPS_PER_SCRIPT,
  HARD_MAX_STEPS_PER_SCRIPT,
  createBrowserCodeModeClient,
  normalizeTargetSpec,
};
