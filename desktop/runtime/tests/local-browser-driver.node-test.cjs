"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const vm = require("node:vm");
const { WebSocketServer } = require("ws");
const { ComputerLocalPolicy } = require("../src/computer-local-policy.cjs");
const { ComputerLiveStreamManager } = require("../src/computer-live-stream.cjs");
const { ComputerRelay } = require("../src/computer-relay.cjs");
const { LocalBrowserDriver } = require("../src/local-browser-driver.cjs");

function createStubBrowserRuntime({ initialUrl = "https://docs.example.com/guide", initialTitle = "Docs" } = {}) {
  const events = new Map();
  let currentUrl = initialUrl;
  let currentTitle = initialTitle;
  let screencastStarted = false;
  let screencastStopped = false;
  let screencastAcks = [];
  let automationStopped = false;
  const tabs = [{ targetId: "tab-1", type: "page", url: currentUrl, title: currentTitle }];
  const frames = []; // embedded in the first tab: a URL, or { url, securityOrigin, name }
  const blank = { securityOrigin: "://" }; // who wrote a blank first tab
  const aimedFrame = { id: "", hasFocus: false }; // the frame under the pointer, or with the keyboard focus
  const frameTrees = new Map(); // session -> frame tree of a frame in its own process
  const asFrame = (frame, i) => ({ id: `child-${i}`, ...(typeof frame === "string" ? { url: frame } : frame) });

  return {
    frames,
    blank,
    aimedFrame,
    frameTrees,
    get state() {
      return { currentUrl, currentTitle, screencastStarted, screencastStopped, screencastAcks, automationStopped, tabs };
    },
    setCurrentUrl(url, title = "Changed") {
      currentUrl = url;
      currentTitle = title;
      tabs[0].url = url;
      tabs[0].title = title;
    },
    emitEvent(method, params, sessionId = "sess-tab-1") {
      for (const fn of events.get(method) || []) fn(params, sessionId);
    },
    isRunning() {
      return !automationStopped;
    },
    discoverBrowsers() {
      return { recommended: { binaryPath: "/fake/chrome", name: "Google Chrome" } };
    },
    async ensureRunning() {
      automationStopped = false;
      return { running: true };
    },
    onCdpEvent(method, fn) {
      let set = events.get(method);
      if (!set) {
        set = new Set();
        events.set(method, set);
      }
      set.add(fn);
      return () => set.delete(fn);
    },
    async stopAutomation() {
      automationStopped = true;
    },
    async sendCdp(method, params = {}, { sessionId = "" } = {}) {
      switch (method) {
        case "Target.getTargets":
          return { targetInfos: tabs.map((t) => ({ ...t })) };
        case "Target.getTargetInfo":
          return { targetInfo: { ...(tabs.find((t) => t.targetId === params?.targetId) || tabs[0]) } };
        case "Target.attachToTarget":
          return { sessionId: `sess-${params.targetId}` };
        case "Page.getFrameTree":
          if (frameTrees.has(sessionId)) return { frameTree: frameTrees.get(sessionId) };
          return {
            frameTree: {
              frame: {
                id: "tab-1",
                url: currentUrl,
                securityOrigin: currentUrl === "about:blank" ? blank.securityOrigin : new URL(currentUrl).origin,
              },
              childFrames: frames.map((frame, i) => ({ frame: asFrame(frame, i) })),
            },
          };
        case "Target.createTarget": {
          const next = { targetId: `tab-${tabs.length + 1}`, type: "page", url: params.url || "about:blank", title: "New Tab" };
          tabs.push(next);
          return { targetId: next.targetId };
        }
        case "Target.closeTarget": {
          const idx = tabs.findIndex((t) => t.targetId === params.targetId);
          if (idx >= 0) tabs.splice(idx, 1);
          return { success: true };
        }
        case "Page.navigate":
          currentUrl = params.url;
          tabs[0].url = params.url;
          return { frameId: "f-1" };
        case "Runtime.evaluate": {
          const expr = String(params.expression || "");
          if (expr === "document.readyState") return { result: { value: "complete" } };
          if (expr === "document.hasFocus()") return { result: { value: Boolean(params.contextId) && aimedFrame.hasFocus } };
          if (params.returnByValue === false) return { result: aimedFrame.id ? { objectId: "hit" } : {} };
          if (expr.includes("sensitivePageKind")) {
            return {
              result: {
                value: {
                  href: currentUrl,
                  title: currentTitle,
                  elementLabel: "Continue",
                  elementRole: "button",
                  isSecureField: currentUrl.includes("/login"),
                  sensitivePageKind: currentUrl.includes("/login") ? "login" : "",
                },
              },
            };
          }
          if (expr.includes("data-ditto-ref") && expr.includes("scrollIntoView")) {
            return { result: { value: { x: 120, y: 240, tag: "button", isSecureField: false } } };
          }
          if (expr.includes("text_total_chars")) {
            return {
              result: {
                value: {
                  url: currentUrl,
                  title: currentTitle,
                  text: "Hello docs page",
                  text_total_chars: 15,
                  text_truncated: false,
                  elements: [{ ref: "e1", tag: "button", role: "button", label: "Continue" }],
                },
              },
            };
          }
          if (expr.includes("location.href")) return { result: { value: currentUrl } };
          if (expr.includes("document.title")) return { result: { value: currentTitle } };
          return { result: { value: null } };
        }
        case "Accessibility.getFullAXTree":
          return { nodes: [{ role: { value: "button" }, name: { value: "Continue" } }] };
        case "DOM.describeNode":
          return { node: aimedFrame.id ? { nodeName: "IFRAME", frameId: aimedFrame.id } : { nodeName: "BUTTON" } };
        case "DOM.getNodeForLocation":
          return { backendNodeId: 1, frameId: "tab-1" };
        case "Page.createIsolatedWorld":
          return { executionContextId: params.frameId === "tab-1" ? 0 : 7 };
        case "Page.getLayoutMetrics":
          return { cssVisualViewport: { pageX: 0, pageY: 0, scale: 1 } };
        case "Page.startScreencast":
          screencastStarted = true;
          return {};
        case "Page.screencastFrameAck":
          screencastAcks.push(params.sessionId);
          return {};
        case "Page.stopScreencast":
          screencastStopped = true;
          return {};
        case "Page.captureScreenshot":
          return { data: Buffer.from("fake-jpeg").toString("base64") };
        default:
          return {};
      }
    },
  };
}

test("LocalBrowserDriver enforces real CDP origin, TOCTOU expectedOrigin, local denied origins/schemes, and kill switch", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-lbd-policy-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
  assert.equal(policy.status().browserControlEnabled, false, "browser control must default OFF");
  policy.setBrowserControlEnabled(true);
  const rt = createStubBrowserRuntime({ initialUrl: "https://docs.example.com/guide" });
  const driver = new LocalBrowserDriver({ runtime: rt, localPolicy: policy });

  // Real CDP target probe ignores spoofed model args.
  const probed = await driver.inspectTarget("computer_browser", {
    action: "click",
    ref: "e1",
    url: "https://spoofed.example.org",
    origin: "https://spoofed.example.org",
  });
  assert.equal(probed.origin, "https://docs.example.com");
  assert.equal(probed.url, "https://docs.example.com/guide");

  // TOCTOU check: tab navigated to another origin after approval -> refused_locally!
  rt.setCurrentUrl("https://evil.example.net/phish", "Phish");
  const toctou = await driver.call(
    "computer_browser",
    { action: "click", ref: "e1" },
    { expectedOrigin: "https://docs.example.com" },
  );
  assert.equal(toctou.isError, true);
  assert.equal(toctou.structuredContent.decision, "refused_locally");
  assert.equal(toctou.structuredContent.code, "origin_changed");

  // Built-in denied schemes (chrome://, chrome-extension://) refused locally.
  rt.setCurrentUrl("https://docs.example.com/guide");
  const chromeNav = await driver.call("computer_browser", {
    action: "open",
    url: "chrome://settings",
  });
  assert.equal(chromeNav.isError, true);
  assert.equal(chromeNav.structuredContent.decision, "refused_locally");

  // User-configured deniedOrigins refused locally (including subdomains).
  policy.addDeniedOrigin("bank.example.com");
  const bankNav = await driver.call("computer_browser", {
    action: "open",
    url: "https://portal.bank.example.com/accounts",
  });
  assert.equal(bankNav.isError, true);
  assert.equal(bankNav.structuredContent.decision, "refused_locally");

  // Mac-local STOP refuses every browser call immediately.
  policy.stop("menu_bar");
  const stoppedRes = await driver.call("computer_browser", { action: "snapshot" });
  assert.equal(stoppedRes.isError, true);
  assert.equal(stoppedRes.structuredContent.code, "local_stopped");

  // Audit log captured targetOrigin and refused_locally entries.
  const logEntries = policy.readLog(20);
  assert.ok(logEntries.some((e) => e.code === "origin_changed"));
  assert.ok(logEntries.some((e) => e.code === "local_stopped"));
});

test("LocalBrowserDriver registers browser CDP screencast source on ComputerLiveStreamManager", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-lbd-stream-"));
  // The stream's own timer is unref'd. Without this, Node exits while the test
  // waits for a frame and cancels every later test in this file.
  const keepAlive = setInterval(() => {}, 1_000);
  t.after(() => clearInterval(keepAlive));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
  assert.equal(policy.status().browserControlEnabled, false, "browser control must default OFF");
  policy.setBrowserControlEnabled(true);
  const rt = createStubBrowserRuntime({ initialUrl: "https://docs.example.com" });
  await rt.ensureRunning();
  const driver = new LocalBrowserDriver({ runtime: rt, localPolicy: policy });

  const sent = [];
  let resolveSecondFrame;
  const secondFrame = new Promise((r) => {
    resolveSecondFrame = r;
  });
  const mgr = new ComputerLiveStreamManager({
    hostId: randomUUID(),
    send: (msg) => {
      sent.push(msg);
      if (msg.type === "live.frame" && msg.seq === 1) {
        // Push a real screencastFrame event from Chrome.
        rt.emitEvent(
          "Page.screencastFrame",
          {
            data: Buffer.from("live-screencast-frame-2").toString("base64"),
            sessionId: 99,
            metadata: { deviceWidth: 1280, deviceHeight: 720, pageScaleFactor: 2 },
          },
          "sess-tab-1",
        );
      }
      if (msg.type === "live.frame" && msg.seq >= 2) {
        resolveSecondFrame?.();
      }
    },
  });
  mgr.registerSource("browser", driver.createLiveViewSource());

  const streamId = randomUUID();
  await mgr.startStream({ streamId, source: "browser", maxWidth: 1280, maxHeight: 720, targetFps: 10 });
  await secondFrame;
  mgr.stopStream(streamId, "done");

  assert.equal(rt.state.screencastStarted, true);
  assert.ok(rt.state.screencastAcks.includes(99), "must ack CDP screencastFrame");
  const frames = sent.filter((m) => m.type === "live.frame");
  assert.ok(frames.length >= 2);
  assert.equal(frames[0].source, "browser");
  assert.equal(frames[1].source, "browser");
  assert.equal(frames[1].scaleFactor, 2);
});

test("LocalBrowserDriver retries a failed dialog answer, never leaves a page from a probe, and forgets closed tabs", async () => {
  const runtime = createStubBrowserRuntime();
  const answers = [];
  let failNextAnswer = false;
  const sendCdp = runtime.sendCdp;
  runtime.sendCdp = async (method, params, options) => {
    if (method !== "Page.handleJavaScriptDialog") return sendCdp(method, params, options);
    if (failNextAnswer) {
      failNextAnswer = false;
      throw new Error("The page did not respond in time.");
    }
    answers.push(params.accept);
    return {};
  };
  let listeners = 0;
  const onCdpEvent = runtime.onCdpEvent;
  runtime.onCdpEvent = (method, fn) => {
    const off = onCdpEvent(method, fn);
    listeners += 1;
    return () => {
      listeners -= 1;
      off();
    };
  };
  const driver = new LocalBrowserDriver({ runtime, logError: () => {} });
  await driver._listPageTargets();
  const withoutTabs = listeners;
  await driver.inspectTarget("computer_browser", { action: "snapshot" });

  runtime.emitEvent("Page.javascriptDialogOpening", { type: "alert", message: "Saved" });
  failNextAnswer = true;
  await driver.inspectTarget("computer_browser", { action: "snapshot" });
  assert.deepEqual(answers, []);
  await driver.inspectTarget("computer_browser", { action: "snapshot" });
  assert.deepEqual(answers, [true]);

  // Another call is driving while this probe runs.
  driver.humanControlActive = true;
  runtime.emitEvent("Page.javascriptDialogOpening", { type: "beforeunload" });
  driver.humanControlActive = false;
  driver._activeDriveCount = 1;
  await driver.inspectTarget("computer_browser", { action: "snapshot" });
  assert.deepEqual(answers, [true]);
  driver._activeDriveCount = 0;
  await driver.inspectTarget("computer_browser", { action: "snapshot" });
  assert.deepEqual(answers, [true, false]);

  assert.ok(listeners > withoutTabs);
  runtime.emitEvent("Target.targetDestroyed", { targetId: "tab-1" }, "");
  assert.equal(listeners, withoutTabs);
  assert.equal(driver.sessions.has("tab-1"), false);
});

test("LocalBrowserDriver clicks only once the page has been drawn", async () => {
  const runtime = createStubBrowserRuntime();
  const steps = [];
  const sendCdp = runtime.sendCdp;
  runtime.sendCdp = async (method, params, options) => {
    if (String(params?.expression).includes('getEntriesByType("paint")')) {
      const drawn = steps.includes("not drawn");
      steps.push(drawn ? "drawn" : "not drawn");
      return { result: { value: !drawn } };
    }
    if (method === "Input.dispatchMouseEvent") steps.push(params.type);
    return sendCdp(method, params, options);
  };
  const driver = new LocalBrowserDriver({ runtime });
  await driver.call("computer_browser", { action: "click", target: "Continue" });
  assert.deepEqual(steps, ["not drawn", "drawn", "mouseMoved", "mousePressed", "mouseReleased"]);
});

