const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const { WebSocketServer } = require("ws");
const { ComputerRelay } = require("../src/computer-relay.cjs");
const { CATALOG, errorResult } = require("../src/video-service.cjs");
const { createComputerRelayHost } = require("../computer-relay-host.cjs");

const COMPUTER_TOOL = { name: "computer_click", description: "", inputSchema: {}, annotations: {} };

function fakeVideo({ enabled = true } = {}) {
  const video = {
    enabled,
    calls: [],
    cancelled: [],
    sessions: 0,
    credentials: null,
    createSession() {
      video.sessions += 1;
      return {
        tools: CATALOG,
        call: async (name, args) => {
          video.calls.push({ name, args });
          return { content: [{ type: "text", text: "{}" }], structuredContent: { name } };
        },
        close() {},
      };
    },
    cancelAll(reason) {
      video.cancelled.push(reason);
    },
    setCredentials(creds) {
      video.credentials = creds;
    },
    setCredentialRefresher(refresher) {
      video.refresher = refresher;
    },
  };
  return video;
}

function fakeComputer({ enabled = true, localPolicy } = {}) {
  const computer = {
    enabled,
    calls: [],
    localPolicy,
    async createSession() {
      return {
        tools: [COMPUTER_TOOL],
        call: async (name) => {
          computer.calls.push(name);
          return { content: [], structuredContent: { name } };
        },
        close() {},
      };
    },
  };
  return computer;
}

async function connect(t, { service, videoService }) {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  const relay = new ComputerRelay({
    apiBase: `http://127.0.0.1:${server.address().port}`,
    service,
    videoService,
  });
  t.after(async () => {
    relay.stop();
    for (const peer of server.clients) peer.terminate();
    await new Promise((resolve) => server.close(resolve));
  });
  const linked = relay.link("synthetic-cloud-fixture-token");
  const [peer] = await once(server, "connection");
  peer.send(JSON.stringify({ type: "ready", leaseID: randomUUID() }));
  assert.equal((await linked).connected, true);
  const turnID = randomUUID();
  const rpc = async (method, params) => {
    const id = randomUUID();
    const reply = new Promise((resolve) => {
      const onMessage = (data) => {
        const frame = JSON.parse(data.toString());
        if (frame.id === id) {
          peer.off("message", onMessage);
          resolve(frame);
        }
      };
      peer.on("message", onMessage);
    });
    peer.send(JSON.stringify({ id, turnID, method, params, deadline: Math.floor(Date.now() / 1000) + 60 }));
    return reply;
  };
  return { relay, peer, rpc };
}

test("Video Studio alone connects the relay and opens only video tools", async (t) => {
  const service = fakeComputer({ enabled: false });
  const videoService = fakeVideo();
  const { rpc } = await connect(t, { service, videoService });
  const opened = await rpc("open");
  assert.deepEqual(
    opened.result.tools.map((tool) => tool.name),
    CATALOG.map((tool) => tool.name),
  );
  const call = await rpc("call", { name: "video_cut_qa", arguments: { slug: "launch" } });
  assert.equal(call.result.structuredContent.name, "video_cut_qa");
  // Computer tools are not available on this Mac (the native helper is off).
  const computer = await rpc("call", { name: "computer_click", arguments: {} });
  assert.equal(computer.error, "Native Computer Use helper is not enabled.");
});

test("a Computer Use startup failure keeps video tools and reports its own error", async (t) => {
  const service = fakeComputer();
  service.createSession = async () => {
    throw new Error("The Computer Use helper could not start.");
  };
  const videoService = fakeVideo();
  const { relay } = await connect(t, { service, videoService });
  const session = await relay.createSession();
  assert.deepEqual(
    session.tools.map((tool) => tool.name),
    CATALOG.map((tool) => tool.name),
  );
  assert.throws(() => session.call("computer_click", {}), /The Computer Use helper could not start\./);
  await session.call("video_cut_qa", { slug: "launch" });
  assert.deepEqual(
    videoService.calls.map((c) => c.name),
    ["video_cut_qa"],
  );
});

test("both enabled: open lists both catalogs and calls route by name", async (t) => {
  const service = fakeComputer();
  const videoService = fakeVideo();
  const { rpc } = await connect(t, { service, videoService });
  const opened = await rpc("open");
  assert.deepEqual(
    opened.result.tools.map((tool) => tool.name),
    ["computer_click", ...CATALOG.map((tool) => tool.name)],
  );
  await rpc("call", { name: "computer_click", arguments: {} });
  await rpc("call", { name: "video_job_status", arguments: { jobId: "x" } });
  assert.deepEqual(service.calls, ["computer_click"]);
  assert.deepEqual(
    videoService.calls.map((c) => c.name),
    ["video_job_status"],
  );
});

test("Video Studio off: open omits video tools and calls return video_studio_disabled", async (t) => {
  const service = fakeComputer();
  const videoService = fakeVideo({ enabled: false });
  const { rpc } = await connect(t, { service, videoService });
  const opened = await rpc("open");
  assert.deepEqual(
    opened.result.tools.map((tool) => tool.name),
    ["computer_click"],
  );
  const call = await rpc("call", { name: "video_sim_stop", arguments: { simId: "sim_x" } });
  assert.equal(call.result.isError, true);
  assert.equal(call.result.structuredContent.code, "video_studio_disabled");
  assert.equal(videoService.calls.length, 0);
});

