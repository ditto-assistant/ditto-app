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
const { createFrameChecks } = require("./fixtures/frame-checks.cjs");
const { createFrameLayouts } = require("./fixtures/frame-layouts.cjs");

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

test(
  "real Chrome sends no input into an embedded site that is blocked",
  { skip: !HAS_REAL_CHROME && "No installed Chrome/Chromium binary found" },
  async (t) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-real-chrome-input-"));
    t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5 }));
    const file = path.join(tmpDir, "report.txt");
    fs.writeFileSync(file, "report");
    const received = [];
    let at;
    const box = (left) => `style="position:absolute;left:${left}px;top:0;width:200px;height:200px;border:0"`;
    // Reports whatever reaches it.
    const reports = (name) =>
      `<body style="margin:0"><input style="width:200px;height:200px" autofocus><script>for (const type of ["mousedown", "keydown", "input"]) addEventListener(type, () => fetch("/got/${name}/" + type), true)</script>`;
    const pages = {
      "/pay": () => reports("pay"),
      "/shop": () => `<body style="margin:0"><iframe src="${at("pay", "/pay")}" ${box(0)}></iframe>`,
      "/ad": () => reports("ad"),
      "/nested": () => `<iframe src="${at("shop", "/shop")}" ${box(0)}></iframe>`,
      "/moved-sibling": () =>
        `<iframe src="${at("ads", "/ad")}" ${box(300)}></iframe><iframe src="${at("ads", "/moved")}" ${box(0)}></iframe>`,
      "/object": () => `<object type="text/html" data="${at("pay", "/pay")}" ${box(0)}></object>`,
      "/embed": () => `<embed type="text/html" src="${at("pay", "/pay")}" ${box(0)}>`,
      "/frameset": () => `<frameset cols="*"><frame src="${at("pay", "/pay")}"></frameset>`,
      // The blocked site is the whole body, which then has the keyboard as well.
      "/body": () =>
        `<body><script>document.body.attachShadow({ mode: "closed" }).innerHTML = '<iframe src="${at("pay", "/pay")}" ${box(0)}></iframe><p style="padding-top:300px">Text</p>'</script>`,
      // Where the browser sends a click differs from where the page's own numbers put it.
      "/inner": () =>
        `<body style="margin:0"><iframe src="${at("pay", "/pay")}" style="position:absolute;left:0;top:0;width:100px;height:100px;border:0"></iframe><button style="position:absolute;left:150px;top:150px;width:100px;height:100px">OK</button>`,
      "/padded": () =>
        `<iframe src="/inner" style="position:absolute;left:0;top:0;width:300px;height:300px;border:0;padding:150px"></iframe>`,
      "/scaled": () =>
        `<iframe src="/inner-far" style="position:absolute;left:0;top:0;width:400px;height:400px;border:0;transform:scale(.5);transform-origin:0 0"></iframe>`,
      "/inner-far": () =>
        `<body style="margin:0"><iframe src="${at("pay", "/pay")}" style="position:absolute;left:180px;top:0;width:200px;height:200px;border:0"></iframe>`,
      "/covered": () =>
        `<button id="ok" ${box(0)}>OK</button><iframe src="${at("pay", "/pay")}" ${box(0)}></iframe>`,
      "/closed": () =>
        `<div id="host" ${box(0)}></div><script>host.attachShadow({ mode: "closed" }).innerHTML = '<iframe src="${at("pay", "/pay")}" style="width:200px;height:200px;border:0"></iframe>'</script>`,
    };
    const srv = http.createServer((req, res) => {
      if (req.url.startsWith("/got/")) {
        received.push(req.url.slice(5));
        return res.end();
      }
      if (req.url === "/moved") return res.writeHead(302, { Location: at("pay", "/pay") }).end();
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      // Clicks wait until the page around the frames has drawn something.
      const text = req.url === "/frameset" ? "" : "<p style='padding-top:300px'>Text</p>";
      res.end(`<!doctype html>${pages[req.url]?.() || ""}${text}`);
    });
    srv.listen(0, "127.0.0.1");
    await once(srv, "listening");
    t.after(() => new Promise((r) => srv.close(r)));
    at = (host, page) => `http://${host}.localhost:${srv.address().port}${page}`;

    const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
    policy.setBrowserControlEnabled(true);
    policy.addDeniedOrigin("pay.localhost");
    const runtime = new SystemChromeCdpRuntime({ profileDir: path.join(tmpDir, "profile"), readyTimeoutMs: 20_000 });
    t.after(() => runtime.close("test_cleanup"));
    await runtime.launch({
      headless: true,
      noSandbox: process.platform === "linux" && process.getuid?.() === 0,
      windowBounds: { left: 40, top: 40, width: 800, height: 600 },
    });
    const driver = new LocalBrowserDriver({ runtime, localPolicy: policy, onApproveUpload: async () => true });
    const call = (args) => driver.call("computer_browser", args);
    const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));
    const at100 = { x: 100, y: 100 };
    for (const [page, ...acts] of [
      ["/nested", { action: "click", ...at100 }, { action: "type", text: "x", ...at100 }],
      ["/moved-sibling", { action: "click", ...at100 }],
      ["/object", { action: "click", ...at100 }],
      ["/embed", { action: "click", ...at100 }],
      // A page made only of frames never draws anything itself, so no click here.
      ["/frameset"],
      ["/closed", { action: "click", ...at100 }],
      ["/body", { action: "click", ...at100 }, { action: "type", text: "x", ...at100 }, { action: "press", key: "a" }],
      ["/padded", { action: "click", x: 180, y: 180 }],
      ["/scaled", { action: "click", x: 100, y: 20 }],
      [
        "/covered",
        { action: "click", selector: "#ok" },
        { action: "upload_files", selector: "#ok", files: [file] },
      ],
    ]) {
      await call({ action: "open", url: at("docs", page) });
      await settle();
      for (const args of acts) {
        if (page === "/body" && args.action === "press") {
          const [inner] = driver.frameSessions.values();
          await runtime.sendCdp("Runtime.evaluate", { expression: "document.querySelector('input').focus()" }, { sessionId: inner });
        }
        const res = await call(args);
        assert.equal(res.structuredContent.decision, "refused_locally", `${args.action} on ${page}`);
      }
      // The person had clicked in there, so the keyboard is in the blocked site.
      const sessionId = await driver._ensureSession(driver.activeTargetId);
      await runtime.sendCdp("Runtime.evaluate", { expression: `document.querySelector("iframe,object,embed,frame")?.focus()` }, { sessionId });
      if (!["/closed", "/moved-sibling", "/body", "/padded", "/scaled"].includes(page)) {
        const press = await call({ action: "press", key: "a" });
        assert.equal(press.structuredContent.decision, "refused_locally", `press on ${page}`);
      }
      await settle(100);
      assert.deepEqual(received, [], page);
    }
    // The ad beside it still works.
    await call({ action: "open", url: at("docs", "/moved-sibling") });
    await settle();
    const ad = await call({ action: "click", x: 400, y: 100 });
    assert.equal(ad.isError, false, ad.content[0].text);
    assert.equal((await call({ action: "type", text: "hello" })).isError, false);
    await settle();
    assert.deepEqual([...new Set(received)].sort(), ["ad/input", "ad/mousedown"]);
  },
);

