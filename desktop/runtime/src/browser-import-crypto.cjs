"use strict";

const { execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");

const PBKDF2_SALT = Buffer.from("saltysalt", "utf8");
const PBKDF2_ITERATIONS = 1003;
const AES_KEY_BYTES = 16;
const AES_256_KEY_BYTES = 32;
const GCM_NONCE_BYTES = 12;
const GCM_TAG_BYTES = 16;
const DPAPI_PREFIX = Buffer.from("DPAPI", "ascii");
const AES_IV = Buffer.alloc(16, 0x20); // 16 ASCII space bytes (macOS Chromium os_crypt)
const PREFIX_V10 = Buffer.from("v10", "ascii");
const PREFIX_V11 = Buffer.from("v11", "ascii");
const PREFIX_V20 = Buffer.from("v20", "ascii");

// Chrome 130 (Cookies DB meta.version >= 24) prepends SHA-256(host_key) (32 bytes)
// to cookie plaintext before AES-128-CBC encryption.
const CHROME_DOMAIN_HASH_MIN_DB_VERSION = 24;
const DOMAIN_HASH_BYTES = 32;
const KEYCHAIN_TIMEOUT_MS = 60_000;

function zeroBuffer(buf) {
  if (!buf) return;
  if (Buffer.isBuffer(buf) || ArrayBuffer.isView(buf)) {
    buf.fill(0);
  }
}

function sha256Buffer(value) {
  return crypto.createHash("sha256").update(String(value ?? ""), "utf8").digest();
}

function sha256Hex(value) {
  return crypto.createHash("sha256").update(String(value ?? ""), "utf8").digest("hex");
}

function execFileBuffer(file, args, options) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { ...options, encoding: "buffer" }, (err, stdout, stderr) => {
      if (err) {
        zeroBuffer(stdout);
        zeroBuffer(err.stdout);
        // Copy stderr into an independent Buffer before zeroing aliases on err.stderr.
        const copiedStderr = Buffer.isBuffer(stderr)
          ? Buffer.from(stderr)
          : Buffer.from(String(stderr || ""), "utf8");
        zeroBuffer(stderr);
        zeroBuffer(err.stderr);
        delete err.stdout;
        delete err.stderr;
        err.stderrBuffer = copiedStderr;
        reject(err);
        return;
      }
      resolve(Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout || ""));
    });
  });
}

function classifyKeychainError(err, service) {
  const code = typeof err?.code === "number" ? err.code : null;
  const stderrText = Buffer.isBuffer(err?.stderrBuffer)
    ? err.stderrBuffer.toString("utf8")
    : typeof err?.stderr === "string"
      ? err.stderr
      : "";
  zeroBuffer(err?.stderrBuffer);
  const lower = `${stderrText} ${err?.message || ""}`.toLowerCase();

  if (
    code === 128 ||
    lower.includes("user interaction is not allowed") ||
    lower.includes("canceled") ||
    lower.includes("cancelled") ||
    lower.includes("denied") ||
    lower.includes("authorization")
  ) {
    const out = new Error(
      `Keychain access to "${service}" was denied or cancelled. Allow access when macOS prompts to import encrypted items.`,
    );
    out.code = "keychain_denied";
    return out;
  }

  if (code === 44 || lower.includes("could not be found")) {
    const out = new Error(
      `Could not find "${service}" in macOS Keychain. Open the source browser once or choose categories that do not require decryption.`,
    );
    out.code = "keychain_not_found";
    return out;
  }

  const out = new Error(`Failed to read "${service}" from macOS Keychain.`);
  out.code = "keychain_failed";
  return out;
}

function stripTrailingNewlines(rawBuf) {
  let end = rawBuf.length;
  while (end > 0 && (rawBuf[end - 1] === 0x0a || rawBuf[end - 1] === 0x0d)) {
    end -= 1;
  }
  const clean = Buffer.alloc(end);
  rawBuf.copy(clean, 0, 0, end);
  return clean;
}

/**
 * Reads a macOS Keychain generic password (e.g. "Chrome Safe Storage") into a
 * raw Buffer so callers can derive the PBKDF2 key and zero the password buffer
 * immediately afterwards. Never logs or embeds secret bytes in error messages.
 */
