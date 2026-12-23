"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  DockController,
  computeDockedChromeBounds,
  normalizeOmniboxInput,
} = require("../src/browser-dock-controller.cjs");

function createFakeHostWindow(initialContentBounds = { x: 100, y: 80, width: 1200, height: 800 }) {
  const win = new EventEmitter();
  win._contentBounds = { ...initialContentBounds };
  win._minimized = false;
  win._fullScreen = false;
  win._focused = true;
  win._destroyed = false;
  win._zoomFactor = 1;
  win.getContentBounds = () => ({ ...win._contentBounds });
  win.isMinimized = () => win._minimized;
  win.isFullScreen = () => win._fullScreen;
  win.isFocused = () => win._focused;
  win.isDestroyed = () => win._destroyed;
  win.webContents = { getZoomFactor: () => win._zoomFactor };
  return win;
}

function createFakeScreen(displays) {
  const scr = new EventEmitter();
  scr._displays = displays;
  scr.getDisplayMatching = (rect) => {
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    const hit = scr._displays.find(
      (d) =>
        cx >= d.bounds.x &&
        cx < d.bounds.x + d.bounds.width &&
        cy >= d.bounds.y &&
        cy < d.bounds.y + d.bounds.height,
    );
    return hit || scr._displays[0];
  };
  scr.getPrimaryDisplay = () => scr._displays[0];
  return scr;
}

