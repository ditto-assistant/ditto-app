"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { discoverChromiumBrowsers } = require("../src/chromium-discovery.cjs");
const { SystemChromeCdpRuntime } = require("../src/browser-runtime.cjs");
const { LocalBrowserDriver } = require("../src/local-browser-driver.cjs");
const { ComputerLocalPolicy } = require("../src/computer-local-policy.cjs");
const {
  deriveChromiumAesKey,
  encryptChromiumV10Value,
  zeroBuffer,
} = require("../src/browser-import-crypto.cjs");
const { BrowserProfileImporter } = require("../src/browser-importer.cjs");

const discovery = discoverChromiumBrowsers();
const HAS_REAL_CHROME = Boolean(discovery.recommended?.binaryPath);
const CHROME_EPOCH_OFFSET_SECONDS = 11644473600;

test(
  "end-to-end import from synthetic Chromium profile into real Chrome over --remote-debugging-pipe",
  { skip: !HAS_REAL_CHROME && "No installed Chrome/Chromium binary found" },
  async (t) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-imp-real-chrome-"));
    t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

    // Local HTTP server that echoes the Cookie header sent by real Chrome.
    let lastReceivedCookieHeader = "";
    const srv = http.createServer((req, res) => {
      lastReceivedCookieHeader = String(req.headers.cookie || "");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        `<!doctype html><html><head><title>Cookie Check</title></head><body><pre id="cookie">${lastReceivedCookieHeader}</pre></body></html>`,
      );
    });
    srv.listen(0, "127.0.0.1");
    await once(srv, "listening");
    const port = srv.address().port;
    const baseUrl = `http://127.0.0.1:${port}/`;
    t.after(() => new Promise((r) => srv.close(r)));

    // Create a 100% synthetic source profile (never touches the user's real Chrome profile).
    const sourceRoot = path.join(tmpDir, "synthetic-chrome-source");
    const sourceProfileDir = path.join(sourceRoot, "Default");
    fs.mkdirSync(sourceProfileDir, { recursive: true });
    fs.writeFileSync(
      path.join(sourceRoot, "Local State"),
      JSON.stringify({
        profile: {
          info_cache: {
            Default: { name: "Synthetic QA", user_name: "qa@example.test" },
          },
        },
      }),
    );

    const syntheticPass = "synthetic-real-chrome-e2e-key";
    const key = deriveChromiumAesKey(syntheticPass);
    const cookieVal = "ditto_imported_e2e_session_token";
    const futureMicros = Math.floor(
      (Date.now() / 1000 + 86400 * 7 + CHROME_EPOCH_OFFSET_SECONDS) * 1_000_000,
    );

    // Chrome 130+ (v24) Cookies DB with a host-only 127.0.0.1 cookie + domain cookie.
    const cookiesDb = new DatabaseSync(path.join(sourceProfileDir, "Cookies"));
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
        source_scheme INTEGER NOT NULL DEFAULT 1,
        source_port INTEGER NOT NULL DEFAULT -1
      );
    `);
    cookiesDb.prepare("INSERT INTO meta (key, value) VALUES ('version', '24')").run();
    const encLocalCookie = encryptChromiumV10Value(cookieVal, key, {
      domainHashHost: "127.0.0.1",
    });
    const encGithubCookie = encryptChromiumV10Value("gh_e2e_tok", key, {
      domainHashHost: ".github.com",
    });
    cookiesDb
      .prepare(
        `INSERT INTO cookies (
          creation_utc, host_key, name, encrypted_value, path, expires_utc,
          is_secure, is_httponly, samesite, priority, source_scheme, source_port
        ) VALUES (?, ?, ?, ?, '/', ?, ?, ?, 1, 1, ?, ?)`,
      )
      .run(1, "127.0.0.1", "ditto_e2e", encLocalCookie, futureMicros, 0, 1, 1, port);
    cookiesDb
      .prepare(
        `INSERT INTO cookies (
          creation_utc, host_key, name, encrypted_value, path, expires_utc,
          is_secure, is_httponly, samesite, priority, source_scheme, source_port
        ) VALUES (?, ?, ?, ?, '/', ?, ?, ?, 1, 2, ?, ?)`,
      )
      .run(2, ".github.com", "gh_sess", encGithubCookie, futureMicros, 1, 1, 2, 443);
    cookiesDb.close();

    // Synthetic Bookmarks, History, Login Data, Preferences.
    fs.writeFileSync(
      path.join(sourceProfileDir, "Bookmarks"),
      JSON.stringify({
        roots: {
          bookmark_bar: {
            children: [
              {
                date_added: "13350000000000000",
                guid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                id: "10",
                name: "Ditto QA Bookmark",
                type: "url",
                url: "https://example.com/ditto-qa",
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

    const histDb = new DatabaseSync(path.join(sourceProfileDir, "History"));
    histDb.exec(`
      CREATE TABLE urls (id INTEGER PRIMARY KEY AUTOINCREMENT, url LONGVARCHAR, title LONGVARCHAR, visit_count INTEGER DEFAULT 1 NOT NULL, typed_count INTEGER DEFAULT 0 NOT NULL, last_visit_time INTEGER NOT NULL, hidden INTEGER DEFAULT 0 NOT NULL);
      CREATE TABLE visits (id INTEGER PRIMARY KEY AUTOINCREMENT, url INTEGER NOT NULL, visit_time INTEGER NOT NULL, transition INTEGER DEFAULT 0 NOT NULL, visit_duration INTEGER DEFAULT 0 NOT NULL);
    `);
    const u = histDb
      .prepare("INSERT INTO urls (url, title, visit_count, typed_count, last_visit_time, hidden) VALUES (?, ?, 2, 1, 13350000000000200, 0)")
      .run("https://example.com/history-item", "History Item");
    histDb
      .prepare("INSERT INTO visits (url, visit_time, transition, visit_duration) VALUES (?, 13350000000000200, 1, 1000)")
      .run(u.lastInsertRowid);
    histDb.close();

    const loginDb = new DatabaseSync(path.join(sourceProfileDir, "Login Data"));
    loginDb.exec(`
      CREATE TABLE logins (
        origin_url VARCHAR NOT NULL, action_url VARCHAR, username_element VARCHAR,
        username_value VARCHAR, password_element VARCHAR, password_value BLOB,
        submit_element VARCHAR, signon_realm VARCHAR NOT NULL, date_created INTEGER NOT NULL,
        blacklisted_by_user INTEGER NOT NULL, scheme INTEGER NOT NULL
      );
    `);
    const encPw = encryptChromiumV10Value("synthetic-e2e-pw-secret", key);
    loginDb
      .prepare(
        "INSERT INTO logins (origin_url, action_url, username_element, username_value, password_element, password_value, submit_element, signon_realm, date_created, blacklisted_by_user, scheme) VALUES (?, '', 'u', 'qa@example.test', 'p', ?, '', ?, 10, 0, 0)",
      )
      .run("https://example.com/login", encPw, "https://example.com/");
    loginDb.close();
    zeroBuffer(key);

    fs.writeFileSync(
      path.join(sourceProfileDir, "Preferences"),
      JSON.stringify({
        extensions: {
          settings: {
            cjpalhdlnbpafiamejdnhcphjbkeiagm: {
              from_webstore: true,
              location: 1,
              state: 1,
              manifest: {
                name: "uBlock Origin",
                version: "1.60.0",
                update_url: "https://clients2.google.com/service/update2/crx",
              },
            },
          },
        },
      }),
    );

    const dittoProfileDir = path.join(tmpDir, "ditto-browser-profile");
    const policy = new ComputerLocalPolicy({ userDataDir: path.join(tmpDir, "policy") });
    policy.setBrowserControlEnabled(true);
    const runtime = new SystemChromeCdpRuntime({
      profileDir: dittoProfileDir,
      readyTimeoutMs: 20_000,
    });
    t.after(() => runtime.close("e2e_cleanup"));

    const importer = new BrowserProfileImporter({
      runtime,
      localPolicy: policy,
      platform: "darwin",
      launchOptions: {
        headless: true,
        noSandbox: process.platform === "linux" && process.getuid?.() === 0,
      },
      sourceBrowsers: [
        {
          id: "chrome",
          name: "Google Chrome",
          keychainService: "Chrome Safe Storage",
          keychainAccount: "Chrome",
          userDataDir: sourceRoot,
        },
      ],
      getSafeStoragePassword: async () => Buffer.from(syntheticPass, "utf8"),
    });

    const result = await importer.importProfile({
      profileId: "chrome:Default",
      consentConfirmed: true,
      categories: {
        cookies: true,
        bookmarks: true,
        history: true,
        passwords: true,
        extensions: true,
      },
    });

    assert.equal(result.counts.cookies.imported, 2);
    assert.equal(result.counts.bookmarks.imported, 1);
    assert.equal(result.counts.history.imported, 1);
    assert.equal(result.counts.passwords.imported, 1);
    assert.equal(result.counts.extensions.found, 1);
    assert.equal(runtime.isRunning(), true);
    assert.equal(
      fs.existsSync(path.join(dittoProfileDir, "DevToolsActivePort")),
      false,
      "CDP pipe launch must never create a TCP DevToolsActivePort file",
    );

    // Navigate real Chrome over the CDP pipe to our local HTTP server and prove
    // Chrome sends the imported HttpOnly cookie in the real HTTP Cookie header!
    const driver = new LocalBrowserDriver({ runtime, localPolicy: policy });
    const navRes = await driver.call("computer_browser", { action: "open", url: baseUrl });
    assert.equal(navRes.isError, false, navRes.content?.[0]?.text);
    assert.match(
      lastReceivedCookieHeader,
      /ditto_e2e=ditto_imported_e2e_session_token/,
      `Expected real Chrome to send imported cookie; got Cookie header: "${lastReceivedCookieHeader}"`,
    );

    // Verify clearImportedData removes the imported cookie in real Chrome.
    const clearRes = await importer.clearImportedData();
    assert.equal(clearRes.cleared.cookies, 2);
    assert.equal(clearRes.cleared.bookmarks, 1);
    assert.equal(clearRes.cleared.historyUrls, 1);
    assert.equal(clearRes.cleared.passwords, 1);

    lastReceivedCookieHeader = "";
    const navAfterClear = await driver.call("computer_browser", { action: "open", url: baseUrl });
    assert.equal(navAfterClear.isError, false);
    assert.equal(
      lastReceivedCookieHeader.includes(cookieVal),
      false,
      `Imported cookie should be cleared after undo; got "${lastReceivedCookieHeader}"`,
    );
  },
);
