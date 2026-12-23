"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { SYNC_DISCLOSURE, ensureSafeProfileDir } = require("./browser-runtime.cjs");
const {
  decryptChromiumValue,
  deriveChromiumAesKey,
  encryptChromiumV10Value,
  readMacKeychainPassword,
  readWindowsChromiumMasterKey,
  sha256Hex,
  zeroBuffer,
} = require("./browser-import-crypto.cjs");
const {
  SAFARI_BROWSER_ID,
  discoverSafariProfile,
  stageAndReadSafariImport,
} = require("./safari-browser-importer.cjs");

const MANIFEST_FILENAME = ".ditto-import-manifest.json";
const MANIFEST_VERSION = 1;
const CHROME_EPOCH_OFFSET_SECONDS = 11644473600; // Seconds between 1601-01-01 and 1970-01-01
const COOKIE_BATCH_SIZE = 200;
const MAX_CONSECUTIVE_COOKIE_CDP_FAILURES = 20;
const MAX_HISTORY_URLS = 25_000;
const MAX_HISTORY_VISITS = 50_000;
const MAX_AVATAR_BYTES = 256 * 1024;
const EXTENSION_ID_PATTERN = /^[a-p]{32}$/;
const CWS_DETAIL_BASE = "https://chromewebstore.google.com/detail/";

const SOURCE_BROWSERS = Object.freeze([
  {
    id: "chrome",
    name: "Google Chrome",
    keychainService: "Chrome Safe Storage",
    keychainAccount: "Chrome",
    macRelPath: ["Library", "Application Support", "Google", "Chrome"],
    winRelPath: ["Google", "Chrome", "User Data"],
  },
  {
    id: "brave",
    name: "Brave Browser",
    keychainService: "Brave Safe Storage",
    keychainAccount: "Brave",
    macRelPath: ["Library", "Application Support", "BraveSoftware", "Brave-Browser"],
    winRelPath: ["BraveSoftware", "Brave-Browser", "User Data"],
  },
  {
    id: "arc",
    name: "Arc",
    keychainService: "Arc Safe Storage",
    keychainAccount: "Arc",
    macRelPath: ["Library", "Application Support", "Arc", "User Data"],
    winRelPath: [
      "Packages",
      "TheBrowserCompany.Arc_ttt1ap7aakyb4",
      "LocalCache",
      "Local",
      "Arc",
      "User Data",
    ],
  },
  {
    id: "edge",
    name: "Microsoft Edge",
    keychainService: "Microsoft Edge Safe Storage",
    keychainAccount: "Microsoft Edge",
    macRelPath: ["Library", "Application Support", "Microsoft Edge"],
    winRelPath: ["Microsoft", "Edge", "User Data"],
  },
  {
    id: "vivaldi",
    name: "Vivaldi",
    keychainService: "Vivaldi Safe Storage",
    keychainAccount: "Vivaldi",
    macRelPath: ["Library", "Application Support", "Vivaldi"],
    winRelPath: ["Vivaldi", "User Data"],
  },
]);

const TARGET_KEYCHAIN_BY_BROWSER_ID = Object.freeze({
  chrome: { service: "Chrome Safe Storage", account: "Chrome" },
  "chrome-canary": { service: "Chrome Safe Storage", account: "Chrome" },
  brave: { service: "Brave Safe Storage", account: "Brave" },
  edge: { service: "Microsoft Edge Safe Storage", account: "Microsoft Edge" },
  vivaldi: { service: "Vivaldi Safe Storage", account: "Vivaldi" },
  chromium: { service: "Chromium Safe Storage", account: "Chromium" },
});

const SAME_SITE_MAP = Object.freeze({
  0: "None",
  1: "Lax",
  2: "Strict",
});

const PRIORITY_MAP = Object.freeze({
  0: "Low",
  1: "Medium",
  2: "High",
});

const SOURCE_SCHEME_MAP = Object.freeze({
  1: "NonSecure",
  2: "Secure",
});

function isSafeChildSegment(name) {
  if (typeof name !== "string" || !name.trim()) return false;
  if (name === "." || name === "..") return false;
  if (/[/\\\0]/.test(name)) return false;
  return true;
}