test(
  "real Chrome: blank popups without a known owner stay hidden, and short-lived nested frames are noticed",
  { skip: !HAS_REAL_CHROME && "No installed Chrome/Chromium binary found" },
  async (t) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-real-chrome-blank-"));
    t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5 }));
    let at;
    const popup = (fill) =>
      `<iframe sandbox="allow-scripts allow-popups" srcdoc="<script>onmessage = () => { const w = window.open('about:blank'); ${fill}; w.opener = null; }</script>"></iframe>`;
    const pages = {
      "/srcdoc": () => popup("w.document.body.innerHTML = '<iframe srcdoc=Private></iframe>'"),
      "/css": () => popup("w.document.head.innerHTML = '<style>body::before{content:String.fromCharCode(80)}</style>'"),
      "/www": () => `<iframe src="${at("pay.shop", "/")}"></iframe>`,
    };
    const srv = http.createServer((req, res) => {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(pages[req.url]?.() || "<p>Plain</p>");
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
    const call = (args) => driver.call("computer_browser", args);
    const settle = (ms = 500) => new Promise((r) => setTimeout(r, ms));
    await call({ action: "open", url: at("docs", "/") });
    const first = driver.activeTargetId;
    const sessionId = await driver._ensureSession(first);
    const go = async (url) => {
      driver.activeTargetId = first;
      await runtime.sendCdp("Page.navigate", { url }, { sessionId });
      await settle();
    };

    for (const page of ["/srcdoc", "/css"]) {
      await go(at("pay.shop", page));
      const [inner] = [...driver.frameSessions.values()];
      assert.ok(inner, "Chrome attached to the sandboxed frame");
      await runtime.sendCdp("Runtime.evaluate", { expression: "postMessage(1, '*')", userGesture: true }, { sessionId: inner });
      await settle();
      const opened = (await driver._listPageTargets()).find((tab) => tab.targetId !== first);
      assert.ok(opened, `popup from ${page}`);
      driver.activeTargetId = opened.targetId;
      for (const action of ["screenshot", "snapshot"])
        assert.equal((await call({ action })).structuredContent.decision, "refused_locally", `${action} ${page}`);
      const { tabs } = (await call({ action: "tabs" })).structuredContent;
      assert.equal(tabs.find((tab) => tab.targetId === opened.targetId).protected, true);
      await runtime.sendCdp("Target.closeTarget", { targetId: opened.targetId });
    }

    // Chrome forgets the opener once that page has closed.
    const secretPage = path.join(tmpDir, "secret.html");
    fs.writeFileSync(secretPage, "<p>Private</p>");
    for (const url of [`file://${secretPage}`, "data:text/html,<p>Private</p>"]) {
      const { targetId } = await runtime.sendCdp("Target.createTarget", { url });
      await settle(300);
      const opener = await runtime.sendCdp("Target.attachToTarget", { targetId, flatten: true });
      const before = new Set((await runtime.sendCdp("Target.getTargets")).targetInfos.map((info) => info.targetId));
      await runtime.sendCdp(
        "Runtime.evaluate",
        {
          // The second one only draws in a closed shadow root.
          expression: url.startsWith("file:")
            ? `window.open("about:blank").document.body.innerHTML = "<p>Private</p>"; 0`
            : `window.open("about:blank").document.body.attachShadow({ mode: "closed" }).innerHTML = "<p>Private</p>"; 0`,
          userGesture: true,
        },
        { sessionId: opener.sessionId },
      );
      await settle(200);
      await runtime.sendCdp("Target.closeTarget", { targetId });
      await settle(200);
      const opened = (await runtime.sendCdp("Target.getTargets")).targetInfos.find((info) => !before.has(info.targetId));
      // Also for a Ditto that connects only now.
      const late = new LocalBrowserDriver({ runtime, localPolicy: policy });
      for (const each of [driver, late]) {
        each.activeTargetId = opened.targetId;
        const res = await each.call("computer_browser", { action: "snapshot" });
        assert.equal(res.structuredContent.decision, "refused_locally", url.slice(0, 5));
      }
      await runtime.sendCdp("Target.closeTarget", { targetId: opened.targetId });
    }
    const ordinary = await call({ action: "tabs", tab_action: "new", url: "about:blank" });
    assert.equal(ordinary.isError, false);
    assert.equal((await call({ action: "snapshot" })).isError, false, "an ordinary new tab works");
    await runtime.sendCdp("Target.closeTarget", { targetId: driver.activeTargetId });

    // A question from a protected page stays for the person, and nobody waits for it.
    await go(at("pay.shop", "/"));
    void runtime.sendCdp("Runtime.evaluate", { expression: `confirm("Private?")` }, { sessionId }).catch(() => {});
    await settle(300);
    const started = Date.now();
    await driver.inspectTarget("browser_snapshot", {});
    assert.equal((await call({ action: "snapshot" })).structuredContent.decision, "refused_locally");
    const leave = await call({ action: "open", url: at("docs", "/") });
    assert.match(leave.content[0].text, /waiting for the person/);
    assert.deepEqual(await driver.createLiveViewSource().capture(), { protected: true });
    assert.ok(Date.now() - started < 3_000, "nothing waited for the dialog");
    assert.ok(driver.openDialogs.get(sessionId), "the dialog is still open");
    await runtime.sendCdp("Page.handleJavaScriptDialog", { accept: false }, { sessionId });
    await go(at("docs", "/"));

    // www.shop and pay.shop share a process, so only that process reports pay.shop.
    const source = driver.createLiveViewSource();
    await source.capture();
    await settle(300);
    await source.capture();
    assert.ok((await source.capture()).data);
    await runtime.sendCdp(
      "Runtime.evaluate",
      {
        expression: `new Promise((done) => { const f = document.createElement("iframe"); f.src = ${JSON.stringify(at("www.shop", "/www"))}; f.onload = () => setTimeout(() => { f.remove(); done(); }, 200); document.body.append(f); })`,
        awaitPromise: true,
      },
      { sessionId },
    );
    assert.equal(await source.capture(), null, "a picture from while it was there is not sent");
    await settle();
    assert.ok((await source.capture()).data);
    await source.stop();
  },
);

