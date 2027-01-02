const fs = require("node:fs");
const path = require("node:path");
const { withoutBlobPrefix } = require("./browser-page-site.cjs");

const SETTINGS_FILENAME = "browser-settings.json";
const MAX_SITE_RULES = 100;
const MAX_PATTERN_LEN = 160;
const MAX_DOWNLOAD_HISTORY = 200;
const MAX_BROWSING_HISTORY = 300;
const MAX_PATH_LEN = 1024;

const VALID_ENGINES = new Set(["system-chrome", "ditto-electron"]);
const VALID_OPEN_DESTINATIONS = new Set(["ditto", "system"]);
const VALID_ANNOTATION_MODES = new Set(["always", "on_demand", "never"]);
const VALID_HISTORY_ACCESS = new Set(["always_ask", "allow", "deny"]);
const VALID_PERMISSION_MODES = new Set(["allow", "ask", "deny"]);
const PERMISSION_CAPABILITIES = Object.freeze(["browsing", "downloads", "uploads", "posting"]);

const AUTONOMOUS_SOCIAL_HOST_ORIGINS = new Map([
  ["x.com", "https://x.com"],
  ["www.x.com", "https://x.com"],
  ["mobile.x.com", "https://x.com"],
  ["twitter.com", "https://x.com"],
  ["www.twitter.com", "https://x.com"],
  ["instagram.com", "https://www.instagram.com"],
  ["www.instagram.com", "https://www.instagram.com"],
]);

const DEFAULT_PERMISSIONS = Object.freeze({
  browsing: "allow",
  downloads: "allow",
  uploads: "ask",
  posting: "ask",
});

const FAIL_CLOSED_PERMISSIONS = Object.freeze({
  browsing: "deny",
  downloads: "deny",
  uploads: "deny",
  posting: "deny",
});

function createDefaultSettings() {
  return {
    version: 1,
    engine: "system-chrome",
    webLinkOpenDestination: "ditto",
    localUrlOpenDestination: "ditto",
    showFullUrl: false,
    annotationScreenshots: "always",
    downloadLocation: "",
    askWhereToSaveDownloads: false,
    historyAccess: "always_ask",
    useSiteToolsByDefault: true,
    developerFullCdp: false,
    defaultPermissions: { ...DEFAULT_PERMISSIONS },
    sitePermissions: [],
    downloadHistory: [],
    browsingHistory: [],
  };
}

function normalizePermissionMode(raw, fallback) {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim().toLowerCase();
  if (VALID_PERMISSION_MODES.has(trimmed)) return trimmed;
  return fallback;
}

function normalizeSitePattern(raw) {
  if (typeof raw !== "string") return "";
  let value = raw.trim().toLowerCase();
  if (!value || value.length > MAX_PATTERN_LEN) return "";
  if (/[\r\n\0\s]/.test(value)) return "";

  // Accept full http(s) URLs and normalize to hostname.
  if (value.startsWith("http://") || value.startsWith("https://")) {
    try {
      const parsed = new URL(value);
      value = parsed.hostname.toLowerCase();
    } catch {
      return "";
    }
  } else {
    // Strip trailing path or port if someone pasted host/path.
    value = value.replace(/\/.*$/, "").replace(/:\d+$/, "");
  }

  // Allow exact hostnames (`x.com`, `docs.example.com`) or single leading wildcard (`*.example.com`).
  if (value.startsWith("*.")) {
    const rest = value.slice(2);
    if (!rest || !rest.includes(".") || !/^[a-z0-9.-]+$/.test(rest)) return "";
    if (rest.startsWith(".") || rest.endsWith(".") || rest.includes("..")) return "";
    return `*.${rest}`;
  }
  if (!/^[a-z0-9.-]+$/.test(value)) return "";
  if (value.startsWith(".") || value.endsWith(".") || value.includes("..")) return "";
  if (!value.includes(".") && value !== "localhost") return "";
  return value;
}

function normalizeDownloadLocation(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_PATH_LEN) return "";
  if (/[\r\n\0]/.test(trimmed)) return "";
  return trimmed;
}

function extractHostname(urlOrOrigin) {
  if (typeof urlOrOrigin !== "string") return "";
  const trimmed = withoutBlobPrefix(urlOrOrigin);
  if (!trimmed) return "";
  try {
    const parsed = trimmed.includes("://") ? new URL(trimmed) : new URL(`https://${trimmed}`);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return "";
  }
}

