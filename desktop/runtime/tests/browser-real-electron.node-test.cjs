"use strict";

/**
 * Drives Ditto Browser in the real Electron engine. The other tests use a fake
 * Electron, which cannot freeze, crash or show a dialog.
 *
 * On Linux, run it under a display: `xvfb-run -a node --test <this file>`.
 * Set DITTO_TEST_ELECTRON to use an Electron binary outside node_modules.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const FIXTURE = path.join(__dirname, "fixtures/real-electron-browser.cjs");
const RESULT_PREFIX = "DITTO_CASE ";

function findElectron() {
  if (process.env.DITTO_TEST_ELECTRON) return process.env.DITTO_TEST_ELECTRON;
  try {
    const binary = require("electron");
    return typeof binary === "string" && fs.existsSync(binary) ? binary : "";
  } catch {
    return "";
  }
}

/** The Electron parts that Ditto Desktop hands to its browser. */
function productionModules() {
  const source = fs.readFileSync(path.join(__dirname, "../../localBrowser.ts"), "utf8");
  const [, names] = source.match(/electronModules: \{([^}]*)\}/);
  return names.match(/\w+/g).join(",");
}

const electron = findElectron();
const hasDisplay = process.platform !== "linux" || Boolean(process.env.DISPLAY);
const missing = !electron
  ? "Electron is not installed (bun run desktop:install-electron)"
  : !hasDisplay && "Needs a display (xvfb-run -a)";

const PROTECTED_TAB = {
  screenshot: "denied_locally",
  text: "denied_locally",
  live: "protected",
  named: false,
};
// The page's own text is still readable. The blocked frame is not in it.
const PROTECTED_FRAME = { ...PROTECTED_TAB, text: "Plain text" };

const EXPECTED = {
  ownedBlankTab: {
    protectedTab: PROTECTED_TAB,
    title: "[Protected tab]",
    allowed: ["shown", "shown", "Private text"],
  },
  blobPages: { bank: PROTECTED_TAB, docs: ["shown", "shown", "shown"] },
  blockedFrames: { address: PROTECTED_FRAME, blank: PROTECTED_FRAME },
  ordinaryFrames: { page: ["shown", "shown"], blank: ["shown", "shown"] },
  blankTabExtras: {
    own: ["shown", "shown"],
    opened: { srcdoc: "denied_locally", css: "denied_locally" },
  },
  frameOwners: { url: "about:blank", owner: "bank.localhost" },
  blockedInput: {
    firstKey: ["denied_locally"],
    nested: ["denied_locally"],
    moved: ["denied_locally"],
    object: ["denied_locally"],
    covered: ["denied_locally"],
    closed: ["denied_locally"],
    body: ["denied_locally"],
    padded: ["denied_locally"],
    ad: true,
  },
  blockedFrameChecks: "as expected",
  randomLayouts: { problems: [], enough: true },
  removedFrame: { unnoticed: "waiting", during: "protected", removed: "waiting", after: "shown" },
  afterProtected: { pictures: ["shown", "shown", "shown", "shown"] },
  alert: {
    dialogs: [{ type: "alert", answer: "ok", message: "Saved" }],
    title: "After alert",
  },
  confirm: {
    dialogs: [{ type: "confirm", answer: "cancel", message: "Delete it?" }],
    title: "Deleted: false",
  },
  lateAlert: { dialogs: [{ type: "alert", answer: "ok", message: "Late" }], title: "Late" },
  unsaved: { title: "Home" },
  popupSignIn: { title: "Signed in: ok", tabs: 1 },
  popupKept: { titles: ["Home"] },
  permissionsRefused: {
    text: "camera=denied microphone=denied geolocation=denied notifications=denied asked=denied",
  },
  permissionGranted: { questions: ["notifications"], asked: "asked=granted" },
  smoothScroll: { title: "Clicked" },
  longPage: {
    total: 201,
    top: [150, true, false],
    bottom: [150, false, true],
    title: "Clicked",
  },
  embedded: {
    text: "Inside a component\nBuy\nInside a frame\n\nFramed button",
    labels: ["Buy", "Framed button", "Note"],
    component: "Bought",
    frame: "Framed",
    typed: "hello",
  },
  names: { asked: "Save", pinIsSecure: true, title: "Right" },
  selectAll: { value: "new" },
  emptyPage: { ok: true, waited: false },
  neverDone: { ok: true, text: "Readable" },
  failedTab: { ok: false, error: "Navigation failed: ERR_CONNECTION_REFUSED", tabs: 1 },
  download: { ok: true, download: true, title: "Home" },
  crash: {
    ok: false,
    error: "This page crashed. Open or reload it to continue.",
    title: "Home",
  },
  busyPage: { ok: false, title: "Home" },
};

test("Ditto Browser handles pages that used to break it", { skip: !process.env.CI && missing }, async (t) => {
  // A skip in CI would look like a pass.
  assert.ok(!missing, String(missing));
  const args = process.platform === "linux" ? ["--no-sandbox", FIXTURE] : [FIXTURE];
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-real-electron-"));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true, maxRetries: 10 }));
  const env = {
    ...process.env,
    DITTO_TEST_USER_DATA: userData,
    DITTO_TEST_ELECTRON_MODULES: productionModules(),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = spawnSync(electron, args, { env, encoding: "utf8", timeout: 240_000 });
  const ending = `Electron ended with ${run.error?.message || `exit code ${run.status}`}:\n${(run.stderr || "").slice(-2_000)}`;
  const results = new Map(
    (run.stdout || "")
      .split("\n")
      .filter((line) => line.startsWith(RESULT_PREFIX))
      .map((line) => JSON.parse(line.slice(RESULT_PREFIX.length)))
      .map((entry) => [entry.name, entry]),
  );
  assert.ok(results.size > 0, `No results. ${ending}`);
  for (const [name, expected] of Object.entries(EXPECTED)) {
    await t.test(name, () => {
      const entry = results.get(name);
      assert.ok(entry, `${name} did not run. ${ending}`);
      assert.equal(entry.error, undefined, entry.error);
      assert.deepEqual(entry.result, expected);
    });
  }
  assert.equal(run.status, 0, ending);
});
