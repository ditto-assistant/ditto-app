"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const SAFARI_BROWSER_ID = "safari";
const SAFARI_BROWSER_NAME = "Safari";
const SAFARI_PROFILE_DIR_NAME = "Default";
const SAFARI_PROFILE_ID = `${SAFARI_BROWSER_ID}:${SAFARI_PROFILE_DIR_NAME}`;
const SAFARI_MAC_REL_PATH = Object.freeze(["Library", "Safari"]);
const FULL_DISK_ACCESS_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";

// Seconds between Unix epoch (1970-01-01) and Apple Core Data epoch (2001-01-01).
const APPLE_EPOCH_TO_UNIX_SECONDS = 978307200;
// Seconds between Chrome/WebKit epoch (1601-01-01) and Unix epoch (1970-01-01).
const CHROME_EPOCH_OFFSET_SECONDS = 11644473600n;
// Seconds between Chrome/WebKit epoch (1601-01-01) and Apple Core Data epoch (2001-01-01).
const APPLE_EPOCH_TO_CHROME_SECONDS = CHROME_EPOCH_OFFSET_SECONDS + BigInt(APPLE_EPOCH_TO_UNIX_SECONDS);

const MAX_PLIST_BYTES = 64 * 1024 * 1024;
const MAX_PLIST_OBJECTS = 500_000;
const MAX_PLIST_VISITS = 2_000_000;
const MAX_XML_PLIST_TOKENS = 2_000_000;
const MAX_PLIST_DEPTH = 128;
const MAX_BOOKMARK_DEPTH = 64;
const MAX_BOOKMARK_NODES = 200_000;
const DEFAULT_MAX_HISTORY_URLS = 25_000;
const DEFAULT_MAX_HISTORY_VISITS = 50_000;
const BPLIST_MAGIC = "bplist00";

function isSafeChildSegment(name) {
  if (typeof name !== "string" || !name.trim()) return false;
  if (name === "." || name === "..") return false;
  if (/[/\\\0]/.test(name)) return false;
  return true;
}

function isPermissionDeniedError(err) {
  return Boolean(
    err &&
      typeof err === "object" &&
      (err.code === "EPERM" || err.code === "EACCES"),
  );
}

function createCodedError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function createFullDiskAccessError(detail = "") {
  const base =
    "Safari bookmarks and history require macOS Full Disk Access. Open System Settings > Privacy & Security > Full Disk Access, enable Ditto, then try again.";
  return createCodedError("full_disk_access_required", detail ? `${base} (${detail})` : base);
}

function resolveSafariDir({ platform, homeDir, safariDir } = {}) {
  if (typeof safariDir === "string" && safariDir.trim()) {
    return safariDir.trim();
  }
  if (platform === "darwin" && typeof homeDir === "string" && homeDir.trim()) {
    return path.join(homeDir, ...SAFARI_MAC_REL_PATH);
  }
  return "";
}

/**
 * Probes whether a direct child file inside `dirPath` is a readable, regular,
 * non-symlink file. Unlike Chromium's silent null fallback, `EPERM`/`EACCES`
 * is returned explicitly as `{ status: "permission_denied" }` so macOS TCC
 * blocks are never mistaken for missing files.
 */
function probeReadableRegularFile(dirPath, fileName, fsImpl = fs) {
  if (!isSafeChildSegment(fileName)) {
    return { status: "invalid", path: null };
  }
  let realDir;
  try {
    realDir = fsImpl.realpathSync(dirPath);
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      return { status: "permission_denied", path: null };
    }
    if (err && (err.code === "ENOENT" || err.code === "ENOTDIR")) {
      return { status: "missing", path: null };
    }
    return { status: "invalid", path: null };
  }

  const candidate = path.join(realDir, fileName);
  let stat;
  try {
    stat = fsImpl.lstatSync(candidate);
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      return { status: "permission_denied", path: null };
    }
    if (err && (err.code === "ENOENT" || err.code === "ENOTDIR")) {
      return { status: "missing", path: null };
    }
    return { status: "invalid", path: null };
  }

  if (stat.isSymbolicLink() || !stat.isFile()) {
    return { status: "invalid", path: null };
  }

  let realTarget;
  try {
    realTarget = fsImpl.realpathSync(candidate);
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      return { status: "permission_denied", path: null };
    }
    return { status: "invalid", path: null };
  }

  if (realTarget !== candidate) {
    return { status: "invalid", path: null };
  }

  // On macOS TCC, lstat() on ~/Library/Safari/* may succeed while open() fails with EPERM.
  let fd;
  try {
    fd = fsImpl.openSync(realTarget, "r");
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      return { status: "permission_denied", path: null };
    }
    if (err && err.code === "ENOENT") {
      return { status: "missing", path: null };
    }
    return { status: "invalid", path: null };
  } finally {
    if (typeof fd === "number") {
      try {
        fsImpl.closeSync(fd);
      } catch {
        // Ignore close errors.
      }
    }
  }

  return { status: "readable", path: realTarget };
}

/**
 * Copies a Safari source file and any existing SQLite sidecars (`-wal`, `-shm`,
 * `-journal`) into a private temp directory. Only `ENOENT` is ignored on
 * optional sidecars; `EPERM`/`EACCES` or copy errors propagate so we never
 * silently drop a WAL or produce a partial snapshot.
 */
