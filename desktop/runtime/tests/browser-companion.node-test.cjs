"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { once } = require("node:events");
const {
  NATIVE_HOST_NAME,
  NativeMessageFrameReader,
  encodeNativeMessage,
  extensionOriginForId,
  validateExtensionToHostMessage,
  validateHostToExtensionMessage,
} = require("../src/browser-companion-protocol.cjs");
const {
  BrowserCompanionBridge,
  NATIVE_MANIFEST_FILENAME,
  PUBLISHED_COMPANION_EXTENSION_ID,
} = require("../src/browser-companion-bridge.cjs");
const { ComputerLocalPolicy } = require("../src/computer-local-policy.cjs");
const { LocalBrowserDriver } = require("../src/local-browser-driver.cjs");
const { createComputerRelayHost } = require("../computer-relay-host.cjs");

const EXT_ID_ALLOWED = "abcdefghijklmnopabcdefghijklmnop";
const EXT_ID_ROGUE = "ponmlkjihgfedcbaponmlkjihgfedcba";

function makeFakeRuntime(profileDir) {
  let running = true;
  let bridge = null;
  const cdpCalls = [];
  return {
    getProfileDir: () => profileDir,
    isRunning: () => running,
    setRunning: (val) => {
      running = val;
    },
    registerExtensionBridge: (b) => {
      bridge = b;
    },
    getRegisteredBridge: () => bridge,
    ensureRunning: async () => ({ running: true }),
    discoverBrowsers: () => ({ recommended: { binaryPath: "/fake/chrome", name: "Chrome" } }),
    sendCdp: async (method, params) => {
      cdpCalls.push({ method, params });
      if (method === "Target.getTargets") {
        return {
          targetInfos: [{ targetId: "t-1", type: "page", url: "https://example.com/", title: "Example" }],
        };
      }
      if (method === "Target.createTarget") {
        return { targetId: "t-store" };
      }
      if (method === "Target.attachToTarget") {
        return { sessionId: "s-1" };
      }
      if (method === "Target.getTargetInfo") {
        return { targetInfo: { targetId: "t-1", url: "https://example.com/", title: "Example" } };
      }
      return {};
    },
    stopAutomation: async () => ({ running: false }),
    cdpCalls,
  };
}

function makeFakeImporter(installedIds = new Set()) {
  const opened = [];
  return {
    isExtensionInstalled: (id) => installedIds.has(id),
    openExtensionInstallPage: async (id) => {
      opened.push(id);
      return {
        extensionId: id,
        storeUrl: `https://chromewebstore.google.com/detail/${id}`,
        targetId: "t-store",
      };
    },
    opened,
  };
}

function waitForMessage(messages, predicate, timeoutMs = 5_000) {
  const existing = messages.find(predicate);
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    const timer = setInterval(() => {
      const found = messages.find(predicate);
      if (found) {
        clearInterval(timer);
        resolve(found);
      } else if (Date.now() > deadline) {
        clearInterval(timer);
        reject(new Error(`Timed out waiting for native message. Got: ${JSON.stringify(messages)}`));
      }
    }, 20);
    timer.unref?.();
  });
}

test("companion protocol strictly rejects cookies, page content, URLs, and credentials", () => {
  // Valid state/control messages pass.
  assert.deepEqual(
    validateExtensionToHostMessage({ type: "control.take_over", id: "1", reason: "user_click" }),
    { type: "control.take_over", id: "1", reason: "user_click" },
  );
  assert.deepEqual(
    validateHostToExtensionMessage({
      type: "state.snapshot",
      state: {
        desktopOnline: true,
        relayConnected: true,
        browserRunning: true,
        browserControlEnabled: true,
        controlState: "agent",
        agentDriving: true,
        localStopped: false,
        localStoppedReason: "",
        activeTabIndices: [0, 2],
        taskLabel: "Research",
        computerId: "host:11111111-1111-1111-1111-111111111111",
        updatedAt: "2026-12-05T00:00:00.000Z",
      },
    }).type,
    "state.snapshot",
  );

  // Any cookie, page content, DOM, URL, or credential payload is rejected in BOTH directions.
  const forbiddenPayloads = [
    { type: "control.take_over", id: "1", cookies: "sid=secret" },
    { type: "control.take_over", id: "1", pageHtml: "<html>secret</html>" },
    { type: "control.hand_back", id: "2", pageContent: "bank balance $5000" },
    { type: "state.get", id: "3", url: "https://mail.google.com/secret" },
    { type: "control.stop", id: "4", token: "Bearer xyz" },
    { type: "control.stop", id: "5", password: "hunter2" },
    { type: "control.take_over", id: "6", headers: { cookie: "a=b" } },
    { type: "cookies.export", id: "7" },
    { type: "page.read", id: "8" },
  ];
  for (const bad of forbiddenPayloads) {
    assert.throws(() => validateExtensionToHostMessage(bad), /Disallowed|Unsupported|Unexpected/);
  }

  assert.throws(
    () =>
      validateHostToExtensionMessage({
        type: "state.snapshot",
        state: { desktopOnline: true, cookies: "a=b" },
      }),
    /Disallowed|Unexpected/,
  );
  assert.throws(
    () =>
      validateHostToExtensionMessage({
        type: "state.snapshot",
        state: { desktopOnline: true, pageText: "hello" },
      }),
    /Disallowed|Unexpected/,
  );
});

