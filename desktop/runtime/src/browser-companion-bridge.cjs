"use strict";

const { execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { ensureSafeProfileDir } = require("./browser-runtime.cjs");
const { CWS_DETAIL_BASE } = require("./browser-importer.cjs");
const {
  CONTROL_STATES,
  NATIVE_HOST_NAME,
  extensionOriginForId,
  isValidAllowedOrigin,
  isValidExtensionId,
  sanitizeStatePayload,
  validateExtensionToHostMessage,
  validateHostToExtensionMessage,
} = require("./browser-companion-protocol.cjs");

// Pinned Chrome Web Store ID for Ditto Companion once published under Omni Aura's
// CWS developer account (see docs/ditto-companion-chrome-web-store.md).
// Remains empty until CWS upload; developers/QA can configure a local unpacked ID
// via DITTO_COMPANION_EXTENSION_ID or the Local Browser drawer.
// TODO(DITTO-3656): When pinning PUBLISHED_COMPANION_EXTENSION_ID here, also
// tighten `frame-ancestors 'self' chrome-extension:` in firebase.json,
// firebase.v2.json, and public/_headers to
// `frame-ancestors 'self' chrome-extension://<PUBLISHED_COMPANION_EXTENSION_ID>`.
const PUBLISHED_COMPANION_EXTENSION_ID = "";

const COMPANION_DIRNAME = "companion";
const HOST_SCRIPT_FILENAME = "host-stdio.cjs";
const HOST_CONFIG_FILENAME = "companion-host-config.json";
const HOST_LAUNCHER_FILENAME =
  process.platform === "win32" ? "ditto-companion-host.cmd" : "ditto-companion-host.sh";
const PERSISTED_SETTINGS_FILENAME = "companion-settings.json";
const NATIVE_HOSTS_DIRNAME = "NativeMessagingHosts";
const NATIVE_MANIFEST_FILENAME = `${NATIVE_HOST_NAME}.json`;
const MAX_SOCKET_LINE_BYTES = 64 * 1024;
const MACOS_UNIX_SOCKET_MAX_BYTES = 96;

function shellQuoteSingle(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

function safeLstat(filePath) {
  try {
    return fs.lstatSync(filePath);
  } catch (err) {
    if (err?.code === "ENOENT") return null;
    throw err;
  }
}

const WINDOWS_NATIVE_MESSAGING_REG_KEYS = Object.freeze([
  `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`,
  `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`,
  `HKCU\\Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`,
  `HKCU\\Software\\Vivaldi\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`,
]);

function execReg(args, execFileImpl = execFile) {
  return new Promise((resolve) => {
    execFileImpl("reg.exe", args, { windowsHide: true, timeout: 5_000 }, (err) => {
      resolve(!err);
    });
  });
}

function queryRegDefaultValue(regKey, execFileImpl = execFile) {
  return new Promise((resolve) => {
    execFileImpl(
      "reg.exe",
      ["query", regKey, "/ve"],
      { windowsHide: true, timeout: 5_000 },
      (err, stdout = "") => {
        if (err) return resolve("");
        const match = String(stdout).match(/REG_SZ\s+([^\r\n]+)/i);
        resolve(match ? match[1].trim() : "");
      },
    );
  });
}

function writeFileAtomic(filePath, content, mode = 0o600) {
  const existing = safeLstat(filePath);
  if (existing && existing.isSymbolicLink()) {
    throw new Error(`Refusing to write symlinked path: ${filePath}`);
  }
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, content, { mode });
  try {
    fs.chmodSync(tmp, mode);
  } catch {
    // POSIX permissions ignored on Windows.
  }
  fs.renameSync(tmp, filePath);
}

function ensureSafeDirSync(dirPath) {
  const resolved = path.resolve(dirPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true, mode: 0o700 });
  const stat = safeLstat(resolved);
  if (stat) {
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error(`Refusing unsafe directory path: ${resolved}`);
    }
  } else {
    fs.mkdirSync(resolved, { mode: 0o700 });
  }
  try {
    fs.chmodSync(resolved, 0o700);
  } catch {
    // POSIX permissions ignored on Windows.
  }
  const realParent = fs.realpathSync(path.dirname(resolved));
  const realDir = fs.realpathSync(resolved);
  const expected = path.join(realParent, path.basename(resolved));
  const matches =
    process.platform === "win32"
      ? realDir.toLowerCase() === expected.toLowerCase()
      : realDir === expected;
  if (!matches) {
    throw new Error(`Refusing symlinked directory path: ${resolved}`);
  }
  return realDir;
}

function isWindowsNamedPipe(sockPath) {
  return typeof sockPath === "string" && sockPath.startsWith("\\\\.\\pipe\\");
}

function resolveSocketPath(companionDir, customSocketPath = "") {
  if (customSocketPath) return customSocketPath;
  if (process.platform === "win32") {
    const hash = crypto.createHash("sha256").update(companionDir).digest("hex").slice(0, 16);
    return `\\\\.\\pipe\\ditto-companion-${hash}`;
  }
  const preferred = path.join(companionDir, "c.sock");
  if (Buffer.byteLength(preferred, "utf8") <= MACOS_UNIX_SOCKET_MAX_BYTES) {
    return preferred;
  }
  const hash = crypto.createHash("sha256").update(companionDir).digest("hex").slice(0, 12);
  const shortDir = ensureSafeDirSync(path.join(os.tmpdir(), `ditto-cb-${hash}`));
  return path.join(shortDir, "c.sock");
}