function copySafariFileWithSidecars(srcFile, destFile, fsImpl = fs) {
  try {
    fsImpl.copyFileSync(srcFile, destFile);
    fsImpl.chmodSync(destFile, 0o600);
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      throw createFullDiskAccessError();
    }
    throw err;
  }

  for (const suffix of ["-wal", "-shm", "-journal"]) {
    const sidecarSrc = `${srcFile}${suffix}`;
    let st;
    try {
      st = fsImpl.lstatSync(sidecarSrc);
    } catch (err) {
      if (err && err.code === "ENOENT") continue;
      if (isPermissionDeniedError(err)) {
        throw createFullDiskAccessError();
      }
      throw err;
    }
    if (st.isSymbolicLink() || !st.isFile()) continue;
    const sidecarDest = `${destFile}${suffix}`;
    try {
      fsImpl.copyFileSync(sidecarSrc, sidecarDest);
      fsImpl.chmodSync(sidecarDest, 0o600);
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        throw createFullDiskAccessError();
      }
      throw err;
    }
  }
}

/**
 * Discovers the macOS Safari profile (`~/Library/Safari`) and detects whether
 * macOS Full Disk Access (TCC) is blocking reads.
 */
function discoverSafariProfile(deps = {}) {
  const platform = deps.platform ?? process.platform;
  const homeDir = deps.homeDir ?? "";
  const fsImpl = deps.fsImpl ?? fs;
  const safariDir = resolveSafariDir({
    platform,
    homeDir,
    safariDir: deps.safariDir,
  });
  if (!safariDir) return null;

  let rootStat;
  try {
    rootStat = fsImpl.lstatSync(safariDir);
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      return {
        id: SAFARI_PROFILE_ID,
        browserId: SAFARI_BROWSER_ID,
        browserName: SAFARI_BROWSER_NAME,
        keychainService: "",
        keychainAccount: "",
        profileDirName: SAFARI_PROFILE_DIR_NAME,
        displayName: SAFARI_BROWSER_NAME,
        email: "",
        avatarDataUrl: null,
        available: {
          cookies: false,
          bookmarks: true,
          history: true,
          passwords: false,
          extensions: false,
        },
        requiresFullDiskAccess: true,
        _profileDir: safariDir,
      };
    }
    return null;
  }

  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    return null;
  }

  const bookmarksProbe = probeReadableRegularFile(safariDir, "Bookmarks.plist", fsImpl);
  const historyProbe = probeReadableRegularFile(safariDir, "History.db", fsImpl);

  let dirPermissionDenied = false;
  if (bookmarksProbe.status === "missing" && historyProbe.status === "missing") {
    try {
      fsImpl.readdirSync(safariDir);
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        dirPermissionDenied = true;
      }
    }
  }

  const requiresFullDiskAccess =
    dirPermissionDenied ||
    bookmarksProbe.status === "permission_denied" ||
    historyProbe.status === "permission_denied";

  if (requiresFullDiskAccess) {
    return {
      id: SAFARI_PROFILE_ID,
      browserId: SAFARI_BROWSER_ID,
      browserName: SAFARI_BROWSER_NAME,
      keychainService: "",
      keychainAccount: "",
      profileDirName: SAFARI_PROFILE_DIR_NAME,
      displayName: SAFARI_BROWSER_NAME,
      email: "",
      avatarDataUrl: null,
      available: {
        cookies: false,
        bookmarks:
          dirPermissionDenied ||
          bookmarksProbe.status === "readable" ||
          bookmarksProbe.status === "permission_denied",
        history:
          dirPermissionDenied ||
          historyProbe.status === "readable" ||
          historyProbe.status === "permission_denied",
        passwords: false,
        extensions: false,
      },
      requiresFullDiskAccess: true,
      _profileDir: safariDir,
    };
  }

  const hasBookmarks = bookmarksProbe.status === "readable";
  const hasHistory = historyProbe.status === "readable";
  if (!hasBookmarks && !hasHistory) {
    return null;
  }

  return {
    id: SAFARI_PROFILE_ID,
    browserId: SAFARI_BROWSER_ID,
    browserName: SAFARI_BROWSER_NAME,
    keychainService: "",
    keychainAccount: "",
    profileDirName: SAFARI_PROFILE_DIR_NAME,
    displayName: SAFARI_BROWSER_NAME,
    email: "",
    avatarDataUrl: null,
    available: {
      cookies: false,
      bookmarks: hasBookmarks,
      history: hasHistory,
      passwords: false,
      extensions: false,
    },
    requiresFullDiskAccess: false,
    _profileDir: safariDir,
  };
}

function readUnsignedBE(buf, offset, byteLength) {
  if (offset < 0 || byteLength <= 0 || offset + byteLength > buf.length) {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist binary data is truncated.",
    );
  }
  if (byteLength === 1) return buf[offset];
  if (byteLength === 2) return buf.readUInt16BE(offset);
  if (byteLength === 4) return buf.readUInt32BE(offset);
  if (byteLength === 8) {
    const val = buf.readBigUInt64BE(offset);
    if (val > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw createCodedError(
        "invalid_safari_bookmarks",
        "Safari Bookmarks.plist integer exceeds safe bounds.",
      );
    }
    return Number(val);
  }
  let acc = 0n;
  for (let i = 0; i < byteLength; i += 1) {
    acc = (acc << 8n) | BigInt(buf[offset + i]);
  }
  if (acc > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist integer exceeds safe bounds.",
    );
  }
  return Number(acc);
}

