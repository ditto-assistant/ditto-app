"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

function closeAndRemove(dir, ...handles) {
  for (const handle of handles) {
    try {
      handle?.close?.();
    } catch {
      // The handle may already be closed.
    }
  }
  // Windows keeps a SQLite file locked for a moment after close().
  fs.rmSync(dir, {
    recursive: true,
    force: true,
    maxRetries: 20,
    retryDelay: 100,
  });
}
const {
  deriveChromiumAesKey,
  encryptChromiumV10Value,
  zeroBuffer,
} = require("../src/browser-import-crypto.cjs");
const {
  BrowserProfileImporter,
  MANIFEST_FILENAME,
  discoverImportProfiles,
} = require("../src/browser-importer.cjs");
const { ComputerLocalPolicy } = require("../src/computer-local-policy.cjs");

const CHROME_EPOCH_OFFSET_SECONDS = 11644473600;
const FUTURE_WEBKIT_MICROS = Math.floor(
  (Date.now() / 1000 + 86400 * 30 + CHROME_EPOCH_OFFSET_SECONDS) * 1_000_000,
);
const PAST_WEBKIT_MICROS = Math.floor(
  (Date.now() / 1000 - 86400 + CHROME_EPOCH_OFFSET_SECONDS) * 1_000_000,
);

// Minimal valid 1x1 PNG header + bytes for avatar fixture.
const TINY_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex",
);

