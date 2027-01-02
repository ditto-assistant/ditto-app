"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const EventEmitter = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  CHROME_ACTION_CHANNEL,
  CHROME_TOOLBAR_HEIGHT,
  ElectronBrowserRuntime,
  buildCleanChromeUserAgent,
  isAllowedBrowserUrl,
  normalizeToolbarUrlInput,
} = require("../src/electron-browser-runtime.cjs");
const { BrowserSettingsStore } = require("../src/browser-settings-store.cjs");
const { parseChromeExtensionId } = require("../src/browser-extensions-bridge.cjs");

function createFakeElectron() {
  const createdWindows = [];
  const beforeSendHandlers = [];
  const sessionEmitter = new EventEmitter();
  let currentUA =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.7871.250 Electron/43.8.6 Ditto/1.2.3 Safari/537.36";
  let storageCleared = false;
  let cacheCleared = false;

  const fakeSession = Object.assign(sessionEmitter, {
    getUserAgent: () => currentUA,
    setUserAgent: (ua) => {
      currentUA = ua;
    },
    webRequest: {
      onBeforeSendHeaders: (fn) => {
        beforeSendHandlers.push(fn);
      },
    },
    clearStorageData: async () => {
      storageCleared = true;
    },
    clearCache: async () => {
      cacheCleared = true;
    },
  });

  let nextWinId = 10;

  class FakeBrowserWindow extends EventEmitter {
    constructor(opts) {
      super();
      this.id = nextWinId++;
      this.opts = opts;
      this.destroyed = false;
      this.bounds = {
        x: opts.x ?? 40,
        y: opts.y ?? 50,
        width: opts.width ?? 1280,
        height: opts.height ?? 800,
      };
      this.minimized = false;
      this.fullscreen = false;
      this.focused = false;
      this.currentUrl = "about:blank";
      this.currentTitle = "Blank";
      this.cdpCalls = [];

      const dbgEmitter = new EventEmitter();
      let attached = false;
      const wcEmitter = new EventEmitter();
      this.webContents = Object.assign(wcEmitter, {
        getURL: () => this.currentUrl,
        getTitle: () => this.currentTitle,
        setWindowOpenHandler: (fn) => {
          this.windowOpenHandler = fn;
        },
        debugger: Object.assign(dbgEmitter, {
          isAttached: () => attached,
          attach: (ver) => {
            if (ver !== "1.3") throw new Error("expected 1.3");
            attached = true;
          },
          detach: () => {
            attached = false;
            dbgEmitter.emit("detach", {}, "target closed");
          },
          sendCommand: async (method, params) => {
            this.cdpCalls.push({ method, params });
            if (method === "Page.navigate") {
              this.currentUrl = params.url;
              return { frameId: "frame-1" };
            }
            if (method === "Page.createIsolatedWorld") {
              return { executionContextId: 42 };
            }
            if (method === "Runtime.evaluate") {
              return { result: { value: "ok" } };
            }
            return {};
          },
        }),
      });
      createdWindows.push(this);
    }

    async loadURL(url) {
      this.currentUrl = url;
      this.currentTitle = url === "about:blank" ? "Blank" : `Title(${url})`;
    }
    getBounds() {
      return { ...this.bounds };
    }
    setBounds(next) {
      this.bounds = { ...this.bounds, ...next };
    }
    minimize() {
      this.minimized = true;
    }
    restore() {
      this.minimized = false;
    }
    isMinimized() {
      return this.minimized;
    }
    setFullScreen(flag) {
      this.fullscreen = Boolean(flag);
    }
    isFullScreen() {
      return this.fullscreen;
    }
    focus() {
      this.focused = true;
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.emit("closed");
    }
  }

  return {
    electron: {
      app: { getName: () => "Ditto" },
      BrowserWindow: FakeBrowserWindow,
      session: {
        fromPartition: () => fakeSession,
      },
    },
    createdWindows,
    beforeSendHandlers,
    fakeSession,
    getState: () => ({ currentUA, storageCleared, cacheCleared }),
  };
}

test("buildCleanChromeUserAgent strips Electron and Ditto tokens cleanly", () => {
  const raw =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Ditto/1.0.0 Chrome/150.0.7871.250 Electron/43.8.6 Safari/537.36";
  const cleaned = buildCleanChromeUserAgent(raw, "Ditto");
  assert.equal(cleaned.includes("Electron/"), false);
  assert.equal(cleaned.includes("Ditto/"), false);
  assert.equal(cleaned.includes("Chrome/150.0.7871.250"), true);
});

test("isAllowedBrowserUrl enforces http/https/about:blank only", () => {
  assert.equal(isAllowedBrowserUrl("https://example.com/path"), true);
  assert.equal(isAllowedBrowserUrl("http://127.0.0.1:3000"), true);
  assert.equal(isAllowedBrowserUrl("about:blank"), true);
  assert.equal(isAllowedBrowserUrl("chrome://settings"), false);
  assert.equal(isAllowedBrowserUrl("file:///etc/passwd"), false);
  assert.equal(isAllowedBrowserUrl("javascript:alert(1)"), false);
});