function createFakeRuntime({ initialTabs = null } = {}) {
  let running = false;
  let appMode = false;
  let windowId = 42;
  let currentBounds = { left: 0, top: 0, width: 800, height: 600, windowState: "normal" };
  const tabs = initialTabs
    ? initialTabs.map((t) => ({ ...t }))
    : [{ targetId: "tab-1", type: "page", url: "https://example.com/", title: "Example" }];
  const history = new Map([
    [
      "tab-1",
      {
        currentIndex: 1,
        entries: [
          { id: 1, url: "https://start.example.com/" },
          { id: 2, url: "https://example.com/" },
        ],
      },
    ],
  ]);
  const eventListeners = new Map();
  const calls = [];
  let nextTabSeq = 2;
  let nextSessionSeq = 1;
  const sessionToTarget = new Map();

  const rt = {
    calls,
    tabs,
    history,
    isRunning: () => running,
    status: () => ({
      running,
      state: running ? "running" : "stopped",
      appMode,
      error: "",
    }),
    emitCdp(method, params = {}, sessionId = "") {
      const set = eventListeners.get(method);
      if (!set) return;
      for (const fn of [...set]) fn(params, sessionId);
    },
    onCdpEvent(method, listener) {
      let set = eventListeners.get(method);
      if (!set) {
        set = new Set();
        eventListeners.set(method, set);
      }
      set.add(listener);
      return () => set.delete(listener);
    },
    async launch(opts = {}) {
      calls.push({ op: "launch", opts });
      running = true;
      appMode = Boolean(opts.appMode);
      if (opts.windowBounds) {
        currentBounds = { ...currentBounds, ...opts.windowBounds };
      }
      if (tabs.length === 0) {
        tabs.push({
          targetId: `tab-${nextTabSeq++}`,
          type: "page",
          url: opts.initialUrl || "about:blank",
          title: "",
        });
      }
      return rt.status();
    },
    async relaunch(opts = {}) {
      calls.push({ op: "relaunch", opts });
      running = false;
      running = true;
      appMode = Boolean(opts.appMode);
      if (opts.windowBounds) {
        currentBounds = { ...currentBounds, ...opts.windowBounds };
      }
      if (tabs.length === 0) {
        tabs.push({
          targetId: `tab-${nextTabSeq++}`,
          type: "page",
          url: opts.initialUrl || "about:blank",
          title: "",
        });
      }
      return rt.status();
    },
    async close(reason) {
      calls.push({ op: "close", reason });
      running = false;
      appMode = false;
      return rt.status();
    },
    async getWindowBounds() {
      calls.push({ op: "getWindowBounds" });
      if (!running || tabs.length === 0) {
        throw new Error("No active browser window target found.");
      }
      return {
        windowId,
        targetId: tabs[0].targetId,
        bounds: { ...currentBounds },
      };
    },
    async setWindowBounds(bounds) {
      calls.push({ op: "setWindowBounds", bounds: { ...bounds } });
      if (!running || tabs.length === 0) {
        throw new Error("No active browser window target found.");
      }
      currentBounds = { ...currentBounds, ...bounds };
      if (!bounds.windowState && currentBounds.windowState !== "normal") {
        currentBounds.windowState = "normal";
      }
      return {
        windowId,
        targetId: tabs[0].targetId,
        bounds: { ...currentBounds },
      };
    },
    async setWindowState(state) {
      calls.push({ op: "setWindowState", state });
      if (!running || tabs.length === 0) {
        throw new Error("No active browser window target found.");
      }
      currentBounds = { ...currentBounds, windowState: state };
      return {
        windowId,
        targetId: tabs[0].targetId,
        bounds: { ...currentBounds },
      };
    },
    async sendCdp(method, params = {}, opts = {}) {
      calls.push({ op: "cdp", method, params, opts });
      if (!running) {
        throw new Error("Local browser runtime is not running.");
      }
      switch (method) {
        case "Target.setDiscoverTargets":
          return {};
        case "Target.getTargets":
          return { targetInfos: tabs.map((t) => ({ ...t })) };
        case "Target.createTarget": {
          const targetId = `tab-${nextTabSeq++}`;
          tabs.push({ targetId, type: "page", url: params.url || "about:blank", title: "" });
          history.set(targetId, {
            currentIndex: 0,
            entries: [{ id: 1, url: params.url || "about:blank" }],
          });
          return { targetId };
        }
        case "Target.activateTarget":
          return {};
        case "Target.closeTarget": {
          const idx = tabs.findIndex((t) => t.targetId === params.targetId);
          if (idx >= 0) tabs.splice(idx, 1);
          return { success: true };
        }
        case "Target.attachToTarget": {
          const sessionId = `sess-${nextSessionSeq++}`;
          sessionToTarget.set(sessionId, params.targetId);
          return { sessionId };
        }
        case "Page.enable":
          return {};
        case "Page.navigate": {
          const tid = sessionToTarget.get(opts.sessionId);
          const tab = tabs.find((t) => t.targetId === tid);
          if (tab) {
            tab.url = params.url;
            const h = history.get(tid) || { currentIndex: -1, entries: [] };
            const nextEntries = h.entries.slice(0, h.currentIndex + 1);
            nextEntries.push({ id: nextEntries.length + 1, url: params.url });
            history.set(tid, { currentIndex: nextEntries.length - 1, entries: nextEntries });
          }
          return { frameId: "frame-1" };
        }
        case "Page.getNavigationHistory": {
          const tid = sessionToTarget.get(opts.sessionId);
          const h = history.get(tid) || { currentIndex: 0, entries: [] };
          return { currentIndex: h.currentIndex, entries: h.entries.map((e) => ({ ...e })) };
        }
        case "Page.navigateToHistoryEntry": {
          const tid = sessionToTarget.get(opts.sessionId);
          const h = history.get(tid);
          if (h) {
            const idx = h.entries.findIndex((e) => e.id === params.entryId);
            if (idx >= 0) {
              h.currentIndex = idx;
              const tab = tabs.find((t) => t.targetId === tid);
              if (tab) tab.url = h.entries[idx].url;
            }
          }
          return {};
        }
        case "Page.reload":
          return {};
        default:
          return {};
      }
    },
    simulateUserClosedProcess(crashed = false) {
      running = false;
      return {
        running: false,
        state: crashed ? "crashed" : "stopped",
        appMode,
        error: crashed ? "Chrome exited unexpectedly (code=139, signal=null)." : "",
      };
    },
  };
  return rt;
}

