"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  CHROME_DOMAIN_HASH_MIN_DB_VERSION,
  decryptChromiumValue,
  encryptChromiumV10Value,
  readWindowsChromiumMasterKey,
  zeroBuffer,
} = require("../src/browser-import-crypto.cjs");
const { discoverImportProfiles } = require("../src/browser-importer.cjs");
const { discoverChromiumBrowsers } = require("../src/chromium-discovery.cjs");
const { LocalSlackReader } = require("../src/local-slack.cjs");
const {
  resolveSidecarBinary,
  buildSidecarEnv,
  windowsBatchCommand,
} = require("../src/channels.cjs");
const { signalSpawnedTree } = require("../src/browser-runtime.cjs");
const {
  BrowserCompanionBridge,
  NATIVE_HOSTS_DIRNAME,
  NATIVE_MANIFEST_FILENAME,
} = require("../src/browser-companion-bridge.cjs");

// Registration writes fs.promises.realpath (native). The JavaScript
// realpathSync keeps an 8.3 short temp path such as RUNNER~1.
function registeredManifestPath(profileDir) {
  return path.join(
    fs.realpathSync.native(profileDir),
    NATIVE_HOSTS_DIRNAME,
    NATIVE_MANIFEST_FILENAME,
  );
}

test("Windows Chromium 32-byte AES-256-GCM v10 encrypt/decrypt round-trips cookies (v20 & v24) and passwords", () => {
  const key = crypto.randomBytes(32);

  // Cookie DB < 24 (no domain hash).
  const encV20 = encryptChromiumV10Value("win-session-v20", key);
  assert.equal(encV20.subarray(0, 3).toString("ascii"), "v10");
  assert.ok(encV20.length >= 3 + 12 + 16);
  const decV20 = decryptChromiumValue(encV20, key, {
    kind: "cookie",
    hostKey: ".x.com",
    dbVersion: 20,
  });
  assert.equal(decV20.ok, true);
  assert.equal(decV20.value, "win-session-v20");

  // Cookie DB >= 24 (32-byte SHA-256 host_key prefix).
  const encV24 = encryptChromiumV10Value("win-session-v24-x", key, {
    domainHashHost: ".x.com",
  });
  const decV24 = decryptChromiumValue(encV24, key, {
    kind: "cookie",
    hostKey: ".x.com",
    dbVersion: CHROME_DOMAIN_HASH_MIN_DB_VERSION,
  });
  assert.equal(decV24.ok, true);
  assert.equal(decV24.value, "win-session-v24-x");

  // Domain hash mismatch fails closed.
  const mismatch = decryptChromiumValue(encV24, key, {
    kind: "cookie",
    hostKey: ".evil.example",
    dbVersion: CHROME_DOMAIN_HASH_MIN_DB_VERSION,
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.reason, "domain_hash_mismatch");

  // Password round-trip.
  const encPw = encryptChromiumV10Value("win-pass-123!", key);
  const decPw = decryptChromiumValue(encPw, key, { kind: "password" });
  assert.equal(decPw.ok, true);
  assert.equal(decPw.value, "win-pass-123!");

  // Wrong key fails GCM auth tag verification.
  const wrongKey = crypto.randomBytes(32);
  const wrongDec = decryptChromiumValue(encV24, wrongKey, {
    kind: "cookie",
    hostKey: ".x.com",
    dbVersion: CHROME_DOMAIN_HASH_MIN_DB_VERSION,
  });
  assert.equal(wrongDec.ok, false);
  assert.equal(wrongDec.skipped, false);

  zeroBuffer(key);
  zeroBuffer(wrongKey);
});

test("readWindowsChromiumMasterKey parses DPAPI-prefixed Local State os_crypt.encrypted_key", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-win-dpapi-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const fakeMasterKey = crypto.randomBytes(32);
  const wrapped = Buffer.concat([Buffer.from("DPAPI", "ascii"), Buffer.from("encrypted-blob")]);
  fs.writeFileSync(
    path.join(dir, "Local State"),
    JSON.stringify({
      os_crypt: {
        encrypted_key: wrapped.toString("base64"),
      },
    }),
  );

  let receivedText = null;
  let receivedBuf = null;
  const masterKey = await readWindowsChromiumMasterKey(path.join(dir, "Local State"), {
    platform: "win32",
    unprotectDpapi: async (blob) => {
      receivedText = blob.toString("utf8");
      receivedBuf = blob;
      return Buffer.from(fakeMasterKey);
    },
  });

  assert.equal(receivedText, "encrypted-blob");
  assert.ok(receivedBuf.every((b) => b === 0), "DPAPI input buffer must be zeroed after unprotect");
  assert.deepEqual(masterKey, fakeMasterKey);
  zeroBuffer(masterKey);
  zeroBuffer(fakeMasterKey);
});