function readBinaryPlistIntObject(buf, pos) {
  if (pos >= buf.length) {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist extended length marker is truncated.",
    );
  }
  const marker = buf[pos];
  const type = (marker & 0xf0) >> 4;
  const info = marker & 0x0f;
  if (type !== 0x1 || info > 4) {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist has an invalid integer length marker.",
    );
  }
  const byteCount = 1 << info;
  if (pos + 1 + byteCount > buf.length) {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist integer payload is truncated.",
    );
  }
  if (byteCount === 8) {
    const signed = buf.readBigInt64BE(pos + 1);
    return {
      value:
        signed >= BigInt(Number.MIN_SAFE_INTEGER) && signed <= BigInt(Number.MAX_SAFE_INTEGER)
          ? Number(signed)
          : signed,
      nextPos: pos + 1 + byteCount,
    };
  }
  if (byteCount === 16) {
    let val = 0n;
    for (let i = 0; i < 16; i += 1) {
      val = (val << 8n) | BigInt(buf[pos + 1 + i]);
    }
    if (buf[pos + 1] & 0x80) {
      val -= 1n << 128n;
    }
    return { value: val, nextPos: pos + 1 + byteCount };
  }
  return {
    value: readUnsignedBE(buf, pos + 1, byteCount),
    nextPos: pos + 1 + byteCount,
  };
}

function readLengthAndDataOffset(buf, pos, info) {
  if (info < 0x0f) {
    return { length: info, dataOffset: pos + 1 };
  }
  const intObj = readBinaryPlistIntObject(buf, pos + 1);
  const length = typeof intObj.value === "bigint" ? Number(intObj.value) : intObj.value;
  if (!Number.isInteger(length) || length < 0 || length > MAX_PLIST_BYTES) {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist contains an out-of-range length.",
    );
  }
  return { length, dataOffset: intObj.nextPos };
}

/**
 * Pure-JS parser for Apple binary property lists (`bplist00`).
 * Enforces size, object count, nesting depth, and cycle limits so untrusted or
 * corrupt files fail cleanly without excessive memory or stack usage.
 */