test(
  "real Chrome: a blocked site gets no input in any of many random layouts",
  { skip: !HAS_REAL_CHROME && "No installed Chrome/Chromium binary found" },
  async (t) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-real-chrome-layouts-"));
    t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5 }));
    let port = 0;
    const layouts = createFrameLayouts({
      at: (host, page) => `http://${host}:${port}${page}`,
      // pay.docs shares a process with the page, pay.shop has its own.
      hosts: {
        page: "docs.localhost",
        other: "shop.localhost",
        blocked: ["pay.docs.localhost", "pay.shop.localhost"],
      },
    });
    const srv = http.createServer((req, res) => layouts.serve(req, res) || res.writeHead(404).end());
    srv.listen(0, "127.0.0.1");
    await once(srv, "listening");
    t.after(() => new Promise((r) => srv.close(r)));
    port = srv.address().port;
    const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
    policy.setBrowserControlEnabled(true);
    policy.addDeniedOrigin("pay.docs.localhost");
    policy.addDeniedOrigin("pay.shop.localhost");
    const runtime = new SystemChromeCdpRuntime({ profileDir: path.join(tmpDir, "profile"), readyTimeoutMs: 20_000 });
    t.after(() => runtime.close("test_cleanup"));
    await runtime.launch({
      headless: true,
      noSandbox: process.platform === "linux" && process.getuid?.() === 0,
      windowBounds: { left: 40, top: 40, width: 900, height: 700 },
    });
    const driver = new LocalBrowserDriver({ runtime, localPolicy: policy });
    const evaluate = (sessionId, expression) => runtime.sendCdp("Runtime.evaluate", { expression }, { sessionId });
    const { totals, problems, enough } = await layouts.run({
      driver,
      go: async (url) => {
        const res = await driver.call("computer_browser", { action: "open", url });
        assert.equal(res.isError, false, res.content[0].text);
        await new Promise((r) => setTimeout(r, 120));
      },
      send: async (method, params) =>
        runtime.sendCdp(method, params, { sessionId: await driver._ensureSession(driver.activeTargetId) }),
      focusFrame: (sessionId, n) =>
        evaluate(sessionId, `document.querySelectorAll("iframe,object")[${n}]?.focus()`),
    });
    t.diagnostic(JSON.stringify(totals));
    assert.deepEqual(problems, []);
    assert.ok(enough, JSON.stringify(totals));
  },
);

