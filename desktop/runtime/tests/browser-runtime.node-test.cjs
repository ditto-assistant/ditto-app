"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  SystemChromeCdpRuntime,
  buildSystemChromeArgs,
  defaultDittoProfileDir,
  SYNC_DISCLOSURE,
} = require("../src/browser-runtime.cjs");

// The code under test uses unref'd timers. Without this, Node exits while a test
// waits on one and cancels the rest of the file.
const keepAlive = setInterval(() => {}, 1_000);
test.after(() => clearInterval(keepAlive));

test("macOS browser profile follows the explicit Desktop data directory override", () => {
  const homeDir = path.join(os.tmpdir(), "test-home");
  const userDataDir = path.join(os.tmpdir(), "desktop-qa");

  assert.equal(
    defaultDittoProfileDir("darwin", homeDir, userDataDir, {}),
    path.join(homeDir, "Library", "Application Support", "Ditto", "browser-profile"),
  );
  assert.equal(
    defaultDittoProfileDir("darwin", homeDir, userDataDir, {
      DITTO_DESKTOP_USER_DATA_DIR: userDataDir,
    }),
    path.join(userDataDir, "browser-profile"),
  );
});

function createFakeCdpProcess(handler) {
  const child = new EventEmitter();
  child.pid = 424242;
  child.exitCode = null;
  child.signalCode = null;
  const toChrome = new PassThrough();
  const fromChrome = new PassThrough();
  const stderr = new PassThrough();
  child.stderr = stderr;
  child.stdio = [null, null, stderr, toChrome, fromChrome];
  child.killedSignals = [];
  child.kill = (signal = "SIGTERM") => {
    child.killedSignals.push(signal);
    if (child.exitCode === null && child.signalCode === null) {
      child.signalCode = signal;
      child.emit("exit", null, signal);
    }
    return true;
  };
  child.crash = (code = 139) => {
    if (child.exitCode === null && child.signalCode === null) {
      child.exitCode = code;
      fromChrome.end();
      child.emit("exit", code, null);
    }
  };
  child.quitCleanly = () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.exitCode = 0;
      fromChrome.end();
      child.emit("exit", 0, null);
    }
  };

  let buf = "";
  const seenCommands = [];
  toChrome.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    let idx;
    while ((idx = buf.indexOf("\0")) !== -1) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      if (!raw) continue;
      const msg = JSON.parse(raw);
      seenCommands.push(msg);
      void Promise.resolve(handler(msg, child))
        .then((result) => {
          fromChrome.write(`${JSON.stringify({ id: msg.id, result: result ?? {} })}\0`);
        })
        .catch((err) => {
          fromChrome.write(
            `${JSON.stringify({
              id: msg.id,
              error: { message: err instanceof Error ? err.message : String(err) },
            })}\0`,
          );
        });
    }
  });
  child.seenCommands = seenCommands;
  return child;
}

test("buildSystemChromeArgs enforces CDP pipe, dedicated profile, no TCP port, no --disable-sync, and supports appMode", () => {
  const args = buildSystemChromeArgs("/tmp/ditto-profile");
  assert.ok(args.includes("--user-data-dir=/tmp/ditto-profile"));
  assert.ok(args.includes("--remote-debugging-pipe"));
  assert.ok(!args.some((a) => a.startsWith("--remote-debugging-port")));
  assert.ok(!args.includes("--disable-sync"), "Google Sync must remain user opt-in");
  assert.ok(!args.includes("--enable-automation"), "Must not set navigator.webdriver");

  const appArgs = buildSystemChromeArgs("/tmp/ditto-profile", {
    appMode: "https://example.com/workspace",
    windowBounds: { left: 100, top: 80, width: 1200, height: 800 },
  });
  assert.ok(appArgs.includes("--app=https://example.com/workspace"));
  assert.ok(appArgs.includes("--window-position=100,80"));
  assert.ok(appArgs.includes("--window-size=1200,800"));

  const boolAppArgs = buildSystemChromeArgs("/tmp/ditto-profile", {
    appMode: true,
    initialUrl: "https://example.org",
  });
  assert.ok(boolAppArgs.includes("--app=https://example.org/"));

  assert.throws(
    () => buildSystemChromeArgs("/tmp/ditto-profile", { appMode: "chrome://settings" }),
    /Invalid appMode URL/,
  );
  assert.throws(
    () => buildSystemChromeArgs("/tmp/ditto-profile", { appMode: "javascript:alert(1)" }),
    /Invalid appMode URL/,
  );
});