test("ComputerRelay routes browser_target + computer_browser and does not suppress physical local input during browser calls (DITTO-3577)", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-lbd-relay-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
  assert.equal(policy.status().browserControlEnabled, false, "browser control must default OFF");
  policy.setBrowserControlEnabled(true);
  const rt = createStubBrowserRuntime({ initialUrl: "https://docs.example.com" });
  await rt.ensureRunning();
  const driver = new LocalBrowserDriver({ runtime: rt, localPolicy: policy });

  const server = http.createServer();
  const wss = new WebSocketServer({ server });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  let idleSec = 5;
  let nowMs = 10_000;
  const localInputs = [];
  const liveStream = new ComputerLiveStreamManager({
    hostId: randomUUID(),
    getSystemIdleTime: () => idleSec,
    now: () => nowMs,
    send: (msg) => {
      if (msg.type === "control.local_input") localInputs.push(msg);
    },
  });
  liveStream.lastIdleSeconds = 5;

  const relay = new ComputerRelay({
    apiBase: `http://127.0.0.1:${server.address().port}`,
    service: { enabled: false, localPolicy: policy },
    browserDriver: driver,
    liveStream,
  });
  t.after(async () => {
    relay.stop();
    wss.close();
    await new Promise((r) => server.close(r));
  });

  const linkP = relay.link("fixture-bearer-credential-123456");
  const [peer] = await once(wss, "connection");
  peer.send(JSON.stringify({ type: "ready", leaseID: randomUUID() }));
  await linkP;

  const turnID = randomUUID();
  const sendRpc = async (method, params) => {
    const id = randomUUID();
    const replyP = once(peer, "message");
    peer.send(
      JSON.stringify({
        id,
        turnID,
        method,
        params,
        deadline: Math.floor(Date.now() / 1000) + 60,
      }),
    );
    return JSON.parse((await replyP)[0].toString());
  };

  const openRes = await sendRpc("open", {});
  assert.equal(openRes.error, undefined);

  const probeRes = await sendRpc("browser_target", {
    name: "computer_browser",
    arguments: { action: "snapshot" },
  });
  assert.equal(probeRes.error, undefined);
  assert.equal(probeRes.result.origin, "https://docs.example.com");

  const snapRes = await sendRpc("call", {
    name: "computer_browser",
    arguments: { action: "snapshot" },
  });
  assert.equal(snapRes.error, undefined);
  assert.equal(snapRes.result.structuredContent.ok, true);

  // DITTO-3577 regression proof: a browser call must NOT suppress local physical input detection.
  assert.equal(liveStream.activeSyntheticCalls || 0, 0);
  nowMs += 500;
  idleSec = 0;
  liveStream.pollLocalInput();
  assert.equal(localInputs.length, 1, "physical Mac input must pause agent immediately during/after browser calls");
  assert.equal(liveStream.controlState, "paused");
});

test("ComputerRelay does not forward raw local exception messages to the cloud", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-lbd-err-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
  assert.equal(policy.status().browserControlEnabled, false, "browser control must default OFF");
  policy.setBrowserControlEnabled(true);

  const server = http.createServer();
  const wss = new WebSocketServer({ server });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  const leakRelay = new ComputerRelay({
    apiBase: `http://127.0.0.1:${server.address().port}`,
    service: { enabled: false, localPolicy: policy },
    browserDriver: {
      enabled: true,
      localPolicy: policy,
      inspectTarget: async () => {
        throw new Error("EACCES: permission denied, open '/Users/secret/private.key'");
      },
      call: async () => ({ isError: false, content: [] }),
    },
  });
  t.after(async () => {
    leakRelay.stop();
    wss.close();
    await new Promise((r) => server.close(r));
  });

  const leakLinkP = leakRelay.link("fixture-bearer-credential-654321");
  const [leakPeer] = await once(wss, "connection");
  leakPeer.send(JSON.stringify({ type: "ready", leaseID: randomUUID() }));
  await leakLinkP;

  const leakTurnID = randomUUID();
  const sendLeakRpc = async (method, params) => {
    const id = randomUUID();
    const replyP = once(leakPeer, "message");
    leakPeer.send(
      JSON.stringify({
        id,
        turnID: leakTurnID,
        method,
        params,
        deadline: Math.floor(Date.now() / 1000) + 60,
      }),
    );
    return JSON.parse((await replyP)[0].toString());
  };
  await sendLeakRpc("open", {});
  const leakErr = await sendLeakRpc("browser_target", {
    name: "computer_browser",
    arguments: { action: "snapshot" },
  });
  assert.equal(leakErr.error, "Computer Use stopped or disconnected.");
  assert.doesNotMatch(String(leakErr.error), /Users\/secret|private\.key/);
});

test("LocalBrowserDriver aligns tab_index between policy and dispatch, enforces human_input policy & shapes, and rejects oversized screenshots", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-lbd-reg-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
  assert.equal(policy.status().browserControlEnabled, false, "browser control must default OFF");
  policy.setBrowserControlEnabled(true);
  policy.addDeniedOrigin("denied.example.com");

  const tabs = [
    { targetId: "tab-denied", type: "page", url: "https://denied.example.com/secret", title: "Denied" },
    { targetId: "tab-allowed", type: "page", url: "https://allowed.example.com/work", title: "Allowed" },
  ];
  const dispatched = [];
  let oversizedMode = false;

  const mockRuntime = {
    isRunning: () => true,
    discoverBrowsers: () => ({ recommended: { binaryPath: "/fake/chrome" } }),
    ensureRunning: async () => ({ running: true }),
    stopAutomation: async () => ({ running: false }),
    onCdpEvent: () => () => {},
    sendCdp: async (method, params = {}, opts = {}) => {
      const sid = opts.sessionId || "";
      switch (method) {
        case "Target.getTargets":
          return { targetInfos: tabs };
        case "Target.getTargetInfo": {
          const tab = tabs.find((x) => x.targetId === params.targetId) || tabs[0];
          return { targetInfo: tab };
        }
        case "Target.attachToTarget":
          return { sessionId: `sess-${params.targetId}` };
        case "Page.enable":
        case "Runtime.enable":
          return {};
        case "Runtime.evaluate": {
          const tab = tabs.find((x) => `sess-${x.targetId}` === sid) || tabs[0];
          if (String(params.expression).includes("sensitivePageKind")) {
            return { result: { value: { href: tab.url, title: tab.title, elementLabel: "Btn", elementRole: "button", isSecureField: false, sensitivePageKind: "" } } };
          }
          if (String(params.expression).includes("location.href")) {
            return { result: { value: tab.url } };
          }
          if (String(params.expression).includes("document.title")) {
            return { result: { value: tab.title } };
          }
          return { result: { value: "" } };
        }
        case "Input.dispatchMouseEvent":
        case "Input.dispatchKeyEvent":
        case "Input.insertText":
          dispatched.push({ method, params, sessionId: sid });
          return {};
        case "Page.getFrameTree": {
          const tab = tabs.find((x) => `sess-${x.targetId}` === sid) || tabs[0];
          return { frameTree: { frame: { id: tab.targetId, url: tab.url } } };
        }
        case "Page.captureScreenshot":
          if (oversizedMode) {
            return { data: Buffer.alloc(6 * 1024 * 1024, 65).toString("base64") };
          }
          return { data: Buffer.from("tiny-png").toString("base64") };
        default:
          return {};
      }
    },
  };

  const driver = new LocalBrowserDriver({ runtime: mockRuntime, localPolicy: policy });
  // Start with tab 0 (denied) active.
  driver.activeTargetId = "tab-denied";

  // 1. Click with tab_index=1 (allowed) must dispatch ONLY to sess-tab-allowed, never sess-tab-denied.
  const clickRes = await driver.call("computer_browser", {
    action: "click",
    tab_index: 1,
    x: 42,
    y: 84,
  });
  assert.equal(clickRes.isError, false, clickRes.content?.[0]?.text);
  assert.ok(dispatched.length > 0);
  assert.ok(dispatched.every((d) => d.sessionId === "sess-tab-allowed"));

  // 2. Human input: top-level AND nested shapes both work on allowed tab for a verified person.
  const human = { verifiedHumanInput: true, controlState: "human" };
  dispatched.length = 0;
  const hiGranular = await driver.call("computer_browser_human_input", {
    action: "click",
    x: 111,
    y: 222,
  }, human);
  assert.equal(hiGranular.isError, false, hiGranular.content?.[0]?.text);
  assert.ok(dispatched.some((d) => d.method === "Input.dispatchMouseEvent" && d.params.x === 111 && d.params.y === 222));

  dispatched.length = 0;
  const hiNested = await driver.call("computer_browser_human_input", {
    action: "human_input",
    args: { action: "press_key", key: "Enter" },
  }, human);
  assert.equal(hiNested.isError, false, hiNested.content?.[0]?.text);
  assert.ok(dispatched.some((d) => d.method === "Input.dispatchKeyEvent" && d.params.key === "Enter"));

  // 3. Human input MUST be refused on denied origin AND when expectedOrigin mismatches.
  driver.activeTargetId = "tab-denied";
  const hiDenied = await driver.call("computer_browser_human_input", {
    action: "click",
    x: 10,
    y: 10,
  }, human);
  assert.equal(hiDenied.isError, true);
  assert.equal(hiDenied.structuredContent.code, "denied_locally");

  driver.activeTargetId = "tab-allowed";
  const hiToctou = await driver.call(
    "computer_browser_human_input",
    { action: "click", x: 10, y: 10 },
    { ...human, expectedOrigin: "https://other.example.com" },
  );
  assert.equal(hiToctou.isError, true);
  assert.equal(hiToctou.structuredContent.code, "origin_changed");

  // 4. Oversized PNG + oversized JPEG fallback must be rejected cleanly.
  oversizedMode = true;
  const bigShot = await driver.call("computer_browser", { action: "screenshot" });
  assert.equal(bigShot.isError, true);
  assert.match(bigShot.content[0].text, /exceeds maximum allowed size/i);
  oversizedMode = false;

  // 5. Composite coordinate-based type MUST redact typed text in local audit log.
  const typeCoordRes = await driver.call("computer_browser", {
    action: "type",
    x: 50,
    y: 60,
    text: "SuperSecretPassword123!",
  });
  assert.equal(typeCoordRes.isError, false, typeCoordRes.content?.[0]?.text);
  const logEntries = policy.readLog(20);
  const typeEntry = logEntries.find((e) => e.toolName === "computer_browser" && e.args?.action === "type");
  assert.ok(typeEntry);
  assert.equal(typeEntry.args.text, "[REDACTED]");

  // 6. Closing a tab with a string tab_index closes the indexed tab, NOT the active tab.
  let closedTarget = "";
  const origSend = mockRuntime.sendCdp;
  mockRuntime.sendCdp = async (method, params = {}, opts = {}) => {
    if (method === "Target.closeTarget") {
      closedTarget = params.targetId;
      return {};
    }
    return origSend(method, params, opts);
  };
  driver.activeTargetId = "tab-denied";
  const closeStrRes = await driver.call("computer_browser", {
    action: "tabs",
    tab_action: "close",
    tab_index: "1",
  });
  assert.equal(closeStrRes.isError, false);
  assert.equal(closedTarget, "tab-allowed");

  // 7. If an inspected tab disappears before dispatch, _resolveTargetById must throw instead of retargeting.
  await assert.rejects(
    () => driver._resolveTargetById("tab-vanished"),
    /no longer available/i,
  );

  // 8. Blank tab_index on switch and invalid explicit tab_index on close are rejected.
  const badSwitch = await driver.call("computer_browser", {
    action: "tabs",
    tab_action: "switch",
    tab_index: "",
  });
  assert.equal(badSwitch.isError, true);

  const badClose = await driver.call("computer_browser", {
    action: "tabs",
    tab_action: "close",
    tab_index: "1abc",
  });
  assert.equal(badClose.isError, true);

  // 9. Special-scheme navigation URL `http:denied.example.com/path` is refused by deniedOrigins.
  const specialDenied = policy.evaluateBrowser(
    "computer_browser",
    { action: "open", url: "http:denied.example.com/path" },
    { destinationUrl: "http:denied.example.com/path" },
    { isNavigation: true },
  );
  assert.equal(specialDenied.allowed, false);
  assert.equal(specialDenied.code, "denied_locally");

  // 10. Privileged press shortcut Meta+Q is refused when modifiers are supplied.
  driver.activeTargetId = "tab-allowed";
  const blockedShortcut = await driver.call("computer_browser", {
    action: "press",
    key: "q",
    modifiers: ["meta"],
  });
  assert.equal(blockedShortcut.isError, true);
  assert.match(blockedShortcut.content[0].text, /privileged browser shortcut/i);

  // 11. Observe actions (snapshot/screenshot) ALSO enforce expectedOrigin TOCTOU.
  const obsToctou = await driver.call(
    "computer_browser",
    { action: "snapshot" },
    { expectedOrigin: "https://other.example.com" },
  );
  assert.equal(obsToctou.isError, true);
  assert.equal(obsToctou.structuredContent.code, "origin_changed");

  // 12. Human input click with missing coordinates is rejected rather than clicking (0, 0).
  const badClick = await driver.call("computer_browser_human_input", {
    action: "click",
  }, human);
  assert.equal(badClick.isError, true);
  assert.match(badClick.content[0].text, /finite x and y/i);

  // 13. Refused local-stop composite type redacts text in computer-actions.jsonl.
  policy.stop("test_stop_redact");
  const refusedType = await driver.call("computer_browser", {
    action: "type",
    text: "NeverLogWhenStopped999",
  });
  assert.equal(refusedType.isError, true);
  const stopLog = policy.readLog(5).find((e) => e.code === "local_stopped");
  assert.ok(stopLog);
  assert.equal(stopLog.args.text, "[REDACTED]");
  policy.resume();

  // 14. Default-off browserControlEnabled blocks enabled and inspectTarget never auto-launches Chrome.
  policy.setBrowserControlEnabled(false);
  assert.equal(driver.enabled, false);
  await assert.rejects(
    () => driver.inspectTarget("computer_browser", { action: "snapshot" }),
    (err) => err && err.code === "browser_control_disabled",
  );
  policy.setBrowserControlEnabled(true);
  let launchedCount = 0;
  const stoppedRt = {
    isRunning: () => false,
    discoverBrowsers: () => ({ recommended: { binaryPath: "/fake/chrome" } }),
    ensureRunning: async () => {
      launchedCount += 1;
      return { running: true };
    },
  };
  const noLaunchDriver = new LocalBrowserDriver({ runtime: stoppedRt, localPolicy: policy });
  await assert.rejects(
    () => noLaunchDriver.inspectTarget("computer_browser", { action: "snapshot" }),
    (err) => err && err.code === "browser_not_running",
  );
  assert.equal(launchedCount, 0, "inspectTarget must never auto-launch Chrome before approval");
});