test("normalizeOmniboxInput handles URLs, bare domains, localhost, searches, and blocks unsafe schemes", () => {
  assert.equal(normalizeOmniboxInput("https://github.com/ditto-assistant"), "https://github.com/ditto-assistant");
  assert.equal(normalizeOmniboxInput("about:blank"), "about:blank");
  assert.equal(normalizeOmniboxInput("github.com/ditto"), "https://github.com/ditto");
  assert.equal(normalizeOmniboxInput("example.com:8080?tab=1"), "https://example.com:8080/?tab=1");
  assert.equal(normalizeOmniboxInput("localhost:3000/app"), "http://localhost:3000/app");
  assert.equal(normalizeOmniboxInput("localhost:3000#top"), "http://localhost:3000/#top");
  assert.equal(normalizeOmniboxInput("127.0.0.1:8080"), "http://127.0.0.1:8080/");
  assert.equal(normalizeOmniboxInput("192.168.1.5:3000"), "http://192.168.1.5:3000/");
  assert.equal(
    normalizeOmniboxInput("10.0.0.42/admin?tab=1#top"),
    "http://10.0.0.42/admin?tab=1#top",
  );
  assert.equal(normalizeOmniboxInput("192.168.1.5"), "http://192.168.1.5/");
  assert.equal(
    normalizeOmniboxInput("https://192.168.1.5:8443/panel"),
    "https://192.168.1.5:8443/panel",
  );
  assert.equal(
    normalizeOmniboxInput("999.999.999.999"),
    "https://www.google.com/search?q=999.999.999.999",
  );
  assert.equal(
    normalizeOmniboxInput("solid js signals"),
    "https://www.google.com/search?q=solid%20js%20signals",
  );

  for (const bad of [
    "",
    "   ",
    "javascript:alert(1)",
    "chrome://settings",
    "chrome-extension://abcdefghijklmnopabcdefghijklmnop/panel.html",
    "file:///etc/passwd",
    "data:text/html,<script>alert(1)</script>",
  ]) {
    assert.throws(() => normalizeOmniboxInput(bad));
  }
});

test("computeDockedChromeBounds converts multi-display coordinates, scale factors, zoom, and clamps disconnected displays", () => {
  // Primary Retina display (scaleFactor 2) with CSS zoom 1.25.
  const retinaRes = computeDockedChromeBounds(
    { x: 100, y: 50, width: 1200, height: 800 },
    { x: 400, y: 64, width: 800, height: 736 },
    { id: 1, bounds: { x: 0, y: 0, width: 1728, height: 1117 }, workArea: { x: 0, y: 38, width: 1728, height: 1079 }, scaleFactor: 2 },
    { zoomFactor: 1.25, coordinateSpace: "dip" },
  );
  assert.equal(retinaRes.valid, true);
  assert.deepEqual(retinaRes.bounds, { left: 600, top: 130, width: 1000, height: 920 });
  assert.equal(retinaRes.scaleFactor, 2);
  assert.equal(retinaRes.displayId, 1);

  // Secondary display to the left with negative x coordinates and 1x scaleFactor.
  const leftMonitor = computeDockedChromeBounds(
    { x: -1600, y: 40, width: 1200, height: 900 },
    { x: 500, y: 72, width: 700, height: 828 },
    { id: 2, bounds: { x: -1920, y: 0, width: 1920, height: 1080 }, workArea: { x: -1920, y: 25, width: 1920, height: 1055 }, scaleFactor: 1 },
    { coordinateSpace: "dip" },
  );
  assert.equal(leftMonitor.valid, true);
  assert.deepEqual(leftMonitor.bounds, { left: -1100, top: 112, width: 700, height: 828 });
  assert.equal(leftMonitor.displayId, 2);

  // Physical coordinate space on a 1.5x fractional DPI external monitor offset at x=1920.
  const physicalRes = computeDockedChromeBounds(
    { x: 2020, y: 100, width: 1000, height: 700 },
    { x: 200, y: 80, width: 600, height: 500 },
    { id: 3, bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, workArea: { x: 1920, y: 0, width: 2560, height: 1400 }, scaleFactor: 1.5 },
    { coordinateSpace: "physical" },
  );
  assert.equal(physicalRes.valid, true);
  // DIP left = 2220 -> offset from display origin 1920 is 300 -> 1920 + 300 * 1.5 = 2370.
  // DIP top = 180 -> 0 + 180 * 1.5 = 270. width = 600 * 1.5 = 900. height = 500 * 1.5 = 750.
  assert.deepEqual(physicalRes.bounds, { left: 2370, top: 270, width: 900, height: 750 });

  // Disconnected display fallback: host rect completely outside fallback display bounds clamps into workArea.
  const clamped = computeDockedChromeBounds(
    { x: 4000, y: 300, width: 900, height: 700 },
    { x: 200, y: 60, width: 700, height: 640 },
    { id: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 25, width: 1440, height: 875 }, scaleFactor: 2 },
    { coordinateSpace: "dip" },
  );
  assert.equal(clamped.valid, true);
  assert.equal(clamped.bounds.left, 740); // 1440 - 700
  assert.equal(clamped.bounds.top, 260); // 900 - 640

  // Collapsed / tiny stage rect pauses sync instead of sending invalid <100 bounds.
  const tiny = computeDockedChromeBounds(
    { x: 100, y: 80, width: 1200, height: 800 },
    { x: 0, y: 0, width: 40, height: 600 },
  );
  assert.equal(tiny.valid, false);
  assert.equal(tiny.reason, "rect_too_small");
});

