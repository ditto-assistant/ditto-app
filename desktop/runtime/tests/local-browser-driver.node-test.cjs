"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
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

  return {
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
    async sendCdp(method, params = {}) {
      switch (method) {
        case "Target.getTargets":
          return { targetInfos: tabs.map((t) => ({ ...t })) };
        case "Target.getTargetInfo":
          return { targetInfo: { ...tabs[0] } };
        case "Target.attachToTarget":
          return { sessionId: `sess-${params.targetId}` };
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
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
  const rt = createStubBrowserRuntime({ initialUrl: "https://docs.example.com" });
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

test("ComputerRelay routes browser_target + computer_browser and does not suppress physical local input during browser calls (DITTO-3577)", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-lbd-relay-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
  const rt = createStubBrowserRuntime({ initialUrl: "https://docs.example.com" });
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