test("BrowserCompanionBridge registers profile-scoped manifest with exact allowed_origins and unregisters cleanly", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-comp-reg-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const profileDir = path.join(tmpDir, "browser-profile");
  const userDataDir = path.join(tmpDir, "user-data");
  const policy = new ComputerLocalPolicy({ userDataDir });
  policy.setBrowserControlEnabled(true);
  const runtime = makeFakeRuntime(profileDir);
  const installedIds = new Set();
  const importer = makeFakeImporter(installedIds);

  const bridge = new BrowserCompanionBridge({
    runtime,
    importer,
    localPolicy: policy,
    userDataDir,
    execPath: process.execPath,
    isElectron: true,
    publishedExtensionId: "",
    envExtensionId: "",
  });
  t.after(() => bridge.close());

  // Before configuration: publicationPending=true, not registered.
  const initial = bridge.status();
  assert.equal(initial.publicationPending, true);
  assert.equal(initial.nativeHostRegistered, false);
  assert.equal(initial.installed, false);
  await assert.rejects(() => bridge.registerNativeHost(), /not configured/i);

  // Reject invalid extension IDs.
  await assert.rejects(() => bridge.registerNativeHost("not-a-valid-id"), /Invalid Chrome extension ID/);

  // Register with valid 32-char extension ID.
  const registered = await bridge.registerNativeHost(EXT_ID_ALLOWED);
  assert.equal(registered.nativeHostRegistered, true);
  assert.equal(registered.extensionId, EXT_ID_ALLOWED);
  assert.equal(registered.bridgeListening, true);
  assert.deepEqual(registered.allowedOrigins, [extensionOriginForId(EXT_ID_ALLOWED)]);
  assert.equal(runtime.getRegisteredBridge(), bridge);

  // Verify manifest written strictly inside Ditto's profile NativeMessagingHosts dir.
  const manifestPath = path.join(profileDir, "NativeMessagingHosts", NATIVE_MANIFEST_FILENAME);
  assert.equal(registered.nativeHostManifestPath, manifestPath);
  assert.equal(fs.existsSync(manifestPath), true);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.name, NATIVE_HOST_NAME);
  assert.equal(manifest.type, "stdio");
  assert.deepEqual(manifest.allowed_origins, [`chrome-extension://${EXT_ID_ALLOWED}/`]);
  assert.equal(fs.existsSync(manifest.path), true);
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(manifestPath).mode & 0o777, 0o600);
    assert.equal(fs.statSync(manifest.path).mode & 0o777, 0o700);
    const nativeHost = spawn(manifest.path, [manifest.allowed_origins[0]], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    t.after(() => {
      if (nativeHost.exitCode === null) nativeHost.kill("SIGTERM");
    });
    const messages = [];
    const reader = new NativeMessageFrameReader({ onMessage: (message) => messages.push(message) });
    nativeHost.stdout.on("data", (chunk) => reader.push(chunk));
    const snapshot = await waitForMessage(messages, (message) => message.type === "state.snapshot");
    assert.equal(snapshot.state.desktopOnline, true);
    nativeHost.stdin.end();
    await once(nativeHost, "exit");
  }

  // Verify extension detection uses P4c importer seam.
  installedIds.add(EXT_ID_ALLOWED);
  assert.equal(bridge.status().installed, true);

  // Open install page delegates to P4c importer seam.
  const installRes = await bridge.openInstallPage();
  assert.equal(installRes.extensionId, EXT_ID_ALLOWED);
  assert.deepEqual(importer.opened, [EXT_ID_ALLOWED]);

  // Unregister removes manifest and launcher and detaches bridge.
  const unregistered = await bridge.unregisterNativeHost({ clearCustomExtensionId: true });
  assert.equal(unregistered.nativeHostRegistered, false);
  assert.equal(unregistered.bridgeListening, false);
  assert.equal(fs.existsSync(manifestPath), false);
  assert.equal(runtime.getRegisteredBridge(), null);
});

