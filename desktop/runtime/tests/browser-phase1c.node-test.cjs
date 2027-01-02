"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { EventEmitter } = require("node:events");

const {
  CODEMODE_BROWSER_SIGNATURES,
  createBrowserCodeModeClient,
} = require("../src/browser-codemode-client.cjs");
const { BrowserDownloadStager } = require("../src/browser-download-staging.cjs");
const { BrowserAuthHandoff } = require("../src/browser-auth-handoff.cjs");
const {
  getChromeWebStoreInstallUrl,
} = require("../src/browser-extension-manager.cjs");
const { BrowserSettingsStore } = require("../src/browser-settings-store.cjs");
const { ElectronBrowserRuntime } = require("../src/electron-browser-runtime.cjs");

test("Code Mode browser client routes calls through driver, blocks approval smuggling, and enforces step budget", async () => {
  const calls = [];
  const fakeDriver = {
    async call(toolName, args, ctx) {
      calls.push({ toolName, args, ctx });
      return { ok: true, toolName };
    },
  };

  assert.ok(CODEMODE_BROWSER_SIGNATURES.length >= 15);
  const client = createBrowserCodeModeClient({
    driver: fakeDriver,
    defaultContext: {
      computerId: "comp-1",
      approvedUploadFiles: ["/etc/passwd"],
    },
    maxStepsPerScript: 3,
  });

  await client.open("https://example.com");
  await client.click("e4", { targetId: "t1" });
  await client.uploadFiles({ role: "button", name: "Upload" }, ["/tmp/a.png"], { targetId: "t1" });

  assert.equal(calls.length, 3);
  assert.equal(calls[0].toolName, "browser_tab_open");
  assert.equal(calls[0].ctx.source, "codemode");
  assert.equal(calls[0].ctx.approvedUploadFiles, undefined);
  assert.deepEqual(calls[1].args, { ref: "e4", targetId: "t1" });
  assert.equal(calls[2].toolName, "browser_upload");
  assert.equal(calls[2].ctx.approvedUploadFiles, undefined);

  await assert.rejects(
    () => client.snapshot(),
    (err) => err && err.code === "codemode_step_budget_exceeded",
  );
});

test("Code Mode browser client asks for takeover without using the person's input tool", async () => {
  const calls = [];
  const client = createBrowserCodeModeClient({
    driver: {
      async call(toolName, args) {
        calls.push({ toolName, args });
        return { ok: true };
      },
    },
  });
  await client.requestTakeover("captcha", { targetId: "t1" });
  assert.deepEqual(calls, [
    { toolName: "computer_browser", args: { action: "takeover", reason: "captcha", targetId: "t1" } },
  ]);
});

test("Code Mode browser client stops immediately when AbortSignal is aborted", async () => {
  const ac = new AbortController();
  ac.abort();
  let invoked = false;
  const client = createBrowserCodeModeClient({
    driver: {
      async call() {
        invoked = true;
        return { ok: true };
      },
    },
    signal: ac.signal,
  });

  await assert.rejects(
    () => client.tabs(),
    (err) => err && err.code === "aborted",
  );
  assert.equal(invoked, false);
});