test("ElectronBrowserRuntime launches in-process via webContents.debugger with allowlisted CDP and per-host UA", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-electron-rt-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const fake = createFakeElectron();
  const partitionDir = path.join(tmpDir, "userData", "Partitions", "ditto-browser");
  fs.mkdirSync(partitionDir, { recursive: true });
  fs.writeFileSync(path.join(partitionDir, "Cookies"), "dummy");
  let manualWindows = null;
  const runtime = new ElectronBrowserRuntime({
    installManualPasskeys: (session, windows) => {
      assert.equal(session, fake.fakeSession);
      manualWindows = windows;
      return () => { manualWindows = null; };
    },
    userDataDir: path.join(tmpDir, "userData"),
    profileDir: path.join(tmpDir, "profile"),
    downloadsDir: path.join(tmpDir, "downloads"),
    electronModules: fake.electron,
    perHostUserAgents: {
      "accounts.google.com": "Mozilla/5.0 CustomGoogleUA Chrome/150.0.0.0 Safari/537.36",
    },
  });

  const status = await runtime.launch({ initialUrl: "https://example.com/" });
  assert.equal(status.running, true);
  assert.equal(status.runtimeKind, "ditto-electron-debugger");
  assert.equal(fake.createdWindows.length, 1);
  assert.equal(fake.createdWindows[0].webContents.debugger.isAttached(), true);
  assert.equal(fake.getState().currentUA.includes("Electron/"), false);

  // Per-host UA override applies on accounts.google.com and falls back to clean UA elsewhere.
  assert.equal(fake.beforeSendHandlers.length, 1);
  let googleHeader = "";
  fake.beforeSendHandlers[0](
    { url: "https://accounts.google.com/v3/signin", requestHeaders: {} },
    ({ requestHeaders }) => {
      googleHeader = requestHeaders["User-Agent"];
    },
  );
  assert.equal(googleHeader.includes("CustomGoogleUA"), true);

  let otherHeader = "";
  fake.beforeSendHandlers[0](
    { url: "https://x.com/home", requestHeaders: {} },
    ({ requestHeaders }) => {
      otherHeader = requestHeaders["User-Agent"];
    },
  );
  assert.equal(otherHeader.includes("Electron/"), false);
  assert.equal(otherHeader.includes("Chrome/150.0.7871.250"), true);

  // Target lifecycle & CDP forwarding work end-to-start.
  const targets = await runtime.sendCdp("Target.getTargets");
  assert.equal(targets.targetInfos.length, 1);
  const targetId = targets.targetInfos[0].targetId;

  const { sessionId } = await runtime.sendCdp("Target.attachToTarget", { targetId });
  assert.ok(sessionId.startsWith("ditto-sess-"));

  // With Developer Mode off, unscoped main-world Runtime.evaluate is blocked;
  // evaluation requires an isolated executionContextId from Page.createIsolatedWorld.
  await assert.rejects(
    () => runtime.sendCdp("Runtime.evaluate", { expression: "document.cookie" }, { sessionId }),
    (err) => err?.code === "cdp_isolated_context_required",
  );
  const isolatedWorld = await runtime.sendCdp(
    "Page.createIsolatedWorld",
    { frameId: "frame-1", worldName: "ditto-policy-probe" },
    { sessionId },
  );
  const evalRes = await runtime.sendCdp(
    "Runtime.evaluate",
    { expression: "1+1", contextId: isolatedWorld.executionContextId },
    { sessionId },
  );
  assert.equal(evalRes.result.value, "ok");

  // Sensitive cookie/response-body CDP methods are blocked unless Developer Mode is enabled,
  // while the trusted importer path allows ONLY cookie import/cleanup methods.
  await assert.rejects(
    () => runtime.sendCdp("Storage.getCookies", {}, { sessionId }),
    (err) => err?.code === "cdp_method_blocked",
  );
  await assert.rejects(
    () => runtime.sendCdp("Storage.setCookies", { cookies: [] }, { sessionId }),
    (err) => err?.code === "cdp_method_blocked",
  );
  await assert.rejects(
    () => runtime.sendCdp("Network.getCookies", {}, { sessionId }),
    (err) => err?.code === "cdp_method_blocked",
  );
  await runtime.sendTrustedImporterCdp("Storage.setCookies", { cookies: [] });
  await runtime.sendTrustedImporterCdp("Storage.getCookies", {});
  await assert.rejects(
    () => runtime.sendTrustedImporterCdp("Runtime.evaluate", { expression: "1" }),
    (err) => err?.code === "cdp_method_blocked",
  );

  // Unknown windowId is rejected rather than falling back to the active window.
  await assert.rejects(() => runtime.sendCdp("Browser.getWindowBounds", { windowId: 99999 }));
  await assert.rejects(() =>
    runtime.sendCdp("Browser.setWindowBounds", { windowId: 99999, bounds: { width: 800 } }),
  );

  // Non-web schemes are refused on Page.navigate.
  await assert.rejects(() =>
    runtime.sendCdp("Page.navigate", { url: "chrome://settings" }, { sessionId }),
  );
  await assert.rejects(() =>
    runtime.sendCdp("Page.navigate", { url: "file:///etc/hosts" }, { sessionId }),
  );

  // Enabling developerFullCdp lifts the CDP method gate explicitly.
  runtime.setDeveloperFullCdp(true);
  await runtime.sendCdp("Storage.getCookies", {}, { sessionId });
  runtime.setDeveloperFullCdp(false);

  // Event relay propagates debugger messages to session subscribers.
  const receivedEvents = [];
  const unsub = runtime.onCdpEvent("Page.fileChooserOpened", (params, evSession) => {
    receivedEvents.push({ params, evSession });
  });
  fake.createdWindows[0].webContents.debugger.emit(
    "message",
    {},
    "Page.fileChooserOpened",
    { backendNodeId: 42, mode: "selectSingle" },
  );
  unsub();
  assert.equal(receivedEvents.length, 1);
  assert.equal(receivedEvents[0].evSession, sessionId);
  assert.equal(receivedEvents[0].params.backendNodeId, 42);

  // Window bounds round-trip works for docked mode.
  const updated = await runtime.setWindowBounds({ left: 100, top: 120, width: 1400, height: 900 });
  assert.deepEqual(updated.bounds, {
    left: 100,
    top: 120,
    width: 1400,
    height: 900,
    windowState: "normal",
  });

  // Download interception reserves collision-free paths for concurrent same-name downloads.
  let savedPath1 = "";
  let savedPath2 = "";
  const dlItem1 = new EventEmitter();
  dlItem1.getFilename = () => "../../evil/photo.png";
  dlItem1.getURL = () => "https://example.com/photo.png";
  dlItem1.setSavePath = (p) => {
    savedPath1 = p;
  };
  const dlItem2 = new EventEmitter();
  dlItem2.getFilename = () => "photo.png";
  dlItem2.getURL = () => "https://example.com/photo-2.png";
  dlItem2.setSavePath = (p) => {
    savedPath2 = p;
  };
  fake.fakeSession.emit("will-download", {}, dlItem1);
  fake.fakeSession.emit("will-download", {}, dlItem2);
  assert.equal(savedPath1, path.join(tmpDir, "downloads", "photo.png"));
  assert.equal(savedPath2, path.join(tmpDir, "downloads", "photo (1).png"));
  dlItem1.emit("done", {}, "completed");
  dlItem2.emit("done", {}, "completed");
  assert.equal(runtime.getRecentDownloads().length, 2);

  // Stale sessionId and stale targetId must be rejected, never routed to another live tab.
  const tab2 = await runtime.sendCdp("Target.createTarget", { url: "https://example.org/" });
  const { sessionId: tab2Session } = await runtime.sendCdp("Target.attachToTarget", { targetId: tab2.targetId });
  await runtime.sendCdp("Target.closeTarget", { targetId: tab2.targetId });
  await assert.rejects(() =>
    runtime.sendCdp("Runtime.evaluate", { expression: "1+1" }, { sessionId: tab2Session }),
  );
  await assert.rejects(() =>
    runtime.sendCdp("Target.getTargetInfo", { targetId: tab2.targetId }),
  );
  const closeStale = await runtime.sendCdp("Target.closeTarget", { targetId: tab2.targetId });
  assert.equal(closeStale.success, false);
  assert.equal(fake.createdWindows[0].isDestroyed(), false);

  // stopAutomation detaches debugger without destroying the user's window, and re-launch does not duplicate CDP listeners.
  assert.equal(manualWindows, null);
  for (const win of fake.createdWindows) win.isFocused = () => win === fake.createdWindows[0];
  await runtime.stopAutomation("user_pause");
  assert.deepEqual(manualWindows(), [fake.createdWindows[0]]);
  assert.equal(runtime.isRunning(), false);
  assert.equal(fake.createdWindows[0].isDestroyed(), false);
  assert.equal(fake.createdWindows[0].webContents.debugger.isAttached(), false);

  await runtime.launch();
  assert.equal(manualWindows, null);
  const reattachEvents = [];
  const unsubReattach = runtime.onCdpEvent("Page.loadEventFired", (p) => reattachEvents.push(p));
  fake.createdWindows[0].webContents.debugger.emit("message", {}, "Page.loadEventFired", { ts: 1 });
  unsubReattach();
  assert.equal(reattachEvents.length, 1);

  await runtime.stopAutomation("user_pause");
  assert.equal(typeof manualWindows, "function");
  for (const win of fake.createdWindows) if (!win.isDestroyed()) win.destroy();
  assert.equal(manualWindows, null);
  await runtime.launch();

  // wipeProfile closes windows, clears Electron session storage/cache, and removes both profileDir and partition storage.
  const wiped = await runtime.wipeProfile();
  assert.equal(wiped.wiped, true);
  assert.equal(fake.createdWindows[0].isDestroyed(), true);
  assert.equal(fake.getState().storageCleared, true);
  assert.equal(fake.getState().cacheCleared, true);
  assert.equal(fs.existsSync(path.join(tmpDir, "profile")), false);
  assert.equal(fs.existsSync(partitionDir), false);
});