/**
 * BrowserCompanionBridge manages the Ditto Companion Chrome extension integration
 * for Ditto Desktop (P4d, DITTO-3260):
 * - Profile-scoped Native Messaging host manifest under
 *   `<DittoProfileDir>/NativeMessagingHosts/ai.omniaura.ditto.companion.json`
 *   with `allowed_origins` strictly restricted to the extension's exact ID.
 * - Local `0600` Unix domain socket authenticated by a per-session random token.
 * - Strict state-and-control-only protocol: agent driving state, active tab indices,
 *   Take over / Hand back (routed to P3 backend control endpoints through Desktop),
 *   and STOP (routed to Mac-local non-overridable kill switch).
 * - Never carries cookies, page HTML/text, browsing URLs, or credentials.
 */
class BrowserCompanionBridge {
  constructor({
    runtime,
    importer = null,
    driver = null,
    localPolicy = null,
    userDataDir,
    onControlAction = null,
    onLocalStop = null,
    onChange = () => {},
    logError = () => {},
    execPath = process.execPath,
    isElectron = Boolean(process.versions?.electron),
    hostScriptSourcePath = path.join(__dirname, "browser-companion-host-stdio.cjs"),
    publishedExtensionId = PUBLISHED_COMPANION_EXTENSION_ID,
    envExtensionId = process.env.DITTO_COMPANION_EXTENSION_ID || "",
    socketPath = "",
    isRevoked = () => false,
    now = () => new Date(),
    platform = process.platform,
    execFile: execFileImpl = execFile,
  } = {}) {
    if (!runtime) {
      throw new Error("BrowserCompanionBridge requires a BrowserRuntime instance.");
    }
    if (!userDataDir) {
      throw new Error("BrowserCompanionBridge requires userDataDir.");
    }
    this.runtime = runtime;
    this.importer = importer;
    this.driver = driver;
    this.localPolicy = localPolicy;
    this.userDataDir = path.resolve(userDataDir);
    this.onControlAction = typeof onControlAction === "function" ? onControlAction : null;
    this.onLocalStop = typeof onLocalStop === "function" ? onLocalStop : null;
    this.onChange = typeof onChange === "function" ? onChange : () => {};
    this.logError = typeof logError === "function" ? logError : () => {};
    this.execPath = execPath;
    this.isElectron = Boolean(isElectron);
    this.hostScriptSourcePath = hostScriptSourcePath;
    this.publishedExtensionId = isValidExtensionId(publishedExtensionId)
      ? publishedExtensionId.trim()
      : "";
    this.envExtensionId = isValidExtensionId(envExtensionId) ? envExtensionId.trim() : "";
    this.customSocketPath = socketPath;
    this.isRevoked = typeof isRevoked === "function" ? isRevoked : () => false;
    this.now = typeof now === "function" ? now : () => new Date();
    this._platform = platform;
    this._execFile = typeof execFileImpl === "function" ? execFileImpl : execFile;

    this.companionDir = path.join(this.userDataDir, COMPANION_DIRNAME);
    this.settingsPath = path.join(this.companionDir, PERSISTED_SETTINGS_FILENAME);
    this.bridgeToken = crypto.randomBytes(32).toString("hex");
    this.socketPath = "";
    this.server = null;
    this._socketStartPromise = null;
    this._profileCache = null;
    this.clients = new Set();
    this.closed = false;

    this.controlState = "agent";
    this.agentDriving = false;
    this.activeTabIndices = [];
    this.taskLabel = "";
    this.relayConnected = false;
    this.computerId = "";
    this.customExtensionId = this._loadPersistedExtensionId();
    this.registeredOrigin = "";
    this._wasLocalStopped = Boolean(this.localPolicy?.status?.().localStopped);
    this._hardLocalStopped = false;
  }

  _loadPersistedExtensionId() {
    try {
      const stat = safeLstat(this.settingsPath);
      if (!stat || stat.isSymbolicLink() || !stat.isFile() || stat.size > 4096) return "";
      const parsed = JSON.parse(fs.readFileSync(this.settingsPath, "utf8"));
      return isValidExtensionId(parsed?.extensionId) ? parsed.extensionId.trim() : "";
    } catch {
      return "";
    }
  }

  _savePersistedExtensionId(extensionId) {
    const dir = ensureSafeDirSync(this.companionDir);
    const settingsFile = path.join(dir, PERSISTED_SETTINGS_FILENAME);
    writeFileAtomic(
      settingsFile,
      `${JSON.stringify({ extensionId: extensionId || "" }, null, 2)}\n`,
      0o600,
    );
  }

  resolveExtensionId(overrideId = "") {
    if (overrideId && typeof overrideId === "string" && overrideId.trim()) {
      const clean = overrideId.trim();
      if (!isValidExtensionId(clean)) {
        const err = new Error(
          "Invalid Chrome extension ID. Expected 32 lowercase characters (a-p).",
        );
        err.code = "invalid_extension_id";
        throw err;
      }
      return { id: clean, source: "custom" };
    }
    if (this.publishedExtensionId) {
      return { id: this.publishedExtensionId, source: "published" };
    }
    if (this.envExtensionId) {
      return { id: this.envExtensionId, source: "env" };
    }
    if (this.customExtensionId) {
      return { id: this.customExtensionId, source: "custom" };
    }
    return { id: "", source: "unconfigured" };
  }

