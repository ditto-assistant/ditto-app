"use strict";

/**
 * Runs Ditto Browser inside a real Electron process, on pages that have broken
 * it before, and prints one JSON result per case. Started by
 * `browser-real-electron.node-test.cjs`.
 */
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const { app } = require("electron");
const { ElectronBrowserRuntime } = require("../../src/electron-browser-runtime.cjs");
const { LocalBrowserDriver } = require("../../src/local-browser-driver.cjs");

const RESULT_PREFIX = "DITTO_CASE ";
const CASE_TIMEOUT_MS = 20_000;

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
  "/never-done": `<title>Never done</title><p>Readable</p><img src="/no-answer">`,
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
  if (req.url === "/file") {
    res.setHeader("Content-Disposition", 'attachment; filename="report.txt"');
    res.end("report");
    return;
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  const page = PAGES[req.url] || "<title>Missing</title>";
  // A frame often arrives after the page around it has been parsed.
  if (req.url === "/frame") setTimeout(() => res.end(page), 400);
  else res.end(page);
});

const cases = {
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
    cdpTimeoutMs: 1_500,
    isAutomationDriving: () => driver?._activeDriveCount > 0,
  });
  driver = new LocalBrowserDriver({ runtime });
  const call = async (args) =>
    (await driver.call("computer_browser", args)).structuredContent;
  const open = (page) => call({ action: "open", url: `${base}${page}` });
  let timer;
  try {
    const result = await Promise.race([
      cases[name]({ call, open, runtime, driver }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("The browser froze.")), CASE_TIMEOUT_MS);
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
  for (const name of Object.keys(cases)) await runCase(name);
  app.exit(0);
}).catch((err) => {
  console.error(err);
  app.exit(1);
});
