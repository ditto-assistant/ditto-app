const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const { on, once } = require("node:events");
const {
  randomUUID,
  generateKeyPairSync,
  sign: cryptoSign,
  verify: cryptoVerify,
} = require("node:crypto");
const { WebSocketServer } = require("ws");
const { ComputerRelay } = require("../src/computer-relay.cjs");
const {
  createComputerRelayHost,
  isAllowedApiBase,
} = require("../computer-relay-host.cjs");

test("device-bound ComputerRelay performs hello -> auth.challenge -> auth.response -> ready and checks hostId", async (t) => {
  const server = http.createServer();
  const wss = new WebSocketServer({ server });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const rawPub = publicKey.export({ type: "spki", format: "der" }).subarray(12);
  const hostId = randomUUID();
  const leaseID = randomUUID();
  const calls = [];

  const relay = new ComputerRelay({
    apiBase: `http://127.0.0.1:${server.address().port}`,
    uid: "user-1",
    hostId,
    deviceId: "dev-mac-1",
    keyAlg: "ed25519",
    publicKey: rawPub.toString("base64"),
    signChallenge: async (uid, challenge) => {
      assert.equal(uid, "user-1");
      return cryptoSign(null, Buffer.from(challenge), privateKey).toString("base64");
    },
    service: {
      enabled: true,
      createSession: async () => ({
        tools: [{ name: "computer_get_desktop_state" }],
        call: async (name, args) => {
          calls.push({ name, args });
          return { content: [{ type: "text", text: "ok" }] };
        },
        close: () => {},
      }),
    },
  });
  t.after(async () => {
    relay.stop();
    wss.close();
    await new Promise((resolve) => server.close(resolve));
  });

  const linkPromise = relay.link("fixture-bearer-credential-123456");
  const [peer] = await once(wss, "connection");

  const hello = JSON.parse((await once(peer, "message"))[0].toString());
  assert.equal(hello.type, "hello");
  assert.equal(hello.hostId, hostId);
  assert.equal(hello.deviceId, "dev-mac-1");

  const challenge = `ditto-host-auth-v1\nhost:${hostId}\nnonce:abcDEF0123456789_-xyz\npurpose:desktop_computer\nts:1700000000`;
  peer.send(
    JSON.stringify({
      type: "auth.challenge",
      hostId,
      nonce: "abcDEF0123456789_-xyz",
      purpose: "desktop_computer",
      ts: 1700000000,
      challenge,
    }),
  );

  const authResp = JSON.parse((await once(peer, "message"))[0].toString());
  assert.equal(authResp.type, "auth.response");
  assert.ok(
    cryptoVerify(
      null,
      Buffer.from(challenge),
      publicKey,
      Buffer.from(authResp.signature, "base64"),
    ),
  );

  peer.send(
    JSON.stringify({
      type: "ready",
      leaseID,
      hostId,
      computerId: `host:${hostId}`,
    }),
  );

  const st = await linkPromise;
  assert.equal(st.connected, true);
  assert.equal(st.hostId, hostId);
  assert.equal(st.computerId, `host:${hostId}`);

  // Mismatched hostId frame must be refused without executing.
  const wrongId = randomUUID();
  const wrongReplyP = once(peer, "message");
  peer.send(
    JSON.stringify({
      id: wrongId,
      turnID: randomUUID(),
      hostId: randomUUID(),
      method: "open",
      deadline: Math.floor(Date.now() / 1000) + 60,
    }),
  );
  const wrongReply = JSON.parse((await wrongReplyP)[0].toString());
  assert.equal(wrongReply.id, wrongId);
  assert.equal(wrongReply.errCode, "host_mismatch");
  assert.equal(calls.length, 0);

  // Matching hostId frame executes cleanly.
  const turnID = randomUUID();
  const openReplyP = once(peer, "message");
  peer.send(
    JSON.stringify({
      id: randomUUID(),
      turnID,
      hostId,
      method: "open",
      deadline: Math.floor(Date.now() / 1000) + 60,
    }),
  );
  const openReply = JSON.parse((await openReplyP)[0].toString());
  assert.ok(openReply.result);

  const callReplyP = once(peer, "message");
  peer.send(
    JSON.stringify({
      id: randomUUID(),
      turnID,
      hostId,
      method: "call",
      params: { name: "computer_get_desktop_state", arguments: {} },
      deadline: Math.floor(Date.now() / 1000) + 60,
    }),
  );
  const callReply = JSON.parse((await callReplyP)[0].toString());
  assert.equal(callReply.error, undefined);
  assert.equal(calls.length, 1);
});