test("SystemChromeCdpRuntime exposes getWindowBounds, setWindowBounds, and setWindowState via CDP", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-br-bounds-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const windowState = {
    windowId: 7,
    bounds: { left: 50, top: 60, width: 1024, height: 768, windowState: "normal" },
  };
  let spawnedArgs = [];
  let fakeChild;

  const runtime = new SystemChromeCdpRuntime({
    profileDir: path.join(tmpDir, "browser-profile"),
    discover: () => ({
      chromeInstalled: true,
      recommended: { id: "chrome", name: "Google Chrome", binaryPath: "/fake/chrome", isPrimary: true },
      fallbacks: [],
      all: [{ id: "chrome", name: "Google Chrome", binaryPath: "/fake/chrome", isPrimary: true }],
      installPrompt: { required: false, title: "", message: "", downloadUrl: "" },
    }),
    spawnProcess: (_bin, args) => {
      spawnedArgs = [...args];
      fakeChild = createFakeCdpProcess((msg) => {
        switch (msg.method) {
          case "Browser.getVersion":
            return { product: "Chrome/138.0" };
          case "Target.getTargets":
            return { targetInfos: [{ targetId: "page-1", type: "page", url: "https://example.com" }] };
          case "Browser.getWindowForTarget":
            assert.equal(msg.params.targetId, "page-1");
            return { windowId: windowState.windowId, bounds: { ...windowState.bounds } };
          case "Browser.setWindowBounds":
            assert.equal(msg.params.windowId, windowState.windowId);
            Object.assign(windowState.bounds, msg.params.bounds);
            return {};
          case "Browser.close":
            fakeChild.quitCleanly();
            return {};
          default:
            return {};
        }
      });
      return fakeChild;
    },
  });

  const st = await runtime.launch({ appMode: "https://example.com" });
  assert.equal(st.running, true);
  assert.equal(st.appMode, true);
  assert.equal(st.syncDisclosure, SYNC_DISCLOSURE);
  assert.ok(spawnedArgs.includes("--app=https://example.com/"));
  assert.ok(spawnedArgs.includes("--remote-debugging-pipe"));

  // Check 0700 mode on created profile dir (POSIX only).
  if (process.platform !== "win32") {
    const mode = fs.statSync(path.join(tmpDir, "browser-profile")).mode & 0o777;
    assert.equal(mode, 0o700);
  }

  // getWindowBounds
  const initial = await runtime.getWindowBounds();
  assert.equal(initial.windowId, 7);
  assert.deepEqual(initial.bounds, {
    left: 50,
    top: 60,
    width: 1024,
    height: 768,
    windowState: "normal",
  });

  // setWindowState -> minimized, fullscreen, normal
  const minimized = await runtime.setWindowState("minimized");
  assert.equal(minimized.bounds.windowState, "minimized");

  // setWindowBounds while minimized must normalize windowState before applying geometry.
  const resized = await runtime.setWindowBounds({ left: 120, top: 90, width: 900, height: 640 });
  assert.equal(resized.bounds.windowState, "normal");
  assert.equal(resized.bounds.left, 120);
  assert.equal(resized.bounds.top, 90);
  assert.equal(resized.bounds.width, 900);
  assert.equal(resized.bounds.height, 640);

  const fsState = await runtime.setWindowState("fullscreen");
  assert.equal(fsState.bounds.windowState, "fullscreen");

  const normalState = await runtime.setWindowState("normal");
  assert.equal(normalState.bounds.windowState, "normal");

  await assert.rejects(() => runtime.setWindowState("bogus"), /Invalid windowState/);
  await assert.rejects(() => runtime.setWindowBounds({ width: 20 }), /width/);

  await runtime.close();
  assert.equal(runtime.status().running, false);
});

