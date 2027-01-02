const fs = require("node:fs");
const path = require("node:path");
const { withoutBlobPrefix } = require("./browser-page-site.cjs");

const POLICY_FILENAME = "computer-local-policy.json";
const LOG_FILENAME = "computer-actions.jsonl";
const MAX_USER_DENIED_APPS = 100;
const MAX_USER_DENIED_ORIGINS = 100;
const MAX_COMPUTER_USE_ACCOUNTS = 50;
const MAX_ACCOUNT_LEN = 128;
const MAX_APP_ENTRY_LEN = 160;
const MAX_LOG_STRING_LEN = 512;
const MAX_LOG_BYTES = 512 * 1024;
const TRIM_LOG_LINES = 500;
const READ_TAIL_BYTES = 256 * 1024;

// Non-web browser schemes enforced locally on the Mac. The server cannot
// override these rules; browser actions targeting internal Chrome surfaces,
// extensions, or local files are refused before touching CDP.
const BUILTIN_DENIED_URL_SCHEMES = Object.freeze([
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
]);

// Hard-denied apps enforced locally on the Mac. The server cannot remove or
// override these entries; actions targeting them are refused before dispatch.
const BUILTIN_DENIED_APPS = Object.freeze([
  { id: "com.apple.keychainaccess", label: "Keychain Access" },
  { id: "com.apple.Passwords", label: "Passwords" },
  { id: "com.apple.systempreferences", label: "System Settings" },
  { id: "com.1password.1password", label: "1Password" },
  { id: "com.agilebits.onepassword7", label: "1Password 7" },
  { id: "com.bitwarden.desktop", label: "Bitwarden" },
  { id: "org.keepassxc.keepassxc", label: "KeePassXC" },
]);

// Surfaces the engine may never read or drive, whatever the app lists say:
// macOS sign-in and permission prompts, terminals (agents have their own
// shell), and this helper. The engine does not refuse all of these by itself.
const PROTECTED_SURFACES = Object.freeze({
  system: [
    "com.apple.securityagent",
    "com.apple.loginwindow",
    "com.apple.authorizationhost",
    "com.apple.keychainauthorizationhost",
    "com.apple.localauthentication",
    "com.apple.authenticationservices",
    "com.apple.coreservices.uiagent",
    "com.apple.accessibility.universalaccessauthwarn",
    "securityagent",
    "loginwindow",
    "authorizationhost",
    "coreautha",
    "coreauthd",
    "coreservicesuiagent",
    "universalaccessauthwarn",
    "usernotificationcenter",
    "system preferences",
  ],
  terminal: [
    "com.apple.terminal",
    "com.googlecode.iterm2",
    "com.mitchellh.ghostty",
    "com.github.wez.wezterm",
    "net.kovidgoyal.kitty",
    "org.alacritty",
    "dev.warp",
    "co.zeit.hyper",
    "terminal",
    "iterm",
    "iterm2",
    "ghostty",
    "wezterm",
    "wezterm-gui",
    "kitty",
    "alacritty",
    "warp",
    "hyper",
  ],
  self: [
    "ai.heyditto.computer-use",
    "ai.heyditto.computer-use.dev",
    "ditto computer use",
    "ditto computer use dev",
  ],
});
const PROTECTED_REASONS = {
  system: "macOS sign-in and permission prompts are left to you. Ask the user to do this step.",
  terminal: "Computer Use does not control terminal apps. Run the command in your own shell instead.",
  self: "Computer Use does not control itself.",
};

function protectedSurface(candidate) {
  return Object.keys(PROTECTED_SURFACES).find((kind) =>
    PROTECTED_SURFACES[kind].some(
      (token) => candidate === token || (token.includes(".") && candidate.startsWith(`${token}.`)),
    ),
  );
}

const BUILTIN_DENIED_TOKENS = new Set(
  BUILTIN_DENIED_APPS.flatMap((entry) => [
    entry.id.toLowerCase(),
    entry.label.toLowerCase(),
  ]),
);

const SECRET_KEY_FRAGMENTS = [
  "password",
  "passwd",
  "passphrase",
  "secret",
  "token",
  "apikey",
  "api_key",
  "credential",
  "authorization",
  "cookie",
  "private_key",
  "cvv",
  "cvc",
  "ssn",
  "pin",
];