test("ElectronBrowserRuntime discards stale isolated world IDs when navigation completes mid-flight", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-electron-epoch-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const fake = createFakeElectron();
  const runtime = new ElectronBrowserRuntime({
    userDataDir: path.join(tmpDir, "userData"),
    profileDir: path.join(tmpDir, "profile"),
    downloadsDir: path.join(tmpDir, "downloads"),
    electronModules: fake.electron,
  });

  await runtime.launch({ initialUrl: "https://example.com/" });
  const targets = await runtime.sendCdp("Target.getTargets");
  const targetId = targets.targetInfos[0].targetId;
  const { sessionId } = await runtime.sendCdp("Target.attachToTarget", { targetId });

  // Intercept sendCommand on the window to delay the first Page.createIsolatedWorld.
  const win = fake.createdWindows[0];
  const origSend = win.webContents.debugger.sendCommand.bind(win.webContents.debugger);
  let releaseDelayedCreate;
  let createCount = 0;
  win.webContents.debugger.sendCommand = async (method, params) => {
    if (method === "Page.createIsolatedWorld") {
      createCount += 1;
      if (createCount === 1) {
        await new Promise((resolve) => {
          releaseDelayedCreate = resolve;
        });
        return { executionContextId: 101 };
      }
      return { executionContextId: 202 };
    }
    return origSend(method, params);
  };

  // Start Page.createIsolatedWorld, complete Page.navigate before it resolves, then let create resolve.
  const delayedCreatePromise = runtime.sendCdp(
    "Page.createIsolatedWorld",
    { frameId: "frame-1", worldName: "ditto-policy-probe" },
    { sessionId },
  );
  await runtime.sendCdp("Page.navigate", { url: "https://example.org/" }, { sessionId });
  releaseDelayedCreate();
  await delayedCreatePromise;

  // Stale ID 101 from before navigation must NOT be accepted.
  await assert.rejects(
    () => runtime.sendCdp("Runtime.evaluate", { expression: "1+1", contextId: 101 }, { sessionId }),
    (err) => err?.code === "cdp_isolated_context_required",
  );

  // Fresh post-navigation isolated world 202 IS recorded and accepted.
  const fresh = await runtime.sendCdp(
    "Page.createIsolatedWorld",
    { frameId: "frame-1", worldName: "ditto-policy-probe" },
    { sessionId },
  );
  assert.equal(fresh.executionContextId, 202);
  const evalOk = await runtime.sendCdp(
    "Runtime.evaluate",
    { expression: "1+1", contextId: 202 },
    { sessionId },
  );
  assert.equal(evalOk.result.value, "ok");

  await runtime.close("done");
});