test("SystemChromeCdpRuntime coalesces concurrent launches, recovers from crash/quit, and wipes only Ditto profile", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-br-life-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  let spawnCount = 0;
  let activeChild = null;
  const runtime = new SystemChromeCdpRuntime({
    profileDir: path.join(tmpDir, "browser-profile"),
    discover: () => ({
      chromeInstalled: true,
      recommended: { id: "chrome", name: "Google Chrome", binaryPath: "/fake/chrome", isPrimary: true },
      fallbacks: [],
      all: [{ id: "chrome", name: "Google Chrome", binaryPath: "/fake/chrome", isPrimary: true }],
      installPrompt: { required: false, title: "", message: "", downloadUrl: "" },
    }),
    spawnProcess: () => {
      spawnCount += 1;
      activeChild = createFakeCdpProcess((msg, child) => {
        if (msg.method === "Browser.getVersion") return { product: "Chrome/138.0" };
        if (msg.method === "Browser.close") {
          child.quitCleanly();
          return {};
        }
        return {};
      });
      return activeChild;
    },
  });

  // Single Ditto-controlled browser per Mac: concurrent launch calls coalesce.
  const [s1, s2] = await Promise.all([runtime.launch(), runtime.launch()]);
  assert.equal(spawnCount, 1);
  assert.equal(s1.running, true);
  assert.equal(s2.running, true);

  // Crash detection -> relaunch recovers cleanly.
  activeChild.crash(139);
  assert.equal(runtime.status().state, "crashed");
  assert.equal(runtime.status().running, false);

  await runtime.relaunch();
  assert.equal(spawnCount, 2);
  assert.equal(runtime.status().running, true);

  // Clean manual quit -> stopped, ensureRunning relaunches.
  activeChild.quitCleanly();
  assert.equal(runtime.status().state, "stopped");
  await runtime.ensureRunning();
  assert.equal(spawnCount, 3);

  // stopAutomation severs CDP without killing other processes.
  await runtime.stopAutomation("local_stop");
  assert.equal(runtime.status().running, false);
  assert.equal(runtime.status().automationPaused, true);

  // wipeProfile removes the Ditto profile directory safely.
  const markerFile = path.join(tmpDir, "browser-profile", "Cookies");
  fs.writeFileSync(markerFile, "test");
  await runtime.wipeProfile();
  assert.equal(fs.existsSync(path.join(tmpDir, "browser-profile")), false);

  // Symlink profile path is refused.
  const decoyTarget = path.join(tmpDir, "decoy-user-chrome");
  fs.mkdirSync(decoyTarget);
  fs.symlinkSync(decoyTarget, path.join(tmpDir, "browser-profile"));
  await assert.rejects(() => runtime.launch(), /unsafe|symlink/i);
  await assert.rejects(() => runtime.wipeProfile(), /symlink/i);
  assert.equal(fs.existsSync(decoyTarget), true, "decoy user Chrome profile must never be deleted");
});