function pathsMatch(a, b) {
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function resolveSafeChildDir(rootDir, childName) {
  if (!isSafeChildSegment(childName)) return null;
  try {
    const realRoot = fs.realpathSync(rootDir);
    const candidate = path.join(realRoot, childName);
    const stat = fs.lstatSync(candidate);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return null;
    const realCandidate = fs.realpathSync(candidate);
    if (!pathsMatch(realCandidate, path.join(realRoot, childName))) return null;
    return realCandidate;
  } catch {
    return null;
  }
}

function resolveSafeRegularFile(dirPath, ...segments) {
  for (const seg of segments) {
    if (!isSafeChildSegment(seg)) return null;
  }
  try {
    const realDir = fs.realpathSync(dirPath);
    let current = realDir;
    for (let i = 0; i < segments.length; i += 1) {
      const next = path.join(current, segments[i]);
      const stat = fs.lstatSync(next);
      if (stat.isSymbolicLink()) return null;
      if (i < segments.length - 1) {
        if (!stat.isDirectory()) return null;
      } else if (!stat.isFile()) {
        return null;
      }
      current = next;
    }
    const realTarget = fs.realpathSync(current);
    if (!pathsMatch(realTarget, path.join(realDir, ...segments))) return null;
    return realTarget;
  } catch {
    return null;
  }
}

function detectImageMime(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "image/png";
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

function readAvatarDataUrl(profileDir, fileName) {
  if (!isSafeChildSegment(fileName)) return null;
  const fullPath = resolveSafeRegularFile(profileDir, fileName);
  if (!fullPath) return null;
  try {
    const stat = fs.statSync(fullPath);
    if (stat.size <= 0 || stat.size > MAX_AVATAR_BYTES) return null;
    const bytes = fs.readFileSync(fullPath);
    const mime = detectImageMime(bytes);
    if (!mime) return null;
    return `data:${mime};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}

function findCookiesDbPath(profileDir) {
  return (
    resolveSafeRegularFile(profileDir, "Cookies") ||
    resolveSafeRegularFile(profileDir, "Network", "Cookies")
  );
}

function resolveBrowserUserDataDir(browserDef, { platform, homeDir, env = process.env }) {
  if (typeof browserDef.userDataDir === "string" && browserDef.userDataDir.trim()) {
    return browserDef.userDataDir.trim();
  }
  if (platform === "darwin" && Array.isArray(browserDef.macRelPath)) {
    return path.join(homeDir, ...browserDef.macRelPath);
  }
  if (platform === "win32" && Array.isArray(browserDef.winRelPath)) {
    const localAppData =
      (typeof env?.LOCALAPPDATA === "string" && env.LOCALAPPDATA.trim()) ||
      path.join(homeDir, "AppData", "Local");
    return path.join(localAppData, ...browserDef.winRelPath);
  }
  return "";
}

function buildSourceBrowserList(customBrowsers) {
  if (Array.isArray(customBrowsers) && customBrowsers.length > 0) {
    return customBrowsers;
  }
  return SOURCE_BROWSERS;
}

function createBrowserDataAccessError(browserName) {
  const err = new Error(
    `macOS is blocking Ditto from reading ${browserName}. Open System Settings > Privacy & Security > Files & Folders, turn on ${browserName} under Ditto, then try again.`,
  );
  err.code = "browser_data_access_required";
  return err;
}

/**
 * macOS 27 refuses reads of other browsers' data folders without prompting:
 * stat() succeeds while open() fails with EPERM. The refused read is also what
 * adds the browser's switch under Ditto in System Settings > Files & Folders.
 */
function isBrowserDataAccessBlocked(userDataDir, platform, fsImpl = fs) {
  if (platform !== "darwin") return false;
  let fd;
  try {
    fd = fsImpl.openSync(userDataDir, "r");
    return false;
  } catch (err) {
    return err?.code === "EPERM";
  } finally {
    if (typeof fd === "number") fsImpl.closeSync(fd);
  }
}

function readJsonFileSafe(filePath, maxBytes = 16 * 1024 * 1024) {
  try {
    const stat = fs.lstatSync(filePath);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > maxBytes) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

/**
 * Discovers Chromium-family browser profiles (Chrome, Brave, Arc, Edge) on disk
 * from each browser's `Local State` (`profile.info_cache`) with a `Default` fallback.
 * Returns only non-secret display metadata (profile name, email, avatar, available categories).
 */
function discoverImportProfiles(deps = {}) {
  const platform = deps.platform ?? process.platform;
  const homeDir = deps.homeDir ?? os.homedir();
  const env = deps.env ?? process.env;
  const browsers = buildSourceBrowserList(deps.sourceBrowsers);
  const profiles = [];

  for (const browser of browsers) {
    const userDataDir = resolveBrowserUserDataDir(browser, { platform, homeDir, env });
    if (!userDataDir) continue;
    let rootStat;
    try {
      rootStat = fs.lstatSync(userDataDir);
    } catch {
      continue;
    }
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) continue;

    if (isBrowserDataAccessBlocked(userDataDir, platform, deps.fsImpl)) {
      // Profile names live in the blocked folder, so list the browser once until
      // the user allows access.
      profiles.push({
        id: `${browser.id}:Default`,
        browserId: browser.id,
        browserName: browser.name,
        keychainService: browser.keychainService,
        keychainAccount: browser.keychainAccount || browser.name,
        profileDirName: "Default",
        displayName: browser.name,
        email: "",
        avatarDataUrl: null,
        available: {
          cookies: true,
          bookmarks: true,
          history: true,
          passwords: true,
          extensions: true,
        },
        requiresBrowserDataAccess: true,
        _profileDir: path.join(userDataDir, "Default"),
        _userDataDir: userDataDir,
      });
      continue;
    }

    const localStatePath = resolveSafeRegularFile(userDataDir, "Local State");
    const localState = localStatePath ? readJsonFileSafe(localStatePath) : null;
    const infoCache =
      localState &&
      typeof localState === "object" &&
      localState.profile &&
      typeof localState.profile === "object" &&
      localState.profile.info_cache &&
      typeof localState.profile.info_cache === "object" &&
      !Array.isArray(localState.profile.info_cache)
        ? localState.profile.info_cache
        : null;

    const candidateEntries = [];
    if (infoCache && Object.keys(infoCache).length > 0) {
      for (const [dirName, meta] of Object.entries(infoCache)) {
        if (!isSafeChildSegment(dirName)) continue;
        candidateEntries.push({
          dirName,
          meta: meta && typeof meta === "object" && !Array.isArray(meta) ? meta : {},
        });
      }
    } else {
      candidateEntries.push({ dirName: "Default", meta: {} });
    }

    for (const entry of candidateEntries) {
      const profileDir = resolveSafeChildDir(userDataDir, entry.dirName);
      if (!profileDir) continue;

      const available = {
        cookies: Boolean(findCookiesDbPath(profileDir)),
        bookmarks: Boolean(resolveSafeRegularFile(profileDir, "Bookmarks")),
        history: Boolean(resolveSafeRegularFile(profileDir, "History")),
        passwords: Boolean(resolveSafeRegularFile(profileDir, "Login Data")),
        extensions: Boolean(
          resolveSafeRegularFile(profileDir, "Preferences") ||
            resolveSafeRegularFile(profileDir, "Secure Preferences"),
        ),
      };

      if (
        !available.cookies &&
        !available.bookmarks &&
        !available.history &&
        !available.passwords &&
        !available.extensions
      ) {
        continue;
      }

      const meta = entry.meta;
      const displayName =
        (typeof meta.name === "string" && meta.name.trim()) ||
        (typeof meta.gaia_name === "string" && meta.gaia_name.trim()) ||
        (typeof meta.shortcut_name === "string" && meta.shortcut_name.trim()) ||
        entry.dirName;
      const email =
        typeof meta.user_name === "string" && meta.user_name.trim()
          ? meta.user_name.trim()
          : "";
      const avatarDataUrl =
        typeof meta.gaia_picture_file_name === "string"
          ? readAvatarDataUrl(profileDir, meta.gaia_picture_file_name)
          : null;

      profiles.push({
        id: `${browser.id}:${entry.dirName}`,
        browserId: browser.id,
        browserName: browser.name,
        keychainService: browser.keychainService,
        keychainAccount: browser.keychainAccount || browser.name,
        profileDirName: entry.dirName,
        displayName,
        email,
        avatarDataUrl,
        available,
        _profileDir: profileDir,
        _userDataDir: userDataDir,
      });
    }
  }

  const includeSafari =
    deps.includeSafari !== false &&
    (Boolean(deps.safariDir) || !Array.isArray(deps.sourceBrowsers));
  if (includeSafari) {
    const safariProfile = discoverSafariProfile({
      platform,
      homeDir,
      safariDir: deps.safariDir,
      fsImpl: deps.fsImpl,
    });
    if (safariProfile) {
      profiles.push(safariProfile);
    }
  }

  return profiles;
}

function toPublicProfile(profile) {
  return {
    id: profile.id,
    browserId: profile.browserId,
    browserName: profile.browserName,
    keychainService: profile.keychainService,
    profileDirName: profile.profileDirName,
    displayName: profile.displayName,
    email: profile.email,
    avatarDataUrl: profile.avatarDataUrl,
    available: { ...profile.available },
    requiresFullDiskAccess: Boolean(profile.requiresFullDiskAccess),
    requiresBrowserDataAccess: Boolean(profile.requiresBrowserDataAccess),
  };
}

function tryChmodSync(target, mode) {
  try {
    fs.chmodSync(target, mode);
  } catch {
    // POSIX permissions are ignored on Windows.
  }
}

/**
 * Copies bytes only. copyFileSync() on macOS also copies protected extended
 * attributes, which can fail with EPERM even when reading the file is allowed.
 */
function copyFileData(srcFile, destFile, browserName, fsImpl) {
  let src;
  try {
    src = fsImpl.openSync(srcFile, "r");
  } catch (err) {
    // Only a refused source read means the browser's folder is blocked.
    if (err?.code === "EPERM") throw createBrowserDataAccessError(browserName);
    throw err;
  }
  try {
    const dest = fsImpl.openSync(destFile, "wx", 0o600);
    try {
      const buf = Buffer.allocUnsafe(1024 * 1024);
      let read;
      while ((read = fsImpl.readSync(src, buf, 0, buf.length, null)) > 0) {
        let written = 0;
        while (written < read) {
          written += fsImpl.writeSync(dest, buf, written, read - written);
        }
      }
    } finally {
      fsImpl.closeSync(dest);
    }
  } finally {
    fsImpl.closeSync(src);
  }
}

function copyFileWithSidecars(
  srcFile,
  destFile,
  browserName = "your browser",
  { platform = process.platform, fsImpl = fs } = {},
) {
  const copy = (src, dest) =>
    platform === "darwin"
      ? copyFileData(src, dest, browserName, fsImpl)
      : fsImpl.copyFileSync(src, dest);
  try {
    copy(srcFile, destFile);
  } catch (err) {
    if (
      process.platform === "win32" &&
      (err?.code === "EBUSY" || err?.code === "EPERM" || err?.code === "EACCES")
    ) {
      const locked = new Error(
        `${browserName} is currently locking "${path.basename(srcFile)}". Close ${browserName} and try the import again.`,
      );
      locked.code = "browser_locked";
      throw locked;
    }
    throw err;
  }
  tryChmodSync(destFile, 0o600);
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    const sidecarSrc = `${srcFile}${suffix}`;
    try {
      const st = fs.lstatSync(sidecarSrc);
      if (!st.isSymbolicLink() && st.isFile()) {
        const sidecarDest = `${destFile}${suffix}`;
        copy(sidecarSrc, sidecarDest);
        tryChmodSync(sidecarDest, 0o600);
      }
    } catch (err) {
      if (err?.code === "browser_data_access_required") throw err;
      // Sidecar is optional.
    }
  }
}

function webkitMicrosToUnixSeconds(rawMicros) {
  if (typeof rawMicros === "bigint") {
    if (rawMicros <= 0n) return 0;
    const wholeSeconds = Number(rawMicros / 1_000_000n);
    const fracSeconds = Number(rawMicros % 1_000_000n) / 1_000_000;
    return wholeSeconds + fracSeconds - CHROME_EPOCH_OFFSET_SECONDS;
  }
  const num = Number(rawMicros);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return num / 1_000_000 - CHROME_EPOCH_OFFSET_SECONDS;
}

function toBigIntOrZero(val) {
  if (typeof val === "bigint") return val;
  if (typeof val === "number" && Number.isFinite(val)) return BigInt(Math.trunc(val));
  if (typeof val === "string" && /^-?\d+$/.test(val.trim())) return BigInt(val.trim());
  return 0n;
}

function normalizePartitionKey(partitionKey) {
  if (!partitionKey) return "";
  if (typeof partitionKey === "string") {
    const site = partitionKey.trim().toLowerCase().replace(/\/+$/, "");
    return site ? `${site}|0` : "";
  }
  if (typeof partitionKey === "object") {
    const rawSite =
      typeof partitionKey.topLevelSite === "string" ? partitionKey.topLevelSite : "";
    const site = rawSite.trim().toLowerCase().replace(/\/+$/, "");
    if (!site) return "";
    const crossSite = partitionKey.hasCrossSiteAncestor ? "1" : "0";
    return `${site}|${crossSite}`;
  }
  return "";
}

function partitionKeyMatchVariants(partitionKey) {
  if (!partitionKey) return [null];
  if (typeof partitionKey === "string") {
    const site = partitionKey.trim().toLowerCase().replace(/\/+$/, "");
    if (!site) return [null];
    // Older CDP versions serialize partitionKey as a top-level-site string without
    // hasCrossSiteAncestor; match both variants so source |1 cookies reconcile and undo.
    return [
      { topLevelSite: site, hasCrossSiteAncestor: false },
      { topLevelSite: site, hasCrossSiteAncestor: true },
    ];
  }
  if (typeof partitionKey === "object") {
    const rawSite =
      typeof partitionKey.topLevelSite === "string" ? partitionKey.topLevelSite : "";
    const site = rawSite.trim().toLowerCase().replace(/\/+$/, "");
    if (!site) return [null];
    if (typeof partitionKey.hasCrossSiteAncestor === "boolean") {
      return [{ topLevelSite: site, hasCrossSiteAncestor: partitionKey.hasCrossSiteAncestor }];
    }
    return [
      { topLevelSite: site, hasCrossSiteAncestor: false },
      { topLevelSite: site, hasCrossSiteAncestor: true },
    ];
  }
  return [null];
}

function cookieValueHash(value) {
  // RFC 6265 / Chromium trims leading and trailing ASCII SP/HTAB when storing cookie values.
  return sha256Hex(String(value ?? "").replace(/^[ \t]+|[ \t]+$/g, ""));
}

function cookieKeyHash(domain, name, cookiePath, partitionKey = null) {
  const normDomain = String(domain || "").toLowerCase();
  const normPartition = normalizePartitionKey(partitionKey);
  const base = `${normDomain}\0${String(name || "")}\0${String(cookiePath || "/")}`;
  return normPartition ? sha256Hex(`${base}\0${normPartition}`) : sha256Hex(base);
}

function passwordKeyHash(row) {
  return sha256Hex(
    [
      String(row.origin_url || ""),
      String(row.username_element || ""),
      String(row.username_value || ""),
      String(row.password_element || ""),
      String(row.signon_realm || ""),
    ].join("\0"),
  );
}

function readTableColumns(db, tableName) {
  const rows = db.prepare(`PRAGMA table_info(${tableName})`).all();
  return new Map(rows.map((r) => [String(r.name), r]));
}

function readDbMetaVersion(db) {
  try {
    const row = db.prepare("SELECT value FROM meta WHERE key = 'version'").get();
    const parsed = Number(row?.value);
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return 0;
  }
}

function readCookiesFromCopiedDb(tempCookiesPath, aesKey, nowUnixSeconds = Date.now() / 1000) {
  const db = new DatabaseSync(tempCookiesPath, { readOnly: true, readBigInts: true });
  try {
    const dbVersion = readDbMetaVersion(db);
    const cols = readTableColumns(db, "cookies");
    if (!cols.has("host_key") || !cols.has("name")) {
      throw new Error("Source Cookies database is missing required columns.");
    }

    const selectCols = [
      "host_key",
      "name",
      cols.has("value") ? "value" : "'' AS value",
      cols.has("encrypted_value") ? "encrypted_value" : "X'' AS encrypted_value",
      cols.has("path") ? "path" : "'/' AS path",
      cols.has("expires_utc") ? "expires_utc" : "0 AS expires_utc",
      cols.has("is_secure") ? "is_secure" : "0 AS is_secure",
      cols.has("is_httponly") ? "is_httponly" : "0 AS is_httponly",
      cols.has("samesite") ? "samesite" : "-1 AS samesite",
      cols.has("priority") ? "priority" : "1 AS priority",
      cols.has("source_scheme") ? "source_scheme" : "0 AS source_scheme",
      cols.has("source_port") ? "source_port" : "-1 AS source_port",
      cols.has("top_frame_site_key") ? "top_frame_site_key" : "'' AS top_frame_site_key",
      cols.has("has_cross_site_ancestor")
        ? "has_cross_site_ancestor"
        : "0 AS has_cross_site_ancestor",
    ];

    const rows = db.prepare(`SELECT ${selectCols.join(", ")} FROM cookies`).all();

    const cookies = [];
    let encryptedAttempted = 0;
    let encryptedSucceeded = 0;
    let decryptFailed = 0;
    let skippedExpired = 0;
    let skippedProtected = 0;

    for (const row of rows) {
      const hostKey = String(row.host_key || "").trim();
      const name = String(row.name || "");
      const cookiePath = typeof row.path === "string" && row.path ? row.path : "/";
      if (!hostKey || !name) continue;

      const expiresUnix = webkitMicrosToUnixSeconds(row.expires_utc);
      if (expiresUnix > 0 && expiresUnix <= nowUnixSeconds) {
        skippedExpired += 1;
        continue;
      }

      const encBuf =
        row.encrypted_value && row.encrypted_value.byteLength > 0
          ? Buffer.from(
              row.encrypted_value.buffer,
              row.encrypted_value.byteOffset,
              row.encrypted_value.byteLength,
            )
          : Buffer.alloc(0);

      let value = "";
      if (encBuf.length > 0) {
        encryptedAttempted += 1;
        const dec = decryptChromiumValue(encBuf, aesKey, {
          kind: "cookie",
          hostKey,
          dbVersion,
          fallbackPlaintext: typeof row.value === "string" ? row.value : "",
        });
        if (!dec.ok) {
          if (dec.skipped) {
            skippedProtected += 1;
          } else {
            decryptFailed += 1;
          }
          continue;
        }
        encryptedSucceeded += 1;
        value = dec.value;
      } else {
        value = typeof row.value === "string" ? row.value : "";
      }

      const isSecure = Boolean(Number(row.is_secure));
      const isHttpOnly = Boolean(Number(row.is_httponly));
      const isHostOnly = !hostKey.startsWith(".");
      const cleanHost = hostKey.replace(/^\./, "");
      if (!cleanHost) continue;

      const cdpCookie = {
        name,
        value,
        path: cookiePath,
        secure: isSecure,
        httpOnly: isHttpOnly,
      };

      // In CDP Storage.setCookies, omitting `domain` and providing `url` preserves
      // host-only semantics (required for __Host- cookies); passing `domain` creates
      // a domain-scoped cookie matching Chromium's leading-dot host_key.
      if (isHostOnly) {
        const scheme = isSecure || Number(row.source_scheme) === 2 ? "https" : "http";
        cdpCookie.url = `${scheme}://${cleanHost}${cookiePath.startsWith("/") ? cookiePath : "/"}`;
      } else {
        cdpCookie.domain = hostKey;
      }

      if (expiresUnix > 0) {
        cdpCookie.expires = Math.floor(expiresUnix);
      }

      const sameSite = SAME_SITE_MAP[Number(row.samesite)];
      if (sameSite && !(sameSite === "None" && !isSecure)) {
        cdpCookie.sameSite = sameSite;
      }

      const priority = PRIORITY_MAP[Number(row.priority)];
      if (priority) {
        cdpCookie.priority = priority;
      }

      const sourceScheme = SOURCE_SCHEME_MAP[Number(row.source_scheme)];
      if (sourceScheme) {
        cdpCookie.sourceScheme = sourceScheme;
      }

      const sourcePort = Number(row.source_port);
      if (Number.isInteger(sourcePort) && sourcePort > 0 && sourcePort <= 65535) {
        cdpCookie.sourcePort = sourcePort;
      }

      if (typeof row.top_frame_site_key === "string" && row.top_frame_site_key.trim()) {
        cdpCookie.partitionKey = {
          topLevelSite: row.top_frame_site_key.trim(),
          hasCrossSiteAncestor: Boolean(Number(row.has_cross_site_ancestor)),
        };
      }

      cookies.push({
        cdpCookie,
        hash: cookieKeyHash(hostKey, name, cookiePath, cdpCookie.partitionKey),
        valueHash: cookieValueHash(value),
      });
    }

    if (encryptedAttempted > 0 && encryptedSucceeded === 0 && decryptFailed > 0) {
      const err = new Error(
        "Could not decrypt source cookies. The Keychain key may not match this browser profile.",
      );
      err.code = "wrong_key";
      throw err;
    }

    return {
      dbVersion,
      cookies,
      skippedExpired,
      skippedProtected,
      decryptFailed,
    };
  } finally {
    db.close();
  }
}

