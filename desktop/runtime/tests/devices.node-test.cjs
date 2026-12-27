const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { EngineMaintenance } = require("../src/maintenance.cjs");
const WebSocket = require("ws");
const { DesktopDevices, RPC_PATH } = require("../src/devices.cjs");

const encode = (request) => Buffer.from(JSON.stringify(request)).toString("base64");

test("paired device requests cross the host bridge; unknown peers and arbitrary commands are rejected", async (t) => {
  // Real updater execution, confined to a disposable fake npm installation.
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ditto-device-update-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const pkg = path.join(root, "lib/node_modules/@anthropic-ai/claude-code");
  fs.mkdirSync(pkg, { recursive: true });
  fs.mkdirSync(path.join(root, "bin"));
  fs.writeFileSync(
    path.join(pkg, "package.json"),
    JSON.stringify({ name: "@anthropic-ai/claude-code" }),
  );
  const binary = path.join(pkg, "claude");
  fs.writeFileSync(binary, "#!/bin/sh\nprintf new\n", { mode: 0o700 });
  fs.writeFileSync(
    path.join(root, "bin/npm"),
    '#!/bin/sh\nprintf "%s\\n" "$@" >> "${0%/*}/../update-args"\n',
    { mode: 0o700 },
  );
  const maintenance = new EngineMaintenance({
    resolveBinary: (id) => (id === "claude" ? binary : null),
  });
  const server = new WebSocket.WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  const hostId = randomUUID();
  const peerId = randomUUID();
  let savedId;
  let peer;
  const desktop = new DesktopDevices({
    apiBase: `http://127.0.0.1:${server.address().port}`,
    getKey: () => "test-key",
    version: "test",
    saveHostId: (id) => {
      savedId = id;
    },
    maintenance,
  });
  const connected = new Promise((resolve) =>
    server.once("connection", (socket, request) => {
      peer = socket;
      assert.equal(request.headers.authorization, "Bearer test-key");
      socket.once("message", (bytes) => {
        const hello = JSON.parse(bytes.toString());
        assert.equal(hello.kind, "desktop");
        assert.deepEqual(hello.capabilities.harnesses, []);
        socket.send(
          JSON.stringify({
            type: "welcome",
            hostId,
            pairedHostIds: [peerId],
            heartbeatSeconds: 30,
          }),
        );
        resolve();
      });
    }),
  );
  const read = async (action) => {
    const next = once(peer, "message");
    action();
    return JSON.parse((await next)[0].toString());
  };
  try {
    desktop.start();
    await connected;
    // Synchronize on a real response, which proves welcome was processed.
    let response = await read(() => peer.send(JSON.stringify({ type: "ping" })));
    assert.equal(response.type, "pong");
    assert.equal(savedId, hostId);
    assert.equal(desktop.status().online, true);
    response = await read(() =>
      peer.send(
        JSON.stringify({
          type: "env.open",
          tunnelId: randomUUID(),
          peerHostId: randomUUID(),
          path: RPC_PATH,
        }),
      ),
    );
    assert.equal(response.type, "env.close");
    response = await read(() =>
      peer.send(
        JSON.stringify({
          type: "env.open",
          tunnelId: randomUUID(),
          peerHostId: peerId,
          path: "/ws",
        }),
      ),
    );
    assert.equal(response.type, "env.close");
    const tunnelId = randomUUID();
    peer.send(JSON.stringify({ type: "env.open", tunnelId, peerHostId: peerId, path: RPC_PATH }));
    const request = {
      version: 1,
      id: randomUUID(),
      method: "engines.update",
      params: { provider: "claude" },
    };
    response = await read(() =>
      peer.send(JSON.stringify({ type: "env.frame", tunnelId, payload: encode(request) })),
    );
    assert.equal(JSON.parse(Buffer.from(response.payload, "base64")).result.version, "new");
    response = await read(() =>
      peer.send(JSON.stringify({ type: "env.frame", tunnelId, payload: encode(request) })),
    );
    assert.equal(JSON.parse(Buffer.from(response.payload, "base64")).result.id, "claude");
    assert.deepEqual(fs.readFileSync(path.join(root, "update-args"), "utf8").trim().split("\n"), [
      "install",
      "-g",
      "--prefix",
      root,
      "--allow-scripts=@anthropic-ai/claude-code",
      "@anthropic-ai/claude-code@latest",
    ]);
    response = await read(() =>
      peer.send(
        JSON.stringify({
          type: "env.frame",
          tunnelId,
          payload: encode({ ...request, method: "shell.exec", params: { command: "rm -rf" } }),
        }),
      ),
    );
    assert.equal(response.type, "env.close");
    assert.deepEqual(fs.readFileSync(path.join(root, "update-args"), "utf8").trim().split("\n"), [
      "install",
      "-g",
      "--prefix",
      root,
      "--allow-scripts=@anthropic-ai/claude-code",
      "@anthropic-ai/claude-code@latest",
    ]);
    const revokeId = randomUUID();
    peer.send(
      JSON.stringify({ type: "env.open", tunnelId: revokeId, peerHostId: peerId, path: RPC_PATH }),
    );
    response = await read(() => peer.send(JSON.stringify({ type: "hosts.paired", hostIds: [] })));
    assert.equal(response.tunnelId, revokeId);
    assert.equal(response.type, "env.close");
    await assert.rejects(desktop.request(peerId, "engines.status"), /Pair this device/);
  } finally {
    desktop.stop();
    peer?.terminate();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("successful unpair revokes local tunnels before the pairing event arrives", async (t) => {
  const hostId = randomUUID();
  const peerId = randomUUID();
  const siblingId = randomUUID();
  const tunnelId = randomUUID();
  const siblingTunnelId = randomUUID();
  let failDelete = true;
  const server = http.createServer((request, response) => {
    assert.equal(request.method, "DELETE");
    assert.equal(request.url, `/api/v5/hosts/${hostId}/pairings/${peerId}`);
    assert.equal(request.headers.authorization, "Bearer test-key");
    response.writeHead(failDelete ? 503 : 204);
    response.end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const desktop = new DesktopDevices({
    apiBase: `http://127.0.0.1:${server.address().port}`,
    getKey: () => "test-key",
    version: "test",
  });
  t.after(async () => {
    desktop.stop();
    await new Promise((resolve) => server.close(resolve));
  });
  desktop.hostId = hostId;
  desktop.state.online = true;
  desktop.setPaired([peerId, siblingId]);
  desktop.openTunnel({ tunnelId, peerHostId: peerId, path: RPC_PATH });
  desktop.openTunnel({ tunnelId: siblingTunnelId, peerHostId: siblingId, path: RPC_PATH });
  await assert.rejects(desktop.unpair(peerId), /HTTP 503/);
  assert.equal(desktop.paired.has(peerId), true);
  assert.equal(desktop.tunnels.has(tunnelId), true);
  failDelete = false;
  assert.equal(await desktop.unpair(peerId), null);
  assert.equal(desktop.paired.has(peerId), false, "HTTP acknowledgement must revoke local access");
  assert.equal(desktop.tunnels.has(tunnelId), false);
  assert.equal(desktop.paired.has(siblingId), true);
  assert.equal(desktop.tunnels.has(siblingTunnelId), true);
  await assert.rejects(desktop.request(peerId, "engines.status"), /Pair this device/);
});

test("a late unpair acknowledgement does not revoke a replacement connection's pairing", async (t) => {
  const hostId = randomUUID();
  const peerId = randomUUID();
  let acknowledge;
  let received;
  const pending = new Promise((resolve) => {
    received = resolve;
  });
  const server = http.createServer((_request, response) => {
    acknowledge = () => {
      response.writeHead(204);
      response.end();
    };
    received();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const desktop = new DesktopDevices({
    apiBase: `http://127.0.0.1:${server.address().port}`,
    getKey: () => "test-key",
    version: "test",
  });
  t.after(async () => {
    desktop.stop();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  desktop.hostId = hostId;
  desktop.state.online = true;
  desktop.setPaired([peerId]);
  const completion = desktop.unpair(peerId);
  await pending;
  // A new host connection has received its own current pairing snapshot.
  desktop.socket = { terminate() {} };
  desktop.setPaired([peerId]);
  acknowledge();
  assert.equal(await completion, null);
  assert.equal(desktop.paired.has(peerId), true);
});

for (const repaired of [false, true])
  test(`a delayed unpair acknowledgement ${repaired ? "preserves a newer pairing" : "revokes unchanged pairing snapshots"} on the same connection`, async (t) => {
    const hostId = randomUUID();
    const peerId = randomUUID();
    const siblingId = randomUUID();
    const oldTunnel = randomUUID();
    const newTunnel = randomUUID();
    let acknowledge;
    let received;
    const pending = new Promise((resolve) => {
      received = resolve;
    });
    const server = http.createServer((request, response) => {
      assert.equal(request.method, "DELETE");
      assert.equal(request.url, `/api/v5/hosts/${hostId}/pairings/${peerId}`);
      acknowledge = () => {
        response.writeHead(204);
        response.end();
      };
      received();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const desktop = new DesktopDevices({
      apiBase: `http://127.0.0.1:${server.address().port}`,
      getKey: () => "test-key",
      version: "test",
    });
    t.after(async () => {
      desktop.stop();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    });
    desktop.hostId = hostId;
    desktop.state.online = true;
    desktop.setPaired([peerId, siblingId]);
    desktop.openTunnel({ tunnelId: oldTunnel, peerHostId: peerId, path: RPC_PATH });
    const completion = desktop.unpair(peerId);
    await pending;
    // Pairing events can arrive before the DELETE acknowledgement on the same socket.
    if (repaired) {
      desktop.setPaired([siblingId]);
      assert.equal(desktop.tunnels.has(oldTunnel), false);
    }
    desktop.setPaired([peerId, siblingId]);
    if (repaired) desktop.openTunnel({ tunnelId: newTunnel, peerHostId: peerId, path: RPC_PATH });
    acknowledge();
    assert.equal(await completion, null);
    assert.equal(desktop.paired.has(peerId), repaired);
    assert.equal(desktop.paired.has(siblingId), true);
    assert.equal(desktop.tunnels.has(newTunnel), repaired);
    assert.equal(desktop.tunnels.has(oldTunnel), false);
  });

test("outgoing paired RPC uses the authenticated backend environment proxy", async () => {
  const server = new WebSocket.WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  const hostId = randomUUID();
  const peerId = randomUUID();
  const desktop = new DesktopDevices({
    apiBase: `http://127.0.0.1:${server.address().port}`,
    getKey: () => "test-key",
    version: "test",
  });
  desktop.hostId = hostId;
  desktop.paired.add(peerId);
  desktop.state.online = true;
  server.on("connection", (socket, request) => {
    const url = new URL(request.url, "http://localhost");
    assert.equal(url.pathname, `/api/v5/hosts/${peerId}/env`);
    assert.equal(url.searchParams.get("fromHostId"), hostId);
    assert.equal(url.searchParams.get("path"), RPC_PATH);
    assert.equal(request.headers.authorization, "Bearer test-key");
    socket.on("message", (bytes) => {
      const frame = JSON.parse(bytes.toString());
      socket.send(JSON.stringify({ version: 1, id: frame.id, result: { version: "test" } }));
    });
  });
  try {
    assert.deepEqual(await desktop.request(peerId, "desktop.status"), { version: "test" });
  } finally {
    desktop.stop();
    for (const client of server.clients) client.terminate();
    await new Promise((resolve) => server.close(resolve));
  }
});

for (const invalidate of ["unpair", "offline"]) {
  test(`outgoing engine updates are not dispatched after device ${invalidate} during connection`, async () => {
    const server = http.createServer();
    const bridge = new WebSocket.WebSocketServer({ noServer: true });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const hostId = randomUUID();
    const peerId = randomUUID();
    const desktop = new DesktopDevices({
      apiBase: `http://127.0.0.1:${server.address().port}`,
      getKey: () => "test-key",
      version: "test",
    });
    desktop.hostId = hostId;
    desktop.state.online = true;
    desktop.setPaired([peerId]);
    let dispatched = 0;
    let socket;
    try {
      // Hold the real WebSocket handshake until local authorization is revoked.
      const upgrade = once(server, "upgrade");
      const completion = desktop.request(peerId, "engines.update", { provider: "codex" }).then(
        (result) => ({ result }),
        (error) => ({ error }),
      );
      const [request, transport, head] = await upgrade;
      if (invalidate === "unpair") desktop.setPaired([]);
      else desktop.report(false, "Connection lost.");
      bridge.handleUpgrade(request, transport, head, (client) => {
        socket = client;
        client.on("message", (bytes) => {
          dispatched++;
          const frame = JSON.parse(bytes.toString());
          client.send(JSON.stringify({ version: 1, id: frame.id, result: { updated: true } }));
        });
      });
      const outcome = await completion;
      assert.equal(dispatched, 0, "a revoked outgoing request must never reach the paired updater");
      assert.match(outcome.error?.message || "", /connection|paired|online/i);
      assert.equal(desktop.clients.size, 0);
    } finally {
      desktop.stop();
      socket?.terminate();
      await new Promise((resolve) => bridge.close(resolve));
      await new Promise((resolve) => server.close(resolve));
    }
  });
}

for (const invalidate of ["stop", "unpair", "close", "offline"]) {
  test(`queued engine updates do not start after device ${invalidate}`, async () => {
    const peerId = randomUUID();
    const tunnelId = randomUUID();
    let updates = 0;
    const desktop = new DesktopDevices({
      apiBase: "http://127.0.0.1",
      getKey: () => "test-key",
      version: "test",
      maintenance: {
        update: async () => {
          updates++;
        },
      },
    });
    desktop.state.online = true;
    desktop.setPaired([peerId]);
    desktop.openTunnel({ tunnelId, peerHostId: peerId, path: RPC_PATH });
    const queued = desktop.onTunnelFrame({
      tunnelId,
      payload: encode({
        version: 1,
        id: randomUUID(),
        method: "engines.update",
        params: { provider: "codex" },
      }),
    });
    if (invalidate === "stop") desktop.stop();
    else if (invalidate === "unpair") desktop.setPaired([]);
    else if (invalidate === "close") desktop.closeTunnel(tunnelId, "Closed by peer.");
    else desktop.report(false, "Connection rejected.");
    await queued;
    assert.equal(updates, 0, "revoked requests must not launch an updater");
    if (invalidate === "offline") {
      await desktop.onTunnelFrame({
        tunnelId,
        payload: encode({
          version: 1,
          id: randomUUID(),
          method: "engines.update",
          params: { provider: "codex" },
        }),
      });
      assert.equal(updates, 0, "an existing tunnel cannot run while offline");
    }
    desktop.state.online = true;
    desktop.setPaired([peerId]);
    const retryTunnelId = randomUUID();
    desktop.openTunnel({ tunnelId: retryTunnelId, peerHostId: peerId, path: RPC_PATH });
    await desktop.onTunnelFrame({
      tunnelId: retryTunnelId,
      payload: encode({
        version: 1,
        id: randomUUID(),
        method: "engines.update",
        params: { provider: "codex" },
      }),
    });
    assert.equal(updates, 1, "a fresh authorized request still runs");
    desktop.stop();
  });
}

test("DesktopDevices reports computerUse permission capabilities on hello and live updates", async (t) => {
  const server = new WebSocket.WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  t.after(() => server.close());

  const hostId = randomUUID();
  const received = [];
  let peer;
  let resolveOnline;
  const onlineReady = new Promise((resolve) => {
    resolveOnline = resolve;
  });
  const desktop = new DesktopDevices({
    apiBase: `http://127.0.0.1:${server.address().port}`,
    getKey: () => "test-key",
    version: "test",
    getComputerUseCapabilities: () => ({
      accessibility: true,
      screenRecording: false,
      checkedAt: "2026-12-03T05:00:00.000Z",
    }),
    onStatus: (status) => {
      if (status.online) resolveOnline();
    },
    maintenance: { status: () => ({}), update: () => ({}) },
  });
  t.after(() => desktop.stop());

  const connected = new Promise((resolve) =>
    server.once("connection", (socket) => {
      peer = socket;
      socket.on("message", (bytes) => {
        const frame = JSON.parse(bytes.toString());
        received.push(frame);
        if (frame.type === "hello") {
          socket.send(
            JSON.stringify({
              type: "welcome",
              hostId,
              pairedHostIds: [],
              heartbeatSeconds: 30,
            }),
          );
          resolve();
        }
      });
    }),
  );

  desktop.start();
  await connected;
  await onlineReady;
  assert.equal(received[0].type, "hello");
  assert.deepEqual(received[0].capabilities.computerUse, {
    accessibility: true,
    screenRecording: false,
    checkedAt: "2026-12-03T05:00:00.000Z",
  });

  const nextFrame = once(peer, "message");
  desktop.updateComputerUseCapabilities({
    accessibility: true,
    screenRecording: true,
    checkedAt: "2026-12-03T05:01:00.000Z",
    browserCdp: true,
    allowAutonomousLocalSocialWrites: true,
    autonomousSocialOrigins: [
      "https://www.instagram.com",
      "https://X.com/compose",
      "http://insecure.example.com",
      "not-a-url",
      "https://x.com",
    ],
  });
  const updated = JSON.parse((await nextFrame)[0].toString());
  assert.equal(updated.type, "host.capabilities");
  assert.deepEqual(updated.capabilities.computerUse, {
    accessibility: true,
    screenRecording: true,
    checkedAt: "2026-12-03T05:01:00.000Z",
    browserCdp: true,
    allowAutonomousLocalSocialWrites: true,
    autonomousSocialOrigins: ["https://www.instagram.com", "https://x.com"],
  });

  // Clearing origins fails closed so allowAutonomousLocalSocialWrites is omitted.
  const revokedFrame = once(peer, "message");
  desktop.updateComputerUseCapabilities({
    accessibility: true,
    screenRecording: true,
    checkedAt: "2026-12-03T05:02:00.000Z",
    browserCdp: false,
    allowAutonomousLocalSocialWrites: true,
    autonomousSocialOrigins: [],
  });
  const revoked = JSON.parse((await revokedFrame)[0].toString());
  assert.equal(revoked.type, "host.capabilities");
  assert.deepEqual(revoked.capabilities.computerUse, {
    accessibility: true,
    screenRecording: true,
    checkedAt: "2026-12-03T05:02:00.000Z",
    browserCdp: false,
  });
});

test("enrolled DesktopDevices signs auth.challenge, sends host.presence, and stops reconnecting on 4403 revocation", async (t) => {
  const { CLOSE_CODE_REVOKED } = require("../src/devices.cjs");
  const server = new WebSocket.WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  const hostId = randomUUID();
  const seen = [];
  let serverSocket;
  let signedChallenges = [];
  let revokedCount = 0;

  server.on("connection", (socket) => {
    serverSocket = socket;
    socket.on("message", (bytes) => {
      const frame = JSON.parse(bytes.toString());
      seen.push(frame);
      if (frame.type === "hello") {
        assert.equal(frame.deviceId, "dev-shared-1");
        assert.equal(frame.publicKey, "cHViLWtleQ==");
        assert.equal(frame.keyAlg, "ed25519");
        assert.equal(frame.presence, "online");
        socket.send(
          JSON.stringify({
            type: "auth.challenge",
            hostId,
            nonce: "test-nonce-1234567890",
            purpose: "hostbridge",
            ts: 1700000000,
            challenge: `ditto-host-auth-v1\nhost:${hostId}\nnonce:test-nonce-1234567890\npurpose:hostbridge\nts:1700000000`,
          }),
        );
      } else if (frame.type === "auth.response") {
        assert.equal(frame.hostId, hostId);
        assert.equal(frame.nonce, "test-nonce-1234567890");
        assert.equal(frame.signature, "signed-challenge-sig");
        socket.send(
          JSON.stringify({
            type: "welcome",
            hostId,
            heartbeatSeconds: 30,
            serverTime: new Date().toISOString(),
            pairedHostIds: [],
          }),
        );
      }
    });
  });

  const statuses = [];
  const desktop = new DesktopDevices({
    apiBase: `http://127.0.0.1:${server.address().port}`,
    getKey: () => "ditto_mcp_test",
    getDeviceId: () => "dev-shared-1",
    getPublicKey: () => ({ keyAlg: "ed25519", publicKey: "cHViLWtleQ==" }),
    signChallenge: (challenge) => {
      signedChallenges.push(challenge);
      return "signed-challenge-sig";
    },
    onRevoked: () => {
      revokedCount += 1;
    },
    onStatus: (s) => statuses.push(s),
    version: "test",
  });
  t.after(async () => {
    desktop.stop();
    for (const c of server.clients) c.terminate();
    await new Promise((resolve) => server.close(resolve));
  });

  desktop.start();
  await new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      if (desktop.status().online) return resolve();
      if (Date.now() - start > 3000) return reject(new Error("timed out waiting for online"));
      setTimeout(check, 20);
    };
    check();
  });

  assert.equal(signedChallenges.length, 1);
  desktop.setPresence("idle");
  await new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      if (seen.some((f) => f.type === "host.presence" && f.state === "idle")) return resolve();
      if (Date.now() - start > 2000) return reject(new Error("timed out waiting for host.presence"));
      setTimeout(check, 20);
    };
    check();
  });
  assert.equal(desktop.status().presence, "idle");

  // Revoke from server: must invoke onRevoked, clear hostId, set revoked=true, and stop reconnecting.
  serverSocket.close(CLOSE_CODE_REVOKED, "host_revoked");
  await new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      if (revokedCount === 1) return resolve();
      if (Date.now() - start > 2000) return reject(new Error("timed out waiting for revocation"));
      setTimeout(check, 20);
    };
    check();
  });
  assert.equal(desktop.status().revoked, true);
  assert.equal(desktop.status().enabled, false);
  assert.equal(desktop.status().presence, "revoked");
  assert.equal(desktop.hostId, null);
});

test("the host connection advertises, answers and detaches Ditto-started coding sessions", async (t) => {
  const server = new WebSocket.WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  t.after(() => server.close());
  const hostId = randomUUID();
  const inventory = { version: 1, harnesses: [], projects: [] };
  const attached = [];
  let detached = 0;
  const starts = [];
  const sessionStart = {
    capabilities: () => ({ sessionStart: true, inventory }),
    attach(attachment, advertised) {
      attached.push({ attachment, advertised });
      return () => detached++;
    },
    start(frame) {
      starts.push(frame);
      return Promise.resolve({
        type: "session.start.result",
        requestId: frame.requestId,
        ok: true,
        sessionId: "session-1",
      });
    },
  };
  const desktop = new DesktopDevices({
    apiBase: `http://127.0.0.1:${server.address().port}`,
    getKey: () => "host-key",
    version: "test",
    maintenance: { status: () => ({}), update: () => ({}) },
    sessionStart,
  });
  let peer;
  const hello = new Promise((resolve) =>
    server.once("connection", (socket) => {
      peer = socket;
      socket.once("message", (bytes) => resolve(JSON.parse(bytes.toString())));
    }),
  );
  const read = async (action) => {
    const next = once(peer, "message");
    action();
    return JSON.parse((await next)[0].toString());
  };
  try {
    desktop.start();
    const first = await hello;
    assert.equal(first.capabilities.sessionStart, true);
    assert.deepEqual(first.capabilities.inventory, inventory);
    assert.equal(first.capabilities.teleport, true);
    // welcome has no reply; synchronize on a ping instead.
    peer.send(JSON.stringify({ type: "welcome", hostId, heartbeatSeconds: 30 }));
    let response = await read(() => peer.send(JSON.stringify({ type: "ping" })));
    assert.equal(response.type, "pong");
    assert.equal(attached.length, 1);
    assert.equal(attached[0].advertised.sessionStart, true);
    assert.equal(attached[0].attachment.getKey(), "host-key");
    assert.equal(attached[0].attachment.getHostId(), hostId);

    const requestId = randomUUID();
    response = await read(() =>
      peer.send(
        JSON.stringify({ type: "session.start", requestId, harness: "claude-code", project: "app" }),
      ),
    );
    assert.deepEqual(response, {
      type: "session.start.result",
      requestId,
      ok: true,
      sessionId: "session-1",
    });
    assert.equal(starts.length, 1);

    response = await read(() => attached[0].attachment.sendInventory({ ...inventory, profile: "x" }));
    assert.deepEqual(response, { type: "host.inventory", inventory: { ...inventory, profile: "x" } });
    response = await read(() => attached[0].attachment.sendCapabilities());
    assert.equal(response.type, "host.capabilities");
    assert.equal(response.capabilities.sessionStart, true);

    // A frame without a valid request id never reaches the session host.
    peer.send(JSON.stringify({ type: "session.start", requestId: "nope" }));
    response = await read(() => peer.send(JSON.stringify({ type: "ping" })));
    assert.equal(response.type, "pong");
    assert.equal(starts.length, 1);
  } finally {
    desktop.stop();
  }
  assert.equal(detached, 1);
});