const TYPED_TEXT_KEYS = new Set([
  "text",
  "value",
  "input",
  "keys",
  "chars",
  "content",
  "typed",
]);

function normalizeAppEntry(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_APP_ENTRY_LEN) return "";
  if (/[\r\n\0]/.test(trimmed)) return "";
  return trimmed;
}

function normalizeAccounts(raw) {
  if (!Array.isArray(raw)) return [];
  const valid = raw.filter(
    (uid) => typeof uid === "string" && uid && uid.length <= MAX_ACCOUNT_LEN,
  );
  return [...new Set(valid)].slice(-MAX_COMPUTER_USE_ACCOUNTS);
}

function normalizeOriginEntry(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.length > MAX_APP_ENTRY_LEN) return "";
  if (/[\r\n\0\s]/.test(trimmed)) return "";
  try {
    const withScheme = trimmed.includes("://") ? trimmed : `https://${trimmed}`;
    const u = new URL(withScheme);
    if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname) return "";
    return u.hostname.replace(/\.$/, "");
  } catch {
    return "";
  }
}

function extractUrlScheme(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim().toLowerCase();
  const match = /^([a-z][a-z0-9+.-]*:)/.exec(trimmed);
  return match ? match[1] : "";
}

function extractHostname(raw) {
  if (typeof raw !== "string" || !raw.trim()) return "";
  try {
    const trimmed = withoutBlobPrefix(raw);
    const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const u = new URL(withScheme);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return u.hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return "";
  }
}