test("Native messaging stdio host round-trips Take over, Hand back, STOP, rejects rogue origin and disallowed payloads", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-comp-stdio-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const profileDir = path.join(tmpDir, "browser-profile");
  const userDataDir = path.join(tmpDir, "user-data");
  const policy = new ComputerLocalPolicy({ userDataDir });
  policy.setBrowserControlEnabled(true);
  const runtime = makeFakeRuntime(profileDir);
  const driver = new LocalBrowserDriver({ runtime, localPolicy: policy });

  const controlCalls = [];
  let localStopReason = "";
  const bridge = new BrowserCompanionBridge({
    runtime,
    driver,
    localPolicy: policy,
    userDataDir,
    execPath: process.execPath,
    isElectron: false,
    onControlAction: async (action, params) => {
      controlCalls.push({ action, params });
      return { ok: true, state: action === "take-over" ? "human" : "agent" };
    },
    onLocalStop: async (reason) => {
      localStopReason = reason;
      policy.stop(reason);
      await driver.stopAutomation(reason);
    },
  });
  t.after(() => bridge.close());

  await bridge.registerNativeHost(EXT_ID_ALLOWED);
  const manifest = JSON.parse(fs.readFileSync(bridge.getNativeManifestPath(), "utf8"));

  // 1. Spawn the registered launcher as a ROGUE extension origin -> MUST be rejected immediately.
  const rogueChild = spawn(manifest.path, [extensionOriginForId(EXT_ID_ROGUE)], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  const rogueMsgs = [];
  const rogueReader = new NativeMessageFrameReader({
    onMessage: (m) => rogueMsgs.push(m),
  });
  rogueChild.stdout.on("data", (chunk) => rogueReader.push(chunk));
  const [rogueExitCode] = await once(rogueChild, "exit");
  assert.equal(rogueExitCode, 1);
  assert.equal(rogueMsgs.length, 1);
  assert.equal(rogueMsgs[0].type, "error");
  assert.equal(rogueMsgs[0].code, "origin_forbidden");
  assert.equal(bridge.status().bridgeConnected, false);

  // 2. Spawn the registered launcher as the ALLOWED extension origin -> full round trip.
  const child = spawn(manifest.path, [extensionOriginForId(EXT_ID_ALLOWED)], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  t.after(() => {
    if (child.exitCode === null) child.kill("SIGTERM");
  });
  const msgs = [];
  const reader = new NativeMessageFrameReader({
    onMessage: (m) => msgs.push(m),
    onError: (err) => assert.fail(`Unexpected native framing error: ${err.message}`),
  });
  child.stdout.on("data", (chunk) => reader.push(chunk));

  // Initial snapshot arrives automatically on bridge connect.
  const initialSnap = await waitForMessage(msgs, (m) => m.type === "state.snapshot");
  assert.equal(initialSnap.state.desktopOnline, true);
  assert.equal(initialSnap.state.controlState, "agent");
  assert.equal(bridge.status().bridgeConnected, true);

  // Driver activity pushes live agentDriving + activeTabIndices to the extension.
  bridge.updateDriverActivity({ driving: true, activeTabIndices: [0], taskLabel: "Flights" });
  const drivingSnap = await waitForMessage(
    msgs,
    (m) => m.type === "state.snapshot" && m.state.agentDriving === true,
  );
  assert.deepEqual(drivingSnap.state.activeTabIndices, [0]);
  assert.equal(drivingSnap.state.taskLabel, "Flights");

  // Disallowed payload (cookies / page HTML) is rejected at the stdio host boundary.
  child.stdin.write(
    encodeNativeMessage({
      type: "control.take_over",
      id: "bad-1",
      cookies: "session=supersecret",
    }),
  );
  const badRes = await waitForMessage(msgs, (m) => m.type === "error" && m.id === "bad-1");
  assert.equal(badRes.code, "disallowed_payload");
  assert.equal(controlCalls.length, 0);

  // Take over round-trip pauses LocalBrowserDriver and calls P3 take-over endpoint.
  child.stdin.write(encodeNativeMessage({ type: "control.take_over", id: "ctrl-1", reason: "qa_takeover" }));
  const takeOverRes = await waitForMessage(msgs, (m) => m.type === "control.result" && m.id === "ctrl-1");
  assert.equal(takeOverRes.ok, true);
  assert.equal(takeOverRes.controlState, "human");
  assert.equal(controlCalls[0].action, "take-over");
  assert.equal(driver.isHumanControlActive(), true);

  // While human holds control, agent browser calls are refused locally.
  const blockedCall = await driver.call("computer_browser", { action: "snapshot" });
  assert.equal(blockedCall.isError, true);
  assert.equal(blockedCall.structuredContent.code, "human_control_active");

  // Hand back round-trip calls P3 hand-back endpoint and resumes driver.
  child.stdin.write(encodeNativeMessage({ type: "control.hand_back", id: "ctrl-2", note: "done" }));
  const handBackRes = await waitForMessage(msgs, (m) => m.type === "control.result" && m.id === "ctrl-2");
  assert.equal(handBackRes.ok, true);
  assert.equal(handBackRes.controlState, "agent");
  assert.equal(controlCalls[1].action, "hand-back");
  assert.equal(driver.isHumanControlActive(), false);

  // STOP round-trip triggers Mac-local kill switch; subsequent Hand back is refused.
  child.stdin.write(encodeNativeMessage({ type: "control.stop", id: "ctrl-3", reason: "qa_stop" }));
  const stopRes = await waitForMessage(msgs, (m) => m.type === "control.result" && m.id === "ctrl-3");
  assert.equal(stopRes.ok, true);
  assert.equal(stopRes.localStopped, true);
  assert.equal(localStopReason, "qa_stop");
  assert.equal(policy.status().localStopped, true);

  child.stdin.write(encodeNativeMessage({ type: "control.hand_back", id: "ctrl-4" }));
  const blockedHandBack = await waitForMessage(msgs, (m) => m.type === "control.result" && m.id === "ctrl-4");
  assert.equal(blockedHandBack.ok, false);
  assert.equal(blockedHandBack.code, "local_stopped");

  child.stdin.end();
  await once(child, "exit");
});

test("computerRelayHost.callControlEndpoint calls P3 take-over and hand-back endpoints with bearer token", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-relay-ctrl-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const requests = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString("utf8");
    });
    req.on("end", () => {
      requests.push({
        method: req.method,
        url: req.url,
        auth: req.headers.authorization,
        body: body ? JSON.parse(body) : {},
      });
      const state = req.url.endsWith("/take-over") ? "human" : "agent";
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ computerId: "host:11111111-1111-1111-1111-111111111111", state }));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((r) => server.close(r)));
  const apiBase = `http://127.0.0.1:${server.address().port}`;

  class FakeWS {
    static OPEN = 1;
    constructor() {
      this.readyState = FakeWS.OPEN;
      this.handlers = new Map();
      setTimeout(() => {
        this.emit("open");
        this.emit(
          "message",
          JSON.stringify({
            type: "ready",
            leaseID: "22222222-2222-2222-2222-222222222222",
            hostId: "11111111-1111-1111-1111-111111111111",
            computerId: "host:11111111-1111-1111-1111-111111111111",
          }),
        );
      }, 5);
    }
    on(ev, fn) {
      this.handlers.set(ev, fn);
    }
    emit(ev, ...args) {
      this.handlers.get(ev)?.(...args);
    }
    send() {}
    ping() {}
    terminate() {
      this.readyState = 3;
    }
  }

  const host = createComputerRelayHost({
    userDataDir: tmpDir,
    allowLocal: true,
    getComputerService: () => ({ enabled: true }),
    getDeviceIdentity: async () => ({
      hasKey: true,
      deviceId: "dev-1",
      hostId: "11111111-1111-1111-1111-111111111111",
    }),
    WebSocketImpl: FakeWS,
  });
  t.after(() => host.close());

  const linked = await host.handle("link", "uid-1", "tok-initial-12345678901234567890", apiBase);
  assert.equal(linked.ok, true);
  assert.equal(linked.value.connected, true);

  // Update token without dropping the active WebSocket.
  const refreshed = await host.handle(
    "update-token",
    "uid-1",
    "tok-refreshed-12345678901234567890",
    apiBase,
  );
  assert.equal(refreshed.ok, true);

  const takeOver = await host.callControlEndpoint("take-over", { reason: "side_panel" });
  assert.equal(takeOver.ok, true);
  assert.equal(takeOver.localOnly, false);
  assert.equal(takeOver.state, "human");

  const handBack = await host.callControlEndpoint("hand-back", { note: "all set" });
  assert.equal(handBack.ok, true);
  assert.equal(handBack.state, "agent");

  assert.equal(requests.length, 2);
  assert.equal(
    requests[0].url,
    "/api/v5/computers/host%3A11111111-1111-1111-1111-111111111111/control/take-over",
  );
  assert.equal(requests[0].auth, "Bearer tok-refreshed-12345678901234567890");
  assert.equal(
    requests[1].url,
    "/api/v5/computers/host%3A11111111-1111-1111-1111-111111111111/control/hand-back",
  );
});

