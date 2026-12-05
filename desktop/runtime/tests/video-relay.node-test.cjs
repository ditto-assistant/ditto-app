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