function matchSitePattern(hostname, pattern) {
  if (!hostname || !pattern) return 0;
  if (hostname === pattern) {
    // Exact host match has highest specificity.
    return 1000 + pattern.length;
  }
  if (pattern.startsWith("*.")) {
    const suffix = pattern.slice(2);
    if (hostname === suffix || hostname.endsWith(`.${suffix}`)) {
      return 500 + suffix.length;
    }
  }
  return 0;
}

function sanitizePermissionBlock(raw, fallback) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    browsing: normalizePermissionMode(src.browsing, fallback.browsing),
    downloads: normalizePermissionMode(src.downloads, fallback.downloads),
    uploads: normalizePermissionMode(src.uploads, fallback.uploads),
    posting: normalizePermissionMode(src.posting, fallback.posting),
  };
}

function sanitizeSiteRule(raw, defaults) {
  if (!raw || typeof raw !== "object") return null;
  const pattern = normalizeSitePattern(raw.pattern);
  if (!pattern) return null;
  return {
    pattern,
    browsing: normalizePermissionMode(raw.browsing, defaults.browsing),
    downloads: normalizePermissionMode(raw.downloads, defaults.downloads),
    uploads: normalizePermissionMode(raw.uploads, defaults.uploads),
    posting: normalizePermissionMode(raw.posting, defaults.posting),
  };
}

function sanitizeHistoryList(raw, maxItems, mapper) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (out.length >= maxItems) break;
    const mapped = mapper(item);
    if (mapped) out.push(mapped);
  }
  return out;
}

function sanitizeDownloadItem(raw) {
  if (!raw || typeof raw !== "object") return null;
  const filename = typeof raw.filename === "string" ? raw.filename.trim().slice(0, 260) : "";
  const filePath = normalizeDownloadLocation(raw.path || "");
  if (!filename && !filePath) return null;
  return {
    id:
      typeof raw.id === "string" && raw.id.trim()
        ? raw.id.trim().slice(0, 64)
        : `dl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    filename: filename || path.basename(filePath),
    path: filePath,
    url: typeof raw.url === "string" ? raw.url.trim().slice(0, 512) : "",
    origin: typeof raw.origin === "string" ? raw.origin.trim().slice(0, 200) : "",
    bytes: Number.isFinite(Number(raw.bytes)) && Number(raw.bytes) >= 0 ? Number(raw.bytes) : 0,
    createdAt:
      typeof raw.createdAt === "string" && raw.createdAt.trim()
        ? raw.createdAt.trim()
        : new Date().toISOString(),
  };
}

function sanitizeBrowsingHistoryItem(raw) {
  if (!raw || typeof raw !== "object") return null;
  const url = typeof raw.url === "string" ? raw.url.trim().slice(0, 512) : "";
  if (!url) return null;
  return {
    id:
      typeof raw.id === "string" && raw.id.trim()
        ? raw.id.trim().slice(0, 64)
        : `hist-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    url,
    origin: typeof raw.origin === "string" ? raw.origin.trim().slice(0, 200) : "",
    title: typeof raw.title === "string" ? raw.title.trim().slice(0, 240) : "",
    visitedAt:
      typeof raw.visitedAt === "string" && raw.visitedAt.trim()
        ? raw.visitedAt.trim()
        : new Date().toISOString(),
  };
}