test("neither enabled: the relay does not connect", async () => {
  const relay = new ComputerRelay({
    apiBase: "http://127.0.0.1:9",
    service: fakeComputer({ enabled: false }),
    videoService: fakeVideo({ enabled: false }),
  });
  const status = await relay.link("synthetic-cloud-fixture-token");
  assert.equal(status.connected, false);
  assert.equal(status.connecting, false);
});

test("a local STOP refuses video calls, stops the relay and cancels video jobs", async (t) => {
  let stopped = false;
  const log = [];
  const localPolicy = { status: () => ({ localStopped: stopped }), appendLog: (entry) => log.push(entry) };
  const service = fakeComputer({ enabled: false, localPolicy });
  const videoService = fakeVideo();
  const { relay, rpc, peer } = await connect(t, { service, videoService });
  await rpc("open");
  assert.deepEqual(videoService.cancelled, []);
  stopped = true;
  const closed = once(peer, "close");
  peer.send(
    JSON.stringify({
      id: randomUUID(),
      turnID: randomUUID(),
      method: "call",
      params: { name: "video_cut_build", arguments: { slug: "launch" } },
      deadline: Math.floor(Date.now() / 1000) + 60,
    }),
  );
  await closed;
  assert.equal(relay.status().connected, false);
  assert.equal(videoService.calls.length, 0);
  assert.deepEqual(videoService.cancelled, ["relay_stopped"]);
  assert.equal(log[0].toolName, "video_cut_build");
  assert.equal(log[0].code, "local_stopped");
});

test("reconnecting does not cancel jobs; a relay stop does", async (t) => {
  const videoService = fakeVideo();
  const { relay } = await connect(t, { service: fakeComputer({ enabled: false }), videoService });
  assert.deepEqual(videoService.cancelled, []);
  relay.stop("Cloud chats are disconnected.");
  assert.deepEqual(videoService.cancelled, ["relay_stopped"]);
});

test("the relay host links for Video Studio alone and hands it the token in memory", async (t) => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  t.after(async () => {
    for (const peer of server.clients) peer.terminate();
    await new Promise((resolve) => server.close(resolve));
  });
  server.on("connection", (peer) => peer.send(JSON.stringify({ type: "ready", leaseID: randomUUID() })));
  const videoService = fakeVideo();
  const host = createComputerRelayHost({
    userDataDir: require("node:os").tmpdir(),
    allowLocal: true,
    getComputerService: () => fakeComputer({ enabled: false }),
    getVideoService: () => videoService,
    getDeviceIdentity: () => ({ deviceId: "device-1", hostId: "", hasKey: true }),
  });
  t.after(() => host.close());
  const token = "synthetic-cloud-fixture-token";
  const res = await host.handle("link", "uid-1", token, `http://127.0.0.1:${server.address().port}`);
  assert.equal(res.value.enabled, true);
  assert.deepEqual(videoService.credentials, {
    token,
    apiBase: `http://127.0.0.1:${server.address().port}`,
  });
  await host.handle("unlink");
  assert.equal(videoService.credentials, null);
});

test("errorResult carries a machine code", () => {
  assert.deepEqual(errorResult("video_studio_disabled", "off").structuredContent, {
    code: "video_studio_disabled",
    message: "off",
  });
});

test("a Computer Use startup failure reaches the cloud caller through the relay frame path", async (t) => {
  const service = fakeComputer();
  service.createSession = async () => {
    throw new Error("The Computer Use helper could not start.");
  };
  const videoService = fakeVideo();
  const { rpc } = await connect(t, { service, videoService });
  await rpc("open");
  const computer = await rpc("call", { name: "computer_click", arguments: {} });
  assert.equal(computer.error, "The Computer Use helper could not start.");
  const video = await rpc("call", { name: "video_cut_qa", arguments: { slug: "launch" } });
  assert.equal(video.result.structuredContent.name, "video_cut_qa");
});

test("a saturated relay answers extra frames as busy and stays connected", async (t) => {
  const videoService = fakeVideo();
  const release = [];
  const inner = videoService.createSession;
  videoService.createSession = () => {
    const session = inner();
    return {
      ...session,
      call: (name, args) =>
        name === "video_job_status"
          ? new Promise((resolve) => release.push(() => resolve(session.call(name, args))))
          : session.call(name, args),
    };
  };
  const { relay, rpc } = await connect(t, { service: fakeComputer({ enabled: false }), videoService });
  await rpc("open");
  const polls = Array.from({ length: 8 }, () => rpc("call", { name: "video_job_status", arguments: { jobId: "j" } }));
  while (relay.pending.size < 8) await new Promise((resolve) => setImmediate(resolve));
  const extra = await rpc("call", { name: "video_cut_qa", arguments: { slug: "launch" } });
  assert.equal(extra.errCode, "relay_busy");
  assert.equal(extra.retryable, true);
  assert.equal(relay.status().connected, true);
  for (const go of release) go();
  for (const poll of await Promise.all(polls)) assert.equal(poll.result.structuredContent.name, "video_job_status");
  assert.deepEqual(videoService.cancelled, []);
});