test("LocalBrowserDriver rechecks humanControlActive before each agent CDP side effect inside multi-event handlers while preserving human_input (DITTO-3622)", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-lbd-takeover-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
  policy.setBrowserControlEnabled(true);

  const dispatched = [];
  let attachGate = null;
  let onCdpSend = null;
  const tab = { targetId: "tab-1", type: "page", url: "https://docs.example.com/app", title: "App" };

  const mockRuntime = {
    isRunning: () => true,
    discoverBrowsers: () => ({ recommended: { binaryPath: "/fake/chrome" } }),
    ensureRunning: async () => ({ running: true }),
    stopAutomation: async () => ({ running: false }),
    onCdpEvent: () => () => {},
    sendCdp: async (method, params = {}, opts = {}) => {
      if (onCdpSend) {
        onCdpSend(method, params, opts);
      }
      switch (method) {
        case "Target.getTargets":
          return { targetInfos: [{ ...tab }] };
        case "Target.getTargetInfo":
          return { targetInfo: { ...tab } };
        case "Target.attachToTarget":
          if (attachGate) {
            const gate = attachGate;
            attachGate = null;
            await gate.promise;
          }
          return { sessionId: `sess-${params.targetId}` };
        case "Page.enable":
        case "Runtime.enable":
          return {};
        case "Page.navigate":
          dispatched.push({ method, params });
          return { frameId: "f-1" };
        case "Input.dispatchMouseEvent":
        case "Input.dispatchKeyEvent":
        case "Input.insertText":
          dispatched.push({ method, params });
          return {};
        case "Runtime.evaluate": {
          const expr = String(params.expression || "");
          if (expr.includes("sensitivePageKind")) {
            return {
              result: {
                value: {
                  title: tab.title,
                  elementLabel: "Submit",
                  elementRole: "button",
                  isSecureField: false,
                  sensitivePageKind: "",
                },
              },
            };
          }
          if (expr.includes("scrollIntoView")) {
            dispatched.push({ method: "Runtime.evaluate:scrollIntoView" });
            return { result: { value: { x: 100, y: 120, tag: "input", isSecureField: false } } };
          }
          if (expr.includes("HTMLInputElement.prototype")) {
            dispatched.push({ method: "Runtime.evaluate:clear" });
            return { result: { value: null } };
          }
          if (expr.includes("window.scrollTo")) {
            dispatched.push({ method: "Runtime.evaluate:scrollTo" });
            return { result: { value: null } };
          }
          if (expr === "document.readyState") {
            return { result: { value: "complete" } };
          }
          return { result: { value: null } };
        }
        default:
          return {};
      }
    },
  };

  const driver = new LocalBrowserDriver({ runtime: mockRuntime, localPolicy: policy });

  // 1. Deferred-session regression across _handleClick, _handleType, _handlePress, _handleScroll, _handleNavigate:
  //    Human takeover arrives AFTER inspectTarget/session-check while Target.attachToTarget is pending.
  const deferredCases = [
    { name: "_handleClick", args: { action: "click", x: 50, y: 60 } },
    { name: "_handleType", args: { action: "type", x: 50, y: 60, text: "hello", submit: true } },
    { name: "_handlePress", args: { action: "press", key: "Enter" } },
    { name: "_handleScroll", args: { action: "scroll", direction: "down", amount: 300 } },
    { name: "_handleNavigate", args: { action: "open", url: "https://docs.example.com/next" } },
  ];

  for (const tc of deferredCases) {
    driver.setHumanControl(false);
    driver.sessions.clear();
    dispatched.length = 0;

    // Defer ONLY the handler's Target.attachToTarget (second attach call after inspectTarget).
    let attachCount = 0;
    const gate = Promise.withResolvers();
    const enteredHandlerAttach = Promise.withResolvers();
    onCdpSend = (method) => {
      if (method === "Runtime.enable" && attachCount === 1) {
        // Clear cached session after inspectTarget's _ensureSession finishes caching it
        // so the action handler must await Target.attachToTarget again.
        driver.sessions.clear();
      } else if (method === "Target.attachToTarget") {
        attachCount += 1;
        if (attachCount === 2) {
          attachGate = gate;
          enteredHandlerAttach.resolve();
        }
      }
    };

    const callPromise = driver.call("computer_browser", tc.args);
    await enteredHandlerAttach.promise;
    driver.setHumanControl(true);
    gate.resolve();

    const res = await callPromise;
    onCdpSend = null;
    assert.equal(res.isError, true, `${tc.name}: expected refusal when takeover arrives during deferred session`);
    assert.equal(res.structuredContent?.code, "human_control_active", `${tc.name}: expected human_control_active code`);
    assert.equal(
      dispatched.length,
      0,
      `${tc.name}: must dispatch zero CDP side effects after takeover, saw ${JSON.stringify(dispatched)}`,
    );
  }

  // 2. Mid-handler takeover between multi-event CDP calls in _handleClick (after mouseMoved) and _handleType (after click):
  driver.setHumanControl(false);
  dispatched.length = 0;
  onCdpSend = (method, params) => {
    if (method === "Input.dispatchMouseEvent" && params.type === "mouseMoved") {
      driver.setHumanControl(true);
    }
  };
  const midClickRes = await driver.call("computer_browser", { action: "click", x: 10, y: 20 });
  onCdpSend = null;
  assert.equal(midClickRes.isError, true);
  assert.equal(midClickRes.structuredContent?.code, "human_control_active");
  assert.equal(
    dispatched.some((d) => d.method === "Input.dispatchMouseEvent" && d.params.type === "mousePressed"),
    false,
    "mousePressed must not dispatch after takeover during mouseMoved",
  );

  // Mid-click takeover right after mousePressed releases off-target (-1, -1) instead of activating click at (10, 20).
  driver.setHumanControl(false);
  dispatched.length = 0;
  onCdpSend = (method, params) => {
    if (method === "Input.dispatchMouseEvent" && params.type === "mousePressed") {
      driver.setHumanControl(true);
    }
  };
  const midPressRes = await driver.call("computer_browser", { action: "click", x: 10, y: 20 });
  onCdpSend = null;
  assert.equal(midPressRes.isError, true);
  assert.equal(midPressRes.structuredContent?.code, "human_control_active");
  assert.ok(
    dispatched.some(
      (d) =>
        d.method === "Input.dispatchMouseEvent" &&
        d.params.type === "mouseReleased" &&
        d.params.x === -1 &&
        d.params.y === -1,
    ),
    "mousePressed takeover must release off-target at (-1, -1) to avoid leaving page pressed",
  );
  assert.equal(
    dispatched.some(
      (d) =>
        d.method === "Input.dispatchMouseEvent" &&
        d.params.type === "mouseReleased" &&
        d.params.x === 10 &&
        d.params.y === 20,
    ),
    false,
    "mousePressed takeover must never release on target (10, 20)",
  );

  driver.setHumanControl(false);
  dispatched.length = 0;
  onCdpSend = (method, params) => {
    if (method === "Input.dispatchMouseEvent" && params.type === "mouseReleased") {
      driver.setHumanControl(true);
    }
  };
  const midTypeRes = await driver.call("computer_browser", {
    action: "type",
    x: 10,
    y: 20,
    text: "never-type-this",
    submit: true,
  });
  onCdpSend = null;
  assert.equal(midTypeRes.isError, true);
  assert.equal(midTypeRes.structuredContent?.code, "human_control_active");
  assert.equal(
    dispatched.some((d) => d.method === "Runtime.evaluate:clear" || d.method === "Input.insertText" || d.method === "Input.dispatchKeyEvent"),
    false,
    "clear, insertText, and submit must not dispatch after takeover mid-_handleType",
  );

  // 3. Preserve human_input while humanControlActive === true (click, scroll, type_text, press_key).
  driver.setHumanControl(true);
  dispatched.length = 0;
  const human = { verifiedHumanInput: true };
  const hiClick = await driver.call("computer_browser_human_input", { action: "click", x: 30, y: 40 }, human);
  assert.equal(hiClick.isError, false, hiClick.content?.[0]?.text);
  const hiScroll = await driver.call("computer_browser_human_input", { action: "scroll", direction: "down", amount: 200 }, human);
  assert.equal(hiScroll.isError, false, hiScroll.content?.[0]?.text);
  const hiType = await driver.call("computer_browser_human_input", { action: "type_text", text: "ok" }, human);
  assert.equal(hiType.isError, false, hiType.content?.[0]?.text);
  const hiPress = await driver.call("computer_browser_human_input", { action: "press_key", key: "Enter" }, human);
  assert.equal(hiPress.isError, false, hiPress.content?.[0]?.text);
  assert.ok(dispatched.some((d) => d.method === "Input.dispatchMouseEvent" && d.params.type === "mouseReleased"));
  assert.ok(dispatched.some((d) => d.method === "Input.dispatchMouseEvent" && d.params.type === "mouseWheel"));
  assert.ok(dispatched.some((d) => d.method === "Input.insertText" && d.params.text === "ok"));
  assert.ok(dispatched.some((d) => d.method === "Input.dispatchKeyEvent" && d.params.type === "keyUp"));
});

test("LocalBrowserDriver redacts query strings, fragments, and userinfo in model-visible tab lists (DITTO-3589)", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-lbd-redact-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
  policy.setBrowserControlEnabled(true);

  const tabs = [
    {
      targetId: "tab-oauth",
      type: "page",
      url: "https://accounts.example.com/callback?code=SECRET_OAUTH_123&state=s1#access_token=SECRET_JWT_456",
      title: "Sign in",
    },
    {
      targetId: "tab-userinfo",
      type: "page",
      url: "https://alice:TopSecretPass@portal.example.com/home?session=SECRET_SESS_789",
      title: "",
    },
    {
      targetId: "tab-clean",
      type: "page",
      url: "https://docs.example.com/guide",
      title: "Docs",
    },
  ];

  const mockRuntime = {
    isRunning: () => true,
    discoverBrowsers: () => ({ recommended: { binaryPath: "/fake/chrome" } }),
    ensureRunning: async () => ({ running: true }),
    stopAutomation: async () => ({ running: false }),
    onCdpEvent: () => () => {},
    sendCdp: async (method, params = {}) => {
      switch (method) {
        case "Target.getTargets":
          return { targetInfos: tabs.map((x) => ({ ...x })) };
        case "Target.getTargetInfo": {
          const found = tabs.find((x) => x.targetId === params.targetId) || tabs[0];
          return { targetInfo: { ...found } };
        }
        case "Target.attachToTarget":
          return { sessionId: `sess-${params.targetId}` };
        case "Target.closeTarget": {
          const idx = tabs.findIndex((x) => x.targetId === params.targetId);
          if (idx >= 0) tabs.splice(idx, 1);
          return { success: true };
        }
        case "Runtime.evaluate": {
          const expr = String(params.expression || "");
          if (expr.includes("text_total_chars")) {
            return {
              result: {
                value: {
                  url: tabs[0].url,
                  title: tabs[0].title,
                  text: "ok",
                  text_total_chars: 2,
                  text_truncated: false,
                  elements: [],
                },
              },
            };
          }
          return { result: { value: null } };
        }
        default:
          return {};
      }
    },
  };

  const driver = new LocalBrowserDriver({ runtime: mockRuntime, localPolicy: policy });

  const listRes = await driver.call("computer_browser", { action: "tabs", tab_action: "list" });
  assert.equal(listRes.isError, false);
  const serializedList = JSON.stringify(listRes);
  assert.equal(serializedList.includes("SECRET_OAUTH_123"), false, "query string must be redacted in tab list");
  assert.equal(serializedList.includes("SECRET_JWT_456"), false, "URL fragment must be redacted in tab list");
  assert.equal(serializedList.includes("TopSecretPass"), false, "userinfo password must be redacted in tab list");
  assert.equal(serializedList.includes("SECRET_SESS_789"), false, "second tab query string must be redacted");
  assert.equal(listRes.structuredContent.tabs[0].url, "https://accounts.example.com/callback");
  assert.equal(listRes.structuredContent.tabs[0].origin, "https://accounts.example.com");
  assert.equal(listRes.structuredContent.tabs[1].url, "https://portal.example.com/home");
  assert.equal(listRes.structuredContent.tabs[2].url, "https://docs.example.com/guide");

  const switchRes = await driver.call("computer_browser", { action: "tabs", tab_action: "switch", tab_index: 1 });
  assert.equal(switchRes.isError, false);
  const serializedSwitch = JSON.stringify(switchRes);
  assert.equal(serializedSwitch.includes("TopSecretPass"), false);
  assert.equal(serializedSwitch.includes("SECRET_SESS_789"), false);
  assert.equal(switchRes.structuredContent.url, "https://portal.example.com/home");

  const closeRes = await driver.call("computer_browser", { action: "tabs", tab_action: "close", tab_index: 0 });
  assert.equal(closeRes.isError, false);
  assert.equal(JSON.stringify(closeRes).includes("SECRET_OAUTH_123"), false);

  // Press and scroll results must also redact query/fragment/userinfo from tab URL.
  const pressRes = await driver.call("computer_browser", { action: "press", key: "Enter" });
  assert.equal(pressRes.isError, false);
  assert.equal(pressRes.structuredContent.url, "https://portal.example.com/home");
  assert.equal(JSON.stringify(pressRes).includes("TopSecretPass"), false);
  assert.equal(JSON.stringify(pressRes).includes("SECRET_SESS_789"), false);

  const scrollRes = await driver.call("computer_browser", { action: "scroll", direction: "down", amount: 200 });
  assert.equal(scrollRes.isError, false);
  assert.equal(scrollRes.structuredContent.url, "https://portal.example.com/home");
  assert.equal(JSON.stringify(scrollRes).includes("TopSecretPass"), false);
  assert.equal(JSON.stringify(scrollRes).includes("SECRET_SESS_789"), false);

  // Paused navigation under human control must also redact query/fragment/userinfo from returned URL.
  driver.setHumanControl(false);
  const origSend = mockRuntime.sendCdp;
  mockRuntime.sendCdp = async (method, params = {}, opts = {}) => {
    if (method === "Page.navigate") {
      tabs[0].url = "https://alice:TopSecretPass@portal.example.com/landing?token=NAV_SECRET_999#frag";
      driver.setHumanControl(true);
      return { frameId: "f-nav" };
    }
    if (method === "Runtime.evaluate" && params.expression === "document.readyState") {
      return { result: { value: "complete" } };
    }
    return origSend(method, params, opts);
  };
  const pausedNav = await driver.call("computer_browser", {
    action: "open",
    url: "https://portal.example.com/start",
  });
  assert.equal(pausedNav.isError, false);
  assert.equal(pausedNav.structuredContent.pausedForHumanControl, true);
  assert.equal(pausedNav.structuredContent.url, "https://portal.example.com/landing");
  assert.equal(JSON.stringify(pausedNav).includes("NAV_SECRET_999"), false);
  assert.equal(JSON.stringify(pausedNav).includes("TopSecretPass"), false);
});

