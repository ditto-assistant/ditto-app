const childProcess = require("node:child_process");
const os = require("node:os");
const heyditto = require("./heyditto-cli.cjs");

// "Let Ditto start coding sessions on this computer" (host protocol v1.2,
// ditto-cli docs/remote-session-start.md).
//
// Desktop is a host on /api/v5/hosts/ws (devices.cjs). When the person opted
// in, the connection advertises `sessionStart` and this machine's inventory,
// and answers each cloud `session.start` frame. All of that goes through the
// Ditto CLI bundled with this Desktop release, never a `heyditto` from PATH:
//
// - inventory: `heyditto harnesses --json --project <dir>…`
// - start:     `heyditto host start --project <dir>…`, the frame on stdin, one
//              `session.start.result` line on stdout. heyditto validates the
//              frame against its own inventory and starts the detached
//              headless session itself, so Desktop and `heyditto host` share
//              one validation and launch path.
//
// Desktop adds only what is Desktop's: the per-account opt-in, the projects
// chosen in Desktop, its host key and hostId (the session belongs to this
// machine), a cap on concurrent sessions, request idempotency, and the list of
// sessions started here so Settings can show and stop them.

const RESULT = "session.start.result";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const ERROR_CODES = new Set([
  "disabled",
  "unknown_project",
  "unknown_harness",
  "not_installed",
  "not_signed_in",
  "unsupported_inference",
  "cliproxy_unavailable",
  "router_unavailable",
  "busy",
  "launch_failed",
]);
// Fields of a session.start frame heyditto reads; anything else is dropped.
const FRAME_FIELDS = [
  "type",
  "requestId",
  "harness",
  "project",
  "model",
  "inference",
  "endpoint",
  "worktree",
  "permissionMode",
  "title",
];
const MAX_STDOUT = 4 * 1024 * 1024;
const MAX_REQUESTS = 256;
const MAX_SESSIONS = 50;

function failure(requestId, code, message) {
  return { type: RESULT, requestId, ok: false, error: { code, message } };
}

/** Inventory JSON compared without its collection time. */
function inventoryFingerprint(inventory) {
  return inventory ? JSON.stringify({ ...inventory, collectedAt: "" }) : null;
}

function validInventory(value) {
  return (
    value &&
    typeof value === "object" &&
    value.version === 1 &&
    Array.isArray(value.harnesses) &&
    Array.isArray(value.projects)
  );
}

function lastJsonLine(text) {
  const lines = String(text).split("\n").map((line) => line.trim()).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index--) {
    try {
      return JSON.parse(lines[index]);
    } catch {
      /* Not the result line. */
    }
  }
  return null;
}

class SessionStartHost {
  constructor({
    isEnabled,
    projects = () => [],
    execPath = process.execPath,
    cliScript = heyditto.cliScript,
    env = process.env,
    platform = process.platform,
    spawn = childProcess.spawn,
    kill = (pid, signal) => process.kill(pid, signal),
    now = Date.now,
    timers = { setInterval, clearInterval, setTimeout, clearTimeout },
    log = () => {},
    onChange = () => {},
    refreshMs = 5 * 60_000,
    focusRefreshMs = 30_000,
    pollMs = 15_000,
    stopGraceMs = 3_000,
    commandTimeoutMs = 60_000,
    maxRunning = 4,
  }) {
    this.isEnabled = isEnabled;
    this.projects = projects;
    this.execPath = execPath;
    this.cliScript = cliScript;
    this.env = env;
    this.platform = platform;
    this.spawn = spawn;
    this.kill = kill;
    this.now = now;
    this.timers = timers;
    this.log = log;
    this.onChange = onChange;
    this.refreshMs = refreshMs;
    this.focusRefreshMs = focusRefreshMs;
    this.pollMs = pollMs;
    this.stopGraceMs = stopGraceMs;
    this.commandTimeoutMs = commandTimeoutMs;
    this.maxRunning = maxRunning;
    this.inventory = null;
    this.fingerprint = null;
    // off | loading | ready | outdated | unavailable
    this.inventoryState = "off";
    this.lastRefreshAt = 0;
    this.refreshing = null;
    this.queuedRefresh = null;
    this.attachment = null;
    this.sent = null;
    this.refreshTimer = null;
    this.pollTimer = null;
    this.requests = new Map();
    this.sessions = new Map();
    this.closed = false;
  }

  enabled() {
    try {
      return !this.closed && Boolean(this.isEnabled());
    } catch {
      return false;
    }
  }

  /** Capability fields merged into the host's hello and host.capabilities. */
  capabilities() {
    if (this.enabled() && this.inventory)
      return { sessionStart: true, inventory: this.inventory };
    return { sessionStart: false };
  }

