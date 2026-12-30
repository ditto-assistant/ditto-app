const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { ComputerService } = require("../src/computer-service.cjs");

async function fixture(
  t,
  permissions = true,
  onCall = (_request, result) => result,
) {
  const requests = [];
  const connections = new Set();
  let config;
  let server;
  const terminated = [];
  const lease = { taken: 0, released: 0 };
  // Never the person's own Ditto data, which is the default.
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "computer-service-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const service = new ComputerService({
    dataDir,
    // Fixture sessions must never launch the Mac input watcher.
    monitor: () => () => {},
    install: async () => {
      let held = true;
      ++lease.taken;
      return {
        app: "/fixture/user-data/computer-use/current/Ditto Computer Use.app",
        release() {
          if (held) ++lease.released;
          held = false;
        },
      };
    },
    resolveTarget: ({ pid }) =>
      pid === 42
        ? { appName: "Calculator", appBundleId: "com.apple.calculator" }
        : null,
    terminate: (pid) => {
      terminated.push(pid);
      for (const socket of connections) socket.destroy();
    },
    launch: async (input) => {
      config = input;
      server = net.createServer((socket) => {
        connections.add(socket);
        socket.on("close", () => connections.delete(socket));
        socket.setEncoding("utf8");
        let buffer = "";
        socket.on("data", async (chunk) => {
          buffer += chunk;
          if (!buffer.includes("\n")) return;
          const envelope = JSON.parse(buffer.split("\n")[0]);
          assert.equal(envelope.auth_token, input.environment.DITTO_CU_TOOL_TOKEN);
          const request = envelope.request;
          requests.push(request);
          let result = {};
          if (request.method === "list")
            result = {
              tools: ["click", "get_window_state", "press_key", "set_config", "kill_app"].map(
                (name) => ({
                  name,
                  inputSchema: { type: "object", properties: {} },
                  description: name,
                  annotations: { readOnlyHint: name === "get_window_state" },
                }),
              ),
            };
          if (request.method === "permissions_status") {
            assert.equal(envelope.host_auth_token, input.environment.DITTO_CU_HOST_TOKEN);
            result = { accessibility: permissions, screen_recording: permissions };
          }
          if (request.method === "call")
            result = {
              content: [{ type: "image", mimeType: "image/png", data: "fixture-image" }],
              structuredContent: { windows: [{ pid: 42, window_id: 791, title: "Calculator" }] },
              isError: false,
            };
          if (request.method === "call" && request.name === "click")
            result = {
              content: [{ type: "text", text: "Stale element: inspect the window again." }],
              isError: true,
            };
          if (request.method === "call" && request.name === "press_key")
            result = {
              content: [{ type: "text", text: "Key sent; inspect the display to verify." }],
              structuredContent: { effect: "unverifiable" },
            };
          if (request.method === "call") result = await onCall(request, result);
          socket.write(JSON.stringify({ ok: true, result }) + "\n");
        });
      });
      server.listen(input.arguments[input.arguments.indexOf("--socket") + 1]);
      await once(server, "listening");
      return 12345;
    },
  });
  t.after(async () => {
    await service.stop();
    if (server) await new Promise((resolve) => server.close(resolve));
  });
  return { service, requests, terminated, lease, config: () => config };
}

test("setup runs independently with private authentication and cannot enable missing permissions", async (t) => {
  const f = await fixture(t, false);
  await assert.rejects(f.service.createSession(), /Enable Computer Use/);
  assert.equal(f.config(), undefined);
  await f.service.prepare();
  assert.equal(f.config().app, "/fixture/user-data/computer-use/current/Ditto Computer Use.app");
  assert.equal(f.service.paths.app, f.config().app);
  assert.deepEqual(Object.keys(f.config().environment).sort(), [
    "DITTO_CU_HOST_TOKEN",
    "DITTO_CU_TOOL_TOKEN",
  ]);
  assert.notEqual(
    f.config().environment.DITTO_CU_HOST_TOKEN,
    f.config().environment.DITTO_CU_TOOL_TOKEN,
  );
  await assert.rejects(f.service.enable(), /Allow Accessibility and Screen Recording/);
  assert.equal(f.service.enabled, false);
  assert.equal(
    f.requests.some((request) => request.method === "call"),
    false,
  );
});

