"use strict";

const { execFile } = require("node:child_process");
const crypto = require("node:crypto");

const PBKDF2_SALT = Buffer.from("saltysalt", "utf8");
const PBKDF2_ITERATIONS = 1003;
const AES_KEY_BYTES = 16;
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
 * Encrypts a UTF-8 string into macOS Chromium v10 AES-128-CBC format.
 * Pass `{ domainHashHost }` when generating Chrome 130+ (DB v24+) cookie fixtures.
 */
function encryptChromiumV10Value(plaintext, keyBuf, options = {}) {
  if (!Buffer.isBuffer(keyBuf) || keyBuf.length !== AES_KEY_BYTES) {
    throw new Error("Chromium AES key must be a 16-byte Buffer.");
  }
  const valueBuf = Buffer.from(String(plaintext ?? ""), "utf8");
  let payload = valueBuf;
  let hashBuf = null;
  try {
    if (typeof options.domainHashHost === "string" && options.domainHashHost.length > 0) {
      hashBuf = sha256Buffer(options.domainHashHost);
      payload = Buffer.concat([hashBuf, valueBuf]);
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

const GCM_NONCE_BYTES = 12;
const GCM_TAG_BYTES = 16;
const AES_256_KEY_BYTES = 32;
const DPAPI_PREFIX = Buffer.from("DPAPI");

function decryptRawGcmPayload(ciphertext, keyBuf) {
  if (!Buffer.isBuffer(keyBuf) || keyBuf.length !== AES_256_KEY_BYTES) {
    const err = new Error("Windows Chromium AES key must be a 32-byte Buffer.");
    err.code = "invalid_key";
    throw err;
  }
  if (ciphertext.length < GCM_NONCE_BYTES + GCM_TAG_BYTES) {
    return { ok: false, skipped: false, reason: "invalid_ciphertext_length" };
  }
  const nonce = ciphertext.subarray(0, GCM_NONCE_BYTES);
  const tag = ciphertext.subarray(ciphertext.length - GCM_TAG_BYTES);
  const data = ciphertext.subarray(GCM_NONCE_BYTES, ciphertext.length - GCM_TAG_BYTES);
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", keyBuf, nonce);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(data), decipher.final()]);
    return { ok: true, buffer: plain };
  } catch {
    return { ok: false, skipped: false, reason: "decryption_failed" };
  }
}

/**
 * Encrypts a UTF-8 string into Windows Chromium v10 AES-256-GCM
 * (`v10` + 12-byte nonce + ciphertext + 16-byte tag).
 */
function encryptChromiumV10GcmValue(plaintext, keyBuf, options = {}) {
  if (!Buffer.isBuffer(keyBuf) || keyBuf.length !== AES_256_KEY_BYTES) {
    throw new Error("Windows Chromium AES key must be a 32-byte Buffer.");
  }
  const nonce = Buffer.isBuffer(options.nonce) ? options.nonce : crypto.randomBytes(GCM_NONCE_BYTES);
  if (nonce.length !== GCM_NONCE_BYTES) {
    throw new Error("Windows Chromium nonce must be 12 bytes.");
  }
  const valueBuf = Buffer.from(String(plaintext ?? ""), "utf8");
  let payload = valueBuf;
  let hashBuf = null;
  try {
    if (typeof options.domainHashHost === "string" && options.domainHashHost.length > 0) {
      hashBuf = sha256Buffer(options.domainHashHost);
      payload = Buffer.concat([hashBuf, valueBuf]);
    }
    const cipher = crypto.createCipheriv("aes-256-gcm", keyBuf, nonce);
    const enc = Buffer.concat([cipher.update(payload), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([PREFIX_V10, nonce, enc, tag]);
  } finally {
    zeroBuffer(valueBuf);
    if (payload !== valueBuf) zeroBuffer(payload);
    zeroBuffer(hashBuf);
  }
}

function encryptChromiumSecret(plaintext, keyBuf) {
  if (Buffer.isBuffer(keyBuf) && keyBuf.length === AES_256_KEY_BYTES) {
    return encryptChromiumV10GcmValue(plaintext, keyBuf);
  }
  return encryptChromiumV10Value(plaintext, keyBuf);
}

function decryptRawV10Payload(ciphertext, keyBuf) {
  if (!Buffer.isBuffer(keyBuf) || keyBuf.length !== AES_KEY_BYTES) {
    const err = new Error("Chromium AES key must be a 16-byte Buffer.");
    err.code = "invalid_key";
    throw err;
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

  const dec =
    Buffer.isBuffer(keyBuf) && keyBuf.length === AES_256_KEY_BYTES
      ? decryptRawGcmPayload(raw.subarray(3), keyBuf)
      : decryptRawV10Payload(raw.subarray(3), keyBuf);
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

/**
 * Strips Chromium's `DPAPI` prefix from `Local State` `os_crypt.encrypted_key`
 * and returns the blob `CryptUnprotectData` expects. Does not decrypt.
 */
function extractWindowsOsCryptDpapiBlob(encryptedKeyB64) {
  let raw;
  try {
    raw = Buffer.from(String(encryptedKeyB64 ?? ""), "base64");
  } catch {
    raw = Buffer.alloc(0);
  }
  if (raw.length <= DPAPI_PREFIX.length || !raw.subarray(0, DPAPI_PREFIX.length).equals(DPAPI_PREFIX)) {
    zeroBuffer(raw);
    const err = new Error("Chromium os_crypt key is not DPAPI-wrapped.");
    err.code = "os_crypt_unsupported";
    throw err;
  }
  const blob = Buffer.from(raw.subarray(DPAPI_PREFIX.length));
  zeroBuffer(raw);
  return blob;
}

/**
 * Unwraps a Windows Chromium `os_crypt.encrypted_key` into the 32-byte AES-GCM
 * key. `unprotect` must return the raw DPAPI plaintext and must not log it.
 */
async function unwrapWindowsOsCryptKey(encryptedKeyB64, unprotect) {
  const blob = extractWindowsOsCryptDpapiBlob(encryptedKeyB64);
  try {
    const key = await unprotect(blob);
    if (!Buffer.isBuffer(key) || key.length !== AES_256_KEY_BYTES) {
      zeroBuffer(key);
      const err = new Error("Windows Chromium key was not a 32-byte AES key.");
      err.code = "os_crypt_invalid";
      throw err;
    }
    return key;
  } finally {
    zeroBuffer(blob);
  }
}

function readOsCryptEncryptedKey(localState) {
  const value = localState?.os_crypt?.encrypted_key;
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

/**
 * Calls Windows DPAPI for the current user. The blob goes in on stdin and the
 * plaintext key comes back as base64. Callers must zero the returned buffer.
 * Nothing from the key is written to an error message.
 */
async function unprotectWindowsDpapi(blob, deps = {}) {
  const platform = deps.platform ?? process.platform;
  if (platform !== "win32" && typeof deps.unprotect !== "function") {
    const err = new Error("Windows DPAPI is only available on Windows.");
    err.code = "dpapi_unsupported_platform";
    throw err;
  }
  if (typeof deps.unprotect === "function") {
    return deps.unprotect(blob);
  }
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.Security",
    "$b64 = [Console]::In.ReadToEnd().Trim()",
    "$enc = [Convert]::FromBase64String($b64)",
    "$plain = [System.Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)",
    "[Console]::Out.Write([Convert]::ToBase64String($plain))",
  ].join("; ");
  const stdout = await new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      {
        encoding: "buffer",
        input: blob.toString("base64"),
        maxBuffer: 8192,
        timeout: deps.timeoutMs ?? 20_000,
        windowsHide: true,
      },
      (err, out) => {
        if (err) {
          zeroBuffer(out);
          const failure = new Error("Windows DPAPI could not unwrap the browser key.");
          failure.code = "dpapi_failed";
          reject(failure);
          return;
        }
        resolve(Buffer.isBuffer(out) ? out : Buffer.from(out || ""));
      },
    );
  });
  const encoded = stdout.toString("utf8").trim();
  zeroBuffer(stdout);
  const key = Buffer.from(encoded, "base64");
  if (key.length !== AES_256_KEY_BYTES) {
    zeroBuffer(key);
    const err = new Error("Windows DPAPI did not return a Chromium key.");
    err.code = "dpapi_failed";
    throw err;
  }
  return key;
}

module.exports = {
  AES_256_KEY_BYTES,
  AES_IV,
  AES_KEY_BYTES,
  CHROME_DOMAIN_HASH_MIN_DB_VERSION,
  DOMAIN_HASH_BYTES,
  PBKDF2_ITERATIONS,
  PBKDF2_SALT,
  decryptChromiumValue,
  deriveChromiumAesKey,
  encryptChromiumSecret,
  encryptChromiumV10GcmValue,
  encryptChromiumV10Value,
  extractWindowsOsCryptDpapiBlob,
  readOsCryptEncryptedKey,
  unprotectWindowsDpapi,
  unwrapWindowsOsCryptKey,
  isPlausibleDecryptedUtf8,
  readMacKeychainPassword,
  sha256Buffer,
  sha256Hex,
  zeroBuffer,
};