test("SystemChromeCdpRuntime rejects unverified binaryPath and terminates retained child on relaunch after stopAutomation", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-br-sec-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const spawned = [];
  const runtime = new SystemChromeCdpRuntime({
    profileDir: path.join(tmpDir, "browser-profile"),
    discover: () => ({
      chromeInstalled: true,
      recommended: { id: "chrome", name: "Google Chrome", binaryPath: "/fake/chrome", isPrimary: true },
      fallbacks: [],
      all: [{ id: "chrome", name: "Google Chrome", binaryPath: "/fake/chrome", isPrimary: true }],
      installPrompt: { required: false, title: "", message: "", downloadUrl: "" },
    }),
    spawnProcess: (_bin, _args) => {
      const child = createFakeCdpProcess((msg, c) => {
        if (msg.method === "Browser.getVersion") return { product: "Chrome/138.0" };
        if (msg.method === "Browser.close") {
          c.quitCleanly();
          return {};
        }
        return {};
      });
      spawned.push(child);
      return child;
    },
  });

  // 1. Unverified binaryPath must be rejected without spawning anything.
  await assert.rejects(
    () => runtime.launch({ binaryPath: "/bin/sh" }),
    (err) => err && err.code === "unverified_browser_binary",
  );
  assert.equal(spawned.length, 0);

  // 2. Discovered binary launches cleanly.
  await runtime.launch({ binaryPath: "/fake/chrome" });
  assert.equal(spawned.length, 1);
  const firstChild = spawned[0];

  // 3. stopAutomation (default closeBrowser=false) keeps firstChild alive while detaching CDP.
  await runtime.stopAutomation("local_stop");
  assert.equal(firstChild.exitCode, null);
  assert.equal(firstChild.signalCode, null);

  // 4. Subsequent launch()/ensureRunning() MUST terminate retained firstChild before spawning replacement.
  await runtime.ensureRunning();
  assert.equal(spawned.length, 2);
  assert.ok(
    firstChild.killedSignals.length > 0 || firstChild.exitCode !== null,
    "retained Chrome child must be terminated before replacement spawns",
  );
  assert.equal(runtime.status().running, true);

  // 5. setWindowBounds supports applying windowState alongside or without geometry.
  const bState = { windowId: 9, bounds: { left: 0, top: 0, width: 900, height: 700, windowState: "normal" } };
  const rt2 = new SystemChromeCdpRuntime({
    profileDir: path.join(tmpDir, "browser-profile-2"),
    discover: () => ({
      chromeInstalled: true,
      recommended: { id: "chrome", name: "Google Chrome", binaryPath: "/fake/chrome", isPrimary: true },
      fallbacks: [],
      all: [{ id: "chrome", name: "Google Chrome", binaryPath: "/fake/chrome", isPrimary: true }],
      installPrompt: { required: false, title: "", message: "", downloadUrl: "" },
    }),
    spawnProcess: () =>
      createFakeCdpProcess((msg, c) => {
        if (msg.method === "Browser.getVersion") return { product: "Chrome/138.0" };
        if (msg.method === "Target.getTargets") return { targetInfos: [{ targetId: "p-1", type: "page", url: "about:blank" }] };
        if (msg.method === "Browser.getWindowForTarget") return { windowId: bState.windowId, bounds: { ...bState.bounds } };
        if (msg.method === "Browser.setWindowBounds") {
          Object.assign(bState.bounds, msg.params.bounds);
          return {};
        }
        if (msg.method === "Browser.close") {
          c.quitCleanly();
          return {};
        }
        return {};
      }),
  });
  await rt2.launch({ windowBounds: { left: 10, top: 20, width: 1000, height: 700, windowState: "fullscreen" } });
  assert.equal((await rt2.getWindowBounds()).bounds.windowState, "fullscreen");
  const norm = await rt2.setWindowBounds({ width: 1100, height: 800, windowState: "minimized" });
  assert.equal(norm.bounds.width, 1100);
  assert.equal(norm.bounds.windowState, "minimized");
  await rt2.close("test_done");
  await runtime.close("test_done");
});