async function readMacKeychainPassword(service, account = "", deps = {}) {
  const platform = deps.platform ?? process.platform;
  if (platform !== "darwin") {
    const err = new Error("Browser Keychain decryption is only supported on macOS.");
    err.code = "keychain_unsupported_platform";
    throw err;
  }
  if (typeof service !== "string" || !service.trim() || /[\r\n\0]/.test(service)) {
    const err = new Error("Invalid Keychain service name.");
    err.code = "invalid_keychain_service";
    throw err;
  }
  const cleanService = service.trim();
  const cleanAccount =
    typeof account === "string" && account.trim() && !/[\r\n\0]/.test(account)
      ? account.trim()
      : "";

  const runExec = typeof deps.execFileBuffer === "function" ? deps.execFileBuffer : execFileBuffer;
  const execOpts = {
    timeout: deps.timeoutMs ?? KEYCHAIN_TIMEOUT_MS,
    maxBuffer: 4096,
  };

  const attempt = async (args) => {
    const raw = await runExec("/usr/bin/security", args, execOpts);
    try {
      const cleaned = stripTrailingNewlines(raw);
      if (cleaned.length === 0) {
        zeroBuffer(cleaned);
        const err = new Error(`Keychain entry "${cleanService}" was empty.`);
        err.code = "keychain_empty";
        throw err;
      }
      return cleaned;
    } finally {
      zeroBuffer(raw);
    }
  };

  if (cleanAccount) {
    try {
      return await attempt(["find-generic-password", "-w", "-s", cleanService, "-a", cleanAccount]);
    } catch (err) {
      const classified = err?.code === "keychain_empty" ? err : classifyKeychainError(err, cleanService);
      if (classified.code !== "keychain_not_found") {
        throw classified;
      }
      // Some Chromium forks store Safe Storage under a different account label;
      // fall back to service-only lookup when the account-qualified entry is absent.
    }
  }

  try {
    return await attempt(["find-generic-password", "-w", "-s", cleanService]);
  } catch (err) {
    if (err?.code === "keychain_empty") throw err;
    throw classifyKeychainError(err, cleanService);
  }
}

/**
 * Derives the 16-byte AES-128-CBC key used by macOS Chromium os_crypt
 * (PBKDF2-HMAC-SHA1, salt "saltysalt", 1003 iterations).
 */
function deriveChromiumAesKey(passwordInput) {
  let buf;
  let shouldZeroLocal = false;
  if (Buffer.isBuffer(passwordInput)) {
    buf = passwordInput;
  } else if (ArrayBuffer.isView(passwordInput)) {
    buf = Buffer.from(passwordInput.buffer, passwordInput.byteOffset, passwordInput.byteLength);
  } else if (typeof passwordInput === "string") {
    buf = Buffer.from(passwordInput, "utf8");
    shouldZeroLocal = true;
  } else {
    throw new Error("Safe Storage password must be a Buffer or string.");
  }

  try {
    if (buf.length === 0) {
      throw new Error("Safe Storage password must not be empty.");
    }
    return crypto.pbkdf2Sync(buf, PBKDF2_SALT, PBKDF2_ITERATIONS, AES_KEY_BYTES, "sha1");
  } finally {
    if (shouldZeroLocal) {
      zeroBuffer(buf);
    }
  }
}

/**
 * Unprotects a Windows DPAPI CurrentUser blob into a raw Buffer without
 * embedding secret bytes in process argv or error messages.
 */