test("reproducible Chrome Web Store packager validates narrow permissions and emits identical SHA-256", async (t) => {
  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-ext-pkg-"));
  t.after(() => fs.rmSync(tmpOut, { recursive: true, force: true }));

  const repoRoot = path.resolve(__dirname, "../../..");
  const mod = await import(
    pathToFileURL(path.join(repoRoot, "scripts/build-ditto-companion-extension.mjs")).href,
  );

  const r1 = mod.packageCompanionExtension({
    extensionDir: path.join(repoRoot, "extensions/ditto-companion"),
    outDir: tmpOut,
    verify: true,
  });
  const r2 = mod.packageCompanionExtension({
    extensionDir: path.join(repoRoot, "extensions/ditto-companion"),
    outDir: tmpOut,
    verify: true,
  });

  assert.equal(r1.sha256, r2.sha256);
  assert.ok(r1.bytes > 1000);
  assert.equal(fs.existsSync(r1.zipPath), true);
  assert.equal(fs.existsSync(r1.shaPath), true);

  for (const version of ["0.0.0", "01.0.0", "3.65536.0", "3.1.0-beta"]) {
    assert.throws(
      () => mod.packageCompanionExtension({ outDir: tmpOut, version }),
      /Invalid extension version/,
    );
  }

  // Manifest validator refuses debugger permission or externally_connectable.
  assert.throws(
    () =>
      mod.validateCompanionManifest(
        {
          manifest_version: 3,
          version: "0.1.0",
          permissions: ["sidePanel", "tabGroups", "nativeMessaging", "debugger"],
          content_security_policy: {
            extension_pages: "script-src 'self'; object-src 'self'; frame-src https://app.heyditto.ai; connect-src 'none'",
          },
        },
        path.join(repoRoot, "extensions/ditto-companion"),
      ),
    /Forbidden extension permission "debugger"/,
  );
  assert.throws(
    () =>
      mod.validateCompanionManifest(
        {
          manifest_version: 3,
          version: "0.1.0",
          permissions: ["sidePanel", "tabGroups", "nativeMessaging"],
          externally_connectable: { matches: ["https://*.heyditto.ai/*"] },
        },
        path.join(repoRoot, "extensions/ditto-companion"),
      ),
    /externally_connectable/,
  );

  const extensionDir = path.join(repoRoot, "extensions/ditto-companion");
  const manifest = JSON.parse(fs.readFileSync(path.join(extensionDir, "manifest.json"), "utf8"));
  assert.throws(
    () => mod.validateCompanionManifest({ ...manifest, host_permissions: [] }, extensionDir),
    /host permissions must be exactly/,
  );
  assert.throws(
    () =>
      mod.validateCompanionManifest(
        { ...manifest, host_permissions: [...manifest.host_permissions, "<all_urls>"] },
        extensionDir,
      ),
    /host permissions must be exactly/,
  );
  assert.throws(
    () =>
      mod.validateCompanionManifest(
        { ...manifest, optional_host_permissions: ["https://*.heyditto.ai/*"] },
        extensionDir,
      ),
    /host permissions must be exactly/,
  );

  // Source invariant validator blocks fetch() and window message listeners.
  assert.throws(
    () =>
      mod.validateExtensionSourceInvariants([
        { name: "background.js", data: Buffer.from("fetch('https://example.com')", "utf8") },
      ]),
    /zero-network invariant/,
  );
  assert.throws(
    () =>
      mod.validateExtensionSourceInvariants([
        {
          name: "sidepanel.js",
          data: Buffer.from('window.addEventListener("message", () => {})', "utf8"),
        },
      ]),
    /Hacktron Atlas invariant/,
  );
  // CSP validator rejects extra frame-src origins and duplicate directives.
  assert.throws(
    () =>
      mod.validateCompanionManifest(
        {
          manifest_version: 3,
          version: "0.1.0",
          permissions: ["sidePanel", "tabGroups", "nativeMessaging"],
          host_permissions: ["https://app.heyditto.ai/*"],
          content_security_policy: {
            extension_pages:
              "script-src 'self'; object-src 'self'; frame-src https://app.heyditto.ai https://evil.example; connect-src 'none'",
          },
        },
        path.join(repoRoot, "extensions/ditto-companion"),
      ),
    /CSP is too weak/,
  );
});