test("ElectronBrowserRuntime never lets pages without a web address share a site permission", async (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-ebr-permissions-"));
  t.after(() => fs.rmSync(userDataDir, { recursive: true, force: true }));
  const asked = [];
  const runtime = new ElectronBrowserRuntime({
    userDataDir,
    confirmSitePermission: async ({ origin }) => {
      asked.push(origin);
      return true;
    },
  });
  let request;
  let check;
  runtime._setupSitePermissions({
    setPermissionRequestHandler: (fn) => {
      request = fn;
    },
    setPermissionCheckHandler: (fn) => {
      check = fn;
    },
  });
  const ask = (requestingUrl) =>
    new Promise((resolve) => request(null, "geolocation", resolve, { requestingUrl }));

  for (const url of ["null", "data:text/html,hi", "file:///tmp/a.html", "about:blank"]) {
    assert.equal(await ask(url), false, url);
    assert.equal(check(null, "geolocation", url, {}), false, url);
  }
  assert.deepEqual(asked, []);
  assert.equal(await ask("https://maps.example.com/here"), true);
  assert.equal(check(null, "geolocation", "https://maps.example.com", {}), true);
  assert.equal(check(null, "geolocation", "https://other.example.com", {}), false);
  assert.deepEqual(asked, ["https://maps.example.com"]);
});