function parseBinaryPlist(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 40) {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist binary file is too small.",
    );
  }
  if (buf.length > MAX_PLIST_BYTES) {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist exceeds maximum supported size.",
    );
  }
  if (buf.subarray(0, 8).toString("ascii") !== BPLIST_MAGIC) {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist does not have a valid bplist00 header.",
    );
  }

  const trailerOffset = buf.length - 32;
  const offsetIntSize = buf[trailerOffset + 6];
  const objectRefSize = buf[trailerOffset + 7];
  if (
    ![1, 2, 4, 8].includes(offsetIntSize) ||
    ![1, 2, 4, 8].includes(objectRefSize)
  ) {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist trailer has invalid integer widths.",
    );
  }

  const numObjects = readUnsignedBE(buf, trailerOffset + 8, 8);
  const topObject = readUnsignedBE(buf, trailerOffset + 16, 8);
  const offsetTableOffset = readUnsignedBE(buf, trailerOffset + 24, 8);

  if (numObjects <= 0 || numObjects > MAX_PLIST_OBJECTS) {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist object count is out of bounds.",
    );
  }
  if (topObject < 0 || topObject >= numObjects) {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist top object index is out of bounds.",
    );
  }
  if (
    offsetTableOffset < 8 ||
    offsetTableOffset + numObjects * offsetIntSize > trailerOffset
  ) {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist offset table is out of bounds.",
    );
  }

  const getObjectOffset = (objIdx) => {
    if (objIdx < 0 || objIdx >= numObjects) {
      throw createCodedError(
        "invalid_safari_bookmarks",
        "Safari Bookmarks.plist object reference is out of bounds.",
      );
    }
    const objOffset = readUnsignedBE(
      buf,
      offsetTableOffset + objIdx * offsetIntSize,
      offsetIntSize,
    );
    if (objOffset < 8 || objOffset >= offsetTableOffset) {
      throw createCodedError(
        "invalid_safari_bookmarks",
        "Safari Bookmarks.plist object offset is out of bounds.",
      );
    }
    return objOffset;
  };

  const objectCache = new Map();
  const visiting = new Set();
  let totalVisits = 0;

  const parseObject = (objIdx, depth) => {
    totalVisits += 1;
    if (totalVisits > MAX_PLIST_VISITS) {
      throw createCodedError(
        "invalid_safari_bookmarks",
        "Safari Bookmarks.plist traversal budget exceeded.",
      );
    }
    if (depth > MAX_PLIST_DEPTH) {
      throw createCodedError(
        "invalid_safari_bookmarks",
        "Safari Bookmarks.plist nesting depth exceeds limit.",
      );
    }
    if (objectCache.has(objIdx)) {
      return objectCache.get(objIdx);
    }
    if (visiting.has(objIdx)) {
      throw createCodedError(
        "invalid_safari_bookmarks",
        "Safari Bookmarks.plist contains a circular object reference.",
      );
    }
    visiting.add(objIdx);

    try {
      const offset = getObjectOffset(objIdx);
      const marker = buf[offset];
      const type = (marker & 0xf0) >> 4;
      const info = marker & 0x0f;

      switch (type) {
        case 0x0: {
          if (info === 0x0 || info === 0x0f) {
            objectCache.set(objIdx, null);
            return null;
          }
          if (info === 0x8) {
            objectCache.set(objIdx, false);
            return false;
          }
          if (info === 0x9) {
            objectCache.set(objIdx, true);
            return true;
          }
          throw createCodedError(
            "invalid_safari_bookmarks",
            "Safari Bookmarks.plist contains an unknown singleton marker.",
          );
        }
        case 0x1: {
          const parsed = readBinaryPlistIntObject(buf, offset).value;
          objectCache.set(objIdx, parsed);
          return parsed;
        }
        case 0x2: {
          const byteCount = 1 << info;
          if (offset + 1 + byteCount > offsetTableOffset) {
            throw createCodedError(
              "invalid_safari_bookmarks",
              "Safari Bookmarks.plist real value is truncated.",
            );
          }
          let val;
          if (byteCount === 4) {
            val = buf.readFloatBE(offset + 1);
          } else if (byteCount === 8) {
            val = buf.readDoubleBE(offset + 1);
          } else {
            throw createCodedError(
              "invalid_safari_bookmarks",
              "Safari Bookmarks.plist has an unsupported real byte width.",
            );
          }
          objectCache.set(objIdx, val);
          return val;
        }
        case 0x3: {
          if (info !== 3 || offset + 9 > offsetTableOffset) {
            throw createCodedError(
              "invalid_safari_bookmarks",
              "Safari Bookmarks.plist date value is invalid.",
            );
          }
          const secondsSinceAppleEpoch = buf.readDoubleBE(offset + 1);
          const epochMs = (APPLE_EPOCH_TO_UNIX_SECONDS + secondsSinceAppleEpoch) * 1000;
          if (!Number.isFinite(epochMs) || Math.abs(epochMs) > 8.64e15) {
            throw createCodedError(
              "invalid_safari_bookmarks",
              "Safari Bookmarks.plist date value is out of range.",
            );
          }
          const dt = new Date(epochMs);
          objectCache.set(objIdx, dt);
          return dt;
        }
        case 0x4: {
          const { length, dataOffset } = readLengthAndDataOffset(buf, offset, info);
          if (dataOffset + length > offsetTableOffset) {
            throw createCodedError(
              "invalid_safari_bookmarks",
              "Safari Bookmarks.plist data value is truncated.",
            );
          }
          const bytes = Buffer.from(buf.subarray(dataOffset, dataOffset + length));
          objectCache.set(objIdx, bytes);
          return bytes;
        }
        case 0x5: {
          const { length, dataOffset } = readLengthAndDataOffset(buf, offset, info);
          if (dataOffset + length > offsetTableOffset) {
            throw createCodedError(
              "invalid_safari_bookmarks",
              "Safari Bookmarks.plist ASCII string is truncated.",
            );
          }
          const str = buf.subarray(dataOffset, dataOffset + length).toString("latin1");
          objectCache.set(objIdx, str);
          return str;
        }
        case 0x6: {
          const { length, dataOffset } = readLengthAndDataOffset(buf, offset, info);
          const byteLen = length * 2;
          if (dataOffset + byteLen > offsetTableOffset) {
            throw createCodedError(
              "invalid_safari_bookmarks",
              "Safari Bookmarks.plist UTF-16 string is truncated.",
            );
          }
          const copy = Buffer.from(buf.subarray(dataOffset, dataOffset + byteLen));
          copy.swap16();
          const str = copy.toString("utf16le");
          objectCache.set(objIdx, str);
          return str;
        }
        case 0x7: {
          const { length, dataOffset } = readLengthAndDataOffset(buf, offset, info);
          if (dataOffset + length > offsetTableOffset) {
            throw createCodedError(
              "invalid_safari_bookmarks",
              "Safari Bookmarks.plist UTF-8 string is truncated.",
            );
          }
          const str = buf.subarray(dataOffset, dataOffset + length).toString("utf8");
          objectCache.set(objIdx, str);
          return str;
        }
        case 0x8: {
          const byteCount = info + 1;
          if (byteCount > 8 || offset + 1 + byteCount > offsetTableOffset) {
            throw createCodedError(
              "invalid_safari_bookmarks",
              "Safari Bookmarks.plist UID value is invalid.",
            );
          }
          const uid = readUnsignedBE(buf, offset + 1, byteCount);
          objectCache.set(objIdx, uid);
          return uid;
        }
        case 0xa:
        case 0xc: {
          const { length, dataOffset } = readLengthAndDataOffset(buf, offset, info);
          if (dataOffset + length * objectRefSize > offsetTableOffset) {
            throw createCodedError(
              "invalid_safari_bookmarks",
              "Safari Bookmarks.plist array is truncated.",
            );
          }
          const out = [];
          for (let i = 0; i < length; i += 1) {
            const refIdx = readUnsignedBE(buf, dataOffset + i * objectRefSize, objectRefSize);
            out.push(parseObject(refIdx, depth + 1));
          }
          objectCache.set(objIdx, out);
          return out;
        }
        case 0xd: {
          const { length, dataOffset } = readLengthAndDataOffset(buf, offset, info);
          const keysBytes = length * objectRefSize;
          if (dataOffset + keysBytes * 2 > offsetTableOffset) {
            throw createCodedError(
              "invalid_safari_bookmarks",
              "Safari Bookmarks.plist dictionary is truncated.",
            );
          }
          const dict = Object.create(null);
          for (let i = 0; i < length; i += 1) {
            const keyRef = readUnsignedBE(buf, dataOffset + i * objectRefSize, objectRefSize);
            const valRef = readUnsignedBE(
              buf,
              dataOffset + keysBytes + i * objectRefSize,
              objectRefSize,
            );
            const key = parseObject(keyRef, depth + 1);
            const val = parseObject(valRef, depth + 1);
            if (typeof key === "string") {
              dict[key] = val;
            }
          }
          objectCache.set(objIdx, dict);
          return dict;
        }
        default:
          throw createCodedError(
            "invalid_safari_bookmarks",
            `Safari Bookmarks.plist contains unsupported object type 0x${type.toString(16)}.`,
          );
      }
    } finally {
      visiting.delete(objIdx);
    }
  };

  return parseObject(topObject, 0);
}