test("LocalBrowserDriver inspectTarget probes cross-origin iframes (same-process & OOPIF) and coordinates for sensitive fields (DITTO-3589)", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-lbd-iframe-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
  policy.setBrowserControlEnabled(true);

  const detachedSessions = [];
  let createWorldCalls = 0;
  let mode = "same-process-payment";

  const mockRuntime = {
    isRunning: () => true,
    discoverBrowsers: () => ({ recommended: { binaryPath: "/fake/chrome" } }),
    ensureRunning: async () => ({ running: true }),
    stopAutomation: async () => ({ running: false }),
    onCdpEvent: () => () => {},
    sendCdp: async (method, params = {}, opts = {}) => {
      switch (method) {
        case "Target.getTargets": {
          const base = [
            { targetId: "tab-checkout", type: "page", url: "https://shop.example.com/checkout", title: "Checkout" },
          ];
          if (mode === "oopif-2fa") {
            base.push({
              targetId: "frame-oopif-otp",
              type: "iframe",
              url: "https://auth.idp.example.net/challenge/otp",
              title: "2FA",
            });
          }
          return { targetInfos: base };
        }
        case "Target.getTargetInfo":
          return {
            targetInfo: {
              targetId: "tab-checkout",
              type: "page",
              url: "https://shop.example.com/checkout",
              title: "Checkout",
            },
          };
        case "Target.attachToTarget":
          return { sessionId: `sess-${params.targetId}` };
        case "Target.detachFromTarget":
          detachedSessions.push(params.sessionId);
          return {};
        case "Page.getFrameTree":
          if (opts.sessionId === "sess-frame-oopif-otp") {
            return {
              frameTree: {
                frame: { id: "frame-oopif-otp", url: "https://auth.idp.example.net/challenge/otp" },
                childFrames: [],
              },
            };
          }
          return {
            frameTree: {
              frame: { id: "frame-main", url: "https://shop.example.com/checkout" },
              childFrames:
                mode === "same-process-payment"
                  ? [
                      {
                        frame: {
                          id: "frame-stripe-card",
                          url: "https://js.stripe.com/v3/elements-inner-card.html",
                        },
                        childFrames: [],
                      },
                    ]
                  : mode === "oopif-2fa"
                    ? [
                        {
                          frame: {
                            id: "frame-oopif-otp",
                            url: "https://auth.idp.example.net/challenge/otp",
                          },
                          childFrames: [],
                        },
                      ]
                    : mode === "payment-over-login"
                      ? [
                          {
                            frame: {
                              id: "frame-login-sibling",
                              url: "https://accounts.example.com/widget",
                            },
                            childFrames: [],
                          },
                        ]
                      : [],
            },
          };
        case "Page.createIsolatedWorld":
          createWorldCalls += 1;
          if (params.frameId === "frame-main") return { executionContextId: 10 };
          if (params.frameId === "frame-stripe-card") return { executionContextId: 20 };
          if (params.frameId === "frame-login-sibling") return { executionContextId: 25 };
          if (params.frameId === "frame-oopif-otp" && opts.sessionId === "sess-tab-checkout") {
            throw new Error("No frame for given id found");
          }
          if (params.frameId === "frame-oopif-otp" && opts.sessionId === "sess-frame-oopif-otp") {
            return { executionContextId: 30 };
          }
          throw new Error(`Unexpected frameId ${params.frameId}`);
        case "Runtime.evaluate": {
          const expr = String(params.expression || "");
          if (params.contextId === 10) {
            if (mode === "coord-password") {
              assert.match(expr, /elementFromPoint/, "main-frame probe must support coordinate elementFromPoint");
              return {
                result: {
                  value: {
                    title: "Checkout",
                    elementLabel: "Password",
                    elementRole: "input",
                    isSecureField: true,
                    sensitivePageKind: "login",
                  },
                },
              };
            }
            return {
              result: {
                value: {
                  title: "Checkout",
                  elementLabel: "Card frame",
                  elementRole: "iframe",
                  isSecureField: false,
                  sensitivePageKind: "",
                  targetedIframe:
                    mode === "same-process-payment"
                      ? { src: "https://js.stripe.com/v3/elements-inner-card.html", left: 100, top: 200 }
                      : mode === "payment-over-login"
                        ? { src: "https://js.stripe.com/v3/unprobed-card.html", left: 100, top: 200 }
                        : null,
                },
              },
            };
          }
          if (params.contextId === 20) {
            return {
              result: {
                value: {
                  elementLabel: "Card number",
                  elementRole: "input",
                  isSecureField: true,
                  sensitivePageKind: "payment",
                },
              },
            };
          }
          if (params.contextId === 25) {
            return {
              result: {
                value: {
                  elementLabel: "Sign in",
                  elementRole: "input",
                  isSecureField: false,
                  sensitivePageKind: "login",
                },
              },
            };
          }
          if (params.contextId === 30) {
            return {
              result: {
                value: {
                  elementLabel: "Verification code",
                  elementRole: "input",
                  isSecureField: true,
                  sensitivePageKind: "2fa",
                },
              },
            };
          }
          return { result: { value: null } };
        }
        default:
          return {};
      }
    },
  };

  const driver = new LocalBrowserDriver({ runtime: mockRuntime, localPolicy: policy });

  // 1. Same-process cross-origin payment iframe probe.
  mode = "same-process-payment";
  const paymentProbe = await driver.inspectTarget("computer_browser", { action: "click", x: 140, y: 220 });
  assert.equal(paymentProbe.origin, "https://shop.example.com", "top-level CDP origin must never be overwritten");
  assert.equal(paymentProbe.sensitivePageKind, "payment");
  assert.equal(paymentProbe.isSecureField, true);

  // 2. OOPIF cross-origin 2FA iframe probe attaches to iframe target and detaches afterwards.
  mode = "oopif-2fa";
  const oopifProbe = await driver.inspectTarget("computer_browser", { action: "type", text: "123456" });
  assert.equal(oopifProbe.origin, "https://shop.example.com");
  assert.equal(oopifProbe.sensitivePageKind, "2fa");
  assert.equal(oopifProbe.isSecureField, true);
  assert.ok(detachedSessions.includes("sess-frame-oopif-otp"), "OOPIF probe must detach temporary iframe session");

  // 3. Coordinate-based element-at-point probing in main frame.
  mode = "coord-password";
  const coordProbe = await driver.inspectTarget("computer_browser", { action: "click", x: 180, y: 260 });
  assert.equal(coordProbe.isSecureField, true);
  assert.equal(coordProbe.sensitivePageKind, "login");

  // 4. Targeted known-payment iframe promotes over sibling login classification even when unprobed.
  mode = "payment-over-login";
  const promotedProbe = await driver.inspectTarget("computer_browser", { action: "click", x: 140, y: 220 });
  assert.equal(promotedProbe.sensitivePageKind, "payment");
  assert.equal(promotedProbe.isSecureField, true);

  // 5. Repeated inspectTarget calls reuse cached isolated-world contexts instead of leaking new worlds.
  const callsBeforeRepeat = createWorldCalls;
  await driver.inspectTarget("computer_browser", { action: "click", x: 140, y: 220 });
  assert.equal(
    createWorldCalls,
    callsBeforeRepeat,
    "repeated inspectTarget on same session/frame must reuse cached isolated world",
  );

  // 6. Redirected unnamed iframe still matches targetedIframe for coordinate translation.
  let seenLocalPointExpr = "";
  const origMockSend = mockRuntime.sendCdp;
  mockRuntime.sendCdp = async (method, params = {}, opts = {}) => {
    if (method === "Runtime.evaluate" && params.contextId === 20) {
      seenLocalPointExpr = String(params.expression || "");
    }
    if (method === "Runtime.evaluate" && params.contextId === 10 && mode === "redirected-iframe") {
      return {
        result: {
          value: {
            title: "Checkout",
            elementLabel: "Card frame",
            elementRole: "iframe",
            isSecureField: false,
            sensitivePageKind: "",
            targetedIframe: {
              src: "https://js.stripe.com/v3/initial-start.html",
              name: "",
              frameIndex: 0,
              left: 100,
              top: 200,
            },
          },
        },
      };
    }
    if (method === "Page.getFrameTree" && mode === "redirected-iframe") {
      return {
        frameTree: {
          frame: { id: "frame-main", url: "https://shop.example.com/checkout" },
          childFrames: [
            {
              frame: {
                id: "frame-stripe-card",
                url: "https://js.stripe.com/v3/redirected-card-input.html",
              },
              childFrames: [],
            },
          ],
        },
      };
    }
    return origMockSend(method, params, opts);
  };
  mode = "redirected-iframe";
  const redirectedProbe = await driver.inspectTarget("computer_browser", { action: "click", x: 145, y: 235 });
  assert.equal(redirectedProbe.sensitivePageKind, "payment");
  assert.equal(redirectedProbe.isSecureField, true);
  assert.match(seenLocalPointExpr, /atPoint\(45,\s*35\)/, "redirected iframe must receive translated local coordinates");
});

test("LocalBrowserDriver iframe probe never exposes input value attribute, never maps DOM frameIndex to BFS order, and never attaches OOPIF targets by URL across tabs (DITTO-3589)", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-lbd-iframe-sec-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
  policy.setBrowserControlEnabled(true);

  const attachedTargets = [];
  const capturedExprByContext = new Map();
  let scenario = "value-redaction";

  const mockRuntime = {
    isRunning: () => true,
    discoverBrowsers: () => ({ recommended: { binaryPath: "/fake/chrome" } }),
    ensureRunning: async () => ({ running: true }),
    stopAutomation: async () => ({ running: false }),
    onCdpEvent: () => () => {},
    sendCdp: async (method, params = {}, opts = {}) => {
      switch (method) {
        case "Target.getTargets": {
          const targets = [
            { targetId: "tab-current", type: "page", url: "https://app.example.com/form", title: "Form" },
          ];
          if (scenario === "cross-tab-oopif") {
            targets.push({
              targetId: "frame-other-tab-oopif",
              type: "iframe",
              url: "https://shared.example.net/widget",
              title: "Other Tab Widget",
            });
          }
          return { targetInfos: targets };
        }
        case "Target.getTargetInfo":
          return {
            targetInfo: {
              targetId: "tab-current",
              type: "page",
              url: "https://app.example.com/form",
              title: "Form",
            },
          };
        case "Target.attachToTarget":
          attachedTargets.push(params.targetId);
          return { sessionId: `sess-${params.targetId}` };
        case "Target.detachFromTarget":
          return {};
        case "Page.getFrameTree": {
          if (scenario === "value-redaction") {
            return {
              frameTree: {
                frame: { id: "frame-main", url: "https://app.example.com/form" },
                childFrames: [
                  {
                    frame: { id: "frame-child-1", url: "https://partner.example.org/embed" },
                    childFrames: [],
                  },
                ],
              },
            };
          }
          if (scenario === "nested-srcdoc") {
            return {
              frameTree: {
                frame: { id: "frame-main", url: "https://app.example.com/form" },
                childFrames: [
                  {
                    frame: { id: "frame-sibling", url: "https://widgets.example.org/banner", name: "banner" },
                    childFrames: [
                      {
                        frame: { id: "frame-nested-srcdoc", url: "about:srcdoc", name: "" },
                        childFrames: [],
                      },
                    ],
                  },
                ],
              },
            };
          }
          if (scenario === "cross-tab-oopif") {
            return {
              frameTree: {
                frame: { id: "frame-main", url: "https://app.example.com/form" },
                childFrames: [
                  {
                    frame: { id: "frame-same-proc-failed", url: "https://shared.example.net/widget" },
                    childFrames: [],
                  },
                ],
              },
            };
          }
          return { frameTree: { frame: { id: "frame-main", url: "https://app.example.com/form" }, childFrames: [] } };
        }
        case "Page.createIsolatedWorld": {
          if (params.frameId === "frame-main") return { executionContextId: 100 };
          if (params.frameId === "frame-child-1") return { executionContextId: 101 };
          if (params.frameId === "frame-sibling") return { executionContextId: 102 };
          if (params.frameId === "frame-nested-srcdoc") return { executionContextId: 103 };
          if (params.frameId === "frame-same-proc-failed") {
            throw new Error("No frame for given id found");
          }
          if (opts.sessionId === "sess-frame-other-tab-oopif") {
            return { executionContextId: 199 };
          }
          throw new Error(`Unexpected frameId ${params.frameId}`);
        }
        case "Runtime.evaluate": {
          const expr = String(params.expression || "");
          capturedExprByContext.set(params.contextId, expr);

          if (scenario === "value-redaction") {
            const makeFakeDocument = (inputAttrs) => {
              const fakeInput = {
                tagName: "INPUT",
                innerText: "",
                getAttribute: (k) => (Object.prototype.hasOwnProperty.call(inputAttrs, k) ? inputAttrs[k] : null),
                getBoundingClientRect: () => ({ left: 0, top: 0 }),
              };
              return {
                title: "Form",
                body: {},
                documentElement: {},
                activeElement: fakeInput,
                elementFromPoint: () => fakeInput,
                querySelector: () => null,
                querySelectorAll: () => [],
              };
            };
            if (params.contextId === 100) {
              const res = vm.runInNewContext(expr, {
                document: makeFakeDocument({ type: "text", value: "4111-1111-1111-1111" }),
                CSS: { escape: (s) => s },
              });
              return { result: { value: res } };
            }
            if (params.contextId === 101) {
              const res = vm.runInNewContext(expr, {
                document: makeFakeDocument({ type: "text", value: "4242-4242-4242-4242" }),
              });
              return { result: { value: res } };
            }
          }

          if (scenario === "nested-srcdoc") {
            if (params.contextId === 100) {
              return {
                result: {
                  value: {
                    title: "Form",
                    elementLabel: "",
                    elementRole: "iframe",
                    isSecureField: false,
                    sensitivePageKind: "",
                    // Nested srcdoc iframe has empty src/name and DOM frameIndex 0,
                    // which would collide with BFS childFrames[0] (frame-sibling).
                    targetedIframe: {
                      src: "",
                      name: "",
                      title: "",
                      frameIndex: 0,
                      left: 100,
                      top: 200,
                    },
                  },
                },
              };
            }
            if (params.contextId === 102) {
              return {
                result: {
                  value: {
                    elementLabel: "Sibling banner",
                    elementRole: "div",
                    isSecureField: false,
                    sensitivePageKind: "login",
                  },
                },
              };
            }
            if (params.contextId === 103) {
              return {
                result: {
                  value: {
                    elementLabel: "",
                    elementRole: "",
                    isSecureField: false,
                    sensitivePageKind: "",
                  },
                },
              };
            }
          }

          if (scenario === "cross-tab-oopif") {
            if (params.contextId === 100) {
              return {
                result: {
                  value: {
                    title: "Form",
                    elementLabel: "Continue",
                    elementRole: "button",
                    isSecureField: false,
                    sensitivePageKind: "",
                    targetedIframe: null,
                  },
                },
              };
            }
            if (params.contextId === 199) {
              return {
                result: {
                  value: {
                    elementLabel: "Other tab OTP",
                    elementRole: "input",
                    isSecureField: true,
                    sensitivePageKind: "2fa",
                  },
                },
              };
            }
          }

          return { result: { value: null } };
        }
        default:
          return {};
      }
    },
  };

  const driver = new LocalBrowserDriver({ runtime: mockRuntime, localPolicy: policy });

  // 1. Neither main-frame nor cross-origin iframe probe exposes input `value` attributes in elementLabel.
  scenario = "value-redaction";
  const valueProbe = await driver.inspectTarget("computer_browser", { action: "click", x: 10, y: 10 });
  assert.equal(valueProbe.elementLabel, "", "input value attribute must never leak into elementLabel");
  assert.equal(JSON.stringify(valueProbe).includes("4111-1111"), false);
  assert.equal(JSON.stringify(valueProbe).includes("4242-4242"), false);
  // Sanity check: placeholder label is still returned by the iframe probe expression.
  const iframeExpr = capturedExprByContext.get(101);
  assert.ok(iframeExpr, "expected iframe probe expression to be evaluated");
  const placeholderResult = vm.runInNewContext(iframeExpr, {
    document: {
      body: {},
      activeElement: {
        tagName: "INPUT",
        innerText: "",
        getAttribute: (k) => (k === "placeholder" ? "Card number" : k === "value" ? "4242-secret" : null),
      },
      querySelector: () => null,
    },
  });
  assert.equal(placeholderResult.elementLabel, "Card number");

  // 2. Nested srcdoc iframe with empty src/name must NOT map DOM frameIndex onto BFS childFrames[0].
  scenario = "nested-srcdoc";
  capturedExprByContext.clear();
  const srcdocProbe = await driver.inspectTarget("computer_browser", { action: "click", x: 145, y: 235 });
  const siblingExpr = capturedExprByContext.get(102) || "";
  assert.doesNotMatch(
    siblingExpr,
    /atPoint\(45,\s*35\)/,
    "ambiguous srcdoc iframe must not pass translated coordinates to unrelated BFS sibling frame",
  );
  assert.equal(
    srcdocProbe.isSecureField,
    false,
    "unrelated sibling frame must not be treated as targetedIframe to promote isSecureField",
  );

  // 3. Failed child-frame probe must NOT attach to another tab's OOPIF target by URL match alone.
  scenario = "cross-tab-oopif";
  attachedTargets.length = 0;
  const crossTabProbe = await driver.inspectTarget("computer_browser", { action: "click", x: 20, y: 20 });
  assert.equal(
    attachedTargets.includes("frame-other-tab-oopif"),
    false,
    "must not attach to another tab's OOPIF target when targetId does not match child.id",
  );
  assert.equal(crossTabProbe.sensitivePageKind, "");
  assert.equal(crossTabProbe.isSecureField, false);
  assert.equal(crossTabProbe.elementLabel, "Continue");
});