test("discoverImportProfiles finds Windows Chrome and Edge profiles under LOCALAPPDATA", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-win-profiles-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const chromeUserData = path.join(root, "Google", "Chrome", "User Data");
  const chromeDefault = path.join(chromeUserData, "Default");
  fs.mkdirSync(chromeDefault, { recursive: true });
  fs.writeFileSync(
    path.join(chromeUserData, "Local State"),
    JSON.stringify({
      profile: {
        info_cache: {
          Default: { name: "Personal", user_name: "win@example.com" },
        },
      },
    }),
  );
  fs.writeFileSync(path.join(chromeDefault, "Cookies"), "");

  const edgeUserData = path.join(root, "Microsoft", "Edge", "User Data");
  const edgeDefault = path.join(edgeUserData, "Default");
  fs.mkdirSync(edgeDefault, { recursive: true });
  fs.writeFileSync(
    path.join(edgeUserData, "Local State"),
    JSON.stringify({
      profile: {
        info_cache: {
          Default: { name: "Work Edge", user_name: "work@example.com" },
        },
      },
    }),
  );
  fs.writeFileSync(path.join(edgeDefault, "Bookmarks"), "{}");

  const discovered = discoverImportProfiles({
    platform: "win32",
    env: { LOCALAPPDATA: root },
    homeDir: root,
  });

  assert.equal(discovered.length, 2);
  assert.deepEqual(
    discovered.map((p) => `${p.browserId}:${p.profileDirName}:${p.displayName}`),
    ["chrome:Default:Personal", "edge:Default:Work Edge"],
  );
});

test("discoverChromiumBrowsers handles mixed-case Windows ProgramFiles env vars", () => {
  const chromePath = path.join(
    "C:\\Program Files",
    "Google",
    "Chrome",
    "Application",
    "chrome.exe",
  );
  const res = discoverChromiumBrowsers({
    platform: "win32",
    homeDir: "C:\\Users\\Dev",
    env: {
      ProgramFiles: "C:\\Program Files",
      PROGRAMFILES: "c:\\program files",
      LOCALAPPDATA: "C:\\Users\\Dev\\AppData\\Local",
    },
    fileExists: (p) => p.toLowerCase() === chromePath.toLowerCase(),
  });
  assert.equal(res.chromeInstalled, true);
  assert.equal(res.all.length, 1);
  assert.equal(res.recommended?.binaryPath, chromePath);
});

test("LocalSlackReader discovers Windows APPDATA Slack installation", (t) => {
  const appData = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-win-slack-"));
  t.after(() => fs.rmSync(appData, { recursive: true, force: true }));

  const slackDir = path.join(appData, "Slack");
  fs.mkdirSync(path.join(slackDir, "storage"), { recursive: true });
  fs.writeFileSync(
    path.join(slackDir, "storage", "root-state.json"),
    JSON.stringify({ workspaces: {} }),
  );

  const reader = new LocalSlackReader({
    platform: "win32",
    homeDir: appData,
    env: { APPDATA: appData, LOCALAPPDATA: appData },
  });
  const probe = reader.probeLocation();
  assert.equal(probe.state, "readable");
  assert.equal(probe.dir, slackDir);

  const missingDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-win-slack-empty-"));
  t.after(() => fs.rmSync(missingDir, { recursive: true, force: true }));
  const missingReader = new LocalSlackReader({
    platform: "win32",
    homeDir: missingDir,
    env: { APPDATA: missingDir, LOCALAPPDATA: missingDir },
  });
  const missingProbe = missingReader.probeLocation();
  assert.equal(missingProbe.state, "not_installed");
  assert.doesNotMatch(missingProbe.detail, /\bMac\b/i);
});