test("DockController persists 'Dock browser inside Ditto' default ON and supports undock fallback", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-dock-prefs-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const rt = createFakeRuntime();
  const win = createFakeHostWindow();
  const screen = createFakeScreen([
    { id: 1, bounds: { x: 0, y: 0, width: 1728, height: 1117 }, workArea: { x: 0, y: 38, width: 1728, height: 1079 }, scaleFactor: 2 },
  ]);

  const dock = new DockController({ runtime: rt, userDataDir: tmpDir, syncThrottleMs: 16 });
  t.after(() => dock.dispose());
  dock.attachHostWindow(win, screen);

  // Default ON when local browser is used.
  assert.equal(dock.getPreference().dockEnabled, true);
  assert.equal(dock.status().dockEnabled, true);

  await dock.dock({
    initialUrl: "https://example.com",
    contentRect: { x: 500, y: 72, width: 700, height: 728 },
  });
  assert.equal(dock.status().mode, "docked");
  assert.equal(dock.status().docked, true);
  assert.equal(rt.status().appMode, true);

  // Turning off the setting persists false and immediately undocks Chrome to standalone mode.
  await dock.setDockEnabled(false);
  assert.equal(dock.getPreference().dockEnabled, false);
  assert.equal(dock.status().mode, "undocked");
  assert.equal(rt.status().appMode, false);
  const undockRelaunch = rt.calls.find((c) => c.op === "relaunch" && c.opts.appMode === false);
  assert.ok(undockRelaunch);
  assert.equal(undockRelaunch.opts.windowBounds, undefined);
  assert.equal("windowBounds" in undockRelaunch.opts, true);

  // Reloading a fresh DockController reads persisted preference.
  const dockReloaded = new DockController({ runtime: rt, userDataDir: tmpDir });
  t.after(() => dockReloaded.dispose());
  assert.equal(dockReloaded.getPreference().dockEnabled, false);
});

test("DockController throttles rapid move/resize bursts and coalesces to final bounds", async (t) => {
  let fakeNow = 1000;
  let scheduled = [];
  const fakeSetTimeout = (fn, ms) => {
    const handle = { fn, at: fakeNow + ms, cancelled: false, unref() {} };
    scheduled.push(handle);
    return handle;
  };
  const fakeClearTimeout = (handle) => {
    if (handle) handle.cancelled = true;
  };
  const runTimers = async (advanceMs) => {
    fakeNow += advanceMs;
    const due = scheduled.filter((h) => !h.cancelled && h.at <= fakeNow);
    scheduled = scheduled.filter((h) => !h.cancelled && h.at > fakeNow);
    for (const h of due) {
      h.fn();
      await Promise.resolve();
    }
  };

  const rt = createFakeRuntime();
  const win = createFakeHostWindow({ x: 100, y: 100, width: 1200, height: 800 });
  const screen = createFakeScreen([
    { id: 1, bounds: { x: 0, y: 0, width: 2560, height: 1440 }, workArea: { x: 0, y: 25, width: 2560, height: 1415 }, scaleFactor: 2 },
  ]);
  const dock = new DockController({
    runtime: rt,
    syncThrottleMs: 50,
    now: () => fakeNow,
    setTimeoutFn: fakeSetTimeout,
    clearTimeoutFn: fakeClearTimeout,
  });
  t.after(() => dock.dispose());
  dock.attachHostWindow(win, screen);

  await dock.dock({ contentRect: { x: 500, y: 80, width: 700, height: 720 } });
  const initialSetCount = rt.calls.filter((c) => c.op === "setWindowBounds").length;
  assert.equal(initialSetCount, 1);

  // Advance past initial throttle window, then emit 20 rapid move events within 15ms.
  fakeNow += 100;
  for (let i = 1; i <= 20; i += 1) {
    win._contentBounds = { x: 100 + i * 10, y: 100 + i * 5, width: 1200, height: 800 };
    win.emit("move");
    fakeNow += 1;
  }
  await Promise.resolve();

  // Leading move fired immediately (1 call); the remaining 19 coalesced into 1 pending trailing timer.
  const midSetCalls = rt.calls.filter((c) => c.op === "setWindowBounds");
  assert.equal(midSetCalls.length, initialSetCount + 1);
  assert.equal(midSetCalls.at(-1).bounds.left, 610); // 110 + 500

  // Advancing past throttle window flushes the final coalesced position (i=20 -> x=300, y=200).
  await runTimers(60);
  await dock.flushSync();
  const finalSetCalls = rt.calls.filter((c) => c.op === "setWindowBounds");
  assert.equal(finalSetCalls.length, initialSetCount + 2);
  assert.deepEqual(finalSetCalls.at(-1).bounds, {
    left: 800, // 300 + 500
    top: 280, // 200 + 80
    width: 700,
    height: 720,
  });
});