test("normalizeToolbarUrlInput handles domains, localhost, IPv4, searches, and blocks unsafe schemes", () => {
  assert.equal(normalizeToolbarUrlInput("https://example.com/a"), "https://example.com/a");
  assert.equal(normalizeToolbarUrlInput("example.com"), "https://example.com");
  assert.equal(normalizeToolbarUrlInput("localhost:3000/app"), "http://localhost:3000/app");
  assert.equal(normalizeToolbarUrlInput("127.0.0.1:8080/health"), "http://127.0.0.1:8080/health");
  assert.equal(normalizeToolbarUrlInput("192.168.1.10"), "http://192.168.1.10");
  assert.equal(normalizeToolbarUrlInput("192.168.1.10:8080/admin?tab=1"), "http://192.168.1.10:8080/admin?tab=1");
  assert.equal(normalizeToolbarUrlInput("https://192.168.1.10"), "https://192.168.1.10");
  assert.equal(
    normalizeToolbarUrlInput("ditto browser"),
    "https://www.google.com/search?q=ditto%20browser",
  );
  assert.equal(normalizeToolbarUrlInput("chrome://settings"), "");
  assert.equal(normalizeToolbarUrlInput("file:///etc/passwd"), "");
  assert.equal(normalizeToolbarUrlInput("javascript:alert(1)"), "");
});