test("a relay replaced by a newer connection (4409) keeps Video Studio jobs", async (t) => {
  const videoService = fakeVideo();
  const { relay, peer } = await connect(t, { service: fakeComputer({ enabled: false }), videoService });
  const closed = once(peer, "close");
  peer.close(4409, "replaced");
  await closed;
  while (relay.status().connected) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(relay.status().replaced, true);
  assert.deepEqual(videoService.cancelled, []);
});

function hostFixture(t, { videoService, emit } = {}) {
  const host = createComputerRelayHost({
    userDataDir: require("node:os").tmpdir(),
    allowLocal: true,
    getComputerService: () => fakeComputer({ enabled: false }),
    getVideoService: () => videoService,
    getDeviceIdentity: () => ({ deviceId: "device-1", hostId: "", hasKey: true }),
    ...(emit ? { emit } : {}),
  });
  t.after(() => host.close());
  return host;
}

async function readyServer(t) {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  t.after(async () => {
    for (const peer of server.clients) peer.terminate();
    await new Promise((resolve) => server.close(resolve));
  });
  server.on("connection", (peer) => peer.send(JSON.stringify({ type: "ready", leaseID: randomUUID() })));
  return { server, apiBase: `http://127.0.0.1:${server.address().port}` };
}

test("a host re-link keeps Video Studio jobs running", async (t) => {
  const { apiBase } = await readyServer(t);
  const videoService = fakeVideo();
  const host = hostFixture(t, { videoService });
  const token = "synthetic-cloud-fixture-token";
  assert.equal((await host.handle("link", "uid-1", token, apiBase)).value.connected, true);
  // A different account re-links over the live relay.
  assert.equal((await host.handle("link", "uid-2", token, apiBase)).value.connected, true);
  assert.deepEqual(videoService.cancelled, []);
});

test("enabling Video Studio alone links a relay that was refused while everything was off", async (t) => {
  const { apiBase } = await readyServer(t);
  const videoService = fakeVideo({ enabled: false });
  let requests = 0;
  const host = hostFixture(t, {
    videoService,
    emit: (event) => {
      if (event && event.type === "token-request") requests += 1;
      return 0; // no renderer: keep the last token
    },
  });
  const token = "synthetic-cloud-fixture-token";
  const refused = await host.handle("link", "uid-1", token, apiBase);
  assert.equal(refused.value.connected, false);
  assert.equal(refused.value.state, "off");
  videoService.enabled = true;
  const linked = await host.relink();
  assert.equal(linked.connected, true);
  assert.equal(requests, 1);
  // Turning it off stops the relay; turning it back on links it again.
  videoService.enabled = false;
  host.stop("Video Studio is off on this Mac.");
  assert.equal(host.status().connected, false);
  videoService.enabled = true;
  assert.equal((await host.relink()).connected, true);
});

test("relink does nothing without credentials or after unlink", async (t) => {
  const videoService = fakeVideo();
  const host = hostFixture(t, { videoService });
  assert.equal((await host.relink()).connected, false);
});

test("the token answer is validated like update-token", async (t) => {
  const { apiBase } = await readyServer(t);
  const videoService = fakeVideo();
  let requestId = "";
  const host = hostFixture(t, {
    videoService,
    emit: (event) => {
      if (event && event.type === "token-request") requestId = event.requestId;
      return 1;
    },
  });
  const token = "synthetic-cloud-fixture-token";
  await host.handle("link", "uid-1", token, apiBase);
  for (const bad of ["short", "x".repeat(10_001), `${"x".repeat(30)}\r\nInjected: 1`]) {
    assert.equal((await host.handle("token", "any", "uid-1", bad, apiBase)).code, "invalid-operation");
  }
  assert.equal(
    (await host.handle("token", "any", "uid-1", token, "https://evil.example.com")).code,
    "invalid-operation",
  );
  // A valid answer to a live request updates Video Studio's credentials.
  const pending = videoService.refresher();
  assert.ok(requestId);
  const refreshed = "fresh-synthetic-cloud-fixture-token";
  assert.equal((await host.handle("token", requestId, "uid-1", refreshed, apiBase)).ok, true);
  assert.deepEqual(await pending, { token: refreshed, apiBase });
  assert.deepEqual(videoService.credentials, { token: refreshed, apiBase });
});

test("update-token forwards the pushed token to Video Studio", async (t) => {
  const { apiBase } = await readyServer(t);
  const videoService = fakeVideo();
  const host = hostFixture(t, { videoService });
  await host.handle("link", "uid-1", "synthetic-cloud-fixture-token", apiBase);
  const fresh = "fresh-synthetic-cloud-fixture-token";
  const res = await host.handle("update-token", "uid-1", fresh, apiBase);
  assert.equal(res.ok, true);
  assert.deepEqual(videoService.credentials, { token: fresh, apiBase });
});