test("device-bound ComputerRelay invokes onRevoked on close 4403", async (t) => {
  const server = http.createServer();
  const wss = new WebSocketServer({ server });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  let revokedUid = "";
  const relay = new ComputerRelay({
    apiBase: `http://127.0.0.1:${server.address().port}`,
    uid: "user-revoked",
    hostId: randomUUID(),
    deviceId: "dev-revoked",
    onRevoked: (uid) => {
      revokedUid = uid;
    },
    service: { enabled: true, createSession: async () => ({ tools: [], close: () => {} }) },
  });
  t.after(async () => {
    relay.stop();
    wss.close();
    await new Promise((resolve) => server.close(resolve));
  });

  const p = relay.link("fixture-bearer-credential-123456").catch(() => {});
  const [peer] = await once(wss, "connection");
  await once(peer, "message"); // hello
  peer.close(4403, "device revoked");
  await p;
  assert.equal(revokedUid, "user-revoked");
  assert.equal(relay.status().revoked, true);
});

test("computer-relay-host enforces strict API allowlist, local STOP, account switch, unlink reset, and suspend", async (t) => {
  assert.equal(isAllowedApiBase("https://api.heyditto.ai", false), true);
  assert.equal(isAllowedApiBase("https://staging-api.heyditto.ai", false), true);
  assert.equal(isAllowedApiBase("https://pr-42-api.heyditto.ai", false), true);
  assert.equal(isAllowedApiBase("https://random.heyditto.ai", false), false);
  assert.equal(isAllowedApiBase("https://api.heyditto.ai:8443", false), false);
  assert.equal(isAllowedApiBase("https://user:pw@api.heyditto.ai", false), false);
  assert.equal(isAllowedApiBase("https://api.heyditto.ai?x=1", false), false);
  assert.equal(isAllowedApiBase("https://evil.example.com", false), false);
  assert.equal(isAllowedApiBase("http://127.0.0.1:3400", false), false);
  assert.equal(isAllowedApiBase("http://127.0.0.1:3400", true), true);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-relay-host-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const stoppedHost = createComputerRelayHost({
    userDataDir: tmpDir,
    allowLocal: true,
    getComputerService: () => ({
      enabled: true,
      localPolicy: { status: () => ({ localStopped: true }) },
    }),
  });
  t.after(() => stoppedHost.close());

  const res = await stoppedHost.handle(
    "link",
    "u-1",
    "fixture-bearer-credential-123456",
    "http://127.0.0.1:3400",
  );
  assert.equal(res.ok, true);
  assert.equal(res.value.connected, false);
  assert.equal(res.value.localStopped, true);

  // Account switch replaces existing relay; suspend prevents relink until resume; unlink clears terminal flags.
  const server = http.createServer();
  const wss = new WebSocketServer({ server });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const apiBase = `http://127.0.0.1:${server.address().port}`;
  const seenAuth = [];
  wss.on("connection", (peer, req) => {
    seenAuth.push(req.headers.authorization);
    peer.once("message", () => {
      peer.send(JSON.stringify({ type: "ready", leaseID: randomUUID() }));
    });
  });
  t.after(async () => {
    wss.close();
    await new Promise((resolve) => server.close(resolve));
  });

  const host = createComputerRelayHost({
    userDataDir: tmpDir,
    allowLocal: true,
    getDeviceIdentity: async (uid) => ({
      hasKey: true,
      deviceId: "dev-switch",
      hostId: uid === "u-A" ? "11111111-1111-1111-1111-111111111111" : "22222222-2222-2222-2222-222222222222",
      keyAlg: "ed25519",
      publicKey: "pub",
    }),
    getComputerService: () => ({
      enabled: true,
      createSession: async () => ({ tools: [], close: () => {} }),
    }),
  });
  t.after(() => host.close());

  const linkA = await host.handle("link", "u-A", "token-account-A-1234567890", apiBase);
  assert.equal(linkA.value.connected, true);
  const linkB = await host.handle("link", "u-B", "token-account-B-1234567890", apiBase);
  assert.equal(linkB.value.connected, true);
  assert.deepEqual(seenAuth, [
    "Bearer token-account-A-1234567890",
    "Bearer token-account-B-1234567890",
  ]);

  host.stopForSuspend();
  assert.equal(host.status().suspended, true);
  assert.equal(host.status().connected, false);
  const whileSuspended = await host.handle("link", "u-B", "token-account-B-1234567890", apiBase);
  assert.equal(whileSuspended.value.suspended, true);
  assert.equal(whileSuspended.value.connected, false);
  assert.equal(seenAuth.length, 2);

  await host.resumeAfterSuspend();
  assert.equal(host.status().suspended, false);
  assert.equal(host.status().connected, true);

  // Unlink clears terminal flags even if relay previously set authFailed.
  await host.handle("link", "u-B", "token-account-B-1234567890", "https://evil.example.com");
  assert.equal(host.status().authFailed, true);
  const unlinked = await host.handle("unlink");
  assert.equal(unlinked.value.authFailed, false);
  assert.equal(unlinked.value.revoked, false);
});