function decodeXmlEntities(text) {
  return text.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g,
    (match, entity) => {
      if (entity === "amp") return "&";
      if (entity === "lt") return "<";
      if (entity === "gt") return ">";
      if (entity === "quot") return '"';
      if (entity === "apos") return "'";
      if (entity.startsWith("#x")) {
        const cp = Number.parseInt(entity.slice(2), 16);
        return Number.isFinite(cp) &&
          cp >= 0 &&
          cp <= 0x10ffff &&
          (cp < 0xd800 || cp > 0xdfff)
          ? String.fromCodePoint(cp)
          : match;
      }
      if (entity.startsWith("#")) {
        const cp = Number.parseInt(entity.slice(1), 10);
        return Number.isFinite(cp) &&
          cp >= 0 &&
          cp <= 0x10ffff &&
          (cp < 0xd800 || cp > 0xdfff)
          ? String.fromCodePoint(cp)
          : match;
      }
      return match;
    },
  );
}

/**
 * Fallback parser for XML-formatted Apple property lists.
 */
function parseXmlPlist(xmlText) {
  // Strip XML declarations, DOCTYPE, and comments before tokenizing.
  const cleaned = xmlText
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");

  const tokenRe = /<(\/?)([a-zA-Z0-9_-]+)(?:\s[^>]*)?(\/?)>|([^<]+)/g;
  const tokens = [];
  let m;
  while ((m = tokenRe.exec(cleaned)) !== null) {
    if (tokens.length >= MAX_XML_PLIST_TOKENS) {
      throw createCodedError(
        "invalid_safari_bookmarks",
        "Safari Bookmarks.plist XML exceeds maximum token limit.",
      );
    }
    if (m[2]) {
      tokens.push({
        kind: m[1] ? "close" : m[3] ? "self" : "open",
        tag: m[2],
      });
    } else if (m[4] !== undefined) {
      tokens.push({ kind: "text", value: m[4] });
    }
  }

  let cursor = 0;
  const skipWhitespace = () => {
    while (
      cursor < tokens.length &&
      tokens[cursor].kind === "text" &&
      !tokens[cursor].value.trim()
    ) {
      cursor += 1;
    }
  };

  const readTextUntilClose = (tagName) => {
    let text = "";
    while (cursor < tokens.length) {
      const tok = tokens[cursor];
      if (tok.kind === "close" && tok.tag === tagName) {
        cursor += 1;
        return decodeXmlEntities(text);
      }
      if (tok.kind === "text") {
        text += tok.value;
        cursor += 1;
      } else {
        throw createCodedError(
          "invalid_safari_bookmarks",
          `Unexpected tag inside <${tagName}> in Safari Bookmarks.plist.`,
        );
      }
    }
    throw createCodedError(
      "invalid_safari_bookmarks",
      `Unclosed <${tagName}> tag in Safari Bookmarks.plist.`,
    );
  };

  const parseNode = (depth) => {
    if (depth > MAX_PLIST_DEPTH) {
      throw createCodedError(
        "invalid_safari_bookmarks",
        "Safari Bookmarks.plist XML nesting depth exceeds limit.",
      );
    }
    skipWhitespace();
    const tok = tokens[cursor];
    if (!tok) {
      throw createCodedError(
        "invalid_safari_bookmarks",
        "Unexpected end of XML Safari Bookmarks.plist.",
      );
    }
    if (tok.kind === "self") {
      cursor += 1;
      if (tok.tag === "true") return true;
      if (tok.tag === "false") return false;
      if (tok.tag === "dict") return Object.create(null);
      if (tok.tag === "array") return [];
      if (tok.tag === "string") return "";
      if (tok.tag === "data") return Buffer.alloc(0);
      throw createCodedError(
        "invalid_safari_bookmarks",
        `Unsupported self-closing tag <${tok.tag}/> in Safari Bookmarks.plist.`,
      );
    }
    if (tok.kind !== "open") {
      throw createCodedError(
        "invalid_safari_bookmarks",
        "Malformed XML in Safari Bookmarks.plist.",
      );
    }
    cursor += 1;

    switch (tok.tag) {
      case "dict": {
        const dict = Object.create(null);
        while (cursor < tokens.length) {
          skipWhitespace();
          const next = tokens[cursor];
          if (!next) {
            throw createCodedError(
              "invalid_safari_bookmarks",
              "Unclosed <dict> in Safari Bookmarks.plist.",
            );
          }
          if (next.kind === "close" && next.tag === "dict") {
            cursor += 1;
            return dict;
          }
          if (next.kind !== "open" || next.tag !== "key") {
            throw createCodedError(
              "invalid_safari_bookmarks",
              "Expected <key> inside <dict> in Safari Bookmarks.plist.",
            );
          }
          cursor += 1;
          const key = readTextUntilClose("key");
          const val = parseNode(depth + 1);
          dict[key] = val;
        }
        throw createCodedError(
          "invalid_safari_bookmarks",
          "Unclosed <dict> in Safari Bookmarks.plist.",
        );
      }
      case "array": {
        const arr = [];
        while (cursor < tokens.length) {
          skipWhitespace();
          const next = tokens[cursor];
          if (!next) {
            throw createCodedError(
              "invalid_safari_bookmarks",
              "Unclosed <array> in Safari Bookmarks.plist.",
            );
          }
          if (next.kind === "close" && next.tag === "array") {
            cursor += 1;
            return arr;
          }
          arr.push(parseNode(depth + 1));
        }
        throw createCodedError(
          "invalid_safari_bookmarks",
          "Unclosed <array> in Safari Bookmarks.plist.",
        );
      }
      case "string":
        return readTextUntilClose("string");
      case "integer": {
        const raw = readTextUntilClose("integer").trim();
        const num = Number.parseInt(raw, 10);
        return Number.isFinite(num) ? num : 0;
      }
      case "real": {
        const raw = readTextUntilClose("real").trim();
        const num = Number.parseFloat(raw);
        return Number.isFinite(num) ? num : 0;
      }
      case "date": {
        const raw = readTextUntilClose("date").trim();
        return new Date(raw);
      }
      case "data": {
        const raw = readTextUntilClose("data").replace(/\s+/g, "");
        return Buffer.from(raw, "base64");
      }
      case "true":
        readTextUntilClose("true");
        return true;
      case "false":
        readTextUntilClose("false");
        return false;
      default:
        throw createCodedError(
          "invalid_safari_bookmarks",
          `Unsupported XML plist tag <${tok.tag}> in Safari Bookmarks.plist.`,
        );
    }
  };

  skipWhitespace();
  const rootTok = tokens[cursor];
  if (!rootTok || rootTok.kind !== "open" || rootTok.tag !== "plist") {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist is missing <plist> root.",
    );
  }
  cursor += 1;
  const rootValue = parseNode(0);
  skipWhitespace();
  if (
    cursor >= tokens.length ||
    tokens[cursor].kind !== "close" ||
    tokens[cursor].tag !== "plist"
  ) {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist is missing closing </plist>.",
    );
  }
  return rootValue;
}

function parsePlistBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist is empty.",
    );
  }
  if (buf.length > MAX_PLIST_BYTES) {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist exceeds maximum supported size.",
    );
  }
  if (buf.length >= 8 && buf.subarray(0, 8).toString("ascii") === BPLIST_MAGIC) {
    return parseBinaryPlist(buf);
  }
  const head = buf.subarray(0, Math.min(buf.length, 512)).toString("utf8").trimStart();
  if (head.startsWith("<?xml") || head.startsWith("<plist") || head.startsWith("<!DOCTYPE")) {
    return parseXmlPlist(buf.toString("utf8"));
  }
  throw createCodedError(
    "invalid_safari_bookmarks",
    "Safari Bookmarks.plist is neither a binary plist (bplist00) nor an XML plist.",
  );
}

function dateToWebkitMicrosString(val) {
  if (val instanceof Date && Number.isFinite(val.getTime())) {
    const unixMs = BigInt(Math.trunc(val.getTime()));
    const webkitMicros = unixMs * 1000n + CHROME_EPOCH_OFFSET_SECONDS * 1_000_000n;
    return webkitMicros > 0n ? webkitMicros.toString() : "0";
  }
  return "0";
}

function appleSecondsToWebkitMicros(rawSeconds) {
  const num = Number(rawSeconds);
  if (!Number.isFinite(num) || num <= 0) return 0n;
  const wholeSec = Math.floor(num);
  const fracMicros = Math.round((num - wholeSec) * 1_000_000);
  return (BigInt(wholeSec) + APPLE_EPOCH_TO_CHROME_SECONDS) * 1_000_000n + BigInt(fracMicros);
}

function extractSafariBookmarkTitle(node, fallbackUrl) {
  const uriTitle =
    node.URIDictionary && typeof node.URIDictionary === "object"
      ? node.URIDictionary.title
      : "";
  if (typeof uriTitle === "string" && uriTitle.trim()) return uriTitle.trim();
  if (typeof node.Title === "string" && node.Title.trim()) return node.Title.trim();
  const rlTitle =
    node.ReadingList && typeof node.ReadingList === "object"
      ? node.ReadingList.Title
      : "";
  if (typeof rlTitle === "string" && rlTitle.trim()) return rlTitle.trim();
  return fallbackUrl;
}

function convertSafariBookmarkChildren(children, depth = 0, budget = { visited: 0 }) {
  if (!Array.isArray(children) || depth > MAX_BOOKMARK_DEPTH) return [];
  const out = [];
  for (const node of children) {
    budget.visited += 1;
    if (budget.visited > MAX_BOOKMARK_NODES) {
      throw createCodedError(
        "invalid_safari_bookmarks",
        "Safari Bookmarks.plist bookmark tree exceeds maximum node limit.",
      );
    }
    if (!node || typeof node !== "object") continue;
    const bmType = node.WebBookmarkType;
    if (bmType === "WebBookmarkTypeProxy") continue;

    if (
      bmType === "WebBookmarkTypeLeaf" ||
      (typeof node.URLString === "string" && !Array.isArray(node.Children))
    ) {
      const url = typeof node.URLString === "string" ? node.URLString.trim() : "";
      if (!url) continue;
      const dateAdded =
        node.ReadingList && typeof node.ReadingList === "object"
          ? dateToWebkitMicrosString(node.ReadingList.DateAdded)
          : "0";
      out.push({
        type: "url",
        name: extractSafariBookmarkTitle(node, url),
        url,
        date_added: dateAdded,
        date_last_used: "0",
      });
    } else if (bmType === "WebBookmarkTypeList" || Array.isArray(node.Children)) {
      const folderName =
        typeof node.Title === "string" && node.Title.trim()
          ? node.Title.trim()
          : "Imported folder";
      out.push({
        type: "folder",
        name: folderName,
        date_added: "0",
        date_last_used: "0",
        date_modified: "0",
        children: convertSafariBookmarkChildren(node.Children, depth + 1, budget),
      });
    }
  }
  return out;
}

