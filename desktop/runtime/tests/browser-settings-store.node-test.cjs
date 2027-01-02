const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  BrowserSettingsStore,
  DEFAULT_PERMISSIONS,
  normalizeSitePattern,
} = require("../src/browser-settings-store.cjs");
const { LocalBrowserDriver } = require("../src/local-browser-driver.cjs");
const { ComputerLocalPolicy } = require("../src/computer-local-policy.cjs");

test("BrowserSettingsStore persists defaults, updates, and enforces 0600 permissions", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-browser-settings-"));
  try {
    const store = new BrowserSettingsStore({ dataDir: tmpDir });
    const initial = store.getSettings();
    assert.equal(initial.engine, "system-chrome");
    assert.equal(initial.webLinkOpenDestination, "ditto");
    assert.equal(initial.localUrlOpenDestination, "ditto");
    assert.equal(initial.showFullUrl, false);
    assert.equal(initial.annotationScreenshots, "always");
    assert.equal(initial.historyAccess, "always_ask");
    assert.equal(initial.useSiteToolsByDefault, true);
    assert.equal(initial.developerFullCdp, false);
    assert.deepEqual(initial.defaultPermissions, DEFAULT_PERMISSIONS);

    let notified = 0;
    const unsub = store.onChange(() => {
      notified += 1;
    });

    store.updateSettings({
      engine: "ditto-electron",
      showFullUrl: true,
      annotationScreenshots: "on_demand",
      askWhereToSaveDownloads: true,
      downloadLocation: "/tmp/ditto-downloads",
      historyAccess: "allow",
      useSiteToolsByDefault: false,
      developerFullCdp: true,
      defaultPermissions: { uploads: "deny" },
    });
    assert.equal(notified, 1);
    unsub();

    const filePath = path.join(tmpDir, "browser-settings.json");
    assert.equal(fs.existsSync(filePath), true);
    if (process.platform !== "win32") {
      const mode = fs.statSync(filePath).mode & 0o777;
      assert.equal(mode, 0o600);
    }

    const reloaded = new BrowserSettingsStore({ dataDir: tmpDir });
    const state = reloaded.getSettings();
    assert.equal(state.engine, "ditto-electron");
    assert.equal(state.showFullUrl, true);
    assert.equal(state.annotationScreenshots, "on_demand");
    assert.equal(state.askWhereToSaveDownloads, true);
    assert.equal(state.downloadLocation, "/tmp/ditto-downloads");
    assert.equal(state.historyAccess, "allow");
    assert.equal(state.useSiteToolsByDefault, false);
    assert.equal(state.developerFullCdp, true);
    assert.equal(state.defaultPermissions.uploads, "deny");
    assert.equal(state.defaultPermissions.posting, "ask");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("BrowserSettingsStore resolves per-site specificity and autonomous social origins", () => {
  const store = new BrowserSettingsStore();
  assert.equal(normalizeSitePattern("https://Docs.Example.com/guide?a=1"), "docs.example.com");
  assert.equal(normalizeSitePattern("*.example.com"), "*.example.com");
  assert.equal(normalizeSitePattern("javascript:alert(1)"), "");

  store.upsertSitePermission({
    pattern: "*.example.com",
    browsing: "allow",
    downloads: "ask",
    uploads: "deny",
    posting: "ask",
  });
  store.upsertSitePermission({
    pattern: "blocked.example.com",
    browsing: "deny",
    downloads: "deny",
    uploads: "deny",
    posting: "deny",
  });
  store.upsertSitePermission({
    pattern: "x.com",
    browsing: "allow",
    downloads: "allow",
    uploads: "ask",
    posting: "allow",
  });

  // Exact host wins over wildcard suffix.
  assert.equal(store.checkPermission("https://blocked.example.com/page", "browsing"), "deny");
  assert.equal(store.checkPermission("https://docs.example.com/page", "browsing"), "allow");
  assert.equal(store.checkPermission("https://docs.example.com/page", "uploads"), "deny");
  // Unmatched site falls back to defaultPermissions.
  assert.equal(store.checkPermission("https://other.org/", "browsing"), "allow");
  assert.equal(store.checkPermission("https://other.org/", "posting"), "ask");

  // Only explicitly opted-in social sites appear in autonomousSocialOrigins.
  assert.deepEqual(store.getAutonomousSocialOrigins(), ["https://x.com"]);

  // Changing defaultPermissions.posting to allow NEVER grants autonomous social origins.
  store.removeSitePermission("x.com");
  store.updateSettings({ defaultPermissions: { posting: "allow" } });
  assert.deepEqual(store.getAutonomousSocialOrigins(), []);
});

test("BrowserSettingsStore tracks and clears download and browsing history", () => {
  const store = new BrowserSettingsStore();
  store.recordDownload({
    filename: "report.pdf",
    path: "/tmp/report.pdf",
    url: "https://example.com/report.pdf",
    origin: "https://example.com",
    bytes: 4096,
  });
  store.recordBrowsingHistory({
    url: "https://example.com/docs",
    origin: "https://example.com",
    title: "Example Docs",
  });
  assert.equal(store.getSettings().downloadHistory.length, 1);
  assert.equal(store.getSettings().browsingHistory.length, 1);

  store.clearDownloadHistory();
  assert.equal(store.getSettings().downloadHistory.length, 0);
  store.clearBrowsingHistory();
  assert.equal(store.getSettings().browsingHistory.length, 0);
});

test("LocalBrowserDriver enforces Website permissions browsing deny rule", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-browser-perm-"));
  try {
    const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
    policy.setBrowserControlEnabled(true);
    const settings = new BrowserSettingsStore({ dataDir: tmpDir });
    settings.upsertSitePermission({
      pattern: "secret.example.com",
      browsing: "deny",
      downloads: "deny",
      uploads: "deny",
      posting: "deny",
    });

    const fakeRuntime = {
      isRunning: () => true,
      status: () => ({ running: true, pid: 1234 }),
      ensureRunning: async () => ({ running: true, pid: 1234 }),
      sendCdp: async (method) => {
        if (method === "Target.getTargets") {
          return {
            targetInfos: [
              {
                targetId: "t-1",
                type: "page",
                url: "https://docs.example.com/",
                title: "Docs",
              },
            ],
          };
        }
        if (method === "Target.getTargetInfo") {
          return {
            targetInfo: {
              targetId: "t-1",
              url: "https://docs.example.com/",
              title: "Docs",
            },
          };
        }
        if (method === "Target.attachToTarget") {
          return { sessionId: "s-1" };
        }
        if (method === "Page.getNavigationHistory") {
          return {
            currentIndex: 1,
            entries: [
              { id: 1, url: "https://secret.example.com/private" },
              { id: 2, url: "https://docs.example.com/" },
            ],
          };
        }
        return {};
      },
      onCdpEvent: () => () => {},
    };

    const driver = new LocalBrowserDriver({
      runtime: fakeRuntime,
      localPolicy: policy,
      browserSettings: settings,
    });

    const res = await driver.call("computer_browser", {
      action: "open",
      url: "https://secret.example.com/private",
    });
    assert.equal(res.isError, true);
    assert.equal(res.structuredContent.code, "site_permission_denied");

    // "ask" browsing mode fails closed until an explicit approval flow is wired.
    settings.upsertSitePermission({
      pattern: "review.example.com",
      browsing: "ask",
      downloads: "ask",
      uploads: "ask",
      posting: "ask",
    });
    const askRes = await driver.call("computer_browser", {
      action: "open",
      url: "https://review.example.com/portal",
    });
    assert.equal(askRes.isError, true);
    assert.equal(askRes.structuredContent.code, "site_permission_approval_required");

    // History navigation (back) must also check the destination history entry.
    const backRes = await driver.call("computer_browser", {
      action: "back",
    });
    assert.equal(backRes.isError, true);
    assert.equal(backRes.structuredContent.code, "site_permission_denied");

    settings.upsertSitePermission({
      pattern: "docs.example.com",
      browsing: "allow",
      downloads: "allow",
      uploads: "deny",
      posting: "ask",
    });
    const uploadRes = await driver.call("computer_browser", {
      action: "upload_files",
      files: ["/tmp/demo.txt"],
    });
    assert.equal(uploadRes.isError, true);
    assert.equal(uploadRes.structuredContent.code, "site_upload_denied");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("BrowserSettingsStore fails closed when browser-settings.json is corrupt", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-browser-corrupt-"));
  try {
    fs.writeFileSync(path.join(tmpDir, "browser-settings.json"), "{not-valid-json", {
      mode: 0o600,
    });
    const store = new BrowserSettingsStore({ dataDir: tmpDir });
    assert.equal(store.checkPermission("https://example.com/", "browsing"), "deny");
    assert.equal(store.checkPermission("https://example.com/", "downloads"), "deny");
    assert.equal(store.checkPermission("https://example.com/", "uploads"), "deny");
    assert.equal(store.checkPermission("https://example.com/", "posting"), "deny");
    assert.equal(store.getSettings().historyAccess, "deny");
    assert.equal(store.getSettings().useSiteToolsByDefault, false);
    assert.equal(store.getSettings().developerFullCdp, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("A website rule covers blob addresses and a trailing dot", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-site-rule-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const store = new BrowserSettingsStore({ dataDir: tmpDir });
  store.upsertSitePermission({ pattern: "bank.example.com", browsing: "deny" });
  const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
  policy.addDeniedOrigin("bank.example.com");
  for (const url of ["blob:https://bank.example.com/1f0c", "https://bank.example.com./"]) {
    assert.equal(store.checkPermission(url, "browsing"), "deny", url);
    assert.equal(policy.evaluateBrowser("browser_snapshot", {}, { url }).allowed, false, url);
  }
  for (const url of ["blob:https://docs.example.com/1f0c", "blob:null/1f0c", "about:blank"]) {
    assert.equal(store.checkPermission(url, "browsing"), "allow", url);
    assert.equal(policy.evaluateBrowser("browser_snapshot", {}, { url }).allowed, true, url);
  }
});
