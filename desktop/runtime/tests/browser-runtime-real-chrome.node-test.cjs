"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const { discoverChromiumBrowsers } = require("../src/chromium-discovery.cjs");
const { SystemChromeCdpRuntime } = require("../src/browser-runtime.cjs");
const { LocalBrowserDriver } = require("../src/local-browser-driver.cjs");
const { ComputerLocalPolicy } = require("../src/computer-local-policy.cjs");
const { ComputerLiveStreamManager } = require("../src/computer-live-stream.cjs");

const discovery = discoverChromiumBrowsers();
const HAS_REAL_CHROME = Boolean(discovery.recommended?.binaryPath);

test(
  "real Chrome over --remote-debugging-pipe proves launch, zero TCP port, bounds API, snapshot, click, type, tabs, screencast, and kill switch",
  { skip: !HAS_REAL_CHROME && "No installed Chrome/Chromium binary found" },
  async (t) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-real-chrome-"));
    t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

    // Local test page server.
    const srv = http.createServer((req, res) => {
      if (req.url === "/second") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end("<!doctype html><html><head><title>Second Page</title></head><body><h1>Second Tab</h1></body></html>");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
        <html>
          <head><title>Ditto P4b Real Chrome Test</title></head>
          <body style="height:2200px;font-family:sans-serif;padding:24px;">
            <h1>Ditto Local Browser QA</h1>
            <button id="inc" onclick="const c=document.getElementById('count');c.textContent=String(Number(c.textContent)+1)">Increment Counter</button>
            <span id="count">0</span>
            <input id="note" type="text" placeholder="Write a note" />
          </body>
        </html>`);
    });
    srv.listen(0, "127.0.0.1");
    await once(srv, "listening");
    const baseUrl = `http://127.0.0.1:${srv.address().port}`;
    t.after(() => new Promise((r) => srv.close(r)));

    const profileDir = path.join(tmpDir, "browser-profile");
    const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
    policy.setBrowserControlEnabled(true);
    const runtime = new SystemChromeCdpRuntime({
      profileDir,
      readyTimeoutMs: 20_000,
    });
    t.after(() => runtime.close("test_cleanup"));

    // 1. Launch real headless Chrome strictly over --remote-debugging-pipe.
    const status = await runtime.launch({
      headless: true,
      noSandbox: process.platform === "linux" && process.getuid?.() === 0,
      windowBounds: { left: 40, top: 40, width: 1024, height: 768 },
    });
    assert.equal(status.running, true);
    assert.ok(Number.isInteger(status.pid) && status.pid > 1);
    assert.equal(
      fs.existsSync(path.join(profileDir, "DevToolsActivePort")),
      false,
      "CDP pipe launch must never create a TCP DevToolsActivePort file",
    );

    const driver = new LocalBrowserDriver({ runtime, localPolicy: policy });

    // 2. Navigate & verify real CDP target origin (ignoring spoofed args).
    const navRes = await driver.call("computer_browser", { action: "open", url: baseUrl });
    assert.equal(navRes.isError, false, navRes.content?.[0]?.text);
    assert.equal(navRes.structuredContent.ok, true);
    assert.equal(navRes.structuredContent.origin, baseUrl);
    assert.equal(navRes.structuredContent.title, "Ditto P4b Real Chrome Test");

    const probed = await driver.inspectTarget("computer_browser", {
      action: "click",
      url: "https://spoofed.invalid",
    });
    assert.equal(probed.origin, baseUrl);

    // 3. Snapshot with AX tree & DOM refs, then click button by ref and verify DOM changed.
    const snap1 = await driver.call("computer_browser", { action: "snapshot" });
    assert.equal(snap1.isError, false);
    const incBtn = snap1.structuredContent.elements.find((e) =>
      e.label.includes("Increment Counter"),
    );
    assert.ok(incBtn, "expected Increment Counter button ref in snapshot");
    assert.ok(snap1.structuredContent.ax_nodes.length > 0, "expected real AX tree nodes");

    const clickRes = await driver.call(
      "computer_browser",
      { action: "click", ref: incBtn.ref },
      { expectedOrigin: baseUrl },
    );
    assert.equal(clickRes.isError, false);

    const snap2 = await driver.call("computer_browser", { action: "snapshot" });
    assert.match(snap2.structuredContent.text, /1/, "counter must increment after CDP click");

    // 4. Type into input field by ref.
    const noteInput = snap2.structuredContent.elements.find((e) => e.tag === "input");
    assert.ok(noteInput);
    const typeRes = await driver.call(
      "computer_browser",
      { action: "type", ref: noteInput.ref, text: "hello pipe" },
      { expectedOrigin: baseUrl },
    );
    assert.equal(typeRes.isError, false);

    // 5. Screenshot returns valid PNG bytes.
    const shotRes = await driver.call("computer_browser", { action: "screenshot" });
    assert.equal(shotRes.isError, false);
    const imgBlock = shotRes.content.find((c) => c.type === "image");
    assert.ok(imgBlock && imgBlock.data.length > 100);
    const pngHeader = Buffer.from(imgBlock.data, "base64").subarray(0, 4);
    assert.deepEqual(pngHeader, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    // 6. Tabs: open second tab, list, close.
    const openTab = await driver.call("computer_browser", {
      action: "tabs",
      tab_action: "new",
      url: `${baseUrl}/second`,
    });
    assert.equal(openTab.isError, false);
    assert.ok(openTab.structuredContent.tabs.length >= 2);

    const closeTab = await driver.call("computer_browser", {
      action: "tabs",
      tab_action: "close",
      tab_index: openTab.structuredContent.tabs.length - 1,
    });
    assert.equal(closeTab.isError, false);

    // 7. Window placement bounds API (docked mode seam).
    const b1 = await runtime.getWindowBounds();
    assert.ok(typeof b1.windowId === "number");
    const b2 = await runtime.setWindowBounds({ left: 80, top: 80, width: 900, height: 640 });
    assert.equal(b2.bounds.width, 900);
    assert.equal(b2.bounds.height, 640);
    const b3 = await runtime.setWindowState("normal");
    assert.equal(b3.bounds.windowState, "normal");

    // 8. Live view CDP screencast through ComputerLiveStreamManager.registerSource("browser", ...).
    const frames = [];
    let gotFrame;
    const frameP = new Promise((r) => {
      gotFrame = r;
    });
    const liveMgr = new ComputerLiveStreamManager({
      hostId: randomUUID(),
      send: (msg) => {
        if (msg.type === "live.frame") {
          frames.push(msg);
          gotFrame?.();
        }
      },
    });
    liveMgr.registerSource("browser", driver.createLiveViewSource());
    const streamId = randomUUID();
    await liveMgr.startStream({
      streamId,
      source: "browser",
      maxWidth: 800,
      maxHeight: 600,
      targetFps: 5,
    });
    await frameP;
    liveMgr.stopStream(streamId, "done");
    assert.equal(frames[0].source, "browser");
    assert.equal(frames[0].mimeType, "image/jpeg");
    assert.ok(frames[0].data.length > 100);

    // 9. Kill switch mid-session severs CDP control immediately.
    policy.stop("test_kill_switch");
    await driver.stopAutomation("test_kill_switch");
    assert.equal(runtime.status().running, false);
    const afterStop = await driver.call("computer_browser", { action: "snapshot" });
    assert.equal(afterStop.isError, true);
    assert.equal(afterStop.structuredContent.code, "local_stopped");
  },
);

test(
  "real Chrome applies a blocked site to blob pages, blank tabs and nested frames",
  { skip: !HAS_REAL_CHROME && "No installed Chrome/Chromium binary found" },
  async (t) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-real-chrome-sites-"));
    t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5 }));
    let at;
    const srv = http.createServer((req, res) => {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      // pay.shop.localhost shares a process with www.shop.localhost, so Chrome
      // does not list it as a target of its own.
      const pages = {
        "/shop": () => `<title>Shop</title><iframe src="${at("pay.shop", "/")}"></iframe>`,
        "/nested": () => `<title>Nested</title><iframe src="${at("www.shop", "/shop")}"></iframe>`,
        "/ordinary": () =>
          `<title>Ordinary</title><iframe srcdoc="x"></iframe><iframe sandbox srcdoc="x"></iframe><iframe src="data:text/html,x"></iframe><iframe src="${at("ads", "/")}"></iframe>`,
      };
      res.end((pages[req.url] || (() => "<title>Plain</title><p>Plain text</p>"))());
    });
    srv.listen(0, "127.0.0.1");
    await once(srv, "listening");
    t.after(() => new Promise((r) => srv.close(r)));
    at = (host, page) => `http://${host}.localhost:${srv.address().port}${page}`;

    const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
    policy.setBrowserControlEnabled(true);
    policy.addDeniedOrigin("pay.shop.localhost");
    const runtime = new SystemChromeCdpRuntime({ profileDir: path.join(tmpDir, "profile"), readyTimeoutMs: 20_000 });
    t.after(() => runtime.close("test_cleanup"));
    await runtime.launch({
      headless: true,
      noSandbox: process.platform === "linux" && process.getuid?.() === 0,
      windowBounds: { left: 40, top: 40, width: 800, height: 600 },
    });
    const driver = new LocalBrowserDriver({ runtime, localPolicy: policy, livePaintHoldMs: 200 });
    const source = driver.createLiveViewSource();
    const call = (args) => driver.call("computer_browser", args);
    const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));
    const live = async () => {
      for (let i = 0; i < 20; i += 1) {
        const frame = await source.capture();
        if (frame) return frame.protected ? "protected" : "shown";
        await settle(100);
      }
      return "waiting";
    };
    /** Runs a script as the page itself, as if the person had clicked something there. */
    const inPage = async (expression) => {
      const sessionId = await driver._ensureSession(driver.activeTargetId);
      await runtime.sendCdp("Runtime.evaluate", { expression, userGesture: true }, { sessionId });
      await settle();
    };

    await call({ action: "open", url: at("docs", "/nested") });
    await settle();
    const shot = await call({ action: "screenshot" });
    assert.equal(shot.structuredContent.decision, "refused_locally");
    assert.equal(await live(), "protected");
    await inPage(`document.querySelector("iframe").remove()`);
    assert.equal((await call({ action: "screenshot" })).isError, false);
    assert.equal(await live(), "shown");

    await call({ action: "open", url: at("docs", "/ordinary") });
    await settle();
    assert.equal((await call({ action: "screenshot" })).isError, false);
    assert.equal(await live(), "shown");

    const openBlob = `location = URL.createObjectURL(new Blob(["<title>Private</title>"], { type: "text/html" }))`;
    const openBlank = `{ const w = window.open("about:blank"); w.document.title = "Private"; w.document.body.append("Private"); }`;
    for (const [host, allowed] of [["docs", true], ["pay.shop", false]]) {
      for (const script of [openBlob, openBlank]) {
        const [first] = await driver._listPageTargets();
        driver.activeTargetId = first.targetId;
        // The person goes there: the agent may not.
        await inPage(`location = ${JSON.stringify(at(host, "/"))}`);
        const before = new Set((await driver._listPageTargets()).map((page) => page.targetId));
        await inPage(script);
        const opened = (await driver._listPageTargets()).find((page) => !before.has(page.targetId));
        if (opened) driver.activeTargetId = opened.targetId;
        for (const action of ["snapshot", "screenshot"]) {
          const res = await call({ action });
          assert.equal(res.isError, !allowed, `${action} ${host} ${script}: ${res.content[0].text}`);
          if (!allowed) assert.doesNotMatch(JSON.stringify(res), /pay\.shop|Private/);
        }
        assert.equal(await live(), allowed ? "shown" : "protected");
        if (opened) await runtime.sendCdp("Target.closeTarget", { targetId: opened.targetId });
      }
    }
    await source.stop();
  },
);
