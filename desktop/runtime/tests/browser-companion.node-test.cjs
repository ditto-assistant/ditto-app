"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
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
    isElectron: false,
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
  const mod = await import(path.join(repoRoot, "scripts/build-ditto-companion-extension.mjs"));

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
});