test("ElectronBrowserRuntime uses shared multi-tab WebContentsView shell with toolbar IPC and appMode dock layout", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-ebr-shell-"));
  const fake = createFakeElectron();
  const createdViews = [];
  const ipcHandlers = new Map();
  const sentChromeStates = [];

  class FakeWebContentsView {
    constructor(opts) {
      this.opts = opts;
      this.bounds = { x: 0, y: 0, width: 0, height: 0 };
      this.visible = false;
      this.closed = false;
      this.currentUrl = "about:blank";
      this.currentTitle = "Blank";
      const dbgEmitter = new EventEmitter();
      let attached = false;
      const wcEmitter = new EventEmitter();
      this.webContents = Object.assign(wcEmitter, {
        getURL: () => this.currentUrl,
        getTitle: () => this.currentTitle,
        isLoading: () => false,
        canGoBack: () => false,
        canGoForward: () => false,
        loadURL: async (url) => {
          this.currentUrl = url;
          this.currentTitle = `Title:${url}`;
          wcEmitter.emit("did-navigate", {}, url);
        },
        close: () => {
          this.closed = true;
        },
        setWindowOpenHandler: () => {},
        debugger: Object.assign(dbgEmitter, {
          isAttached: () => attached,
          attach: () => {
            attached = true;
          },
          detach: () => {
            attached = false;
          },
          sendCommand: async () => ({}),
        }),
      });
      createdViews.push(this);
    }
    setBounds(b) {
      this.bounds = { ...b };
    }
    setVisible(v) {
      this.visible = Boolean(v);
    }
  }

  class ShellBrowserWindow extends fake.electron.BrowserWindow {
    constructor(opts) {
      super(opts);
      this.loadedFiles = [];
      this.childViews = [];
      this.contentView = {
        addChildView: (v) => this.childViews.push(v),
        removeChildView: (v) => {
          this.childViews = this.childViews.filter((item) => item !== v);
        },
      };
      this.webContents.send = (channel, payload) => {
        sentChromeStates.push({ channel, payload });
      };
    }
    getContentSize() {
      return [this.bounds.width, this.bounds.height];
    }
    async loadFile(filePath) {
      this.loadedFiles.push(filePath);
    }
  }

  const electronWithShell = {
    ...fake.electron,
    BrowserWindow: ShellBrowserWindow,
    WebContentsView: FakeWebContentsView,
    ipcMain: {
      handle: (channel, fn) => ipcHandlers.set(channel, fn),
      removeHandler: (channel) => ipcHandlers.delete(channel),
    },
  };

  try {
    const runtime = new ElectronBrowserRuntime({
      profileDir: path.join(tmpDir, "profile"),
      electronModules: electronWithShell,
      showWindow: false,
    });

    await runtime.launch({ initialUrl: "https://example.com/" });
    assert.equal(fake.createdWindows.length, 1);
    assert.equal(createdViews.length, 1);
    assert.equal(fake.createdWindows[0].loadedFiles.length, 1);
    assert.match(fake.createdWindows[0].loadedFiles[0], /browser-chrome-toolbar\.html$/);
    assert.equal(createdViews[0].visible, true);
    assert.equal(createdViews[0].bounds.y, CHROME_TOOLBAR_HEIGHT);

    // Second tab reuses the SAME shell window and activates view #2.
    const tab2 = await runtime.sendCdp("Target.createTarget", { url: "https://example.org/" });
    assert.equal(fake.createdWindows.length, 1);
    assert.equal(createdViews.length, 2);
    assert.equal(createdViews[0].visible, false);
    assert.equal(createdViews[1].visible, true);

    // Untrusted web tab sender cannot invoke toolbar IPC.
    const handler = ipcHandlers.get(CHROME_ACTION_CHANNEL);
    assert.equal(typeof handler, "function");
    await assert.rejects(
      () => handler({ sender: createdViews[0].webContents }, { type: "new-tab" }),
      /Unauthorized browser chrome action sender/,
    );

    // Trusted toolbar sender can navigate active tab and switch tabs.
    await handler(
      { sender: fake.createdWindows[0].webContents },
      { type: "navigate", url: "iana.org" },
    );
    assert.equal(createdViews[1].currentUrl, "https://iana.org");

    const targetsBeforeClose = (await runtime.sendCdp("Target.getTargets")).targetInfos;
    assert.equal(targetsBeforeClose.length, 2);

    // Closing tab 2 keeps shell window alive with tab 1 active.
    await runtime.sendCdp("Target.closeTarget", { targetId: tab2.targetId });
    assert.equal(createdViews[1].closed, true);
    assert.equal(createdViews[0].visible, true);
    assert.equal(fake.createdWindows[0].destroyed, false);
    assert.equal(sentChromeStates.length > 0, true);

    // Closing the last tab tears down shell window and cleans up IPC handler.
    await runtime.close("done");
    assert.equal(ipcHandlers.has(CHROME_ACTION_CHANNEL), false);
    assert.equal(fake.createdWindows[0].destroyed, true);

    // Docked appMode uses frameless window and y=0 (no duplicate toolbar).
    await runtime.launch({ appMode: "https://example.com/" });
    const dockedWin = fake.createdWindows[fake.createdWindows.length - 1];
    assert.equal(dockedWin.opts.frame, false);
    assert.equal(dockedWin.loadedFiles.length, 0);
    assert.equal(createdViews[createdViews.length - 1].bounds.y, 0);
    await runtime.close("done-docked");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("parseChromeExtensionId accepts bare IDs and Chrome Web Store URLs and rejects invalid inputs", () => {
  const sampleId = "ddkjiahejlhfcafbddmgiahcphecmpfh";
  assert.equal(parseChromeExtensionId(sampleId), sampleId);
  assert.equal(parseChromeExtensionId(`  ${sampleId.toUpperCase()}  `), sampleId);
  assert.equal(
    parseChromeExtensionId(`https://chromewebstore.google.com/detail/ublock-origin-lite/${sampleId}`),
    sampleId,
  );
  assert.equal(
    parseChromeExtensionId(`https://chrome.google.com/webstore/detail/test/${sampleId}?hl=en`),
    sampleId,
  );
  assert.equal(parseChromeExtensionId("https://evil.example/detail/" + sampleId), "");
  assert.equal(parseChromeExtensionId("not-an-extension-id"), "");
  assert.equal(parseChromeExtensionId("zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz"), "");
});

test("ElectronBrowserRuntime integrates electron-chrome-extensions and electron-chrome-web-store with security gates", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-ebr-ext-"));
  const fake = createFakeElectron();
  const defaultSession = { name: "default" };
  const loadedExtensions = new Map();
  let wcIdSeq = 100;

  fake.fakeSession.extensions = {
    getAllExtensions: () => Array.from(loadedExtensions.values()),
    getExtension: (id) => loadedExtensions.get(id) || null,
    loadExtension: async (dir) => {
      const ext = { id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", name: "Test Ext", version: "1.0.0", path: dir };
      loadedExtensions.set(ext.id, ext);
      return ext;
    },
    removeExtension: async (id) => {
      loadedExtensions.delete(id);
    },
  };

  const events = [];
  const crxHandledSessions = [];
  const instancesBySession = new WeakMap();
  class FakeElectronChromeExtensions {
    static fromSession(sess) {
      return instancesBySession.get(sess);
    }
    static handleCRXProtocol(sess) {
      crxHandledSessions.push(sess);
    }
    constructor(opts) {
      if (instancesBySession.has(opts.session)) {
        throw new Error("Extensions instance already exists for the given session");
      }
      this.opts = opts;
      instancesBySession.set(opts.session, this);
      events.push("ece:ctor");
    }
    addTab(wc, win) {
      events.push(`ece:addTab:${wc.id}:${Boolean(win)}`);
    }
    selectTab(wc) {
      events.push(`ece:selectTab:${wc.id}`);
    }
    removeTab(wc) {
      events.push(`ece:removeTab:${wc.id}`);
    }
  }

  let capturedWebStoreOpts = null;
  const uninstalledIds = [];
  const fakeWebStoreModule = {
    installChromeWebStore: async (opts) => {
      capturedWebStoreOpts = opts;
      events.push("cws:init");
    },
    installExtension: async (id, opts) => {
      const ext = {
        id,
        name: "Store Extension",
        version: "2.1.0",
        path: path.join(opts.extensionsPath, id, "2.1.0"),
      };
      loadedExtensions.set(id, ext);
      events.push(`cws:install:${id}`);
      return ext;
    },
    uninstallExtension: async (id) => {
      uninstalledIds.push(id);
      loadedExtensions.delete(id);
      events.push(`cws:uninstall:${id}`);
    },
    updateExtensions: async () => {
      events.push("cws:update");
    },
  };

  const electronWithIds = {
    ...fake.electron,
    BrowserWindow: class extends fake.electron.BrowserWindow {
      constructor(opts) {
        super(opts);
        this.webContents.id = ++wcIdSeq;
      }
    },
    session: {
      ...fake.electron.session,
      defaultSession,
    },
  };

  let driving = false;
  let userAllowsInstall = true;

  try {
    const runtime = new ElectronBrowserRuntime({
      profileDir: path.join(tmpDir, "profile"),
      electronModules: electronWithIds,
      chromeExtensionsModule: { ElectronChromeExtensions: FakeElectronChromeExtensions },
      chromeWebStoreModule: fakeWebStoreModule,
      isAutomationDriving: () => driving,
      confirmExtensionInstall: async () => userAllowsInstall,
      showWindow: false,
    });

    await runtime.launch({ initialUrl: "https://example.com/" });
    assert.deepEqual(crxHandledSessions, [defaultSession]);
    assert.equal(events.includes("ece:ctor"), true);
    assert.equal(events.includes("cws:init"), true);
    assert.equal(events.some((e) => e.startsWith("ece:addTab:")), true);
    assert.equal(events.some((e) => e.startsWith("ece:selectTab:")), true);

    const chromeState = runtime._buildChromeState();
    assert.equal(typeof chromeState.activeWebContentsId, "number");
    assert.equal(chromeState.partition, "persist:ditto-browser");

    // beforeInstall blocks silent installs when automation is driving.
    assert.ok(capturedWebStoreOpts);
    assert.equal(capturedWebStoreOpts.minimumManifestVersion, 3);
    driving = true;
    assert.deepEqual(await capturedWebStoreOpts.beforeInstall({ id: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" }), {
      action: "deny",
    });

    // When interactive, beforeInstall respects confirmExtensionInstall.
    driving = false;
    userAllowsInstall = false;
    assert.deepEqual(await capturedWebStoreOpts.beforeInstall({ id: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" }), {
      action: "deny",
    });
    userAllowsInstall = true;
    assert.deepEqual(await capturedWebStoreOpts.beforeInstall({ id: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" }), {
      action: "allow",
    });

    // Programmatic Chrome Web Store install + options page tab creation for loaded extension.
    const storeId = "ddkjiahejlhfcafbddmgiahcphecmpfh";
    const installed = await runtime.installWebStoreExtension(
      `https://chromewebstore.google.com/detail/ublock-origin-lite/${storeId}`,
    );
    assert.equal(installed.id, storeId);
    assert.equal(installed.name, "Store Extension");

    const eceInst = instancesBySession.get(fake.fakeSession);
    const [extTabWc] = await eceInst.opts.createTab({
      url: `chrome-extension://${storeId}/options.html`,
      active: true,
    });
    assert.equal(extTabWc.getURL(), `chrome-extension://${storeId}/options.html`);

    // Unloaded extension URLs are still rejected.
    await assert.rejects(
      () => eceInst.opts.createTab({ url: "chrome-extension://cccccccccccccccccccccccccccccccc/options.html" }),
      /only http\(s\) URLs/i,
    );

    // Removing a store extension calls uninstallExtension to clean up disk state.
    await runtime.removeExtension(storeId);
    assert.deepEqual(uninstalledIds, [storeId]);
    assert.equal(runtime.listExtensions().length, 0);

    // Legacy sessions without getExtension() still call session.removeExtension() after store uninstall.
    const legacyRemoved = [];
    const legacySession = {
      removeExtension: async (id) => {
        legacyRemoved.push(id);
      },
      getAllExtensions: () => [],
    };
    const { BrowserExtensionManager } = require("../src/browser-extension-manager.cjs");
    const legacyMgr = new BrowserExtensionManager({
      getSession: () => legacySession,
      getExtensionsDir: () => path.join(tmpDir, "legacy-ext"),
      chromeWebStoreModule: {
        uninstallExtension: async () => {},
      },
    });
    await legacyMgr.removeExtension(storeId);
    assert.deepEqual(legacyRemoved, [storeId]);

    await runtime.close("done");

    // Re-creating a second runtime on the same session reuses ElectronChromeExtensions without throwing.
    const runtime2 = new ElectronBrowserRuntime({
      profileDir: path.join(tmpDir, "profile"),
      electronModules: electronWithIds,
      chromeExtensionsModule: { ElectronChromeExtensions: FakeElectronChromeExtensions },
      chromeWebStoreModule: fakeWebStoreModule,
      showWindow: false,
    });
    await runtime2.launch({ initialUrl: "https://example.org/" });
    assert.equal(events.filter((e) => e === "ece:ctor").length, 1);
    await runtime2.close("done2");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("tabs follow server redirects to web pages only", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-electron-redirect-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const fake = createFakeElectron();
  const runtime = new ElectronBrowserRuntime({
    userDataDir: path.join(tmpDir, "userData"),
    profileDir: path.join(tmpDir, "profile"),
    downloadsDir: path.join(tmpDir, "downloads"),
    electronModules: fake.electron,
  });
  await runtime.launch({ initialUrl: "https://example.com/" });
  const { webContents } = fake.createdWindows[0];
  const blocked = (event, url) => {
    let prevented = false;
    webContents.emit(event, { preventDefault: () => (prevented = true) }, url);
    return prevented;
  };
  for (const event of ["will-navigate", "will-redirect"]) {
    for (const url of [
      "file:///etc/hosts",
      "chrome://settings",
      "ditto-desktop://app/",
      "chrome-extension://cccccccccccccccccccccccccccccccc/options.html",
    ])
      assert.equal(blocked(event, url), true, `${event} ${url}`);
    assert.equal(blocked(event, `https://example.org/?state=${"x".repeat(4000)}`), false);
  }
  await runtime.close("done");
});

test("Downloads without a web address follow the rule of the site they came from", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-electron-dl-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const settings = new BrowserSettingsStore({ dataDir: tmpDir });
  settings.upsertSitePermission({ pattern: "bank.example.com", downloads: "deny" });
  settings.upsertSitePermission({ pattern: "ask.example.com", downloads: "ask" });
  const fake = createFakeElectron();
  const asked = [];
  const runtime = new ElectronBrowserRuntime({
    userDataDir: path.join(tmpDir, "userData"),
    profileDir: path.join(tmpDir, "profile"),
    downloadsDir: path.join(tmpDir, "downloads"),
    electronModules: fake.electron,
    browserSettings: settings,
    confirmDownload: async ({ url }) => asked.push(url) < 0,
  });
  await runtime.launch({ initialUrl: "https://docs.example.com/" });
  const frame = (url, origin = new URL(url).origin) => ({ url, origin, name: "" });
  const download = async (url, page, ...embedded) => {
    if (page) page.frames = embedded;
    let cancelled = false;
    const item = Object.assign(new EventEmitter(), {
      getURL: () => url,
      getFilename: () => "statement.pdf",
      setSavePath() {},
      pause() {},
      resume() {},
      cancel: () => {
        cancelled = true;
      },
    });
    fake.fakeSession.emit("will-download", {}, item, page && { mainFrame: page });
    await new Promise((resolve) => setImmediate(resolve));
    return cancelled;
  };
  const docs = () => frame("https://docs.example.com/");
  const bank = () => frame("https://bank.example.com/");
  const data = "data:application/pdf;base64,AA==";

  assert.equal(await download("blob:https://bank.example.com/1f0c", bank()), true);
  assert.equal(await download(data, bank()), true);
  assert.equal(await download(data, frame("about:blank", "https://bank.example.com")), true);
  assert.equal(await download("blob:null/1f0c", docs(), bank()), true, "a frame with its own rule");
  assert.equal(await download(data, docs(), frame("https://ads.example.net/")), false);
  assert.equal(await download("blob:https://docs.example.com/1f0c", docs(), bank()), false);
  assert.equal(await download("https://docs.example.com/a.pdf", docs(), bank()), false);
  assert.deepEqual(asked, []);
  await download(data, frame("https://ask.example.com/"));
  assert.deepEqual(asked, ["https://ask.example.com"]);

  // Nobody knows where these came from, and some site has a stricter rule.
  asked.length = 0;
  assert.equal(await download(data, frame("about:blank", "null"), bank()), true, "the strictest rule wins");
  assert.deepEqual(asked, []);
  await download(data, null);
  await download("blob:null/1f0c", null);
  await download(data, frame("about:blank", "null"));
  assert.deepEqual(asked, [data, "blob:null/1f0c", data]);
  runtime.confirmDownload = null;
  assert.equal(await download(data, null), true, "nobody to ask");
  for (const { pattern } of settings.getSettings().sitePermissions) settings.removeSitePermission(pattern);
  assert.equal(await download(data, null), false, "no rule to pass over");
});

test("Reading a tab's frames ends when the browser does not answer", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-electron-frames-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const fake = createFakeElectron();
  const runtime = new ElectronBrowserRuntime({
    userDataDir: path.join(tmpDir, "userData"),
    profileDir: path.join(tmpDir, "profile"),
    electronModules: fake.electron,
    cdpTimeoutMs: 30,
  });
  await runtime.launch({ initialUrl: "https://docs.example.com/" });
  const [[targetId, entry]] = runtime.targets;
  const dbg = entry.webContents.debugger;
  const sendCommand = dbg.sendCommand;
  const asked = [];
  let answers = false;
  dbg.sendCommand = async (method, params) => {
    if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "main", url: "https://docs.example.com/" } } };
    if (method !== "Target.setAutoAttach") return sendCommand(method, params);
    asked.push(params.filter);
    return answers ? {} : new Promise(() => {});
  };
  const ended = await Promise.race([
    runtime.readFrameTrees(targetId).then(() => "ended"),
    new Promise((resolve) => setTimeout(() => resolve("still waiting"), 500)),
  ]);
  assert.equal(ended, "ended");
  answers = true;
  await runtime.readFrameTrees(targetId);
  await runtime.readFrameTrees(targetId);
  assert.equal(asked.length, 2, "asked again after the failure, and then not any more");
  assert.deepEqual(asked[0], [{ type: "iframe", exclude: false }], "workers are left alone");
});