test("Chrome Web Store package contains only the root manifest.json", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-ext-manifest-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repoRoot = path.resolve(__dirname, "../../..");
  const mod = await import(
    pathToFileURL(path.join(repoRoot, "scripts/build-ditto-companion-extension.mjs")).href,
  );
  const rendererDir = path.join(tmp, "renderer");
  const rendererPage = path.join(rendererDir, "extensions/ditto-companion");
  const wavegrids = path.join(rendererDir, "assets/brand-kit/wavegrids");
  fs.mkdirSync(rendererPage, { recursive: true });
  fs.mkdirSync(wavegrids, { recursive: true });
  fs.writeFileSync(path.join(rendererPage, "renderer.html"), "<!doctype html>");
  fs.writeFileSync(path.join(rendererDir, "chrome-app-version.txt"), "3.323.0");
  fs.writeFileSync(path.join(rendererDir, "assets/main-test.js"), "export {}");
  fs.writeFileSync(path.join(wavegrids, "manifest.json"), "{}");
  fs.writeFileSync(path.join(wavegrids, "example.png"), "poster");
  const options = {
    extensionDir: path.join(repoRoot, "extensions/ditto-companion"),
    outDir: tmp,
    rendererDir,
  };
  const result = mod.packageCompanionExtension(options);
  assert.equal(result.version, "3.323.0");
  assert.equal(result.zipName, "ditto-companion-3.323.0.zip");
  assert.equal(mod.packageCompanionExtension({ ...options, version: "3.323.0" }).sha256, result.sha256);
  assert.throws(
    () => mod.packageCompanionExtension({ ...options, version: "3.324.0" }),
    /Renderer version 3\.323\.0 does not match requested release/,
  );
  const archive = fs.readFileSync(result.zipPath);
  assert.equal(archive.includes("chrome-app-version.txt"), false);
  assert.equal(archive.includes("assets/brand-kit/wavegrids/manifest.json"), false);
  assert.equal(archive.includes("assets/brand-kit/wavegrids/example.png"), true);

  fs.writeFileSync(path.join(rendererDir, "assets/manifest.json"), "{}");
  assert.throws(
    () => mod.packageCompanionExtension(options),
    /only the root manifest\.json\. Found assets\/manifest\.json/,
  );
});