function emptyBookmarksDocument() {
  const nowWebkit = String(
    Math.floor((Date.now() / 1000 + CHROME_EPOCH_OFFSET_SECONDS) * 1_000_000),
  );
  return {
    roots: {
      bookmark_bar: {
        children: [],
        date_added: nowWebkit,
        date_last_used: "0",
        date_modified: nowWebkit,
        guid: "0bc5d13f-2cba-5d74-951f-3f233fe6c908",
        id: "1",
        name: "Bookmarks bar",
        type: "folder",
      },
      other: {
        children: [],
        date_added: nowWebkit,
        date_last_used: "0",
        date_modified: nowWebkit,
        guid: "82b081ec-3dd3-529c-8475-ab6c344590dd",
        id: "2",
        name: "Other bookmarks",
        type: "folder",
      },
      synced: {
        children: [],
        date_added: nowWebkit,
        date_last_used: "0",
        date_modified: nowWebkit,
        guid: "4cf2e351-0e85-532b-bb37-df045d8f8d0f",
        id: "3",
        name: "Mobile bookmarks",
        type: "folder",
      },
    },
    version: 1,
  };
}

function findMaxBookmarkId(node) {
  if (!node || typeof node !== "object") return 0;
  let maxId = Number.parseInt(String(node.id || "0"), 10);
  if (!Number.isFinite(maxId)) maxId = 0;
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      const childMax = findMaxBookmarkId(child);
      if (childMax > maxId) maxId = childMax;
    }
  }
  return maxId;
}

function normalizeBookmarkUrl(raw) {
  if (typeof raw !== "string") return "";
  return raw.trim();
}

function mergeBookmarkChildren(sourceChildren, targetChildren, allocId, addedGuids, stats) {
  if (!Array.isArray(sourceChildren)) return;
  for (const node of sourceChildren) {
    if (!node || typeof node !== "object") continue;
    if (node.type === "url") {
      const url = normalizeBookmarkUrl(node.url);
      if (!url) continue;
      const exists = targetChildren.some(
        (existing) =>
          existing &&
          existing.type === "url" &&
          normalizeBookmarkUrl(existing.url) === url,
      );
      if (exists) {
        stats.skippedDuplicates += 1;
        continue;
      }
      const guid = crypto.randomUUID();
      targetChildren.push({
        date_added: String(node.date_added || "0"),
        date_last_used: String(node.date_last_used || "0"),
        guid,
        id: String(allocId()),
        name: typeof node.name === "string" ? node.name : url,
        type: "url",
        url,
      });
      addedGuids.push(guid);
      stats.imported += 1;
    } else if (node.type === "folder") {
      const folderName = typeof node.name === "string" ? node.name : "Imported folder";
      let targetFolder = targetChildren.find(
        (existing) =>
          existing &&
          existing.type === "folder" &&
          existing.name === folderName,
      );
      if (!targetFolder) {
        const guid = crypto.randomUUID();
        targetFolder = {
          children: [],
          date_added: String(node.date_added || "0"),
          date_last_used: String(node.date_last_used || "0"),
          date_modified: String(node.date_modified || "0"),
          guid,
          id: String(allocId()),
          name: folderName,
          type: "folder",
        };
        targetChildren.push(targetFolder);
        addedGuids.push(guid);
      } else if (!Array.isArray(targetFolder.children)) {
        targetFolder.children = [];
      }
      mergeBookmarkChildren(node.children, targetFolder.children, allocId, addedGuids, stats);
    }
  }
}

function mergeBookmarksDocument(sourceDoc, targetBookmarksPath) {
  if (!sourceDoc || typeof sourceDoc !== "object" || !sourceDoc.roots) {
    throw new Error("Source Bookmarks file could not be parsed.");
  }

  let targetDoc = readJsonFileSafe(targetBookmarksPath, 64 * 1024 * 1024);
  if (!targetDoc || typeof targetDoc !== "object" || !targetDoc.roots) {
    targetDoc = emptyBookmarksDocument();
  }

  const rootKeys = ["bookmark_bar", "other", "synced"];
  let nextId = 3;
  for (const key of rootKeys) {
    if (!targetDoc.roots[key]) {
      targetDoc.roots[key] = emptyBookmarksDocument().roots[key];
    }
    if (!Array.isArray(targetDoc.roots[key].children)) {
      targetDoc.roots[key].children = [];
    }
    const m = findMaxBookmarkId(targetDoc.roots[key]);
    if (m > nextId) nextId = m;
  }
  const allocId = () => {
    nextId += 1;
    return nextId;
  };

  const addedGuids = [];
  const stats = { imported: 0, skippedDuplicates: 0 };

  for (const key of rootKeys) {
    const srcRoot = sourceDoc.roots[key];
    if (srcRoot && Array.isArray(srcRoot.children)) {
      mergeBookmarkChildren(
        srcRoot.children,
        targetDoc.roots[key].children,
        allocId,
        addedGuids,
        stats,
      );
    }
  }

  // Delete stale checksum so Chrome recomputes it cleanly on startup.
  delete targetDoc.checksum;

  fs.mkdirSync(path.dirname(targetBookmarksPath), { recursive: true, mode: 0o700 });
  const tmpOut = `${targetBookmarksPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpOut, `${JSON.stringify(targetDoc, null, 3)}\n`, { mode: 0o600 });
  fs.renameSync(tmpOut, targetBookmarksPath);

  return {
    imported: stats.imported,
    skippedDuplicates: stats.skippedDuplicates,
    addedGuids,
  };
}

function mergeBookmarksFiles(tempSourceBookmarksPath, targetBookmarksPath) {
  const sourceDoc = readJsonFileSafe(tempSourceBookmarksPath, 64 * 1024 * 1024);
  return mergeBookmarksDocument(sourceDoc, targetBookmarksPath);
}

function pruneBookmarkGuids(children, guidSet, stats) {
  if (!Array.isArray(children)) return [];
  const kept = [];
  for (const node of children) {
    if (!node || typeof node !== "object") continue;
    if (node.type === "url") {
      if (typeof node.guid === "string" && guidSet.has(node.guid)) {
        stats.removed += 1;
        continue;
      }
      kept.push(node);
    } else if (node.type === "folder") {
      const nextChildren = pruneBookmarkGuids(node.children, guidSet, stats);
      // Only remove an imported folder if it has no remaining user-created bookmarks.
      if (typeof node.guid === "string" && guidSet.has(node.guid) && nextChildren.length === 0) {
        continue;
      }
      kept.push({ ...node, children: nextChildren });
    } else {
      kept.push(node);
    }
  }
  return kept;
}

function clearImportedBookmarks(targetBookmarksPath, guidList) {
  if (!Array.isArray(guidList) || guidList.length === 0) return 0;
  const doc = readJsonFileSafe(targetBookmarksPath, 64 * 1024 * 1024);
  if (!doc || !doc.roots) return 0;
  const guidSet = new Set(guidList);
  const stats = { removed: 0 };
  for (const key of ["bookmark_bar", "other", "synced"]) {
    if (doc.roots[key] && Array.isArray(doc.roots[key].children)) {
      doc.roots[key].children = pruneBookmarkGuids(doc.roots[key].children, guidSet, stats);
    }
  }
  if (stats.removed > 0) {
    delete doc.checksum;
    const tmpOut = `${targetBookmarksPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpOut, `${JSON.stringify(doc, null, 3)}\n`, { mode: 0o600 });
    fs.renameSync(tmpOut, targetBookmarksPath);
  }
  return stats.removed;
}

function ensureTargetHistorySchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR);
    CREATE TABLE IF NOT EXISTS urls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url LONGVARCHAR,
      title LONGVARCHAR,
      visit_count INTEGER DEFAULT 0 NOT NULL,
      typed_count INTEGER DEFAULT 0 NOT NULL,
      last_visit_time INTEGER NOT NULL,
      hidden INTEGER DEFAULT 0 NOT NULL
    );
    CREATE INDEX IF NOT EXISTS urls_url_index ON urls (url);
    CREATE TABLE IF NOT EXISTS visits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url INTEGER NOT NULL,
      visit_time INTEGER NOT NULL,
      from_visit INTEGER DEFAULT 0,
      transition INTEGER DEFAULT 0 NOT NULL,
      segment_id INTEGER DEFAULT 0,
      visit_duration INTEGER DEFAULT 0 NOT NULL,
      incremented_omnibox_typed_score BOOLEAN DEFAULT FALSE NOT NULL,
      opener_visit INTEGER DEFAULT 0,
      originator_cache_guid TEXT DEFAULT '',
      originator_visit_id INTEGER DEFAULT 0,
      originator_from_visit INTEGER DEFAULT 0,
      originator_opener_visit INTEGER DEFAULT 0,
      is_known_to_sync BOOLEAN DEFAULT FALSE NOT NULL,
      consider_for_ntp_most_visited BOOLEAN DEFAULT TRUE NOT NULL,
      visited_link_id INTEGER DEFAULT 0 NOT NULL,
      app_id TEXT DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS visits_url_index ON visits (url);
    CREATE INDEX IF NOT EXISTS visits_time_index ON visits (visit_time);
  `);
}

function buildInsertStatement(tableName, colsMeta, providedValues) {
  const colNames = [];
  const placeholders = [];
  const params = [];
  for (const [name, info] of colsMeta.entries()) {
    if (Number(info.pk) === 1) continue;
    if (Object.prototype.hasOwnProperty.call(providedValues, name)) {
      colNames.push(name);
      placeholders.push("?");
      params.push(providedValues[name]);
    } else if (Number(info.notnull) === 1 && info.dflt_value === null) {
      const upperType = String(info.type || "").toUpperCase();
      colNames.push(name);
      placeholders.push("?");
      if (upperType.includes("INT") || upperType.includes("BOOL") || upperType.includes("REAL")) {
        params.push(0);
      } else if (upperType.includes("BLOB")) {
        params.push(Buffer.alloc(0));
      } else {
        params.push("");
      }
    }
  }
  return {
    sql: `INSERT INTO ${tableName} (${colNames.join(", ")}) VALUES (${placeholders.join(", ")})`,
    params,
  };
}

function mergeHistoryDatabases(tempSourceHistoryPath, targetHistoryPath, options = {}) {
  const maxUrls = options.maxHistoryUrls ?? MAX_HISTORY_URLS;
  const maxVisits = options.maxHistoryVisits ?? MAX_HISTORY_VISITS;

  const srcDb = new DatabaseSync(tempSourceHistoryPath, { readOnly: true, readBigInts: true });
  let srcUrls = [];
  let srcVisits = [];
  try {
    const urlCols = readTableColumns(srcDb, "urls");
    if (!urlCols.has("id") || !urlCols.has("url")) {
      throw new Error("Source History database is missing required urls columns.");
    }
    srcUrls = srcDb
      .prepare(
        `SELECT id, url, ${urlCols.has("title") ? "title" : "'' AS title"},
         ${urlCols.has("visit_count") ? "visit_count" : "1 AS visit_count"},
         ${urlCols.has("typed_count") ? "typed_count" : "0 AS typed_count"},
         ${urlCols.has("last_visit_time") ? "last_visit_time" : "0 AS last_visit_time"},
         ${urlCols.has("hidden") ? "hidden" : "0 AS hidden"}
         FROM urls ORDER BY last_visit_time DESC LIMIT ?`,
      )
      .all(maxUrls);

    const visitCols = readTableColumns(srcDb, "visits");
    if (visitCols.has("url") && visitCols.has("visit_time")) {
      srcVisits = srcDb
        .prepare(
          `SELECT url, visit_time,
           ${visitCols.has("transition") ? "transition" : "0 AS transition"},
           ${visitCols.has("visit_duration") ? "visit_duration" : "0 AS visit_duration"}
           FROM visits ORDER BY visit_time DESC LIMIT ?`,
        )
        .all(maxVisits);
    }
  } finally {
    srcDb.close();
  }

  return mergeHistoryRows(srcUrls, srcVisits, targetHistoryPath);
}

function mergeHistoryRows(srcUrls, srcVisits, targetHistoryPath) {
  fs.mkdirSync(path.dirname(targetHistoryPath), { recursive: true, mode: 0o700 });
  const dstDb = new DatabaseSync(targetHistoryPath, { readBigInts: true });
  const addedUrlHashes = [];
  const addedVisitKeys = [];
  let importedUrls = 0;
  let skippedDuplicates = 0;
  let importedVisits = 0;

  try {
    ensureTargetHistorySchema(dstDb);
    const dstUrlCols = readTableColumns(dstDb, "urls");
    const dstVisitCols = readTableColumns(dstDb, "visits");

    const findUrlStmt = dstDb.prepare(
      "SELECT id, visit_count, typed_count, last_visit_time FROM urls WHERE url = ? LIMIT 1",
    );
    const updateUrlStmt = dstDb.prepare(
      "UPDATE urls SET last_visit_time = CASE WHEN ? > last_visit_time THEN ? ELSE last_visit_time END, title = CASE WHEN title = '' THEN ? ELSE title END WHERE id = ?",
    );
    const findVisitStmt = dstDb.prepare(
      "SELECT id FROM visits WHERE url = ? AND visit_time = ? LIMIT 1",
    );

    const srcToDstUrlId = new Map();
    const urlIdToHash = new Map();

    dstDb.exec("BEGIN IMMEDIATE");
    try {
      for (const row of srcUrls) {
        const urlStr = typeof row.url === "string" ? row.url.trim() : "";
        if (!urlStr) continue;
        const hash = sha256Hex(urlStr);
        const srcIdKey = String(row.id);
        const existing = findUrlStmt.get(urlStr);
        const lvt = toBigIntOrZero(row.last_visit_time);
        if (existing) {
          srcToDstUrlId.set(srcIdKey, existing.id);
          urlIdToHash.set(String(existing.id), hash);
          updateUrlStmt.run(lvt, lvt, String(row.title || ""), existing.id);
          skippedDuplicates += 1;
        } else {
          const ins = buildInsertStatement("urls", dstUrlCols, {
            url: urlStr,
            title: String(row.title || ""),
            visit_count: toBigIntOrZero(row.visit_count) || 1n,
            typed_count: toBigIntOrZero(row.typed_count),
            last_visit_time: lvt,
            hidden: toBigIntOrZero(row.hidden),
          });
          const res = dstDb.prepare(ins.sql).run(...ins.params);
          const newId = toBigIntOrZero(res.lastInsertRowid);
          srcToDstUrlId.set(srcIdKey, newId);
          urlIdToHash.set(String(newId), hash);
          addedUrlHashes.push(hash);
          importedUrls += 1;
        }
      }

      for (const visit of srcVisits) {
        const dstUrlId = srcToDstUrlId.get(String(visit.url));
        if (dstUrlId === undefined) continue;
        const visitTime = toBigIntOrZero(visit.visit_time);
        if (findVisitStmt.get(dstUrlId, visitTime)) continue;
        const ins = buildInsertStatement("visits", dstVisitCols, {
          url: dstUrlId,
          visit_time: visitTime,
          from_visit: 0n,
          transition: toBigIntOrZero(visit.transition),
          segment_id: 0n,
          visit_duration: toBigIntOrZero(visit.visit_duration),
        });
        dstDb.prepare(ins.sql).run(...ins.params);
        importedVisits += 1;
        const uHash = urlIdToHash.get(String(dstUrlId));
        if (uHash) {
          addedVisitKeys.push(`${uHash}:${visitTime.toString()}`);
        }
      }

      dstDb.exec("COMMIT");
    } catch (err) {
      dstDb.exec("ROLLBACK");
      throw err;
    }
  } finally {
    dstDb.close();
  }

  return {
    imported: importedUrls,
    importedVisits,
    skippedDuplicates,
    addedUrlHashes,
    addedVisitKeys,
  };
}

function clearImportedHistory(targetHistoryPath, addedUrlHashes, addedVisitKeys) {
  if (!fs.existsSync(targetHistoryPath)) return 0;
  const urlHashSet = new Set(Array.isArray(addedUrlHashes) ? addedUrlHashes : []);
  const visitKeySet = new Set(Array.isArray(addedVisitKeys) ? addedVisitKeys : []);
  if (urlHashSet.size === 0 && visitKeySet.size === 0) return 0;

  const db = new DatabaseSync(targetHistoryPath, { readBigInts: true });
  let removedUrls = 0;
  try {
    const cols = readTableColumns(db, "urls");
    if (!cols.has("id") || !cols.has("url")) return 0;
    const allUrls = db.prepare("SELECT id, url FROM urls").all();
    const idToHash = new Map();
    const importedUrlIds = [];
    for (const row of allUrls) {
      const h = sha256Hex(String(row.url || ""));
      idToHash.set(String(row.id), h);
      if (urlHashSet.has(h)) {
        importedUrlIds.push(row.id);
      }
    }

    db.exec("BEGIN IMMEDIATE");
    try {
      if (visitKeySet.size > 0 && readTableColumns(db, "visits").has("visit_time")) {
        const visits = db.prepare("SELECT id, url, visit_time FROM visits").all();
        const delVisit = db.prepare("DELETE FROM visits WHERE id = ?");
        for (const v of visits) {
          const h = idToHash.get(String(v.url));
          if (h && visitKeySet.has(`${h}:${String(v.visit_time)}`)) {
            delVisit.run(v.id);
          }
        }
      }
      const countVisits = db.prepare("SELECT COUNT(1) AS c FROM visits WHERE url = ?");
      const delUrl = db.prepare("DELETE FROM urls WHERE id = ?");
      for (const id of importedUrlIds) {
        const remaining = Number(countVisits.get(id)?.c || 0);
        if (remaining === 0) {
          delUrl.run(id);
          removedUrls += 1;
        }
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  } finally {
    db.close();
  }
  return removedUrls;
}

function ensureTargetLoginDataSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR);
    CREATE TABLE IF NOT EXISTS logins (
      origin_url VARCHAR NOT NULL,
      action_url VARCHAR,
      username_element VARCHAR,
      username_value VARCHAR,
      password_element VARCHAR,
      password_value BLOB,
      submit_element VARCHAR,
      signon_realm VARCHAR NOT NULL,
      date_created INTEGER NOT NULL,
      blacklisted_by_user INTEGER NOT NULL,
      scheme INTEGER NOT NULL,
      password_type INTEGER,
      times_used INTEGER,
      form_data BLOB,
      display_name VARCHAR,
      icon_url VARCHAR,
      federation_url VARCHAR,
      skip_zero_click INTEGER,
      generation_upload_status INTEGER,
      possible_username_pairs BLOB,
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date_last_used INTEGER,
      moving_blocked_for BLOB,
      date_password_modified INTEGER,
      sender_email VARCHAR,
      sender_name VARCHAR,
      date_received INTEGER,
      sharing_notification_displayed INTEGER NOT NULL DEFAULT 0,
      keychain_identifier BLOB,
      sender_profile_image_url VARCHAR,
      UNIQUE (origin_url, username_element, username_value, password_element, signon_realm)
    );
  `);
}

/**
 * Imports saved passwords safely without ever writing plaintext CSV to disk:
 * - Reads encrypted rows from the 0700 temp copy of source `Login Data`
 * - Decrypts each `password_value` in main-process memory using sourceKey
 * - Immediately re-encrypts in memory under targetKey (v10 AES-128-CBC)
 * - Merges idempotently into Ditto's `Default/Login Data` while Ditto Chrome is closed
 * - Zeroes every intermediate plaintext buffer before returning.
 */
function mergeLoginDataDatabases(tempSourceLoginPath, targetLoginPath, sourceKey, targetKey) {
  const srcDb = new DatabaseSync(tempSourceLoginPath, { readOnly: true, readBigInts: true });
  let srcRows = [];
  try {
    const cols = readTableColumns(srcDb, "logins");
    if (!cols.has("origin_url") || !cols.has("signon_realm") || !cols.has("password_value")) {
      throw new Error("Source Login Data database is missing required columns.");
    }
    const sel = [
      "origin_url",
      cols.has("action_url") ? "action_url" : "'' AS action_url",
      cols.has("username_element") ? "username_element" : "'' AS username_element",
      cols.has("username_value") ? "username_value" : "'' AS username_value",
      cols.has("password_element") ? "password_element" : "'' AS password_element",
      "password_value",
      cols.has("submit_element") ? "submit_element" : "'' AS submit_element",
      "signon_realm",
      cols.has("date_created") ? "date_created" : "0 AS date_created",
      cols.has("blacklisted_by_user") ? "blacklisted_by_user" : "0 AS blacklisted_by_user",
      cols.has("scheme") ? "scheme" : "0 AS scheme",
      cols.has("password_type") ? "password_type" : "0 AS password_type",
      cols.has("times_used") ? "times_used" : "0 AS times_used",
      cols.has("display_name") ? "display_name" : "'' AS display_name",
      cols.has("icon_url") ? "icon_url" : "'' AS icon_url",
      cols.has("federation_url") ? "federation_url" : "'' AS federation_url",
      cols.has("date_last_used") ? "date_last_used" : "0 AS date_last_used",
      cols.has("date_password_modified") ? "date_password_modified" : "0 AS date_password_modified",
    ];
    srcRows = srcDb
      .prepare(`SELECT ${sel.join(", ")} FROM logins WHERE blacklisted_by_user = 0`)
      .all();
  } finally {
    srcDb.close();
  }

  let encryptedAttempted = 0;
  let encryptedSucceeded = 0;
  let decryptFailed = 0;
  let skippedProtected = 0;
  const preparedRows = [];

  for (const row of srcRows) {
    // Skip federated logins or rows with no encrypted password blob so we never
    // insert empty-password rows or strip federation metadata.
    if (typeof row.federation_url === "string" && row.federation_url.trim()) {
      continue;
    }
    const encBuf =
      row.password_value && row.password_value.byteLength > 0
        ? Buffer.from(
            row.password_value.buffer,
            row.password_value.byteOffset,
            row.password_value.byteLength,
          )
        : Buffer.alloc(0);
    if (encBuf.length === 0) {
      continue;
    }

    encryptedAttempted += 1;
    const dec = decryptChromiumValue(encBuf, sourceKey, { kind: "password" });
    if (!dec.ok) {
      if (dec.skipped) {
        skippedProtected += 1;
      } else {
        decryptFailed += 1;
      }
      continue;
    }
    encryptedSucceeded += 1;
    const reencrypted = encryptChromiumV10Value(dec.value, targetKey);

    preparedRows.push({
      keyHash: passwordKeyHash(row),
      origin_url: String(row.origin_url || ""),
      action_url: String(row.action_url || ""),
      username_element: String(row.username_element || ""),
      username_value: String(row.username_value || ""),
      password_element: String(row.password_element || ""),
      password_value: reencrypted,
      submit_element: String(row.submit_element || ""),
      signon_realm: String(row.signon_realm || ""),
      date_created: toBigIntOrZero(row.date_created),
      blacklisted_by_user: 0,
      scheme: Number(row.scheme) || 0,
      password_type: Number(row.password_type) || 0,
      times_used: Number(row.times_used) || 0,
      display_name: String(row.display_name || ""),
      icon_url: String(row.icon_url || ""),
      date_last_used: toBigIntOrZero(row.date_last_used),
      date_password_modified: toBigIntOrZero(row.date_password_modified),
    });
  }

  if (encryptedAttempted > 0 && encryptedSucceeded === 0 && decryptFailed > 0) {
    const err = new Error(
      "Could not decrypt source saved passwords. The Keychain key may not match this browser profile.",
    );
    err.code = "wrong_key";
    throw err;
  }

  fs.mkdirSync(path.dirname(targetLoginPath), { recursive: true, mode: 0o700 });
  const dstDb = new DatabaseSync(targetLoginPath, { readBigInts: true });
  const addedPasswordHashes = [];
  let imported = 0;
  let skippedDuplicates = 0;

  try {
    ensureTargetLoginDataSchema(dstDb);
    const dstCols = readTableColumns(dstDb, "logins");
    const existsStmt = dstDb.prepare(
      `SELECT 1 FROM logins
       WHERE origin_url = ? AND username_element = ? AND username_value = ?
         AND password_element = ? AND signon_realm = ?
       LIMIT 1`,
    );

    dstDb.exec("BEGIN IMMEDIATE");
    try {
      for (const item of preparedRows) {
        const dup = existsStmt.get(
          item.origin_url,
          item.username_element,
          item.username_value,
          item.password_element,
          item.signon_realm,
        );
        if (dup) {
          skippedDuplicates += 1;
          continue;
        }
        const ins = buildInsertStatement("logins", dstCols, item);
        dstDb.prepare(ins.sql).run(...ins.params);
        addedPasswordHashes.push(item.keyHash);
        imported += 1;
      }
      dstDb.exec("COMMIT");
    } catch (err) {
      dstDb.exec("ROLLBACK");
      throw err;
    }
  } finally {
    dstDb.close();
  }

  return {
    imported,
    skippedDuplicates,
    skippedProtected,
    decryptFailed,
    addedPasswordHashes,
  };
}