test("live screen uses the enabled helper alone over an authenticated relay", async t => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-screen-"));
  const server = http.createServer();
  const wss = new WebSocketServer({ server });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  let peer, closed = 0, calls = 0, parentChecks = 0;
  const service = {
    enabled: true,
    status: async () => ({ enabled: true, permissionsChecked: true, screenRecording: true, accessibility: true }),
    createSession: async () => ({
      close: () => closed++,
      call: async (name, args) => {
        calls++;
        assert.equal(name, "computer_get_desktop_state");
        assert.deepEqual(args, {});
        return { content: [{type: "image", mimeType: "image/png", data: "cG5n"}], structuredContent: {scale_factor: 2} };
      },
    }),
  };
  const host = createComputerRelayHost({
    userDataDir: tmpDir, allowLocal: true, getComputerService: () => service,
    getDeviceIdentity: async () => ({hasKey: true, deviceId: "fixture", hostId: randomUUID(), keyAlg: "ed25519", publicKey: "pub"}),
    getScreenPermissionStatus: () => { parentChecks++; return "denied"; },
    helperImage: { createFromBuffer: bytes => ({
      isEmpty: () => bytes.toString() !== "png",
      getSize: () => ({width: 3200, height: 2000}),
      resize: ({width, height}) => ({ getSize: () => ({width, height}), toJPEG: q => Buffer.from("jpeg" + q) }),
    }) },
  });
  t.after(() => {
    host.close();
    peer?.terminate();
    wss.close();
    server.close();
    fs.rmSync(tmpDir, {recursive:true,force:true});
  });
  wss.on("connection", socket => {
    peer = socket;
    socket.once("message", () => socket.send(JSON.stringify({type: "ready", leaseID: randomUUID()})));
  });
  const linked = await host.handle("link", "user", "fixture-bearer-credential-123456", "http://127.0.0.1:" + server.address().port);
  assert.equal(linked.value.connected, true);
  const streamId = randomUUID();
  // Buffer both events even if the status and first frame arrive together.
  const messages = on(peer, "message", { signal: AbortSignal.timeout(7000) });
  t.after(async () => { await messages.return(); });
  const next = async () => JSON.parse(String((await messages.next()).value[0]));
  peer.send(JSON.stringify({type:"live.start", streamId, maxWidth:1280, maxHeight:720, quality:65}));
  assert.equal((await next()).status, "streaming");
  const frame = await next();
  assert.equal(frame.type, "live.frame");
  assert.deepEqual([frame.width, frame.height, frame.scaleFactor], [1152,720,2]);
  assert.equal(Buffer.from(frame.data, "base64").toString(), "jpeg65");
  assert.equal(parentChecks, 0);
  assert.ok(calls > 0);
  host.stopForSuspend();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closed, 1);
});