test("companion bridge hardens UTF-8 token auth, unauthenticated client counts, paused hand-back, and local STOP resume", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-companion-harden-"));
  const profileDir = path.join(tmpDir, "profile");
  const userDataDir = path.join(tmpDir, "userdata");
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(userDataDir, { recursive: true });

  const runtime = makeFakeRuntime(profileDir);
  const policy = new ComputerLocalPolicy({ userDataDir });
  policy.setBrowserControlEnabled(true);
  const driver = new LocalBrowserDriver({ runtime, localPolicy: policy, autoLaunch: false });

  let nextHandBackState = "paused";
  const bridge = new BrowserCompanionBridge({
    runtime,
    driver,
    localPolicy: policy,
    userDataDir,
    isElectron: false,
    execPath: process.execPath,
    onControlAction: async (action) => {
      if (action === "hand-back") {
        return { ok: true, localOnly: false, state: nextHandBackState };
      }
      return { ok: true, localOnly: false, state: "human" };
    },
  });
  t.after(async () => {
    await bridge.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  await bridge.registerNativeHost(EXT_ID_ALLOWED);

  // Unauthenticated socket must NOT flip bridgeConnected to true, and a 64-char
  // multi-byte UTF-8 token must be rejected cleanly without crashing.
  const sock = net.createConnection({ path: bridge.socketPath });
  await once(sock, "connect");
  assert.equal(bridge.status().bridgeConnected, false);
  assert.equal(bridge.status().connectedClients, 0);

  const errorPromise = new Promise((resolve) => {
    let buf = "";
    sock.on("data", (d) => {
      buf += d.toString("utf8");
      if (buf.includes("\n")) resolve(JSON.parse(buf.trim()));
    });
  });
  sock.write(
    `${JSON.stringify({
      type: "bridge.auth",
      token: "é".repeat(64),
      origin: extensionOriginForId(EXT_ID_ALLOWED),
    })}\n`,
  );
  const errFrame = await errorPromise;
  assert.equal(errFrame.type, "bridge.error");
  assert.equal(errFrame.code, "unauthorized");
  sock.destroy();

  // Hand-back returning backend state="paused" must preserve paused + keep humanControlActive.
  await bridge.handleTakeOver({ reason: "test" });
  assert.equal(driver.isHumanControlActive(), true);
  const hbPaused = await bridge.handleHandBack({ note: "paused check" });
  assert.equal(hbPaused.ok, true);
  assert.equal(hbPaused.controlState, "paused");
  assert.equal(driver.isHumanControlActive(), true);

  // Hand-back returning backend state="agent" lifts humanControlActive.
  nextHandBackState = "agent";
  const hbAgent = await bridge.handleHandBack({ note: "resume check" });
  assert.equal(hbAgent.ok, true);
  assert.equal(hbAgent.controlState, "agent");
  assert.equal(driver.isHumanControlActive(), false);

  // Local STOP followed by Mac-local Resume lifts humanControlActive so agent can run again.
  await bridge.handleStop({ reason: "test_stop" });
  assert.equal(policy.status().localStopped, true);
  assert.equal(driver.isHumanControlActive(), true);
  policy.resume();
  bridge.updateLocalPolicyState();
  assert.equal(policy.status().localStopped, false);
  assert.equal(driver.isHumanControlActive(), false);
  assert.equal(bridge.status().controlState, "agent");
});

test("relay host rejects HTTP 403 take-over cleanly and reports update-token credentials mismatch", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-relay-403-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const srv = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      if (req.url?.includes("/control/take-over")) {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ message: "Forbidden" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  srv.listen(0, "127.0.0.1");
  await once(srv, "listening");
  t.after(() => new Promise((r) => srv.close(r)));
  const apiBase = `http://127.0.0.1:${srv.address().port}`;

  const sentFrames = [];
  class FakeWS {
    static OPEN = 1;
    constructor() {
      this.readyState = FakeWS.OPEN;
      this.handlers = new Map();
      queueMicrotask(() => {
        this.emit("open");
        this.emit(
          "message",
          JSON.stringify({
            type: "ready",
            leaseID: "22222222-2222-2222-2222-222222222222",
            hostId: "11111111-1111-1111-1111-111111111111",
            computerId: "host:11111111-1111-1111-1111-111111111111",
          }),
        );
      });
    }
    on(ev, fn) {
      this.handlers.set(ev, fn);
    }
    emit(ev, ...args) {
      this.handlers.get(ev)?.(...args);
    }
    send(payload) {
      try {
        sentFrames.push(JSON.parse(String(payload)));
      } catch {
        // ignore non-json
      }
    }
    ping() {}
    terminate() {
      this.readyState = 3;
    }
  }

  const host = createComputerRelayHost({
    userDataDir: tmpDir,
    allowLocal: true,
    getComputerService: () => ({ enabled: true }),
    getDeviceIdentity: async () => ({
      hasKey: true,
      deviceId: "dev-1",
      hostId: "11111111-1111-1111-1111-111111111111",
    }),
    WebSocketImpl: FakeWS,
  });
  t.after(() => host.close());

  const linked = await host.handle(
    "link",
    "uid-1",
    "tok-initial-12345678901234567890",
    apiBase,
  );
  assert.equal(linked.ok, true);
  sentFrames.length = 0;

  const denied = await host.callControlEndpoint("take-over", { reason: "test" });
  assert.equal(denied.ok, false);
  assert.equal(denied.code, "http_403");
  assert.equal(
    sentFrames.some((f) => f?.type === "control.local_input"),
    false,
  );

  const mismatch = await host.handle(
    "update-token",
    "uid-other",
    "tok-new-12345678901234567890",
    apiBase,
  );
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, "credentials_mismatch");
});