function clearImportedPasswords(targetLoginPath, passwordHashes) {
  if (!fs.existsSync(targetLoginPath)) return 0;
  const hashSet = new Set(Array.isArray(passwordHashes) ? passwordHashes : []);
  if (hashSet.size === 0) return 0;

  const db = new DatabaseSync(targetLoginPath, { readBigInts: true });
  let removed = 0;
  try {
    const cols = readTableColumns(db, "logins");
    if (!cols.has("origin_url") || !cols.has("signon_realm")) return 0;
    const rows = db
      .prepare(
        "SELECT rowid AS _rowid, origin_url, username_element, username_value, password_element, signon_realm FROM logins",
      )
      .all();
    const delStmt = db.prepare("DELETE FROM logins WHERE rowid = ?");
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const row of rows) {
        if (hashSet.has(passwordKeyHash(row))) {
          delStmt.run(row._rowid);
          removed += 1;
        }
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  } finally {
    db.close();
  }
  return removed;
}

function readInstalledExtensionIds(profileDir) {
  const installed = new Set();
  for (const name of ["Preferences", "Secure Preferences"]) {
    const prefsPath = resolveSafeRegularFile(profileDir, name);
    if (!prefsPath) continue;
    const doc = readJsonFileSafe(prefsPath, 32 * 1024 * 1024);
    const settings = doc?.extensions?.settings;
    if (!settings || typeof settings !== "object") continue;
    for (const [id, entry] of Object.entries(settings)) {
      if (EXTENSION_ID_PATTERN.test(id) && entry && typeof entry === "object") {
        installed.add(id);
      }
    }
  }
  return installed;
}

