"use strict";

/**
 * Runs Ditto Browser inside a real Electron process, on pages that have broken
 * it before, and prints one JSON result per case. Started by
 * `browser-real-electron.node-test.cjs`.
 */
const assert = require("node:assert/strict");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const { app, nativeImage } = require("electron");
const { ElectronBrowserRuntime } = require("../../src/electron-browser-runtime.cjs");
const { LocalBrowserDriver } = require("../../src/local-browser-driver.cjs");
const { ComputerLocalPolicy } = require("../../src/computer-local-policy.cjs");
const { createFrameChecks } = require("./frame-checks.cjs");
const { createFrameLayouts } = require("./frame-layouts.cjs");

const RESULT_PREFIX = "DITTO_CASE ";
const CASE_TIMEOUT_MS = 20_000;
const LAYOUTS_TIMEOUT_MS = 90_000;
const ELECTRON_MODULES = (
  process.env.DITTO_TEST_ELECTRON_MODULES || "app,BrowserWindow,WebContentsView,dialog,ipcMain,session"
).split(",");

const PAGES = {
  "/": "<title>Home</title><h1>Home</h1>",
  "/alert": `<title>Alert</title><button onclick="alert('Saved');document.title='After alert'">Save</button>`,
  "/confirm": `<title>Confirm</title><button onclick="document.title='Deleted: '+confirm('Delete it?')">Delete</button>`,
  "/late-alert": `<title>Late</title><button onclick="setTimeout(()=>alert('Late'),600)">Later</button>`,
  "/unsaved": `<title>Unsaved</title><button>Edit</button><script>addEventListener("beforeunload",(e)=>{e.preventDefault();e.returnValue="x"})</script>`,
  "/sign-in": `<title>Signed out</title><button onclick="open('/popup','signin','width=400,height=400')">Sign in</button><script>onmessage=(e)=>{document.title="Signed in: "+e.data}</script>`,
  "/popup": `<title>Popup</title><script>opener.postMessage("ok","*");close()</script>`,
  "/link": `<title>Link</title><button onclick="window.open('/')">Open</button>`,
  "/smooth": `<title>Smooth</title><style>html{scroll-behavior:smooth}</style><div style="height:9000px"></div><button onclick="document.title='Clicked'">Far</button>`,
  "/long": `<title>Long</title>${Array.from({ length: 200 }, (_, i) => `<p><a href="#${i}">Link ${i}</a></p>`).join("")}<button onclick="document.title='Clicked'">Last</button>`,
  "/embedded": `<title>Embedded</title><x-card></x-card><iframe src="/frame" style="margin:30px;border:5px solid"></iframe><script>
    customElements.define("x-card", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "open" }).innerHTML = '<p>Inside a component</p><button>Buy</button>'; this.shadowRoot.querySelector("button").onclick = () => { document.title = "Bought"; }; } });
  </script>`,
  "/frame": `<p>Inside a frame</p><button onclick="top.document.title='Framed'">Framed button</button><input placeholder="Note">`,
  "/names": `<title>Names</title><button onclick="document.title='Wrong'">Do not save</button><button onclick="document.title='Right'">Save</button><label>PIN <input type="password"></label>`,
  "/select-all": `<title>Keys</title><input value="old text" autofocus>`,
  "/permissions": `<title>Permissions</title><script>(async()=>{const states=[];for(const name of ["camera","microphone","geolocation","notifications"])states.push(name+"="+(await navigator.permissions.query({name})).state);const asked=await Notification.requestPermission();document.body.innerText=states.join(" ")+" asked="+asked})()</script><body></body>`,
  // Solid red, so that a picture shows whether any of it got through.
  "/bank": `<title>Private title</title><body style="background:red"><p>Private text</p></body>`,
  "/bank-blank": `<title>Bank</title><script>setTimeout(()=>{location="about:blank"},200)</script>`,
  "/plain": `<title>Plain</title><p>Plain text</p>`,
  "/ordinary": `<title>Ordinary</title><p>Plain text</p><iframe srcdoc="Inside"></iframe><iframe sandbox srcdoc="Ad"></iframe><iframe sandbox="allow-scripts" src="data:text/html,Ad"></iframe><iframe src="about:blank"></iframe>`,
  "/never-done": `<title>Never done</title><p>Readable</p><img src="/no-answer">`,
};