/**
 * Converts a parsed Safari `Bookmarks.plist` root object into a Chromium
 * `Bookmarks` document structure so it merges into Ditto's Chrome profile via
 * the exact same idempotent bookmark merge and undo-manifest seam.
 */
function safariBookmarksPlistToChromiumDoc(plistObj) {
  if (!plistObj || typeof plistObj !== "object" || !Array.isArray(plistObj.Children)) {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist does not contain a valid top-level Children list.",
    );
  }

  const bookmarkBarChildren = [];
  const otherChildren = [];
  const budget = { visited: 0 };

  const appendAll = (target, items) => {
    for (let i = 0; i < items.length; i += 1) {
      target.push(items[i]);
    }
  };

  for (const child of plistObj.Children) {
    if (!child || typeof child !== "object") continue;
    if (child.WebBookmarkType === "WebBookmarkTypeProxy") continue;

    const title = typeof child.Title === "string" ? child.Title : "";
    if (title === "BookmarksBar" && Array.isArray(child.Children)) {
      appendAll(bookmarkBarChildren, convertSafariBookmarkChildren(child.Children, 1, budget));
    } else if (title === "BookmarksMenu" && Array.isArray(child.Children)) {
      appendAll(otherChildren, convertSafariBookmarkChildren(child.Children, 1, budget));
    } else if (title === "com.apple.ReadingList" && Array.isArray(child.Children)) {
      const readingListItems = convertSafariBookmarkChildren(child.Children, 1, budget);
      if (readingListItems.length > 0) {
        otherChildren.push({
          type: "folder",
          name: "Reading List",
          date_added: "0",
          date_last_used: "0",
          date_modified: "0",
          children: readingListItems,
        });
      }
    } else {
      appendAll(otherChildren, convertSafariBookmarkChildren([child], 1, budget));
    }
  }

  return {
    version: 1,
    roots: {
      bookmark_bar: { children: bookmarkBarChildren },
      other: { children: otherChildren },
      synced: { children: [] },
    },
  };
}

function readSafariBookmarksPlist(tempPlistPath, fsImpl = fs) {
  let stat;
  try {
    stat = fsImpl.lstatSync(tempPlistPath);
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      throw createFullDiskAccessError();
    }
    throw err;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist is not a regular file.",
    );
  }
  if (stat.size > MAX_PLIST_BYTES) {
    throw createCodedError(
      "invalid_safari_bookmarks",
      "Safari Bookmarks.plist exceeds maximum supported size.",
    );
  }
  let rawBuf;
  try {
    rawBuf = fsImpl.readFileSync(tempPlistPath);
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      throw createFullDiskAccessError();
    }
    throw err;
  }
  const parsed = parsePlistBuffer(rawBuf);
  return safariBookmarksPlistToChromiumDoc(parsed);
}

function readTableColumns(db, tableName) {
  const rows = db.prepare(`PRAGMA table_info(${tableName})`).all();
  return new Map(rows.map((r) => [String(r.name), r]));
}

/**
 * Reads a copied Safari `History.db` snapshot read-only via `node:sqlite` and
 * normalizes rows into Chromium `urls`/`visits` shapes with WebKit microsecond
 * timestamps.
 */