test("DockController handles minimize/restore, fullscreen, multi-display switches, Space changes, and focus ordering", async (t) => {
  let fakeNow = 5000;
  const rt = createFakeRuntime();
  const win = createFakeHostWindow({ x: 100, y: 80, width: 1200, height: 800 });
  const screen = createFakeScreen([
    { id: "retina", bounds: { x: 0, y: 0, width: 1728, height: 1117 }, workArea: { x: 0, y: 38, width: 1728, height: 1079 }, scaleFactor: 2 },
    { id: "external", bounds: { x: -1920, y: 0, width: 1920, height: 1080 }, workArea: { x: -1920, y: 25, width: 1920, height: 1055 }, scaleFactor: 1 },
  ]);
  const raisedEvents = [];

  const dock = new DockController({
    runtime: rt,
    platform: "darwin",
    syncThrottleMs: 0,
    focusCooldownMs: 200,
    now: () => fakeNow,
    orderChromeWindow: async (info) => {
      raisedEvents.push(info);
    },
  });
  t.after(() => dock.dispose());
  dock.attachHostWindow(win, screen);

  await dock.dock({ contentRect: { x: 500, y: 72, width: 700, height: 728 } });
  assert.equal(dock.status().displayId, "retina");
  assert.equal(dock.status().scaleFactor, 2);

  // Minimize Ditto -> minimizes Chrome and suppresses move/resize sync while minimized.
  win._minimized = true;
  win.emit("minimize");
  await dock.flushSync();
  assert.equal(dock.status().hostMinimized, true);
  assert.ok(rt.calls.some((c) => c.op === "setWindowState" && c.state === "minimized"));

  const callsWhileMinimized = rt.calls.length;
  win._contentBounds = { x: 220, y: 120, width: 1200, height: 800 };
  win.emit("move");
  await dock.flushSync();
  assert.equal(rt.calls.length, callsWhileMinimized, "must not sync bounds while minimized");

  // Restore Ditto -> restores Chrome to normal state at updated bounds and orders Chrome front.
  fakeNow += 300;
  win._minimized = false;
  win.emit("restore");
  await dock.flushSync();
  assert.equal(dock.status().hostMinimized, false);
  const restoreCall = rt.calls.filter((c) => c.op === "setWindowBounds").at(-1);
  assert.deepEqual(restoreCall.bounds, {
    left: 720,
    top: 192,
    width: 700,
    height: 728,
    windowState: "normal",
  });
  assert.equal(raisedEvents.length, 1);

  // Focus ordering respects anti-ping-pong cooldown and input focus suppression.
  win.emit("focus");
  await Promise.resolve();
  assert.equal(raisedEvents.length, 1, "cooldown prevents rapid focus ping-pong");

  fakeNow += 300;
  dock.setInputFocusSuppressed(true);
  win.emit("focus");
  await Promise.resolve();
  assert.equal(raisedEvents.length, 1, "suppressed while user types in Ditto omnibox/composer");

  dock.setInputFocusSuppressed(false);
  win.emit("focus");
  await Promise.resolve();
  assert.equal(raisedEvents.length, 2);

  // Dragging Ditto onto secondary left monitor (negative x, 1x scaleFactor) updates display + scaleFactor.
  win._contentBounds = { x: -1500, y: 60, width: 1200, height: 800 };
  win.emit("moved");
  await dock.flushSync();
  assert.equal(dock.status().displayId, "external");
  assert.equal(dock.status().scaleFactor, 1);
  assert.deepEqual(dock.status().lastAppliedBounds, {
    left: -1000,
    top: 132,
    width: 700,
    height: 728,
    windowState: "normal",
  });

  // Display metrics change & macOS Space change force a resync.
  const beforeSpace = rt.calls.filter((c) => c.op === "setWindowBounds").length;
  dock.handleSpaceChange();
  await dock.flushSync();
  assert.equal(rt.calls.filter((c) => c.op === "setWindowBounds").length, beforeSpace + 1);

  // Fullscreen enter/leave tracks hostFullScreen and restores docked bounds on exit.
  win._fullScreen = true;
  win.emit("enter-full-screen");
  assert.equal(dock.status().hostFullScreen, true);
  fakeNow += 300;
  win._fullScreen = false;
  win.emit("leave-full-screen");
  await dock.flushSync();
  assert.equal(dock.status().hostFullScreen, false);
  assert.equal(raisedEvents.length, 3);
});