function sanitizeArgs(args, isSecureField = false, depth = 0) {
  if (!args || typeof args !== "object" || Array.isArray(args) || depth > 5) {
    return {};
  }
  const actionLower =
    typeof args.action === "string" ? args.action.trim().toLowerCase() : "";
  const secure =
    isSecureField === true ||
    actionLower === "type" ||
    actionLower === "type_text" ||
    actionLower === "human_input" ||
    (typeof args.human_action === "string" &&
      args.human_action.trim().toLowerCase() === "type_text") ||
    args.isSecureField === true ||
    args.is_secure_field === true ||
    args.secureField === true ||
    args.secure_field === true ||
    (typeof args.elementRole === "string" &&
      /secure|password/i.test(args.elementRole)) ||
    (typeof args.role === "string" && /secure|password/i.test(args.role));

  const out = {};
  for (const [key, value] of Object.entries(args)) {
    const lower = key.toLowerCase();
    if (SECRET_KEY_FRAGMENTS.some((frag) => lower.includes(frag))) {
      out[key] = "[REDACTED]";
      continue;
    }
    // A single character is typed text too; named keys such as Enter are not.
    const typedCharacter =
      lower === "key" && typeof value === "string" && [...value].length === 1;
    if (secure && (TYPED_TEXT_KEYS.has(lower) || typedCharacter)) {
      out[key] = "[REDACTED]";
      continue;
    }
    if (typeof value === "string") {
      out[key] =
        value.length > MAX_LOG_STRING_LEN
          ? `${value.slice(0, MAX_LOG_STRING_LEN)}…`
          : value;
    } else if (Array.isArray(value)) {
      out[key] = value.slice(0, 32).map((item) => {
        if (typeof item === "string") {
          return item.length > MAX_LOG_STRING_LEN
            ? `${item.slice(0, MAX_LOG_STRING_LEN)}…`
            : item;
        }
        if (item && typeof item === "object" && !Array.isArray(item)) {
          return sanitizeArgs(item, secure, depth + 1);
        }
        return item;
      });
    } else if (value && typeof value === "object") {
      out[key] = sanitizeArgs(value, secure, depth + 1);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function extractTargetCandidates(args, target) {
  const candidates = [];
  const push = (val) => {
    if (typeof val !== "string") return;
    const clean = val.trim().toLowerCase();
    if (!clean) return;
    candidates.push(clean);
    const base = path.basename(clean);
    if (base && base !== clean) candidates.push(base);
    const stripped = base.endsWith(".app")
      ? base.slice(0, -4)
      : clean.endsWith(".app")
        ? clean.slice(0, -4)
        : "";
    if (stripped) candidates.push(stripped);
    // Also extract any enclosing `.app` bundle segment (e.g.
    // "/Applications/1Password.app/Contents/MacOS/1Password" -> "1password").
    for (const seg of clean.split(/[\\/]+/)) {
      if (seg.endsWith(".app") && seg.length > 4) {
        candidates.push(seg);
        candidates.push(seg.slice(0, -4));
      }
    }
  };
  if (target && typeof target === "object") {
    push(target.appBundleId);
    push(target.appName);
    for (const alias of Array.isArray(target.aliases) ? target.aliases : []) push(alias);
  }
  if (args && typeof args === "object" && !Array.isArray(args)) {
    push(args.appBundleId);
    push(args.app_bundle_id);
    push(args.bundleId);
    push(args.bundle_id);
    push(args.appName);
    push(args.app_name);
    push(args.app);
    push(args.application);
    push(args.name);
    // Opening a link or a bundle can launch an app the call never names.
    for (const url of Array.isArray(args.urls) ? args.urls : []) {
      if (typeof url !== "string") continue;
      if (/^\s*x-apple\.systempreferences:/i.test(url)) push("com.apple.systempreferences");
      // A web address names no app, whatever its path says.
      if (/^\s*https?:/i.test(url)) continue;
      let decoded = url;
      try {
        decoded = decodeURIComponent(url);
      } catch {}
      push(decoded);
    }
  }
  return candidates;
}

class ComputerLocalPolicy {
  constructor({ userDataDir, logsDir, now = () => new Date() } = {}) {
    if (!userDataDir) {
      throw new Error("ComputerLocalPolicy requires userDataDir");
    }
    this.userDataDir = userDataDir;
    this.logsDir = logsDir || path.join(userDataDir, "logs");
    this.policyFile = path.join(userDataDir, POLICY_FILENAME);
    this.logFile = path.join(this.logsDir, LOG_FILENAME);
    this.now = now;
    this.state = this.load();
  }

  load() {
    const defaults = {
      localStopped: false,
      localStoppedAt: null,
      localStoppedReason: null,
      deniedApps: [],
      deniedOrigins: [],
      computerUseAccounts: [],
    };
    const failClosed = {
      ...defaults,
      localStopped: true,
      localStoppedReason: "policy_file_unreadable",
    };
    let stat;
    try {
      stat = fs.lstatSync(this.policyFile);
    } catch (err) {
      if (err?.code === "ENOENT") return defaults;
      return failClosed;
    }
    if (!stat.isFile() || stat.size > 64 * 1024) return failClosed;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.policyFile, "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return failClosed;
      }
      const deniedApps = Array.isArray(parsed.deniedApps)
        ? [...new Set(parsed.deniedApps.map(normalizeAppEntry).filter(Boolean))].slice(
            0,
            MAX_USER_DENIED_APPS,
          )
        : [];
      const deniedOrigins = Array.isArray(parsed.deniedOrigins)
        ? [...new Set(parsed.deniedOrigins.map(normalizeOriginEntry).filter(Boolean))].slice(
            0,
            MAX_USER_DENIED_ORIGINS,
          )
        : [];
      return {
        localStopped: parsed.localStopped === true,
        localStoppedAt:
          typeof parsed.localStoppedAt === "string" ? parsed.localStoppedAt : null,
        localStoppedReason:
          typeof parsed.localStoppedReason === "string"
            ? parsed.localStoppedReason
            : null,
        browserControlEnabled: parsed.browserControlEnabled === true,
        deniedApps,
        deniedOrigins,
        computerUseAccounts: normalizeAccounts(parsed.computerUseAccounts),
      };
    } catch {
      return failClosed;
    }
  }

  persist() {
    fs.mkdirSync(this.userDataDir, { recursive: true, mode: 0o700 });
    const tmpFile = `${this.policyFile}.${process.pid}.${Date.now()}.tmp`;
    const payload = `${JSON.stringify(this.state, null, 2)}\n`;
    fs.writeFileSync(tmpFile, payload, { mode: 0o600 });
    fs.renameSync(tmpFile, this.policyFile);
  }

  status() {
    return {
      localStopped: this.state.localStopped === true,
      localStoppedAt: this.state.localStoppedAt,
      localStoppedReason: this.state.localStoppedReason,
      browserControlEnabled: this.state.browserControlEnabled === true,
      deniedApps: [...this.state.deniedApps],
      deniedOrigins: [...(this.state.deniedOrigins || [])],
      builtinDeniedApps: BUILTIN_DENIED_APPS.map((entry) => ({ ...entry })),
      builtinDeniedSchemes: [...BUILTIN_DENIED_URL_SCHEMES],
      logPath: this.logFile,
    };
  }

  /**
   * Persisted Mac-local opt-in for local browser automation (default OFF).
   * Cloud calls cannot enable this remotely; only a local toggle on this Mac can.
   */
  setBrowserControlEnabled(enabled) {
    this.state = {
      ...this.state,
      browserControlEnabled: enabled === true,
    };
    this.persist();
    this.appendLog({
      toolName: enabled === true ? "local_browser_enable" : "local_browser_disable",
      decision: "lifecycle",
      outcome: "succeeded",
    });
    return this.status();
  }

  /** True when this account turned Computer Use on here and has not turned it off. */
  isComputerUseOn(uid) {
    return !this.state.localStopped && this.state.computerUseAccounts.includes(uid);
  }

  /**
   * Remembers, for one Ditto account on this Mac, that the person turned
   * Computer Use on, so that Ditto turns it on again at the next launch.
   */
  setComputerUseOn(uid, on) {
    const others = this.state.computerUseAccounts.filter((entry) => entry !== uid);
    if (on !== true && others.length === this.state.computerUseAccounts.length) return;
    this.state = {
      ...this.state,
      computerUseAccounts: normalizeAccounts(on === true ? [...others, uid] : others),
    };
    this.persist();
    this.appendLog({
      toolName: on === true ? "computer_use_on" : "computer_use_off",
      decision: "lifecycle",
      outcome: "succeeded",
    });
  }

  /**
   * Kill Switch Layer 5: persists local STOP on disk. No server frame or RPC
   * can clear this flag; only an explicit local resume() on this Mac can.
   * It also forgets who turned Computer Use on, so resuming never turns it on.
   */
  stop(reason = "manual") {
    this.state = {
      ...this.state,
      localStopped: true,
      localStoppedAt: this.now().toISOString(),
      localStoppedReason:
        typeof reason === "string" && reason.trim() ? reason.trim() : "manual",
      computerUseAccounts: [],
    };
    this.persist();
    this.appendLog({
      toolName: "local_stop",
      decision: "lifecycle",
      outcome: "succeeded",
      reason: this.state.localStoppedReason,
    });
    return this.status();
  }

  resume() {
    this.state = {
      ...this.state,
      localStopped: false,
      localStoppedAt: null,
      localStoppedReason: null,
    };
    this.persist();
    this.appendLog({
      toolName: "local_resume",
      decision: "lifecycle",
      outcome: "succeeded",
    });
    return this.status();
  }

  setDeniedApps(apps) {
    const clean = Array.isArray(apps)
      ? [...new Set(apps.map(normalizeAppEntry).filter(Boolean))].slice(
          0,
          MAX_USER_DENIED_APPS,
        )
      : [];
    this.state = { ...this.state, deniedApps: clean };
    this.persist();
    return this.status();
  }

  addDeniedApp(entry) {
    const clean = normalizeAppEntry(entry);
    if (!clean) return this.status();
    const exists = this.state.deniedApps.some(
      (item) => item.toLowerCase() === clean.toLowerCase(),
    );
    if (exists) return this.status();
    return this.setDeniedApps([...this.state.deniedApps, clean]);
  }

  removeDeniedApp(entry) {
    const target = normalizeAppEntry(entry).toLowerCase();
    if (!target) return this.status();
    return this.setDeniedApps(
      this.state.deniedApps.filter((item) => item.toLowerCase() !== target),
    );
  }

  setDeniedOrigins(origins) {
    const clean = Array.isArray(origins)
      ? [...new Set(origins.map(normalizeOriginEntry).filter(Boolean))].slice(
          0,
          MAX_USER_DENIED_ORIGINS,
        )
      : [];
    this.state = { ...this.state, deniedOrigins: clean };
    this.persist();
    return this.status();
  }

  addDeniedOrigin(entry) {
    const clean = normalizeOriginEntry(entry);
    if (!clean) return this.status();
    const current = this.state.deniedOrigins || [];
    if (current.includes(clean)) return this.status();
    return this.setDeniedOrigins([...current, clean]);
  }

  removeDeniedOrigin(entry) {
    const target = normalizeOriginEntry(entry);
    if (!target) return this.status();
    return this.setDeniedOrigins(
      (this.state.deniedOrigins || []).filter((item) => item !== target),
    );
  }

  /**
   * Evaluates Mac-local browser rules that the server cannot override:
   * - Layer 5 local STOP
   * - Built-in denied browser schemes (`chrome://`, `chrome-extension://`, `file://`, `javascript:`, etc.)
   * - User-configured denied origins (exact host or subdomain match)
   * - Verified real CDP origin on non-navigation act calls
   * `target.owner` is the site a page belongs to when its address names none.
   */
  evaluateBrowser(toolName, args = {}, target = {}, options = {}) {
    if (this.state.localStopped) {
      return {
        allowed: false,
        code: "local_stopped",
        reason:
          "Local computer control is stopped on this Mac. Resume it locally on this Mac before retrying.",
      };
    }
    const isNavigation = Boolean(options && options.isNavigation === true);
    const isTabMeta = Boolean(options && options.isTabMeta === true);
    const rawCandidates = isNavigation
      ? [target?.destinationUrl]
      : isTabMeta
        ? [target?.destinationUrl]
        : [target?.url, target?.origin, target?.owner, target?.destinationUrl];
    const urlsToCheck = rawCandidates.filter(
      (v) => typeof v === "string" && v.trim().length > 0,
    );
    for (const raw of urlsToCheck) {
      const scheme = extractUrlScheme(raw);
      if (scheme && BUILTIN_DENIED_URL_SCHEMES.includes(scheme)) {
        return {
          allowed: false,
          code: "denied_locally",
          reason: `Refused locally: "${scheme}" browser surfaces are protected on this Mac.`,
        };
      }
    }
    const deniedHosts = this.state.deniedOrigins || [];
    if (deniedHosts.length > 0) {
      for (const raw of urlsToCheck) {
        const host = extractHostname(raw);
        if (!host) continue;
        for (const denied of deniedHosts) {
          if (host === denied || host.endsWith(`.${denied}`)) {
            return {
              allowed: false,
              code: "denied_locally",
              reason: `Refused locally: "${host}" is on this Mac's denied sites list.`,
            };
          }
        }
      }
    }
    if (options && options.requireVerifiedOrigin === true) {
      const realOrigin = typeof target?.origin === "string" ? target.origin.trim() : "";
      if (!realOrigin) {
        return {
          allowed: false,
          code: "denied_locally",
          reason:
            "Refused locally: real browser target origin could not be verified.",
        };
      }
    }
    return { allowed: true };
  }

  /**
   * Evaluates Mac-local rules that the server cannot override.
   */
  evaluate(toolName, args = {}, target = {}, options = {}) {
    if (this.state.localStopped) {
      return {
        allowed: false,
        code: "local_stopped",
        reason:
          "Local computer control is stopped on this Mac. Resume it locally on this Mac before retrying.",
      };
    }
    const candidates = extractTargetCandidates(args, target);
    const userDenied = new Set(
      this.state.deniedApps.map((item) => item.toLowerCase()),
    );
    for (const candidate of candidates) {
      const surface = protectedSurface(candidate);
      if (surface) {
        return {
          allowed: false,
          code: "denied_locally",
          reason: `Refused locally: ${PROTECTED_REASONS[surface]}`,
        };
      }
      for (const token of BUILTIN_DENIED_TOKENS) {
        if (
          candidate === token ||
          candidate.startsWith(`${token} `) ||
          candidate.startsWith(`${token}.`)
        ) {
          return {
            allowed: false,
            code: "denied_locally",
            reason: `Refused locally: "${candidate}" is protected by this Mac's built-in privacy list.`,
          };
        }
      }
      for (const denied of userDenied) {
        if (
          candidate === denied ||
          candidate.startsWith(`${denied} `) ||
          candidate.startsWith(`${denied}.`)
        ) {
          return {
            allowed: false,
            code: "denied_locally",
            reason: `Refused locally: "${candidate}" is on this Mac's denied apps list.`,
          };
        }
      }
    }
    if (options && options.requireVerifiedTarget === true) {
      const hasTrustedIdentity =
        Boolean(target && target.verified === true) &&
        typeof target.appBundleId === "string" &&
        Boolean(target.appBundleId.trim());
      if (!hasTrustedIdentity) {
        return {
          allowed: false,
          code: "denied_locally",
          reason:
            "Refused locally: target application identity could not be verified.",
        };
      }
    }
    return { allowed: true };
  }

  appendLog(entry) {
    try {
      fs.mkdirSync(this.logsDir, { recursive: true, mode: 0o700 });
      const toolLower = String(entry.toolName || "").toLowerCase();
      const redactTyped =
        entry.isSecureField === true ||
        /(^|_)(type|insert_text|paste_secret|type_password)/.test(toolLower) ||
        toolLower.includes("type_text");
      const record = {
        ts: this.now().toISOString(),
        toolName: String(entry.toolName || ""),
        decision: String(entry.decision || ""),
        outcome: String(entry.outcome || ""),
        code: entry.code ? String(entry.code) : undefined,
        reason: entry.reason ? String(entry.reason) : undefined,
        targetApp: entry.targetApp ? String(entry.targetApp) : undefined,
        targetOrigin: entry.targetOrigin ? String(entry.targetOrigin) : undefined,
        args: entry.args ? sanitizeArgs(entry.args, redactTyped) : undefined,
      };
      fs.appendFileSync(this.logFile, `${JSON.stringify(record)}\n`, {
        mode: 0o600,
      });
      this.trimLogIfNeeded();
    } catch {
      // Never block safety enforcement on log I/O failure.
    }
  }

  trimLogIfNeeded() {
    try {
      const stat = fs.statSync(this.logFile);
      if (stat.size <= MAX_LOG_BYTES) return;
      const tail = this.readTailText(READ_TAIL_BYTES);
      const lines = tail.split("\n").filter(Boolean).slice(-TRIM_LOG_LINES);
      const tmpFile = `${this.logFile}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpFile, `${lines.join("\n")}\n`, { mode: 0o600 });
      fs.renameSync(tmpFile, this.logFile);
    } catch {
      // Best-effort rotation; never block safety enforcement.
    }
  }

  readTailText(maxBytes) {
    const stat = fs.statSync(this.logFile);
    if (stat.size === 0) return "";
    const bytesToRead = Math.min(stat.size, maxBytes);
    const start = stat.size - bytesToRead;
    const fd = fs.openSync(this.logFile, "r");
    try {
      const buf = Buffer.alloc(bytesToRead);
      fs.readSync(fd, buf, 0, bytesToRead, start);
      let text = buf.toString("utf8");
      if (start > 0) {
        const nl = text.indexOf("\n");
        if (nl >= 0) text = text.slice(nl + 1);
      }
      return text;
    } finally {
      fs.closeSync(fd);
    }
  }

  readLog(limit = 50) {
    const capped = Math.max(1, Math.min(200, Number(limit) || 50));
    try {
      const content = this.readTailText(READ_TAIL_BYTES);
      const lines = content.trim().split("\n").filter(Boolean);
      const slice = lines.slice(-capped).reverse();
      const parsed = [];
      for (const line of slice) {
        try {
          parsed.push(JSON.parse(line));
        } catch {
          // Skip malformed lines.
        }
      }
      return parsed;
    } catch {
      return [];
    }
  }
}

module.exports = {
  BUILTIN_DENIED_APPS,
  BUILTIN_DENIED_URL_SCHEMES,
  ComputerLocalPolicy,
  sanitizeArgs,
};