test("LocalBrowserDriver Stage 1 upgrades: AX diffs, file chooser upload, 0-999 coords, tab ownership, takeover reasons, and browsing issues", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-driver-stage1-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const sampleFile = path.join(tmpDir, "post-image.png");
  fs.writeFileSync(sampleFile, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

  const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
  policy.setBrowserControlEnabled(true);

  const axNodesState = [
    { ignored: false, role: { value: "button" }, name: { value: "Post" } },
    { ignored: false, role: { value: "textbox" }, name: { value: "What is happening?" } },
  ];
  const uploadedPayloads = [];
  const clickedCoords = [];
  let interceptCalls = [];
  const listeners = new Map();
  const tabs = [{ targetId: "tab-1", type: "page", url: "https://x.com/compose/post", title: "Compose / X" }];

  const stubRuntime = {
    isRunning: () => true,
    discoverBrowsers: () => ({ recommended: { binaryPath: "/fake/chrome", name: "Ditto Browser" } }),
    ensureRunning: async () => ({ running: true }),
    onCdpEvent(method, fn) {
      let set = listeners.get(method);
      if (!set) {
        set = new Set();
        listeners.set(method, set);
      }
      set.add(fn);
      return () => set.delete(fn);
    },
    emit(method, params, sessionId = "sess-tab-1") {
      for (const fn of listeners.get(method) || []) fn(params, sessionId);
    },
    async stopAutomation() {},
    async sendCdp(method, params = {}, opts = {}) {
      switch (method) {
        case "Target.getTargets":
          return { targetInfos: tabs.map((tab) => ({ ...tab })) };
        case "Target.getTargetInfo": {
          const matched = tabs.find((tab) => tab.targetId === params.targetId) || tabs[0];
          return { targetInfo: { ...matched } };
        }
        case "Target.attachToTarget":
          return { sessionId: `sess-${params.targetId}` };
        case "Target.createTarget": {
          const next = { targetId: `tab-${tabs.length + 1}`, type: "page", url: params.url || "about:blank", title: "New" };
          tabs.push(next);
          return { targetId: next.targetId };
        }
        case "Target.activateTarget":
          return {};
        case "Accessibility.getFullAXTree":
          return { nodes: axNodesState.map((n) => ({ ...n })) };
        case "Page.setInterceptFileChooserDialog":
          interceptCalls.push(Boolean(params.enabled));
          return {};
        case "DOM.setFileInputFiles":
          uploadedPayloads.push(params);
          return {};
        case "Input.dispatchMouseEvent":
          if (params.type === "mousePressed") {
            clickedCoords.push({ x: params.x, y: params.y });
            // Simulate page opening a file chooser on click when intercept is active.
            if (interceptCalls[interceptCalls.length - 1] === true) {
              setTimeout(() => {
                stubRuntime.emit("Page.fileChooserOpened", { backendNodeId: 777, mode: "selectSingle" }, opts.sessionId);
              }, 10);
            }
          }
          return {};
        case "Runtime.evaluate": {
          const expr = String(params.expression || "");
          if (expr === "document.readyState") return { result: { value: "complete" } };
          if (expr.includes("window.innerWidth")) return { result: { value: { width: 1000, height: 800 } } };
          if (expr.includes("sensitivePageKind")) {
            return {
              result: {
                value: {
                  title: "Compose / X",
                  elementLabel: "Add photos or video",
                  elementRole: "button",
                  isSecureField: false,
                  sensitivePageKind: "",
                },
              },
            };
          }
          if (expr.includes("text_total_chars")) {
            return {
              result: {
                value: {
                  url: "https://x.com/compose/post",
                  title: "Compose / X",
                  text: "Compose post",
                  text_total_chars: 12,
                  text_truncated: false,
                  elements: [{ ref: "g1e1", tag: "button", role: "button", label: "Post" }],
                },
              },
            };
          }
          if (expr.includes("scrollIntoView")) {
            return { result: { value: { x: 250, y: 310, tag: "button", isSecureField: false } } };
          }
          return { result: { value: null } };
        }
        default:
          return {};
      }
    },
  };

  const issuesSeen = [];
  let allowLocalUpload = false;
  const localUploadRequests = [];
  const driver = new LocalBrowserDriver({
    runtime: stubRuntime,
    localPolicy: policy,
    onBrowsingIssue: (entry) => issuesSeen.push(entry),
    onApproveUpload: async (req) => {
      localUploadRequests.push(req);
      return allowLocalUpload;
    },
  });

  // 1. First snapshot returns full AX tree + site_skill match for X.
  const snap1 = await driver.call("computer_browser", { action: "snapshot" });
  assert.equal(snap1.isError, false);
  assert.equal(snap1.structuredContent.ax_unchanged, false);
  assert.match(snap1.structuredContent.ax_tree, /\[ax1\] button "Post"/);
  assert.equal(snap1.structuredContent.site_skill.id, "x");

  // 2. Second identical snapshot emits compact "no change" AX diff.
  const snap2 = await driver.call("computer_browser", { action: "snapshot" });
  assert.equal(snap2.structuredContent.ax_unchanged, true);
  assert.equal(snap2.structuredContent.ax_diff, "no change");

  // 3. Mutated AX tree emits incremental "~" diff line.
  axNodesState.push({ ignored: false, role: { value: "status" }, name: { value: "Draft saved" } });
  const snap3 = await driver.call("computer_browser", { action: "snapshot" });
  assert.equal(snap3.structuredContent.ax_unchanged, false);
  assert.match(snap3.structuredContent.ax_diff, /~ \[ax3\] status "Draft saved"/);

  // 4. Normalized 0-999 coordinate click scales cleanly to viewport CSS px (500/1000 * 1000 = 500, 250/1000 * 800 = 200).
  clickedCoords.length = 0;
  const normClick = await driver.call("computer_browser", {
    action: "click",
    x: 500,
    y: 250,
    coord_space: "normalized_1000",
  });
  assert.equal(normClick.isError, false);
  assert.deepEqual(clickedCoords[0], { x: 500, y: 200 });

  // 5. File chooser interception upload rejects remote callContext consent,
  // and succeeds ONLY with Mac-local onApproveUpload consent (supporting symlinks to regular files).
  const remoteOnlyUpload = await driver.call(
    "computer_browser_upload",
    {
      role: "button",
      name: "Add photos or video",
      files: [sampleFile],
    },
    { approvedUploadFiles: [sampleFile] },
  );
  assert.equal(remoteOnlyUpload.isError, true);
  assert.equal(remoteOnlyUpload.structuredContent.code, "upload_approval_required");
  assert.equal(uploadedPayloads.length, 0);

  allowLocalUpload = true;
  const symlinkFile = path.join(tmpDir, "post-link.png");
  fs.symlinkSync(sampleFile, symlinkFile);
  const uploadRes = await driver.call("computer_browser_upload", {
    role: "button",
    name: "Add photos or video",
    files: [symlinkFile],
  });
  assert.equal(uploadRes.isError, false);
  assert.equal(uploadRes.structuredContent.uploaded, true);
  assert.equal(uploadRes.structuredContent.fileCount, 1);
  assert.equal(localUploadRequests.length, 2);
  assert.equal(uploadedPayloads.length, 1);
  assert.equal(uploadedPayloads[0].backendNodeId, 777);
  assert.deepEqual(uploadedPayloads[0].files, [fs.realpathSync(sampleFile)]);
  assert.deepEqual(interceptCalls, [true, false]);

  // 6. Tab ownership states track agent_ephemeral tabs and explicit deliverable marking.
  const openRes = await driver.call("computer_browser", {
    action: "tabs",
    tab_action: "new",
    url: "https://example.com/",
  });
  assert.equal(openRes.isError, false);
  assert.equal(driver.getTabOwnership(openRes.structuredContent.targetId), "agent_ephemeral");
  const markRes = await driver.call("computer_browser", {
    action: "tabs",
    tab_action: "set_ownership",
    ownership: "deliverable",
  });
  assert.equal(markRes.isError, false);
  assert.equal(markRes.structuredContent.ownership, "deliverable");

  // 7. Structured browsingIssue telemetry records redacted URL and HTTP status evidence.
  const issueRes = await driver.call("computer_browser_browsing_issue", {
    kind: "captcha_required",
    url: "https://x.com/challenge?token=secret-query",
    http_status: 403,
    detail: "Cloudflare interstitial shown",
  });
  assert.equal(issueRes.isError, false);
  assert.equal(issuesSeen.length, 1);
  assert.equal(issuesSeen[0].kind, "captcha_required");
  assert.equal(issuesSeen[0].httpStatus, 403);
  assert.equal(issuesSeen[0].url, "https://x.com/challenge");

  // 8. Structured takeover pauses agent control with normalized reason (never automates CAPTCHA).
  const takeoverRes = await driver.call("computer_browser", {
    action: "takeover",
    reason: "captcha",
  });
  assert.equal(takeoverRes.isError, false);
  assert.equal(takeoverRes.structuredContent.reason, "captcha");
  assert.equal(driver.isHumanControlActive(), true);
});

function createHumanInputFixture(t, { url = "https://docs.example.com/guide", permission = "allow" } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-lbd-human-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
  policy.setBrowserControlEnabled(true);
  const runtime = createStubBrowserRuntime({ initialUrl: url, initialTitle: "Private page" });
  const sent = [];
  const sendCdp = runtime.sendCdp.bind(runtime);
  runtime.sendCdp = async (method, params, opts) => {
    if (method.startsWith("Input.")) sent.push({ method, params });
    return sendCdp(method, params, opts);
  };
  const driver = new LocalBrowserDriver({
    runtime,
    localPolicy: policy,
    browserSettings: { checkPermission: () => permission },
  });
  return { driver, policy, sent };
}

test("LocalBrowserDriver never accepts human input through the agent's composite tool", async (t) => {
  const { driver, sent } = createHumanInputFixture(t);
  for (const humanControl of [false, true]) {
    driver.setHumanControl(humanControl);
    for (const context of [null, { verifiedHumanInput: true, controlState: "human" }]) {
      const res = await driver.call(
        "computer_browser",
        { action: "human_input", args: { action: "click", x: 5, y: 5 } },
        context,
      );
      assert.equal(res.isError, true);
      assert.equal(res.structuredContent.code, "human_input_unauthorized");
    }
  }
  assert.deepEqual(sent, []);
});

test("LocalBrowserDriver accepts human input only from a verified person who has control", async (t) => {
  const { driver, sent } = createHumanInputFixture(t);
  const click = (context) =>
    driver.call("computer_browser_human_input", { action: "click", x: 5, y: 5 }, context);

  driver.setHumanControl(true);
  for (const context of [null, {}, { verifiedHumanInput: "true" }, { controlState: "human" }]) {
    assert.equal((await click(context)).structuredContent.code, "human_input_unauthorized");
  }
  assert.deepEqual(sent, []);

  assert.equal((await click({ verifiedHumanInput: true })).isError, false);
  assert.ok(sent.length > 0);

  // Input still in flight when the user hands control back is refused, not applied.
  driver.setHumanControl(false);
  sent.length = 0;
  const late = await click({ verifiedHumanInput: true, controlState: "agent" });
  assert.equal(late.isError, true);
  assert.equal(late.structuredContent.code, "human_control_inactive");
  assert.deepEqual(sent, []);

  // Live View takeover from a phone is tracked by the relay's control state.
  assert.equal((await click({ verifiedHumanInput: true, controlState: "human" })).isError, false);

  // Pausing at this Mac holds the browser too, and nobody elsewhere may act.
  driver.setHumanControl(true);
  sent.length = 0;
  const paused = await click({ verifiedHumanInput: true, controlState: "paused" });
  assert.equal(paused.structuredContent.code, "human_control_inactive");
  assert.deepEqual(sent, []);
});

