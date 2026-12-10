"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  CHROME_DOMAIN_HASH_MIN_DB_VERSION,
  decryptChromiumValue,
  deriveChromiumAesKey,
  encryptChromiumV10Value,
  readMacKeychainPassword,
  zeroBuffer,
} = require("../src/browser-import-crypto.cjs");

test("PBKDF2 key derivation + v10 AES-128-CBC round-trips old cookie DB (v20) and Chrome 130+ cookie DB (v24)", () => {
  const key = deriveChromiumAesKey("synthetic-test-safe-storage-secret");
  assert.equal(key.length, 16);

  // Old DB version (< 24): no 32-byte SHA-256 host_key prefix.
  const encV20 = encryptChromiumV10Value("session-token-v20-xyz", key);
  assert.equal(encV20.subarray(0, 3).toString("ascii"), "v10");
  const decV20 = decryptChromiumValue(encV20, key, {
    kind: "cookie",
    hostKey: ".example.com",
    dbVersion: 20,
  });
  assert.equal(decV20.ok, true);
  assert.equal(decV20.value, "session-token-v20-xyz");

  // Chrome 130+ DB version (>= 24): 32-byte SHA-256(host_key) prefix prepended before encryption.
  const encV24 = encryptChromiumV10Value("session-token-v24-abc", key, {
    domainHashHost: ".github.com",
  });
  const decV24 = decryptChromiumValue(encV24, key, {
    kind: "cookie",
    hostKey: ".github.com",
    dbVersion: CHROME_DOMAIN_HASH_MIN_DB_VERSION,
  });
  assert.equal(decV24.ok, true);
  assert.equal(decV24.value, "session-token-v24-abc");

  // Legacy un-migrated row inside a Chrome 130+ (v24) DB falls back to unhashed plaintext.
  const decLegacyInV24 = decryptChromiumValue(encV20, key, {
    kind: "cookie",
    hostKey: ".example.com",
    dbVersion: CHROME_DOMAIN_HASH_MIN_DB_VERSION,
  });
  assert.equal(decLegacyInV24.ok, true);
  assert.equal(decLegacyInV24.value, "session-token-v20-xyz");

  // Domain hash mismatch on v24 DB must fail closed (never leak raw hash bytes as cookie value).
  const mismatch = decryptChromiumValue(encV24, key, {
    kind: "cookie",
    hostKey: ".evil.example",
    dbVersion: 24,
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.reason, "domain_hash_mismatch");

  // Password decryption (no domain hash prefix).
  const encPw = encryptChromiumV10Value("hunter2!synthetic#pw", key);
  const decPw = decryptChromiumValue(encPw, key, { kind: "password" });
  assert.equal(decPw.ok, true);
  assert.equal(decPw.value, "hunter2!synthetic#pw");

  zeroBuffer(key);
  assert.ok(key.every((b) => b === 0), "zeroBuffer must wipe all key bytes");
});

test("wrong key fails decryption on both v20 and v24 cookie DBs and passwords", () => {
  const rightKey = deriveChromiumAesKey("correct-synthetic-key");
  const wrongKey = deriveChromiumAesKey("wrong-synthetic-key");

  const encV20 = encryptChromiumV10Value("secret-cookie-v20", rightKey);
  const encV24 = encryptChromiumV10Value("secret-cookie-v24", rightKey, {
    domainHashHost: ".example.org",
  });
  const encPw = encryptChromiumV10Value("super-secret-password", rightKey);

  const resV20 = decryptChromiumValue(encV20, wrongKey, {
    kind: "cookie",
    hostKey: ".example.org",
    dbVersion: 20,
  });
  assert.equal(resV20.ok, false);
  assert.equal(resV20.skipped, false);

  const resV24 = decryptChromiumValue(encV24, wrongKey, {
    kind: "cookie",
    hostKey: ".example.org",
    dbVersion: 24,
  });
  assert.equal(resV24.ok, false);
  assert.equal(resV24.skipped, false);

  const resPw = decryptChromiumValue(encPw, wrongKey, { kind: "password" });
  assert.equal(resPw.ok, false);
  assert.equal(resPw.skipped, false);

  zeroBuffer(rightKey);
  zeroBuffer(wrongKey);
});

test("v20 App-Bound entries and unknown prefixes skip gracefully without throwing", () => {
  const key = deriveChromiumAesKey("synthetic-key");
  const v20Blob = Buffer.concat([Buffer.from("v20", "ascii"), Buffer.alloc(32, 0xaa)]);
  const resV20 = decryptChromiumValue(v20Blob, key, {
    kind: "cookie",
    hostKey: ".example.com",
    dbVersion: 24,
  });
  assert.equal(resV20.ok, false);
  assert.equal(resV20.skipped, true);
  assert.equal(resV20.reason, "v20_app_bound");

  const unknownBlob = Buffer.concat([Buffer.from("v99", "ascii"), Buffer.alloc(16, 0xbb)]);
  const resUnknown = decryptChromiumValue(unknownBlob, key, { kind: "password" });
  assert.equal(resUnknown.ok, false);
  assert.equal(resUnknown.skipped, true);
  assert.equal(resUnknown.reason, "unsupported_version");

  zeroBuffer(key);
});

test("readMacKeychainPassword falls back to service-only lookup, classifies denial, and never leaks secret in errors", async () => {
  const calls = [];
  const secretBuf = Buffer.from("synthetic-keychain-pass\n", "utf8");
  const pw = await readMacKeychainPassword("Arc Safe Storage", "Arc", {
    platform: "darwin",
    execFileBuffer: async (_file, args) => {
      calls.push(args);
      if (args.includes("-a")) {
        const err = new Error("SecKeychainSearchCopyNext: item not found");
        err.code = 44;
        err.stderrBuffer = Buffer.from("The specified item could not be found in the keychain.");
        throw err;
      }
      return Buffer.from(secretBuf);
    },
  });
  assert.equal(calls.length, 2);
  assert.equal(pw.toString("utf8"), "synthetic-keychain-pass");
  zeroBuffer(pw);

  // Denial classification.
  await assert.rejects(
    () =>
      readMacKeychainPassword("Chrome Safe Storage", "Chrome", {
        platform: "darwin",
        execFileBuffer: async () => {
          const err = new Error("security failed");
          err.code = 128;
          err.stderrBuffer = Buffer.from("User interaction is not allowed.");
          throw err;
        },
      }),
    (err) => err.code === "keychain_denied",
  );

  // Non-macOS refusal.
  await assert.rejects(
    () =>
      readMacKeychainPassword("Chrome Safe Storage", "Chrome", {
        platform: "linux",
      }),
    (err) => err.code === "keychain_unsupported_platform",
  );
});

test("Windows v10 AES-256-GCM round-trips and DPAPI unwrap rejects a non-32-byte key", async () => {
  const {
    encryptChromiumV10GcmValue,
    extractWindowsOsCryptDpapiBlob,
    unwrapWindowsOsCryptKey,
  } = require("../src/browser-import-crypto.cjs");
  const key = Buffer.alloc(32, 7);
  const nonce = Buffer.alloc(12, 3);
  const enc = encryptChromiumV10GcmValue("windows-cookie", key, {
    nonce,
    domainHashHost: ".x.com",
  });
  const dec = decryptChromiumValue(enc, key, {
    kind: "cookie",
    hostKey: ".x.com",
    dbVersion: CHROME_DOMAIN_HASH_MIN_DB_VERSION,
  });
  assert.equal(dec.ok, true);
  assert.equal(dec.value, "windows-cookie");

  const wrapped = Buffer.concat([Buffer.from("DPAPI"), Buffer.from("blob")]);
  const extracted = extractWindowsOsCryptDpapiBlob(wrapped.toString("base64"));
  assert.equal(extracted.toString("utf8"), "blob");
  zeroBuffer(extracted);

  await assert.rejects(
    () =>
      unwrapWindowsOsCryptKey(wrapped.toString("base64"), async () => Buffer.alloc(16)),
    (err) => err.code === "os_crypt_invalid",
  );
  const unwrapped = await unwrapWindowsOsCryptKey(wrapped.toString("base64"), async () =>
    Buffer.from(key),
  );
  assert.equal(unwrapped.length, 32);
  zeroBuffer(key);
  zeroBuffer(unwrapped);
});