function assertNotSymlink(targetPath) {
  try {
    const stat = fs.lstatSync(targetPath);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing to read or write symlinked browser settings path: ${targetPath}`);
    }
  } catch (err) {
    if (err && err.code === "ENOENT") return;
    throw err;
  }
}

class BrowserSettingsStore {
  constructor(options = {}) {
    this.dataDir = options.dataDir ? path.resolve(options.dataDir) : "";
    this.filePath = this.dataDir ? path.join(this.dataDir, SETTINGS_FILENAME) : "";
    this.state = createDefaultSettings();
    this.listeners = new Set();
    if (this.filePath) {
      this._loadFromDisk();
    }
  }

  _loadFromDisk() {
    if (!this.filePath) return;
    try {
      assertNotSymlink(this.filePath);
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, "utf8");
      const parsed = JSON.parse(raw);
      this.state = this._sanitizeState(parsed);
    } catch {
      // Fail closed when an existing settings file is corrupt or unreadable
      // so previously saved per-site deny rules are never weakened into
      // permissive defaults.
      const failClosed = createDefaultSettings();
      failClosed.defaultPermissions = { ...FAIL_CLOSED_PERMISSIONS };
      failClosed.historyAccess = "deny";
      failClosed.useSiteToolsByDefault = false;
      failClosed.developerFullCdp = false;
      this.state = failClosed;
    }
  }

  _persistToDisk() {
    if (!this.dataDir || !this.filePath) return;
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    assertNotSymlink(this.dataDir);
    assertNotSymlink(this.filePath);
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    assertNotSymlink(tmpPath);
    fs.writeFileSync(tmpPath, `${JSON.stringify(this.state, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
    try {
      fs.chmodSync(this.filePath, 0o600);
    } catch {
      // Best-effort on Windows/non-POSIX filesystems.
    }
  }

  _sanitizeState(raw) {
    const base = createDefaultSettings();
    if (!raw || typeof raw !== "object") return base;
    const defaultPermissions = sanitizePermissionBlock(raw.defaultPermissions, base.defaultPermissions);
    const siteMap = new Map();
    if (Array.isArray(raw.sitePermissions)) {
      for (const entry of raw.sitePermissions) {
        if (siteMap.size >= MAX_SITE_RULES) break;
        const rule = sanitizeSiteRule(entry, defaultPermissions);
        if (rule) siteMap.set(rule.pattern, rule);
      }
    }
    return {
      version: 1,
      engine: VALID_ENGINES.has(raw.engine) ? raw.engine : base.engine,
      webLinkOpenDestination: VALID_OPEN_DESTINATIONS.has(raw.webLinkOpenDestination)
        ? raw.webLinkOpenDestination
        : base.webLinkOpenDestination,
      localUrlOpenDestination: VALID_OPEN_DESTINATIONS.has(raw.localUrlOpenDestination)
        ? raw.localUrlOpenDestination
        : base.localUrlOpenDestination,
      showFullUrl: Boolean(raw.showFullUrl),
      annotationScreenshots: VALID_ANNOTATION_MODES.has(raw.annotationScreenshots)
        ? raw.annotationScreenshots
        : base.annotationScreenshots,
      downloadLocation: normalizeDownloadLocation(raw.downloadLocation),
      askWhereToSaveDownloads: Boolean(raw.askWhereToSaveDownloads),
      historyAccess: VALID_HISTORY_ACCESS.has(raw.historyAccess)
        ? raw.historyAccess
        : base.historyAccess,
      useSiteToolsByDefault:
        typeof raw.useSiteToolsByDefault === "boolean"
          ? raw.useSiteToolsByDefault
          : base.useSiteToolsByDefault,
      developerFullCdp: Boolean(raw.developerFullCdp),
      defaultPermissions,
      sitePermissions: Array.from(siteMap.values()),
      downloadHistory: sanitizeHistoryList(
        raw.downloadHistory,
        MAX_DOWNLOAD_HISTORY,
        sanitizeDownloadItem,
      ),
      browsingHistory: sanitizeHistoryList(
        raw.browsingHistory,
        MAX_BROWSING_HISTORY,
        sanitizeBrowsingHistoryItem,
      ),
    };
  }

  _emit() {
    const snapshot = this.getSettings();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // Never allow listener errors to break persistence.
      }
    }
  }

  onChange(listener) {
    if (typeof listener !== "function") return () => {};
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSettings() {
    return {
      ...this.state,
      defaultPermissions: { ...this.state.defaultPermissions },
      sitePermissions: this.state.sitePermissions.map((r) => ({ ...r })),
      downloadHistory: this.state.downloadHistory.map((d) => ({ ...d })),
      browsingHistory: this.state.browsingHistory.map((h) => ({ ...h })),
    };
  }

  updateSettings(patch = {}) {
    if (!patch || typeof patch !== "object") {
      return this.getSettings();
    }
    const merged = {
      ...this.state,
      ...patch,
      defaultPermissions:
        patch.defaultPermissions && typeof patch.defaultPermissions === "object"
          ? { ...this.state.defaultPermissions, ...patch.defaultPermissions }
          : this.state.defaultPermissions,
      sitePermissions: Array.isArray(patch.sitePermissions)
        ? patch.sitePermissions
        : this.state.sitePermissions,
      downloadHistory: Array.isArray(patch.downloadHistory)
        ? patch.downloadHistory
        : this.state.downloadHistory,
      browsingHistory: Array.isArray(patch.browsingHistory)
        ? patch.browsingHistory
        : this.state.browsingHistory,
    };
    this.state = this._sanitizeState(merged);
    this._persistToDisk();
    this._emit();
    return this.getSettings();
  }

  upsertSitePermission(ruleInput) {
    const rule = sanitizeSiteRule(ruleInput, this.state.defaultPermissions);
    if (!rule) {
      throw new Error(
        "Invalid website pattern. Use a domain like example.com or wildcard like *.example.com.",
      );
    }
    const next = this.state.sitePermissions.filter((r) => r.pattern !== rule.pattern);
    if (next.length >= MAX_SITE_RULES) {
      throw new Error(`Maximum of ${MAX_SITE_RULES} custom website permission rules reached.`);
    }
    next.push(rule);
    next.sort((a, b) => a.pattern.localeCompare(b.pattern));
    this.state = {
      ...this.state,
      sitePermissions: next,
    };
    this._persistToDisk();
    this._emit();
    return this.getSettings();
  }

  removeSitePermission(patternInput) {
    const pattern = normalizeSitePattern(patternInput);
    if (!pattern) return this.getSettings();
    this.state = {
      ...this.state,
      sitePermissions: this.state.sitePermissions.filter((r) => r.pattern !== pattern),
    };
    this._persistToDisk();
    this._emit();
    return this.getSettings();
  }

  resolveSitePermissions(urlOrOrigin) {
    const hostname = extractHostname(urlOrOrigin);
    let bestScore = 0;
    let bestRule = null;
    if (hostname) {
      for (const rule of this.state.sitePermissions) {
        const score = matchSitePattern(hostname, rule.pattern);
        if (score > bestScore) {
          bestScore = score;
          bestRule = rule;
        }
      }
    }
    if (bestRule) {
      return {
        matchedPattern: bestRule.pattern,
        browsing: bestRule.browsing,
        downloads: bestRule.downloads,
        uploads: bestRule.uploads,
        posting: bestRule.posting,
      };
    }
    return {
      matchedPattern: "default",
      ...this.state.defaultPermissions,
    };
  }

  checkPermission(urlOrOrigin, capability) {
    if (!PERMISSION_CAPABILITIES.includes(capability)) {
      return "deny";
    }
    const resolved = this.resolveSitePermissions(urlOrOrigin);
    return resolved[capability] || "deny";
  }

  getAutonomousSocialOrigins() {
    const origins = new Set();
    for (const rule of this.state.sitePermissions) {
      if (rule.posting !== "allow") continue;
      const mapped = AUTONOMOUS_SOCIAL_HOST_ORIGINS.get(rule.pattern);
      if (mapped) {
        origins.add(mapped);
      }
    }
    return Array.from(origins).sort();
  }

  recordDownload(item) {
    const sanitized = sanitizeDownloadItem(item);
    if (!sanitized) return null;
    const next = [sanitized, ...this.state.downloadHistory.filter((d) => d.id !== sanitized.id)].slice(
      0,
      MAX_DOWNLOAD_HISTORY,
    );
    this.state = { ...this.state, downloadHistory: next };
    this._persistToDisk();
    this._emit();
    return sanitized;
  }

  clearDownloadHistory() {
    this.state = { ...this.state, downloadHistory: [] };
    this._persistToDisk();
    this._emit();
    return this.getSettings();
  }

  recordBrowsingHistory(item) {
    const sanitized = sanitizeBrowsingHistoryItem(item);
    if (!sanitized) return null;
    const next = [
      sanitized,
      ...this.state.browsingHistory.filter((h) => h.url !== sanitized.url),
    ].slice(0, MAX_BROWSING_HISTORY);
    this.state = { ...this.state, browsingHistory: next };
    this._persistToDisk();
    this._emit();
    return sanitized;
  }

  clearBrowsingHistory() {
    this.state = { ...this.state, browsingHistory: [] };
    this._persistToDisk();
    this._emit();
    return this.getSettings();
  }
}

module.exports = {
  BrowserSettingsStore,
  DEFAULT_PERMISSIONS,
  PERMISSION_CAPABILITIES,
  createDefaultSettings,
  normalizeSitePattern,
  extractHostname,
  matchSitePattern,
};