test("SystemChromeCdpRuntime enforces Browser.setDownloadBehavior with Ditto-owned downloads dir, deny mode, and symlink protection (DITTO-3589)", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-br-dl-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const discover = () => ({
    chromeInstalled: true,
    recommended: { id: "chrome", name: "Google Chrome", binaryPath: "/fake/chrome", isPrimary: true },
    fallbacks: [],
    all: [{ id: "chrome", name: "Google Chrome", binaryPath: "/fake/chrome", isPrimary: true }],
    installPrompt: { required: false, title: "", message: "", downloadUrl: "" },
  });

  // 1. Default launch enforces Browser.setDownloadBehavior with a 0700 Ditto-owned downloads dir.
  const dlCalls = [];
  const profileDir = path.join(tmpDir, "browser-profile");
  const rtAllow = new SystemChromeCdpRuntime({
    profileDir,
    discover,
    spawnProcess: () =>
      createFakeCdpProcess((msg, child) => {
        if (msg.method === "Browser.getVersion") return { product: "Chrome/138.0" };
        if (msg.method === "Browser.setDownloadBehavior") {
          dlCalls.push(msg.params);
          return {};
        }
        if (msg.method === "Browser.close") {
          child.quitCleanly();
          return {};
        }
        return {};
      }),
  });

  const st = await rtAllow.launch();
  assert.equal(dlCalls.length, 1, "launch must send Browser.setDownloadBehavior");
  assert.equal(dlCalls[0].behavior, "allow");
  const expectedDlDir = fs.realpathSync(path.join(profileDir, "downloads"));
  assert.equal(dlCalls[0].downloadPath, expectedDlDir);
  assert.equal(st.downloadsDir, path.join(profileDir, "downloads"));
  assert.equal(st.downloadBehavior, "allow");
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(expectedDlDir).mode & 0o777, 0o700);
  }
  await rtAllow.close("test_done");

  // 2. Explicit deny policy sends { behavior: "deny" }.
  const denyCalls = [];
  const rtDeny = new SystemChromeCdpRuntime({
    profileDir: path.join(tmpDir, "browser-profile-deny"),
    downloadBehavior: "deny",
    discover,
    spawnProcess: () =>
      createFakeCdpProcess((msg, child) => {
        if (msg.method === "Browser.getVersion") return { product: "Chrome/138.0" };
        if (msg.method === "Browser.setDownloadBehavior") {
          denyCalls.push(msg.params);
          return {};
        }
        if (msg.method === "Browser.close") {
          child.quitCleanly();
          return {};
        }
        return {};
      }),
  });
  const denyStatus = await rtDeny.launch();
  assert.equal(denyCalls.length, 1);
  assert.equal(denyCalls[0].behavior, "deny");
  assert.equal(denyStatus.downloadBehavior, "deny");
  await rtDeny.close("test_done");

  // 3. Symlinked downloads directory inside the profile fails closed.
  const symlinkProfile = path.join(tmpDir, "browser-profile-symlink");
  const outsideTarget = path.join(tmpDir, "outside-downloads");
  fs.mkdirSync(symlinkProfile, { recursive: true, mode: 0o700 });
  fs.mkdirSync(outsideTarget, { recursive: true });
  fs.symlinkSync(outsideTarget, path.join(symlinkProfile, "downloads"));
  const rtSymlink = new SystemChromeCdpRuntime({
    profileDir: symlinkProfile,
    discover,
    spawnProcess: () =>
      createFakeCdpProcess((msg, child) => {
        if (msg.method === "Browser.getVersion") return { product: "Chrome/138.0" };
        if (msg.method === "Browser.close") {
          child.quitCleanly();
          return {};
        }
        return {};
      }),
  });
  await assert.rejects(() => rtSymlink.launch(), /unsafe|symlink/i);

  // 4. Browser.setDownloadBehavior failure must fail closed and terminate the spawned child.
  let failedChild = null;
  const rtDlFail = new SystemChromeCdpRuntime({
    profileDir: path.join(tmpDir, "browser-profile-dl-fail"),
    discover,
    spawnProcess: () => {
      failedChild = createFakeCdpProcess((msg, child) => {
        if (msg.method === "Browser.getVersion") return { product: "Chrome/138.0" };
        if (msg.method === "Browser.setDownloadBehavior") {
          throw new Error("setDownloadBehavior rejected");
        }
        if (msg.method === "Browser.close") {
          child.quitCleanly();
          return {};
        }
        return {};
      });
      return failedChild;
    },
  });
  await assert.rejects(() => rtDlFail.launch(), /setDownloadBehavior rejected/i);
  assert.equal(rtDlFail.status().running, false, "launch must not reach running when download policy fails");
  assert.ok(
    failedChild && (failedChild.exitCode !== null || failedChild.signalCode !== null),
    "child process must be terminated on download policy failure",
  );
});
