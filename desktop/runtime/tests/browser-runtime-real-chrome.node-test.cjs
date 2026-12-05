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
