const childProcess = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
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
//
// The cloud chooses a session's permission mode, but this computer caps it:
// Desktop refuses a mode above the one the person allowed locally (by default
// sessions must ask before acting).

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
  // heyditto: a malformed frame, and a harness it reports but can't start yet.
  "invalid_request",
  "not_startable",
]);
// Fields of a session.start frame heyditto reads; anything else is dropped.
const CHAT_SESSION_PROJECT = "__ditto_chat__";
const SESSION_MODES = new Set(["chat", "coding"]);
const FRAME_FIELDS = [
  "type",
  "requestId",
  "harness",
  "project",
  "sessionMode",
  "model",
  "inference",
  "endpoint",
  "worktree",
  "permissionMode",
  "title",
  "attachToken",
];
const MAX_STDOUT = 4 * 1024 * 1024;
// Least to most permissive. Absent means "default": prompts surface to Ditto.
const PERMISSION_RANK = { default: 0, acceptEdits: 1, bypass: 2 };
// A value that would reach heyditto's argv must not read as a flag.
const ARGV_FIELDS = ["model", "endpoint", "worktree"];
const MAX_REQUESTS = 256;
const MAX_SESSIONS = 50;

function failure(requestId, code, message) {
  return { type: RESULT, requestId, ok: false, error: { code, message } };
}