  getNativeManifestPath() {
    return path.join(
      this.runtime.getProfileDir(),
      NATIVE_HOSTS_DIRNAME,
      NATIVE_MANIFEST_FILENAME,
    );
  }

  getLauncherPath() {
    return path.join(this.companionDir, HOST_LAUNCHER_FILENAME);
  }

  getHostConfigPath() {
    return path.join(this.companionDir, HOST_CONFIG_FILENAME);
  }

  _inspectNativeManifest(expectedExtensionId) {
    const manifestPath = this.getNativeManifestPath();
    try {
      const stat = safeLstat(manifestPath);
      if (!stat || stat.isSymbolicLink() || !stat.isFile() || stat.size > 16 * 1024) {
        return { registered: false, allowedOrigins: [], launcherPath: "" };
      }
      const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      if (
        !parsed ||
        parsed.name !== NATIVE_HOST_NAME ||
        parsed.type !== "stdio" ||
        typeof parsed.path !== "string" ||
        !parsed.path ||
        !Array.isArray(parsed.allowed_origins) ||
        parsed.allowed_origins.length === 0
      ) {
        return { registered: false, allowedOrigins: [], launcherPath: "" };
      }
      const origins = parsed.allowed_origins.filter((o) => isValidAllowedOrigin(o));
      if (origins.length !== parsed.allowed_origins.length) {
        return { registered: false, allowedOrigins: [], launcherPath: "" };
      }
      const launcherStat = safeLstat(parsed.path);
      if (!launcherStat || launcherStat.isSymbolicLink() || !launcherStat.isFile()) {
        return { registered: false, allowedOrigins: origins, launcherPath: parsed.path };
      }
      if (expectedExtensionId) {
        const expectedOrigin = extensionOriginForId(expectedExtensionId);
        const exactMatch = origins.length === 1 && origins[0] === expectedOrigin;
        return {
          registered: exactMatch,
          allowedOrigins: origins,
          launcherPath: parsed.path,
        };
      }
      return { registered: true, allowedOrigins: origins, launcherPath: parsed.path };
    } catch {
      return { registered: false, allowedOrigins: [], launcherPath: "" };
    }
  }

  buildStateSnapshot() {
    const policyStatus = this.localPolicy?.status?.() || {};
    const localStopped = policyStatus.localStopped === true || this._hardLocalStopped === true;
    return sanitizeStatePayload({
      desktopOnline: !this.closed,
      relayConnected: this.relayConnected,
      browserRunning: Boolean(this.runtime.isRunning?.()),
      browserControlEnabled: policyStatus.browserControlEnabled === true,
      controlState: localStopped ? "paused" : this.controlState,
      agentDriving: !localStopped && this.controlState === "agent" && this.agentDriving,
      localStopped,
      localStoppedReason: policyStatus.localStoppedReason || "",
      activeTabIndices: localStopped ? [] : this.activeTabIndices,
      taskLabel: localStopped ? "" : this.taskLabel,
      computerId: this.computerId,
      updatedAt: this.now().toISOString(),
    });
  }

  _invalidateProfileCache() {
    this._profileCache = null;
  }

  _readProfileInstallState(resolvedId, { useCache = false } = {}) {
    const nowMs = this.now().getTime();
    if (
      useCache &&
      this._profileCache &&
      this._profileCache.extensionId === resolvedId &&
      nowMs - this._profileCache.checkedAtMs < 5_000
    ) {
      return this._profileCache;
    }
    const manifestInfo = this._inspectNativeManifest(resolvedId);
    const installed =
      resolvedId && this.importer && typeof this.importer.isExtensionInstalled === "function"
        ? Boolean(this.importer.isExtensionInstalled(resolvedId))
        : false;
    this._profileCache = {
      extensionId: resolvedId,
      manifestInfo,
      installed,
      checkedAtMs: nowMs,
    };
    return this._profileCache;
  }

  status({ useCache = false } = {}) {
    const resolved = this.resolveExtensionId();
    const { manifestInfo, installed } = this._readProfileInstallState(resolved.id, { useCache });
    const stateSnapshot = this.buildStateSnapshot();
    let authenticatedClients = 0;
    for (const c of this.clients) {
      if (c.authenticated && !c.socket.destroyed) authenticatedClients += 1;
    }
    return {
      hostName: NATIVE_HOST_NAME,
      extensionId: resolved.id,
      extensionIdSource: resolved.source,
      publicationPending: !this.publishedExtensionId,
      installed,
      nativeHostRegistered: manifestInfo.registered,
      nativeHostManifestPath: this.getNativeManifestPath(),
      allowedOrigins: manifestInfo.allowedOrigins,
      bridgeListening: Boolean(this.server?.listening),
      bridgeConnected: authenticatedClients > 0,
      connectedClients: authenticatedClients,
      storeUrl: resolved.id ? `${CWS_DETAIL_BASE}${resolved.id}` : "",
      controlState: stateSnapshot.controlState,
      agentDriving: stateSnapshot.agentDriving,
      localStopped: stateSnapshot.localStopped,
      browserControlEnabled: stateSnapshot.browserControlEnabled,
    };
  }

  _emitChange({ useCache = false } = {}) {
    try {
      this.onChange(this.status({ useCache }));
    } catch (err) {
      this.logError("BrowserCompanionBridge onChange callback failed", err);
    }
  }