  /**
   * Binds the live host connection: its key and hostId, and how to send
   * capability and inventory updates. `advertised` is what its hello already
   * carried. Returns the detach function.
   */
  attach(attachment, advertised = {}) {
    this.attachment = attachment;
    this.sent = {
      enabled: advertised.sessionStart === true,
      fingerprint: advertised.sessionStart === true ? inventoryFingerprint(advertised.inventory) : null,
    };
    this.timers.clearInterval(this.refreshTimer);
    this.refreshTimer = this.timers.setInterval(() => void this.refresh(), this.refreshMs);
    this.refreshTimer?.unref?.();
    void this.refresh({ force: true });
    return () => this.detach(attachment);
  }

  detach(attachment) {
    if (attachment && this.attachment !== attachment) return;
    this.attachment = null;
    this.sent = null;
    this.timers.clearInterval(this.refreshTimer);
    this.refreshTimer = null;
  }

  /** Tells the attached connection what changed since it last heard. */
  sync() {
    const attachment = this.attachment;
    if (!attachment || !this.sent) return;
    const enabled = this.enabled() && Boolean(this.inventory);
    const fingerprint = enabled ? this.fingerprint : null;
    try {
      if (enabled !== this.sent.enabled) attachment.sendCapabilities();
      else if (enabled && fingerprint !== this.sent.fingerprint)
        attachment.sendInventory(this.inventory);
      else return;
    } catch (error) {
      this.log("Could not send this computer's coding inventory", error);
      return;
    }
    this.sent = { enabled, fingerprint };
  }

  cliEnv({ key, hostId } = {}) {
    const env = { ...this.env };
    delete env.DITTO_API_KEY;
    delete env.DITTO_HOST_ID;
    return {
      ...env,
      // The bundled CLI runs on Desktop's own Electron. Sessions it starts
      // run on process.execPath too and inherit this.
      ELECTRON_RUN_AS_NODE: "1",
      PATH: heyditto.harnessPath({ env: this.env, platform: this.platform }),
      DITTO_HEYDITTO_SOURCE: "desktop",
      ...(key ? { DITTO_API_KEY: key } : {}),
      ...(hostId ? { DITTO_HOST_ID: hostId } : {}),
    };
  }

  projectArgs() {
    let projects = [];
    try {
      projects = this.projects() || [];
    } catch {
      projects = [];
    }
    return [...new Set(projects.filter((dir) => typeof dir === "string" && dir))].flatMap(
      (dir) => ["--project", dir],
    );
  }