test("DockController transitions cleanly to closed_by_user when Chrome window or process is closed by user", async (t) => {
  let fakeNow = 9000;
  const rt = createFakeRuntime();
  const win = createFakeHostWindow();
  const statuses = [];

  let resolveClosedByUser;
  const closedByUserPromise = new Promise((resolve) => {
    resolveClosedByUser = resolve;
  });

  const dock = new DockController({
    runtime: rt,
    syncThrottleMs: 0,
    now: () => fakeNow,
    onChange: (st) => {
      statuses.push(st);
      if (st.mode === "closed_by_user") resolveClosedByUser(st);
    },
  });
  t.after(() => dock.dispose());
  dock.attachHostWindow(win);

  await dock.dock({ contentRect: { x: 400, y: 72, width: 700, height: 700 } });
  assert.equal(dock.status().mode, "docked");

  // Case 1: User closes the last Chrome window (Cmd+W on macOS) — process stays alive with 0 page targets.
  rt.tabs.length = 0;
  rt.emitCdp("Target.targetDestroyed", { targetId: "tab-1" });
  await closedByUserPromise;
  assert.equal(dock.status().mode, "closed_by_user");
  assert.equal(dock.status().docked, false);
  assert.equal(dock.status().userClosedAt, 9000);
  assert.deepEqual(dock.status().tabs, []);

  // Subsequent window moves must NOT call setWindowBounds or throw errors.
  const callsAfterClose = rt.calls.length;
  win._contentBounds = { x: 250, y: 120, width: 1200, height: 800 };
  win.emit("move");
  await dock.flushSync();
  assert.equal(rt.calls.length, callsAfterClose);

  // Case 2: Re-docking recovers cleanly, then user quits Chrome process completely.
  await dock.dock();
  assert.equal(dock.status().mode, "docked");
  fakeNow = 12_000;
  const exitedStatus = rt.simulateUserClosedProcess(false);
  dock.handleRuntimeStatusChange(exitedStatus);
  assert.equal(dock.status().mode, "closed_by_user");
  assert.equal(dock.status().userClosedAt, 12_000);
  assert.equal(statuses.at(-1).mode, "closed_by_user");
});

test("DockController wires tab strip and toolbar actions (new/activate/close tab, navigate, back/forward, reload) over CDP", async (t) => {
  const rt = createFakeRuntime();
  const win = createFakeHostWindow();
  const dock = new DockController({ runtime: rt, syncThrottleMs: 0 });
  t.after(() => dock.dispose());
  dock.attachHostWindow(win);

  await dock.dock({ contentRect: { x: 400, y: 72, width: 700, height: 700 } });
  assert.equal(dock.status().tabs.length, 1);
  assert.equal(dock.status().activeTargetId, "tab-1");
  assert.equal(dock.status().canGoBack, true);
  assert.equal(dock.status().canGoForward, false);

  // Go back -> URL moves to start.example.com, canGoBack=false, canGoForward=true.
  await dock.goBack();
  assert.equal(dock.status().tabs[0].url, "https://start.example.com/");
  assert.equal(dock.status().canGoBack, false);
  assert.equal(dock.status().canGoForward, true);

  // Go forward -> returns to example.com.
  await dock.goForward();
  assert.equal(dock.status().tabs[0].url, "https://example.com/");
  assert.equal(dock.status().canGoBack, true);
  assert.equal(dock.status().canGoForward, false);

  // Navigate via omnibox bare domain -> normalizes to https:// and updates history.
  await dock.navigate("heyditto.ai/docs");
  assert.equal(dock.status().tabs[0].url, "https://heyditto.ai/docs");

  // Reload dispatches Page.reload.
  await dock.reload();
  assert.ok(rt.calls.some((c) => c.op === "cdp" && c.method === "Page.reload"));

  // New tab + switch tab + close tab.
  await dock.newTab("https://news.ycombinator.com");
  assert.equal(dock.status().tabs.length, 2);
  assert.equal(dock.status().activeTargetId, "tab-2");

  await dock.activateTab("tab-1");
  assert.equal(dock.status().activeTargetId, "tab-1");

  await dock.closeTab("tab-2");
  assert.equal(dock.status().tabs.length, 1);
  assert.equal(dock.status().activeTargetId, "tab-1");

  // Unsafe URLs are rejected before touching CDP.
  await assert.rejects(() => dock.navigate("javascript:alert(1)"), /Only http\(s\)/);
  await assert.rejects(() => dock.newTab("chrome://settings"), /Only http\(s\)/);
});