test("companion bridge handles split UTF-8 chunks, concurrent register, cached activity emits, and revocation gating", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-companion-pr-fixes-"));
  const profileDir = path.join(tmpDir, "profile");
  const userDataDir = path.join(tmpDir, "userdata");
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(userDataDir, { recursive: true });

  const runtime = makeFakeRuntime(profileDir);
  let installCheckCalls = 0;
  const importer = {
    isExtensionInstalled: () => {
      installCheckCalls += 1;
      return true;
    },
  };
  let revoked = false;
  const receivedReasons = [];
  const bridge = new BrowserCompanionBridge({
    runtime,
    importer,
    userDataDir,
    isElectron: false,
    execPath: process.execPath,
    isRevoked: () => revoked,
    onControlAction: async (_action, params) => {
      if (params?.reason) receivedReasons.push(params.reason);
      return { ok: true, localOnly: false, state: "human" };
    },
  });
  t.after(async () => {
    await bridge.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // Concurrent registerNativeHost calls must share one listening socket server.
  await Promise.all([
    bridge.registerNativeHost(EXT_ID_ALLOWED),
    bridge.registerNativeHost(EXT_ID_ALLOWED),
  ]);
  const callsAfterRegister = installCheckCalls;

  // Repeated activity updates must reuse cached install/manifest state.
  bridge.updateDriverActivity({ driving: true, activeTabIndices: [0], taskLabel: "A" });
  bridge.updateDriverActivity({ driving: false, activeTabIndices: [], taskLabel: "" });
  assert.equal(installCheckCalls, callsAfterRegister);

  // Split multibyte UTF-8 sequence across socket chunks must preserve original text.
  const sock = net.createConnection({ path: bridge.socketPath });
  await once(sock, "connect");
  const received = [];
  let lineBuf = "";
  sock.on("data", (d) => {
    lineBuf += d.toString("utf8");
    let idx = lineBuf.indexOf("\n");
    while (idx !== -1) {
      received.push(JSON.parse(lineBuf.slice(0, idx)));
      lineBuf = lineBuf.slice(idx + 1);
      idx = lineBuf.indexOf("\n");
    }
  });
  sock.write(
    `${JSON.stringify({
      type: "bridge.auth",
      token: bridge.bridgeToken,
      origin: extensionOriginForId(EXT_ID_ALLOWED),
    })}\n`,
  );
  await waitForMessage(received, (m) => m.type === "bridge.ready");

  const payloadBuf = Buffer.from(
    `${JSON.stringify({ type: "control.take_over", id: "utf8-1", reason: "café ✓" })}\n`,
    "utf8",
  );
  const splitAt = payloadBuf.indexOf(0xc3) + 1;
  sock.write(payloadBuf.subarray(0, splitAt));
  sock.write(payloadBuf.subarray(splitAt));
  const res = await waitForMessage(received, (m) => m.type === "control.result" && m.id === "utf8-1");
  assert.equal(res.ok, true);
  assert.equal(receivedReasons[0], "café ✓");

  // During device revocation, take-over, hand-back, and control-state sync are blocked.
  revoked = true;
  const revTakeOver = await bridge.handleTakeOver({ reason: "after_revoke" });
  assert.equal(revTakeOver.ok, false);
  assert.equal(revTakeOver.code, "device_revoked");
  const revHandBack = await bridge.handleHandBack({ note: "after_revoke" });
  assert.equal(revHandBack.ok, false);
  assert.equal(revHandBack.code, "device_revoked");
  bridge.updateControlState("agent");
  assert.equal(bridge.status().controlState, "paused");

  sock.destroy();
});

test("Chrome email return scrubs the code for success, rejection and a closed panel", async () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, "../../../extensions/ditto-companion/chrome-email-return.js"),
    "utf8",
  );
  const pathname = "/chrome-email-sign-in.html";
  for (const outcome of ["success", "rejected", "closed", "invalidated", "no-state"]) {
    const href = `https://auth.heyditto.ai${pathname}?oobCode=fixture${outcome === "no-state" ? "" : "&state=request"}`;
    const status = {};
    const replacements = [];
    const messages = [];
    require("node:vm").runInNewContext(source, {
      URL,
      location: { href },
      history: { replaceState: (_, __, value) => replacements.push(value) },
      document: { getElementById: () => status },
      chrome: { runtime: { sendMessage(message) {
        messages.push(message.href);
        if (outcome === "invalidated") throw new Error("context invalidated");
        if (outcome === "closed") return Promise.reject(new Error("no receiver"));
        return Promise.resolve(outcome === "success");
      } } },
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(messages, outcome === "no-state" ? [] : [href]);
    assert.deepEqual(replacements, [pathname]);
    assert.match(status.textContent, outcome === "success" ? /Return to/ : /Request a new link/);
  }
});