test("MCP retains images, binds actions to a session, and revokes queued access on Stop", async (t) => {
  const f = await fixture(t);
  await f.service.enable();
  const session = await f.service.mcpSession();
  const rpc = (method, params, token = session.token) =>
    fetch(session.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
  assert.equal((await rpc("tools/list", {}, "wrong")).status, 403);
  const catalog = await (await rpc("tools/list")).json();
  assert.deepEqual(
    catalog.result.tools.map((tool) => tool.name),
    [
      "computer_get_window_state",
      "computer_click",
      "computer_double_click",
      "computer_right_click",
      "computer_press_key",
      "computer_hotkey",
    ],
  );
  const result = await (
    await rpc("tools/call", {
      name: "computer_get_window_state",
      arguments: { session: "spoofed" },
    })
  ).json();
  assert.deepEqual(result.result.content, [
    { type: "image", mimeType: "image/png", data: "fixture-image" },
  ]);
  const call = f.requests.find((request) => request.name === "get_window_state");
  assert.equal(call.args.session, session.id);
  await assert.rejects(session.call("computer_set_config", {}), /Unsupported/);
  const first = session.call("computer_click", {});
  const queued = session.call("computer_click", {});
  // Both calls are queued in microtasks. Stop invalidates them synchronously.
  const stopped = f.service.stop();
  await assert.rejects(first, /session has ended/);
  await assert.rejects(queued, /session has ended/);
  await stopped;
  assert.deepEqual(f.terminated, [12345]);
  assert.equal(f.service.sessions.size, 0);
  assert.equal(f.requests.filter((request) => request.name === "get_window_state").length, 1);
});

test("unverified input cannot be retried with another delivery mode until its target is inspected", async (t) => {
  const f = await fixture(t);
  await f.service.enable();
  const session = await f.service.createSession();
  const args = { pid: 42, window_id: 791, key: "1" };
  const observationRequired = (result) => {
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Inspect this app/);
  };
  await session.call("computer_press_key", { ...args, delivery_mode: "background" });
  observationRequired(
    await session.call("computer_press_key", {
      delivery_mode: "foreground",
      key: "1",
      window_id: 791,
      pid: 42,
    }),
  );
  assert.equal(f.requests.filter((request) => request.name === "press_key").length, 1);
  observationRequired(await session.call("computer_press_key", { ...args, key: "2" }));
  await session.call("computer_get_window_state", { pid: 42, window_id: 999 });
  observationRequired(await session.call("computer_press_key", args));
  await session.call("computer_get_window_state", { pid: 42, window_id: 791 });
  await session.call("computer_press_key", { ...args, delivery_mode: "foreground" });
  assert.equal(f.requests.filter((request) => request.name === "press_key").length, 2);
});

