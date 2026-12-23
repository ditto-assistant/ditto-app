const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawn, execFile } = require("node:child_process");
const { promisify } = require("node:util");
const readline = require("node:readline");
const QRCode = require("qrcode");
const { imessageText } = require("./imessage-text.cjs");
const { LocalSlackReader } = require("./local-slack.cjs");
const { GoogleMessagesWebChannel } = require("./google-messages-web-channel.cjs");
const { GoogleMessagesChannel } = require("./google-messages-channel.cjs");
const { LinkedInChannel } = require("./linkedin-channel.cjs");
const {
  ChatAccountMultiplexer,
  serviceCapability,
  validateAccountId,
} = require("./account-mux.cjs");

const execFileAsync = promisify(execFile);

const SAFE_DIAGNOSTIC_CODES = new Set([
  "rate_limited",
  "captcha_required",
  "authentication_failed",
  "permission_denied",
  "payload_too_large",
  "not_found",
  "invalid_request",
  "account_required",
  "account_not_found",
  "not_connected",
  "login_failed",
  "transport_failed",
  "timeout",
  "network_error",
  "login_cancelled",
  "qr_expired",
]);

function classifyDiagnosticError(code, rawMessage) {
  const cleanCode = typeof code === "string" ? code.trim().toLowerCase() : "";
  if (SAFE_DIAGNOSTIC_CODES.has(cleanCode)) return cleanCode;
  const raw = typeof rawMessage === "string" ? rawMessage : "";
  if (!raw) return "";
  if (/HTTP 429|Cloudflare 1015|error code:\s*1015|rate-limiting this network|rate_limited/i.test(raw))
    return "rate_limited";
  if (/captcha[_ -]?required|CAPTCHA to finish QR sign-in/i.test(raw)) return "captcha_required";
  if (/HTTP 401|401:\s*Unauthorized|authentication_failed|session expired or was signed out/i.test(raw))
    return "authentication_failed";
  if (/HTTP 403|Missing Permissions|permission_denied/i.test(raw)) return "permission_denied";
  if (/HTTP 413|Request Entity Too Large|payload_too_large/i.test(raw)) return "payload_too_large";
  if (/QR code expired/i.test(raw)) return "qr_expired";
  if (/cancelled in Discord/i.test(raw)) return "login_cancelled";
  if (/timed out|deadline exceeded|i\/o timeout/i.test(raw)) return "timeout";
  if (/EOF|connection reset|no such host|dial tcp|network is unreachable/i.test(raw))
    return "network_error";
  return "";
}