test("DockController handles error transitions, paused automation, host window close, and win32 physical coords", async (t) => {
  const rt = createFakeRuntime();
  const win = createFakeHostWindow({ x: 100, y: 80, width: 1200, height: 800 });
  const screen = createFakeScreen([
    {
      id: "win-150",
      bounds: { x: 0, y: 0, width: 2560, height: 1440 },
      workArea: { x: 0, y: 0, width: 2560, height: 1400 },
      scaleFactor: 1.5,
    },
  ]);
  const statuses = [];
  const dock = new DockController({
    runtime: rt,
    platform: "win32",
    syncThrottleMs: 0,
    onChange: (st) => statuses.push(st),
  });
  t.after(() => dock.dispose());
  dock.attachHostWindow(win, screen);

  // Rejected initial URL sets error state instead of getting stuck in "docking".
  await assert.rejects(
    () => dock.dock({ initialUrl: "chrome://settings", contentRect: { x: 400, y: 72, width: 700, height: 700 } }),
    /Only http\(s\)/,
  );
  assert.equal(dock.status().mode, "error");
  assert.equal(statuses.at(-1).mode, "error");

  // Valid dock on win32 defaults to physical pixel conversion (1.5x scaleFactor).
  await dock.dock({ initialUrl: "https://example.com", contentRect: { x: 400, y: 80, width: 600, height: 500 } });
  assert.equal(dock.status().mode, "docked");
  assert.deepEqual(dock.status().lastAppliedBounds, {
    left: 750, // (100 + 400) * 1.5
    top: 240, // (80 + 80) * 1.5
    width: 900, // 600 * 1.5
    height: 750, // 500 * 1.5
    windowState: "normal",
  });

  // Pausing automation or transient "starting" status must not mark Chrome closed_by_user.
  dock.handleRuntimeStatusChange({
    running: false,
    state: "paused",
    automationPaused: true,
    appMode: true,
    error: "",
  });
  assert.equal(dock.status().mode, "docked");
  dock.handleRuntimeStatusChange({
    running: false,
    state: "starting",
    automationPaused: false,
    appMode: true,
    error: "",
  });
  assert.equal(dock.status().mode, "docked");

  // Undocking enters "undocking" during relaunch so host moves cannot race it.
  const origRelaunch = rt.relaunch;
  let observedModeDuringUndock = "";
  rt.relaunch = async () => {
    observedModeDuringUndock = dock.status().mode;
    win.emit("move");
    throw new Error("relaunch exploded");
  };
  await assert.rejects(() => dock.undock(), /relaunch exploded/);
  assert.equal(observedModeDuringUndock, "undocking");
  assert.equal(dock.status().mode, "error");
  assert.equal(dock.status().error, "relaunch exploded");
  rt.relaunch = origRelaunch;

  // Re-dock, then closing the host Electron window emits an idle status change.
  await dock.dock({ contentRect: { x: 400, y: 80, width: 600, height: 500 } });
  assert.equal(dock.status().mode, "docked");
  const countBeforeHostClose = statuses.length;
  win.emit("closed");
  assert.equal(dock.status().mode, "idle");
  assert.equal(statuses.length, countBeforeHostClose + 1);
  assert.equal(statuses.at(-1).mode, "idle");
});