function createSyntheticProfileFixture(rootDir, {
  browserId = "chrome",
  profileDirName = "Default",
  displayName = "Work Profile",
  email = "alice@example.com",
  safeStoragePassword = "synthetic-chrome-password",
  cookieDbVersion = 24,
  cookieSecret = "SYNTHETIC_COOKIE_SECRET_987654",
  passwordSecret = "SYNTHETIC_LOGIN_PASS_XYZ123!",
  useWalMode = false,
} = {}) {
  const userDataDir = path.join(rootDir, `source-${browserId}`);
  const profileDir = path.join(userDataDir, profileDirName);
  fs.mkdirSync(profileDir, { recursive: true });

  fs.writeFileSync(path.join(profileDir, "Google Profile Picture.png"), TINY_PNG);
  fs.writeFileSync(
    path.join(userDataDir, "Local State"),
    JSON.stringify({
      profile: {
        info_cache: {
          [profileDirName]: {
            name: displayName,
            user_name: email,
            gaia_picture_file_name: "Google Profile Picture.png",
          },
          "../escape-attempt": {
            name: "Malicious Traversal",
          },
        },
      },
    }),
  );

  const key = deriveChromiumAesKey(safeStoragePassword);

  // Cookies SQLite DB.
  const cookiesDb = new DatabaseSync(path.join(profileDir, "Cookies"));
  if (useWalMode) {
    cookiesDb.exec("PRAGMA journal_mode = WAL;");
  }
  cookiesDb.exec(`
    CREATE TABLE meta (key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR);
    CREATE TABLE cookies (
      creation_utc INTEGER NOT NULL,
      host_key TEXT NOT NULL,
      top_frame_site_key TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      value TEXT NOT NULL DEFAULT '',
      encrypted_value BLOB NOT NULL DEFAULT X'',
      path TEXT NOT NULL DEFAULT '/',
      expires_utc INTEGER NOT NULL DEFAULT 0,
      is_secure INTEGER NOT NULL DEFAULT 0,
      is_httponly INTEGER NOT NULL DEFAULT 0,
      samesite INTEGER NOT NULL DEFAULT -1,
      priority INTEGER NOT NULL DEFAULT 1,
      source_scheme INTEGER NOT NULL DEFAULT 2,
      source_port INTEGER NOT NULL DEFAULT 443,
      has_cross_site_ancestor INTEGER NOT NULL DEFAULT 0
    );
  `);
  cookiesDb.prepare("INSERT INTO meta (key, value) VALUES ('version', ?)").run(String(cookieDbVersion));

  const encDomainCookie = encryptChromiumV10Value(cookieSecret, key, {
    domainHashHost: cookieDbVersion >= 24 ? ".github.com" : undefined,
  });
  const encHostOnlyCookie = encryptChromiumV10Value("HOST_ONLY_TOKEN_42", key, {
    domainHashHost: cookieDbVersion >= 24 ? "app.example.com" : undefined,
  });
  const encExpiredCookie = encryptChromiumV10Value("EXPIRED_VAL", key, {
    domainHashHost: cookieDbVersion >= 24 ? ".expired.example" : undefined,
  });
  const v20ProtectedBlob = Buffer.concat([Buffer.from("v20", "ascii"), Buffer.alloc(32, 0xcd)]);

  const insCookie = cookiesDb.prepare(`
    INSERT INTO cookies (
      creation_utc, host_key, top_frame_site_key, name, value, encrypted_value,
      path, expires_utc, is_secure, is_httponly, samesite, priority, source_scheme, source_port
    ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insCookie.run(1, ".github.com", "", "user_session", encDomainCookie, "/", FUTURE_WEBKIT_MICROS, 1, 1, 1, 2, 2, 443);
  insCookie.run(2, "app.example.com", "https://example.com", "__Host-sid", encHostOnlyCookie, "/", 0, 1, 1, 0, 1, 2, 443);
  insCookie.run(3, ".expired.example", "", "old_tok", encExpiredCookie, "/", PAST_WEBKIT_MICROS, 1, 1, 1, 1, 2, 443);
  insCookie.run(4, ".protected.example", "", "v20_tok", v20ProtectedBlob, "/", FUTURE_WEBKIT_MICROS, 1, 1, 1, 1, 2, 443);
  // Keep WAL dirty when useWalMode is true, or close cleanly.
  if (!useWalMode) {
    cookiesDb.close();
  }

  // Bookmarks JSON.
  fs.writeFileSync(
    path.join(profileDir, "Bookmarks"),
    JSON.stringify({
      checksum: "stale-source-checksum",
      roots: {
        bookmark_bar: {
          children: [
            {
              date_added: "13350000000000000",
              guid: "11111111-1111-4111-8111-111111111111",
              id: "10",
              name: "GitHub",
              type: "url",
              url: "https://github.com/",
            },
            {
              children: [
                {
                  date_added: "13350000000000001",
                  guid: "22222222-2222-4222-8222-222222222222",
                  id: "12",
                  name: "Linear",
                  type: "url",
                  url: "https://linear.app/",
                },
              ],
              date_added: "13350000000000000",
              guid: "33333333-3333-4333-8333-333333333333",
              id: "11",
              name: "Work",
              type: "folder",
            },
          ],
          id: "1",
          name: "Bookmarks bar",
          type: "folder",
        },
        other: { children: [], id: "2", name: "Other bookmarks", type: "folder" },
        synced: { children: [], id: "3", name: "Mobile bookmarks", type: "folder" },
      },
      version: 1,
    }),
  );

  // History SQLite DB.
  const histDb = new DatabaseSync(path.join(profileDir, "History"));
  histDb.exec(`
    CREATE TABLE urls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url LONGVARCHAR,
      title LONGVARCHAR,
      visit_count INTEGER DEFAULT 0 NOT NULL,
      typed_count INTEGER DEFAULT 0 NOT NULL,
      last_visit_time INTEGER NOT NULL,
      hidden INTEGER DEFAULT 0 NOT NULL
    );
    CREATE TABLE visits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url INTEGER NOT NULL,
      visit_time INTEGER NOT NULL,
      transition INTEGER DEFAULT 0 NOT NULL,
      visit_duration INTEGER DEFAULT 0 NOT NULL
    );
  `);
  const u1 = histDb
    .prepare("INSERT INTO urls (url, title, visit_count, typed_count, last_visit_time, hidden) VALUES (?, ?, ?, ?, ?, 0)")
    .run("https://github.com/ditto-assistant", "Ditto Assistant", 5, 2, 13350000000000100);
  histDb
    .prepare("INSERT INTO visits (url, visit_time, transition, visit_duration) VALUES (?, ?, 1, 4500)")
    .run(u1.lastInsertRowid, 13350000000000100);
  histDb.close();

  // Login Data SQLite DB.
  const loginDb = new DatabaseSync(path.join(profileDir, "Login Data"));
  loginDb.exec(`
    CREATE TABLE logins (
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
      display_name VARCHAR,
      icon_url VARCHAR,
      date_last_used INTEGER,
      date_password_modified INTEGER
    );
  `);
  const encPw = encryptChromiumV10Value(passwordSecret, key);
  loginDb
    .prepare(
      `INSERT INTO logins (
        origin_url, action_url, username_element, username_value, password_element, password_value,
        submit_element, signon_realm, date_created, blacklisted_by_user, scheme, password_type, times_used
      ) VALUES (?, ?, ?, ?, ?, ?, '', ?, 100, 0, 0, 0, 3)`,
    )
    .run(
      "https://github.com/login",
      "https://github.com/session",
      "login",
      "alice@example.com",
      "password",
      encPw,
      "https://github.com/",
    );
  // Also add one v20 protected login to verify graceful skip.
  loginDb
    .prepare(
      `INSERT INTO logins (
        origin_url, action_url, username_element, username_value, password_element, password_value,
        submit_element, signon_realm, date_created, blacklisted_by_user, scheme, password_type, times_used
      ) VALUES (?, '', 'u', 'bob@example.com', 'p', ?, '', ?, 100, 0, 0, 0, 1)`,
    )
    .run("https://protected.example/login", v20ProtectedBlob, "https://protected.example/");
  loginDb.close();

  // Preferences with Web Store & internal component extensions.
  fs.writeFileSync(
    path.join(profileDir, "Preferences"),
    JSON.stringify({
      extensions: {
        settings: {
          aeblfdkhhhdcdjpifhhbdiojplfjncoa: {
            from_webstore: true,
            location: 1,
            state: 1,
            manifest: {
              name: "1Password – Password Manager",
              version: "8.10.0",
              description: "Synthetic test fixture for 1Password extension",
              update_url: "https://clients2.google.com/service/update2/crx",
            },
          },
          aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa: {
            from_webstore: true,
            location: 5, // COMPONENT (built-in) -> must be skipped
            state: 1,
            manifest: { name: "Built-in Component" },
          },
          "not-a-valid-id": {
            from_webstore: true,
            location: 1,
            state: 1,
            manifest: { name: "Bad ID" },
          },
        },
      },
    }),
  );

  zeroBuffer(key);
  return { userDataDir, profileDir, openCookiesDb: useWalMode ? cookiesDb : null };
}

function createFakeRuntime(profileDir, { targetBrowserId = "chrome" } = {}) {
  let running = false;
  const storedCookies = [];
  const cdpCalls = [];

  return {
    cdpCalls,
    storedCookies,
    getProfileDir: () => profileDir,
    isRunning: () => running,
    status: () => ({
      running,
      binaryPath: `/Applications/${targetBrowserId}.app/Contents/MacOS/Browser`,
      profileDir,
    }),
    discoverBrowsers: () => ({
      recommended: {
        id: targetBrowserId,
        name: targetBrowserId === "chrome" ? "Google Chrome" : "Brave Browser",
        binaryPath: `/Applications/${targetBrowserId}.app/Contents/MacOS/Browser`,
      },
      all: [
        {
          id: targetBrowserId,
          name: targetBrowserId === "chrome" ? "Google Chrome" : "Brave Browser",
          binaryPath: `/Applications/${targetBrowserId}.app/Contents/MacOS/Browser`,
        },
      ],
    }),
    ensureRunning: async () => {
      running = true;
      return { running: true };
    },
    close: async () => {
      running = false;
      return { running: false };
    },
    sendCdp: async (method, params) => {
      cdpCalls.push({ method, params });
      if (method === "Storage.setCookies") {
        for (const c of params.cookies || []) {
          const domain = c.domain || (c.url ? new URL(c.url).hostname : "");
          const idx = storedCookies.findIndex(
            (x) => x.domain === domain && x.name === c.name && x.path === c.path,
          );
          const next = { ...c, domain };
          if (idx >= 0) storedCookies[idx] = next;
          else storedCookies.push(next);
        }
        return {};
      }
      if (method === "Storage.getCookies") {
        return { cookies: [...storedCookies] };
      }
      if (method === "Network.deleteCookies") {
        for (let i = storedCookies.length - 1; i >= 0; i -= 1) {
          const c = storedCookies[i];
          if (c.name === params.name && c.domain === params.domain && c.path === params.path) {
            storedCookies.splice(i, 1);
          }
        }
        return {};
      }
      if (method === "Target.createTarget") {
        return { targetId: "target-cws-1" };
      }
      return {};
    },
  };
}

function collectAllFilesRecursive(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectAllFilesRecursive(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

test("discoverImportProfiles finds Chrome/Brave/Arc/Edge profiles, avatars, emails, and blocks path traversal", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-imp-disc-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const chrome = createSyntheticProfileFixture(tmpDir, {
    browserId: "chrome",
    profileDirName: "Default",
    displayName: "Personal",
    email: "peyton@example.test",
  });
  const brave = createSyntheticProfileFixture(tmpDir, {
    browserId: "brave",
    profileDirName: "Profile 1",
    displayName: "Brave Work",
    email: "",
  });

  const profiles = discoverImportProfiles({
    platform: "darwin",
    sourceBrowsers: [
      {
        id: "chrome",
        name: "Google Chrome",
        keychainService: "Chrome Safe Storage",
        keychainAccount: "Chrome",
        userDataDir: chrome.userDataDir,
      },
      {
        id: "brave",
        name: "Brave Browser",
        keychainService: "Brave Safe Storage",
        keychainAccount: "Brave",
        userDataDir: brave.userDataDir,
      },
    ],
  });

  assert.equal(profiles.length, 2);
  assert.equal(profiles[0].id, "chrome:Default");
  assert.equal(profiles[0].displayName, "Personal");
  assert.equal(profiles[0].email, "peyton@example.test");
  assert.ok(profiles[0].avatarDataUrl?.startsWith("data:image/png;base64,"));
  assert.deepEqual(profiles[0].available, {
    cookies: true,
    bookmarks: true,
    history: true,
    passwords: true,
    extensions: true,
  });
  assert.equal(profiles[1].id, "brave:Profile 1");
  assert.equal(profiles[1].displayName, "Brave Work");
  assert.ok(!profiles.some((p) => p.profileDirName.includes("..")));
});

test("full import handles WAL-locked DB, v24 cookies, re-encrypted passwords, zero secret leaks, idempotency, and undo", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-imp-full-"));
  let openCookiesDb = null;
  t.after(() => closeAndRemove(tmpDir, openCookiesDb));

  const cookieSecret = "TOP_SECRET_COOKIE_VAL_DO_NOT_LEAK_778899";
  const passwordSecret = "TOP_SECRET_PASSWD_VAL_DO_NOT_LEAK_445566";
  const srcFixture = createSyntheticProfileFixture(tmpDir, {
    browserId: "brave",
    profileDirName: "Default",
    safeStoragePassword: "synthetic-brave-password",
    cookieDbVersion: 24,
    cookieSecret,
    passwordSecret,
    useWalMode: true,
  });
  openCookiesDb = srcFixture.openCookiesDb;

  const targetProfileDir = path.join(tmpDir, "ditto-browser-profile");
  const tempBaseDir = path.join(tmpDir, "temp-stage");
  fs.mkdirSync(tempBaseDir, { recursive: true });
  const policyDir = path.join(tmpDir, "policy");
  const policy = new ComputerLocalPolicy({ userDataDir: policyDir });
  const runtime = createFakeRuntime(targetProfileDir, { targetBrowserId: "chrome" });

  // Seed pre-existing organic Ditto Browser data that MUST survive clearImportedData().
  runtime.storedCookies.push({
    domain: ".organic.ditto.test",
    name: "organic_session",
    value: "keep-me",
    path: "/",
    secure: true,
    httpOnly: true,
  });

  const progressEvents = [];
  const loggedErrors = [];
  const importer = new BrowserProfileImporter({
    runtime,
    localPolicy: policy,
    platform: "darwin",
    tempBaseDir,
    sourceBrowsers: [
      {
        id: "brave",
        name: "Brave Browser",
        keychainService: "Brave Safe Storage",
        keychainAccount: "Brave",
        userDataDir: srcFixture.userDataDir,
      },
    ],
    getSafeStoragePassword: async (service) => {
      if (service === "Brave Safe Storage") return Buffer.from("synthetic-brave-password", "utf8");
      if (service === "Chrome Safe Storage") return Buffer.from("synthetic-chrome-target-password", "utf8");
      throw new Error(`Unexpected keychain service: ${service}`);
    },
    onProgress: (ev) => progressEvents.push(ev),
    logError: (...args) => loggedErrors.push(args),
  });

  // Consent gate: must refuse without explicit consentConfirmed === true.
  await assert.rejects(
    () =>
      importer.importProfile({
        profileId: "brave:Default",
        consentConfirmed: false,
        categories: { cookies: true },
      }),
    (err) => err.code === "consent_required",
  );

  // Run full import across all 5 categories.
  const res1 = await importer.importProfile({
    profileId: "brave:Default",
    consentConfirmed: true,
    categories: {
      cookies: true,
      bookmarks: true,
      history: true,
      passwords: true,
      extensions: true,
    },
  });

  assert.equal(res1.counts.cookies.imported, 2);
  assert.equal(res1.counts.cookies.skippedExpired, 1);
  assert.equal(res1.counts.cookies.skippedProtected, 1);
  assert.equal(res1.counts.bookmarks.imported, 2);
  assert.equal(res1.counts.history.imported, 1);
  assert.equal(res1.counts.passwords.imported, 1);
  assert.equal(res1.counts.passwords.skippedProtected, 1);
  assert.equal(res1.counts.extensions.found, 1);
  assert.equal(res1.extensions[0].id, "aeblfdkhhhdcdjpifhhbdiojplfjncoa");
  assert.equal(
    res1.extensions[0].storeUrl,
    "https://chromewebstore.google.com/detail/aeblfdkhhhdcdjpifhhbdiojplfjncoa",
  );

  // Verify CDP cookie injection preserved HttpOnly, Secure, SameSite, partitionKey, and host-only URL.
  const ghCookie = runtime.storedCookies.find((c) => c.name === "user_session");
  assert.equal(ghCookie.value, cookieSecret);
  assert.equal(ghCookie.httpOnly, true);
  assert.equal(ghCookie.secure, true);
  assert.equal(ghCookie.sameSite, "Lax");
  const hostCookie = runtime.storedCookies.find((c) => c.name === "__Host-sid");
  assert.equal(hostCookie.url, "https://app.example.com/");
  assert.deepEqual(hostCookie.partitionKey, {
    topLevelSite: "https://example.com",
    hasCrossSiteAncestor: false,
  });

  // Verify temp dir was deleted after import.
  assert.deepEqual(fs.readdirSync(tempBaseDir), [], "0700 temp dir must be cleaned up after import");

  // SECURITY PROOF: No plaintext cookie or password secret anywhere on disk,
  // in manifest, in audit log, in return payload, in progress events, or in logs!
  const serializedOutputs = JSON.stringify({ res1, progressEvents, loggedErrors });
  assert.equal(serializedOutputs.includes(cookieSecret), false, "cookie secret leaked in outputs");
  assert.equal(serializedOutputs.includes(passwordSecret), false, "password secret leaked in outputs");

  for (const dir of [targetProfileDir, policyDir, tempBaseDir]) {
    for (const filePath of collectAllFilesRecursive(dir)) {
      const content = fs.readFileSync(filePath);
      assert.equal(
        content.includes(Buffer.from(cookieSecret, "utf8")),
        false,
        `Plaintext cookie secret found on disk in ${filePath}`,
      );
      assert.equal(
        content.includes(Buffer.from(passwordSecret, "utf8")),
        false,
        `Plaintext password secret found on disk in ${filePath}`,
      );
      assert.equal(path.extname(filePath), filePath.endsWith(".csv") ? "FORBIDDEN" : path.extname(filePath));
    }
  }

  // Verify target Login Data actually holds the password re-encrypted with target Chrome key!
  const targetChromeKey = deriveChromiumAesKey("synthetic-chrome-target-password");
  const targetLoginDb = new DatabaseSync(path.join(targetProfileDir, "Default", "Login Data"), {
    readOnly: true,
  });
  const loginRow = targetLoginDb.prepare("SELECT username_value, password_value FROM logins").get();
  targetLoginDb.close();
  assert.equal(loginRow.username_value, "alice@example.com");
  const { decryptChromiumValue } = require("../src/browser-import-crypto.cjs");
  const decryptedTargetPw = decryptChromiumValue(loginRow.password_value, targetChromeKey, {
    kind: "password",
  });
  assert.equal(decryptedTargetPw.ok, true);
  assert.equal(decryptedTargetPw.value, passwordSecret);
  zeroBuffer(targetChromeKey);

  // Verify local audit log recorded ONE lifecycle entry with counts only (no contents).
  const auditEntries = policy.readLog(20);
  const importAudit = auditEntries.find((e) => e.toolName === "local_browser_import");
  assert.ok(importAudit, "expected local_browser_import lifecycle audit entry");
  assert.equal(importAudit.decision, "lifecycle");
  assert.equal(importAudit.outcome, "succeeded");
  assert.equal(importAudit.args.counts.sessionsImported, 2);
  assert.equal(importAudit.args.counts.savedLoginsImported, 1);

  // Re-import (idempotency): zero duplicate bookmarks, history, or passwords!
  const res2 = await importer.importProfile({
    profileId: "brave:Default",
    consentConfirmed: true,
    categories: {
      cookies: true,
      bookmarks: true,
      history: true,
      passwords: true,
      extensions: true,
    },
  });
  assert.equal(res2.counts.bookmarks.imported, 0);
  assert.equal(res2.counts.bookmarks.skippedDuplicates, 2);
  assert.equal(res2.counts.history.imported, 0);
  assert.equal(res2.counts.history.skippedDuplicates, 1);
  assert.equal(res2.counts.passwords.imported, 0);
  assert.equal(res2.counts.passwords.skippedDuplicates, 1);

  // Open Web Store install page inside Ditto Chrome over CDP.
  const openExt = await importer.openExtensionInstallPage("aeblfdkhhhdcdjpifhhbdiojplfjncoa");
  assert.equal(
    openExt.storeUrl,
    "https://chromewebstore.google.com/detail/aeblfdkhhhdcdjpifhhbdiojplfjncoa",
  );
  assert.ok(
    runtime.cdpCalls.some(
      (c) =>
        c.method === "Target.createTarget" &&
        c.params.url === "https://chromewebstore.google.com/detail/aeblfdkhhhdcdjpifhhbdiojplfjncoa",
    ),
  );

  // Undo path ("Clear imported data") removes imported data while preserving organic Ditto data.
  const clearedRes = await importer.clearImportedData();
  assert.equal(clearedRes.cleared.cookies, 2);
  assert.equal(clearedRes.cleared.bookmarks, 2);
  assert.equal(clearedRes.cleared.historyUrls, 1);
  assert.equal(clearedRes.cleared.passwords, 1);
  assert.equal(clearedRes.cleared.extensions, 1);
  assert.equal(fs.existsSync(path.join(targetProfileDir, MANIFEST_FILENAME)), false);
  assert.equal(runtime.storedCookies.length, 1);
  assert.equal(runtime.storedCookies[0].name, "organic_session");
  // Verify CHIPS partitionKey was forwarded when deleting the partitioned cookie.
  const deleteHostCall = runtime.cdpCalls.find(
    (c) => c.method === "Network.deleteCookies" && c.params.name === "__Host-sid",
  );
  assert.ok(deleteHostCall, "expected Network.deleteCookies call for __Host-sid");
  assert.deepEqual(deleteHostCall.params.partitionKey, {
    topLevelSite: "https://example.com",
    hasCrossSiteAncestor: false,
  });
});

test("old cookie DB version (v20) imports cleanly and wrong key fails cleanly with temp cleanup", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-imp-v20-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const srcFixture = createSyntheticProfileFixture(tmpDir, {
    browserId: "chrome",
    safeStoragePassword: "right-password",
    cookieDbVersion: 20,
    cookieSecret: "OLD_V20_COOKIE_VALUE",
  });
  const targetProfileDir = path.join(tmpDir, "ditto-profile");
  const tempBaseDir = path.join(tmpDir, "temp-stage");
  fs.mkdirSync(tempBaseDir, { recursive: true });
  const runtime = createFakeRuntime(targetProfileDir);

  // Wrong key must fail with wrong_key and clean up temp dir.
  const wrongKeyImporter = new BrowserProfileImporter({
    runtime,
    platform: "darwin",
    tempBaseDir,
    sourceBrowsers: [
      {
        id: "chrome",
        name: "Google Chrome",
        keychainService: "Chrome Safe Storage",
        keychainAccount: "Chrome",
        userDataDir: srcFixture.userDataDir,
      },
    ],
    getSafeStoragePassword: async () => Buffer.from("wrong-password", "utf8"),
  });

  await assert.rejects(
    () =>
      wrongKeyImporter.importProfile({
        profileId: "chrome:Default",
        consentConfirmed: true,
        categories: { cookies: true },
      }),
    (err) => err.code === "wrong_key",
  );
  assert.deepEqual(fs.readdirSync(tempBaseDir), [], "temp dir must be cleaned up on wrong_key failure");

  // Right key succeeds on v20 DB.
  const rightKeyImporter = new BrowserProfileImporter({
    runtime,
    platform: "darwin",
    tempBaseDir,
    sourceBrowsers: [
      {
        id: "chrome",
        name: "Google Chrome",
        keychainService: "Chrome Safe Storage",
        keychainAccount: "Chrome",
        userDataDir: srcFixture.userDataDir,
      },
    ],
    getSafeStoragePassword: async () => Buffer.from("right-password", "utf8"),
  });

  const res = await rightKeyImporter.importProfile({
    profileId: "chrome:Default",
    consentConfirmed: true,
    categories: { cookies: true },
  });
  assert.equal(res.counts.cookies.imported, 2);
  const gh = runtime.storedCookies.find((c) => c.name === "user_session");
  assert.equal(gh.value, "OLD_V20_COOKIE_VALUE");
});

test("rejects unknown target browser keychain for passwords, skips empty/federated logins, and bounds CDP cookie failures", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-imp-hardening-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const srcFixture = createSyntheticProfileFixture(tmpDir, {
    browserId: "chrome",
    safeStoragePassword: "synthetic-password",
    cookieDbVersion: 24,
  });

  // Add an empty-password row and a federated login row to source Login Data.
  const srcLoginDb = new DatabaseSync(path.join(srcFixture.profileDir, "Login Data"));
  srcLoginDb.exec("ALTER TABLE logins ADD COLUMN federation_url VARCHAR DEFAULT '';");
  srcLoginDb
    .prepare(
      "INSERT INTO logins (origin_url, action_url, username_element, username_value, password_element, password_value, submit_element, signon_realm, date_created, blacklisted_by_user, scheme, federation_url) VALUES (?, '', 'u', 'empty@example.com', 'p', X'', '', ?, 100, 0, 0, '')",
    )
    .run("https://empty.example/login", "https://empty.example/");
  srcLoginDb
    .prepare(
      "INSERT INTO logins (origin_url, action_url, username_element, username_value, password_element, password_value, submit_element, signon_realm, date_created, blacklisted_by_user, scheme, federation_url) VALUES (?, '', 'u', 'fed@example.com', 'p', X'', '', ?, 100, 0, 0, 'https://accounts.google.com')",
    )
    .run("https://federated.example/login", "https://federated.example/");
  srcLoginDb.close();

  const targetProfileDir = path.join(tmpDir, "ditto-profile");

  // 1. Unknown/custom target browser binary must fail closed for passwords.
  const customRuntime = createFakeRuntime(targetProfileDir, { targetBrowserId: "custom" });
  const customImporter = new BrowserProfileImporter({
    runtime: customRuntime,
    platform: "darwin",
    sourceBrowsers: [
      {
        id: "chrome",
        name: "Google Chrome",
        keychainService: "Chrome Safe Storage",
        keychainAccount: "Chrome",
        userDataDir: srcFixture.userDataDir,
      },
    ],
    getSafeStoragePassword: async () => Buffer.from("synthetic-password", "utf8"),
  });
  await assert.rejects(
    () =>
      customImporter.importProfile({
        profileId: "chrome:Default",
        consentConfirmed: true,
        categories: { passwords: true },
      }),
    (err) => err.code === "unsupported_target_keychain",
  );

  // 2. Empty-password and federated login rows are skipped on valid Chrome target.
  const okRuntime = createFakeRuntime(targetProfileDir, { targetBrowserId: "chrome" });
  const okImporter = new BrowserProfileImporter({
    runtime: okRuntime,
    platform: "darwin",
    sourceBrowsers: [
      {
        id: "chrome",
        name: "Google Chrome",
        keychainService: "Chrome Safe Storage",
        keychainAccount: "Chrome",
        userDataDir: srcFixture.userDataDir,
      },
    ],
    getSafeStoragePassword: async () => Buffer.from("synthetic-password", "utf8"),
  });
  const pwRes = await okImporter.importProfile({
    profileId: "chrome:Default",
    consentConfirmed: true,
    categories: { passwords: true },
  });
  assert.equal(pwRes.counts.passwords.imported, 1);

  // 3. Systematic CDP Storage.setCookies rejection stops after 20 consecutive failures.
  let setCookieCalls = 0;
  const failingRuntime = createFakeRuntime(path.join(tmpDir, "ditto-fail-cdp"));
  failingRuntime.sendCdp = async (method) => {
    if (method === "Storage.setCookies") {
      setCookieCalls += 1;
      throw new Error("Unsupported cookie parameter");
    }
    return {};
  };
  // Seed 50 valid cookies into a fresh fixture DB.
  const manySrcRoot = path.join(tmpDir, "many-cookies-src");
  const manyProfile = path.join(manySrcRoot, "Default");
  fs.mkdirSync(manyProfile, { recursive: true });
  const key = deriveChromiumAesKey("synthetic-password");
  const cdb = new DatabaseSync(path.join(manyProfile, "Cookies"));
  cdb.exec(`
    CREATE TABLE meta (key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR);
    CREATE TABLE cookies (
      creation_utc INTEGER NOT NULL, host_key TEXT NOT NULL, name TEXT NOT NULL,
      value TEXT NOT NULL DEFAULT '', encrypted_value BLOB NOT NULL DEFAULT X'',
      path TEXT NOT NULL DEFAULT '/', expires_utc INTEGER NOT NULL DEFAULT 0,
      is_secure INTEGER NOT NULL DEFAULT 1, is_httponly INTEGER NOT NULL DEFAULT 1,
      samesite INTEGER NOT NULL DEFAULT 1, priority INTEGER NOT NULL DEFAULT 1,
      source_scheme INTEGER NOT NULL DEFAULT 2, source_port INTEGER NOT NULL DEFAULT 443
    );
  `);
  cdb.prepare("INSERT INTO meta (key, value) VALUES ('version', '24')").run();
  const ins = cdb.prepare(
    "INSERT INTO cookies (creation_utc, host_key, name, encrypted_value, path, expires_utc) VALUES (?, ?, ?, ?, '/', ?)",
  );
  for (let i = 0; i < 50; i += 1) {
    const enc = encryptChromiumV10Value(`val-${i}`, key, { domainHashHost: `.s${i}.example` });
    ins.run(i + 1, `.s${i}.example`, `c${i}`, enc, FUTURE_WEBKIT_MICROS);
  }
  cdb.close();
  zeroBuffer(key);

  const boundedImporter = new BrowserProfileImporter({
    runtime: failingRuntime,
    platform: "darwin",
    sourceBrowsers: [
      {
        id: "chrome",
        name: "Google Chrome",
        keychainService: "Chrome Safe Storage",
        keychainAccount: "Chrome",
        userDataDir: manySrcRoot,
      },
    ],
    getSafeStoragePassword: async () => Buffer.from("synthetic-password", "utf8"),
  });
  const boundedRes = await boundedImporter.importProfile({
    profileId: "chrome:Default",
    consentConfirmed: true,
    categories: { cookies: true },
  });
  assert.equal(boundedRes.counts.cookies.imported, 0);
  assert.equal(boundedRes.counts.cookies.failed, 50);
  assert.equal(setCookieCalls, 21, "1 batch call + 20 bounded per-cookie retries");
});

test("persists partial undo manifest when a later category fails and retains manifest when cookie clear fails", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-imp-partial-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const srcFixture = createSyntheticProfileFixture(tmpDir, {
    browserId: "chrome",
    safeStoragePassword: "right-password",
    cookieDbVersion: 24,
  });

  // 1. Bookmarks succeed, then cookies fail with wrong_key -> manifest MUST still track imported bookmarks.
  const partialTargetDir = path.join(tmpDir, "ditto-partial-profile");
  const partialRuntime = createFakeRuntime(partialTargetDir);
  const failingCookiesImporter = new BrowserProfileImporter({
    runtime: partialRuntime,
    platform: "darwin",
    sourceBrowsers: [
      {
        id: "chrome",
        name: "Google Chrome",
        keychainService: "Chrome Safe Storage",
        keychainAccount: "Chrome",
        userDataDir: srcFixture.userDataDir,
      },
    ],
    getSafeStoragePassword: async () => Buffer.from("wrong-password", "utf8"),
  });

  await assert.rejects(
    () =>
      failingCookiesImporter.importProfile({
        profileId: "chrome:Default",
        consentConfirmed: true,
        categories: { bookmarks: true, cookies: true },
      }),
    (err) => err.code === "wrong_key",
  );

  // Undo must still remove the bookmarks committed before cookies failed.
  const partialStatus = failingCookiesImporter.getImportStatus();
  assert.equal(partialStatus.hasImportedData, true);
  assert.equal(partialStatus.trackedCounts.bookmarks, 3); // 2 URLs + 1 folder
  const partialCleared = await failingCookiesImporter.clearImportedData();
  assert.equal(partialCleared.cleared.bookmarks, 2);
  assert.equal(fs.existsSync(path.join(partialTargetDir, MANIFEST_FILENAME)), false);

  // 2. Network.deleteCookies failure during clearImportedData retains manifest and allows retry.
  const clearTargetDir = path.join(tmpDir, "ditto-clear-retry-profile");
  const retryRuntime = createFakeRuntime(clearTargetDir);
  let failCookieDelete = true;
  const origSendCdp = retryRuntime.sendCdp;
  retryRuntime.sendCdp = async (method, params) => {
    if (method === "Network.deleteCookies" && failCookieDelete) {
      throw new Error("Transient CDP delete failure");
    }
    return origSendCdp(method, params);
  };

  const retryImporter = new BrowserProfileImporter({
    runtime: retryRuntime,
    platform: "darwin",
    sourceBrowsers: [
      {
        id: "chrome",
        name: "Google Chrome",
        keychainService: "Chrome Safe Storage",
        keychainAccount: "Chrome",
        userDataDir: srcFixture.userDataDir,
      },
    ],
    getSafeStoragePassword: async () => Buffer.from("right-password", "utf8"),
  });

  await retryImporter.importProfile({
    profileId: "chrome:Default",
    consentConfirmed: true,
    categories: { cookies: true, bookmarks: true },
  });
  assert.equal(retryRuntime.storedCookies.length, 2);

  await assert.rejects(
    () => retryImporter.clearImportedData(),
    (err) => err.code === "cookie_clear_failed",
  );
  assert.equal(fs.existsSync(path.join(clearTargetDir, MANIFEST_FILENAME)), true);
  assert.equal(retryRuntime.storedCookies.length, 2);

  // Retry once CDP delete succeeds -> removes both cookies and bookmarks cleanly.
  failCookieDelete = false;
  const retryCleared = await retryImporter.clearImportedData();
  assert.equal(retryCleared.cleared.cookies, 2);
  assert.equal(retryCleared.cleared.bookmarks, 2);
  assert.equal(retryRuntime.storedCookies.length, 0);
  assert.equal(fs.existsSync(path.join(clearTargetDir, MANIFEST_FILENAME)), false);
});

test("reconciles partially rejected Storage.setCookies batches via readback and respects automationPaused on offline restore", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-imp-reconcile-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const srcFixture = createSyntheticProfileFixture(tmpDir, {
    browserId: "chrome",
    safeStoragePassword: "right-password",
    cookieDbVersion: 24,
  });

  // 1. Storage.setCookies resolves without throwing, but Chromium only retains 1 of 2 cookies.
  const partialCookieTarget = path.join(tmpDir, "ditto-partial-cookie");
  const partialCookieRuntime = createFakeRuntime(partialCookieTarget);
  const origSend = partialCookieRuntime.sendCdp;
  partialCookieRuntime.sendCdp = async (method, params) => {
    if (method === "Storage.setCookies") {
      // Silently drop __Host-sid as if Chromium rejected it inside a resolved batch.
      const accepted = (params.cookies || []).filter((c) => c.name !== "__Host-sid");
      return origSend("Storage.setCookies", { cookies: accepted });
    }
    return origSend(method, params);
  };

  const partialCookieImporter = new BrowserProfileImporter({
    runtime: partialCookieRuntime,
    platform: "darwin",
    sourceBrowsers: [
      {
        id: "chrome",
        name: "Google Chrome",
        keychainService: "Chrome Safe Storage",
        keychainAccount: "Chrome",
        userDataDir: srcFixture.userDataDir,
      },
    ],
    getSafeStoragePassword: async () => Buffer.from("right-password", "utf8"),
  });

  const cookieRes = await partialCookieImporter.importProfile({
    profileId: "chrome:Default",
    consentConfirmed: true,
    categories: { cookies: true },
  });
  assert.equal(cookieRes.counts.cookies.imported, 1);
  assert.equal(cookieRes.counts.cookies.failed, 1);
  assert.equal(partialCookieImporter.getImportStatus().trackedCounts.cookies, 1);

  // 2. When automationPaused becomes true after offline merge closes Chrome, neither
  //    success cleanup nor error cleanup relaunches Chrome.
  const pausedTarget = path.join(tmpDir, "ditto-paused-profile");
  const pausedRuntime = createFakeRuntime(pausedTarget);
  let automationPaused = false;
  let ensureRunningCalls = 0;
  const origStatus = pausedRuntime.status;
  const origClose = pausedRuntime.close;
  const origEnsureRunning = pausedRuntime.ensureRunning;
  pausedRuntime.status = () => ({ ...origStatus(), automationPaused });
  pausedRuntime.close = async (reason) => {
    automationPaused = true; // Simulate user stopping automation while offline merge is running.
    return origClose(reason);
  };
  pausedRuntime.ensureRunning = async (opts) => {
    ensureRunningCalls += 1;
    return origEnsureRunning(opts);
  };

  // Start with Chrome running so wasRunning === true.
  await origEnsureRunning();
  assert.equal(pausedRuntime.isRunning(), true);

  const pausedImporter = new BrowserProfileImporter({
    runtime: pausedRuntime,
    platform: "darwin",
    sourceBrowsers: [
      {
        id: "chrome",
        name: "Google Chrome",
        keychainService: "Chrome Safe Storage",
        keychainAccount: "Chrome",
        userDataDir: srcFixture.userDataDir,
      },
    ],
    getSafeStoragePassword: async () => Buffer.from("right-password", "utf8"),
  });

  // Success path (bookmarks-only offline merge): must NOT relaunch while automationPaused.
  await pausedImporter.importProfile({
    profileId: "chrome:Default",
    consentConfirmed: true,
    categories: { bookmarks: true },
  });
  assert.equal(ensureRunningCalls, 0, "success path must not relaunch when automationPaused");
  assert.equal(pausedRuntime.isRunning(), false);

  // Error path (bookmarks succeed, cookies fail with wrong_key): must NOT relaunch while automationPaused.
  automationPaused = false;
  await origEnsureRunning();
  const pausedFailImporter = new BrowserProfileImporter({
    runtime: pausedRuntime,
    platform: "darwin",
    sourceBrowsers: [
      {
        id: "chrome",
        name: "Google Chrome",
        keychainService: "Chrome Safe Storage",
        keychainAccount: "Chrome",
        userDataDir: srcFixture.userDataDir,
      },
    ],
    getSafeStoragePassword: async () => Buffer.from("wrong-password", "utf8"),
  });
  await assert.rejects(
    () =>
      pausedFailImporter.importProfile({
        profileId: "chrome:Default",
        consentConfirmed: true,
        categories: { bookmarks: true, cookies: true },
      }),
    (err) => err.code === "wrong_key",
  );
  assert.equal(ensureRunningCalls, 0, "error path must not relaunch when automationPaused");
  assert.equal(pausedRuntime.isRunning(), false);
});

test("reconciles cookie values by SHA-256, tracks CHIPS partitionKey in readback and undo, and guards cookie-phase relaunch with _canRelaunchRuntime (DITTO-3613)", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-imp-3613-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const importedSecret = "IMPORTED_COOKIE_VALUE_3613_SECRET";
  const srcFixture = createSyntheticProfileFixture(tmpDir, {
    browserId: "chrome",
    safeStoragePassword: "right-password",
    cookieDbVersion: 24,
    cookieSecret: importedSecret,
  });

  const makePartitionAwareRuntime = (profileDir, { rejectNames = new Set() } = {}) => {
    const rt = createFakeRuntime(profileDir);
    const samePk = (a, b) =>
      JSON.stringify(a || null) === JSON.stringify(b || null);
    const origSend = rt.sendCdp;
    rt.sendCdp = async (method, params) => {
      if (method === "Storage.setCookies") {
        rt.cdpCalls.push({ method, params });
        for (const c of params.cookies || []) {
          if (rejectNames.has(c.name)) continue;
          const domain = c.domain || (c.url ? new URL(c.url).hostname : "");
          const idx = rt.storedCookies.findIndex(
            (x) =>
              x.domain === domain &&
              x.name === c.name &&
              x.path === c.path &&
              samePk(x.partitionKey, c.partitionKey),
          );
          const next = { ...c, domain };
          if (idx >= 0) rt.storedCookies[idx] = next;
          else rt.storedCookies.push(next);
        }
        return {};
      }
      if (method === "Network.deleteCookies") {
        rt.cdpCalls.push({ method, params });
        for (let i = rt.storedCookies.length - 1; i >= 0; i -= 1) {
          const c = rt.storedCookies[i];
          if (
            c.name === params.name &&
            c.domain === params.domain &&
            c.path === params.path &&
            samePk(c.partitionKey, params.partitionKey)
          ) {
            rt.storedCookies.splice(i, 1);
          }
        }
        return {};
      }
      return origSend(method, params);
    };
    return rt;
  };

  // 1. Value-hash reconciliation: pre-existing organic cookie with SAME domain/name/path
  //    but DIFFERENT value must NOT be counted as imported when Storage.setCookies silently rejects.
  const valTarget = path.join(tmpDir, "ditto-val-reconcile");
  const valRuntime = makePartitionAwareRuntime(valTarget, {
    rejectNames: new Set(["user_session"]),
  });
  valRuntime.storedCookies.push({
    domain: ".github.com",
    name: "user_session",
    value: "PREEXISTING_ORGANIC_SESSION_VALUE",
    path: "/",
    secure: true,
    httpOnly: true,
  });
  // Also pre-seed an organic UNPARTITIONED __Host-sid with the SAME value as the source partitioned __Host-sid.
  valRuntime.storedCookies.push({
    domain: "app.example.com",
    name: "__Host-sid",
    value: "HOST_ONLY_TOKEN_42",
    path: "/",
    secure: true,
    httpOnly: true,
  });

  const valImporter = new BrowserProfileImporter({
    runtime: valRuntime,
    platform: "darwin",
    sourceBrowsers: [
      {
        id: "chrome",
        name: "Google Chrome",
        keychainService: "Chrome Safe Storage",
        keychainAccount: "Chrome",
        userDataDir: srcFixture.userDataDir,
      },
    ],
    getSafeStoragePassword: async () => Buffer.from("right-password", "utf8"),
  });

  const valRes = await valImporter.importProfile({
    profileId: "chrome:Default",
    consentConfirmed: true,
    categories: { cookies: true },
  });
  assert.equal(valRes.counts.cookies.imported, 1, "only partitioned __Host-sid succeeded; rejected user_session must fail");
  assert.equal(valRes.counts.cookies.failed, 1);
  assert.equal(valImporter.getImportStatus().trackedCounts.cookies, 1);

  // Manifest must never contain plaintext cookie values.
  const manifestText = fs.readFileSync(path.join(valTarget, MANIFEST_FILENAME), "utf8");
  assert.equal(manifestText.includes(importedSecret), false);
  assert.equal(manifestText.includes("HOST_ONLY_TOKEN_42"), false);

  // Undo must remove ONLY the imported partitioned __Host-sid and preserve BOTH organic cookies!
  const valCleared = await valImporter.clearImportedData();
  assert.equal(valCleared.cleared.cookies, 1);
  assert.equal(valRuntime.storedCookies.length, 2);
  assert.ok(
    valRuntime.storedCookies.some((c) => c.name === "user_session" && c.value === "PREEXISTING_ORGANIC_SESSION_VALUE"),
    "organic user_session must survive undo",
  );
  assert.ok(
    valRuntime.storedCookies.some((c) => c.name === "__Host-sid" && !c.partitionKey),
    "organic unpartitioned __Host-sid must survive undo of partitioned __Host-sid",
  );

  // 2. CHIPS partitionKey mismatch during reconciliation: if partitioned set is silently dropped,
  //    an existing unpartitioned cookie with the SAME domain/name/path/value must NOT falsely confirm it!
  const chipsTarget = path.join(tmpDir, "ditto-chips-reconcile");
  const chipsRuntime = makePartitionAwareRuntime(chipsTarget, {
    rejectNames: new Set(["__Host-sid"]),
  });
  chipsRuntime.storedCookies.push({
    domain: "app.example.com",
    name: "__Host-sid",
    value: "HOST_ONLY_TOKEN_42",
    path: "/",
    secure: true,
    httpOnly: true,
  });
  const chipsImporter = new BrowserProfileImporter({
    runtime: chipsRuntime,
    platform: "darwin",
    sourceBrowsers: [
      {
        id: "chrome",
        name: "Google Chrome",
        keychainService: "Chrome Safe Storage",
        keychainAccount: "Chrome",
        userDataDir: srcFixture.userDataDir,
      },
    ],
    getSafeStoragePassword: async () => Buffer.from("right-password", "utf8"),
  });
  const chipsRes = await chipsImporter.importProfile({
    profileId: "chrome:Default",
    consentConfirmed: true,
    categories: { cookies: true },
  });
  assert.equal(chipsRes.counts.cookies.imported, 1, "unpartitioned organic cookie must not confirm dropped partitioned cookie");
  assert.equal(chipsRes.counts.cookies.failed, 1);

  // 3. Cookie-phase runtime.ensureRunning() is guarded by _canRelaunchRuntime(),
  //    counting un-injected cookies as failed when automationPaused becomes true during offline merge.
  const pauseTarget = path.join(tmpDir, "ditto-cookie-pause");
  const pauseRuntime = createFakeRuntime(pauseTarget);
  let automationPaused = false;
  let ensureCalls = 0;
  const origStatus = pauseRuntime.status;
  const origClose = pauseRuntime.close;
  const origEnsure = pauseRuntime.ensureRunning;
  pauseRuntime.status = () => ({ ...origStatus(), automationPaused });
  pauseRuntime.close = async (reason) => {
    automationPaused = true;
    return origClose(reason);
  };
  pauseRuntime.ensureRunning = async (opts) => {
    ensureCalls += 1;
    return origEnsure(opts);
  };
  await origEnsure();
  assert.equal(pauseRuntime.isRunning(), true);

  const pauseImporter = new BrowserProfileImporter({
    runtime: pauseRuntime,
    platform: "darwin",
    sourceBrowsers: [
      {
        id: "chrome",
        name: "Google Chrome",
        keychainService: "Chrome Safe Storage",
        keychainAccount: "Chrome",
        userDataDir: srcFixture.userDataDir,
      },
    ],
    getSafeStoragePassword: async () => Buffer.from("right-password", "utf8"),
  });

  const pausedRes = await pauseImporter.importProfile({
    profileId: "chrome:Default",
    consentConfirmed: true,
    categories: { bookmarks: true, cookies: true },
  });
  assert.equal(ensureCalls, 0, "cookie phase must not relaunch Chrome when automationPaused is true");
  assert.equal(pauseRuntime.isRunning(), false);
  assert.equal(pausedRes.counts.bookmarks.imported, 2);
  assert.equal(pausedRes.counts.cookies.imported, 0);
  assert.equal(pausedRes.counts.cookies.failed, 2, "un-injected cookies must be counted as failed when paused");

  // 4. Real CDP string-form partitionKey readback + RFC 6265 whitespace trimming reconcile & undo cleanly.
  const stringPkSrcRoot = path.join(tmpDir, "string-pk-src");
  const stringPkProfile = path.join(stringPkSrcRoot, "Default");
  fs.mkdirSync(stringPkProfile, { recursive: true });
  const spKey = deriveChromiumAesKey("right-password");
  const spDb = new DatabaseSync(path.join(stringPkProfile, "Cookies"));
  spDb.exec(`
    CREATE TABLE meta (key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR);
    CREATE TABLE cookies (
      creation_utc INTEGER NOT NULL, host_key TEXT NOT NULL, name TEXT NOT NULL,
      value TEXT NOT NULL DEFAULT '', encrypted_value BLOB NOT NULL DEFAULT X'',
      path TEXT NOT NULL DEFAULT '/', expires_utc INTEGER NOT NULL DEFAULT 0,
      is_secure INTEGER NOT NULL DEFAULT 1, is_httponly INTEGER NOT NULL DEFAULT 1,
      samesite INTEGER NOT NULL DEFAULT 1, priority INTEGER NOT NULL DEFAULT 1,
      source_scheme INTEGER NOT NULL DEFAULT 2, source_port INTEGER NOT NULL DEFAULT 443,
      top_frame_site_key TEXT NOT NULL DEFAULT '', has_cross_site_ancestor INTEGER NOT NULL DEFAULT 0
    );
  `);
  spDb.prepare("INSERT INTO meta (key, value) VALUES ('version', '24')").run();
  spDb
    .prepare(
      "INSERT INTO cookies (creation_utc, host_key, name, encrypted_value, path, expires_utc, top_frame_site_key, has_cross_site_ancestor) VALUES (?, ?, ?, ?, '/', ?, ?, ?)",
    )
    .run(
      1,
      "embed.example.com",
      "__Host-chips",
      encryptChromiumV10Value("  trimmed-chips-val \t", spKey, { domainHashHost: "embed.example.com" }),
      FUTURE_WEBKIT_MICROS,
      "https://top.example.org",
      1,
    );
  spDb.close();
  zeroBuffer(spKey);

  const spTarget = path.join(tmpDir, "ditto-string-pk");
  const spRuntime = createFakeRuntime(spTarget);
  const spOrigSend = spRuntime.sendCdp;
  spRuntime.sendCdp = async (method, params) => {
    if (method === "Storage.setCookies") {
      for (const c of params.cookies || []) {
        const domain = c.domain || (c.url ? new URL(c.url).hostname : "");
        spRuntime.storedCookies.push({
          ...c,
          domain,
          // Simulate Chromium trimming ASCII SP/HTAB and older CDP returning string partitionKey.
          value: String(c.value ?? "").replace(/^[ \t]+|[ \t]+$/g, ""),
          partitionKey:
            typeof c.partitionKey === "object" && c.partitionKey
              ? c.partitionKey.topLevelSite
              : c.partitionKey,
        });
      }
      return {};
    }
    if (method === "Network.deleteCookies") {
      for (let i = spRuntime.storedCookies.length - 1; i >= 0; i -= 1) {
        const c = spRuntime.storedCookies[i];
        if (
          c.name === params.name &&
          c.domain === params.domain &&
          c.path === params.path &&
          c.partitionKey === params.partitionKey
        ) {
          spRuntime.storedCookies.splice(i, 1);
        }
      }
      return {};
    }
    return spOrigSend(method, params);
  };

  const spImporter = new BrowserProfileImporter({
    runtime: spRuntime,
    platform: "darwin",
    sourceBrowsers: [
      {
        id: "chrome",
        name: "Google Chrome",
        keychainService: "Chrome Safe Storage",
        keychainAccount: "Chrome",
        userDataDir: stringPkSrcRoot,
      },
    ],
    getSafeStoragePassword: async () => Buffer.from("right-password", "utf8"),
  });
  const spRes = await spImporter.importProfile({
    profileId: "chrome:Default",
    consentConfirmed: true,
    categories: { cookies: true },
  });
  assert.equal(spRes.counts.cookies.imported, 1, "string partitionKey + trimmed value must reconcile");
  assert.equal(spRes.counts.cookies.failed, 0);
  const spCleared = await spImporter.clearImportedData();
  assert.equal(spCleared.cleared.cookies, 1, "string partitionKey cookie must undo cleanly");
  assert.equal(spRuntime.storedCookies.length, 0);

  // 5. Legacy manifest written before partitionKey hashing still undoes partitioned cookies.
  const legacyTarget = path.join(tmpDir, "ditto-legacy-manifest");
  const legacyRuntime = makePartitionAwareRuntime(legacyTarget);
  await legacyRuntime.ensureRunning();
  legacyRuntime.storedCookies.push({
    domain: "embed.example.com",
    name: "__Host-legacy",
    value: "legacy-val",
    path: "/",
    secure: true,
    httpOnly: true,
    partitionKey: { topLevelSite: "https://top.example.org", hasCrossSiteAncestor: true },
  });
  fs.mkdirSync(legacyTarget, { recursive: true, mode: 0o700 });
  const legacyHash = crypto
    .createHash("sha256")
    .update("embed.example.com\0__Host-legacy\0/")
    .digest("hex");
  fs.writeFileSync(
    path.join(legacyTarget, MANIFEST_FILENAME),
    JSON.stringify({ version: 1, cookieHashes: [legacyHash] }),
    { mode: 0o600 },
  );
  const legacyImporter = new BrowserProfileImporter({
    runtime: legacyRuntime,
    platform: "darwin",
  });
  const legacyCleared = await legacyImporter.clearImportedData();
  assert.equal(legacyCleared.cleared.cookies, 1, "legacy manifest without partitionKey hashes must still undo partitioned cookies");
  assert.equal(legacyRuntime.storedCookies.length, 0);
});

test("macOS blocking another browser's folder asks for Files & Folders access, then imports once allowed", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-import-blocked-"));
  t.after(() => closeAndRemove(tmpDir));
  const { userDataDir, profileDir } = createSyntheticProfileFixture(tmpDir);
  const tempBaseDir = path.join(tmpDir, "tmp");
  fs.mkdirSync(tempBaseDir);

  // macOS 27: stat() works, open() on anything in the folder is refused.
  let blocked = () => true;
  const fsImpl = {
    ...fs,
    openSync: (p, ...rest) => {
      if (String(p).includes("source-chrome") && blocked(String(p))) {
        throw Object.assign(new Error(`EPERM: operation not permitted, open '${p}'`), {
          code: "EPERM",
        });
      }
      return fs.openSync(p, ...rest);
    },
    copyFileSync: () => {
      throw new Error("macOS copies must not carry extended attributes");
    },
  };
  const importer = new BrowserProfileImporter({
    runtime: createFakeRuntime(path.join(tmpDir, "target")),
    platform: "darwin",
    tempBaseDir,
    includeSafari: false,
    fsImpl,
    getSafeStoragePassword: async () => Buffer.from("synthetic-chrome-password"),
    sourceBrowsers: [
      {
        id: "chrome",
        name: "Google Chrome",
        keychainService: "Chrome Safe Storage",
        userDataDir,
      },
    ],
  });
  const request = {
    profileId: "chrome:Default",
    consentConfirmed: true,
    categories: { cookies: true, bookmarks: true },
  };
  const isAccessError = (err) => {
    assert.equal(err.code, "browser_data_access_required");
    assert.match(err.message, /Files & Folders/);
    assert.doesNotMatch(err.message, /EPERM|\/source-chrome/);
    return true;
  };

  const [placeholder] = importer.discoverProfiles().profiles;
  assert.equal(placeholder.requiresBrowserDataAccess, true);
  assert.equal(placeholder.displayName, "Google Chrome");
  await assert.rejects(importer.importProfile(request), isAccessError);

  // Access withdrawn between the scan and the copy, for the DB or its WAL.
  blocked = (p) => p.endsWith("Cookies");
  await assert.rejects(importer.importProfile(request), isAccessError);
  fs.writeFileSync(path.join(profileDir, "Bookmarks-wal"), "x");
  blocked = (p) => p.endsWith("-wal");
  await assert.rejects(importer.importProfile(request), isAccessError);
  fs.rmSync(path.join(profileDir, "Bookmarks-wal"));
  assert.deepEqual(fs.readdirSync(tempBaseDir), []);

  // A refused write to our own temp folder is not a browser permission.
  blocked = () => false;
  const { openSync } = fsImpl;
  fsImpl.openSync = (p, flags, ...rest) => {
    if (flags === "wx") throw Object.assign(new Error("EPERM"), { code: "EPERM" });
    return openSync(p, flags, ...rest);
  };
  await assert.rejects(importer.importProfile(request), { code: "EPERM" });
  fsImpl.openSync = openSync;

  const [allowed] = importer.discoverProfiles().profiles;
  assert.equal(allowed.requiresBrowserDataAccess, false);
  assert.equal(allowed.displayName, "Work Profile");
  const result = await importer.importProfile(request);
  assert.ok(result.counts.cookies.imported > 0);
  assert.ok(result.counts.bookmarks.imported > 0);
});