  /** Runs the bundled heyditto once; resolves with its exit code and output. */
  runCli(args, { key, hostId, stdin } = {}) {
    const script = this.cliScript();
    if (!script) return Promise.reject(new Error("Ditto CLI is not bundled in this app."));
    return new Promise((resolve, reject) => {
      let child;
      try {
        child = this.spawn(this.execPath, [script, ...args], {
          cwd: os.homedir(),
          env: this.cliEnv({ key, hostId }),
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        });
      } catch (error) {
        reject(error);
        return;
      }
      let stdout = "";
      let stderr = "";
      const timer = this.timers.setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          /* Already gone. */
        }
      }, this.commandTimeoutMs);
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        if (stdout.length < MAX_STDOUT) stdout += chunk;
      });
      child.stderr.on("data", (chunk) => {
        stderr = (stderr + chunk).slice(-8000);
      });
      child.stdin.on("error", () => {});
      child.stdin.end(stdin ?? "");
      child.once("error", (error) => {
        this.timers.clearTimeout(timer);
        reject(error);
      });
      child.once("close", (code) => {
        this.timers.clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
    });
  }

  redact(text, key) {
    const value = String(text || "");
    return key ? value.split(key).join("[redacted]") : value;
  }

  attachmentKey() {
    try {
      return this.attachment?.getKey() || null;
    } catch {
      return null;
    }
  }

  /**
   * Re-collects the inventory. Unforced refreshes (window focus) are skipped
   * within `focusRefreshMs` of the last one; concurrent calls coalesce.
   */
  refresh({ force = false } = {}) {
    if (!this.enabled()) {
      const changed = this.inventory !== null || this.inventoryState !== "off";
      this.inventory = null;
      this.fingerprint = null;
      this.inventoryState = "off";
      this.sync();
      if (changed) this.onChange();
      return Promise.resolve();
    }
    if (this.refreshing) {
      if (!force) return this.refreshing;
      // Something changed mid-collection: collect once more afterwards.
      this.queuedRefresh ??= this.refreshing.then(() => {
        this.queuedRefresh = null;
        return this.refresh({ force: true });
      });
      return this.queuedRefresh;
    }
    if (!force && this.now() - this.lastRefreshAt < this.focusRefreshMs) return Promise.resolve();
    this.lastRefreshAt = this.now();
    if (!this.inventory) {
      this.inventoryState = "loading";
      this.onChange();
    }
    this.refreshing = this.collect()
      .catch((error) => this.log("Could not read this computer's coding harnesses", error))
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }

  async collect() {
    const key = this.attachmentKey();
    let outcome;
    try {
      outcome = await this.runCli(["harnesses", "--json", ...this.projectArgs()], {
        key,
        hostId: this.attachment?.getHostId?.() || null,
      });
    } catch (error) {
      this.inventoryState = this.inventory ? "ready" : "unavailable";
      this.onChange();
      throw error;
    }
    if (!this.enabled()) return void this.refresh();
    let inventory = null;
    if (outcome.code === 0) {
      try {
        inventory = JSON.parse(outcome.stdout);
      } catch {
        inventory = null;
      }
    }
    if (!validInventory(inventory)) {
      // An older bundled CLI has no `harnesses` command: nothing to advertise.
      const outdated = /unknown command/i.test(outcome.stderr);
      if (outdated || !this.inventory) {
        this.inventory = null;
        this.fingerprint = null;
      }
      this.inventoryState = outdated ? "outdated" : this.inventory ? "ready" : "unavailable";
      this.sync();
      this.onChange();
      if (!outdated)
        this.log(
          "Ditto CLI inventory failed",
          new Error(this.redact(outcome.stderr.trim().slice(-500), key) || `exit ${outcome.code}`),
        );
      return;
    }
    const fingerprint = inventoryFingerprint(inventory);
    const changed = fingerprint !== this.fingerprint || this.inventoryState !== "ready";
    this.inventory = inventory;
    this.fingerprint = fingerprint;
    this.inventoryState = "ready";
    this.sync();
    if (changed) this.onChange();
  }

  /** Window focus: refresh, at most every `focusRefreshMs`. */
  noteFocus() {
    return this.refresh();
  }

  /** The opt-in or the project list changed. */
  settingsChanged() {
    return this.refresh({ force: true });
  }

  runningCount() {
    let count = 0;
    for (const session of this.sessions.values())
      if (session.status === "running" || session.status === "stopping") count++;
    return count;
  }

  /**
   * Answers one `session.start` frame with a `session.start.result` frame.
   * Repeated deliveries of a request id get the first answer. Returns null for
   * a frame without a valid request id (nothing to answer).
   */
  start(frame) {
    const requestId = frame && typeof frame.requestId === "string" ? frame.requestId : "";
    if (!UUID.test(requestId)) return Promise.resolve(null);
    const existing = this.requests.get(requestId);
    if (existing) return existing;
    const result = this.launch(frame, requestId).catch((error) => {
      this.log("Could not start a coding session", error);
      return failure(requestId, "launch_failed", "Ditto Desktop could not start the session.");
    });
    this.requests.set(requestId, result);
    while (this.requests.size > MAX_REQUESTS)
      this.requests.delete(this.requests.keys().next().value);
    return result;
  }

  async launch(frame, requestId) {
    if (!this.enabled())
      return failure(requestId, "disabled", "Starting coding sessions is turned off on this computer.");
    if (this.runningCount() >= this.maxRunning)
      return failure(
        requestId,
        "busy",
        `${this.maxRunning} coding sessions are already running on this computer.`,
      );
    const projectArgs = this.projectArgs();
    if (!projectArgs.length)
      return failure(requestId, "unknown_project", "No project folder is chosen in Ditto Desktop.");
    const key = this.attachmentKey();
    const hostId = this.attachment?.getHostId?.() || null;
    if (!key || !hostId || !UUID.test(hostId))
      return failure(requestId, "disabled", "This computer is not connected to Ditto.");
    const forwarded = {};
    for (const field of FRAME_FIELDS) if (frame[field] !== undefined) forwarded[field] = frame[field];
    forwarded.type = "session.start";
    const outcome = await this.runCli(["host", "start", ...projectArgs], {
      key,
      hostId,
      stdin: JSON.stringify(forwarded),
    });
    const line = lastJsonLine(outcome.stdout);
    if (!line || line.type !== RESULT || line.requestId !== requestId || typeof line.ok !== "boolean") {
      this.log(
        "Ditto CLI returned no session start result",
        new Error(this.redact(outcome.stderr.trim().slice(-500), key) || `exit ${outcome.code}`),
      );
      return failure(
        requestId,
        "launch_failed",
        /unknown command/i.test(outcome.stderr)
          ? "This Ditto Desktop's CLI cannot start sessions yet. Update Ditto Desktop."
          : "Ditto Desktop could not start the session.",
      );
    }
    if (!line.ok) {
      const code = ERROR_CODES.has(line.error?.code) ? line.error.code : "launch_failed";
      const message =
        typeof line.error?.message === "string" && line.error.message
          ? this.redact(line.error.message, key).slice(0, 500)
          : "The session could not start.";
      return failure(requestId, code, message);
    }
    const sessionId = typeof line.sessionId === "string" && line.sessionId ? line.sessionId : null;
    this.record(frame, requestId, sessionId, line.pid);
    return { type: RESULT, requestId, ok: true, ...(sessionId ? { sessionId } : {}) };
  }

  record(frame, requestId, sessionId, pid) {
    const harness = this.inventory?.harnesses.find((entry) => entry.id === frame.harness);
    const project = this.inventory?.projects.find(
      (entry) => entry.name === frame.project || entry.path === frame.project,
    );
    this.sessions.set(requestId, {
      requestId,
      sessionId,
      pid: Number.isInteger(pid) && pid > 0 ? pid : null,
      harness: typeof frame.harness === "string" ? frame.harness : "",
      harnessName: typeof harness?.name === "string" ? harness.name : null,
      project: project?.name ?? (typeof frame.project === "string" ? frame.project : ""),
      model: typeof frame.model === "string" ? frame.model : null,
      inference:
        typeof frame.inference === "string" ? frame.inference : (this.inventory?.defaultInference ?? null),
      permissionMode: typeof frame.permissionMode === "string" ? frame.permissionMode : "default",
      title: typeof frame.title === "string" ? frame.title.slice(0, 200) : null,
      status: "running",
      startedAt: new Date(this.now()).toISOString(),
      endedAt: null,
    });
    const ended = [...this.sessions.values()].filter((session) => session.status === "ended");
    for (const session of ended) {
      if (this.sessions.size <= MAX_SESSIONS) break;
      this.sessions.delete(session.requestId);
    }
    this.ensurePolling();
    this.onChange();
  }

  alive(pid) {
    try {
      this.kill(pid, 0);
      return true;
    } catch (error) {
      return error?.code === "EPERM";
    }
  }

  ensurePolling() {
    if (this.pollTimer) return;
    this.pollTimer = this.timers.setInterval(() => this.poll(), this.pollMs);
    this.pollTimer?.unref?.();
  }

  /** Marks sessions whose process has exited. */
  poll() {
    let changed = false;
    let tracking = false;
    for (const session of this.sessions.values()) {
      if (session.status !== "running" && session.status !== "stopping") continue;
      if (!session.pid) continue;
      if (this.alive(session.pid)) {
        tracking = true;
        continue;
      }
      session.status = "ended";
      session.endedAt = new Date(this.now()).toISOString();
      changed = true;
    }
    if (!tracking) {
      this.timers.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (changed) this.onChange();
  }

  signal(pid, signal) {
    try {
      // heyditto starts each session detached, as its own process group, so
      // the harness and its tools stop with it.
      if (this.platform !== "win32") this.kill(-pid, signal);
      else this.kill(pid, signal);
    } catch (error) {
      if (error?.code !== "ESRCH") throw error;
    }
  }

  /** Stops one session started here. False when it is not running or not stoppable. */
  stop(requestId) {
    const session = this.sessions.get(requestId);
    if (!session || session.status !== "running" || !session.pid) return false;
    session.status = "stopping";
    const pid = session.pid;
    this.signal(pid, "SIGTERM");
    const timer = this.timers.setTimeout(() => {
      if (this.alive(pid)) this.signal(pid, "SIGKILL");
      this.poll();
    }, this.stopGraceMs);
    timer?.unref?.();
    this.onChange();
    return true;
  }

  /** Stops every session started here (quit, sign-out, account switch). */
  stopAll() {
    for (const session of this.sessions.values()) {
      try {
        this.stop(session.requestId);
      } catch (error) {
        this.log("Could not stop a coding session", error);
      }
    }
  }

  list() {
    return [...this.sessions.values()]
      .map(({ pid, ...session }) => ({ ...session, stoppable: session.status === "running" && Boolean(pid) }))
      .reverse();
  }

  status() {
    return {
      enabled: this.enabled(),
      cliAvailable: heyditto.cliAvailable(),
      cliVersion: heyditto.cliVersion(),
      inventoryState: this.enabled() ? this.inventoryState : "off",
      inventory: this.enabled() ? this.inventory : null,
      connected: Boolean(this.attachment),
      sessions: this.list(),
    };
  }

  close() {
    this.stopAll();
    this.closed = true;
    this.detach();
    this.timers.clearInterval(this.pollTimer);
    this.pollTimer = null;
  }
}

module.exports = { SessionStartHost, inventoryFingerprint };