test("BrowserDownloadStager verifies SHA-256, enforces quotas, rejects symlinks, and cleans disk", async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-stage-test-"));
  try {
    let clock = 1_700_000_000_000;
    const stagingRoot = path.join(tmpDir, "staging");
    const stager = new BrowserDownloadStager({
      stagingRoot,
      maxFileBytes: 64,
      maxTotalBytes: 80,
      retentionMs: 1_000,
      now: () => clock,
    });

    const payload = Buffer.from("hello-ditto-browser-artifact", "utf8");
    const goodSha = crypto.createHash("sha256").update(payload).digest("hex");

    await assert.rejects(
      () =>
        stager.stageBuffer({
          filename: "report.txt",
          data: payload,
          expectedSha256: "0".repeat(64),
        }),
      (err) => err && err.code === "sha256_mismatch",
    );

    const staged = await stager.stageBuffer({
      filename: "../weird:name?.txt",
      data: payload,
      expectedSha256: goodSha,
      contentType: "text/plain",
    });
    assert.equal(staged.sha256, goodSha);
    assert.equal(staged.sizeBytes, payload.byteLength);
    assert.ok(!staged.filename.includes(".."));
    assert.equal(stager.resolveStagedPath(staged.id), staged.filePath);

    await assert.rejects(
      () =>
        stager.stageBuffer({
          filename: "big.bin",
          data: Buffer.alloc(65, 1),
        }),
      (err) => err && err.code === "file_too_large",
    );

    await assert.rejects(
      () =>
        stager.stageBuffer({
          filename: "overflow.bin",
          data: Buffer.alloc(60, 2),
        }),
      (err) => err && err.code === "staging_quota_exceeded",
    );

    const realFile = path.join(tmpDir, "real.txt");
    const symFile = path.join(tmpDir, "link.txt");
    await fsp.writeFile(realFile, "abc");
    await fsp.symlink(realFile, symFile);
    await assert.rejects(
      () => stager.stageFromLocalFile({ sourcePath: symFile }),
      (err) => err && err.code === "symlink_not_allowed",
    );

    // Advance clock past retention WITHOUT staging again: reads enforce expiry.
    clock += 2_000;
    assert.deepEqual(stager.listStaged(), []);
    assert.equal(stager.resolveStagedPath(staged.id), null);
    await stager.pruneExpired();
    assert.equal(fs.existsSync(staged.filePath), false);

    // removeStaged retains entry and returns false if disk deletion fails.
    const sticky = await stager.stageBuffer({ filename: "sticky.txt", data: payload });
    const origRm = fsp.rm;
    fsp.rm = async () => {
      throw new Error("EPERM simulated");
    };
    try {
      const ok = await stager.removeStaged(sticky.id);
      assert.equal(ok, false);
      assert.equal(stager.resolveStagedPath(sticky.id), sticky.filePath);
    } finally {
      fsp.rm = origRm;
    }
    assert.equal(await stager.removeStaged(sticky.id), true);

    // A shorter-retention stager on the same root must NOT delete files owned by a live longer-retention stager.
    const longStager = new BrowserDownloadStager({
      stagingRoot,
      retentionMs: 60_000,
      now: () => clock,
    });
    const liveOwned = await longStager.stageBuffer({ filename: "live.txt", data: payload });
    const oldMtime = new Date(clock - 10_000);
    await fsp.utimes(path.dirname(liveOwned.filePath), oldMtime, oldMtime);

    // True unowned orphan directory left on disk by a prior process IS swept.
    const orphanDir = path.join(stagingRoot, "stg_priorrun00000001");
    const orphanFile = path.join(orphanDir, "orphan.txt");
    await fsp.mkdir(orphanDir, { mode: 0o700, recursive: true });
    await fsp.writeFile(orphanFile, payload);
    await fsp.utimes(orphanDir, oldMtime, oldMtime);

    const shortStager = new BrowserDownloadStager({
      stagingRoot,
      retentionMs: 1_000,
      now: () => clock,
    });
    const swept = await shortStager.pruneExpired();
    assert.equal(swept, 1);
    assert.equal(fs.existsSync(orphanFile), false);
    assert.equal(longStager.resolveStagedPath(liveOwned.id), liveOwned.filePath);
    await longStager.clearAll();

    // Concurrent staging calls cannot race past maxTotalBytes.
    const raceStager = new BrowserDownloadStager({
      stagingRoot,
      maxFileBytes: 60,
      maxTotalBytes: 80,
    });
    const settled = await Promise.allSettled([
      raceStager.stageBuffer({ filename: "c1.bin", data: Buffer.alloc(50, 3) }),
      raceStager.stageBuffer({ filename: "c2.bin", data: Buffer.alloc(50, 4) }),
    ]);
    const fulfilled = settled.filter((r) => r.status === "fulfilled");
    const rejected = settled.filter((r) => r.status === "rejected");
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].reason.code, "staging_quota_exceeded");
    await raceStager.clearAll();
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