test("channels resolveSidecarBinary prefers .exe/.cmd on Windows and buildSidecarEnv keeps Windows runtime vars", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-win-sidecar-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const exePath = path.join(dir, "ditto-discord-sidecar.exe");
  fs.writeFileSync(exePath, "");
  assert.equal(
    resolveSidecarBinary(dir, "ditto-discord-sidecar", "win32"),
    exePath,
  );

  const cmdPath = path.join(dir, "ditto-telegram-sidecar.cmd");
  fs.writeFileSync(cmdPath, "@echo off\r\n");
  assert.equal(
    resolveSidecarBinary(dir, "ditto-telegram-sidecar", "win32"),
    cmdPath,
  );

  const env = buildSidecarEnv(
    {
      PATH: "C:\\Windows\\System32",
      SystemRoot: "C:\\Windows",
      USERPROFILE: "C:\\Users\\Alice",
      APPDATA: "C:\\Users\\Alice\\AppData\\Roaming",
      LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local",
      TEMP: "C:\\Temp",
      SECRET_TOKEN: "must-not-leak",
    },
    "win32",
  );
  assert.equal(env.SystemRoot, "C:\\Windows");
  assert.equal(env.USERPROFILE, "C:\\Users\\Alice");
  assert.equal(env.APPDATA, "C:\\Users\\Alice\\AppData\\Roaming");
  assert.equal(env.LOCALAPPDATA, "C:\\Users\\Alice\\AppData\\Local");
  assert.equal(env.TEMP, "C:\\Temp");
  assert.equal("SECRET_TOKEN" in env, false);

  assert.throws(
    () => windowsBatchCommand("sidecar.cmd", "%TEMP%"),
    /Unsupported character/,
  );
  const command = windowsBatchCommand(
    'C:\\Program Files\\Ditto\\ditto-discord-sidecar.cmd',
    'C:\\Users\\Alice\\App Data\\state',
  );
  assert.equal(
    command,
    '""C:\\Program Files\\Ditto\\ditto-discord-sidecar.cmd" --state-dir "C:\\Users\\Alice\\App Data\\state""',
  );
});

test("signalSpawnedTree waits for Windows taskkill callback and falls back to child.kill only on failure", () => {
  const kills = [];
  let capturedCb = null;
  const child = {
    pid: 4242,
    kill: (sig) => kills.push(sig),
  };
  signalSpawnedTree(child, "SIGKILL", false, {
    platform: "win32",
    execFile: (_cmd, _args, _opts, cb) => {
      capturedCb = cb;
    },
  });
  // Root must not be killed synchronously before taskkill enumerates children.
  assert.deepEqual(kills, []);
  // Successful taskkill does not call child.kill.
  capturedCb(null);
  assert.deepEqual(kills, []);

  // Failed taskkill callback falls back to child.kill.
  signalSpawnedTree(child, "SIGKILL", false, {
    platform: "win32",
    execFile: (_cmd, _args, _opts, cb) => cb(new Error("taskkill failed")),
  });
  assert.deepEqual(kills, ["SIGKILL"]);

  // Synchronous execFile throw also falls back to child.kill.
  signalSpawnedTree(child, "SIGKILL", false, {
    platform: "win32",
    execFile: () => {
      throw new Error("spawn ENOENT");
    },
  });
  assert.deepEqual(kills, ["SIGKILL", "SIGKILL"]);
});