test("PUBLISHED_COMPANION_EXTENSION_ID defaults to the Chrome Web Store ID (DITTO-3656)", async (t) => {
  assert.equal(PUBLISHED_COMPANION_EXTENSION_ID, "mfomnbkcgpacpknanlcfhbcofpcjjhoh");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-companion-published-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const profileDir = path.join(tmpDir, "browser-profile");
  const userDataDir = path.join(tmpDir, "user-data");
  const runtime = makeFakeRuntime(profileDir);
  const bridge = new BrowserCompanionBridge({
    runtime,
    importer: makeFakeImporter(),
    userDataDir,
    envExtensionId: "",
  });
  t.after(() => bridge.close());

  const initial = bridge.status();
  assert.equal(initial.publicationPending, false);
  assert.equal(initial.extensionId, "mfomnbkcgpacpknanlcfhbcofpcjjhoh");
  assert.equal(initial.extensionIdSource, "published");

  const registered = await bridge.registerNativeHost();
  assert.equal(registered.nativeHostRegistered, true);
  assert.equal(registered.extensionId, "mfomnbkcgpacpknanlcfhbcofpcjjhoh");
  assert.deepEqual(registered.allowedOrigins, [
    "chrome-extension://mfomnbkcgpacpknanlcfhbcofpcjjhoh/",
  ]);

  // Environment override (DITTO_COMPANION_EXTENSION_ID) still takes precedence
  // over the pinned store ID for local unpacked development and QA.
  const envBridge = new BrowserCompanionBridge({
    runtime: makeFakeRuntime(path.join(tmpDir, "env-profile")),
    importer: makeFakeImporter(),
    userDataDir: path.join(tmpDir, "env-user-data"),
    envExtensionId: EXT_ID_ALLOWED,
  });
  t.after(() => envBridge.close());
  assert.equal(envBridge.status().extensionId, EXT_ID_ALLOWED);
  assert.equal(envBridge.status().extensionIdSource, "env");
  const envRegistered = await envBridge.registerNativeHost();
  assert.equal(envRegistered.nativeHostRegistered, true);
  assert.equal(envRegistered.extensionId, EXT_ID_ALLOWED);
  assert.deepEqual(envRegistered.allowedOrigins, [extensionOriginForId(EXT_ID_ALLOWED)]);
});

test("Chrome extension packager and ZIP scanner reject remotely hosted script URLs (DITTO-4977)", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-ext-remote-code-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const repoRoot = path.resolve(__dirname, "../../..");
  const packager = await import(
    pathToFileURL(path.join(repoRoot, "scripts/build-ditto-companion-extension.mjs")).href,
  );
  const checker = await import(
    pathToFileURL(path.join(repoRoot, "scripts/release/check-chrome-extension-remote-code.mjs")).href,
  );

  const forbiddenSamples = [
    'const gapi = "https://apis.google.com/js/api.js";',
    'const r1 = "https://www.google.com/recaptcha/api.js";',
    'const r2 = "https://www.google.com/recaptcha/enterprise.js?render=key";',
    'const gstatic = "https://www.gstatic.com/firebasejs/12.0.0/firebase-app.js";',
    'const gtm = "https://www.googletagmanager.com/gtag/js?id=G-123";',
    'const cdn = "https://unpkg.com/chevrotain@7.1.2/diagrams/vendor/railroad-diagrams.js";',
    '<script src="https://example.com/remote.js"></script>',
    'importScripts("https://example.com/worker.js");',
    'import("https://example.com/mod.mjs");',
  ];

  for (const sample of forbiddenSamples) {
    assert.throws(
      () =>
        packager.validateNoRemoteHostedCode([
          { name: "assets/boot-test.js", data: Buffer.from(sample, "utf8") },
        ]),
      /remotely hosted code check failed/,
      `Expected remote code check to reject: ${sample}`,
    );
  }

  // Clean entries pass both the packager and standalone ZIP checker.
  const rendererDir = path.join(tmp, "renderer");
  const rendererPage = path.join(rendererDir, "extensions/ditto-companion");
  fs.mkdirSync(rendererPage, { recursive: true });
  fs.mkdirSync(path.join(rendererDir, "assets"), { recursive: true });
  fs.writeFileSync(path.join(rendererPage, "renderer.html"), "<!doctype html><script type='module' src='/assets/main-clean.js'></script>");
  fs.writeFileSync(path.join(rendererDir, "chrome-app-version.txt"), "3.517.1");
  fs.writeFileSync(
    path.join(rendererDir, "assets/main-clean.js"),
    'export const api = "https://identitytoolkit.googleapis.com/v1/accounts";',
  );

  const packaged = packager.packageCompanionExtension({
    extensionDir: path.join(repoRoot, "extensions/ditto-companion"),
    outDir: tmp,
    rendererDir,
    verify: true,
  });
  const checked = checker.verifyExtensionZipNoRemoteCode(packaged.zipPath);
  assert.ok(checked.fileCount > 0);

  // A ZIP containing a remote script URL fails the standalone ZIP checker too.
  const dirtyZipPath = path.join(tmp, "dirty.zip");
  fs.writeFileSync(
    dirtyZipPath,
    packager.buildDeterministicZip([
      {
        name: "assets/boot-dirty.js",
        data: Buffer.from('const u = "https://apis.google.com/js/api.js";', "utf8"),
      },
    ]),
  );
  assert.throws(
    () => checker.verifyExtensionZipNoRemoteCode(dirtyZipPath),
    /remotely hosted code check failed/,
  );
});