async function unprotectWindowsDpapi(encryptedBuf, deps = {}) {
  const platform = deps.platform ?? process.platform;
  if (platform !== "win32") {
    const err = new Error("Windows DPAPI decryption is only supported on Windows.");
    err.code = "dpapi_unsupported_platform";
    throw err;
  }
  if (!Buffer.isBuffer(encryptedBuf) || encryptedBuf.length === 0) {
    const err = new Error("DPAPI payload must be a non-empty Buffer.");
    err.code = "dpapi_invalid_payload";
    throw err;
  }
  if (typeof deps.unprotectDpapi === "function") {
    const out = await deps.unprotectDpapi(encryptedBuf);
    if (!Buffer.isBuffer(out) || out.length === 0) {
      const err = new Error("Windows DPAPI returned an empty key.");
      err.code = "dpapi_failed";
      throw err;
    }
    return out;
  }

  const script = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.Security",
    "$b64 = [Console]::In.ReadToEnd().Trim()",
    "$raw = [Convert]::FromBase64String($b64)",
    "$plain = [System.Security.Cryptography.ProtectedData]::Unprotect($raw, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)",
    "[Console]::Out.Write([Convert]::ToBase64String($plain))",
  ].join("; ");

  const inputB64 = encryptedBuf.toString("base64");
  const stdoutBuf = await new Promise((resolve, reject) => {
    const child = execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      {
        encoding: "buffer",
        timeout: deps.timeoutMs ?? KEYCHAIN_TIMEOUT_MS,
        maxBuffer: 16 * 1024,
        windowsHide: true,
        // stdin must be a pipe. execFile does not read an `input` option.
        stdio: ["pipe", "pipe", "pipe"],
      },
      (err, stdout, stderr) => {
        if (err) {
          zeroBuffer(stdout);
          zeroBuffer(stderr);
          const outErr = new Error("Failed to unprotect Windows DPAPI browser key.");
          outErr.code = "dpapi_failed";
          reject(outErr);
          return;
        }
        resolve(Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout || ""));
      },
    );
    child.stdin?.end(inputB64, "ascii");
  });

  try {
    const clean = stripTrailingNewlines(stdoutBuf);
    try {
      const decoded = Buffer.from(clean.toString("ascii"), "base64");
      if (decoded.length === 0) {
        zeroBuffer(decoded);
        const err = new Error("Windows DPAPI returned an empty key.");
        err.code = "dpapi_failed";
        throw err;
      }
      return decoded;
    } finally {
      zeroBuffer(clean);
    }
  } finally {
    zeroBuffer(stdoutBuf);
  }
}

/**
 * Reads and unprotects the 32-byte AES-256-GCM master key from a Windows
 * Chromium-family browser's `Local State` file (`os_crypt.encrypted_key`).
 */
async function readWindowsChromiumMasterKey(localStatePath, deps = {}) {
  let rawJson;
  try {
    const stat = fs.lstatSync(localStatePath);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 16 * 1024 * 1024) {
      const err = new Error("Browser Local State file is unavailable.");
      err.code = "local_state_missing";
      throw err;
    }
    rawJson = JSON.parse(fs.readFileSync(localStatePath, "utf8"));
  } catch (err) {
    if (err?.code === "local_state_missing") throw err;
    const out = new Error("Could not read browser Local State file.");
    out.code = "local_state_missing";
    throw out;
  }

  const encoded = rawJson?.os_crypt?.encrypted_key;
  if (typeof encoded !== "string" || !encoded.trim()) {
    const err = new Error("Browser Local State is missing os_crypt.encrypted_key.");
    err.code = "dpapi_key_missing";
    throw err;
  }

  const decoded = Buffer.from(encoded.trim(), "base64");
  try {
    if (decoded.length <= DPAPI_PREFIX.length || !decoded.subarray(0, DPAPI_PREFIX.length).equals(DPAPI_PREFIX)) {
      const err = new Error("Unsupported Windows Chromium encrypted_key prefix.");
      err.code = "dpapi_invalid_key";
      throw err;
    }
    const dpapiBlob = Buffer.from(decoded.subarray(DPAPI_PREFIX.length));
    try {
      const masterKey = await unprotectWindowsDpapi(dpapiBlob, deps);
      if (masterKey.length !== AES_256_KEY_BYTES) {
        zeroBuffer(masterKey);
        const err = new Error("Windows Chromium master key has unexpected length.");
        err.code = "dpapi_invalid_key";
        throw err;
      }
      return masterKey;
    } finally {
      zeroBuffer(dpapiBlob);
    }
  } finally {
    zeroBuffer(decoded);
  }
}

/**
 * Encrypts a UTF-8 string into Chromium v10 format:
 * - 16-byte key: macOS AES-128-CBC (`v10` + ciphertext)
 * - 32-byte key: Windows AES-256-GCM (`v10` + 12-byte nonce + ciphertext + 16-byte tag)
 * Pass `{ domainHashHost }` when generating Chrome 130+ (DB v24+) cookie fixtures.
 */