test("LocalBrowserDriver takeover redacts the page URL and hides pages the agent may not browse", async (t) => {
  const url = "https://login.example.com/callback?code=secret-code&state=1#frag";
  const allowed = createHumanInputFixture(t, { url });
  const open = await allowed.driver.call("computer_browser", { action: "takeover", reason: "authentication" });
  assert.equal(open.isError, false);
  assert.equal(open.structuredContent.url, "https://login.example.com/callback");
  assert.equal(open.structuredContent.origin, "https://login.example.com");

  for (const [permission, named] of [["deny", false], ["ask", true]]) {
    const { driver } = createHumanInputFixture(t, { url, permission });
    const res = await driver.call("computer_browser", { action: "takeover", reason: "authentication" });
    assert.equal(res.isError, false);
    assert.equal(driver.isHumanControlActive(), true, "handing control to the user must keep working");
    assert.doesNotMatch(JSON.stringify(res), /secret-code/);
    // The agent asks for approval of a site by name, as in the tab list.
    assert.equal(/login\.example\.com|Private page/.test(JSON.stringify(res)), named, permission);
  }
});

test("LocalBrowserDriver never logs text a person types during takeover", async (t) => {
  const { driver, policy } = createHumanInputFixture(t);
  driver.setHumanControl(true);
  const human = { verifiedHumanInput: true };
  const typed = "typed-by-person";
  for (const args of [
    { action: "type_text", text: typed },
    { human_action: "type_text", text: typed },
    { human_action: "type_text", args: { text: typed } },
    { action: "human_input", args: { human_action: "type_text", text: typed } },
  ]) {
    const res = await driver.call("computer_browser_human_input", args, human);
    assert.equal(res.isError, false, res.content?.[0]?.text);
  }
  await driver.call("computer_browser_human_input", { action: "press_key", key: "q" }, human);
  await driver.call("computer_browser_human_input", { action: "press_key", key: "Enter" }, human);
  // Refused calls are logged too.
  await driver.call("computer_browser", { action: "human_input", args: { human_action: "type_text", text: typed } });

  const log = policy.readLog(20).filter((entry) => entry.toolName.startsWith("computer_browser"));
  assert.equal(log.length, 7);
  assert.doesNotMatch(JSON.stringify(log), new RegExp(typed));
  const keys = log.map((entry) => entry.args?.key).filter(Boolean);
  assert.deepEqual(keys.sort(), ["Enter", "[REDACTED]"]);
});

test("ComputerRelay vouches for human input from the relay frame, never from the caller's context", async (t) => {
  const { driver, sent } = createHumanInputFixture(t);
  const server = http.createServer();
  const wss = new WebSocketServer({ server });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const relay = new ComputerRelay({
    apiBase: `http://127.0.0.1:${server.address().port}`,
    service: { enabled: false },
    browserDriver: driver,
    liveStream: new ComputerLiveStreamManager({ hostId: randomUUID(), send: () => {} }),
  });
  t.after(async () => {
    relay.stop();
    wss.close();
    await new Promise((r) => server.close(r));
  });
  const linked = relay.link("fixture-bearer-credential-human");
  const [peer] = await once(wss, "connection");
  peer.send(JSON.stringify({ type: "ready", leaseID: randomUUID() }));
  await linked;

  const turnID = randomUUID();
  const sendRpc = async (method, params) => {
    const reply = once(peer, "message");
    const deadline = Math.floor(Date.now() / 1000) + 60;
    peer.send(JSON.stringify({ id: randomUUID(), turnID, method, params, deadline }));
    return JSON.parse((await reply)[0].toString()).result;
  };
  const click = { name: "computer_browser_human_input", arguments: { action: "click", x: 5, y: 5 } };
  const spoofed = { verifiedHumanInput: true, controlState: "human" };
  await sendRpc("open", {});

  // Nobody has taken control: neither a spoofed context nor a flagged frame may act.
  const agent = await sendRpc("call", { ...click, context: spoofed });
  assert.equal(agent.structuredContent.code, "human_input_unauthorized");
  const idle = await sendRpc("call", { ...click, context: spoofed, humanInput: true });
  assert.equal(idle.structuredContent.code, "human_control_inactive");

  peer.send(JSON.stringify({ type: "control.state", state: "human" }));
  const stillAgent = await sendRpc("call", { ...click, context: spoofed });
  assert.equal(stillAgent.structuredContent.code, "human_input_unauthorized");
  assert.deepEqual(sent, []);
  const person = await sendRpc("call", { ...click, humanInput: true });
  assert.equal(person.isError, false, person.content?.[0]?.text);
  assert.ok(sent.length > 0);

  // The origin check still reads the rest of the context.
  const moved = await sendRpc("call", {
    ...click,
    humanInput: true,
    context: { expectedOrigin: "https://other.example.com" },
  });
  assert.equal(moved.structuredContent.code, "origin_changed");
});

function createProtectedPagesFixture(t, { permissions = {}, livePaintHoldMs = 0 } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-lbd-protected-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
  policy.setBrowserControlEnabled(true);
  policy.addDeniedOrigin("bank.example.com");
  const runtime = createStubBrowserRuntime({ initialUrl: "https://docs.example.com/guide" });
  const sent = [];
  const sendCdp = runtime.sendCdp.bind(runtime);
  runtime.sendCdp = async (method, params, opts) => {
    sent.push({ method, params });
    return sendCdp(method, params, opts);
  };
  const resolveSitePermissions = (url) => {
    const browsing = permissions[new URL(url).hostname];
    return browsing
      ? { matchedPattern: new URL(url).hostname, browsing }
      : { matchedPattern: "default", browsing: "allow" };
  };
  const driver = new LocalBrowserDriver({
    runtime,
    localPolicy: policy,
    browserSettings: {
      resolveSitePermissions,
      checkPermission: (url, capability) => resolveSitePermissions(url)[capability],
    },
    livePaintHoldMs,
  });
  return { driver, policy, runtime, sent };
}

const BLOCKED_SITES = ["https://portal.bank.example.com/accounts", "https://blocked.example.org/"];
const PROTECTED_PAGES = [
  "chrome://password-manager/passwords",
  "chrome-extension://abcdefghijklmnop/popup.html",
  "file:///Users/someone/taxes.html",
  "opera://settings",
  "blob:https://blocked.example.org/1f0c",
  ...BLOCKED_SITES,
];

test("LocalBrowserDriver hides protected tabs from the agent and never switches to or closes them", async (t) => {
  const { driver, runtime, sent } = createProtectedPagesFixture(t, {
    permissions: { "blocked.example.org": "deny", "ask.example.org": "ask" },
  });
  const open = [...PROTECTED_PAGES, "https://ask.example.org/"];
  open.forEach((url, i) =>
    runtime.state.tabs.push({ targetId: `extra-${i}`, type: "page", url, title: `Private ${i}` }),
  );
  const tabs = (args) => driver.call("computer_browser", { action: "tabs", ...args });

  const list = await tabs({ tab_action: "list" });
  const listed = list.structuredContent.tabs;
  assert.equal(listed.length, open.length + 1, "tab numbers must keep matching the browser");
  assert.equal(listed[0].url, "https://docs.example.com/guide");
  PROTECTED_PAGES.forEach((url, i) => {
    const { title, url: shown, origin, index, protected: hidden } = listed[i + 1];
    assert.deepEqual(
      { title, shown, origin, index, hidden },
      { title: "[Protected tab]", shown: "", origin: "", index: i + 1, hidden: true },
      url,
    );
  });
  assert.equal(listed.at(-1).url, "https://ask.example.org/", "a site that needs approval can be named");
  runtime.state.tabs.push({ targetId: "blank", type: "page", url: "about:blank", title: "New Tab" });
  assert.equal((await tabs({ tab_action: "list" })).structuredContent.tabs.at(-1).title, "New Tab");
  runtime.state.tabs.pop();
  assert.doesNotMatch(JSON.stringify(list), /password-manager|bank\.example|Private 0/);

  await tabs({ tab_action: "switch", tab_index: 0 });
  sent.length = 0;
  for (let index = 1; index <= open.length; index += 1) {
    for (const tab_action of ["switch", "close"]) {
      const res = await tabs({ tab_action, tab_index: index });
      assert.equal(res.structuredContent.decision, "refused_locally", `${tab_action} ${open[index - 1]}`);
      // Only the site that needs approval is named, so the agent can ask for it.
      const named = /password-manager|example\.(?:com|org)|chrome|opera|file:/.test(JSON.stringify(res));
      assert.equal(named, index === open.length, `${tab_action} ${open[index - 1]}`);
    }
  }
  assert.equal(driver.activeTargetId, "tab-1");
  assert.equal(sent.some(({ method }) => /activateTarget|closeTarget/.test(method)), false);
});

test("LocalBrowserDriver does not name a protected page the person has open", async (t) => {
  const { driver, policy, runtime } = createProtectedPagesFixture(t, {
    permissions: { "blocked.example.org": "deny" },
  });
  for (const url of BLOCKED_SITES) {
    runtime.setCurrentUrl(url, "Private title");
    for (const args of [{ action: "snapshot" }, { action: "screenshot" }, { action: "click", x: 1, y: 1 }]) {
      for (const context of [null, { expectedOrigin: "https://docs.example.com" }]) {
        const res = await driver.call("computer_browser", args, context);
        assert.equal(res.isError, true);
        assert.doesNotMatch(JSON.stringify(res), /bank|blocked\.example|Private title/);
      }
    }
  }
  assert.match(JSON.stringify(policy.readLog(50)), /portal\.bank\.example\.com/, "the local log keeps the reason");
  const named = await driver.call("computer_browser", { action: "open", url: BLOCKED_SITES[0] });
  assert.match(JSON.stringify(named), /bank\.example\.com/, "the agent named this one itself");
});

test("LocalBrowserDriver does not name a protected page an action lands on", async (t) => {
  const { driver, runtime } = createProtectedPagesFixture(t, {
    permissions: { "blocked.example.org": "deny" },
  });
  const sendCdp = runtime.sendCdp;
  for (const landed of PROTECTED_PAGES) {
    runtime.setCurrentUrl("https://docs.example.com/guide", "Guide");
    // Every kind of action here ends with the page sending the tab elsewhere.
    runtime.sendCdp = async (method, ...rest) => {
      const result = await sendCdp(method, ...rest);
      if (/^(?:Page\.(?:navigate|reload)|Input\.)/.test(method)) runtime.setCurrentUrl(landed, "Private title");
      return result;
    };
    for (const args of [
      { action: "open", url: "https://docs.example.com/next" },
      { action: "click", x: 5, y: 5 },
      { action: "type", text: "hello" },
      { action: "reload" },
    ]) {
      runtime.setCurrentUrl("https://docs.example.com/guide", "Guide");
      const res = await driver.call("computer_browser", args);
      assert.equal(res.isError, false, res.content?.[0]?.text);
      assert.equal(res.structuredContent.protected, true, `${args.action} ${landed}`);
      const shown = JSON.stringify(res);
      assert.equal(shown.includes("Private title") || shown.includes(landed), false, `${args.action} ${landed}`);
    }
    runtime.sendCdp = sendCdp;
  }
});

test("Live View never captures a protected page or a page that embeds a blocked site", async (t) => {
  const { driver, policy, runtime, sent } = createProtectedPagesFixture(t, {
    permissions: { "blocked.example.org": "deny" },
  });
  const source = driver.createLiveViewSource();
  const assertBlocked = async (label) => {
    sent.length = 0;
    const frame = await source.capture();
    assert.deepEqual(frame, { protected: true }, label);
    assert.equal(sent.some(({ method }) => /startScreencast|captureScreenshot/.test(method)), false, label);
  };
  for (const url of PROTECTED_PAGES) {
    runtime.setCurrentUrl(url);
    await assertBlocked(url);
  }
  runtime.setCurrentUrl("https://docs.example.com/guide");
  for (const url of [...BLOCKED_SITES, "blob:https://portal.bank.example.com/1f0c"]) {
    runtime.frames.push("https://ads.example.net/", "about:srcdoc", url);
    await assertBlocked(`embedded ${url}`);
    runtime.frames.length = 0;
  }

  // A frame of another site runs as its own target.
  const embedded = { targetId: "oopif", type: "iframe", url: "https://bank.example.com/login" };
  runtime.state.tabs.push(embedded);
  await assertBlocked("separate frame target");
  embedded.parentFrameId = "child-of-another-tab";
  runtime.state.tabs.push(
    { targetId: "child-of-another-tab", type: "iframe", url: "https://x.example/", parentFrameId: "tab-2" },
    { targetId: "tab-2", type: "page", url: "https://other.example.com/" },
  );
  assert.ok((await source.capture()).data, "another tab's frames do not matter");
  runtime.state.tabs.length = 1;

  // The Electron browser reports such frames itself.
  const top = { url: "https://docs.example.com/guide", securityOrigin: "https://docs.example.com", name: "" };
  for (const inner of [
    { url: "https://bank.example.com/login", securityOrigin: "https://bank.example.com", name: "" },
    { url: "about:blank", securityOrigin: "https://bank.example.com", name: "" },
  ]) {
    runtime.listFrames = () => [top, inner];
    await assertBlocked(`Electron subframe ${inner.url}`);
  }
  delete runtime.listFrames;

  // What cannot be checked is not shown, and is not called protected either.
  const sendCdp = runtime.sendCdp;
  runtime.sendCdp = async (method, ...rest) => {
    if (method === "Page.getFrameTree") throw new Error("navigating");
    return sendCdp(method, ...rest);
  };
  sent.length = 0;
  assert.equal(await source.capture(), null);
  assert.equal(sent.some(({ method }) => /startScreencast|captureScreenshot/.test(method)), false);
  runtime.sendCdp = sendCdp;

  // Extensions, such as password managers, add a frame to most pages.
  runtime.frames.push(
    "https://ads.example.net/",
    "blob:https://docs.example.com/1f0c",
    "about:srcdoc",
    "data:text/html,x",
    "chrome-extension://abc/inline.html",
  );
  assert.ok((await source.capture()).data, "ordinary pages are still shown");

  assert.equal((await source.checkPermission()).granted, true);
  policy.setBrowserControlEnabled(false);
  const off = await source.checkPermission();
  assert.deepEqual([off.granted, off.code], [false, "browser_control_disabled"]);
});

test("Live View shows a site that needs approval only to a person who has control", async (t) => {
  const { driver, runtime } = createProtectedPagesFixture(t, {
    permissions: { "ask.example.org": "ask", "blocked.example.org": "deny" },
  });
  const source = driver.createLiveViewSource();
  runtime.setCurrentUrl("https://ask.example.org/login");
  assert.deepEqual(await source.capture(), { protected: true });
  driver.setHumanControl(true);
  assert.ok((await source.capture()).data);
  runtime.setCurrentUrl("https://blocked.example.org/");
  assert.deepEqual(await source.capture(), { protected: true });
});

