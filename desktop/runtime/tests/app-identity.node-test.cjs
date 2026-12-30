const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ComputerService } = require("../src/computer-service.cjs");

const READS = new Set(["list_apps", "list_windows", "get_window_state"]);
const TOOLS = [...READS, "click", "press_key", "bring_to_front", "launch_app"];
const box = (x) => ({ x, y: 0, width: 100, height: 100 });
// The engine's shapes: windows carry a localized name and no bundle ID, and apps
// outside the Dock are missing from the app list. Written here front to back.
const WINDOWS = [
  { pid: 9, window_id: 90, app_name: "Hidden", bounds: box(0), is_on_screen: false },
  { pid: 9, window_id: 91, app_name: "Hidden", bounds: box(200), is_on_screen: false },
  { pid: 9, window_id: 92, app_name: "Hidden", bounds: box(400), is_on_screen: false },
  { pid: 7, window_id: 70, app_name: "Systemeinstellungen", bounds: box(0) },
  { pid: 8, window_id: 80, app_name: "Notizen", bounds: box(0) },
  { pid: 8, window_id: 81, app_name: "Notizen", bounds: box(200) },
  { pid: 6, window_id: 60, app_name: "Kalender", bounds: box(400) },
  { pid: 5, window_id: 50, app_name: "Menu Extra", bounds: box(600) },
  { pid: 4, window_id: 40, app_name: "Unknown", bounds: box(800) },
].map((window) => ({ is_on_screen: true, on_current_space: null, ...window }));
const app = (pid, name, bundle_id, file) => ({ pid, name, bundle_id, launch_path: `/Applications/${file}.app` });
const APPS = [
  app(7, "Systemeinstellungen", "com.apple.systempreferences", "System Settings"),
  app(8, "Notizen", "com.apple.Notes", "Notes"),
  app(6, "Kalender", "com.apple.iCal", "Calendar"),
  app(0, "Passwörter", "com.apple.Passwords", "Passwords"),
];

async function open(t, options = {}) {
  const { windows, apps } = { windows: WINDOWS, apps: APPS, ...options };
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "app-identity-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const service = new ComputerService({
    dataDir,
    monitor: () => () => {},
    bundleIdForPid: async (pid) => (pid === 5 ? "com.example.menu" : ""),
    namesForBundleId: async (id) =>
      ({
        "com.example.unlisted": ["/Library/Tools/Unlisted.app", "Nicht gelistet"],
        "com.example.menu": ["/Library/Tools/Menu Tool.app"],
      })[id] ?? [],
  });
  const sent = [];
  // As in the engine, z_index gives the order rather than the list itself, and
  // panels above normal windows are listed only for a named process.
  const listWindows = ({ on_screen_only, pid }) => ({
    windows: windows
      .map((window, i) => ({ ...window, z_index: windows.length - i }))
      .filter((window) => (pid === undefined ? !window.layer : window.pid === pid))
      .filter((window) => !on_screen_only || window.is_on_screen)
      .reverse(),
  });
  const structured = {
    list_apps: { apps },
  };
  service.catalog = TOOLS.map((name) => ({
    name: `computer_${name}`,
    annotations: { readOnlyHint: READS.has(name) },
  }));
  service.request = async ({ method, name, args }) => {
    if (method === "session_begin")
      return { socket: Object.assign(new EventEmitter(), { destroy() {} }) };
    if (name === "list_windows") structured[name] = listWindows(args);
    if (name === "list_apps" && !apps) return { isError: true, content: [] };
    if (!structured[name]) sent.push({ name, args });
    return { content: [], structuredContent: structured[name] };
  };
  // Undefined stands for an engine that has no app list tool.
  if (!apps) {
    structured.list_apps = undefined;
    if (apps === undefined)
      service.catalog = service.catalog.filter((tool) => tool.name !== "computer_list_apps");
  }
  service.enabled = true;
  const session = await service.createSession();
  t.after(() => session.close());
  // A call is allowed when it reaches the engine.
  const allowed = async (tool, args) => {
    const before = sent.length;
    const result = await session.call(`computer_${tool}`, args, true);
    if (sent.length === before) assert.equal(result.structuredContent?.code, "denied_locally");
    return sent.length > before;
  };
  // The window under a point, as the pointing ring checks it.
  const pointAllowed = async (x) => {
    const args = { x, y: 50 };
    const target = await service.resolveTrustedTarget(args, session.id, "computer_highlight");
    const options = { requireVerifiedTarget: true };
    return service.localPolicy.evaluate("computer_highlight", args, target, options).allowed;
  };
  return { service, session, sent, allowed, pointAllowed };
}

const routes = {
  pid: (pid) => ["press_key", { pid, key: "a" }],
  window: (_pid, window_id) => ["click", { window_id, x: 1, y: 1 }],
  "pid and window": (pid, window_id) => ["click", { pid, window_id, x: 1, y: 1 }],
  "bring to front": (pid) => ["bring_to_front", { pid }],
  "window read": (pid, window_id) => ["get_window_state", { pid, window_id }],
};
for (const [route, call] of Object.entries(routes))
  test(`apps are matched by bundle ID: ${route}`, async (t) => {
    const { service, allowed } = await open(t);
    assert.equal(await allowed(...call(7, 70)), false, "built-in list");
    assert.equal(await allowed(...call(8, 80)), true, "ordinary app");
    assert.equal(await allowed(...call(5, 50)), true, "app outside the app list");
    assert.equal(await allowed(...call(4, 40)), false, "no bundle ID");
    // The person's own list works with a bundle ID, a shown name or a file name.
    for (const entry of ["com.apple.iCal", "Kalender", "Calendar"]) {
      service.localPolicy.setDeniedApps([entry]);
      assert.equal(await allowed(...call(6, 60)), false, entry);
    }
    for (const entry of ["com.example.menu", "Menu Extra", "Menu Tool"]) {
      service.localPolicy.setDeniedApps([entry]);
      assert.equal(await allowed(...call(5, 50)), false, entry);
    }
    service.localPolicy.setDeniedApps([]);
    assert.equal(await allowed(...call(6, 60)), true, "entry removed");
  });