function parseWebStoreExtensions(tempPrefsPaths, targetProfileDir) {
  const targetInstalled = readInstalledExtensionIds(targetProfileDir);
  const found = new Map();

  for (const prefsPath of tempPrefsPaths) {
    if (!prefsPath || !fs.existsSync(prefsPath)) continue;
    const doc = readJsonFileSafe(prefsPath, 32 * 1024 * 1024);
    const settings = doc?.extensions?.settings;
    if (!settings || typeof settings !== "object") continue;

    for (const [id, entry] of Object.entries(settings)) {
      if (!EXTENSION_ID_PATTERN.test(id)) continue;
      if (!entry || typeof entry !== "object") continue;
      // Skip Chromium built-in component extensions (5 = COMPONENT, 10 = EXTERNAL_COMPONENT).
      if (entry.location === 5 || entry.location === 10) continue;

      const manifest = entry.manifest && typeof entry.manifest === "object" ? entry.manifest : {};
      const updateUrl = String(manifest.update_url || entry.update_url || "");
      const isWebStore =
        entry.from_webstore === true ||
        updateUrl.includes("clients2.google.com/service/update2/crx");
      if (!isWebStore) continue;

      let name = typeof manifest.name === "string" ? manifest.name.trim() : "";
      if (!name || name.startsWith("__MSG_")) {
        const pathLabel =
          typeof entry.path === "string" && entry.path.trim()
            ? path.basename(path.dirname(entry.path))
            : "";
        name = pathLabel && pathLabel !== id ? pathLabel : `Extension ${id.slice(0, 8)}`;
      }
      const rawDesc = typeof manifest.description === "string" ? manifest.description.trim() : "";
      const description = rawDesc.startsWith("__MSG_") ? "" : rawDesc.slice(0, 180);
      const version = typeof manifest.version === "string" ? manifest.version.trim() : "";

      found.set(id, {
        id,
        name,
        version,
        description,
        enabled: entry.state !== 0,
        alreadyInstalled: targetInstalled.has(id),
        storeUrl: `${CWS_DETAIL_BASE}${id}`,
      });
    }
  }

  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function emptyManifest() {
  return {
    version: MANIFEST_VERSION,
    cookieHashesIncludePartitionKey: true,
    lastImportedAt: null,
    lastSource: null,
    lastCounts: null,
    cookieHashes: [],
    bookmarkGuids: [],
    historyUrlHashes: [],
    historyVisitKeys: [],
    passwordHashes: [],
    extensions: [],
  };
}

function readImportManifest(profileDir) {
  const manifestPath = path.join(profileDir, MANIFEST_FILENAME);
  const parsed = readJsonFileSafe(manifestPath, 16 * 1024 * 1024);
  if (!parsed || typeof parsed !== "object" || parsed.version !== MANIFEST_VERSION) {
    return emptyManifest();
  }
  return {
    ...emptyManifest(),
    ...parsed,
    cookieHashesIncludePartitionKey: parsed.cookieHashesIncludePartitionKey === true,
    cookieHashes: Array.isArray(parsed.cookieHashes) ? parsed.cookieHashes : [],
    bookmarkGuids: Array.isArray(parsed.bookmarkGuids) ? parsed.bookmarkGuids : [],
    historyUrlHashes: Array.isArray(parsed.historyUrlHashes) ? parsed.historyUrlHashes : [],
    historyVisitKeys: Array.isArray(parsed.historyVisitKeys) ? parsed.historyVisitKeys : [],
    passwordHashes: Array.isArray(parsed.passwordHashes) ? parsed.passwordHashes : [],
    extensions: Array.isArray(parsed.extensions) ? parsed.extensions : [],
  };
}

function writeImportManifest(profileDir, manifest) {
  fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
  const manifestPath = path.join(profileDir, MANIFEST_FILENAME);
  const tmpPath = `${manifestPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmpPath, manifestPath);
}

function mergeUniqueStrings(existing, added) {
  return [...new Set([...(Array.isArray(existing) ? existing : []), ...(Array.isArray(added) ? added : [])])];
}

function resolveTargetBrowserKeychain(runtime, launchOptions = {}) {
  const status = runtime?.status?.() || {};
  const discovery = runtime?.discoverBrowsers?.() || {};
  const candidates = [
    ...(Array.isArray(discovery.all) ? discovery.all : []),
    ...(Array.isArray(discovery.fallbacks) ? discovery.fallbacks : []),
    ...(discovery.recommended ? [discovery.recommended] : []),
  ];
  const runningBinary =
    runtime?.isRunning?.() && typeof status.binaryPath === "string"
      ? status.binaryPath.trim()
      : "";
  const configuredBinary =
    typeof launchOptions?.binaryPath === "string" ? launchOptions.binaryPath.trim() : "";
  const fallbackStatusBinary =
    typeof status.binaryPath === "string" ? status.binaryPath.trim() : "";
  const effectiveBinary = runningBinary || configuredBinary || fallbackStatusBinary;

  let matched = null;
  if (effectiveBinary) {
    matched = candidates.find((b) => b && b.binaryPath === effectiveBinary) || null;
    if (!matched) {
      const err = new Error(
        "Cannot import saved passwords because the target Ditto Browser binary does not match a known Keychain Safe Storage service.",
      );
      err.code = "unsupported_target_keychain";
      throw err;
    }
  } else {
    matched = discovery.recommended || candidates[0] || null;
  }

  const targetId = matched?.id || "";
  const entry = targetId ? TARGET_KEYCHAIN_BY_BROWSER_ID[targetId] : null;
  if (!entry) {
    const err = new Error(
      `Saved password import is not supported for target browser "${targetId || "unknown"}" because its Keychain Safe Storage key is unknown.`,
    );
    err.code = "unsupported_target_keychain";
    throw err;
  }
  return entry;
}

/**
 * Local-only browser profile importer (P4c, DITTO-3260).
 *
 * Security invariants:
 * - Decryption runs strictly locally in the Electron main process on macOS.
 * - Source SQLite DBs are copied into a `0700` temp dir and deleted in `finally`.
 * - Plaintext passwords and cookie values never touch disk, logs, telemetry,
 *   or any backend endpoint; key buffers are zeroed in `finally`.
 * - Audit logs record counts only via `ComputerLocalPolicy.appendLog` (never contents).
 */
class BrowserProfileImporter {
  constructor({
    runtime,
    localPolicy = null,
    platform = process.platform,
    homeDir = os.homedir(),
    env = process.env,
    tempBaseDir = os.tmpdir(),
    sourceBrowsers = null,
    safariDir = null,
    includeSafari = undefined,
    fsImpl = null,
    getSafeStoragePassword = null,
    readWindowsMasterKey = null,
    onProgress = () => {},
    logError = () => {},
    now = () => new Date(),
    maxHistoryUrls = MAX_HISTORY_URLS,
    maxHistoryVisits = MAX_HISTORY_VISITS,
    launchOptions = {},
    isRevoked = () => false,
  } = {}) {
    if (!runtime || typeof runtime.getProfileDir !== "function") {
      throw new Error("BrowserProfileImporter requires a BrowserRuntime instance.");
    }
    this.runtime = runtime;
    this.localPolicy = localPolicy;
    this.platform = platform;
    this.isRevoked = typeof isRevoked === "function" ? isRevoked : () => false;
    this.homeDir = homeDir;
    this.env = env;
    this.tempBaseDir = tempBaseDir;
    this.sourceBrowsers = sourceBrowsers;
    this.safariDir = safariDir;
    this.includeSafari = includeSafari;
    this.fsImpl = fsImpl;
    this._hasCustomSafeStorage = typeof getSafeStoragePassword === "function";
    this.getSafeStoragePassword =
      typeof getSafeStoragePassword === "function"
        ? getSafeStoragePassword
        : (service, account) =>
            readMacKeychainPassword(service, account, { platform: this.platform });
    this.readWindowsMasterKey =
      typeof readWindowsMasterKey === "function"
        ? readWindowsMasterKey
        : (localStatePath) =>
            readWindowsChromiumMasterKey(localStatePath, { platform: this.platform });
    this.onProgress = typeof onProgress === "function" ? onProgress : () => {};
    this.logError = typeof logError === "function" ? logError : () => {};
    this.now = typeof now === "function" ? now : () => new Date();
    this.maxHistoryUrls = maxHistoryUrls;
    this.maxHistoryVisits = maxHistoryVisits;
    this.launchOptions = launchOptions && typeof launchOptions === "object" ? launchOptions : {};
    this.inFlight = false;
  }

  _emitProgress(phase, percent, detail = "") {
    try {
      this.onProgress({
        phase,
        percent: Math.max(0, Math.min(100, Math.round(percent))),
        detail,
      });
    } catch {
      // Never abort import on listener failure.
    }
  }

  _throwIfRevoked() {
    if (this.isRevoked()) {
      const err = new Error("Browser import was cancelled because this device was revoked.");
      err.code = "device_revoked";
      throw err;
    }
  }

  _canRelaunchRuntime() {
    if (this.isRevoked()) return false;
    const status = this.runtime.status?.();
    if (status && status.automationPaused === true) return false;
    return true;
  }

  _recordAudit(toolName, outcome, summaryArgs, reason = undefined) {
    if (!this.localPolicy || typeof this.localPolicy.appendLog !== "function") return;
    this.localPolicy.appendLog({
      toolName,
      decision: "lifecycle",
      outcome,
      reason,
      args: summaryArgs,
    });
  }

  discoverProfiles() {
    const rawProfiles = discoverImportProfiles({
      platform: this.platform,
      homeDir: this.homeDir,
      env: this.env,
      sourceBrowsers: this.sourceBrowsers,
      safariDir: this.safariDir,
      includeSafari: this.includeSafari,
      fsImpl: this.fsImpl || undefined,
    });
    return {
      supported:
        this.platform === "darwin" ||
        this.platform === "win32" ||
        Boolean(this.sourceBrowsers) ||
        Boolean(this.safariDir),
      platform: this.platform,
      profiles: rawProfiles.map(toPublicProfile),
      // Kept for IPC payload compatibility now that Safari import (P4e) is supported directly.
      safariNote: "",
      syncDisclosure: SYNC_DISCLOSURE,
    };
  }

  getImportStatus() {
    const profileDir = this.runtime.getProfileDir();
    const manifest = readImportManifest(profileDir);
    const defaultDir = path.join(profileDir, "Default");
    const installedIds = fs.existsSync(defaultDir)
      ? readInstalledExtensionIds(defaultDir)
      : new Set();
    const extensions = manifest.extensions.map((ext) => ({
      ...ext,
      alreadyInstalled: installedIds.has(ext.id),
    }));
    const hasImportedData =
      manifest.cookieHashes.length > 0 ||
      manifest.bookmarkGuids.length > 0 ||
      manifest.historyUrlHashes.length > 0 ||
      manifest.historyVisitKeys.length > 0 ||
      manifest.passwordHashes.length > 0 ||
      extensions.length > 0;

    return {
      hasImportedData,
      lastImportedAt: manifest.lastImportedAt,
      lastSource: manifest.lastSource,
      lastCounts: manifest.lastCounts,
      trackedCounts: {
        cookies: manifest.cookieHashes.length,
        bookmarks: manifest.bookmarkGuids.length,
        historyUrls: manifest.historyUrlHashes.length,
        passwords: manifest.passwordHashes.length,
        extensions: extensions.length,
      },
      extensions,
      syncDisclosure: SYNC_DISCLOSURE,
    };
  }

  /**
   * Seam for P4d (Ditto Companion Extension & Side Panel):
   * Checks whether a given Chrome Web Store extension ID is installed in Ditto's profile.
   */
  isExtensionInstalled(extensionId) {
    if (typeof extensionId !== "string" || !EXTENSION_ID_PATTERN.test(extensionId)) {
      return false;
    }
    const defaultDir = path.join(this.runtime.getProfileDir(), "Default");
    if (!fs.existsSync(defaultDir)) return false;
    return readInstalledExtensionIds(defaultDir).has(extensionId);
  }

  /**
   * Opens a Chrome Web Store install page inside Ditto's own Chrome profile over
   * the P4b CDP pipe (launching Ditto Browser if needed). Also reusable by P4d
   * to install the Ditto Companion Extension.
   */
  async openExtensionInstallPage(extensionId) {
    if (typeof extensionId !== "string" || !EXTENSION_ID_PATTERN.test(extensionId.trim())) {
      const err = new Error("Invalid Chrome Web Store extension ID.");
      err.code = "invalid_extension_id";
      throw err;
    }
    const cleanId = extensionId.trim();
    const storeUrl = `${CWS_DETAIL_BASE}${cleanId}`;
    await this.runtime.ensureRunning(this.launchOptions);
    const res = await this.runtime.sendCdp("Target.createTarget", { url: storeUrl });
    return {
      extensionId: cleanId,
      storeUrl,
      targetId: res?.targetId || "",
    };
  }

  async _injectCookiesOverCdp(cookieEntries) {
    let failed = 0;
    let consecutiveFailures = 0;
    const candidateEntries = [];

    for (let offset = 0; offset < cookieEntries.length; offset += COOKIE_BATCH_SIZE) {
      const slice = cookieEntries.slice(offset, offset + COOKIE_BATCH_SIZE);
      const batchParams = slice.map((entry) => entry.cdpCookie);
      try {
        await (this.runtime.sendTrustedImporterCdp
          ? this.runtime.sendTrustedImporterCdp("Storage.setCookies", { cookies: batchParams })
          : this.runtime.sendCdp("Storage.setCookies", { cookies: batchParams }));
        consecutiveFailures = 0;
        for (const entry of slice) {
          candidateEntries.push(entry);
        }
      } catch {
        // If a single cookie in a chunk violates a Chrome invariant, fall back to
        // per-cookie calls, but bound consecutive failures so a systematic CDP
        // incompatibility never triggers thousands of sequential retries.
        let aborted = false;
        for (let i = 0; i < slice.length; i += 1) {
          const entry = slice[i];
          try {
            await (this.runtime.sendTrustedImporterCdp
              ? this.runtime.sendTrustedImporterCdp("Storage.setCookies", { cookies: [entry.cdpCookie] })
              : this.runtime.sendCdp("Storage.setCookies", { cookies: [entry.cdpCookie] }));
            consecutiveFailures = 0;
            candidateEntries.push(entry);
          } catch {
            failed += 1;
            consecutiveFailures += 1;
            if (consecutiveFailures >= MAX_CONSECUTIVE_COOKIE_CDP_FAILURES) {
              const remainingInSlice = slice.length - i - 1;
              const remainingAfterSlice = cookieEntries.length - (offset + slice.length);
              failed += remainingInSlice + remainingAfterSlice;
              aborted = true;
              break;
            }
          }
        }
        if (aborted) break;
      }
      const pct = 72 + Math.round(((offset + slice.length) / Math.max(1, cookieEntries.length)) * 20);
      this._emitProgress("cookies", pct, `Loaded ${candidateEntries.length} cookies…`);
    }

    // Reconcile candidate cookies against the target store via Storage.getCookies so
    // any cookie silently rejected by Chromium during a resolved Storage.setCookies
    // call is counted as failed rather than recorded in counts or the undo manifest.
    // Match both normalized partitionKey and SHA-256(value) (never storing plaintext)
    // so pre-existing organic cookies with the same domain/name/path are never misattributed.
    let imported = 0;
    const importedHashes = [];
    if (candidateEntries.length > 0) {
      let storedKeyValueSet = null;
      try {
        const readback = await (this.runtime.sendTrustedImporterCdp
          ? this.runtime.sendTrustedImporterCdp("Storage.getCookies", {})
          : this.runtime.sendCdp("Storage.getCookies", {}));
        if (Array.isArray(readback?.cookies)) {
          storedKeyValueSet = new Set();
          for (const c of readback.cookies) {
            const domain = String(c.domain || "");
            const bare = domain.replace(/^\./, "");
            const p = c.path || "/";
            const valHash = cookieValueHash(c.value);
            for (const pk of partitionKeyMatchVariants(c.partitionKey)) {
              storedKeyValueSet.add(`${cookieKeyHash(domain, c.name, p, pk)}:${valHash}`);
              storedKeyValueSet.add(`${cookieKeyHash(`.${bare}`, c.name, p, pk)}:${valHash}`);
              storedKeyValueSet.add(`${cookieKeyHash(bare, c.name, p, pk)}:${valHash}`);
            }
          }
        }
      } catch {
        storedKeyValueSet = null;
      }

      for (const entry of candidateEntries) {
        if (
          !storedKeyValueSet ||
          storedKeyValueSet.has(`${entry.hash}:${entry.valueHash}`)
        ) {
          imported += 1;
          importedHashes.push(entry.hash);
        } else {
          failed += 1;
        }
      }
      this._emitProgress("cookies", 94, `Confirmed ${imported} cookies…`);
    }

    return { imported, failed, importedHashes };
  }

  async importProfile(rawRequest = {}) {
    if (this.inFlight) {
      const err = new Error("A browser import is already in progress.");
      err.code = "import_in_progress";
      throw err;
    }
    if (!rawRequest || typeof rawRequest !== "object" || Array.isArray(rawRequest)) {
      const err = new Error("Import request must be an object.");
      err.code = "invalid_request";
      throw err;
    }
    if (rawRequest.consentConfirmed !== true) {
      const err = new Error("Explicit user consent is required before importing browser data.");
      err.code = "consent_required";
      throw err;
    }
    const profileId = typeof rawRequest.profileId === "string" ? rawRequest.profileId.trim() : "";
    if (!profileId) {
      const err = new Error("Select a browser profile to import.");
      err.code = "missing_profile";
      throw err;
    }

    const rawCats =
      rawRequest.categories && typeof rawRequest.categories === "object"
        ? rawRequest.categories
        : {};
    const categories = {
      cookies: rawCats.cookies === true,
      bookmarks: rawCats.bookmarks === true,
      history: rawCats.history === true,
      passwords: rawCats.passwords === true,
      extensions: rawCats.extensions === true,
    };
    const selectedCategoryNames = Object.entries(categories)
      .filter(([, enabled]) => enabled)
      .map(([name]) => name);
    if (selectedCategoryNames.length === 0) {
      const err = new Error("Select at least one data category to import.");
      err.code = "no_categories_selected";
      throw err;
    }

    const discovered = discoverImportProfiles({
      platform: this.platform,
      homeDir: this.homeDir,
      env: this.env,
      sourceBrowsers: this.sourceBrowsers,
      safariDir: this.safariDir,
      includeSafari: this.includeSafari,
      fsImpl: this.fsImpl || undefined,
    });
    const sourceProfile = discovered.find((p) => p.id === profileId);
    if (!sourceProfile) {
      const err = new Error("Selected browser profile could not be found.");
      err.code = "profile_not_found";
      throw err;
    }
    if (sourceProfile.requiresBrowserDataAccess) {
      throw createBrowserDataAccessError(sourceProfile.browserName);
    }
    const isSafari = sourceProfile.browserId === SAFARI_BROWSER_ID;
    const copyOptions = { platform: this.platform, fsImpl: this.fsImpl || undefined };

    this.inFlight = true;
    let tempDir = "";
    let sourceKey = null;
    let targetKey = null;
    const wasRunning = this.runtime.isRunning();
    let closedForOfflineMerge = false;
    let persistPartialManifest = () => {};

    const counts = {
      cookies: { imported: 0, skippedExpired: 0, skippedProtected: 0, failed: 0 },
      bookmarks: { imported: 0, skippedDuplicates: 0 },
      history: { imported: 0, importedVisits: 0, skippedDuplicates: 0 },
      passwords: { imported: 0, skippedDuplicates: 0, skippedProtected: 0, failed: 0 },
      extensions: { found: 0, alreadyInstalled: 0 },
    };

    try {
      this._throwIfRevoked();
      const safeTargetProfileDir = await ensureSafeProfileDir(this.runtime.getProfileDir());
      const targetDefaultDir = path.join(safeTargetProfileDir, "Default");
      await fsp.mkdir(targetDefaultDir, { recursive: true, mode: 0o700 });
      this._throwIfRevoked();

      // 1. Copy only selected source files into a private 0700 temp directory so
      //    live browser SQLite locks never block or corrupt the source profile.
      this._emitProgress("copying", 8, "Copying selected profile files safely…");
      tempDir = fs.mkdtempSync(path.join(this.tempBaseDir, "ditto-browser-import-"));
      tryChmodSync(tempDir, 0o700);

      const copied = {};
      let safariStaged = null;
      if (isSafari) {
        safariStaged = stageAndReadSafariImport(sourceProfile, categories, tempDir, {
          maxHistoryUrls: this.maxHistoryUrls,
          maxHistoryVisits: this.maxHistoryVisits,
          fsImpl: this.fsImpl || undefined,
        });
      } else {
        if (categories.cookies) {
          const srcCookies = findCookiesDbPath(sourceProfile._profileDir);
          if (srcCookies) {
            copied.cookies = path.join(tempDir, "Cookies");
            copyFileWithSidecars(srcCookies, copied.cookies, sourceProfile.browserName, copyOptions);
          }
        }
        if (categories.bookmarks) {
          const srcBookmarks = resolveSafeRegularFile(sourceProfile._profileDir, "Bookmarks");
          if (srcBookmarks) {
            copied.bookmarks = path.join(tempDir, "Bookmarks");
            copyFileWithSidecars(srcBookmarks, copied.bookmarks, sourceProfile.browserName, copyOptions);
          }
        }
        if (categories.history) {
          const srcHistory = resolveSafeRegularFile(sourceProfile._profileDir, "History");
          if (srcHistory) {
            copied.history = path.join(tempDir, "History");
            copyFileWithSidecars(srcHistory, copied.history, sourceProfile.browserName, copyOptions);
          }
        }
        if (categories.passwords) {
          const srcLogins = resolveSafeRegularFile(sourceProfile._profileDir, "Login Data");
          if (srcLogins) {
            copied.passwords = path.join(tempDir, "Login Data");
            copyFileWithSidecars(srcLogins, copied.passwords, sourceProfile.browserName, copyOptions);
          }
        }
        if (categories.extensions) {
          copied.prefs = [];
          for (const prefName of ["Preferences", "Secure Preferences"]) {
            const srcPref = resolveSafeRegularFile(sourceProfile._profileDir, prefName);
            if (srcPref) {
              const dstPref = path.join(tempDir, prefName);
              copyFileWithSidecars(srcPref, dstPref, sourceProfile.browserName, copyOptions);
              copied.prefs.push(dstPref);
            }
          }
        }
      }

      // 2. Read OS encryption key(s) only when encrypted categories are selected.
      const useWindowsDpapi = this.platform === "win32" && !this._hasCustomSafeStorage;
      const needsSourceKey = Boolean(copied.cookies || copied.passwords);
      if (needsSourceKey) {
        if (useWindowsDpapi) {
          this._emitProgress(
            "keychain",
            18,
            `Unlocking ${sourceProfile.browserName} Windows DPAPI key…`,
          );
          const sourceLocalState = sourceProfile._userDataDir
            ? resolveSafeRegularFile(sourceProfile._userDataDir, "Local State")
            : null;
          if (!sourceLocalState) {
            const err = new Error(
              `Could not find Local State for ${sourceProfile.browserName}. Open the browser once and try again.`,
            );
            err.code = "local_state_missing";
            throw err;
          }
          sourceKey = await this.readWindowsMasterKey(sourceLocalState);
        } else {
          this._emitProgress(
            "keychain",
            18,
            `Reading "${sourceProfile.keychainService}" from macOS Keychain…`,
          );
          const sourcePassBuf = await this.getSafeStoragePassword(
            sourceProfile.keychainService,
            sourceProfile.keychainAccount,
          );
          try {
            sourceKey = deriveChromiumAesKey(sourcePassBuf);
          } finally {
            zeroBuffer(sourcePassBuf);
          }

          if (copied.passwords) {
            this._throwIfRevoked();
            const targetKeychain = resolveTargetBrowserKeychain(this.runtime, this.launchOptions);
            if (targetKeychain.service === sourceProfile.keychainService) {
              targetKey = Buffer.from(sourceKey);
            } else {
              this._emitProgress(
                "keychain",
                24,
                `Reading "${targetKeychain.service}" for Ditto Browser…`,
              );
              const targetPassBuf = await this.getSafeStoragePassword(
                targetKeychain.service,
                targetKeychain.account,
              );
              try {
                targetKey = deriveChromiumAesKey(targetPassBuf);
              } finally {
                zeroBuffer(targetPassBuf);
              }
            }
          }
        }
      }

      const manifest = readImportManifest(safeTargetProfileDir);
      let manifestDirty = false;
      persistPartialManifest = () => {
        if (!manifestDirty) return;
        try {
          writeImportManifest(safeTargetProfileDir, manifest);
          manifestDirty = false;
        } catch {
          // Best-effort persistence on partial progress.
        }
      };
      const hasStagedBookmarks = Boolean(copied.bookmarks || safariStaged?.bookmarksDoc);
      const hasStagedHistory = Boolean(copied.history || safariStaged?.historyData);
      const needsOfflineMerge = Boolean(hasStagedBookmarks || hasStagedHistory || copied.passwords);

      // 3. If History or Login Data does not yet exist in a real Chrome profile,
      //    bootstrap the profile once so Chrome itself creates its native current-version
      //    SQLite schemas (meta.version + columns) before we merge rows into them.
      const targetHistoryPath = path.join(targetDefaultDir, "History");
      const targetLoginPath = path.join(targetDefaultDir, "Login Data");
      const targetLocalStatePath = path.join(safeTargetProfileDir, "Local State");
      const needsProfileBootstrap =
        (hasStagedHistory && !fs.existsSync(targetHistoryPath)) ||
        (Boolean(copied.passwords) &&
          (!fs.existsSync(targetLoginPath) ||
            (useWindowsDpapi && !fs.existsSync(targetLocalStatePath))));

      if (needsProfileBootstrap && !this.runtime.isRunning()) {
        this._emitProgress("preparing", 27, "Initializing Ditto Browser profile…");
        const bootStatus = await this.runtime.ensureRunning(this.launchOptions);
        const isRealProcess = Boolean(bootStatus && typeof bootStatus.pid === "number" && bootStatus.pid > 1);
        if (isRealProcess) {
          const deadline = Date.now() + 4_000;
          while (Date.now() < deadline) {
            const histReady = !hasStagedHistory || fs.existsSync(targetHistoryPath);
            const loginReady = !copied.passwords || fs.existsSync(targetLoginPath);
            const localStateReady =
              !useWindowsDpapi || !copied.passwords || fs.existsSync(targetLocalStatePath);
            if (histReady && loginReady && localStateReady) break;
            await new Promise((r) => setTimeout(r, 150));
          }
        }
        await this.runtime.close("browser_import");
        closedForOfflineMerge = true;
      } else if (needsOfflineMerge && this.runtime.isRunning()) {
        // Close Ditto Browser before mutating on-disk profile files so Chrome
        // cannot clobber Bookmarks or hold SQLite locks on History / Login Data.
        this._emitProgress("preparing", 30, "Pausing Ditto Browser to merge profile data…");
        await this.runtime.close("browser_import");
        closedForOfflineMerge = true;
      }

      if (copied.passwords && useWindowsDpapi) {
        this._throwIfRevoked();
        const safeTargetLocalState = resolveSafeRegularFile(safeTargetProfileDir, "Local State");
        if (!safeTargetLocalState) {
          const err = new Error(
            "Could not initialize Ditto Browser Local State for Windows password encryption.",
          );
          err.code = "local_state_missing";
          throw err;
        }
        targetKey = await this.readWindowsMasterKey(safeTargetLocalState);
      }

      // 4. Bookmarks merge (idempotent).
      this._throwIfRevoked();
      if (hasStagedBookmarks) {
        this._emitProgress("bookmarks", 38, "Merging bookmarks…");
        const bmRes = safariStaged?.bookmarksDoc
          ? mergeBookmarksDocument(
              safariStaged.bookmarksDoc,
              path.join(targetDefaultDir, "Bookmarks"),
            )
          : mergeBookmarksFiles(copied.bookmarks, path.join(targetDefaultDir, "Bookmarks"));
        counts.bookmarks.imported = bmRes.imported;
        counts.bookmarks.skippedDuplicates = bmRes.skippedDuplicates;
        if (bmRes.addedGuids.length > 0) {
          manifest.bookmarkGuids = mergeUniqueStrings(manifest.bookmarkGuids, bmRes.addedGuids);
          manifestDirty = true;
          persistPartialManifest();
        }
      }

      // 5. History merge (idempotent).
      if (hasStagedHistory) {
        this._emitProgress("history", 48, "Merging browsing history…");
        const histRes = safariStaged?.historyData
          ? mergeHistoryRows(
              safariStaged.historyData.srcUrls,
              safariStaged.historyData.srcVisits,
              path.join(targetDefaultDir, "History"),
            )
          : mergeHistoryDatabases(copied.history, path.join(targetDefaultDir, "History"), {
              maxHistoryUrls: this.maxHistoryUrls,
              maxHistoryVisits: this.maxHistoryVisits,
            });
        counts.history.imported = histRes.imported;
        counts.history.importedVisits = histRes.importedVisits;
        counts.history.skippedDuplicates = histRes.skippedDuplicates;
        if (histRes.addedUrlHashes.length > 0 || histRes.addedVisitKeys.length > 0) {
          manifest.historyUrlHashes = mergeUniqueStrings(
            manifest.historyUrlHashes,
            histRes.addedUrlHashes,
          );
          manifest.historyVisitKeys = mergeUniqueStrings(
            manifest.historyVisitKeys,
            histRes.addedVisitKeys,
          );
          manifestDirty = true;
          persistPartialManifest();
        }
      }

      // 6. Saved passwords merge (decrypted & re-encrypted strictly in memory, never CSV).
      if (copied.passwords) {
        this._emitProgress("passwords", 58, "Re-encrypting saved passwords locally…");
        const pwRes = mergeLoginDataDatabases(
          copied.passwords,
          path.join(targetDefaultDir, "Login Data"),
          sourceKey,
          targetKey,
        );
        counts.passwords.imported = pwRes.imported;
        counts.passwords.skippedDuplicates = pwRes.skippedDuplicates;
        counts.passwords.skippedProtected = pwRes.skippedProtected;
        counts.passwords.failed = pwRes.decryptFailed;
        if (pwRes.addedPasswordHashes.length > 0) {
          manifest.passwordHashes = mergeUniqueStrings(
            manifest.passwordHashes,
            pwRes.addedPasswordHashes,
          );
          manifestDirty = true;
          persistPartialManifest();
        }
      }

      // 7. Extensions discovery (Chrome Web Store one-click install list).
      let discoveredExtensions = manifest.extensions;
      if (categories.extensions && Array.isArray(copied.prefs) && copied.prefs.length > 0) {
        this._emitProgress("extensions", 66, "Scanning installed Chrome Web Store extensions…");
        discoveredExtensions = parseWebStoreExtensions(copied.prefs, targetDefaultDir);
        counts.extensions.found = discoveredExtensions.length;
        counts.extensions.alreadyInstalled = discoveredExtensions.filter(
          (e) => e.alreadyInstalled,
        ).length;
        manifest.extensions = discoveredExtensions;
        manifestDirty = true;
        persistPartialManifest();
      }

      // 8. Cookies: decrypt in memory and inject via CDP Storage.setCookies over the P4b pipe.
      this._throwIfRevoked();
      if (copied.cookies) {
        this._emitProgress("cookies", 70, "Decrypting cookies locally…");
        const parsedCookies = readCookiesFromCopiedDb(
          copied.cookies,
          sourceKey,
          this.now().getTime() / 1000,
        );
        counts.cookies.skippedExpired = parsedCookies.skippedExpired;
        counts.cookies.skippedProtected = parsedCookies.skippedProtected;
        counts.cookies.failed = parsedCookies.decryptFailed;

        if (parsedCookies.cookies.length > 0) {
          this._throwIfRevoked();
          if (!this._canRelaunchRuntime()) {
            counts.cookies.failed += parsedCookies.cookies.length;
          } else {
            await this.runtime.ensureRunning(this.launchOptions);
            this._throwIfRevoked();
            closedForOfflineMerge = false;
            const injectRes = await this._injectCookiesOverCdp(parsedCookies.cookies);
            counts.cookies.imported = injectRes.imported;
            counts.cookies.failed += injectRes.failed;
            if (injectRes.importedHashes.length > 0) {
              manifest.cookieHashes = mergeUniqueStrings(
                manifest.cookieHashes,
                injectRes.importedHashes,
              );
              manifestDirty = true;
              persistPartialManifest();
            }
          }
        }
      }

      if (closedForOfflineMerge && wasRunning && this._canRelaunchRuntime()) {
        await this.runtime.ensureRunning(this.launchOptions);
        closedForOfflineMerge = false;
      }

      const importedAt = this.now().toISOString();
      manifest.lastImportedAt = importedAt;
      manifest.lastSource = {
        id: sourceProfile.id,
        browserId: sourceProfile.browserId,
        browserName: sourceProfile.browserName,
        profileDirName: sourceProfile.profileDirName,
        displayName: sourceProfile.displayName,
      };
      manifest.lastCounts = counts;
      writeImportManifest(safeTargetProfileDir, manifest);

      // Write ONE desktop-local lifecycle audit event with counts only — never contents.
      // Key names avoid secret-redaction tokens ("cookie"/"password") so numeric counts
      // remain legible in computer-actions.jsonl while zero secret data is ever logged.
      this._recordAudit("local_browser_import", "succeeded", {
        sourceBrowser: sourceProfile.browserId,
        categories: selectedCategoryNames,
        counts: {
          sessionsImported: counts.cookies.imported,
          sessionsSkippedExpired: counts.cookies.skippedExpired,
          sessionsSkippedProtected: counts.cookies.skippedProtected,
          sessionsFailed: counts.cookies.failed,
          bookmarksImported: counts.bookmarks.imported,
          bookmarksSkippedDuplicates: counts.bookmarks.skippedDuplicates,
          historyUrlsImported: counts.history.imported,
          historyVisitsImported: counts.history.importedVisits,
          historySkippedDuplicates: counts.history.skippedDuplicates,
          savedLoginsImported: counts.passwords.imported,
          savedLoginsSkippedDuplicates: counts.passwords.skippedDuplicates,
          savedLoginsSkippedProtected: counts.passwords.skippedProtected,
          savedLoginsFailed: counts.passwords.failed,
          extensionsFound: counts.extensions.found,
        },
      });

      this._emitProgress("done", 100, "Import complete.");

      return {
        importedAt,
        source: manifest.lastSource,
        categories: selectedCategoryNames,
        counts,
        extensions: discoveredExtensions,
        syncDisclosure: SYNC_DISCLOSURE,
      };
    } catch (err) {
      persistPartialManifest();
      const code =
        err && typeof err === "object" && "code" in err ? String(err.code) : "import_failed";
      this._recordAudit(
        "local_browser_import",
        "failed",
        {
          sourceBrowser: sourceProfile?.browserId || "unknown",
          categories: selectedCategoryNames,
        },
        code,
      );
      if (closedForOfflineMerge && wasRunning && this._canRelaunchRuntime()) {
        await this.runtime.ensureRunning(this.launchOptions).catch(() => {});
      }
      throw err;
    } finally {
      zeroBuffer(sourceKey);
      zeroBuffer(targetKey);
      if (tempDir) {
        try {
          fs.rmSync(tempDir, { recursive: true, force: true });
        } catch {
          // Best-effort temp cleanup.
        }
      }
      this.inFlight = false;
    }
  }

  /**
   * Undo path ("Clear imported data"): removes imported cookies, bookmarks,
   * history, saved passwords, and extension list tracked by the opaque local
   * import manifest while preserving organic data created in Ditto Browser.
   */
  async clearImportedData() {
    if (this.inFlight) {
      const err = new Error("Wait for the active import to finish before clearing imported data.");
      err.code = "import_in_progress";
      throw err;
    }
    this.inFlight = true;
    const wasRunning = this.runtime.isRunning();
    const cleared = {
      cookies: 0,
      bookmarks: 0,
      historyUrls: 0,
      passwords: 0,
      extensions: 0,
    };

    try {
      const profileDir = await ensureSafeProfileDir(this.runtime.getProfileDir());
      const defaultDir = path.join(profileDir, "Default");
      const manifest = readImportManifest(profileDir);

      // 1. Clear imported cookies over CDP if any cookie hashes are tracked.
      if (manifest.cookieHashes.length > 0) {
        const cookieHashSet = new Set(manifest.cookieHashes);
        // Legacy manifests written before CHIPS partitionKey hashing only stored unpartitioned hashes.
        const allowLegacyUnpartitionedFallback = manifest.cookieHashesIncludePartitionKey !== true;
        if (this.runtime.isRunning()) {
          const allRes = await (this.runtime.sendTrustedImporterCdp
            ? this.runtime.sendTrustedImporterCdp("Storage.getCookies", {})
            : this.runtime.sendCdp("Storage.getCookies", {}));
          const currentCookies = Array.isArray(allRes?.cookies) ? allRes.cookies : [];
          const toDelete = currentCookies.filter((c) => {
            const bare = String(c.domain || "").replace(/^\./, "");
            const variants = partitionKeyMatchVariants(c.partitionKey);
            if (allowLegacyUnpartitionedFallback && c.partitionKey) {
              variants.push(null);
            }
            return variants.some(
              (pk) =>
                cookieHashSet.has(cookieKeyHash(c.domain, c.name, c.path, pk)) ||
                cookieHashSet.has(cookieKeyHash(`.${bare}`, c.name, c.path, pk)) ||
                cookieHashSet.has(cookieKeyHash(bare, c.name, c.path, pk)),
            );
          });

          if (toDelete.length > 0) {
            let pageSessionId = "";
            let createdHelperTargetId = "";
            try {
              const targetsRes = await this.runtime.sendCdp("Target.getTargets", {});
              const pageTarget = (targetsRes?.targetInfos || []).find((t) => t.type === "page");
              let targetId = pageTarget?.targetId || "";
              if (!targetId) {
                const created = await this.runtime.sendCdp("Target.createTarget", {
                  url: "about:blank",
                });
                targetId = created?.targetId || "";
                createdHelperTargetId = targetId;
              }
              if (targetId) {
                const attached = await this.runtime.sendCdp("Target.attachToTarget", {
                  targetId,
                  flatten: true,
                });
                pageSessionId = attached?.sessionId || "";
              }
            } catch {
              pageSessionId = "";
            }

            let cookieDeleteFailures = 0;
            const deletedHashes = new Set();
            try {
              for (const c of toDelete) {
                const delParams = {
                  name: c.name,
                  domain: c.domain,
                  path: c.path || "/",
                };
                if (c.partitionKey !== undefined && c.partitionKey !== null) {
                  delParams.partitionKey = c.partitionKey;
                }
                try {
                  if (pageSessionId) {
                    await (this.runtime.sendTrustedImporterCdp
                      ? this.runtime.sendTrustedImporterCdp("Network.deleteCookies", delParams, {
                          sessionId: pageSessionId,
                        })
                      : this.runtime.sendCdp("Network.deleteCookies", delParams, {
                          sessionId: pageSessionId,
                        }));
                  } else {
                    await (this.runtime.sendTrustedImporterCdp
                      ? this.runtime.sendTrustedImporterCdp("Network.deleteCookies", delParams)
                      : this.runtime.sendCdp("Network.deleteCookies", delParams));
                  }
                  cleared.cookies += 1;
                  const bare = String(c.domain || "").replace(/^\./, "");
                  const delVariants = partitionKeyMatchVariants(c.partitionKey);
                  if (allowLegacyUnpartitionedFallback && c.partitionKey) {
                    delVariants.push(null);
                  }
                  for (const pk of delVariants) {
                    deletedHashes.add(cookieKeyHash(c.domain, c.name, c.path, pk));
                    deletedHashes.add(cookieKeyHash(`.${bare}`, c.name, c.path, pk));
                    deletedHashes.add(cookieKeyHash(bare, c.name, c.path, pk));
                  }
                } catch {
                  cookieDeleteFailures += 1;
                }
              }
            } finally {
              if (pageSessionId) {
                await this.runtime
                  .sendCdp("Target.detachFromTarget", { sessionId: pageSessionId })
                  .catch(() => {});
              }
              if (createdHelperTargetId) {
                await this.runtime
                  .sendCdp("Target.closeTarget", { targetId: createdHelperTargetId })
                  .catch(() => {});
              }
            }
            if (cookieDeleteFailures > 0) {
              // Retain un-deleted cookie hashes in the manifest so a retry can finish clearing them.
              manifest.cookieHashes = manifest.cookieHashes.filter((h) => !deletedHashes.has(h));
              writeImportManifest(profileDir, manifest);
              const err = new Error(
                `Failed to clear ${cookieDeleteFailures} imported cookie(s) via CDP. Retry Clear imported data to finish.`,
              );
              err.code = "cookie_clear_failed";
              throw err;
            }
          }
        } else {
          // If Chrome is closed, delete matching cookie rows directly from SQLite.
          const cookiesDbPath = findCookiesDbPath(defaultDir);
          if (cookiesDbPath) {
            const db = new DatabaseSync(cookiesDbPath, { readBigInts: true });
            try {
              const cols = readTableColumns(db, "cookies");
              const topFrameSelect = cols.has("top_frame_site_key")
                ? "top_frame_site_key"
                : "'' AS top_frame_site_key";
              const crossSiteSelect = cols.has("has_cross_site_ancestor")
                ? "has_cross_site_ancestor"
                : "0 AS has_cross_site_ancestor";
              const rows = db
                .prepare(
                  `SELECT rowid AS _rowid, host_key, name, path, ${topFrameSelect}, ${crossSiteSelect} FROM cookies`,
                )
                .all();
              const del = db.prepare("DELETE FROM cookies WHERE rowid = ?");
              db.exec("BEGIN IMMEDIATE");
              try {
                for (const row of rows) {
                  const topSite =
                    typeof row.top_frame_site_key === "string"
                      ? row.top_frame_site_key.trim()
                      : "";
                  const pk = topSite
                    ? {
                        topLevelSite: topSite,
                        hasCrossSiteAncestor: Boolean(Number(row.has_cross_site_ancestor)),
                      }
                    : null;
                  const matchesPartitioned = cookieHashSet.has(
                    cookieKeyHash(row.host_key, row.name, row.path, pk),
                  );
                  const matchesLegacy =
                    allowLegacyUnpartitionedFallback &&
                    pk !== null &&
                    cookieHashSet.has(cookieKeyHash(row.host_key, row.name, row.path, null));
                  if (matchesPartitioned || matchesLegacy) {
                    del.run(row._rowid);
                    cleared.cookies += 1;
                  }
                }
                db.exec("COMMIT");
              } catch (err) {
                db.exec("ROLLBACK");
                throw err;
              }
            } finally {
              db.close();
            }
          }
        }
      }

      // 2. Close Ditto Chrome before modifying on-disk Bookmarks, History, Login Data.
      const needsOfflineClear =
        manifest.bookmarkGuids.length > 0 ||
        manifest.historyUrlHashes.length > 0 ||
        manifest.historyVisitKeys.length > 0 ||
        manifest.passwordHashes.length > 0;
      if (needsOfflineClear && this.runtime.isRunning()) {
        await this.runtime.close("browser_import_clear");
      }

      if (manifest.bookmarkGuids.length > 0) {
        cleared.bookmarks = clearImportedBookmarks(
          path.join(defaultDir, "Bookmarks"),
          manifest.bookmarkGuids,
        );
      }

      if (manifest.historyUrlHashes.length > 0 || manifest.historyVisitKeys.length > 0) {
        cleared.historyUrls = clearImportedHistory(
          path.join(defaultDir, "History"),
          manifest.historyUrlHashes,
          manifest.historyVisitKeys,
        );
      }

      if (manifest.passwordHashes.length > 0) {
        cleared.passwords = clearImportedPasswords(
          path.join(defaultDir, "Login Data"),
          manifest.passwordHashes,
        );
      }

      cleared.extensions = manifest.extensions.length;

      const manifestPath = path.join(profileDir, MANIFEST_FILENAME);
      await fsp.rm(manifestPath, { force: true }).catch(() => {});

      if (wasRunning && !this.runtime.isRunning() && this._canRelaunchRuntime()) {
        await this.runtime.ensureRunning(this.launchOptions).catch(() => {});
      }

      this._recordAudit("local_browser_import_clear", "succeeded", {
        counts: {
          sessionsCleared: cleared.cookies,
          bookmarksCleared: cleared.bookmarks,
          historyUrlsCleared: cleared.historyUrls,
          savedLoginsCleared: cleared.passwords,
          extensionsCleared: cleared.extensions,
        },
      });

      return { cleared };
    } catch (err) {
      const code =
        err && typeof err === "object" && "code" in err ? String(err.code) : "clear_failed";
      this._recordAudit("local_browser_import_clear", "failed", {
        counts: {
          sessionsCleared: cleared.cookies,
          bookmarksCleared: cleared.bookmarks,
          historyUrlsCleared: cleared.historyUrls,
          savedLoginsCleared: cleared.passwords,
          extensionsCleared: cleared.extensions,
        },
      }, code);
      if (wasRunning && !this.runtime.isRunning() && this._canRelaunchRuntime()) {
        await this.runtime.ensureRunning(this.launchOptions).catch(() => {});
      }
      throw err;
    } finally {
      this.inFlight = false;
    }
  }
}

module.exports = {
  BrowserProfileImporter,
  CWS_DETAIL_BASE,
  EXTENSION_ID_PATTERN,
  MANIFEST_FILENAME,
  SOURCE_BROWSERS,
  clearImportedBookmarks,
  clearImportedHistory,
  clearImportedPasswords,
  cookieKeyHash,
  discoverImportProfiles,
  mergeBookmarksDocument,
  mergeBookmarksFiles,
  mergeHistoryDatabases,
  mergeHistoryRows,
  mergeLoginDataDatabases,
  normalizePartitionKey,
  parseWebStoreExtensions,
  passwordKeyHash,
  readCookiesFromCopiedDb,
  webkitMicrosToUnixSeconds,
};