test("Live View waits after a protected page, which may still be on screen", async (t) => {
  const { driver, runtime } = createProtectedPagesFixture(t, { livePaintHoldMs: 80 });
  const source = driver.createLiveViewSource();
  const waited = () => new Promise((resolve) => setTimeout(resolve, 100));
  const allowed = "https://docs.example.com/guide";
  const navigated = (url) => {
    runtime.setCurrentUrl(url);
    runtime.emitEvent("Page.frameNavigated", { frame: { id: "tab-1", url } });
  };
  assert.ok((await source.capture()).data);

  // Seen by a capture.
  navigated(BLOCKED_SITES[0]);
  assert.deepEqual(await source.capture(), { protected: true });
  navigated(allowed);
  assert.equal(await source.capture(), null);
  await waited();
  assert.ok((await source.capture()).data);

  // Opened and left between two captures.
  navigated(BLOCKED_SITES[0]);
  navigated(allowed);
  assert.equal(await source.capture(), null);
  await waited();
  assert.ok((await source.capture()).data);

  navigated("https://docs.example.com/next");
  assert.ok((await source.capture()).data, "ordinary pages do not wait");
});

test("Live View drops the picture when the page changes while it is being taken", async (t) => {
  const { driver, runtime } = createProtectedPagesFixture(t);
  const source = driver.createLiveViewSource();
  const denied = "https://portal.bank.example.com/accounts";
  const screencast = (data) =>
    runtime.emitEvent("Page.screencastFrame", { data, sessionId: 1, metadata: {} });
  assert.ok((await source.capture()).data);

  // Navigation that the page has not been re-checked for yet.
  screencast("before-navigation");
  runtime.emitEvent("Page.frameNavigated", { frame: { id: "tab-1", url: "https://docs.example.com/next" } });
  assert.notEqual((await source.capture())?.data, "before-navigation");

  // The tab moves to a denied site after the first check.
  const sendCdp = runtime.sendCdp;
  runtime.sendCdp = async (method, ...rest) => {
    const result = await sendCdp(method, ...rest);
    if (method === "Page.captureScreenshot") runtime.setCurrentUrl(denied);
    return result;
  };
  assert.equal((await source.capture())?.data, undefined);
  runtime.sendCdp = sendCdp;
  assert.equal(runtime.state.screencastStopped, true);

  // Frames still arriving are ignored, and the view comes back with an allowed page.
  screencast("denied-page");
  assert.equal((await source.capture())?.data, undefined);
  runtime.setCurrentUrl("https://docs.example.com/guide");
  const resumed = await source.capture();
  assert.ok(resumed.data);
  assert.notEqual(resumed.data, "denied-page");
});

const BANK = "https://portal.bank.example.com";
/** Each puts a protected site in the first tab, although its address may not say so. */
const OWNED_PAGES = [
  ["a blob page", (runtime) => runtime.setCurrentUrl(`blob:${BANK}/1f0c`, "Private title")],
  [
    "a blank page a site filled in",
    (runtime) => {
      runtime.setCurrentUrl("about:blank", "Private title");
      runtime.blank.securityOrigin = BANK;
    },
  ],
  [
    "a blank page nobody can be found for",
    (runtime) => {
      runtime.setCurrentUrl("about:blank", "Private title");
      runtime.blank.securityOrigin = "null";
      runtime.state.tabs[0].openerId = "gone";
    },
  ],
];
const EMBEDDED_BANK = [
  ["by address", `${BANK}/pay`],
  ["sandboxed", { url: `${BANK}/pay`, securityOrigin: "://" }],
  ["blank", { url: "about:blank", securityOrigin: BANK }],
  ["srcdoc", { url: "about:srcdoc", securityOrigin: BANK }],
  ["blob", { url: `blob:${BANK}/1f0c`, securityOrigin: BANK }],
];
const HARMLESS_FRAMES = [
  "https://ads.example.net/",
  { url: "https://ads.example.net/box", securityOrigin: "://" },
  { url: "about:blank", securityOrigin: "://" },
  { url: "about:srcdoc", securityOrigin: "null" },
  { url: "about:srcdoc", securityOrigin: "https://docs.example.com" },
  { url: "data:text/html,x", securityOrigin: "://" },
  "chrome-extension://abc/inline.html",
  "",
];
const hasImage = (res) => res.content.some((part) => part.type === "image");

test("Site permissions follow a page whose address does not name its site", async (t) => {
  for (const [label, show] of OWNED_PAGES) {
    const { driver, runtime, sent } = createProtectedPagesFixture(t);
    show(runtime);
    for (const args of [
      { action: "snapshot" },
      { action: "screenshot" },
      { action: "snapshot", screenshot: true },
      { action: "click", x: 1, y: 1 },
    ]) {
      const res = await driver.call("computer_browser", args);
      assert.equal(res.structuredContent.decision, "refused_locally", `${args.action} on ${label}`);
      assert.equal(hasImage(res), false);
      assert.doesNotMatch(JSON.stringify(res), /bank|Private title|Hello docs/, `${args.action} on ${label}`);
    }
    assert.equal(sent.some(({ method }) => method === "Page.captureScreenshot"), false, label);
    const list = await driver.call("computer_browser", { action: "tabs" });
    assert.equal(list.structuredContent.tabs[0].title, "[Protected tab]", label);
    assert.doesNotMatch(JSON.stringify(list), /bank|Private title/, label);
    assert.deepEqual(await driver.createLiveViewSource().capture(), { protected: true }, label);
  }
});

test("Blank tabs and pages a site made still work", async (t) => {
  const { driver, runtime } = createProtectedPagesFixture(t);
  const source = driver.createLiveViewSource();
  for (const [url, securityOrigin] of [
    ["about:blank", "://"],
    ["about:blank", "https://docs.example.com"],
    ["blob:https://docs.example.com/1f0c", ""],
  ]) {
    runtime.setCurrentUrl(url, "Receipt");
    runtime.blank.securityOrigin = securityOrigin;
    const shot = await driver.call("computer_browser", { action: "screenshot" });
    assert.equal(hasImage(shot), true, url);
    assert.equal(shot.structuredContent.origin, "", "the backend judges these by address");
    const snapshot = await driver.call("computer_browser", { action: "snapshot" });
    assert.equal(snapshot.structuredContent.text, "Hello docs page");
    assert.equal(snapshot.structuredContent.tabs[0].title, "Receipt");
    assert.ok((await source.capture()).data, url);
  }
});

test("A screenshot leaves out pages that embed a blocked site", async (t) => {
  const { driver, runtime, sent } = createProtectedPagesFixture(t);
  const source = driver.createLiveViewSource();
  for (const [label, frame] of EMBEDDED_BANK) {
    runtime.frames.length = 0;
    runtime.frames.push(...HARMLESS_FRAMES, frame);
    sent.length = 0;
    const shot = await driver.call("computer_browser", { action: "screenshot" });
    assert.equal(shot.structuredContent.decision, "refused_locally", label);
    assert.doesNotMatch(JSON.stringify(shot), /bank/, label);
    // The page's own text has nothing of the frame in it.
    for (const args of [{ action: "snapshot" }, { action: "click", x: 1, y: 1 }]) {
      const res = await driver.call("computer_browser", { ...args, screenshot: true });
      assert.equal(res.isError, false, label);
      assert.equal(hasImage(res), false, label);
      assert.match(res.content[0].text, /No screenshot/);
    }
    assert.equal(sent.some(({ method }) => method === "Page.captureScreenshot"), false, label);
    assert.deepEqual(await source.capture(), { protected: true }, label);
  }
  runtime.frames.length = 0;
  runtime.frames.push(...HARMLESS_FRAMES);
  assert.equal(hasImage(await driver.call("computer_browser", { action: "screenshot" })), true);
  assert.equal(hasImage(await driver.call("computer_browser", { action: "snapshot", screenshot: true })), true);
  await source.capture();
  assert.ok((await source.capture()).data);
});

test("A blocked site nested in another site's process is found", async (t) => {
  const { driver, runtime } = createProtectedPagesFixture(t);
  runtime.state.tabs.push({
    targetId: "oopif",
    type: "iframe",
    url: "https://www.example.com/",
    parentFrameId: "tab-1",
  });
  const inner = { id: "inner", url: "about:blank", securityOrigin: "https://docs.example.com" };
  runtime.frameTrees.set("sess-oopif", {
    frame: { id: "oopif", url: "https://www.example.com/", securityOrigin: "https://www.example.com" },
    childFrames: [{ frame: inner }],
  });
  const shot = () => driver.call("computer_browser", { action: "screenshot" });
  assert.equal(hasImage(await shot()), true);
  inner.securityOrigin = BANK;
  assert.equal((await shot()).structuredContent.decision, "refused_locally");

  // A frame that crashed shows nothing. One that does not answer might.
  const sendCdp = runtime.sendCdp;
  let failure = "Target crashed";
  runtime.sendCdp = async (method, params, opts) => {
    if (method === "Page.getFrameTree" && opts?.sessionId === "sess-oopif") throw new Error(failure);
    return sendCdp(method, params, opts);
  };
  assert.equal(hasImage(await shot()), true);
  failure = "The page did not respond in time.";
  assert.equal((await shot()).isError, true);
});

test("Nothing is returned when the tab changes while it is being read", async (t) => {
  const bankPage = { frame: { id: "tab-1", url: `${BANK}/`, securityOrigin: BANK } };
  const bankFrame = { frame: { id: "ad", parentId: "tab-1", url: "about:blank", securityOrigin: BANK } };
  const docs = "https://docs.example.com/guide";
  for (const [label, during, onlyPictures] of [
    ["the tab moves on", (runtime) => runtime.setCurrentUrl(`${BANK}/`)],
    ["the tab goes there and back", (runtime) => runtime.emitEvent("Page.frameNavigated", bankPage)],
    ["a frame goes there and back", (runtime) => runtime.emitEvent("Page.frameNavigated", bankFrame), true],
    [
      "a frame in another process goes there and back",
      (runtime) =>
        runtime.emitEvent("Target.targetInfoChanged", {
          targetInfo: { targetId: "x", type: "iframe", url: `${BANK}/`, parentFrameId: "tab-1" },
        }, ""),
      true,
    ],
    [
      "a frame in the Electron browser goes there and back",
      (runtime) =>
        runtime.emitEvent("Ditto.frameNavigated", { targetId: "tab-1", frame: bankFrame.frame }, ""),
      true,
    ],
  ]) {
    const { driver, runtime } = createProtectedPagesFixture(t);
    const sendCdp = runtime.sendCdp;
    runtime.sendCdp = async (method, ...rest) => {
      const result = await sendCdp(method, ...rest);
      if (/captureScreenshot|getFullAXTree/.test(method)) during(runtime);
      return result;
    };
    const shot = await driver.call("computer_browser", { action: "screenshot" });
    assert.equal(shot.structuredContent.decision, "refused_locally", label);
    assert.doesNotMatch(JSON.stringify(shot), /bank/);
    runtime.setCurrentUrl(docs);
    const snapshot = await driver.call("computer_browser", { action: "snapshot" });
    assert.equal(snapshot.isError, !onlyPictures, label);
    assert.equal(/bank/.test(JSON.stringify(snapshot)), false, label);
  }

  // One change is not held against the page: the picture is taken again.
  const { driver, runtime } = createProtectedPagesFixture(t);
  const sendCdp = runtime.sendCdp;
  let shots = 0;
  runtime.sendCdp = async (method, ...rest) => {
    const result = await sendCdp(method, ...rest);
    if (method === "Page.captureScreenshot" && ++shots === 1) runtime.emitEvent("Page.frameNavigated", bankFrame);
    return result;
  };
  assert.equal(hasImage(await driver.call("computer_browser", { action: "screenshot" })), true);
  assert.equal(shots, 2);
});

test("Back and Forward do not name a protected page", async (t) => {
  const { driver, runtime, sent } = createProtectedPagesFixture(t, {
    permissions: { "blocked.example.org": "deny", "ask.example.org": "ask" },
  });
  const navigated = () => sent.some(({ method }) => method === "Page.navigateToHistoryEntry");
  const sendCdp = runtime.sendCdp;
  let history = [];
  runtime.sendCdp = async (method, ...rest) =>
    method === "Page.getNavigationHistory"
      ? { currentIndex: 1, entries: history.map((url, id) => ({ id, url })) }
      : sendCdp(method, ...rest);
  for (const url of [...BLOCKED_SITES, `blob:${BANK}/1f0c`, "chrome://password-manager/"]) {
    history = [url, "https://docs.example.com/guide", url];
    for (const tool of ["browser_back", "browser_forward"]) {
      const res = await driver.call(tool, {});
      assert.equal(res.structuredContent.decision, "refused_locally", url);
      assert.doesNotMatch(JSON.stringify(res), /bank|blocked\.example|password-manager/, url);
    }
  }
  for (const [site, code] of [
    ["https://blocked.example.org/", "site_permission_denied"],
    ["https://ask.example.org/", "site_permission_approval_required"],
  ]) {
    history = [site, "https://docs.example.com/guide", site];
    for (const tool of ["browser_back", "browser_forward"])
      assert.equal((await driver.call(tool, {})).structuredContent.code, code, `${tool} ${site}`);
  }
  assert.equal(navigated(), false);
  history = ["https://docs.example.com/first", "https://docs.example.com/guide"];
  assert.equal((await driver.call("browser_back", {})).isError, false);
  assert.equal(navigated(), true);
});

test("Live View drops pictures taken while a blocked site was embedded", async (t) => {
  const { driver, runtime, sent } = createProtectedPagesFixture(t, { livePaintHoldMs: 80 });
  const source = driver.createLiveViewSource();
  const waited = () => new Promise((resolve) => setTimeout(resolve, 100));
  const screencast = (data) => runtime.emitEvent("Page.screencastFrame", { data, sessionId: 1, metadata: {} });
  assert.ok((await source.capture()).data);

  const frame = { id: "pay", parentId: "tab-1", url: `${BANK}/pay`, securityOrigin: BANK };
  const target = { targetId: "pay", type: "iframe", url: `${BANK}/pay`, parentFrameId: "tab-1" };
  for (const [label, appear] of [
    ["same process", () => runtime.emitEvent("Page.frameNavigated", { frame })],
    ["other process", () => runtime.emitEvent("Target.targetInfoChanged", { targetInfo: target }, "")],
    ["Electron", () => runtime.emitEvent("Ditto.frameNavigated", { targetId: "tab-1", frame }, "")],
  ]) {
    // It came and went between two pictures, and only the screencast saw it.
    appear();
    screencast("with-bank");
    sent.length = 0;
    assert.equal(await source.capture(), null, label);
    assert.equal(sent.some(({ method }) => method === "Page.captureScreenshot"), false, label);
    await waited();
    const next = await source.capture();
    assert.ok(next.data, label);
    assert.notEqual(next.data, "with-bank", label);
  }

  // It was there for a check, then only the frame went away.
  runtime.frames.push(frame);
  assert.deepEqual(await source.capture(), { protected: true });
  await waited();
  runtime.frames.length = 0;
  screencast("with-bank");
  assert.equal(await source.capture(), null, "the wait starts when the frame is gone");
  await waited();
  const back = await source.capture();
  assert.ok(back.data);
  assert.notEqual(back.data, "with-bank");

  // Other tabs, and frames nobody blocked, do not interrupt the view.
  screencast("ordinary");
  runtime.emitEvent("Target.targetInfoChanged", { targetInfo: { ...target, url: "https://ads.example.net/" } }, "");
  runtime.emitEvent("Ditto.frameNavigated", { targetId: "tab-9", frame }, "");
  assert.equal((await source.capture()).data, "ordinary");
  await source.stop();
});