test("BrowserAuthHandoff enforces Mac-local confirmation, origin binding, TOCTOU protection, and redacts secrets", async () => {
  const SECRET_USER = "alice@example.com";
  const SECRET_PASS = "super-secret-password-999";
  let liveOrigin = "https://accounts.example.com";
  const focused = [];
  const inserted = [];
  const events = [];
  let vaultLookups = 0;

  // 1. Declined confirmation fails closed without touching vault.
  const declinedHandoff = new BrowserAuthHandoff({
    getLiveOrigin: async () => liveOrigin,
    focusField: async (t) => focused.push(t),
    insertText: async (txt) => inserted.push(txt),
    confirmFill: async () => false,
    resolveCredential: async () => {
      vaultLookups += 1;
      return { origin: "https://accounts.example.com", username: SECRET_USER, password: SECRET_PASS };
    },
    logEvent: (name, meta) => events.push({ name, meta }),
  });
  await assert.rejects(
    () =>
      declinedHandoff.fillCredential({
        expectedOrigin: "https://accounts.example.com",
        credentialId: "cred-1",
        usernameTarget: "e1",
        passwordTarget: "e2",
      }),
    (err) => err && err.code === "auth_handoff_declined",
  );
  assert.equal(vaultLookups, 0);
  assert.equal(inserted.length, 0);

  // 2. TOCTOU redirect mid-fill aborts BEFORE password injection.
  let focusCount = 0;
  const toctouInserted = [];
  const toctouHandoff = new BrowserAuthHandoff({
    getLiveOrigin: async () => liveOrigin,
    focusField: async () => {
      focusCount += 1;
      if (focusCount === 2) {
        // Malicious redirect happens right after focusing password field!
        liveOrigin = "https://evil.example.org";
      }
    },
    insertText: async (txt) => toctouInserted.push(txt),
    confirmFill: async () => true,
    resolveCredential: async () => ({
      origin: "https://accounts.example.com",
      username: SECRET_USER,
      password: SECRET_PASS,
    }),
  });
  await assert.rejects(
    () =>
      toctouHandoff.fillCredential({
        expectedOrigin: "https://accounts.example.com",
        credentialId: "cred-1",
        usernameTarget: "e1",
        passwordTarget: "e2",
      }),
    (err) => err && err.code === "auth_origin_mismatch",
  );
  assert.deepEqual(toctouInserted, [SECRET_USER]);
  assert.ok(!toctouInserted.includes(SECRET_PASS));

  // 3. Approved fill on matching origin injects locally and never leaks secrets in output or logs.
  liveOrigin = "https://accounts.example.com";
  const okInserted = [];
  const okEvents = [];
  const okHandoff = new BrowserAuthHandoff({
    getLiveOrigin: async () => liveOrigin,
    focusField: async () => {},
    insertText: async (txt) => okInserted.push(txt),
    clickSubmit: async () => {},
    confirmFill: async () => true,
    resolveCredential: async () => ({
      origin: "https://accounts.example.com",
      username: SECRET_USER,
      password: SECRET_PASS,
    }),
    logEvent: (name, meta) => okEvents.push({ name, meta }),
  });
  const result = await okHandoff.fillCredential({
    expectedOrigin: "https://accounts.example.com",
    credentialId: "cred-1",
    usernameTarget: "e1",
    passwordTarget: "e2",
    submitTarget: "e3",
    submit: true,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.filledFields, ["username", "password"]);
  assert.equal(result.submitted, true);
  assert.deepEqual(okInserted, [SECRET_USER, SECRET_PASS]);

  const serializedOut = JSON.stringify({ result, okEvents });
  assert.ok(!serializedOut.includes(SECRET_USER));
  assert.ok(!serializedOut.includes(SECRET_PASS));
});

test("BrowserExtensionManager validates manifests and ElectronBrowserRuntime wires extensions and download policy", async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-ext-dl-test-"));
  try {
    const extDir = path.join(tmpDir, "valid-ext");
    await fsp.mkdir(extDir, { recursive: true });
    await fsp.writeFile(
      path.join(extDir, "manifest.json"),
      JSON.stringify({
        manifest_version: 3,
        name: "Ditto Helper Test",
        version: "1.2.3",
        permissions: ["storage"],
      }),
    );

    const badExtDir = path.join(tmpDir, "bad-ext");
    await fsp.mkdir(badExtDir, { recursive: true });
    await fsp.writeFile(path.join(badExtDir, "manifest.json"), JSON.stringify({ manifest_version: 99 }));

    assert.equal(
      getChromeWebStoreInstallUrl("a".repeat(32)),
      `https://chromewebstore.google.com/detail/${"a".repeat(32)}`,
    );
    assert.throws(
      () => getChromeWebStoreInstallUrl("not-valid"),
      (err) => err && err.code === "invalid_extension_id",
    );

    const loadedExtensions = new Map();
    const fakeSession = new EventEmitter();
    fakeSession.getUserAgent = () => "Mozilla/5.0 Chrome/150.0.0.0 Electron/35.0.0";
    fakeSession.setUserAgent = () => {};
    fakeSession.webRequest = { onBeforeSendHeaders: () => {} };
    fakeSession.extensions = {
      async loadExtension(dir) {
        const id = "b".repeat(32);
        const rec = {
          id,
          name: "Ditto Helper Test",
          version: "1.2.3",
          path: dir,
          manifest: { manifest_version: 3, name: "Ditto Helper Test", version: "1.2.3" },
        };
        loadedExtensions.set(id, rec);
        return rec;
      },
      getAllExtensions() {
        return Array.from(loadedExtensions.values());
      },
      async removeExtension(id) {
        loadedExtensions.delete(id);
      },
    };

    const fakeElectron = {
      app: { getName: () => "Ditto" },
      session: { fromPartition: () => fakeSession },
      BrowserWindow: class {},
    };

    const settingsStore = new BrowserSettingsStore({ dataDir: path.join(tmpDir, "settings") });
    settingsStore.upsertSitePermission({
      pattern: "blocked.example.com",
      browsing: "allow",
      downloads: "deny",
      uploads: "ask",
      posting: "ask",
    });

    const recordedDownloads = [];
    const runtime = new ElectronBrowserRuntime({
      profileDir: path.join(tmpDir, "profile"),
      downloadsDir: path.join(tmpDir, "downloads"),
      browserSettings: settingsStore,
      onDownloadComplete: (rec) => {
        recordedDownloads.push(rec);
        settingsStore.recordDownload(rec);
      },
      electronModules: fakeElectron,
    });

    // Extension lifecycle through ElectronBrowserRuntime.
    await assert.rejects(
      () => runtime.loadUnpackedExtension(badExtDir),
      (err) => err && err.code === "invalid_extension_manifest",
    );
    const loaded = await runtime.loadUnpackedExtension(extDir);
    assert.equal(loaded.name, "Ditto Helper Test");
    assert.equal(runtime.listExtensions().length, 1);
    const removed = await runtime.removeExtension(loaded.id);
    assert.equal(removed.removed, true);
    assert.equal(runtime.listExtensions().length, 0);

    // Download policy enforcement + Settings download history recording.
    let deniedCancelled = false;
    const deniedItem = new EventEmitter();
    deniedItem.getURL = () => "https://blocked.example.com/file.zip";
    deniedItem.getFilename = () => "file.zip";
    deniedItem.cancel = () => {
      deniedCancelled = true;
    };
    fakeSession.emit("will-download", {}, deniedItem);
    assert.equal(deniedCancelled, true);

    // Unreadable/empty download URL fails closed when browserSettings is active.
    let emptyUrlCancelled = false;
    const emptyUrlItem = new EventEmitter();
    emptyUrlItem.getURL = () => "";
    emptyUrlItem.getFilename = () => "mystery.bin";
    emptyUrlItem.cancel = () => {
      emptyUrlCancelled = true;
    };
    fakeSession.emit("will-download", {}, emptyUrlItem);
    assert.equal(emptyUrlCancelled, true);

    let savedTo = "";
    const allowedItem = new EventEmitter();
    allowedItem.getURL = () => "https://allowed.example.com/report.pdf";
    allowedItem.getFilename = () => "report.pdf";
    allowedItem.setSavePath = (p) => {
      savedTo = p;
    };
    fakeSession.emit("will-download", {}, allowedItem);
    assert.ok(savedTo.endsWith("report.pdf"));
    allowedItem.emit("done", {}, "completed");

    assert.equal(recordedDownloads.length, 1);
    assert.equal(settingsStore.getSettings().downloadHistory.length, 1);
    assert.equal(settingsStore.getSettings().downloadHistory[0].filename, "report.pdf");
    assert.equal(settingsStore.getSettings().downloadHistory[0].path, savedTo);

    // Async confirmDownload pauses on "ask" and resumes on approval or cancels on denial.
    settingsStore.upsertSitePermission({
      pattern: "ask.example.com",
      browsing: "allow",
      downloads: "ask",
      uploads: "ask",
      posting: "ask",
    });
    const askSession = new EventEmitter();
    askSession.getUserAgent = () => "Mozilla/5.0 Chrome/150.0.0.0 Electron/35.0.0";
    askSession.setUserAgent = () => {};
    askSession.webRequest = { onBeforeSendHeaders: () => {} };
    let resolveConfirm;
    const askRuntime = new ElectronBrowserRuntime({
      profileDir: path.join(tmpDir, "profile-ask"),
      downloadsDir: path.join(tmpDir, "downloads-ask"),
      browserSettings: settingsStore,
      confirmDownload: () =>
        new Promise((resolve) => {
          resolveConfirm = resolve;
        }),
      electronModules: {
        app: { getName: () => "Ditto" },
        session: { fromPartition: () => askSession },
        BrowserWindow: class {},
      },
    });
    askRuntime.getSession();
    let paused = false;
    let resumed = false;
    let cancelled = false;
    const askItem = new EventEmitter();
    askItem.getURL = () => "https://ask.example.com/archive.tar.gz";
    askItem.getFilename = () => "archive.tar.gz";
    askItem.setSavePath = () => {};
    askItem.pause = () => {
      paused = true;
    };
    askItem.resume = () => {
      resumed = true;
    };
    askItem.cancel = () => {
      cancelled = true;
    };
    askSession.emit("will-download", {}, askItem);
    assert.equal(paused, true);
    assert.equal(resumed, false);
    assert.equal(cancelled, false);
    await new Promise((r) => setImmediate(r));
    resolveConfirm(true);
    await new Promise((r) => setImmediate(r));
    assert.equal(resumed, true);
    assert.equal(cancelled, false);
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});