test("apps are matched by bundle ID: launch", async (t) => {
  const { service, allowed } = await open(t);
  const launch = (args) => allowed("launch_app", args);
  for (const name of ["System Settings", "Systemeinstellungen", "Passwords", "passwords.app", "Passwörter", "com.apple.Passwords"])
    assert.equal(await launch({ name }), false, name);
  assert.equal(await launch({ bundle_id: "com.apple.Passwords" }), false);
  assert.equal(await launch({ name: "Notes" }), true);
  assert.equal(await launch({ bundle_id: "com.apple.Notes" }), true);
  assert.equal(await launch({ bundle_id: "com.example.unlisted" }), true);
  assert.equal(await launch({ name: "Not Listed" }), false);
  assert.equal(await launch({ name: "/Applications/Notes.app" }), true, "path");
  assert.equal(await launch({ name: "/Applications/Passwords.app" }), false, "protected path");
  assert.equal(await launch({ name: "/Elsewhere/Notes.app" }), false, "unlisted path");
  assert.equal(await launch({ name: "../Applications/Notes" }), false);
  for (const entry of ["com.apple.iCal", "Kalender", "Calendar"]) {
    service.localPolicy.setDeniedApps([entry]);
    for (const args of [{ name: "Calendar" }, { bundle_id: "com.apple.iCal" }])
      assert.equal(await launch(args), false, `${entry} ${JSON.stringify(args)}`);
  }
});

for (const [state, apps] of [["fails", null], ["is missing", undefined]])
  test(`an app is not opened when the app list ${state}`, async (t) => {
    const { service, allowed } = await open(t, { apps });
    service.localPolicy.setDeniedApps(["Kalender"]);
    assert.equal(await allowed("launch_app", { bundle_id: "com.apple.iCal" }), false);
    assert.equal(await allowed("launch_app", { bundle_id: "com.example.unlisted" }), false);
    assert.equal(await allowed("launch_app", { name: "Notes" }), false);
  });

test("an app outside the app list is matched by the names macOS has for it", async (t) => {
  const { service, allowed } = await open(t);
  const launch = (bundle_id) => allowed("launch_app", { bundle_id });
  assert.equal(await launch("com.example.unlisted"), true);
  assert.equal(await launch("com.example.unknown"), false, "macOS does not know it");
  for (const entry of ["com.example.unlisted", "Unlisted", "Nicht gelistet"]) {
    service.localPolicy.setDeniedApps([entry]);
    assert.equal(await launch("com.example.unlisted"), false, entry);
  }
});

test("a window must belong to the named process", async (t) => {
  const { allowed } = await open(t);
  assert.equal(await allowed("get_window_state", { pid: 8, window_id: 70 }), false);
  assert.equal(await allowed("click", { pid: 8, window_id: 70, x: 1, y: 1 }), false);
  assert.equal(await allowed("click", { pid: 7, window_id: 80, x: 1, y: 1 }), false);
  assert.equal(await allowed("click", { pid: 8, window_id: 12345, x: 1, y: 1 }), false);
});

test("a point is matched to the top visible window", async (t) => {
  const { pointAllowed } = await open(t);
  assert.equal(await pointAllowed(50), false, "built-in list");
  assert.equal(await pointAllowed(250), true, "ordinary app");
  assert.equal(await pointAllowed(425), true, "ordinary app under a hidden window");
  assert.equal(await pointAllowed(850), false, "no bundle ID");
  assert.equal(await pointAllowed(950), false, "no window");
});

test("a desktop click never reaches the engine", async (t) => {
  const { session, sent } = await open(t);
  for (const x of [50, 250, 850, 950]) {
    const result = await session.call("computer_click", { x, y: 50, scope: "desktop" }, true);
    assert.equal(result.isError, true);
  }
  assert.equal(sent.length, 0);
});

test("a panel is matched through its process", async (t) => {
  const panel = { layer: 101, app_name: "Panel", bounds: box(0), is_on_screen: true };
  const { allowed } = await open(t, {
    windows: [...WINDOWS, { ...panel, pid: 8, window_id: 82 }, { ...panel, pid: 7, window_id: 72 }],
  });
  assert.equal(await allowed("click", { pid: 8, window_id: 82, x: 1, y: 1 }), true);
  assert.equal(await allowed("click", { pid: 7, window_id: 72, x: 1, y: 1 }), false);
  assert.equal(await allowed("click", { pid: 8, window_id: 72, x: 1, y: 1 }), false);
});

test("a long window list keeps the front windows", async (t) => {
  const back = Array.from({ length: 400 }, (_, i) => ({
    pid: 8, window_id: 1000 + i, app_name: "Notizen", bounds: box(0), is_on_screen: true,
  }));
  const { allowed, pointAllowed } = await open(t, { windows: [...WINDOWS, ...back] });
  assert.equal(await pointAllowed(50), false);
  assert.equal(await allowed("click", { pid: 8, window_id: 80, x: 1, y: 1 }), true);
});