test("BrowserCompanionBridge fails on Windows registry write errors and preserves another instance on unregister", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-win-companion-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const extId = "abcdefghijklmnopabcdefghijklmnop";

  // 1. Registry write failure must reject registerNativeHost.
  const failProfile = path.join(root, "profile-fail");
  fs.mkdirSync(failProfile, { recursive: true });
  const failBridge = new BrowserCompanionBridge({
    runtime: {
      getProfileDir: () => failProfile,
      isRunning: () => false,
      registerExtensionBridge: () => {},
      discoverBrowsers: () => ({ recommended: null }),
    },
    userDataDir: path.join(root, "user-fail"),
    platform: "win32",
    execFile: (_cmd, _args, _opts, cb) => cb(new Error("access denied")),
  });
  t.after(() => failBridge.close());
  await assert.rejects(
    () => failBridge.registerNativeHost(extId),
    (err) => err.code === "registry_register_failed",
  );

  // 2. Two instances: B overwrites A's HKCU keys; unregistering A must preserve B.
  const registry = new Map();
  const fakeReg = (_cmd, args, _opts, cb) => {
    const [op, key] = args;
    if (op === "add") {
      const valueIdx = args.indexOf("/d");
      registry.set(key, args[valueIdx + 1]);
      return cb(null, "The operation completed successfully.\r\n");
    }
    if (op === "query") {
      if (!registry.has(key)) return cb(new Error("not found"), "");
      return cb(null, `\r\n${key}\r\n    (Default)    REG_SZ    ${registry.get(key)}\r\n`);
    }
    if (op === "delete") {
      registry.delete(key);
      return cb(null, "The operation completed successfully.\r\n");
    }
    return cb(new Error(`unexpected reg op ${op}`));
  };

  const profileA = path.join(root, "profile-a");
  const profileB = path.join(root, "profile-b");
  fs.mkdirSync(profileA, { recursive: true });
  fs.mkdirSync(profileB, { recursive: true });
  const makeRuntime = (dir) => ({
    getProfileDir: () => dir,
    isRunning: () => false,
    registerExtensionBridge: () => {},
    discoverBrowsers: () => ({ recommended: null }),
  });
  const bridgeA = new BrowserCompanionBridge({
    runtime: makeRuntime(profileA),
    userDataDir: path.join(root, "user-a"),
    platform: "win32",
    execFile: fakeReg,
  });
  const bridgeB = new BrowserCompanionBridge({
    runtime: makeRuntime(profileB),
    userDataDir: path.join(root, "user-b"),
    platform: "win32",
    execFile: fakeReg,
  });
  t.after(async () => {
    await bridgeA.close();
    await bridgeB.close();
  });

  await bridgeA.registerNativeHost(extId);
  await bridgeB.registerNativeHost(extId);
  const manifestB = registeredManifestPath(profileB);
  assert.ok(registry.size > 0);
  for (const val of registry.values()) {
    assert.equal(val, manifestB);
  }

  // Unregistering A must NOT delete B's registry entries.
  await bridgeA.unregisterNativeHost();
  assert.ok(registry.size > 0);
  for (const val of registry.values()) {
    assert.equal(val, manifestB);
  }

  // Unregistering B removes its own entries cleanly.
  await bridgeB.unregisterNativeHost();
  assert.equal(registry.size, 0);

  // 3. Ancestor symlink/junction resolves to canonical realpath at registration:
  // unregistering through the alias path must still remove its own registry entries.
  const realBase = path.join(root, "real-base");
  const realProfile = path.join(realBase, "profile-junction");
  fs.mkdirSync(realProfile, { recursive: true });
  const linkBase = path.join(root, "link-base");
  fs.symlinkSync(realBase, linkBase, "junction");
  const aliasProfile = path.join(linkBase, "profile-junction");
  const bridgeJunction = new BrowserCompanionBridge({
    runtime: makeRuntime(aliasProfile),
    userDataDir: path.join(root, "user-junction"),
    platform: "win32",
    execFile: fakeReg,
  });
  t.after(async () => {
    await bridgeJunction.close();
  });
  await bridgeJunction.registerNativeHost(extId);
  assert.ok(registry.size > 0);
  await bridgeJunction.unregisterNativeHost();
  assert.equal(registry.size, 0);
});