test("DockController coalesces concurrent _ensureTabSession attaches and retries after attach failure", async (t) => {
  const rt = createFakeRuntime();
  const win = createFakeHostWindow();
  const dock = new DockController({ runtime: rt, syncThrottleMs: 0 });
  t.after(() => dock.dispose());
  dock.attachHostWindow(win);

  await dock.dock({ contentRect: { x: 400, y: 80, width: 600, height: 500 } });
  dock.tabSessions.clear();

  let attachCount = 0;
  let resolveFirstAttach;
  const origSendCdp = rt.sendCdp.bind(rt);
  rt.sendCdp = async (method, params = {}, opts = {}) => {
    if (method === "Target.attachToTarget") {
      attachCount += 1;
      if (attachCount === 1) {
        return new Promise((resolve) => {
          resolveFirstAttach = () => resolve({ sessionId: "shared-sess-1" });
        });
      }
      if (attachCount === 2) {
        throw new Error("transient attach error");
      }
      return { sessionId: "retry-sess-2" };
    }
    return origSendCdp(method, params, opts);
  };

  // Overlap two callers for the same targetId: only one Target.attachToTarget runs.
  const p1 = dock._ensureTabSession("tab-1");
  const p2 = dock._ensureTabSession("tab-1");
  assert.equal(attachCount, 1);
  resolveFirstAttach();
  const [s1, s2] = await Promise.all([p1, p2]);
  assert.equal(s1, "shared-sess-1");
  assert.equal(s2, "shared-sess-1");
  assert.equal(attachCount, 1);

  // Failed attach clears in-flight promise so a subsequent retry succeeds.
  dock.tabSessions.clear();
  await assert.rejects(() => dock._ensureTabSession("tab-1"), /transient attach error/);
  const s3 = await dock._ensureTabSession("tab-1");
  assert.equal(s3, "retry-sess-2");
  assert.equal(attachCount, 3);
});

test("DockController.dock waits for Chrome to create its first page target before reading window bounds (DITTO-3578)", async (t) => {
  let fakeNow = 1000;
  const fakeSetTimeout = (fn, ms) => {
    fakeNow += ms;
    queueMicrotask(fn);
    return { unref() {} };
  };

  // 1. First two getWindowBounds calls throw the missing-target error, third succeeds.
  const rt = createFakeRuntime();
  rt.readyTimeoutMs = 500;
  let attempts = 0;
  const origGetWindowBounds = rt.getWindowBounds.bind(rt);
  rt.getWindowBounds = async () => {
    attempts += 1;
    if (attempts <= 2) {
      throw new Error("No active browser window target found.");
    }
    return origGetWindowBounds();
  };

  const win = createFakeHostWindow();
  const dock = new DockController({
    runtime: rt,
    syncThrottleMs: 0,
    now: () => fakeNow,
    setTimeoutFn: fakeSetTimeout,
    clearTimeoutFn: () => {},
  });
  t.after(() => dock.dispose());
  dock.attachHostWindow(win);

  const status = await dock.dock({ contentRect: { x: 400, y: 80, width: 600, height: 500 } });
  assert.equal(status.mode, "docked");
  assert.equal(status.docked, true);
  assert.equal(attempts, 3);

  // 2. Non-target errors propagate immediately without retrying.
  let otherAttempts = 0;
  rt.getWindowBounds = async () => {
    otherAttempts += 1;
    throw new Error("CDP transport disconnected");
  };
  await assert.rejects(
    () => dock.dock({ contentRect: { x: 400, y: 80, width: 600, height: 500 } }),
    /CDP transport disconnected/,
  );
  assert.equal(otherAttempts, 1);
  assert.equal(dock.status().mode, "error");

  // 3. Persistent missing-target error fails once readyTimeoutMs expires.
  let timeoutAttempts = 0;
  rt.readyTimeoutMs = 250;
  rt.getWindowBounds = async () => {
    timeoutAttempts += 1;
    throw new Error("No active browser window target found.");
  };
  await assert.rejects(
    () => dock.dock({ contentRect: { x: 400, y: 80, width: 600, height: 500 } }),
    /No active browser window target found/,
  );
  assert.ok(timeoutAttempts >= 3, `expected retries before deadline, got ${timeoutAttempts}`);
  assert.equal(dock.status().mode, "error");
});