function encryptChromiumV10Value(plaintext, keyBuf, options = {}) {
  if (
    !Buffer.isBuffer(keyBuf) ||
    (keyBuf.length !== AES_KEY_BYTES && keyBuf.length !== AES_256_KEY_BYTES)
  ) {
    throw new Error("Chromium AES key must be a 16-byte or 32-byte Buffer.");
  }
  const valueBuf = Buffer.from(String(plaintext ?? ""), "utf8");
  let payload = valueBuf;
  let hashBuf = null;
  try {
    if (typeof options.domainHashHost === "string" && options.domainHashHost.length > 0) {
      hashBuf = sha256Buffer(options.domainHashHost);
      payload = Buffer.concat([hashBuf, valueBuf]);
    }
    if (keyBuf.length === AES_256_KEY_BYTES) {
      const nonce =
        Buffer.isBuffer(options.nonce) && options.nonce.length === GCM_NONCE_BYTES
          ? options.nonce
          : crypto.randomBytes(GCM_NONCE_BYTES);
      const cipher = crypto.createCipheriv("aes-256-gcm", keyBuf, nonce);
      const enc = Buffer.concat([cipher.update(payload), cipher.final()]);
      const tag = cipher.getAuthTag();
      return Buffer.concat([PREFIX_V10, nonce, enc, tag]);
    }
    const cipher = crypto.createCipheriv("aes-128-cbc", keyBuf, AES_IV);
    const enc = Buffer.concat([cipher.update(payload), cipher.final()]);
    return Buffer.concat([PREFIX_V10, enc]);
  } finally {
    zeroBuffer(valueBuf);
    if (payload !== valueBuf) zeroBuffer(payload);
    zeroBuffer(hashBuf);
  }
}

/**
 * Validates that decrypted bytes are well-formed UTF-8 without NUL or C0 control
 * characters (other than HTAB), catching accidental valid-PKCS7-padding garbage
 * when decrypting with a wrong key on older DBs without a domain hash prefix.
 */
function isPlausibleDecryptedUtf8(buf) {
  if (!Buffer.isBuffer(buf)) return false;
  if (buf.length === 0) return true;
  for (let i = 0; i < buf.length; i += 1) {
    const b = buf[i];
    if (b === 0x00 || (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) || b === 0x7f) {
      return false;
    }
  }
  const decoded = buf.toString("utf8");
  if (decoded.includes("\ufffd")) return false;
  const reencoded = Buffer.from(decoded, "utf8");
  try {
    return reencoded.length === buf.length && crypto.timingSafeEqual(reencoded, buf);
  } finally {
    zeroBuffer(reencoded);
  }
}

function decryptRawV10Payload(ciphertext, keyBuf) {
  if (
    !Buffer.isBuffer(keyBuf) ||
    (keyBuf.length !== AES_KEY_BYTES && keyBuf.length !== AES_256_KEY_BYTES)
  ) {
    const err = new Error("Chromium AES key must be a 16-byte or 32-byte Buffer.");
    err.code = "invalid_key";
    throw err;
  }
  if (keyBuf.length === AES_256_KEY_BYTES) {
    if (ciphertext.length < GCM_NONCE_BYTES + GCM_TAG_BYTES) {
      return { ok: false, skipped: false, reason: "invalid_ciphertext_length" };
    }
    try {
      const nonce = ciphertext.subarray(0, GCM_NONCE_BYTES);
      const tag = ciphertext.subarray(ciphertext.length - GCM_TAG_BYTES);
      const body = ciphertext.subarray(GCM_NONCE_BYTES, ciphertext.length - GCM_TAG_BYTES);
      const decipher = crypto.createDecipheriv("aes-256-gcm", keyBuf, nonce);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(body), decipher.final()]);
      return { ok: true, buffer: plain };
    } catch {
      return { ok: false, skipped: false, reason: "decryption_failed" };
    }
  }
  if (ciphertext.length === 0 || ciphertext.length % 16 !== 0) {
    return { ok: false, skipped: false, reason: "invalid_ciphertext_length" };
  }
  try {
    const decipher = crypto.createDecipheriv("aes-128-cbc", keyBuf, AES_IV);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return { ok: true, buffer: plain };
  } catch {
    return { ok: false, skipped: false, reason: "decryption_failed" };
  }
}