/** Inventory JSON compared without its collection time. */
function inventoryFingerprint(inventory) {
  return inventory ? JSON.stringify(inventory.fleet ? inventory : { ...inventory, collectedAt: "" }) : null;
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

/**
 * The last `limit` characters of a stream. Small writes are coalesced into
 * blocks of up to 8 KiB, so even one-character chunks keep at most
 * limit / 8 KiB + 2 entries, with no copy of the whole tail per chunk; it is
 * joined once at the end.
 */
class OutputTail {
  constructor(limit) {
    this.limit = limit;
    this.blockSize = Math.min(8192, Math.max(1, limit));
    // Full blocks, oldest first, plus the block still being filled.
    this.chunks = [];
    this.current = "";
    this.length = 0;
  }

  push(chunk) {
    const text = String(chunk);
    if (!text) return;
    this.current += text;
    this.length += text.length;
    if (this.current.length >= this.blockSize) {
      this.chunks.push(this.current);
      this.current = "";
    }
    // Drop whole blocks that fall entirely outside the tail.
    while (this.chunks.length && this.length - this.chunks[0].length >= this.limit)
      this.length -= this.chunks.shift().length;
  }

  toString() {
    const text = this.chunks.join("") + this.current;
    return text.length > this.limit ? text.slice(-this.limit) : text;
  }
}

/**
 * Successful starts survive a Desktop restart, so a redelivered request id
 * never starts a second session. Refusals are not stored: the same request
 * may succeed once the person changes something.
 */
class StartStore {
  constructor(file) {
    this.file = file;
    this.entries = new Map();
    if (!file) return;
    try {
      const info = fs.lstatSync(file);
      if (info.isSymbolicLink() || !info.isFile()) return;
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      if (data?.v !== 1 || !Array.isArray(data.starts)) return;
      for (const entry of data.starts.slice(-MAX_REQUESTS))
        if (
          UUID.test(entry?.requestId) &&
          entry.result?.type === RESULT &&
          entry.result.requestId === entry.requestId &&
          entry.result.ok === true
        )
          this.entries.set(entry.requestId, entry.result);
    } catch {
      /* Missing or unreadable: start empty. */
    }
  }

  get(requestId) {
    return this.entries.get(requestId) ?? null;
  }

  add(requestId, result) {
    this.entries.set(requestId, result);
    while (this.entries.size > MAX_REQUESTS) this.entries.delete(this.entries.keys().next().value);
    if (!this.file) return;
    const dir = path.dirname(this.file);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      const existing = fs.lstatSync(this.file);
      if (existing.isSymbolicLink() || !existing.isFile())
        throw new Error("Refusing a non-file at the session start store path.");
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    const temp = `${this.file}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(
        temp,
        JSON.stringify({
          v: 1,
          starts: [...this.entries].map(([id, value]) => ({ requestId: id, result: value })),
        }),
        { mode: 0o600, flag: "wx" },
      );
      fs.renameSync(temp, this.file);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }
}

class SessionStartHost {
  constructor({
    isEnabled,
    projects = () => [],
    fleetGrant = () => null,
    // The most permissive mode the person allows here: default | acceptEdits | bypass.
    permissionCap = () => "default",
    // Where successful starts are remembered across restarts (null: memory only).
    stateFile = null,
    execPath = process.execPath,
    cliScript = heyditto.cliScript,
    env = process.env,
    platform = process.platform,
    spawn = childProcess.spawn,
    kill = (pid, signal) => process.kill(pid, signal),
    // Windows has no process groups: stop the session's whole process tree.
    // Asynchronous, so a slow taskkill never blocks Electron's main loop.
    taskkill = (args) =>
      new Promise((resolve, reject) =>
        childProcess.execFile(
          "taskkill",
          args,
          { windowsHide: true, timeout: 10_000 },
          (error) => (error ? reject(error) : resolve()),
        ),
      ),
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
    this.fleetGrant = fleetGrant;
    this.permissionCap = permissionCap;
    this.store = new StartStore(stateFile);
    this.taskkill = taskkill;
    this.launching = 0;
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
    this.refreshTimer = this.timers.setInterval(() => {
      if (this.fleetGrant() || this.now() - this.lastRefreshAt >= this.refreshMs) void this.refresh({ force: true });
    }, Math.min(this.refreshMs, 90_000));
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

  fleetArgs() {
    const grant = this.fleetGrant();
    return grant ? ["--fleet", grant.orgId + ":" + grant.workflowId + ":" + grant.projectPath] : [];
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
      const stdout = new OutputTail(MAX_STDOUT);
      const stderr = new OutputTail(8000);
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
        // Keep the tail: the result is the last line.
        stdout.push(chunk);
      });
      child.stderr.on("data", (chunk) => {
        stderr.push(chunk);
      });
      child.stdin.on("error", () => {});
      child.stdin.end(stdin ?? "");
      child.once("error", (error) => {
        this.timers.clearTimeout(timer);
        reject(error);
      });
      child.once("close", (code) => {
        this.timers.clearTimeout(timer);
        resolve({ code, stdout: stdout.toString(), stderr: stderr.toString() });
      });
    });
  }

  redact(text, ...secrets) {
    let value = String(text || "");
    for (const secret of secrets) {
      if (typeof secret === "string" && secret) {
        value = value.split(secret).join("[redacted]");
      }
    }
    return value;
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
    const grant = this.fleetGrant();
    let outcome;
    try {
      outcome = await this.runCli(["harnesses", "--json", ...this.projectArgs(), ...this.fleetArgs()], {
        key,
        hostId: this.attachment?.getHostId?.() || null,
      });
    } catch (error) {
      this.inventoryState = this.inventory ? "ready" : "unavailable";
      this.onChange();
      throw error;
    }
    if (!this.enabled()) return void this.refresh();
    if (grant !== this.fleetGrant() || key !== this.attachmentKey()) return;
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
    // Never advertise a previous account's grant while collecting the new inventory.
    if (this.inventory?.fleet) {
      delete this.inventory.fleet;
      this.fingerprint = inventoryFingerprint(this.inventory);
      this.sync();
    }
    return this.refresh({ force: true });
  }

  /** Sessions that hold a slot: running, stopping, or launching right now. */
  runningCount() {
    let count = this.launching;
    for (const session of this.sessions.values())
      if (session.status === "running" || session.status === "stopping") count++;
    return count;
  }

  allowedMode() {
    let cap;
    try {
      cap = this.permissionCap();
    } catch {
      cap = "default";
    }
    return Object.hasOwn(PERMISSION_RANK, cap) ? cap : "default";
  }

  /**
   * Answers one `session.start` frame with a `session.start.result` frame.
   * Repeated deliveries of a request id get the first answer, and a started
   * session's answer survives a restart. Returns null for a frame without a
   * valid request id (nothing to answer).
   */
  start(frame) {
    const requestId = frame && typeof frame.requestId === "string" ? frame.requestId : "";
    if (!UUID.test(requestId)) return Promise.resolve(null);
    const existing = this.requests.get(requestId);
    if (existing) return existing.result;
    const stored = this.store.get(requestId);
    if (stored) return Promise.resolve(stored);
    const entry = { settled: false, result: null };
    entry.result = this.launch(frame, requestId)
      .catch((error) => {
        this.log("Could not start a coding session", error);
        return failure(requestId, "launch_failed", "Ditto Desktop could not start the session.");
      })
      .then((result) => {
        entry.settled = true;
        if (result.ok) {
          try {
            this.store.add(requestId, result);
          } catch (error) {
            this.log("Could not remember a started coding session", error);
          }
        }
        this.trimRequests();
        return result;
      });
    this.requests.set(requestId, entry);
    this.trimRequests();
    return entry.result;
  }

  /** Forgets the oldest answered requests; one still launching is never evicted. */
  trimRequests() {
    for (const [id, entry] of this.requests) {
      if (this.requests.size <= MAX_REQUESTS) return;
      if (entry.settled) this.requests.delete(id);
    }
  }

  async launch(frame, requestId) {
    if (!this.enabled())
      return failure(requestId, "disabled", "Starting coding sessions is turned off on this computer.");
    const mode = frame.permissionMode === undefined ? "default" : frame.permissionMode;
    if (!Object.hasOwn(PERMISSION_RANK, mode))
      return failure(requestId, "invalid_request", "Unknown permission mode.");
    const cap = this.allowedMode();
    if (PERMISSION_RANK[mode] > PERMISSION_RANK[cap])
      return failure(
        requestId,
        "disabled",
        cap === "default"
          ? "This computer only lets Ditto start sessions that ask before acting. The person can change this in Ditto Desktop."
          : "This computer doesn't let Ditto start sessions that bypass permissions. The person can change this in Ditto Desktop.",
      );
    for (const field of ARGV_FIELDS)
      if (typeof frame[field] === "string" && frame[field].startsWith("-"))
        return failure(requestId, "invalid_request", `The ${field} must not start with "-".`);
    const rawSessionMode =
      frame.sessionMode === undefined
        ? frame.project === CHAT_SESSION_PROJECT || !frame.project
          ? "chat"
          : "coding"
        : frame.sessionMode;
    if (typeof rawSessionMode !== "string" || !SESSION_MODES.has(rawSessionMode))
      return failure(requestId, "invalid_request", "Unknown session mode.");
    const isChatSession = rawSessionMode === "chat" || frame.project === CHAT_SESSION_PROJECT;
    if (this.runningCount() >= this.maxRunning)
      return failure(
        requestId,
        "busy",
        `${this.maxRunning} coding sessions are already running on this computer.`,
      );
    const projectArgs = this.projectArgs();
    if (!isChatSession && !projectArgs.length)
      return failure(requestId, "unknown_project", "No project folder is chosen in Ditto Desktop.");
    const key = this.attachmentKey();
    const hostId = this.attachment?.getHostId?.() || null;
    if (!key || !hostId || !UUID.test(hostId))
      return failure(requestId, "disabled", "This computer is not connected to Ditto.");
    const forwarded = {};
    for (const field of FRAME_FIELDS) if (frame[field] !== undefined) forwarded[field] = frame[field];
    if (isChatSession) {
      forwarded.project = CHAT_SESSION_PROJECT;
      forwarded.sessionMode = "chat";
    }
    const fleet = frame.type === "session.fleet.start";
    const grant = this.fleetGrant();
    if (fleet || frame.fleet !== undefined) {
      if (!fleet || !grant || !frame.fleet || frame.fleet.orgId !== grant.orgId ||
          frame.fleet.workflowId !== grant.workflowId || frame.worktree !== true ||
          mode !== "default" || frame.inference !== "cliproxy" || frame.harness !== "codex" ||
          frame.endpoint !== undefined || frame.model !== undefined ||
          !this.inventory?.projects.some(p => p.git && p.name === frame.project && p.path === grant.projectPath))
        return failure(requestId, "disabled", "This fleet request has no matching local grant.");
      forwarded.fleet = { orgId: grant.orgId, workflowId: grant.workflowId };
    }
    forwarded.type = fleet ? "session.fleet.start" : "session.start";
    // Hold a slot while heyditto launches, so concurrent requests can't
    // overrun the cap before either one is recorded.
    this.launching++;
    try {
      const attachToken =
        typeof frame.attachToken === "string" && frame.attachToken ? frame.attachToken : null;
      const outcome = await this.runCli(["host", "start", ...projectArgs, ...(fleet ? this.fleetArgs() : [])], {
        key,
        hostId,
        stdin: JSON.stringify(forwarded),
      });
      const line = lastJsonLine(outcome.stdout);
      if (!line || line.type !== RESULT || line.requestId !== requestId || typeof line.ok !== "boolean") {
        this.log(
          "Ditto CLI returned no session start result",
          new Error(
            this.redact(outcome.stderr.trim().slice(-500), key, attachToken) ||
              `exit ${outcome.code}`,
          ),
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
            ? this.redact(line.error.message, key, attachToken).slice(0, 500)
            : "The session could not start.";
        return failure(requestId, code, message);
      }
      const sessionId = typeof line.sessionId === "string" && line.sessionId ? line.sessionId : null;
      this.record(frame, requestId, sessionId, line.pid);
      if (fleet && (!this.enabled() || this.fleetGrant() !== grant || key !== this.attachmentKey())) {
        this.stop(requestId);
        return failure(requestId, "disabled", "Fleet grant withdrawn during launch.");
      }
      return { type: RESULT, requestId, ok: true, ...(sessionId ? { sessionId } : {}) };
    } finally {
      this.launching--;
    }
  }

  record(frame, requestId, sessionId, pid) {
    const harness = this.inventory?.harnesses.find((entry) => entry.id === frame.harness);
    const isChatSession =
      frame.sessionMode === "chat" ||
      frame.project === CHAT_SESSION_PROJECT ||
      (frame.sessionMode === undefined && !frame.project);
    const project = isChatSession
      ? null
      : this.inventory?.projects.find(
          (entry) => entry.name === frame.project || entry.path === frame.project,
        );
    const tracked = Number.isInteger(pid) && pid > 0;
    this.sessions.set(requestId, {
      requestId,
      sessionId,
      pid: tracked ? pid : null,
      harness: typeof frame.harness === "string" ? frame.harness : "",
      harnessName: typeof harness?.name === "string" ? harness.name : null,
      project: isChatSession
        ? CHAT_SESSION_PROJECT
        : (project?.name ?? (typeof frame.project === "string" ? frame.project : "")),
      sessionMode: isChatSession ? "chat" : "coding",
      model: typeof frame.model === "string" ? frame.model : null,
      inference:
        typeof frame.inference === "string" ? frame.inference : (this.inventory?.defaultInference ?? null),
      permissionMode: typeof frame.permissionMode === "string" ? frame.permissionMode : "default",
      title: typeof frame.title === "string" ? frame.title.slice(0, 200) : null,
      // Without a pid Desktop can neither watch nor stop it, so it holds no
      // slot: "started" says only that heyditto launched it.
      status: tracked ? "running" : "started",
      startedAt: new Date(this.now()).toISOString(),
      endedAt: null,
    });
    const ended = [...this.sessions.values()].filter(
      (session) => session.status === "ended" || session.status === "started",
    );
    for (const session of ended) {
      if (this.sessions.size <= MAX_SESSIONS) break;
      this.sessions.delete(session.requestId);
    }
    this.ensurePolling();
    this.onChange();
  }

  /** Whether the session's process group (POSIX) or process (Windows) lives. */
  alive(pid) {
    try {
      // heyditto starts each session detached as its own process group; the
      // harness and its tools may outlive the group leader.
      this.kill(this.platform === "win32" ? pid : -pid, 0);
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

  /**
   * Signals the session's process group (POSIX, synchronous; throws on
   * failure) or its process tree (Windows; returns a promise).
   */
  signal(pid, signal) {
    const tolerate = (error) => {
      if (error?.code === "ESRCH" || !this.alive(pid)) return;
      throw error;
    };
    if (this.platform === "win32")
      return Promise.resolve()
        .then(() => this.taskkill(["/pid", String(pid), "/T", ...(signal === "SIGKILL" ? ["/F"] : [])]))
        .catch(tolerate);
    try {
      this.kill(-pid, signal);
    } catch (error) {
      tolerate(error);
    }
    return null;
  }

  /** Stops one session started here. False when it is not running or not stoppable. */
  stop(requestId) {
    const session = this.sessions.get(requestId);
    if (!session || session.status !== "running" || !session.pid) return false;
    const pid = session.pid;
    // A failed signal leaves the session running, so Stop can be tried again.
    const failed = (error) => {
      session.status = "running";
      this.log("Could not stop a coding session", error);
      this.onChange();
    };
    let pending;
    try {
      pending = this.signal(pid, "SIGTERM");
    } catch (error) {
      failed(error);
      return false;
    }
    session.status = "stopping";
    const timer = this.timers.setTimeout(() => {
      // A failed SIGTERM already put the session back to running; escalating
      // now would kill a session the person was told did not stop.
      if (session.status !== "stopping") return;
      let escalation = null;
      try {
        if (this.alive(pid)) escalation = this.signal(pid, "SIGKILL");
      } catch (error) {
        failed(error);
      }
      if (escalation) escalation.catch(failed).finally(() => this.poll());
      else this.poll();
    }, this.stopGraceMs);
    timer?.unref?.();
    // Windows: taskkill answers later. If it fails while the session lives,
    // cancel the escalation so Stop stays a retryable request.
    pending?.catch((error) => {
      this.timers.clearTimeout(timer);
      failed(error);
    });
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

module.exports = { OutputTail, SessionStartHost, inventoryFingerprint };