test("the actual Ditto Code extension consumes the authenticated MCP catalog and image results", async (t) => {
  const f = await fixture(t);
  await f.service.enable();
  const session = await f.service.mcpSession();
  const previous = {
    url: process.env.DITTO_COMPUTER_MCP_URL,
    token: process.env.DITTO_COMPUTER_MCP_TOKEN,
  };
  process.env.DITTO_COMPUTER_MCP_URL = session.url;
  process.env.DITTO_COMPUTER_MCP_TOKEN = session.token;
  t.after(() => {
    session.close();
    for (const [key, value] of [
      ["DITTO_COMPUTER_MCP_URL", previous.url],
      ["DITTO_COMPUTER_MCP_TOKEN", previous.token],
    ]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const { default: extension } = await import("../src/pi-computer-extension.mjs");
  const tools = [];
  await extension({ registerTool: (tool) => tools.push(tool) });
  const inspect = tools.find((tool) => tool.name === "computer_get_window_state");
  assert.ok(inspect);
  const result = await inspect.execute("fixture-call", {});
  assert.equal(result.content[0].type, "image");
  assert.equal(result.content[0].data, "fixture-image");
  const grounding = result.content.find((part) => part.type === "text");
  assert.deepEqual(JSON.parse(grounding.text), {
    windows: [{ pid: 42, window_id: 791, title: "Calculator" }],
  });
  await assert.rejects(
    tools.find((tool) => tool.name === "computer_click").execute("stale-click", {}),
    /Stale element: inspect the window again/,
  );
});

test("interleaved local and cloud snapshots cannot dispatch another session's element index", async (t) => {
  let snapshotStarted;
  let releaseSnapshot;
  const started = new Promise((resolve) => {
    snapshotStarted = resolve;
  });
  const released = new Promise((resolve) => {
    releaseSnapshot = resolve;
  });
  let snapshots = 0;
  const clicked = [];
  const f = await fixture(t, true, async (request, result) => {
    if (request.name === "get_window_state") {
      snapshots++;
      if (snapshots === 2) {
        snapshotStarted();
        await released;
      }
      return {
        ...result,
        structuredContent: {
          elements: [{ element_index: 1, element_token: `snapshot-${snapshots}:1` }],
        },
      };
    }
    if (request.name === "click") {
      clicked.push({ snapshot: snapshots, session: request.args.session });
      return { content: [{ type: "text", text: "Clicked" }] };
    }
    return result;
  });
  await f.service.enable();
  const local = await f.service.createSession();
  const cloud = await f.service.createSession();
  const target = { pid: 42, window_id: 791 };
  const stale = (result) => {
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Stale element observation/);
  };
  stale(await local.call("computer_click", { ...target, element_index: 1 }));
  await local.call("computer_get_window_state", target);
  const cloudSnapshot = cloud.call("computer_get_window_state", target);
  await started;
  const oldIndex = local.call("computer_click", { ...target, element_index: 1 });
  releaseSnapshot();
  await cloudSnapshot;
  stale(await oldIndex);
  stale(await local.call("computer_click", { ...target, element_token: "snapshot-1:1" }));
  stale(await local.call("computer_click", { ...target, element_token: "snapshot-2:1" }));
  assert.deepEqual(clicked, []);
  await cloud.call("computer_click", { pid: 42, element_token: "snapshot-2:1" });
  assert.deepEqual(clicked, [{ snapshot: 2, session: cloud.id }]);
  stale(await cloud.call("computer_click", { ...target, element_index: 1 }));
  await local.call("computer_get_window_state", target);
  await local.call("computer_click", { ...target, element_index: 1 });
  assert.deepEqual(clicked[1], { snapshot: 3, session: local.id });
});

test("an element index becomes the token of this session's latest snapshot", async (t) => {
  // By default the engine reports only a snapshot id; its rows are text.
  const f = await fixture(t, true, (request, result) =>
    request.name === "get_window_state"
      ? { ...result, structuredContent: { pid: 42, window_id: 791, snapshot_id: "s00000009" } }
      : { content: [], structuredContent: { effect: "confirmed" } },
  );
  await f.service.enable();
  const session = await f.service.createSession();
  const target = { pid: 42, window_id: 791 };
  await session.call("computer_get_window_state", target);
  const result = await session.call("computer_click", { ...target, element_index: 3 });
  assert.equal(result.structuredContent.verified, true);
  assert.deepEqual(f.requests.find((request) => request.name === "click").args, {
    delivery_mode: "background",
    pid: 42,
    element_token: "s00000009:3",
    session: session.id,
  });
  const other = await session.call("computer_click", { element_token: "s00000008:3" });
  assert.match(other.content[0].text, /Stale element observation/);
});

test("a session cannot send input that would move the real mouse pointer", async (t) => {
  const f = await fixture(t);
  await f.service.enable();
  const session = await f.service.createSession();
  const target = { pid: 42, window_id: 791, x: 5, y: 5 };
  for (const extra of [{ delivery_mode: "foreground" }, { scope: "desktop" }]) {
    const result = await session.call("computer_click", { ...target, ...extra });
    assert.equal(result.structuredContent.code, "real_pointer_protected");
    await session.call("computer_get_window_state", target);
  }
  assert.equal(f.requests.some((request) => request.name === "click"), false);
});

test("a retired tool answers with what to use instead", async (t) => {
  const f = await fixture(t);
  await f.service.enable();
  const session = await f.service.createSession();
  for (const [name, args, advice] of [
    ["computer_zoom", { window_id: 791, x1: 0, y1: 0, x2: 9, y2: 9 }, /max_image_dimension 0/],
    ["computer_page", { action: "get_text" }, /computer_get_window_state/],
    ["computer_click", { pid: 42, x: 1, y: 1, from_zoom: true }, /without from_zoom/],
  ]) {
    const result = await session.call(name, args);
    assert.equal(result.structuredContent.code, "tool_retired");
    assert.match(result.content[0].text, advice);
  }
  assert.equal(f.requests.some((request) => request.method === "call"), false);
  await assert.rejects(session.call("computer_unknown", {}), /Unsupported/);
});

test("failed replacement snapshots and closed sessions do not leave usable element observations", async (t) => {
  let failSnapshot = false;
  const f = await fixture(t, true, (request, result) =>
    request.name === "get_window_state" && failSnapshot ? { ...result, isError: true } : result,
  );
  await f.service.enable();
  const local = await f.service.createSession();
  const cloud = await f.service.createSession();
  const target = { pid: 42, window_id: 791 };
  await local.call("computer_get_window_state", target);
  failSnapshot = true;
  await cloud.call("computer_get_window_state", target);
  assert.equal((await local.call("computer_click", { ...target, element_index: 1 })).isError, true);
  assert.equal(f.requests.filter((request) => request.name === "click").length, 0);
  failSnapshot = false;
  await local.call("computer_get_window_state", target);
  local.close();
  assert.equal((await cloud.call("computer_click", { ...target, element_index: 1 })).isError, true);
  assert.equal(f.requests.filter((request) => request.name === "click").length, 0);
});

test("PID-, window-, and coordinate-targeted actions enforce local denied-app policy and fail closed on unverified PIDs", async (t) => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-cs-policy-"));
  const requests = [];
  const connections = new Set();
  let server;
  const service = new ComputerService({
    monitor: () => () => {},
    dataDir,
    install: async () => ({
      app: "/fixture/user-data/computer-use/current/Ditto Computer Use.app",
      release() {},
    }),
    terminate: () => {
      for (const socket of connections) socket.destroy();
    },
    launch: async (input) => {
      server = net.createServer((socket) => {
        connections.add(socket);
        socket.on("close", () => connections.delete(socket));
        socket.setEncoding("utf8");
        let buffer = "";
        socket.on("data", (chunk) => {
          buffer += chunk;
          if (!buffer.includes("\n")) return;
          const envelope = JSON.parse(buffer.split("\n")[0]);
          const request = envelope.request;
          requests.push(request);
          let result = {};
          if (request.method === "list") {
            result = {
              tools: ["list_apps", "list_windows", "get_window_state", "click", "press_key", "set_config"].map(
                (name) => ({
                  name,
                  inputSchema: { type: "object", properties: {} },
                  description: name,
                  annotations: { readOnlyHint: ["list_apps", "list_windows", "get_window_state"].includes(name) },
                }),
              ),
            };
          } else if (request.method === "permissions_status") {
            result = { accessibility: true, screen_recording: true };
          } else if (request.method === "call" && request.name === "set_config") {
            result = { content: [{ type: "text", text: "ok" }] };
          } else if (request.method === "call" && request.name === "list_windows") {
            result = {
              isError: false,
              content: [],
              structuredContent: {
                windows: [
                  {
                    pid: 700,
                    window_id: 7001,
                    app_name: "1Password",
                    bundle_id: "com.1password.1password",
                    bounds: { x: 100, y: 100, width: 400, height: 300 },
                  },
                  {
                    pid: 800,
                    window_id: 8001,
                    app_name: "Notes",
                    bundle_id: "com.apple.Notes",
                    bounds: { x: 600, y: 100, width: 400, height: 300 },
                  },
                ],
              },
            };
          } else if (request.method === "call" && request.name === "list_apps") {
            result = {
              isError: false,
              content: [],
              structuredContent: {
                apps: [
                  { pid: 700, name: "1Password", bundle_id: "com.1password.1password" },
                  { pid: 800, name: "Notes", bundle_id: "com.apple.Notes" },
                ],
              },
            };
          } else if (request.method === "call") {
            result = { content: [{ type: "text", text: "dispatched" }], isError: false };
          }
          socket.write(JSON.stringify({ ok: true, result }) + "\n");
        });
      });
      server.listen(input.arguments[input.arguments.indexOf("--socket") + 1]);
      await once(server, "listening");
      return 54321;
    },
  });
  t.after(async () => {
    await service.stop();
    if (server) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  await service.enable();
  const session = await service.createSession();

  // 1. PID/window-only call targeting 1Password (even with spoofed appName) is refused locally.
  const deniedInspect = await session.call("computer_get_window_state", {
    pid: 700,
    window_id: 7001,
  });
  assert.equal(deniedInspect.isError, true);
  assert.equal(deniedInspect.structuredContent?.code, "denied_locally");

  const deniedClick = await session.call("computer_click", {
    pid: 700,
    window_id: 7001,
    appName: "Notes",
  });
  assert.equal(deniedClick.isError, true);
  assert.equal(deniedClick.structuredContent?.code, "denied_locally");

  // 2. Coordinate-targeted click inside 1Password's window bounds is refused locally.
  const deniedCoords = await session.call("computer_click", { x: 200, y: 200 });
  assert.equal(deniedCoords.isError, true);
  assert.equal(deniedCoords.structuredContent?.code, "denied_locally");

  // 3. State-changing targeted call for an unknown/unverified PID fails closed.
  const unverifiedClick = await session.call("computer_click", {
    pid: 9999,
    window_id: 99991,
    appName: "Notes",
  });
  assert.equal(unverifiedClick.isError, true);
  assert.equal(unverifiedClick.structuredContent?.code, "denied_locally");
  assert.equal(requests.filter((r) => r.name === "click").length, 0);

  // 4. Allowed app (Notes) targeted by PID/window succeeds normally.
  const allowedClick = await session.call("computer_click", {
    pid: 800,
    window_id: 8001,
  });
  assert.equal(allowedClick.isError, false);
  assert.equal(requests.filter((r) => r.name === "click").length, 1);

  // 5. Coordinate click outside every known window bounds fails closed even if
  //    an allowed frontmost_app was previously reported.
  service.recordObservedTargets({
    frontmost_app: { pid: 800, name: "Notes", bundle_id: "com.apple.Notes" },
  });
  const outOfBoundsClick = await session.call("computer_click", {
    x: 10,
    y: 10,
  });
  assert.equal(outOfBoundsClick.isError, true);
  assert.equal(outOfBoundsClick.structuredContent?.code, "denied_locally");
  assert.equal(requests.filter((r) => r.name === "click").length, 1);

  // 6. Window/app caches are bounded at 256 entries across window churn.
  service.recordObservedTargets({
    windows: Array.from({ length: 300 }, (_, i) => ({
      pid: 1000 + i,
      window_id: 2000 + i,
      app_name: `App${i}`,
      bundle_id: `com.example.app${i}`,
      bounds: { x: 0, y: 0, width: 100, height: 100 },
    })),
  });
  assert.ok(service.knownWindows.size <= 256);
  assert.ok(service.knownWindowsById.size <= 256);
  assert.ok(service.knownAppsByPid.size <= 256);
});

test("revalidates PID and window IDs before every action so PID/window reuse cannot bypass denied-app policy", async (t) => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-cs-pid-reuse-"));
  const requests = [];
  const connections = new Set();
  let server;
  let reusedByDeniedApp = false;
  const service = new ComputerService({
    monitor: () => () => {},
    dataDir,
    install: async () => ({
      app: "/fixture/user-data/computer-use/current/Ditto Computer Use.app",
      release() {},
    }),
    terminate: () => {
      for (const socket of connections) socket.destroy();
    },
    launch: async (input) => {
      server = net.createServer((socket) => {
        connections.add(socket);
        socket.on("close", () => connections.delete(socket));
        socket.setEncoding("utf8");
        let buffer = "";
        socket.on("data", (chunk) => {
          buffer += chunk;
          if (!buffer.includes("\n")) return;
          const envelope = JSON.parse(buffer.split("\n")[0]);
          const request = envelope.request;
          requests.push(request);
          let result = {};
          if (request.method === "list") {
            result = {
              tools: ["list_apps", "list_windows", "click", "set_config"].map((name) => ({
                name,
                inputSchema: { type: "object", properties: {} },
                description: name,
                annotations: { readOnlyHint: ["list_apps", "list_windows"].includes(name) },
              })),
            };
          } else if (request.method === "permissions_status") {
            result = { accessibility: true, screen_recording: true };
          } else if (request.method === "call" && request.name === "set_config") {
            result = { content: [{ type: "text", text: "ok" }] };
          } else if (request.method === "call" && request.name === "list_windows") {
            result = {
              isError: false,
              content: [],
              structuredContent: {
                windows: [
                  reusedByDeniedApp
                    ? {
                        pid: 800,
                        window_id: 8001,
                        app_name: "1Password",
                        bundle_id: "com.1password.1password",
                        bounds: { x: 100, y: 100, width: 400, height: 300 },
                      }
                    : {
                        pid: 800,
                        window_id: 8001,
                        app_name: "Notes",
                        bundle_id: "com.apple.Notes",
                        bounds: { x: 100, y: 100, width: 400, height: 300 },
                      },
                ],
              },
            };
          } else if (request.method === "call" && request.name === "list_apps") {
            result = {
              isError: false,
              content: [],
              structuredContent: {
                apps: [
                  reusedByDeniedApp
                    ? { pid: 800, name: "1Password", bundle_id: "com.1password.1password" }
                    : { pid: 800, name: "Notes", bundle_id: "com.apple.Notes" },
                ],
              },
            };
          } else if (request.method === "call") {
            result = { content: [{ type: "text", text: "dispatched" }], isError: false };
          }
          socket.write(JSON.stringify({ ok: true, result }) + "\n");
        });
      });
      server.listen(input.arguments[input.arguments.indexOf("--socket") + 1]);
      await once(server, "listening");
      return 54322;
    },
  });
  t.after(async () => {
    await service.stop();
    if (server) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  await service.enable();
  const session = await service.createSession();

  // First call targets Notes on PID 800 / window 8001 -> allowed.
  const first = await session.call("computer_click", { pid: 800, window_id: 8001 });
  assert.equal(first.isError, false);
  assert.equal(requests.filter((r) => r.name === "click").length, 1);

  // Notes exits and macOS reuses PID 800 / window 8001 for 1Password.
  reusedByDeniedApp = true;
  const second = await session.call("computer_click", { pid: 800, window_id: 8001 });
  assert.equal(second.isError, true);
  assert.equal(second.structuredContent?.code, "denied_locally");
  assert.equal(requests.filter((r) => r.name === "click").length, 1);
});

test("duplicate verified input waits for a matching observation, including reordered keys", async (t) => {
  const f = await fixture(t, true, (req, result) =>
    req.name === "click" ? { isError: false } : result);
  await f.service.enable();
  const session = await f.service.createSession();
  const target = { pid: 42, window_id: 791 };
  const click = () => session.call("computer_click", { ...target, x: 20, y: 30 });
  await click();
  const repeat = await session.call("computer_click", { y: 30, x: 20, ...target });
  assert.match(repeat.content[0].text, /Duplicate/);
  await session.call("computer_get_window_state", { ...target, window_id: 55 });
  assert.equal((await click()).isError, true);
  await session.call("computer_get_window_state", target);
  assert.equal((await click()).isError, false);
  assert.equal(f.requests.filter((r) => r.name === "click").length, 2);
});

test("physical input cancels queued work and a fresh observation allows handback", async (t) => {
  const f = await fixture(t);
  let pulse;
  f.service.monitor = (_, cb) => { pulse = cb; return () => {}; };
  await f.service.enable();
  let owner = "agent";
  const session = await f.service.createSession({
    onInput: () => { owner = "paused"; },
    canAct: (human) => owner === (human ? "human" : "agent"),
  });
  const target = { pid: 42, window_id: 791 };
  const send = () => session.call("computer_press_key", { ...target, key: "enter" });
  const queued = send();
  pulse();
  assert.equal((await queued).isError, true);
  assert.equal(owner, "paused");
  owner = "agent";
  await send();
  assert.equal(f.requests.some((r) => r.name === "press_key"), false);
  await session.call("computer_get_window_state", target);
  await send();
  assert.equal(f.requests.filter((r) => r.name === "press_key").length, 1);
});

test("the drawn pointer stops as soon as the person takes over", async (t) => {
  const f = await fixture(t);
  let pulse;
  f.service.monitor = (_, cb) => { pulse = cb; return () => {}; };
  await f.service.enable();
  const move = { name: "computer_move_cursor", annotations: { readOnlyHint: true } };
  f.service.catalog = [...f.service.catalog, move];
  const session = await f.service.createSession();
  const target = { pid: 42, window_id: 791 };
  const draw = (x) => session.call("computer_move_cursor", { x, y: 20 });
  const drawn = () => f.requests.filter((r) => r.name === "hover").map((r) => r.args.x);
  const refused = (result) => {
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Local control changed/);
  };

  assert.equal((await draw(1)).isError, false);
  assert.deepEqual(drawn(), [1]);

  // A move that was already waiting, and every later one.
  const waiting = draw(2);
  pulse();
  refused(await waiting);
  refused(await draw(3));
  assert.deepEqual(drawn(), [1]);

  // A fresh look hands control back.
  await session.call("computer_get_window_state", target);
  assert.equal((await draw(4)).isError, false);
  assert.deepEqual(drawn(), [1, 4]);

  // Input that arrives while the move is being checked.
  f.service.resolveTarget = () => { pulse(); return null; };
  refused(await draw(5));
  assert.deepEqual(drawn(), [1, 4]);
});

test("pointing permits only validated markers and never dispatches input", async (t) => {
  const f = await fixture(t);
  await f.service.enable();
  f.service.catalog.push({ name: "computer_get_desktop_state", annotations: { readOnlyHint: true } });
  f.service.catalog.push({ name: "computer_highlight", annotations: { readOnlyHint: true } });
  f.service.resolveTarget = () => ({ appName: "Calculator", appBundleId: "com.apple.calculator" });
  const points = [];
  f.service.highlight = async (_, x, y) => { points.push([x, y]); return { kill() {} }; };
  const session = await f.service.createSession();
  const point = { x: 50, y: 40 };
  assert.equal((await session.call("computer_highlight", point)).isError, true);
  await session.call("computer_press_key", { pid: 42, key: "down" });
  assert.equal(f.requests.filter((r) => r.name === "press_key").length, 1);
  await session.call("computer_get_desktop_state");
  assert.equal((await session.call("computer_highlight", { ...point, pid: 42 })).isError, true);
  await session.call("computer_highlight", point);
  assert.deepEqual(points, [[50, 40]]);
  assert.equal((await session.call("computer_click", point)).isError, true);
  assert.equal(f.requests.some((r) => ["click", "highlight"].includes(r.name)), false);
});

test("human takeover allows repeated taps and agent navigation stays repeatable", async (t) => {
  const f = await fixture(t, true, () => ({ isError: false }));
  await f.service.enable();
  let owner = true;
  const session = await f.service.createSession({ canAct: (human) => human === owner });
  const target = { pid: 42, window_id: 791 };
  for (let i = 0; i < 2; i++)
    await session.call("computer_click", target, true);
  assert.equal((await session.call("computer_click", target)).isError, true);
  owner = false;
  for (let i = 0; i < 2; i++)
    await session.call("computer_press_key", { ...target, key: "down" });
  assert.equal(f.requests.filter((r) => r.name === "click").length, 2);
  assert.equal(f.requests.filter((r) => r.name === "press_key").length, 2);
});

test("Live-only authorization cannot create general sessions or run after handback", async (t) => {
  const f = await fixture(t);
  let current = true;
  const view = await f.service.prepareLiveCall(() => current);
  assert.equal(f.service.enabled, false);
  await assert.rejects(f.service.createSession(), /Enable Computer Use/);
  const session = await view.createSession();
  current = false;
  await assert.rejects(session.call("computer_click", {}), /ended/);
  await assert.rejects(view.createSession(), /Enable Computer Use/);
  session.close();
});

test("voice approval cannot substitute for macOS permissions", async (t) => {
  const f = await fixture(t, false);
  await assert.rejects(f.service.prepareLiveCall(() => false), /stopped/);
  assert.equal(f.config(), undefined);
  await assert.rejects(f.service.prepareLiveCall(() => true), /Allow Accessibility and Screen/);
  await assert.rejects(
    f.service.prepareLiveCall(() => true, { screen: false }),
    /Allow Accessibility for/,
  );
  assert.equal(f.service.enabled, false);
});

test("holds the helper lease while it runs and drops it on stop, failure or a dead helper", async (t) => {
  const f = await fixture(t);
  await f.service.prepare();
  assert.deepEqual(f.lease, { taken: 1, released: 0 });
  await f.service.stop();
  assert.deepEqual(f.lease, { taken: 1, released: 1 });

  f.service.launch = async () => {
    throw new Error("launch failed");
  };
  await assert.rejects(f.service.prepare(), /launch failed/);
  assert.deepEqual(f.lease, { taken: 2, released: 2 });

  const dead = await fixture(t);
  await dead.service.prepare();
  dead.service.runtime.pid = 2 ** 30; // No such process.
  dead.service.request = async () => {
    throw new Error("connection lost");
  };
  assert.equal((await dead.service.status()).running, false);
  assert.deepEqual(dead.lease, { taken: 1, released: 1 });
});

test("drops the helper lease when Stop arrives during installation", async (t) => {
  const f = await fixture(t);
  const install = f.service.install;
  let installed;
  f.service.install = () => new Promise((resolve) => (installed = () => resolve(install())));
  const starting = assert.rejects(f.service.prepare(), /was stopped/);
  const stopping = f.service.stop();
  installed();
  await Promise.all([starting, stopping]);
  assert.deepEqual(f.lease, { taken: 1, released: 1 });
});