function quoteWindowsCmdArg(value) {
  const text = String(value);
  if (/[%"\r\n\0]/.test(text)) {
    throw new Error("Unsupported character in Windows batch path.");
  }
  return `"${text}"`;
}

// cmd.exe /s strips one pair of surrounding quotes from the whole /c string.
// Wrap the quoted script and arguments so paths with spaces survive that strip.
function windowsBatchCommand(binary, stateDir) {
  return `"${quoteWindowsCmdArg(binary)} --state-dir ${quoteWindowsCmdArg(stateDir)}"`;
}

function resolveSidecarBinary(binaryDir, baseName, platform = process.platform) {
  if (platform === "win32") {
    for (const ext of [".exe", ".cmd", ""]) {
      const candidate = path.join(binaryDir, `${baseName}${ext}`);
      if (fs.existsSync(candidate)) return candidate;
    }
    return path.join(binaryDir, `${baseName}.exe`);
  }
  return path.join(binaryDir, baseName);
}

function buildSidecarEnv(sourceEnv = process.env, platform = process.platform) {
  if (platform !== "win32") {
    return { PATH: sourceEnv.PATH, HOME: sourceEnv.HOME };
  }
  const allowed = [
    "PATH",
    "Path",
    "HOME",
    "USERPROFILE",
    "HOMEDRIVE",
    "HOMEPATH",
    "APPDATA",
    "LOCALAPPDATA",
    "SystemRoot",
    "SYSTEMROOT",
    "WINDIR",
    "TEMP",
    "TMP",
    "PATHEXT",
    "ComSpec",
    "COMSPEC",
  ];
  const env = {};
  for (const key of allowed) {
    if (typeof sourceEnv[key] === "string" && sourceEnv[key].length > 0) {
      env[key] = sourceEnv[key];
    }
  }
  return env;
}

class Sidecar {
  constructor(binary, stateDir, { onEvent = () => {}, onDiagnostic = () => {}, onExit = () => {} } = {}) {
    this.binary = binary;
    this.stateDir = stateDir;
    this.child = null;
    this.pending = new Map();
    this.sequence = 0;
    this.onEvent = onEvent;
    this.onDiagnostic = onDiagnostic;
    this.onExit = onExit;
  }

  ensureStarted() {
    if (this.closed) throw new Error("Local chat component is closing.");
    if (this.child && this.child.exitCode === null) return this.child;
    if (!fs.existsSync(this.binary))
      throw new Error(`Local channel component is missing: ${path.basename(this.binary)}.`);
    const isWinCmd = process.platform === "win32" && /\.(?:cmd|bat)$/i.test(this.binary);
    const spawnCmd = isWinCmd ? process.env.ComSpec || "cmd.exe" : this.binary;
    const spawnArgs = isWinCmd
      ? ["/d", "/v:off", "/s", "/c", windowsBatchCommand(this.binary, this.stateDir)]
      : ["--state-dir", this.stateDir];
    const child = spawn(spawnCmd, spawnArgs, {
      stdio: ["pipe", "pipe", "pipe"],
      env: buildSidecarEnv(process.env, process.platform),
      windowsHide: true,
      windowsVerbatimArguments: isWinCmd,
    });
    this.child = child;
    readline.createInterface({ input: child.stdout }).on("line", (line) => {
      if (this.child !== child) return;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      if (!message || typeof message !== "object" || Array.isArray(message)) return;
      if (!message.id) {
        if (typeof message.event === "string") this.onEvent(message);
        return;
      }
      const request = this.pending.get(message.id);
      if (!request) return;
      this.pending.delete(message.id);
      clearTimeout(request.timer);
      const detailCode =
        !message.error && typeof message.result?.detail === "string"
          ? classifyDiagnosticError("", message.result.detail)
          : "";
      const errorCode = message.error
        ? classifyDiagnosticError(message.error.code, message.error.message)
        : "";
      this.onDiagnostic({
        method: request.method,
        durationMs: Date.now() - request.started,
        outcome: message.error ? "error" : "ok",
        ...(errorCode ? { code: errorCode } : {}),
        ...(detailCode ? { detailCode } : {}),
        ...(typeof message.result?.connected === "boolean"
          ? { connected: message.result.connected }
          : {}),
        ...(typeof message.result?.configured === "boolean"
          ? { configured: message.result.configured }
          : {}),
        ...(typeof message.result?.loginPending === "boolean"
          ? { loginPending: message.result.loginPending }
          : {}),
        ...(Array.isArray(message.result?.accounts)
          ? { accountCount: message.result.accounts.length }
          : {}),
        ...(Array.isArray(message.result) ? { count: message.result.length } : {}),
      });
      if (message.error) {
        const err = new Error(message.error.message || "Channel request failed.");
        if (typeof message.error.code === "string" && message.error.code) {
          err.code = message.error.code;
        }
        request.reject(err);
      } else request.resolve(message.result);
    });
    // Authentication and protocol details must not be copied into app logs.
    child.stderr.resume();
    const fail = (error) => {
      if (this.child !== child) return;
      this.child = null;
      for (const request of this.pending.values()) {
        clearTimeout(request.timer);
        request.reject(error);
      }
      this.pending.clear();
      try {
        this.onExit(error);
      } catch {
        /* Ignore cleanup errors on sidecar exit. */
      }
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    };
    child.stdin.on("error", fail);
    child.once("error", fail);
    child.once("exit", (code, signal) =>
      fail(new Error(`Channel component stopped (${signal || code}).`)),
    );
    return child;
  }

  request(method, params, timeoutMs = 15000) {
    const child = this.ensureStarted();
    const id = `desktop-${++this.sequence}`;
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.onDiagnostic({ method, durationMs: Date.now() - started, outcome: "timeout" });
        reject(new Error(`${method} timed out.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method, started });
      child.stdin.write(
        `${JSON.stringify({ id, method, ...(params === undefined ? {} : { params }) })}\n`,
        (error) => {
          if (!error) return;
          const request = this.pending.get(id);
          if (!request) return;
          this.pending.delete(id);
          clearTimeout(timer);
          reject(error);
        },
      );
    });
  }

  close() {
    this.closed = true;
    if (this.child && !this.child.stdin.destroyed) this.child.stdin.end();
    this.child?.kill("SIGTERM");
  }
}

async function sqliteRows(database, sql) {
  const { stdout } = await execFileAsync(
    "/usr/bin/sqlite3",
    ["-readonly", "-json", database, sql],
    {
      timeout: 15000,
      maxBuffer: 2 * 1024 * 1024,
    },
  );
  return stdout.trim() ? JSON.parse(stdout) : [];
}

class LocalChannels {
  constructor(binaryDir, stateDir, onEvent = () => {}, options = {}) {
    this.mux = new ChatAccountMultiplexer();
    const lastStatusDiag = new Map();
    const STATUS_DIAG_THROTTLE_MS = 5 * 60 * 1000;
    const writeDiagnostic = (service, diagnostic) => {
      try {
        if (diagnostic && diagnostic.method === "status" && diagnostic.outcome === "ok") {
          const sig = JSON.stringify({
            connected: diagnostic.connected,
            configured: diagnostic.configured,
            loginPending: diagnostic.loginPending,
            accountCount: diagnostic.accountCount,
            detailCode: diagnostic.detailCode || "",
            detail:
              typeof diagnostic.detail === "string"
                ? diagnostic.detail.slice(0, 120)
                : "",
          });
          const prev = lastStatusDiag.get(service);
          const nowMs = Date.now();
          if (prev && prev.sig === sig && nowMs - prev.at < STATUS_DIAG_THROTTLE_MS) {
            return;
          }
          lastStatusDiag.set(service, { sig, at: nowMs });
        } else if (diagnostic && diagnostic.event) {
          // Any push lifecycle event resets the throttle so the next status snapshot records cleanly.
          lastStatusDiag.delete(service);
        }
        const file = path.join(stateDir, "channel-health.jsonl");
        if (fs.existsSync(file) && fs.statSync(file).size > 512 * 1024)
          fs.renameSync(file, `${file}.previous`);
        fs.appendFileSync(
          file,
          `${JSON.stringify({ at: new Date().toISOString(), service, ...diagnostic })}\n`,
          { mode: 0o600 },
        );
      } catch {
        /* Diagnostics must not interrupt a chat connection. */
      }
    };
    const hooks = (service) => ({
      onEvent: (message) => {
        if (service === "discord" && message.event === "login.captcha") {
          if (this.discordLoginCancelling > 0) {
            // A cancel/logout/new-login preflight is in flight; drop any pre-cancel
            // queued challenge so it cannot reopen the verification window.
            return;
          }
          const sidecarExpiresAt =
            typeof message.data?.expiresAt === "string"
              ? Date.parse(message.data.expiresAt)
              : Number.NaN;
          this.discordCaptchaExpiresAt = Number.isFinite(sidecarExpiresAt)
            ? sidecarExpiresAt
            : null;
          writeDiagnostic(service, {
            event: "login.captcha",
            outcome: "pending",
          });
          this.handleDiscordCaptcha(message.data, sidecarExpiresAt);
          // Forward only a sanitized pending indicator; never send raw rqdata/rqtoken to renderer.
          onEvent({ service, event: "login.captcha", data: { pending: true } });
          return;
        }
        if (
          [
            "connection.error",
            "login.failed",
            "login.completed",
            "login.scanned",
          ].includes(message.event)
        ) {
          if (
            service === "discord" &&
            (message.event === "login.completed" || message.event === "login.failed")
          ) {
            this.invalidateDiscordCaptcha();
          }
          const isErrEvent =
            message.event === "connection.error" || message.event === "login.failed";
          const data =
            message.data && typeof message.data === "object" ? message.data : {};
          const errorCode = classifyDiagnosticError(
            data.code,
            data.message || data.detail || "",
          );
          writeDiagnostic(service, {
            event: message.event,
            outcome: isErrEvent ? "error" : "ok",
            ...(errorCode ? { code: errorCode } : {}),
            ...(typeof data.connected === "boolean"
              ? { connected: data.connected }
              : {}),
            ...(typeof data.loginPending === "boolean"
              ? { loginPending: data.loginPending }
              : {}),
            ...(Array.isArray(data.accounts)
              ? { accountCount: data.accounts.length }
              : {}),
          });
        }
        if (
          [
            "login.completed",
            "connection.ready",
            "connection.status",
            "directory.changed",
            "message.created",
          ].includes(message.event)
        ) {
          let evtAccountId = "";
          try {
            const rawAcct =
              typeof message.accountId === "string"
                ? message.accountId
                : typeof message.data?.accountId === "string"
                  ? message.data.accountId
                  : "";
            evtAccountId = validateAccountId(rawAcct);
          } catch {
            evtAccountId = "";
          }
          // Auth transition events invalidate in-flight conversation lists for
          // the affected account (or service if unscoped) so a prior account's
          // response cannot leak. Directory/ready/message events only clear the
          // short-lived cache so active accounts never abort mid-load and new
          // DMs/guilds are never hidden behind a 15-second stale cache.
          if (
            message.event === "login.completed" ||
            message.event === "connection.status"
          ) {
            this.invalidateConversations(service, evtAccountId);
          } else {
            this.clearConversationCache(service, evtAccountId);
          }
        }
        // Message contents only travel to the inbox; diagnostics contain no content or credentials.
        if (
          /^(connection\.|login\.|message\.|typing\.|channel\.|pins\.|directory\.)/.test(
            message.event,
          )
        )
          onEvent({ service, ...message });
      },
      onDiagnostic: (diagnostic) => writeDiagnostic(service, diagnostic),
      onExit: () => {
        if (service === "discord") {
          this.invalidateDiscordCaptcha();
        }
      },
    });
    this.discordDeps = options?.discordDeps || null;
    this.isSessionPersistenceEnabled =
      typeof options?.isSessionPersistenceEnabled === "function"
        ? options.isSessionPersistenceEnabled
        : () => Boolean(options?.isSessionPersistenceEnabled);
    this.discordCaptchaGen = 0;
    this.discordCaptchaExpiresAt = null;
    this.discordLoginCancelling = 0;
    this.clients = {
      discord: new Sidecar(
        resolveSidecarBinary(binaryDir, "ditto-discord-sidecar"),
        stateDir,
        hooks("discord"),
      ),
      telegram: new Sidecar(
        resolveSidecarBinary(binaryDir, "ditto-telegram-sidecar"),
        stateDir,
        hooks("telegram"),
      ),
    };
    const gmHooks = hooks("googlemessages");
    this.googleMessages =
      options?.googleMessages ||
      (options?.googleMessagesDeps
        ? new GoogleMessagesChannel({
            stateDir,
            isSessionPersistenceEnabled: () => this.isSessionPersistenceEnabled(),
            ...options.googleMessagesDeps,
            onEvent: gmHooks.onEvent,
          })
        : null);
    if (options?.googleMessagesDeps?.webConnector) {
      this.googleMessages = new GoogleMessagesWebChannel(
        this.googleMessages,
        options.googleMessagesDeps.webConnector,
        gmHooks.onEvent,
      );
    }
    const liHooks = hooks("linkedin");
    this.linkedin =
      options?.linkedin ||
      (options?.linkedinDeps
        ? new LinkedInChannel({
            stateDir,
            ...options.linkedinDeps,
            onEvent: liHooks.onEvent,
          })
        : null);
    this.messagesFile = path.join(stateDir, "messages-consent.json");
    this.messagesConsent = { read: false, send: false };
    try {
      const saved = JSON.parse(fs.readFileSync(this.messagesFile, "utf8"));
      if (saved.read === true) this.messagesConsent = { read: true, send: saved.send === true };
    } catch {
      // A missing or unreadable preference grants no access.
    }
    this.imessageDatabase = path.join(os.homedir(), "Library", "Messages", "chat.db");
    const envSlackDownloadDirs =
      typeof process.env.DITTO_LOCAL_SLACK_DOWNLOAD_DIRS === "string"
        ? process.env.DITTO_LOCAL_SLACK_DOWNLOAD_DIRS.split(path.delimiter)
            .map((dir) => dir.trim())
            .filter((dir) => dir && path.isAbsolute(dir))
        : [];
    const configuredSlackDownloadDirs = [
      ...(Array.isArray(options?.slackDownloadDirs) ? options.slackDownloadDirs : []),
      ...envSlackDownloadDirs,
    ];
    const localSlackOptions = {
      ...(options?.slackDataDirs ? { dataDirs: options.slackDataDirs } : {}),
      ...(configuredSlackDownloadDirs.length > 0
        ? { downloadDirs: configuredSlackDownloadDirs }
        : {}),
    };
    this.localSlack =
      options?.localSlack === false
        ? null
        : options?.localSlack ||
          new LocalSlackReader(
            Object.keys(localSlackOptions).length > 0 ? localSlackOptions : undefined,
          );
    this.cache = new Map();
    this.cacheVersions = new Map();
    this.serviceCacheVersions = new Map();
    this.conversationVersions = new Map();
    this.serviceAuthVersions = new Map();
    this.discordRestoreSettled = false;
    this.discordRestoreChild = null;
    this.discordRestoreError = null;
    this.telegramRestore = null;
    this.telegramRestoreSettled = false;
    this.telegramRestoreChild = null;
    this.telegramRestoreError = null;
    this.statusRequests = new Map();
    this.loginCodes = new Map();
  }

  invalidateDiscordCaptcha() {
    this.discordCaptchaGen += 1;
    this.discordCaptchaExpiresAt = null;
    try {
      this.discordDeps?.cancelCaptcha?.();
    } catch {
      /* Ignore cleanup errors. */
    }
  }

  handleDiscordCaptcha(rawChallenge, sidecarExpiresAt = Number.NaN) {
    const challenge =
      rawChallenge && typeof rawChallenge === "object" ? rawChallenge : {};
    const challengeId =
      typeof challenge.challengeId === "string" ? challenge.challengeId.trim() : "";
    if (!challengeId) return;
    const gen = ++this.discordCaptchaGen;
    const client = this.clients.discord;
    const submit = (payload) => {
      void client
        .request("login.captcha.submit", { challengeId, ...payload }, 15000)
        .catch(() => {});
    };
    const solveCaptcha = this.discordDeps?.solveCaptcha;
    if (typeof solveCaptcha !== "function") {
      submit({ cancelled: true, reason: "unsupported" });
      return;
    }
    let timeoutMs;
    if (Number.isFinite(sidecarExpiresAt)) {
      const remaining = sidecarExpiresAt - Date.now();
      if (remaining <= 0) {
        submit({ cancelled: true, reason: "timeout" });
        return;
      }
      timeoutMs = remaining;
    }
    void Promise.resolve()
      .then(() =>
        solveCaptcha(
          {
            service: typeof challenge.service === "string" ? challenge.service : "hcaptcha",
            sitekey: typeof challenge.sitekey === "string" ? challenge.sitekey : "",
            ...(typeof challenge.rqdata === "string" && challenge.rqdata
              ? { rqdata: challenge.rqdata }
              : {}),
            ...(typeof challenge.rqtoken === "string" && challenge.rqtoken
              ? { rqtoken: challenge.rqtoken }
              : {}),
            ...(typeof challenge.sessionId === "string" && challenge.sessionId
              ? { sessionId: challenge.sessionId }
              : {}),
          },
          timeoutMs ? { timeoutMs } : undefined,
        ),
      )
      .then(
        (result) => {
          if (gen !== this.discordCaptchaGen) return;
          if (result && result.ok && typeof result.captchaKey === "string" && result.captchaKey) {
            submit({
              captchaKey: result.captchaKey,
              ...(typeof challenge.rqtoken === "string" && challenge.rqtoken
                ? { rqtoken: challenge.rqtoken }
                : {}),
              ...(typeof challenge.sessionId === "string" && challenge.sessionId
                ? { sessionId: challenge.sessionId }
                : {}),
            });
          } else {
            submit({
              cancelled: true,
              reason:
                result && typeof result.code === "string" ? result.code : "closed",
            });
          }
        },
        () => {
          if (gen !== this.discordCaptchaGen) return;
          submit({ cancelled: true, reason: "failed" });
        },
      );
  }

  sidecar(service) {
    if (!["discord", "telegram"].includes(service))
      throw new Error("Unsupported local chat service.");
    return this.clients[service];
  }

  async accounts(service) {
    const status = await this.status(service);
    return this.mux.listConnected(service, status);
  }

  setMessagesPermission(kind, enabled) {
    if (!["read", "send"].includes(kind) || typeof enabled !== "boolean")
      throw new Error("Invalid Messages permission.");
    if (kind === "send" && enabled && !this.messagesConsent.read)
      throw new Error("Enable reading first.");
    const next = { ...this.messagesConsent, [kind]: enabled };
    if (!next.read) next.send = false;
    const temporary = this.messagesFile + "." + crypto.randomUUID();
    fs.writeFileSync(temporary, JSON.stringify(next), { flag: "wx", mode: 0o600 });
    fs.renameSync(temporary, this.messagesFile);
    this.messagesConsent = next;
    this.invalidateConversations("imessage");
  }

  requireMessagesAccess(send = false) {
    if (!this.messagesConsent.read || (send && !this.messagesConsent.send))
      throw new Error("Messages access is disabled.");
  }

  async status(service) {
    if (service === "imessage") return this.readStatus(service);
    if (this.statusRequests.has(service)) return this.statusRequests.get(service);
    const request = this.readStatus(service).then(async (result) => {
      if (result.loginPending) {
        const code = this.loginCodes.get(service);
        if (!result.qrUrl && code && Date.now() < code.expiresAt) {
          result = {
            ...result,
            qrUrl: code.qrUrl,
            qrExpiresAt: new Date(code.expiresAt).toISOString(),
            ...(code.addAccount ? { addAccountPending: true } : {}),
          };
        }
        const captchaDeadline =
          service === "discord" ? this.discordCaptchaExpiresAt : null;
        if (captchaDeadline && Date.now() < captchaDeadline) {
          result = {
            ...result,
            captchaExpiresAt: new Date(captchaDeadline).toISOString(),
            ...(code?.addAccount ? { addAccountPending: true } : {}),
          };
        }
      } else {
        this.loginCodes.delete(service);
        if (service === "discord") this.discordCaptchaExpiresAt = null;
      }
      if (result.qrUrl)
        result.qrDataUrl = await QRCode.toDataURL(result.qrUrl, { width: 220, margin: 1 });
      return result;
    });
    this.statusRequests.set(service, request);
    try {
      return await request;
    } finally {
      this.statusRequests.delete(service);
    }
  }

  annotateInvalidSessionStatus(service, status, restoreError = null) {
    if (!this.isSessionPersistenceEnabled()) return status;
    if (!status || status.connected || status.loginPending || status.restoring) {
      return status;
    }
    const detailText = typeof status.detail === "string" ? status.detail : "";
    const errText =
      restoreError instanceof Error
        ? restoreError.message
        : typeof restoreError === "string"
          ? restoreError
          : "";
    const structuredCode = String(status.code || restoreError?.code || "")
      .trim()
      .toLowerCase();
    const diagnosticCode = classifyDiagnosticError(
      structuredCode,
      `${detailText} ${errText}`.trim(),
    );
    // Never misclassify transient transport, rate-limit, timeout, or captcha
    // failures as an invalidated session.
    if (
      [
        "timeout",
        "network_error",
        "rate_limited",
        "transport_failed",
        "captcha_required",
      ].includes(diagnosticCode)
    ) {
      return status;
    }
    const isDecryptionError = [
      "decryption_failed",
      "keychain_unavailable",
      "vault_corrupt",
      "vault_unreadable",
    ].includes(structuredCode);
    const isAuthFailure =
      structuredCode === "authentication_failed" ||
      structuredCode === "session_expired" ||
      diagnosticCode === "authentication_failed";
    if (!isDecryptionError && !isAuthFailure) return status;
    const serviceLabel =
      service === "discord"
        ? "Discord"
        : service === "telegram"
          ? "Telegram"
          : service;
    return {
      ...status,
      reconnectRequired: true,
      reconnectReason: isDecryptionError
        ? "decryption_failed"
        : "session_expired",
      detail:
        detailText ||
        `Your saved ${serviceLabel} session is no longer valid. Reconnect ${serviceLabel} to resume syncing. Other connected chat apps are unaffected.`,
    };
  }

  async readStatus(service) {
    if (service === "googlemessages") {
      if (!this.googleMessages) {
        return {
          connected: false,
          configured: false,
          detail: "Local Google Messages bridge is not configured in this build.",
        };
      }
      return this.googleMessages.status();
    }
    if (service === "linkedin") {
      if (!this.linkedin) {
        return {
          connected: false,
          configured: false,
          detail: "Local LinkedIn DM bridge is not configured in this build.",
          accounts: [],
        };
      }
      return this.linkedin.status();
    }
    if (service === "imessage") {
      const consent = this.messagesConsent;
      if (!consent.read)
        return { connected: false, messagesRead: false, readOnly: true, detail: "Turn on Read texts to see conversations on this Mac." };
      try {
        await sqliteRows(this.imessageDatabase, "SELECT COUNT(*) AS count FROM chat LIMIT 1");
        if (consent !== this.messagesConsent) return this.readStatus(service);
        return { connected: true, messagesRead: true, readOnly: !consent.send, detail: "Messages on this Mac is available." };
      } catch {
        return {
          connected: false,
          messagesRead: true,
          readOnly: !this.messagesConsent.send,
          detail: "Give Ditto Desktop Full Disk Access to read Messages history.",
        };
      }
    }
    if (service === "slack") {
      if (!this.localSlack) {
        return {
          connected: false,
          configured: false,
          readOnly: true,
          detail: "Local Slack reader is disabled in this runtime.",
          accounts: [],
        };
      }
      return this.localSlack.statusAsync();
    }
    const client = this.sidecar(service);
    if (service === "discord") {
      const current = await client.request("status");
      if (this.discordRestoreChild !== client.child) {
        this.discordRestoreChild = client.child;
        this.discordRestoreSettled = false;
        this.discordRestoreError = null;
      }
      if (current.connected) {
        this.discordRestoreError = null;
      }
      if (current.connected || current.loginPending || this.discordRestoreSettled) {
        return this.annotateInvalidSessionStatus(
          service,
          current,
          this.discordRestoreError,
        );
      }
      const child = client.child;
      try {
        const restored = await client.request("connection.restore", undefined, 30000);
        if (this.discordRestoreChild === child) {
          this.discordRestoreError = null;
        }
        return this.annotateInvalidSessionStatus(service, restored);
      } catch (restoreError) {
        if (this.discordRestoreChild === child) {
          this.discordRestoreError = restoreError;
        }
        return this.annotateInvalidSessionStatus(service, current, restoreError);
      } finally {
        if (this.discordRestoreChild === child) {
          this.discordRestoreSettled = true;
        }
      }
    }
    const current = await client.request("status");
    // A replacement component starts disconnected even when its saved session remains valid.
    if (this.telegramRestoreChild !== client.child) {
      this.telegramRestoreChild = client.child;
      this.telegramRestore = null;
      this.telegramRestoreSettled = false;
      this.telegramRestoreError = null;
    }
    if (current.connected) {
      this.telegramRestoreError = null;
    }
    if (
      current.configured === false ||
      current.connected ||
      current.loginPending ||
      this.telegramRestoreSettled
    )
      return this.annotateInvalidSessionStatus(
        service,
        current,
        this.telegramRestoreError,
      );
    if (!this.telegramRestore) {
      const child = client.child;
      this.telegramRestore = client
        .request("connection.restore", undefined, 30000)
        .then((res) => {
          if (this.telegramRestoreChild === child) {
            this.telegramRestoreError = null;
          }
          return res;
        })
        .catch((err) => {
          if (this.telegramRestoreChild === child) {
            this.telegramRestoreError = err;
          }
          return null;
        })
        .finally(() => {
          if (this.telegramRestoreChild === child) this.telegramRestoreSettled = true;
        });
    }
    return { ...current, restoring: true, detail: "Checking saved Telegram sign-in…" };
  }

  async startLogin(service, options = {}) {
    if (service === "slack") {
      throw new Error(
        "Local Slack reads Slack Desktop data directly via macOS permissions and does not require sign-in.",
      );
    }
    if (service === "googlemessages") {
      if (!this.googleMessages) {
        throw new Error("Local Google Messages bridge is not configured in this build.");
      }
      const addAccount = Boolean(options && typeof options === "object" && options.addAccount);
      if (addAccount) {
        throw new Error("Multi-account login is not yet available for googlemessages.");
      }
      this.invalidateConversations(service);
      if (options?.method === "web" && !(this.googleMessages instanceof GoogleMessagesWebChannel))
        throw new Error("Google Messages web pairing is unavailable.");
      const method = options?.method === "web" ? "web" : options?.method === "qr" ? "qr" : "google";
      return this.googleMessages.startLogin({ method });
    }
    if (service === "linkedin") {
      if (!this.linkedin) {
        throw new Error("Local LinkedIn DM bridge is not configured in this build.");
      }
      const addAccount = Boolean(options && typeof options === "object" && options.addAccount);
      if (addAccount) {
        throw new Error("Multi-account login is not yet available for linkedin.");
      }
      this.invalidateConversations(service);
      return this.linkedin.startLogin(options);
    }
    const client = this.sidecar(service);
    const addAccount = Boolean(options && typeof options === "object" && options.addAccount);
    if (addAccount && !this.mux.supportsMultiAccount(service)) {
      throw new Error(`Multi-account login is not yet available for ${service}.`);
    }
    if (!addAccount) {
      this.invalidateConversations(service);
    }
    const current = await client.request("status");
    if (current.configured === false)
      throw new Error(
        "Telegram is unavailable in this build. Ditto’s Telegram app credentials need to be added before you can sign in.",
      );
    if (service === "discord") {
      this.discordLoginCancelling += 1;
      this.invalidateDiscordCaptcha();
      try {
        const status = await client.request("status");
        if (status.loginPending) await client.request("login.cancel");
      } finally {
        this.discordLoginCancelling -= 1;
        this.invalidateDiscordCaptcha();
      }
    }
    const params = service === "discord" && addAccount ? { addAccount: true } : undefined;
    const result = await client.request("login.start", params, 30000);
    if (result.qrUrl && (addAccount || !result.connected)) {
      this.loginCodes.set(service, {
        qrUrl: result.qrUrl,
        expiresAt: Date.now() + (result.expiresInSeconds || 180) * 1000,
        addAccount,
      });
      result.qrDataUrl = await QRCode.toDataURL(result.qrUrl, { width: 220, margin: 1 });
    }
    return result;
  }

  async cancelLogin(service) {
    if (service === "googlemessages") {
      if (!this.googleMessages) return { connected: false, loginPending: false };
      this.loginCodes.delete(service);
      return this.googleMessages.cancelLogin();
    }
    if (service === "linkedin") {
      if (!this.linkedin) return { connected: false, loginPending: false };
      this.loginCodes.delete(service);
      return this.linkedin.cancelLogin();
    }
    if (service === "discord") {
      this.discordLoginCancelling += 1;
      this.invalidateDiscordCaptcha();
      this.loginCodes.delete(service);
      try {
        return await this.sidecar(service).request("login.cancel");
      } finally {
        this.discordLoginCancelling -= 1;
        this.invalidateDiscordCaptcha();
      }
    }
    throw new Error("Use Disconnect to end this sign-in attempt.");
  }

  async logout(service, accountId = "") {
    if (service === "slack") {
      if (!this.localSlack) {
        return {
          connected: false,
          configured: false,
          readOnly: true,
          detail: "Local Slack reader is disabled in this runtime.",
          accounts: [],
        };
      }
      this.localSlack.invalidateCache();
      this.invalidateConversations(service);
      return this.localSlack.statusAsync();
    }
    if (service === "googlemessages") {
      this.invalidateConversations(service);
      this.loginCodes.delete(service);
      return this.googleMessages ? this.googleMessages.logout(accountId) : { connected: false };
    }
    if (service === "linkedin") {
      this.invalidateConversations(service);
      this.loginCodes.delete(service);
      return this.linkedin ? this.linkedin.logout() : { connected: false };
    }
    const safeAccountId = validateAccountId(accountId);
    this.invalidateConversations(service, safeAccountId);
    const params = safeAccountId ? { accountId: safeAccountId } : undefined;
    if (!safeAccountId) {
      this.loginCodes.delete(service);
      if (service === "discord") {
        this.discordLoginCancelling += 1;
        this.invalidateDiscordCaptcha();
        try {
          return await this.sidecar(service).request("logout", params);
        } finally {
          this.discordLoginCancelling -= 1;
          this.invalidateDiscordCaptcha();
        }
      }
    }
    return this.sidecar(service).request("logout", params);
  }

  clearConversationCache(service, accountId = "") {
    const safeAccountId = validateAccountId(accountId);
    if (safeAccountId) {
      const scoped = this.mux.cacheKey(service, safeAccountId);
      this.cache.delete(scoped);
      this.cache.delete(service);
      this.cacheVersions.set(scoped, (this.cacheVersions.get(scoped) || 0) + 1);
      this.cacheVersions.set(service, (this.cacheVersions.get(service) || 0) + 1);
      return;
    }
    const prefix = `${service}:`;
    for (const key of [...this.cache.keys()]) {
      if (key === service || key.startsWith(prefix)) this.cache.delete(key);
    }
    for (const key of [...this.cacheVersions.keys()]) {
      if (key.startsWith(prefix)) {
        this.cacheVersions.set(key, (this.cacheVersions.get(key) || 0) + 1);
      }
    }
    this.cacheVersions.set(service, (this.cacheVersions.get(service) || 0) + 1);
    this.serviceCacheVersions.set(service, (this.serviceCacheVersions.get(service) || 0) + 1);
  }

  invalidateConversations(service, accountId = "") {
    const safeAccountId = validateAccountId(accountId);
    this.clearConversationCache(service, safeAccountId);
    if (safeAccountId) {
      const scoped = this.mux.cacheKey(service, safeAccountId);
      // Invalidate the disconnected account and any unscoped service flight,
      // without aborting sibling connected accounts' scoped flights.
      this.conversationVersions.set(scoped, (this.conversationVersions.get(scoped) || 0) + 1);
      this.conversationVersions.set(service, (this.conversationVersions.get(service) || 0) + 1);
      return;
    }
    // Service-wide disconnect/replacement invalidates every per-account flight.
    const prefix = `${service}:`;
    for (const key of [...this.conversationVersions.keys()]) {
      if (key.startsWith(prefix)) {
        this.conversationVersions.set(key, (this.conversationVersions.get(key) || 0) + 1);
      }
    }
    this.conversationVersions.set(service, (this.conversationVersions.get(service) || 0) + 1);
    this.serviceAuthVersions.set(service, (this.serviceAuthVersions.get(service) || 0) + 1);
  }

  async conversations(service, accountId = "") {
    if (service === "imessage") this.requireMessagesAccess();
    const safeAccountId = validateAccountId(accountId);
    const key = safeAccountId ? this.mux.cacheKey(service, safeAccountId) : service;
    const cached = this.cache.get(key);
    const webSession = service === "googlemessages" && this.googleMessages instanceof GoogleMessagesWebChannel &&
      (this.googleMessages.web.active() || safeAccountId.startsWith("gm-web-"));
    if (!webSession &&
        cached && Date.now() - cached.at < 15000) return cached.value;
    const serviceAuthVersion = this.serviceAuthVersions.get(service) || 0;
    const scopedVersion = this.conversationVersions.get(key) || 0;
    const scopedCacheVersion = this.cacheVersions.get(key) || 0;
    const serviceCacheVersion = this.serviceCacheVersions.get(service) || 0;
    let value;
    if (service === "googlemessages") {
      if (!this.googleMessages) value = [];
      else value = await this.googleMessages.conversations(safeAccountId);
    } else if (service === "linkedin") {
      if (!this.linkedin) value = [];
      else value = await this.linkedin.conversations(safeAccountId);
    } else if (service === "imessage") {
      const rows = await sqliteRows(
        this.imessageDatabase,
        `SELECT c.ROWID AS id, c.display_name, c.chat_identifier, c.style, h.id AS handle,
        datetime(MAX(m.date)/1000000000 + 978307200, 'unixepoch') AS latest_message_at
        FROM chat c LEFT JOIN chat_handle_join chj ON chj.chat_id = c.ROWID
        LEFT JOIN handle h ON h.ROWID = chj.handle_id
        LEFT JOIN chat_message_join cmj ON cmj.chat_id = c.ROWID
        LEFT JOIN message m ON m.ROWID = cmj.message_id
        GROUP BY c.ROWID ORDER BY MAX(m.date) DESC LIMIT 200`,
      );
      value = rows.map((row) => ({
        id: String(row.id),
        title: row.display_name || row.handle || row.chat_identifier || `Conversation ${row.id}`,
        kind: row.style === 43 ? "group" : "direct",
        latestMessageAt: row.latest_message_at,
        handle: row.handle || row.chat_identifier || null,
      }));
    } else if (service === "slack") {
      if (!this.localSlack) {
        throw new Error("Local Slack reader is disabled in this runtime.");
      }
      value = await this.localSlack.conversationsAsync(safeAccountId);
    } else {
      const params = safeAccountId ? { accountId: safeAccountId } : undefined;
      value = await this.sidecar(service).request("conversations.list", params, 60000);
    }
    // A response from before Disconnect/replacement must not leak into the next account.
    if (
      serviceAuthVersion !== (this.serviceAuthVersions.get(service) || 0) ||
      scopedVersion !== (this.conversationVersions.get(key) || 0)
    )
      throw new Error("Chat connection changed. Refresh the conversation list.");
    // Only populate the short-lived cache if no directory/message event invalidated
    // this key while the request was in flight; still return the fetched rows.
    if (
      !webSession && scopedCacheVersion === (this.cacheVersions.get(key) || 0) &&
      serviceCacheVersion === (this.serviceCacheVersions.get(service) || 0)
    ) {
      this.cache.set(key, { at: Date.now(), value });
    }
    return value;
  }

  async messages(service, conversationId, limit = 80, beforeId = "", accountId = "") {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
    const safeAccountId = validateAccountId(accountId);
    if (service === "googlemessages") {
      if (!this.googleMessages) {
        throw new Error("Local Google Messages bridge is not configured in this build.");
      }
      return this.googleMessages.messages(conversationId, safeLimit, beforeId, safeAccountId);
    }
    if (service === "linkedin") {
      if (!this.linkedin) {
        throw new Error("Local LinkedIn DM bridge is not configured in this build.");
      }
      return this.linkedin.messages(conversationId, safeLimit, beforeId, safeAccountId);
    }
    if (service === "slack") {
      if (!this.localSlack) {
        throw new Error("Local Slack reader is disabled in this runtime.");
      }
      return this.localSlack.messagesAsync(conversationId, safeLimit, beforeId, safeAccountId);
    }
    if (service === "imessage") {
      if (!/^\d+$/.test(conversationId)) throw new Error("Invalid iMessage conversation.");
      this.requireMessagesAccess();
      const consent = this.messagesConsent;
      const rows = await sqliteRows(
        this.imessageDatabase,
        `SELECT m.ROWID AS id,m.text,m.is_from_me,h.id AS handle,
        CASE WHEN length(m.text)>0 THEN NULL ELSE hex(m.attributedBody) END AS attributed_body,
        datetime(m.date/1000000000 + 978307200, 'unixepoch') AS timestamp
        FROM message m JOIN chat_message_join cmj ON cmj.message_id=m.ROWID
        LEFT JOIN handle h ON h.ROWID=m.handle_id WHERE cmj.chat_id=${conversationId}
        ORDER BY m.date DESC LIMIT ${safeLimit}`,
      );
      if (consent !== this.messagesConsent) throw new Error("Messages access was disabled or changed.");
      return rows.reverse().map((row) => ({
        id: String(row.id),
        channelId: conversationId,
        content: imessageText(row.text, row.attributed_body),
        timestamp: row.timestamp,
        author: {
          displayName: row.is_from_me ? "You" : row.handle || "Unknown",
          isSelf: Boolean(row.is_from_me),
        },
        attachments: [],
      }));
    }
    return this.sidecar(service).request(
      "messages.list",
      {
        channelId: conversationId,
        limit: safeLimit,
        ...(beforeId ? { beforeId } : {}),
        ...(safeAccountId ? { accountId: safeAccountId } : {}),
      },
      90000,
    );
  }

  async searchMessages(service, query, options = {}) {
    if (service !== "slack") {
      throw new Error("Local message search is supported only for local Slack.");
    }
    if (!this.localSlack) {
      throw new Error("Local Slack reader is disabled in this runtime.");
    }
    const safeAccountId = validateAccountId(options?.accountId);
    return this.localSlack.searchMessagesAsync(query, {
      accountId: safeAccountId,
      channelId: typeof options?.channelId === "string" ? options.channelId : "",
      limit: options?.limit,
    });
  }

  async listFiles(service, options = {}) {
    if (service !== "slack") {
      throw new Error("Local file listing is supported only for local Slack.");
    }
    if (!this.localSlack) {
      throw new Error("Local Slack reader is disabled in this runtime.");
    }
    const safeAccountId = validateAccountId(options?.accountId);
    return this.localSlack.listFilesAsync({
      accountId: safeAccountId,
      channelId: typeof options?.channelId === "string" ? options.channelId : "",
      downloadedOnly: Boolean(options?.downloadedOnly),
      limit: options?.limit,
    });
  }

  async send(
    service,
    conversationId,
    content,
    handle,
    actionId = crypto.randomUUID(),
    options = {},
  ) {
    const attachmentPaths =
      (service === "discord" || service === "googlemessages") &&
      Array.isArray(options?.attachmentPaths)
        ? options.attachmentPaths
        : [];
    const attachments =
      (service === "discord" || service === "googlemessages") &&
      Array.isArray(options?.attachments)
        ? options.attachments
        : [];
    const safeAccountId = validateAccountId(options?.accountId);
    const hasAttachments = attachmentPaths.length > 0 || attachments.length > 0;
    const text = typeof content === "string" ? content : "";
    if ((!text.trim() && !hasAttachments) || text.length > 8000)
      throw new Error("Enter a message under 8,000 characters.");
    if (service === "googlemessages") {
      if (!this.googleMessages) {
        throw new Error("Local Google Messages bridge is not configured in this build.");
      }
      if (typeof actionId !== "string" || !/^[a-f0-9-]{36}$/i.test(actionId))
        throw new Error("A local send needs a stable intent identity.");
      return this.googleMessages.send(conversationId, text, actionId, {
        accountId: safeAccountId,
        beforeSend: options?.beforeSend,
        attachmentPaths,
        attachments,
      });
    }
    if (service === "linkedin") {
      if (!this.linkedin) {
        throw new Error("Local LinkedIn DM bridge is not configured in this build.");
      }
      if (
        (Array.isArray(options?.attachments) && options.attachments.length > 0) ||
        (Array.isArray(options?.attachmentPaths) && options.attachmentPaths.length > 0)
      ) {
        throw new Error("LinkedIn DMs do not support attachments yet.");
      }
      if (typeof actionId !== "string" || !/^[a-f0-9-]{36}$/i.test(actionId))
        throw new Error("A local send needs a stable intent identity.");
      return this.linkedin.send(conversationId, text, actionId, {
        accountId: safeAccountId,
        beforeSend: options?.beforeSend,
      });
    }
    if (serviceCapability(service)?.readOnly) {
      throw new Error(
        "Local Slack access is read-only. Send messages in Slack Desktop or connect Slack via Ditto Cloud.",
      );
    }
    if (service === "imessage") {
      if (!/^\d+$/.test(conversationId)) throw new Error("Invalid iMessage conversation.");
      // Recheck the database rather than trusting a renderer's cached recipient.
      // Group chats and ambiguous recipients must stay read-only at the IPC boundary.
      this.requireMessagesAccess(true);
      const consent = this.messagesConsent;
      const [destination] = await sqliteRows(
        this.imessageDatabase,
        `SELECT c.style, COUNT(DISTINCT h.id) AS recipient_count, MAX(h.id) AS handle
        FROM chat c LEFT JOIN chat_handle_join chj ON chj.chat_id=c.ROWID
        LEFT JOIN handle h ON h.ROWID=chj.handle_id
        WHERE c.ROWID=${conversationId} GROUP BY c.ROWID`,
      );
      if (!destination || destination.style !== 45 || destination.recipient_count !== 1)
        throw new Error("This iMessage conversation is read-only on this Mac.");
      if (handle !== destination.handle)
        throw new Error("This iMessage chat needs a verified recipient. Refresh the conversation.");
      handle = destination.handle;
      if (!handle || !/^\+?[\d@.a-zA-Z_-]{3,100}$/.test(handle))
        throw new Error("This iMessage chat needs a verified phone number or email to send.");
      const script =
        'on run argv\nset targetHandle to item 1 of argv\nset messageText to item 2 of argv\ntell application "Messages"\nset targetService to first service whose service type = iMessage\nset targetBuddy to buddy targetHandle of targetService\nsend messageText to targetBuddy\nend tell\nend run';
      if (consent !== this.messagesConsent) throw new Error("Messages access was disabled or changed.");
      await execFileAsync("/usr/bin/osascript", ["-e", script, "--", handle, text], {
        timeout: 30000,
      });
      return {
        id: `local:${Date.now()}`,
        content: text,
        timestamp: new Date().toISOString(),
        author: { displayName: "You", isSelf: true },
        attachments: [],
      };
    }
    if (typeof actionId !== "string" || !/^[a-f0-9-]{36}$/i.test(actionId))
      throw new Error("A local send needs a stable intent identity.");
    const params = {
      channelId: conversationId,
      content: text,
      idempotencyKey: actionId,
      ...(safeAccountId ? { accountId: safeAccountId } : {}),
      ...(service === "discord" && options?.guildId ? { guildId: options.guildId } : {}),
      ...(service === "discord" && options?.replyToId ? { replyToId: options.replyToId } : {}),
      ...(attachmentPaths.length > 0 ? { attachmentPaths } : {}),
      ...(attachments.length > 0 ? { attachments } : {}),
    };
    return this.sidecar(service).request(
      "message.send",
      params,
      hasAttachments ? 180000 : 90000,
    );
  }

  discordSidecar(service) {
    if (service !== "discord") throw new Error("This action is only supported for local Discord.");
    return this.sidecar(service);
  }

  async editMessage(service, conversationId, messageId, content, guildId = "", accountId = "") {
    if (typeof content !== "string" || !content.trim() || content.length > 4000)
      throw new Error("Enter a message under 4,000 characters.");
    const safeAccountId = validateAccountId(accountId);
    return this.discordSidecar(service).request(
      "message.edit",
      {
        channelId: conversationId,
        messageId,
        content,
        ...(guildId ? { guildId } : {}),
        ...(safeAccountId ? { accountId: safeAccountId } : {}),
      },
      30000,
    );
  }

  async deleteMessage(service, conversationId, messageId, guildId = "", accountId = "") {
    const safeAccountId = validateAccountId(accountId);
    return this.discordSidecar(service).request(
      "message.delete",
      {
        channelId: conversationId,
        messageId,
        ...(guildId ? { guildId } : {}),
        ...(safeAccountId ? { accountId: safeAccountId } : {}),
      },
      30000,
    );
  }

  async reactMessage(
    service,
    conversationId,
    messageId,
    emoji,
    remove = false,
    guildId = "",
    accountId = "",
  ) {
    const safeAccountId = validateAccountId(accountId);
    return this.discordSidecar(service).request(
      remove ? "message.unreact" : "message.react",
      {
        channelId: conversationId,
        messageId,
        emoji,
        ...(guildId ? { guildId } : {}),
        ...(safeAccountId ? { accountId: safeAccountId } : {}),
      },
      30000,
    );
  }

  async listPins(service, conversationId, accountId = "") {
    const safeAccountId = validateAccountId(accountId);
    return this.discordSidecar(service).request(
      "pins.list",
      {
        channelId: conversationId,
        ...(safeAccountId ? { accountId: safeAccountId } : {}),
      },
      30000,
    );
  }

  async pinMessage(
    service,
    conversationId,
    messageId,
    pinned = true,
    guildId = "",
    accountId = "",
  ) {
    const safeAccountId = validateAccountId(accountId);
    return this.discordSidecar(service).request(
      pinned ? "message.pin" : "message.unpin",
      {
        channelId: conversationId,
        messageId,
        ...(guildId ? { guildId } : {}),
        ...(safeAccountId ? { accountId: safeAccountId } : {}),
      },
      30000,
    );
  }

  async sendTyping(service, conversationId, guildId = "", accountId = "") {
    const safeAccountId = validateAccountId(accountId);
    return this.discordSidecar(service).request(
      "typing.start",
      {
        channelId: conversationId,
        ...(guildId ? { guildId } : {}),
        ...(safeAccountId ? { accountId: safeAccountId } : {}),
      },
      15000,
    );
  }

  async ackChannel(service, conversationId, messageId, accountId = "") {
    const safeAccountId = validateAccountId(accountId);
    return this.discordSidecar(service).request(
      "channel.ack",
      {
        channelId: conversationId,
        messageId,
        ...(safeAccountId ? { accountId: safeAccountId } : {}),
      },
      15000,
    );
  }

  async listMembers(
    service,
    conversationId,
    guildId = "",
    query = "",
    limit = 50,
    accountId = "",
  ) {
    const safeAccountId = validateAccountId(accountId);
    return this.discordSidecar(service).request(
      "members.list",
      {
        ...(conversationId ? { channelId: conversationId } : {}),
        ...(guildId ? { guildId } : {}),
        ...(query ? { query } : {}),
        ...(safeAccountId ? { accountId: safeAccountId } : {}),
        limit,
      },
      30000,
    );
  }

  async listFriends(service, accountId = "") {
    const safeAccountId = validateAccountId(accountId);
    return this.discordSidecar(service).request(
      "friends.list",
      safeAccountId ? { accountId: safeAccountId } : undefined,
      30000,
    );
  }

  async openDm(service, userId, accountId = "") {
    const safeAccountId = validateAccountId(accountId);
    const conv = await this.discordSidecar(service).request(
      "dm.open",
      { userId, ...(safeAccountId ? { accountId: safeAccountId } : {}) },
      30000,
    );
    this.invalidateConversations(service, safeAccountId);
    return conv;
  }

  async createThread(
    service,
    conversationId,
    name,
    messageId = "",
    guildId = "",
    accountId = "",
  ) {
    const safeAccountId = validateAccountId(accountId);
    const conv = await this.discordSidecar(service).request(
      "thread.create",
      {
        channelId: conversationId,
        name,
        ...(messageId ? { messageId } : {}),
        ...(guildId ? { guildId } : {}),
        ...(safeAccountId ? { accountId: safeAccountId } : {}),
      },
      30000,
    );
    this.invalidateConversations(service, safeAccountId);
    return conv;
  }

  async listEmojis(service, guildId = "", accountId = "") {
    const safeAccountId = validateAccountId(accountId);
    const params = {};
    if (guildId) params.guildId = guildId;
    if (safeAccountId) params.accountId = safeAccountId;
    return this.discordSidecar(service).request(
      "emojis.list",
      Object.keys(params).length > 0 ? params : undefined,
      15000,
    );
  }

  async refreshAttachments(service, urls, accountId = "", channelId = "", messageId = "") {
    const safeAccountId = validateAccountId(accountId);
    return this.discordSidecar(service).request(
      "attachments.refresh",
      {
        urls,
        ...(safeAccountId ? { accountId: safeAccountId } : {}),
        ...(channelId ? { channelId } : {}),
        ...(messageId ? { messageId } : {}),
      },
      30000,
    );
  }

  async fetchAttachment(service, conversationId, messageId, attachmentId, accountId = "") {
    const safeAccountId = validateAccountId(accountId);
    if (service === "googlemessages") {
      if (!this.googleMessages) {
        throw new Error("Local Google Messages bridge is not configured in this build.");
      }
      return this.googleMessages.fetchAttachment(
        conversationId,
        messageId,
        attachmentId,
        safeAccountId,
      );
    }
    throw new Error("Attachment downloads are not supported for this service.");
  }

  async receiptLookup(service, conversationId, actionId, accountId = "") {
    return (
      await this.sidecar(service).request("message.receipt", {
        channelId: conversationId,
        idempotencyKey: actionId,
        ...(service === "discord" && accountId ? { accountId } : {}),
      })
    )?.receipt;
  }

  async stopGoogleMessagesSidecar() {
    if (this.googleMessages) {
      await this.googleMessages.stopSidecar();
    }
  }

  close() {
    this.invalidateDiscordCaptcha();
    for (const client of Object.values(this.clients)) client.close();
    return Promise.all([
      this.googleMessages ? this.googleMessages.close() : Promise.resolve(),
      this.linkedin ? this.linkedin.close() : Promise.resolve(),
    ]);
  }
}

module.exports = {
  LocalChannels,
  resolveSidecarBinary,
  buildSidecarEnv,
  windowsBatchCommand,
};