  _broadcastState() {
    const frame = validateHostToExtensionMessage({
      type: "state.snapshot",
      state: this.buildStateSnapshot(),
    });
    const line = `${JSON.stringify(frame)}\n`;
    for (const client of this.clients) {
      if (!client.authenticated || client.socket.destroyed) continue;
      try {
        client.socket.write(line);
      } catch {
        // Ignore broken pipes; close handler cleans up.
      }
    }
  }

  _recordAudit(action, outcome, extra = {}, code = "") {
    if (!this.localPolicy || typeof this.localPolicy.appendLog !== "function") return;
    try {
      this.localPolicy.appendLog({
        toolName: action,
        decision: outcome === "blocked" ? "refused_locally" : "granted",
        outcome,
        ...(code ? { code } : {}),
        args: extra,
      });
    } catch {
      // Audit logging errors must never break user controls.
    }
  }

  async _ensureSocketServer() {
    if (this.closed) {
      throw new Error("Companion bridge is closed.");
    }
    if (this.server && this.server.listening) {
      return this.socketPath;
    }
    if (this._socketStartPromise) {
      return this._socketStartPromise;
    }
    const startPromise = (async () => {
      const dir = ensureSafeDirSync(this.companionDir);
      const sockPath = resolveSocketPath(dir, this.customSocketPath);

      if (process.platform !== "win32" && !isWindowsNamedPipe(sockPath)) {
        const existing = safeLstat(sockPath);
        if (existing) {
          if (existing.isSymbolicLink()) {
            throw new Error(`Refusing symlinked companion socket path: ${sockPath}`);
          }
          fs.rmSync(sockPath, { force: true });
        }
      }

      const server = net.createServer((socket) => this._handleSocketConnection(socket));
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(sockPath, () => {
          server.removeListener("error", reject);
          resolve();
        });
      });

      if (this.closed) {
        await new Promise((resolve) => {
          try {
            server.close(() => resolve());
          } catch {
            resolve();
          }
        });
        if (process.platform !== "win32" && !isWindowsNamedPipe(sockPath)) {
          await fsp.rm(sockPath, { force: true }).catch(() => {});
        }
        throw new Error("Companion bridge was closed during socket startup.");
      }

      if (process.platform !== "win32" && !isWindowsNamedPipe(sockPath)) {
        try {
          fs.chmodSync(sockPath, 0o600);
        } catch {
          // Ignore if platform rejects chmod on sockets.
        }
      }

      this.socketPath = sockPath;
      this.server = server;
      return sockPath;
    })();
    this._socketStartPromise = startPromise;
    try {
      return await startPromise;
    } finally {
      if (this._socketStartPromise === startPromise) {
        this._socketStartPromise = null;
      }
    }
  }

  _handleSocketConnection(socket) {
    const client = {
      socket,
      authenticated: false,
      origin: "",
      buffer: "",
      lineTail: Promise.resolve(),
    };
    this.clients.add(client);

    const authTimer = setTimeout(() => {
      if (!client.authenticated && !socket.destroyed) {
        socket.destroy();
      }
    }, 5_000);
    authTimer.unref?.();

    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      client.buffer += chunk;
      if (Buffer.byteLength(client.buffer, "utf8") > MAX_SOCKET_LINE_BYTES * 2) {
        socket.destroy();
        return;
      }
      let nl = client.buffer.indexOf("\n");
      while (nl !== -1) {
        const line = client.buffer.slice(0, nl).trim();
        client.buffer = client.buffer.slice(nl + 1);
        if (line) {
          client.lineTail = client.lineTail
            .then(() => this._handleClientLine(client, line))
            .catch((err) => {
              this.logError("Companion bridge line handler failed", err);
              if (!client.socket.destroyed) {
                client.socket.destroy();
              }
            });
        }
        nl = client.buffer.indexOf("\n");
      }
    });

    const cleanup = () => {
      clearTimeout(authTimer);
      const wasAuthed = client.authenticated;
      this.clients.delete(client);
      if (wasAuthed) {
        this._emitChange();
      }
    };
    socket.on("close", cleanup);
    socket.on("error", cleanup);
  }

  _sendToClient(client, msg) {
    if (client.socket.destroyed) return;
    try {
      const validated = validateHostToExtensionMessage(msg);
      client.socket.write(`${JSON.stringify(validated)}\n`);
    } catch (err) {
      this.logError("Refused invalid outbound companion bridge message", err);
    }
  }

  async _handleClientLine(client, line) {
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      client.socket.destroy();
      return;
    }

    if (!client.authenticated) {
      const providedBuf =
        parsed && typeof parsed.token === "string" ? Buffer.from(parsed.token, "utf8") : null;
      const expectedBuf = Buffer.from(this.bridgeToken, "utf8");
      if (
        !parsed ||
        parsed.type !== "bridge.auth" ||
        !providedBuf ||
        providedBuf.length !== expectedBuf.length
      ) {
        client.socket.write(
          `${JSON.stringify({ type: "bridge.error", code: "unauthorized", error: "Invalid bridge auth." })}\n`,
        );
        client.socket.destroy();
        return;
      }
      const tokenMatches = crypto.timingSafeEqual(providedBuf, expectedBuf);
      const origin = typeof parsed.origin === "string" ? parsed.origin.trim() : "";
      const originMatches =
        !this.registeredOrigin || (isValidAllowedOrigin(origin) && origin === this.registeredOrigin);
      if (!tokenMatches || !originMatches) {
        client.socket.write(
          `${JSON.stringify({
            type: "bridge.error",
            code: "origin_forbidden",
            error: "Companion bridge authentication failed.",
          })}\n`,
        );
        client.socket.destroy();
        return;
      }
      client.authenticated = true;
      client.origin = origin;
      client.socket.write(`${JSON.stringify({ type: "bridge.ready" })}\n`);
      this._sendToClient(client, {
        type: "state.snapshot",
        state: this.buildStateSnapshot(),
      });
      this._emitChange();
      return;
    }

    let message;
    try {
      message = validateExtensionToHostMessage(parsed);
    } catch (err) {
      this._sendToClient(client, {
        type: "error",
        ...(typeof parsed?.id === "string" ? { id: parsed.id } : {}),
        code: "disallowed_payload",
        error: err instanceof Error ? err.message : "Disallowed payload.",
      });
      return;
    }

    if (message.type === "ping") {
      this._sendToClient(client, { type: "pong", id: message.id, ts: this.now().getTime() });
      return;
    }
    if (message.type === "state.get") {
      this._sendToClient(client, {
        type: "state.snapshot",
        state: this.buildStateSnapshot(),
      });
      return;
    }
    if (message.type === "control.take_over") {
      const result = await this.handleTakeOver({ reason: message.reason || "companion_take_over" });
      this._sendToClient(client, {
        type: "control.result",
        id: message.id,
        action: "take_over",
        ...result,
      });
      return;
    }
    if (message.type === "control.hand_back") {
      const result = await this.handleHandBack({ note: message.note || "" });
      this._sendToClient(client, {
        type: "control.result",
        id: message.id,
        action: "hand_back",
        ...result,
      });
      return;
    }
    if (message.type === "control.stop") {
      const result = await this.handleStop({ reason: message.reason || "companion_stop" });
      this._sendToClient(client, {
        type: "control.result",
        id: message.id,
        action: "stop",
        ...result,
      });
    }
  }

  async handleTakeOver({ reason = "companion_take_over" } = {}) {
    if (this.isRevoked()) {
      this._recordAudit(
        "local_browser_companion_take_over",
        "blocked",
        { reason: "device_revoked" },
        "device_revoked",
      );
      return {
        ok: false,
        code: "device_revoked",
        localStopped: true,
        controlState: "paused",
        error: "Cannot change browser control while this device is being revoked.",
      };
    }
    if (this.localPolicy?.status?.().localStopped || this._hardLocalStopped) {
      return {
        ok: false,
        code: "local_stopped",
        localStopped: true,
        controlState: "paused",
        error: "Local computer control is already stopped on this Mac.",
      };
    }

    // Pause local agent browser calls immediately without killing Chrome's window/CDP pipe.
    this.driver?.setHumanControl?.(true);
    this.controlState = "human";
    this.agentDriving = false;

    let localOnly = false;
    if (this.onControlAction) {
      try {
        const res = await this.onControlAction("take-over", { reason });
        if (res && res.ok === false && res.code !== "relay_disconnected") {
          // Keep human takeover active locally even if backend reported conflict/error.
          localOnly = true;
        } else if (res?.localOnly) {
          localOnly = true;
        }
      } catch (err) {
        this.logError("Companion take-over control endpoint call failed", err);
        localOnly = true;
      }
    } else {
      localOnly = true;
    }

    const currentSnapshot = this.buildStateSnapshot();
    this._recordAudit("local_browser_companion_take_over", "succeeded", {
      localOnly,
      controlState: currentSnapshot.controlState,
    });
    this._broadcastState();
    this._emitChange();

    return {
      ok: true,
      controlState: currentSnapshot.controlState,
      localStopped: currentSnapshot.localStopped,
      ...(localOnly ? { localOnly: true } : {}),
    };
  }

  async handleHandBack({ note = "" } = {}) {
    if (this.isRevoked()) {
      this._recordAudit(
        "local_browser_companion_hand_back",
        "blocked",
        { reason: "device_revoked" },
        "device_revoked",
      );
      return {
        ok: false,
        code: "device_revoked",
        localStopped: true,
        controlState: "paused",
        error: "Cannot hand control back while this device is being revoked.",
      };
    }
    // Non-overridable Mac-local STOP invariant: extension hand-back MUST NOT resume a local STOP.
    if (this.localPolicy?.status?.().localStopped || this._hardLocalStopped) {
      this._recordAudit(
        "local_browser_companion_hand_back",
        "blocked",
        { reason: "local_stopped" },
        "local_stopped",
      );
      return {
        ok: false,
        code: "local_stopped",
        localStopped: true,
        controlState: "paused",
        error: "Local computer control is stopped on this Mac. Resume it in Ditto Desktop first.",
      };
    }

    let localOnly = false;
    let resolvedState = "agent";
    if (this.onControlAction) {
      try {
        const res = await this.onControlAction("hand-back", { note });
        if (res && res.code === "superseded") {
          const snap = this.buildStateSnapshot();
          return {
            ok: true,
            controlState: snap.controlState,
            localStopped: snap.localStopped,
          };
        }
        if (res && res.ok === false && res.code !== "relay_disconnected") {
          return {
            ok: false,
            code: res.code || "hand_back_failed",
            controlState: this.controlState,
            localStopped: false,
            error: res.error || "Could not hand control back to the agent.",
          };
        }
        if (res?.localOnly || res?.code === "relay_disconnected") localOnly = true;
        if (res && CONTROL_STATES.has(res.state)) {
          resolvedState = res.state;
        }
      } catch (err) {
        this.logError("Companion hand-back control endpoint call failed", err);
        return {
          ok: false,
          code: "hand_back_failed",
          controlState: this.controlState,
          localStopped: false,
          error: err instanceof Error ? err.message : "Could not hand control back.",
        };
      }
    } else {
      localOnly = true;
    }

    // Re-check local STOP after awaiting the control call.
    if (this.localPolicy?.status?.().localStopped || this._hardLocalStopped) {
      return {
        ok: false,
        code: "local_stopped",
        localStopped: true,
        controlState: "paused",
        error: "Local computer control is stopped on this Mac. Resume it in Ditto Desktop first.",
      };
    }

    // Only lift the local human-control gate when the resolved state is actually "agent";
    // if the backend kept the computer "paused" (e.g. after local input), stay paused.
    this.driver?.setHumanControl?.(resolvedState !== "agent");
    this.controlState = resolvedState;
    if (resolvedState !== "agent") {
      this.agentDriving = false;
    }
    this._recordAudit("local_browser_companion_hand_back", "succeeded", {
      localOnly,
      controlState: this.controlState,
    });
    this._broadcastState();
    this._emitChange();

    return {
      ok: true,
      controlState: resolvedState,
      localStopped: false,
      ...(localOnly ? { localOnly: true } : {}),
    };
  }

  async handleStop({ reason = "companion_stop" } = {}) {
    this.agentDriving = false;
    this.activeTabIndices = [];
    this.taskLabel = "";
    this.controlState = "paused";
    this._wasLocalStopped = true;
    this._hardLocalStopped = true;
    this.driver?.setHumanControl?.(true);

    let stopPersisted = false;
    let stopError = "";
    if (this.onLocalStop) {
      try {
        await this.onLocalStop(reason);
        stopPersisted = true;
      } catch (err) {
        stopError = err instanceof Error ? err.message : String(err);
        this.logError("Companion STOP kill switch failed", err);
        // Fail closed locally via localPolicy even if external callback threw.
        try {
          if (this.localPolicy && typeof this.localPolicy.stop === "function") {
            this.localPolicy.stop(reason);
            stopPersisted = true;
          }
        } catch (fallbackErr) {
          stopError =
            fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
          this.logError("Companion STOP fallback policy.stop failed", fallbackErr);
        }
      }
    } else {
      try {
        if (this.localPolicy && typeof this.localPolicy.stop === "function") {
          this.localPolicy.stop(reason);
        }
        stopPersisted = true;
      } catch (fallbackErr) {
        stopError =
          fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
        this.logError("Companion STOP localPolicy.stop failed", fallbackErr);
      }
      await this.driver?.stopAutomation?.(reason).catch(() => {});
    }

    if (stopPersisted && this.localPolicy?.status?.().localStopped === true) {
      this._hardLocalStopped = false;
    }

    this._recordAudit(
      "local_browser_companion_stop",
      stopPersisted ? "succeeded" : "failed",
      { localStopped: true },
      stopPersisted ? "" : "stop_failed",
    );
    this._broadcastState();
    this._emitChange();

    if (!stopPersisted) {
      return {
        ok: false,
        code: "stop_failed",
        controlState: "paused",
        localStopped: true,
        error: stopError || "Failed to persist Mac-local STOP; local control remains latched off.",
      };
    }

    return {
      ok: true,
      controlState: "paused",
      localStopped: true,
    };
  }

  /**
   * Registers the Native Messaging host manifest strictly inside Ditto's isolated
   * profile directory (`<profileDir>/NativeMessagingHosts/ai.omniaura.ditto.companion.json`)
   * with `allowed_origins` restricted to the exact extension ID, and starts the
   * local authenticated Unix socket bridge.
   */
  async registerNativeHost(extensionIdOverride = "") {
    if (this.closed) {
      const err = new Error("Companion bridge is closed.");
      err.code = "closed";
      throw err;
    }
    const resolved = this.resolveExtensionId(extensionIdOverride);
    if (!resolved.id) {
      const err = new Error(
        "Ditto Companion extension ID is not configured yet. Provide an unpacked 32-character extension ID or wait for Chrome Web Store publication.",
      );
      err.code = "extension_id_unconfigured";
      throw err;
    }

    const allowedOrigin = extensionOriginForId(resolved.id);
    if (extensionIdOverride && resolved.source === "custom") {
      this.customExtensionId = resolved.id;
      this._savePersistedExtensionId(resolved.id);
    }

    const safeProfileDir = await ensureSafeProfileDir(this.runtime.getProfileDir());
    const nativeHostsDir = ensureSafeDirSync(path.join(safeProfileDir, NATIVE_HOSTS_DIRNAME));
    const companionDir = ensureSafeDirSync(this.companionDir);

    const sockPath = await this._ensureSocketServer();
    this.registeredOrigin = allowedOrigin;

    // Copy standalone stdio host script into userDataDir/companion so it runs
    // cleanly outside app.asar on packaged macOS builds.
    const hostScriptDest = path.join(companionDir, HOST_SCRIPT_FILENAME);
    const scriptSource = fs.readFileSync(this.hostScriptSourcePath, "utf8");
    writeFileAtomic(hostScriptDest, scriptSource, 0o600);

    const hostConfigPath = path.join(companionDir, HOST_CONFIG_FILENAME);
    writeFileAtomic(
      hostConfigPath,
      `${JSON.stringify(
        {
          socketPath: sockPath,
          token: this.bridgeToken,
          allowedOrigins: [allowedOrigin],
        },
        null,
        2,
      )}\n`,
      0o600,
    );

    const launcherPath = path.join(companionDir, HOST_LAUNCHER_FILENAME);
    if (process.platform === "win32") {
      const escapeCmd = (v) => String(v).replaceAll("%", "%%");
      const lines = [
        "@echo off",
        "setlocal",
        ...(this.isElectron ? ["set ELECTRON_RUN_AS_NODE=1"] : []),
        `set "DITTO_COMPANION_CONFIG=${escapeCmd(hostConfigPath)}"`,
        `"${escapeCmd(this.execPath)}" "${escapeCmd(hostScriptDest)}" %*`,
      ];
      writeFileAtomic(launcherPath, `${lines.join("\r\n")}\r\n`, 0o700);
    } else {
      const envPrefix = this.isElectron ? "ELECTRON_RUN_AS_NODE=1 " : "";
      const launcherContent = [
        "#!/bin/sh",
        `export DITTO_COMPANION_CONFIG=${shellQuoteSingle(hostConfigPath)}`,
        `exec ${envPrefix}${shellQuoteSingle(this.execPath)} ${shellQuoteSingle(hostScriptDest)} "$@"`,
        "",
      ].join("\n");
      writeFileAtomic(launcherPath, launcherContent, 0o700);
    }

    const manifestPath = path.join(nativeHostsDir, NATIVE_MANIFEST_FILENAME);
    const manifest = {
      name: NATIVE_HOST_NAME,
      description:
        "Ditto Companion native messaging host (agent state and takeover control only)",
      path: launcherPath,
      type: "stdio",
      allowed_origins: [allowedOrigin],
    };
    writeFileAtomic(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 0o600);

    // On Windows, Chromium browsers look up Native Messaging hosts via HKCU Registry keys.
    if (this._platform === "win32") {
      const regResults = await Promise.all(
        WINDOWS_NATIVE_MESSAGING_REG_KEYS.map((regKey) =>
          execReg(
            ["add", regKey, "/ve", "/t", "REG_SZ", "/d", manifestPath, "/f"],
            this._execFile,
          ),
        ),
      );
      if (regResults.some((ok) => !ok)) {
        const err = new Error(
          "Could not write Windows Native Messaging registry keys.",
        );
        err.code = "registry_register_failed";
        throw err;
      }
    }

    this.runtime.registerExtensionBridge?.(this);
    this._invalidateProfileCache();
    this._recordAudit("local_browser_companion_register", "succeeded", {
      extensionId: resolved.id,
      source: resolved.source,
    });
    this._emitChange();
    return this.status();
  }

  /**
   * Unregisters the profile-scoped Native Messaging host manifest, disconnects
   * active companion clients, closes the Unix socket, and removes launcher files.
   */
  async unregisterNativeHost({ clearCustomExtensionId = false } = {}) {
    const manifestPath = this.getNativeManifestPath();
    let registeredManifestPath = manifestPath;
    try {
      // Registration stores fs.promises.realpath, which is the native call.
      // The JavaScript realpath keeps Windows 8.3 short names, so a profile
      // under RUNNER~1 would never match the long path written to HKCU.
      registeredManifestPath = path.join(
        fs.realpathSync.native(this.runtime.getProfileDir()),
        NATIVE_HOSTS_DIRNAME,
        NATIVE_MANIFEST_FILENAME,
      );
    } catch {
      // Keep the unresolved path if the profile directory is unavailable.
    }
    const manifestStat = safeLstat(manifestPath);
    if (manifestStat && !manifestStat.isSymbolicLink()) {
      await fsp.rm(manifestPath, { force: true }).catch(() => {});
    }
    if (this._platform === "win32") {
      const ownedPaths = new Set([
        manifestPath.toLowerCase(),
        registeredManifestPath.toLowerCase(),
      ]);
      await Promise.all(
        WINDOWS_NATIVE_MESSAGING_REG_KEYS.map(async (regKey) => {
          const current = await queryRegDefaultValue(regKey, this._execFile);
          if (!current || !ownedPaths.has(current.toLowerCase())) {
            return;
          }
          await execReg(["delete", regKey, "/f"], this._execFile);
        }),
      );
    }

    await this._closeSocketServer();
    this.registeredOrigin = "";

    for (const file of [
      path.join(this.companionDir, HOST_LAUNCHER_FILENAME),
      path.join(this.companionDir, HOST_CONFIG_FILENAME),
      path.join(this.companionDir, HOST_SCRIPT_FILENAME),
    ]) {
      const st = safeLstat(file);
      if (st && !st.isSymbolicLink()) {
        await fsp.rm(file, { force: true }).catch(() => {});
      }
    }

    if (clearCustomExtensionId) {
      this.customExtensionId = "";
      const st = safeLstat(this.settingsPath);
      if (st && !st.isSymbolicLink()) {
        await fsp.rm(this.settingsPath, { force: true }).catch(() => {});
      }
    }

    this.runtime.registerExtensionBridge?.(null);
    this._invalidateProfileCache();
    this._recordAudit("local_browser_companion_unregister", "succeeded", {
      clearedCustomId: clearCustomExtensionId,
    });
    this._emitChange();
    return this.status();
  }

  /**
   * Starts the Unix socket bridge automatically on Desktop boot if a valid
   * Native Messaging host manifest is already registered in Ditto's profile.
   */
  async startIfRegistered() {
    const resolved = this.resolveExtensionId();
    if (!resolved.id) return this.status();
    const info = this._inspectNativeManifest(resolved.id);
    if (!info.registered) return this.status();
    return this.registerNativeHost(resolved.source === "custom" ? resolved.id : "");
  }

  async openInstallPage(extensionIdOverride = "") {
    const resolved = this.resolveExtensionId(extensionIdOverride);
    if (!resolved.id) {
      const err = new Error(
        "Ditto Companion is not published on the Chrome Web Store yet.",
      );
      err.code = "extension_id_unconfigured";
      throw err;
    }
    if (!this.importer || typeof this.importer.openExtensionInstallPage !== "function") {
      const err = new Error("Browser importer is not available to open the Chrome Web Store.");
      err.code = "importer_unavailable";
      throw err;
    }
    // Ensure native messaging host is registered before opening the install page
    // so the extension connects immediately after installation.
    await this.registerNativeHost(extensionIdOverride).catch((err) => {
      this.logError("Could not pre-register companion native host before install", err);
    });
    return this.importer.openExtensionInstallPage(resolved.id);
  }

  updateDriverActivity({ driving, activeTabIndices, taskLabel } = {}) {
    if (typeof driving === "boolean") this.agentDriving = driving;
    if (Array.isArray(activeTabIndices)) {
      this.activeTabIndices = activeTabIndices
        .filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < 1000)
        .slice(0, 32);
    }
    if (typeof taskLabel === "string") {
      this.taskLabel = taskLabel.replace(/[\r\n\0]+/g, " ").trim().slice(0, 48);
    }
    this._broadcastState();
    this._emitChange({ useCache: true });
  }

  updateControlState(nextState) {
    if (!CONTROL_STATES.has(nextState)) return;
    if (this.isRevoked()) {
      this.controlState = "paused";
      this.agentDriving = false;
      this.driver?.setHumanControl?.(true);
      this._broadcastState();
      this._emitChange({ useCache: true });
      return;
    }
    this.controlState = nextState;
    if (nextState === "human" || nextState === "paused") {
      this.agentDriving = false;
      if (nextState === "human") {
        this.driver?.setHumanControl?.(true);
      }
    } else if (
      nextState === "agent" &&
      !this.localPolicy?.status?.().localStopped &&
      !this._hardLocalStopped
    ) {
      this.driver?.setHumanControl?.(false);
    }
    this._broadcastState();
    this._emitChange({ useCache: true });
  }

  updateRelayStatus({ connected, computerId } = {}) {
    if (typeof connected === "boolean") this.relayConnected = connected;
    if (typeof computerId === "string") this.computerId = computerId;
    this._broadcastState();
    this._emitChange({ useCache: true });
  }

  updateLocalPolicyState() {
    const nowStopped = this.localPolicy?.status?.().localStopped === true;
    if (nowStopped) {
      this.agentDriving = false;
      this.activeTabIndices = [];
      this.controlState = "paused";
      this._wasLocalStopped = true;
      this._hardLocalStopped = false;
    } else if (this._wasLocalStopped || this._hardLocalStopped) {
      this._wasLocalStopped = false;
      this._hardLocalStopped = false;
      if (this.controlState === "paused") {
        this.controlState = "agent";
      }
      if (this.controlState === "agent") {
        this.driver?.setHumanControl?.(false);
      }
    }
    this._broadcastState();
    this._emitChange({ useCache: true });
  }

  updateRuntimeStatus() {
    if (!this.runtime.isRunning?.()) {
      this.agentDriving = false;
      this.activeTabIndices = [];
    }
    this._broadcastState();
  }

  async _closeSocketServer() {
    for (const client of this.clients) {
      try {
        client.socket.destroy();
      } catch {
        // Ignore teardown errors.
      }
    }
    this.clients.clear();

    const srv = this.server;
    this.server = null;
    if (srv) {
      await new Promise((resolve) => {
        try {
          srv.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }
    if (this.socketPath && process.platform !== "win32" && !isWindowsNamedPipe(this.socketPath)) {
      const st = safeLstat(this.socketPath);
      if (st && !st.isSymbolicLink()) {
        await fsp.rm(this.socketPath, { force: true }).catch(() => {});
      }
      const parentDir = path.dirname(this.socketPath);
      if (
        parentDir !== this.companionDir &&
        path.basename(parentDir).startsWith("ditto-cb-")
      ) {
        const parentSt = safeLstat(parentDir);
        if (parentSt && !parentSt.isSymbolicLink() && parentSt.isDirectory()) {
          await fsp.rm(parentDir, { recursive: true, force: true }).catch(() => {});
        }
      }
    }
    this.socketPath = "";
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    await this._closeSocketServer();
    this.runtime.registerExtensionBridge?.(null);
  }
}

module.exports = {
  BrowserCompanionBridge,
  HOST_CONFIG_FILENAME,
  HOST_LAUNCHER_FILENAME,
  HOST_SCRIPT_FILENAME,
  NATIVE_HOSTS_DIRNAME,
  NATIVE_MANIFEST_FILENAME,
  PUBLISHED_COMPANION_EXTENSION_ID,
};
