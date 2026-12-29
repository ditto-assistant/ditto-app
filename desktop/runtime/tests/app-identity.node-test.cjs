const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ComputerService } = require("../src/computer-service.cjs");

const READS = new Set(["list_apps", "list_windows", "get_window_state", "zoom", "get_desktop_state"]);
const TOOLS = [...READS, "click", "press_key", "bring_to_front", "launch_app"];
const box = (x) => ({ x, y: 0, width: 100, height: 100 });
// The engine's shapes: windows carry a localized name and no bundle ID, are
// listed front to back, and apps outside the Dock are missing from the app list.
const WINDOWS = [
  { pid: 9, window_id: 90, app_name: "Hidden", bounds: box(0), z_index: 9, is_on_screen: false },
  { pid: 9, window_id: 91, app_name: "Hidden", bounds: box(200), z_index: 9, on_current_space: false },
  { pid: 9, window_id: 92, app_name: "Hidden", bounds: box(400), z_index: 9, is_on_screen: false },
  { pid: 7, window_id: 70, app_name: "Systemeinstellungen", bounds: box(0), z_index: 8 },
  { pid: 8, window_id: 80, app_name: "Notizen", bounds: box(0), z_index: 7 },
  { pid: 8, window_id: 81, app_name: "Notizen", bounds: box(200), z_index: 6 },
  { pid: 6, window_id: 60, app_name: "Kalender", bounds: box(400), z_index: 5 },
  { pid: 5, window_id: 50, app_name: "Menu Extra", bounds: box(600), z_index: 4 },
  { pid: 4, window_id: 40, app_name: "Unknown", bounds: box(800), z_index: 3 },
].map((window) => ({ is_on_screen: true, on_current_space: null, ...window }));
const app = (pid, name, bundle_id, file) => ({ pid, name, bundle_id, launch_path: `/Applications/${file}.app` });
const APPS = [
  app(7, "Systemeinstellungen", "com.apple.systempreferences", "System Settings"),
  app(8, "Notizen", "com.apple.Notes", "Notes"),
  app(6, "Kalender", "com.apple.iCal", "Calendar"),
  app(0, "Passwörter", "com.apple.Passwords", "Passwords"),
];

async function open(t, { ratio = 1, windows = WINDOWS, apps = APPS } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "app-identity-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const service = new ComputerService({
    dataDir,
    monitor: () => () => {},
    bundleIdForPid: async (pid) => (pid === 5 ? "com.example.menu" : ""),
  });
  const sent = [];
  const structured = {
    list_windows: { windows },
    list_apps: { apps },
    get_desktop_state: { screenshot_width: 1000 * ratio, screen_width: 1000 },
  };
  service.catalog = TOOLS.map((name) => ({
    name: `computer_${name}`,
    annotations: { readOnlyHint: READS.has(name) },
  }));
  service.request = async ({ method, name, args }) => {
    if (method === "session_begin")
      return { socket: Object.assign(new EventEmitter(), { destroy() {} }) };
    if (!structured[name]) sent.push({ name, args });
    return { content: [], structuredContent: structured[name] };
  };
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
  return { service, allowed };
}

const routes = {
  pid: (pid) => ["press_key", { pid, key: "a" }],
  window: (_pid, window_id) => ["click", { window_id, x: 1, y: 1 }],
  "pid and window": (pid, window_id) => ["click", { pid, window_id, x: 1, y: 1 }],
  "bring to front": (pid) => ["bring_to_front", { pid }],
  "window read": (pid, window_id) => ["get_window_state", { pid, window_id }],
  zoom: (_pid, window_id) => ["zoom", { window_id, x1: 0, y1: 0, x2: 9, y2: 9 }],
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
  assert.equal(await launch({ name: "../Applications/Notes" }), false);
  for (const entry of ["com.apple.iCal", "Kalender", "Calendar"]) {
    service.localPolicy.setDeniedApps([entry]);
    for (const args of [{ name: "Calendar" }, { bundle_id: "com.apple.iCal" }])
      assert.equal(await launch(args), false, `${entry} ${JSON.stringify(args)}`);
  }
});

test("a window must belong to the named process", async (t) => {
  const { allowed } = await open(t);
  assert.equal(await allowed("get_window_state", { pid: 8, window_id: 70 }), false);
  assert.equal(await allowed("click", { pid: 8, window_id: 70, x: 1, y: 1 }), false);
  assert.equal(await allowed("click", { pid: 7, window_id: 80, x: 1, y: 1 }), false);
  assert.equal(await allowed("click", { pid: 8, window_id: 12345, x: 1, y: 1 }), false);
});

for (const ratio of [1, 2])
  test(`a desktop point is matched to the top visible window at ${ratio}x`, async (t) => {
    const { allowed } = await open(t, { ratio });
    const click = (x) => allowed("click", { x: x * ratio, y: 50 * ratio, scope: "desktop" });
    assert.equal(await click(50), false, "built-in list");
    assert.equal(await click(250), true, "ordinary app");
    assert.equal(await click(425), true, "ordinary app under a hidden window");
    assert.equal(await click(850), false, "no bundle ID");
    assert.equal(await click(950), false, "no window");
  });

test("a desktop point needs a known display scale", async (t) => {
  const { allowed } = await open(t, { ratio: 0 });
  assert.equal(await allowed("click", { x: 250, y: 50, scope: "desktop" }), false);
});

test("a long window list keeps the front windows", async (t) => {
  const back = Array.from({ length: 400 }, (_, i) => ({
    pid: 8, window_id: 1000 + i, app_name: "Notizen", bounds: box(0), z_index: 0, is_on_screen: true,
  }));
  const { allowed } = await open(t, { windows: [...WINDOWS, ...back] });
  assert.equal(await allowed("click", { x: 50, y: 50, scope: "desktop" }), false);
  assert.equal(await allowed("click", { pid: 8, window_id: 80, x: 1, y: 1 }), true);
});