test("The agent cannot use an embedded site the person blocked", async (t) => {
  const { driver, runtime, sent } = createProtectedPagesFixture(t);
  const acts = [
    { action: "click", x: 5, y: 5 },
    { action: "type", text: "hello" },
    { action: "press", key: "Enter" },
  ];
  const inputs = () => sent.filter(({ method }) => method.startsWith("Input."));
  const assertRefused = async (label) => {
    for (const args of acts) {
      sent.length = 0;
      const res = await driver.call("computer_browser", args);
      assert.equal(res.structuredContent.decision, "refused_locally", `${args.action} ${label}`);
      assert.doesNotMatch(JSON.stringify(res), /bank/);
      assert.deepEqual(inputs(), [], `${args.action} ${label}`);
    }
  };
  // child-0 is an ad, child-1 a shop that embeds the bank.
  runtime.frames.push(
    "https://ads.example.net/",
    "https://shop.example.net/",
    { id: "inner", parentId: "child-1", url: `${BANK}/pay` },
  );
  for (const id of ["inner", "child-1", "nobody-knows"]) {
    runtime.aimedFrame.id = id;
    await assertRefused(id);
  }
  const sendCdp = runtime.sendCdp;
  runtime.sendCdp = async (method, ...rest) => {
    if (method === "DOM.describeNode") throw new Error("The page did not respond in time.");
    return sendCdp(method, ...rest);
  };
  await assertRefused("no answer");
  runtime.sendCdp = sendCdp;

  for (const id of ["child-0", ""]) {
    runtime.aimedFrame.id = id;
    for (const args of acts)
      assert.equal((await driver.call("computer_browser", args)).isError, false, `${args.action} ${id}`);
  }

  // The page has a focused element of its own, but the keyboard is in the blocked frame.
  runtime.aimedFrame.hasFocus = true;
  sent.length = 0;
  const press = await driver.call("computer_browser", { action: "press", key: "a" });
  assert.equal(press.structuredContent.decision, "refused_locally");
  assert.deepEqual(inputs(), []);

  // A person in control is not the agent.
  runtime.aimedFrame.id = "inner";
  driver.setHumanControl(true);
  const person = await driver.call(
    "computer_browser_human_input",
    { action: "click", x: 5, y: 5 },
    { verifiedHumanInput: true, controlState: "human" },
  );
  assert.equal(person.isError, false, person.content?.[0]?.text);
});

test("A page the browser does not confirm is never treated as the last known one", async (t) => {
  const { driver, runtime } = createProtectedPagesFixture(t);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ditto-lbd-upload-")), "a.txt");
  fs.writeFileSync(file, "x");
  let attached = false;
  let failing = false;
  const sendCdp = runtime.sendCdp;
  runtime.sendCdp = async (method, ...rest) => {
    if (method === "DOM.setFileInputFiles") attached = true;
    if (failing && method === "Target.getTargetInfo") throw new Error("The page did not respond in time.");
    const result = await sendCdp(method, ...rest);
    if (/getFullAXTree|captureScreenshot/.test(method)) failing = true;
    return result;
  };
  driver.onApproveUpload = async () => (failing = true);
  for (const args of [
    { action: "snapshot" },
    { action: "screenshot" },
    { action: "upload_files", files: [file], x: 5, y: 5 },
  ]) {
    failing = false;
    const res = await driver.call("computer_browser", args);
    assert.equal(res.isError, true, args.action);
    assert.equal(hasImage(res), false);
    assert.doesNotMatch(JSON.stringify(res), /Hello docs/);
  }
  assert.equal(attached, false);
  failing = true;
  await assert.rejects(driver.inspectTarget("computer_browser", { action: "click", x: 1, y: 1 }));
  // The agent can still leave a tab that does not answer.
  const away = await driver.inspectTarget("computer_browser", { action: "open", url: "https://docs.example.com/" });
  assert.equal(away.url, "about:protected");
});

test("The backend is told a page's address and nothing about a protected page", async (t) => {
  const { driver, runtime, sent } = createProtectedPagesFixture(t, { permissions: { "ask.example.org": "ask" } });
  const told = async (args = { action: "click", x: 1, y: 1 }) => {
    const { url, origin, title, elementLabel } = await driver.inspectTarget("computer_browser", args);
    return [url, origin, title, elementLabel];
  };
  const show = (url, securityOrigin = "") => {
    runtime.setCurrentUrl(url, "Title");
    runtime.blank.securityOrigin = securityOrigin;
  };
  show("https://docs.example.com/guide");
  assert.deepEqual(await told(), ["https://docs.example.com/guide", "https://docs.example.com", "Title", "Continue"]);
  show("https://ask.example.org/");
  assert.deepEqual(await told(), ["https://ask.example.org/", "https://ask.example.org", "Title", "Continue"]);
  // The owner is only used on this Mac: it must not make a page look like an ordinary site.
  show("blob:https://docs.example.com/1f0c");
  assert.deepEqual(await told(), ["blob:https://docs.example.com/1f0c", "", "Title", ""]);
  show("about:blank", "https://docs.example.com");
  assert.deepEqual(await told(), ["about:blank", "", "Title", ""]);

  const nothing = ["about:protected", "", "", ""];
  for (const [url, owner] of [[`${BANK}/accounts`], [`blob:${BANK}/1f0c`], ["about:blank", BANK]]) {
    show(url, owner);
    for (const args of [undefined, { action: "open", url: "https://docs.example.com/" }, { action: "tabs" }]) {
      sent.length = 0;
      assert.deepEqual(await told(args), nothing, url);
      assert.equal(sent.some(({ method }) => method === "Runtime.evaluate"), false, "none of its code runs");
    }
  }

  // An approval for a site does not carry over to a blob page it made.
  show("blob:https://docs.example.com/1f0c");
  const moved = await driver.call(
    "computer_browser",
    { action: "snapshot" },
    { expectedOrigin: "https://docs.example.com" },
  );
  assert.equal(moved.structuredContent.code, "origin_changed");
});

test("A tab without an address yet is checked like a blank one", async (t) => {
  const { driver, runtime } = createProtectedPagesFixture(t);
  runtime.setCurrentUrl("about:blank", "Private title");
  runtime.blank.securityOrigin = BANK;
  runtime.state.tabs[0].url = "";
  const list = await driver.call("computer_browser", { action: "tabs" });
  assert.equal(list.structuredContent.tabs[0].title, "[Protected tab]");
  assert.equal((await driver.call("computer_browser", { action: "screenshot" })).isError, true);
});

test("Dialogs of a protected tab are left for the person, and nothing waits for them", async (t) => {
  const { driver, runtime, sent } = createProtectedPagesFixture(t);
  const answers = () => sent.filter(({ method }) => method === "Page.handleJavaScriptDialog").length;
  const opens = (type, sessionId = "sess-tab-1") =>
    runtime.emitEvent("Page.javascriptDialogOpening", { type, message: "Private", url: BANK }, sessionId);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  await driver.inspectTarget("computer_browser", { action: "snapshot" });

  // Open before the call.
  runtime.setCurrentUrl(`${BANK}/accounts`);
  opens("confirm");
  await driver.inspectTarget("computer_browser", { action: "snapshot" });
  const snapshot = await driver.call("computer_browser", { action: "snapshot" });
  assert.equal(snapshot.structuredContent.decision, "refused_locally");
  const away = await driver.call("computer_browser", { action: "open", url: "https://docs.example.com/" });
  assert.match(away.content[0].text, /waiting for the person/);
  assert.equal(sent.some(({ method }) => method === "Page.navigate"), false);

  // On a protected tab in the background, while another one is in use.
  runtime.state.tabs.push({ targetId: "tab-2", type: "page", url: "https://docs.example.com/", title: "Docs" });
  const other = await driver.call("computer_browser", { action: "tabs", tab_action: "switch", tab_index: 1 });
  assert.equal(other.isError, false, other.content[0].text);
  driver._activeDriveCount = 1;
  opens("alert");
  await settle();
  driver._activeDriveCount = 0;
  assert.equal(answers(), 0);
  const list = await driver.call("computer_browser", { action: "tabs" });
  assert.doesNotMatch(JSON.stringify([snapshot, away, other, list]), /Private|"dialogs"|bank/);

  // The agent's own navigation ends there, and the page then asks something.
  runtime.emitEvent("Page.javascriptDialogClosed", {});
  driver.activeTargetId = "tab-1";
  runtime.setCurrentUrl("https://docs.example.com/guide");
  const sendCdp = runtime.sendCdp;
  runtime.sendCdp = async (method, ...rest) => {
    if (method === "Runtime.evaluate" && runtime.state.currentUrl.startsWith(BANK)) return new Promise(() => {});
    const result = await sendCdp(method, ...rest);
    if (method === "Page.navigate") {
      runtime.setCurrentUrl(`${BANK}/accounts`);
      setTimeout(() => opens("alert"), 20);
    }
    return result;
  };
  const landed = await driver.call("computer_browser", { action: "open", url: "https://docs.example.com/next" });
  assert.equal(landed.structuredContent.protected, true);
  assert.equal(answers(), 0);
});

test("A blank tab is hidden when a page that is not a website wrote it", async (t) => {
  for (const [label, prepare, isHidden] of [
    ["file", (runtime) => (runtime.blank.securityOrigin = "file://"), true],
    ["opener seen only as the tab appeared", (runtime) => {
      const targetInfo = { targetId: "tab-1", type: "page", url: "about:blank", openerId: "gone" };
      runtime.emitEvent("Target.targetCreated", { targetInfo }, "");
    }, true],
    ["ordinary", () => {}, false],
  ]) {
    const { driver, runtime } = createProtectedPagesFixture(t);
    await driver._listPageTargets();
    runtime.setCurrentUrl("about:blank", "Private title");
    prepare(runtime);
    const shot = await driver.call("computer_browser", { action: "screenshot" });
    assert.equal(shot.isError, isHidden, label);
    const { tabs } = (await driver.call("computer_browser", { action: "tabs" })).structuredContent;
    assert.equal(tabs[0].protected === true, isHidden, label);
  }
});

test("Openers are watched once per connection, and calls that start together all know the earlier tabs", async (t) => {
  const { driver, runtime } = createProtectedPagesFixture(t);
  const sendCdp = runtime.sendCdp;
  let lists = 0;
  runtime.sendCdp = async (method, ...rest) => {
    if (method === "Target.setDiscoverTargets") {
      lists += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return sendCdp(method, ...rest);
  };
  await Promise.all(
    [1, 2].map(async () => {
      await driver._watchOpeners();
      assert.equal(driver.earlierTabs.has("tab-1"), true);
    }),
  );
  // Chrome was started again.
  runtime.cdp = {};
  await driver._listPageTargets();
  const { targetId } = await runtime.sendCdp("Target.createTarget", { url: "about:blank" });
  await driver._listPageTargets();
  assert.equal(driver.earlierTabs.has(targetId), false, "a tab opened since then is not an earlier one");
  assert.equal(lists, 2);

  // A failed start is tried again.
  runtime.cdp = {};
  const working = runtime.sendCdp;
  runtime.sendCdp = async () => {
    throw new Error("The page did not respond in time.");
  };
  await assert.rejects(driver._listPageTargets());
  runtime.sendCdp = working;
  assert.equal((await driver._listPageTargets()).length, 2);
});

test("A passing error does not leave a frame attached twice", async (t) => {
  const { driver, runtime, sent } = createProtectedPagesFixture(t);
  runtime.state.tabs.push({ targetId: "oopif", type: "iframe", url: "https://shop.example.com/", parentFrameId: "tab-1" });
  runtime.frameTrees.set("sess-oopif", { frame: { id: "oopif", url: "https://shop.example.com/" } });
  const sendCdp = runtime.sendCdp;
  let failing = true;
  runtime.sendCdp = async (method, params, opts) => {
    if (failing && method === "Page.getFrameTree" && opts?.sessionId === "sess-oopif")
      throw new Error("The page did not respond in time.");
    return sendCdp(method, params, opts);
  };
  const attached = () => sent.filter(({ method, params }) => method === "Target.attachToTarget" && params.targetId === "oopif").length;
  assert.equal((await driver.call("computer_browser", { action: "screenshot" })).isError, true);
  failing = false;
  assert.equal(hasImage(await driver.call("computer_browser", { action: "screenshot" })), true);
  assert.equal(attached(), 1);
});

test("A frame element that has not loaded yet gets no input beside a blocked site", async (t) => {
  for (const nodeName of ["IFRAME", "OBJECT", "EMBED"]) {
    const { driver, runtime } = createProtectedPagesFixture(t);
    runtime.frames.push(`${BANK}/pay`);
    const sendCdp = runtime.sendCdp;
    runtime.sendCdp = async (method, ...rest) =>
      method === "DOM.describeNode" ? { node: { nodeName } } : sendCdp(method, ...rest);
    const res = await driver.call("computer_browser", { action: "click", x: 5, y: 5 });
    assert.equal(res.structuredContent.decision, "refused_locally", nodeName);
  }
});

test("A blank tab with a dialog open does not hold up the tab list", async (t) => {
  const { driver, runtime } = createProtectedPagesFixture(t);
  await driver._ensureSession("tab-1");
  runtime.setCurrentUrl("about:blank", "Private title");
  const sendCdp = runtime.sendCdp;
  let limit = 0;
  runtime.sendCdp = async (method, params, opts) => {
    if (method !== "Page.getFrameTree") return sendCdp(method, params, opts);
    limit = opts.timeoutMs || Infinity;
    return new Promise((_, reject) => setTimeout(() => reject(new Error("timed out")), 20));
  };
  // Open since before Ditto attached, so no event told of it.
  const before = await driver.call("computer_browser", { action: "tabs" });
  assert.equal(before.structuredContent.tabs[0].title, "");
  assert.ok(limit <= 2_000);
  limit = 0;
  runtime.emitEvent("Page.javascriptDialogOpening", { type: "alert", message: "Private", url: "about:blank" });
  const list = await driver.call("computer_browser", { action: "tabs" });
  assert.equal(list.structuredContent.tabs[0].title, "[Protected tab]");
  assert.equal(limit, 0, "the page was not asked");
});