function readSafariHistorySnapshot(tempHistoryPath, options = {}) {
  const maxUrls = options.maxHistoryUrls ?? DEFAULT_MAX_HISTORY_URLS;
  const maxVisits = options.maxHistoryVisits ?? DEFAULT_MAX_HISTORY_VISITS;

  let db;
  try {
    db = new DatabaseSync(tempHistoryPath, { readOnly: true, readBigInts: true });
  } catch (err) {
    throw createCodedError(
      "invalid_safari_history",
      `Could not open Safari History.db snapshot: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  try {
    const itemCols = readTableColumns(db, "history_items");
    if (!itemCols.has("id") || !itemCols.has("url")) {
      throw createCodedError(
        "invalid_safari_history",
        "Safari History.db is missing required history_items columns.",
      );
    }

    const visitCols = readTableColumns(db, "history_visits");
    const hasVisitsTable = visitCols.has("history_item") && visitCols.has("visit_time");
    const hasVisitTitle = visitCols.has("title");
    const hasVisitCount = itemCols.has("visit_count");

    const itemRows = hasVisitsTable
      ? db
          .prepare(
            `WITH ranked_items AS (
               SELECT hi.id, hi.url,
                 ${hasVisitCount ? "hi.visit_count" : "1 AS visit_count"},
                 MAX(hv.visit_time) AS max_visit_time
               FROM history_items hi
               LEFT JOIN history_visits hv ON hv.history_item = hi.id
               GROUP BY hi.id
               ORDER BY COALESCE(MAX(hv.visit_time), 0) DESC, hi.id DESC
               LIMIT ?
             )
             SELECT ri.id, ri.url, ri.visit_count, ri.max_visit_time,
               ${
                 hasVisitTitle
                   ? `(SELECT hv.title
                       FROM history_visits hv
                       WHERE hv.history_item = ri.id
                         AND hv.title IS NOT NULL
                         AND TRIM(hv.title) <> ''
                       ORDER BY hv.visit_time DESC
                       LIMIT 1)`
                   : "''"
               } AS latest_title
             FROM ranked_items ri`,
          )
          .all(maxUrls)
      : db
          .prepare(
            `SELECT id, url, ${hasVisitCount ? "visit_count" : "1 AS visit_count"},
               0 AS max_visit_time, '' AS latest_title
             FROM history_items
             ORDER BY id DESC
             LIMIT ?`,
          )
          .all(maxUrls);

    const srcVisits = [];
    if (hasVisitsTable && itemRows.length > 0 && maxVisits > 0) {
      const visitRows = db
        .prepare(
          `WITH ranked_items AS (
             SELECT hi.id
             FROM history_items hi
             LEFT JOIN history_visits hv ON hv.history_item = hi.id
             GROUP BY hi.id
             ORDER BY COALESCE(MAX(hv.visit_time), 0) DESC, hi.id DESC
             LIMIT ?
           )
           SELECT hv.history_item, hv.visit_time
           FROM history_visits hv
           JOIN ranked_items ri ON ri.id = hv.history_item
           ORDER BY hv.visit_time DESC
           LIMIT ?`,
        )
        .all(maxUrls, maxVisits);

      for (const row of visitRows) {
        srcVisits.push({
          url: row.history_item,
          visit_time: appleSecondsToWebkitMicros(row.visit_time),
          transition: 0n,
          visit_duration: 0n,
        });
      }
    }

    const srcUrls = itemRows.map((row) => ({
      id: row.id,
      url: row.url,
      title: typeof row.latest_title === "string" ? row.latest_title.trim() : "",
      visit_count: row.visit_count,
      typed_count: 0n,
      last_visit_time: appleSecondsToWebkitMicros(row.max_visit_time),
      hidden: 0n,
    }));

    return { srcUrls, srcVisits };
  } catch (err) {
    if (err && typeof err === "object" && err.code === "invalid_safari_history") {
      throw err;
    }
    throw createCodedError(
      "invalid_safari_history",
      `Could not read Safari History.db snapshot: ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    db.close();
  }
}

/**
 * Copies and parses all selected Safari source files BEFORE Ditto's Chrome
 * profile is touched, eliminating silent partial failures when Full Disk Access
 * is missing or when one selected file is corrupt/missing.
 */
function stageAndReadSafariImport(sourceProfile, categories, tempDir, options = {}) {
  const fsImpl = options.fsImpl ?? fs;
  if (categories.cookies || categories.passwords || categories.extensions) {
    throw createCodedError(
      "unsupported_category",
      "Safari import supports bookmarks and browsing history only.",
    );
  }

  let copiedBookmarksPath = "";
  let copiedHistoryPath = "";

  if (categories.bookmarks) {
    const probe = probeReadableRegularFile(sourceProfile._profileDir, "Bookmarks.plist", fsImpl);
    if (probe.status === "permission_denied") {
      throw createFullDiskAccessError();
    }
    if (probe.status !== "readable" || !probe.path) {
      throw createCodedError(
        "source_file_missing",
        "Safari Bookmarks.plist could not be found in ~/Library/Safari.",
      );
    }
    copiedBookmarksPath = path.join(tempDir, "Bookmarks.plist");
    copySafariFileWithSidecars(probe.path, copiedBookmarksPath, fsImpl);
  }

  if (categories.history) {
    const probe = probeReadableRegularFile(sourceProfile._profileDir, "History.db", fsImpl);
    if (probe.status === "permission_denied") {
      throw createFullDiskAccessError();
    }
    if (probe.status !== "readable" || !probe.path) {
      throw createCodedError(
        "source_file_missing",
        "Safari History.db could not be found in ~/Library/Safari.",
      );
    }
    copiedHistoryPath = path.join(tempDir, "History.db");
    copySafariFileWithSidecars(probe.path, copiedHistoryPath, fsImpl);
  }

  const bookmarksDoc = copiedBookmarksPath
    ? readSafariBookmarksPlist(copiedBookmarksPath, fsImpl)
    : null;
  const historyData = copiedHistoryPath
    ? readSafariHistorySnapshot(copiedHistoryPath, {
        maxHistoryUrls: options.maxHistoryUrls,
        maxHistoryVisits: options.maxHistoryVisits,
      })
    : null;

  return { bookmarksDoc, historyData };
}

module.exports = {
  APPLE_EPOCH_TO_CHROME_SECONDS,
  APPLE_EPOCH_TO_UNIX_SECONDS,
  FULL_DISK_ACCESS_SETTINGS_URL,
  SAFARI_BROWSER_ID,
  SAFARI_BROWSER_NAME,
  SAFARI_MAC_REL_PATH,
  SAFARI_PROFILE_DIR_NAME,
  SAFARI_PROFILE_ID,
  appleSecondsToWebkitMicros,
  copySafariFileWithSidecars,
  createFullDiskAccessError,
  discoverSafariProfile,
  isPermissionDeniedError,
  parseBinaryPlist,
  parsePlistBuffer,
  parseXmlPlist,
  probeReadableRegularFile,
  readSafariBookmarksPlist,
  readSafariHistorySnapshot,
  safariBookmarksPlistToChromiumDoc,
  stageAndReadSafariImport,
};