/**
 * Decrypts a Chromium `encrypted_value` blob (cookies or passwords).
 *
 * Options:
 * - `kind`: `"cookie" | "password"`
 * - `hostKey`: cookie `host_key` (required when `kind === "cookie"` to strip/verify Chrome 130+ SHA-256 prefix)
 * - `dbVersion`: integer `meta.version` from the Cookies SQLite DB
 * - `fallbackPlaintext`: optional plaintext `value` column when `encrypted_value` is empty
 */
function decryptChromiumValue(encryptedInput, keyBuf, options = {}) {
  const kind = options.kind === "password" ? "password" : "cookie";
  const dbVersion = Number.isFinite(Number(options.dbVersion)) ? Number(options.dbVersion) : 0;
  const hostKey = typeof options.hostKey === "string" ? options.hostKey : "";

  const raw =
    Buffer.isBuffer(encryptedInput)
      ? encryptedInput
      : ArrayBuffer.isView(encryptedInput)
        ? Buffer.from(encryptedInput.buffer, encryptedInput.byteOffset, encryptedInput.byteLength)
        : null;

  if (!raw || raw.length === 0) {
    if (typeof options.fallbackPlaintext === "string" && options.fallbackPlaintext.length > 0) {
      return { ok: true, value: options.fallbackPlaintext, version: "plaintext" };
    }
    return { ok: true, value: "", version: "empty" };
  }

  if (raw.length < 3) {
    return { ok: false, skipped: true, reason: "unsupported_version" };
  }

  const prefix = raw.subarray(0, 3);
  if (prefix.equals(PREFIX_V20)) {
    return { ok: false, skipped: true, reason: "v20_app_bound" };
  }
  if (!prefix.equals(PREFIX_V10) && !prefix.equals(PREFIX_V11)) {
    return { ok: false, skipped: true, reason: "unsupported_version" };
  }

  const dec = decryptRawV10Payload(raw.subarray(3), keyBuf);
  if (!dec.ok) {
    return dec;
  }

  const plainBuf = dec.buffer;
  let valueSlice = plainBuf;
  let expectedHash = null;

  try {
    if (kind === "cookie") {
      const requireDomainHash = dbVersion >= CHROME_DOMAIN_HASH_MIN_DB_VERSION;
      if (hostKey) {
        expectedHash = sha256Buffer(hostKey);
      }
      const hasMatchingPrefix =
        Boolean(expectedHash) &&
        plainBuf.length >= DOMAIN_HASH_BYTES &&
        crypto.timingSafeEqual(plainBuf.subarray(0, DOMAIN_HASH_BYTES), expectedHash);

      if (requireDomainHash) {
        if (hasMatchingPrefix) {
          valueSlice = plainBuf.subarray(DOMAIN_HASH_BYTES);
        } else if (isPlausibleDecryptedUtf8(plainBuf)) {
          // Chrome 130+ DBs can still contain legacy rows written before the
          // domain-hash migration; accept valid unhashed plaintext as Chromium does.
          valueSlice = plainBuf;
        } else {
          return { ok: false, skipped: false, reason: "domain_hash_mismatch" };
        }
      } else if (hasMatchingPrefix) {
        valueSlice = plainBuf.subarray(DOMAIN_HASH_BYTES);
      }
    }

    if (!isPlausibleDecryptedUtf8(valueSlice)) {
      return { ok: false, skipped: false, reason: "decryption_failed" };
    }

    return {
      ok: true,
      value: valueSlice.toString("utf8"),
      version: prefix.toString("ascii"),
    };
  } finally {
    zeroBuffer(plainBuf);
    zeroBuffer(expectedHash);
  }
}

module.exports = {
  AES_256_KEY_BYTES,
  AES_IV,
  AES_KEY_BYTES,
  CHROME_DOMAIN_HASH_MIN_DB_VERSION,
  DOMAIN_HASH_BYTES,
  GCM_NONCE_BYTES,
  GCM_TAG_BYTES,
  PBKDF2_ITERATIONS,
  PBKDF2_SALT,
  decryptChromiumValue,
  deriveChromiumAesKey,
  encryptChromiumV10Value,
  isPlausibleDecryptedUtf8,
  readMacKeychainPassword,
  readWindowsChromiumMasterKey,
  sha256Buffer,
  sha256Hex,
  unprotectWindowsDpapi,
  zeroBuffer,
};