test(
  "real Chrome: zoom, focus, dialogs and a hanging frame of a blocked site",
  { skip: !HAS_REAL_CHROME && "No installed Chrome/Chromium binary found" },
  async (t) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-real-chrome-frames-"));
    t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5 }));
    let port = 0;
    const checks = createFrameChecks({ at: (host, page) => `http://${host}:${port}${page}` });
    const srv = http.createServer((req, res) => checks.serve(req, res) || res.writeHead(404).end());
    srv.listen(0, "127.0.0.1");
    await once(srv, "listening");
    t.after(() => new Promise((r) => srv.close(r)));
    port = srv.address().port;
    const policy = new ComputerLocalPolicy({ userDataDir: tmpDir });
    policy.setBrowserControlEnabled(true);
    policy.addDeniedOrigin("pay.docs.localhost");
    policy.addDeniedOrigin("pay.shop.localhost");
    const runtime = new SystemChromeCdpRuntime({ profileDir: path.join(tmpDir, "profile"), readyTimeoutMs: 20_000 });
    t.after(() => runtime.close("test_cleanup"));
    await runtime.launch({
      headless: true,
      noSandbox: process.platform === "linux" && process.getuid?.() === 0,
      windowBounds: { left: 40, top: 40, width: 900, height: 700 },
    });
    const driver = new LocalBrowserDriver({ runtime, localPolicy: policy });
    await driver._ensureActiveTarget();
    const session = () => driver._ensureSession(driver.activeTargetId);
    const send = async (method, params) => runtime.sendCdp(method, params, { sessionId: await session() });
    const evaluate = async (expression, scope) =>
      (await runtime.sendCdp("Runtime.evaluate", { expression, ...scope.params }, { sessionId: scope.sessionId })).result?.value;
    const results = await checks.run({
      driver,
      browser: {
        send,
        go: (url) => send("Page.navigate", { url }),
        inPage: async (expression) => evaluate(expression, { sessionId: await session() }),
        inFrame: async (host, expression) => {
          const { frameTree } = await send("Page.getFrameTree", {});
          const local = (frameTree.childFrames || []).find(({ frame }) => new URL(frame.url).hostname === host);
          if (local) {
            const world = await send("Page.createIsolatedWorld", { frameId: local.frame.id });
            return evaluate(expression, { sessionId: await session(), params: { contextId: world.executionContextId } });
          }
          const { targetInfos } = await runtime.sendCdp("Target.getTargets");
          const own = targetInfos.find((info) => info.type === "iframe" && new URL(info.url).hostname === host);
          const { sessionId } = await runtime.sendCdp("Target.attachToTarget", { targetId: own.targetId, flatten: true });
          return evaluate(expression, { sessionId });
        },
      },
    });
    assert.deepEqual(results, checks.expected);
  },
);