// What a blocked page received.
const hits = [];
const box = (left) => `style="position:absolute;left:${left}px;top:0;width:200px;height:200px;border:0"`;
const INPUT_PAGES = {
  "/input-target": () =>
    `<body style="margin:0"><input style="width:200px;height:200px" autofocus><script>for (const type of ["mousedown","keydown","input"]) addEventListener(type, () => fetch("/hit"), true)</script>`,
  "/input-shop": () => `<iframe src="${at("bank.localhost", "/input-target")}" ${box(0)}></iframe>`,
  "/input-nested": () => `<iframe src="${at("shop.localhost", "/input-shop")}" ${box(0)}></iframe>`,
  "/input-moved": () =>
    `<iframe src="${at("ads.localhost", "/plain")}" ${box(300)}></iframe><iframe src="${at("ads.localhost", "/input-redirect")}" ${box(0)}></iframe>`,
  "/input-object": () => `<object type="text/html" data="${at("bank.localhost", "/input-target")}" ${box(0)}></object>`,
  "/input-covered": () =>
    `<button id="ok" ${box(0)}>OK</button><iframe src="${at("bank.localhost", "/input-target")}" ${box(0)}></iframe>`,
  "/input-body": () =>
    `<body><script>document.body.attachShadow({ mode: "closed" }).innerHTML = '<iframe src="${at("bank.localhost", "/input-target")}" ${box(0)}></iframe><p style="padding-top:300px">Text</p>'</script>`,
  "/input-padded": () =>
    `<iframe src="/input-inner" style="position:absolute;left:0;top:0;width:300px;height:300px;border:0;padding:150px"></iframe>`,
  "/input-inner": () =>
    `<body style="margin:0"><iframe src="${at("bank.localhost", "/input-target")}" style="position:absolute;left:0;top:0;width:100px;height:100px;border:0"></iframe><button style="position:absolute;left:150px;top:150px;width:100px;height:100px">OK</button>`,
  "/input-closed": () =>
    `<div id="host" ${box(0)}></div><script>host.attachShadow({ mode: "closed" }).innerHTML = '<iframe src="${at("bank.localhost", "/input-target")}" style="width:200px;height:200px;border:0"></iframe>'</script>`,
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The test that starts this process removes the folder: Windows keeps its files
// locked until Electron has exited.
const userData =
  process.env.DITTO_TEST_USER_DATA || fs.mkdtempSync(path.join(os.tmpdir(), "ditto-real-electron-"));
app.setPath("userData", userData);
app.on("window-all-closed", () => {});

const server = http.createServer((req, res) => {
  if (req.url === "/no-answer") return;
  if (layouts.serve(req, res) || checks.serve(req, res)) return;
  if (req.url === "/hit") {
    hits.push("received");
    res.end();
    return;
  }
  if (req.url === "/input-redirect") {
    res.writeHead(302, { Location: at("bank.localhost", "/input-target") }).end();
    return;
  }
  if (req.url === "/file") {
    res.setHeader("Content-Disposition", 'attachment; filename="report.txt"');
    res.end("report");
    return;
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  const input = INPUT_PAGES[req.url]?.();
  const page =
    PAGES[req.url] || (input ? `${input}<p style="padding-top:300px">Text</p>` : "<title>Missing</title>");
  // A frame often arrives after the page around it has been parsed.
  if (req.url === "/frame") setTimeout(() => res.end(page), 400);
  else res.end(page);
});

const at = (host, page) => base.replace("127.0.0.1", host) + page;

/** True when a picture has any of the red that only protected pages use. */
function hasRed(data) {
  const pixels = nativeImage.createFromBuffer(Buffer.from(data, "base64")).toBitmap();
  for (let i = 0; i < pixels.length; i += 4)
    if (pixels[i] < 60 && pixels[i + 1] < 60 && pixels[i + 2] > 200) return true;
  return false;
}

/** Why a call returned nothing: the code of a refusal, or what went wrong. */
const failure = ({ structuredContent }) => structuredContent.code ?? structuredContent.error;

/** What the agent and Live View get of the tab that is open now. */
async function seen({ driver }) {
  const call = (action) => driver.call("computer_browser", { action });
  const [shot, page] = [await call("screenshot"), await call("snapshot")];
  const source = driver.createLiveViewSource();
  let live = null;
  // A page that just changed, or was protected, is shown a moment later.
  for (let i = 0; i < 20 && !live; i += 1) {
    if (i > 0) await wait(100);
    live = await source.capture();
  }
  await source.stop();
  const image = shot.content.find((part) => part.type === "image");
  return {
    screenshot: image ? (hasRed(image.data) ? "leaked" : "shown") : failure(shot),
    text: page.structuredContent.text?.trim() ?? failure(page),
    live: live?.protected ? "protected" : live?.data ? (hasRed(live.data) ? "leaked" : "shown") : "waiting",
    named: /bank\.localhost|Private/.test(JSON.stringify([shot, page])),
  };
}

async function addFrame(tab, src) {
  await tab.webContents.executeJavaScript(
    `new Promise((done) => { const f = document.createElement("iframe"); f.onload = done; f.src = ${JSON.stringify(src)}; document.body.append(f); })`,
  );
}

const cases = {
  async ownedBlankTab({ protect, open, runtime, driver }) {
    await open("/");
    const [tab] = runtime.targets.values();
    const fill = async (host) => {
      await tab.webContents.loadURL(at(host, "/plain"));
      await tab.webContents.executeJavaScript(
        `{ const w = window.open("about:blank"); w.document.title = "Private title"; w.document.body.innerHTML = "<p>Private text</p>"; w.document.body.style.background = "${host === "bank.localhost" ? "red" : "white"}"; }`,
        true,
      );
      await wait(400);
      driver.activeTargetId = [...runtime.targets.keys()].at(-1);
    };
    protect();
    await fill("bank.localhost");
    const protectedTab = await seen({ driver });
    const { tabs } = (await driver.call("computer_browser", { action: "tabs" })).structuredContent;
    driver.activeTargetId = [...runtime.targets.keys()][0];
    await fill("docs.localhost");
    const allowed = await seen({ driver });
    return { protectedTab, title: tabs.at(-1).title, allowed: [allowed.screenshot, allowed.live, allowed.text] };
  },
  async blobPages({ protect, open, runtime, driver }) {
    await open("/");
    protect();
    const [tab] = runtime.targets.values();
    const show = async (host, color) => {
      await tab.webContents.loadURL(at(host, "/plain"));
      const url = await tab.webContents.executeJavaScript(
        `URL.createObjectURL(new Blob(['<title>Private title</title><body style="background:${color}">Private text'], { type: "text/html" }))`,
      );
      await addFrame(tab, url);
      const framed = await seen({ driver });
      // The address only, as the engine will not open a blob page in a tab here.
      const getURL = tab.webContents.getURL;
      tab.webContents.getURL = () => url;
      const whole = await seen({ driver });
      tab.webContents.getURL = getURL;
      return { framed, whole };
    };
    const bank = await show("bank.localhost", "red");
    const docs = await show("docs.localhost", "white");
    return { bank: bank.whole, docs: [docs.framed.screenshot, docs.whole.screenshot, docs.whole.live] };
  },
  async blockedFrames({ protect, open, runtime, driver }) {
    await open("/");
    protect();
    const [tab] = runtime.targets.values();
    const results = {};
    for (const [name, page] of [["address", "/bank"], ["blank", "/bank-blank"]]) {
      await tab.webContents.loadURL(at("docs.localhost", "/plain"));
      await addFrame(tab, at("bank.localhost", page));
      await wait(500);
      results[name] = await seen({ driver });
    }
    return results;
  },
  async ordinaryFrames({ protect, open, runtime, driver, call }) {
    await open("/");
    protect();
    const [tab] = runtime.targets.values();
    await tab.webContents.loadURL(at("docs.localhost", "/ordinary"));
    await addFrame(tab, at("ads.localhost", "/plain"));
    const page = await seen({ driver });
    await call({ action: "tabs", tab_action: "new", url: "about:blank" });
    const blank = await seen({ driver });
    return { page: [page.screenshot, page.live], blank: [blank.screenshot, blank.live] };
  },
  async blankTabExtras({ protect, open, runtime, driver, call }) {
    await open("/");
    protect();
    await call({ action: "tabs", tab_action: "new", url: "about:blank" });
    const tab = [...runtime.targets.values()].at(-1);
    // Extensions leave elements in every tab.
    await tab.webContents.executeJavaScript(`document.body.innerHTML = "<div></div><input hidden>"; 0`);
    const own = await seen({ driver });
    driver.activeTargetId = [...runtime.targets.keys()][0];
    const [first] = runtime.targets.values();
    const opened = {};
    for (const [name, fill] of [
      ["srcdoc", `w.document.body.innerHTML = "<iframe srcdoc=Private></iframe>"`],
      ["css", `w.document.head.innerHTML = "<style>body::before{content:'Private'}</style>"`],
    ]) {
      await first.webContents.loadURL(at("bank.localhost", "/plain"));
      await first.webContents.executeJavaScript(
        `{ const f = document.createElement("iframe"); f.sandbox = "allow-scripts allow-popups"; f.srcdoc = ${JSON.stringify(`<script>const w = window.open("about:blank"); ${fill}; w.opener = null;</script>`)}; document.body.append(f); }`,
        true,
      );
      const before = runtime.targets.size;
      for (let i = 0; i < 40 && runtime.targets.size === before; i += 1) await wait(50);
      await wait(200);
      driver.activeTargetId = [...runtime.targets.keys()].at(-1);
      opened[name] = (await seen({ driver })).screenshot;
      await runtime.sendCdp("Target.closeTarget", { targetId: driver.activeTargetId });
    }
    return { own: [own.screenshot, own.live], opened };
  },
  async frameOwners({ protect, open, runtime }) {
    await open("/");
    protect();
    const [tab] = runtime.targets.values();
    const frames = [];
    runtime.onCdpEvent("Ditto.frameNavigated", ({ frame }) => frames.push(frame));
    await tab.webContents.loadURL(at("docs.localhost", "/plain"));
    await addFrame(tab, at("bank.localhost", "/bank-blank"));
    for (let i = 0; i < 40 && frames.length < 2; i += 1) await wait(50);
    const { url, securityOrigin } = frames.at(-1);
    return { url, owner: new URL(securityOrigin || "none://").hostname };
  },
  async blockedInput({ protect, open, runtime, call }) {
    await open("/");
    protect();
    const [tab] = runtime.targets.values();
    const results = {};
    // The very first input, before the page counts as active.
    await tab.webContents.loadURL(at("docs.localhost", "/input-nested"));
    await wait(300);
    await tab.webContents.executeJavaScript(`document.querySelector("iframe").focus()`);
    results.firstKey = [(await call({ action: "press", key: "a" })).code ?? "sent", ...hits];
    const click = { action: "click", x: 60, y: 60 };
    for (const name of ["nested", "moved", "object", "covered", "closed", "body", "padded"]) {
      hits.length = 0;
      await tab.webContents.loadURL(at("docs.localhost", `/input-${name}`));
      await wait(300);
      const acts = [
        name === "covered" ? { action: "click", selector: "#ok" } : name === "padded" ? { ...click, x: 180, y: 180 } : click,
      ];
      if (name !== "covered" && name !== "padded") acts.push({ ...click, action: "type", text: "x" });
      const codes = [];
      for (const args of acts) codes.push((await call(args)).code ?? "sent");
      await wait(100);
      results[name] = [...new Set(codes), ...hits];
    }
    // The ad beside the blocked frame still works.
    await tab.webContents.loadURL(at("docs.localhost", "/input-moved"));
    await wait(300);
    const ad = await call({ action: "click", x: 360, y: 60 });
    return { ...results, ad: ad.ok === true };
  },
  async randomLayouts({ open, runtime, driver, protect }) {
    await open("/");
    protect(["pay.docs.localhost", "pay.shop.localhost"]);
    const [tab] = runtime.targets.values();
    await tab.webContents.setVisualZoomLevelLimits(1, 4);
    const { totals, problems, enough } = await layouts.run({
      driver,
      go: async (url) => {
        await tab.webContents.loadURL(url);
        await wait(120);
      },
      send: (method, params) => tab.webContents.debugger.sendCommand(method, params),
      focusFrame: (_sessionId, n) =>
        tab.webContents.executeJavaScript(`document.querySelectorAll("iframe,object")[${n}]?.focus()`),
    });
    console.log(`Layouts: ${JSON.stringify(totals)}`);
    return { problems, enough };
  },
  async blockedFrameChecks({ open, runtime, driver, protect }) {
    await open("/");
    protect(["pay.docs.localhost", "pay.shop.localhost"]);
    const [tab] = runtime.targets.values();
    const { webContents } = tab;
    await webContents.setVisualZoomLevelLimits(1, 4);
    const results = await checks.run({
      driver,
      browser: {
        send: (method, params) => webContents.debugger.sendCommand(method, params),
        go: (url) => webContents.loadURL(url),
        inPage: (expression) => webContents.executeJavaScript(`${expression}; `),
        inFrame: (host, expression) =>
          webContents.mainFrame.frames
            .find((frame) => new URL(frame.url).hostname === host)
            .executeJavaScript(`${expression}; 0`),
      },
    });
    assert.deepEqual(results, checks.expected);
    return "as expected";
  },
  async removedFrame({ protect, open, runtime, driver }) {
    await open("/");
    protect();
    driver.livePaintHoldMs = 300;
    const [tab] = runtime.targets.values();
    await tab.webContents.loadURL(at("docs.localhost", "/plain"));
    const source = driver.createLiveViewSource();
    const look = async () => {
      const live = await source.capture();
      return live?.protected ? "protected" : live?.data ? (hasRed(live.data) ? "leaked" : "shown") : "waiting";
    };
    await look();
    // The screencast sees the frame, and no check does.
    await addFrame(tab, at("bank.localhost", "/bank"));
    await wait(300);
    await tab.webContents.executeJavaScript(`document.querySelector("iframe").remove()`);
    const unnoticed = await look();
    await addFrame(tab, at("bank.localhost", "/bank"));
    const during = await look();
    await tab.webContents.executeJavaScript(`document.querySelector("iframe").remove()`);
    const removed = await look();
    await wait(400);
    let after = await look();
    for (let i = 0; i < 20 && after === "waiting"; i += 1) {
      await wait(100);
      after = await look();
    }
    await source.stop();
    return { unnoticed, during, removed, after };
  },
  async afterProtected({ protect, open, runtime, driver }) {
    await open("/");
    protect();
    const [tab] = runtime.targets.values();
    const pictures = [];
    for (let i = 0; i < 4; i += 1) {
      await tab.webContents.loadURL(at("bank.localhost", "/bank"));
      const res = await driver.call("computer_browser", {
        action: "open",
        url: at("docs.localhost", "/plain"),
        screenshot: true,
      });
      const image = res.content.find((part) => part.type === "image");
      pictures.push(image ? (hasRed(image.data) ? "leaked" : "shown") : "none");
    }
    return { pictures };
  },
  async alert({ call, open }) {
    await open("/alert");
    const click = await call({ action: "click", target: "Save" });
    const after = await call({ action: "snapshot" });
    return { dialogs: click.dialogs, title: after.title };
  },
  async confirm({ call, open }) {
    await open("/confirm");
    const click = await call({ action: "click", target: "Delete" });
    const after = await call({ action: "snapshot" });
    return { dialogs: click.dialogs, title: after.title };
  },
  async lateAlert({ call, open }) {
    await open("/late-alert");
    await call({ action: "click", target: "Later" });
    await wait(1_200);
    const after = await call({ action: "snapshot" });
    return { dialogs: after.dialogs, title: after.title };
  },
  async unsaved({ call, open }) {
    await open("/unsaved");
    await call({ action: "click", target: "Edit" });
    return { title: (await open("/")).title };
  },
  async popupSignIn({ call, open }) {
    await open("/sign-in");
    await call({ action: "click", target: "Sign in" });
    await wait(1_000);
    const after = await call({ action: "snapshot" });
    return { title: after.title, tabs: after.tabs.length };
  },
  async popupKept({ call, open, runtime }) {
    await open("/link");
    const [opener] = runtime.targets.values();
    await call({ action: "click", target: "Open" });
    await wait(500);
    opener.webContents.close();
    await wait(500);
    const { tabs } = await call({ action: "tabs" });
    return { titles: tabs.map((tab) => tab.title) };
  },
  async permissionsRefused({ call, open }) {
    await open("/permissions");
    await wait(500);
    return { text: (await call({ action: "snapshot" })).text };
  },
  async permissionGranted({ call, open, runtime }) {
    const questions = [];
    runtime.confirmSitePermission = async ({ permission }) => {
      questions.push(permission);
      return true;
    };
    await open("/");
    // The page loads by itself, as when a person browses.
    const [tab] = runtime.targets.values();
    await tab.webContents.loadURL(`${base}/permissions`);
    await wait(500);
    const { text } = await call({ action: "snapshot" });
    return { questions, asked: text.split(" ").pop() };
  },
  async smoothScroll({ call, open }) {
    await open("/smooth");
    await call({ action: "click", target: "Far" });
    return { title: (await call({ action: "snapshot" })).title };
  },
  async longPage({ call, open }) {
    const top = await open("/long");
    const has = (page, label) => page.elements.some((el) => el.label === label);
    await call({ action: "scroll", direction: "down", amount: 100_000 });
    await wait(300);
    const bottom = await call({ action: "snapshot" });
    const last = bottom.elements.find((el) => el.label === "Last");
    await call({ action: "click", ref: last?.ref });
    return {
      total: top.elements_total,
      top: [top.elements.length, has(top, "Link 0"), has(top, "Last")],
      bottom: [bottom.elements.length, has(bottom, "Link 0"), has(bottom, "Last")],
      title: (await call({ action: "snapshot" })).title,
    };
  },
  async embedded({ call, open, runtime }) {
    const page = await open("/embedded");
    await call({ action: "click", target: "Buy" });
    const { title: component } = await call({ action: "snapshot" });
    await call({ action: "click", target: "Framed button" });
    const { title: frame } = await call({ action: "snapshot" });
    await call({ action: "type", target: "Note", text: "hello" });
    const [tab] = runtime.targets.values();
    const typed = await tab.webContents.executeJavaScript(
      "frames[0].document.querySelector('input').value",
    );
    return { text: page.text, labels: page.elements.map((el) => el.label), component, frame, typed };
  },
  async names({ call, open, driver }) {
    await open("/names");
    const save = await driver.inspectTarget("computer_browser", { action: "click", target: "Save" });
    const pin = await driver.inspectTarget("computer_browser", { action: "type", target: "PIN" });
    await call({ action: "click", target: "Save" });
    const { title } = await call({ action: "snapshot" });
    return { asked: save.elementLabel, pinIsSecure: pin.isSecureField, title };
  },
  async selectAll({ call, open, runtime }) {
    await open("/select-all");
    const modifiers = process.platform === "darwin" ? "cmd" : "ctrl";
    await call({ action: "click", selector: "input" });
    await call({ action: "press", key: "a", modifiers });
    await call({ action: "type", text: "new", clear: false });
    const [tab] = runtime.targets.values();
    return { value: await tab.webContents.executeJavaScript("document.querySelector('input').value") };
  },
  async emptyPage({ call, open }) {
    await open("/");
    await call({ action: "tabs", tab_action: "new", url: "about:blank" });
    const started = Date.now();
    const click = await call({ action: "click", x: 20, y: 20 });
    return { ok: click.ok, waited: Date.now() - started > 5_000 };
  },
  async neverDone({ call, open }) {
    await open("/");
    const tab = await call({ action: "tabs", tab_action: "new", url: `${base}/never-done` });
    const page = await call({ action: "snapshot" });
    return { ok: tab.ok, text: page.text };
  },
  async failedTab({ call, open, runtime }) {
    await open("/");
    // Windows retries a refused connection for about two seconds.
    runtime.initialLoadTimeoutMs = 10_000;
    const tab = await call({
      action: "tabs",
      tab_action: "new",
      url: `http://127.0.0.1:${closedPort}/`,
    });
    const { tabs } = await call({ action: "tabs" });
    return { ok: tab.ok, error: tab.error, tabs: tabs.length };
  },
  async download({ call, open }) {
    await open("/");
    const file = await open("/file");
    const after = await call({ action: "snapshot" });
    return { ok: file.ok, download: file.download, title: after.title };
  },
  async crash({ call, open, runtime }) {
    await open("/");
    const [tab] = runtime.targets.values();
    const gone = new Promise((resolve) => tab.webContents.once("render-process-gone", resolve));
    tab.webContents.forcefullyCrashRenderer();
    await gone;
    const crashed = await call({ action: "snapshot" });
    const recovered = await open("/");
    return { ok: crashed.ok, error: crashed.error, title: recovered.title };
  },
  async busyPage({ call, open, runtime }) {
    await open("/");
    // Only here, where the page really hangs. The first picture on a new machine
    // can take several seconds, and the product waits for it.
    runtime.cdpTimeoutMs = 1_500;
    const [tab] = runtime.targets.values();
    void tab.webContents
      .executeJavaScript("{const end=Date.now()+6000;while(Date.now()<end);}")
      .catch(() => {});
    await wait(200);
    const busy = await call({ action: "screenshot" });
    await wait(5_000);
    const after = await call({ action: "snapshot" });
    return { ok: busy.ok, title: after.title };
  },
};

const checks = createFrameChecks({ at: (host, page) => at(host, page) });
const layouts = createFrameLayouts({
  at: (host, page) => at(host, page),
  // pay.docs shares a process with the page, pay.shop has its own.
  hosts: {
    page: "docs.localhost",
    other: "shop.localhost",
    blocked: ["pay.docs.localhost", "pay.shop.localhost"],
  },
});

let base = "";
let closedPort = 0;

async function listen(srv) {
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  return srv.address().port;
}

async function runCase(name) {
  let driver;
  const runtime = new ElectronBrowserRuntime({
    userDataDir: userData,
    profileDir: path.join(userData, "profile"),
    initialLoadTimeoutMs: 1_500,
    // The product's own modules, so that one it does not pass is missed here too.
    electronModules: Object.fromEntries(ELECTRON_MODULES.map((name) => [name, require("electron")[name]])),
    isAutomationDriving: () => driver?._activeDriveCount > 0,
  });
  driver = new LocalBrowserDriver({ runtime });
  const call = async (args) =>
    (await driver.call("computer_browser", args)).structuredContent;
  const open = (page) => call({ action: "open", url: `${base}${page}` });
  // Blocks sites, as a person does in Settings.
  const protect = (sites = ["bank.localhost"]) => {
    const policy = new ComputerLocalPolicy({ userDataDir: fs.mkdtempSync(path.join(userData, "policy-")) });
    policy.setBrowserControlEnabled(true);
    for (const site of sites) policy.addDeniedOrigin(site);
    driver.localPolicy = policy;
  };
  let timer;
  try {
    const result = await Promise.race([
      cases[name]({ call, open, protect, runtime, driver }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("The browser froze.")), /^(?:randomLayouts|blockedFrameChecks)$/.test(name) ? LAYOUTS_TIMEOUT_MS : CASE_TIMEOUT_MS);
      }),
    ]);
    console.log(RESULT_PREFIX + JSON.stringify({ name, result }));
  } catch (err) {
    console.log(RESULT_PREFIX + JSON.stringify({ name, error: err.message }));
  } finally {
    clearTimeout(timer);
    await runtime.close();
  }
}

app.whenReady().then(async () => {
  base = `http://127.0.0.1:${await listen(server)}`;
  const closed = http.createServer();
  closedPort = await listen(closed);
  await new Promise((resolve) => closed.close(resolve));
  const only = process.env.DITTO_TEST_CASES?.split(",");
  for (const name of Object.keys(cases)) if (!only || only.includes(name)) await runCase(name);
  app.exit(0);
}).catch((err) => {
  console.error(err);
  app.exit(1);
});
