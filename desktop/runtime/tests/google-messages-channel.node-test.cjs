const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { ChannelRuntime } = require("../channel-host.cjs");
const { GoogleMessagesChannel } = require("../src/google-messages-channel.cjs");

function createInMemoryVault(available = true) {
  let record = null;
  return {
    available: () => available,
    read: () => (record ? { ...record } : null),
    save: (next) => {
      if (!available) throw new Error("OS keychain encryption is unavailable.");
      record = { ...next };
    },
    clear: () => {
      record = null;
    },
  };
}

async function createLoopbackBridgeStub() {
  const token = crypto.randomBytes(32).toString("hex");
  const state = {
    pairPolls: 0,
    nextEmoji: "🚀",
    nextQr: "https://messages.google.com/web/qr/test-code",
    syncCalls: 0,
    sendCalls: [],
    failNextSendWith502: false,
    threads: [
      {
        threadId: "conv-1",
        threadName: "Alice",
        threadKind: "dm",
        lastMessageAt: "2026-11-29T10:01:00.000Z",
      },
    ],
    messages: [
      {
        threadId: "conv-1",
        threadName: "Alice",
        threadKind: "dm",
        messageId: "gm-m1",
        timestamp: "2026-11-29T10:00:00.000Z",
        text: "Hey from Android!",
        senderId: "+15550001111",
        senderName: "Alice",
        isFromSelf: false,
      },
      {
        threadId: "conv-1",
        threadKind: "dm",
        messageId: "gm-m2",
        timestamp: "2026-11-29T10:01:00.000Z",
        text: "Works over loopback",
        senderId: "self",
        senderName: "You",
        isFromSelf: true,
      },
    ],
  };

  const server = http.createServer((req, res) => {
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
      return;
    }
    if (req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      const creds = body.credentials || {};

      if (req.url === "/v1/connect") {
        if (creds.poll === "1") {
          state.pairPolls += 1;
          if (state.pairPolls === 1) {
            // Simulate a transient 503 on the first poll to verify pairing retries cleanly.
            res.writeHead(503, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "temporary bridge hiccup" }));
            return;
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              credentials: { session: "opaque-sealed-bridge-session-secret" },
              displayName: "Pixel 9 Pro",
            }),
          );
          return;
        }
        if (creds.method === "qr") {
          state.pairPolls = 0;
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              challenge: {
                kind: "qr",
                prompt: state.nextQr,
                state: { flowID: "flow-qr-1" },
              },
            }),
          );
          return;
        }
        if (creds.method === "google") {
          const parsedCookies = JSON.parse(creds.cookies || "{}");
          assert.ok(parsedCookies.SID, "Google sign-in cookies forwarded locally");
          state.pairPolls = 0;
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              challenge: {
                kind: "emoji",
                prompt: state.nextEmoji,
                state: { flowID: "flow-gaia-1" },
              },
            }),
          );
          return;
        }
      }

      if (req.url === "/v1/sync") {
        state.syncCalls += 1;
        assert.equal(creds.session, "opaque-sealed-bridge-session-secret");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            threads: state.threads,
            messages: state.messages,
            nextCursor: `cursor-${state.messages.length}`,
            hasMore: false,
          }),
        );
        return;
      }

      if (req.url === "/v1/send") {
        assert.equal(creds.session, "opaque-sealed-bridge-session-secret");
        state.sendCalls.push(body);
        if (state.failNextSendWith502) {
          state.failNextSendWith502 = false;
          res.writeHead(502, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "transient upstream disconnect" }));
          return;
        }
        const sent = {
          threadId: body.threadId,
          threadName: "Alice",
          threadKind: "dm",
          messageId: `gm-sent-${state.sendCalls.length}`,
          timestamp: new Date(
            Date.parse("2026-11-29T10:02:00.000Z") + state.sendCalls.length * 1000,
          ).toISOString(),
          text: body.text,
          senderId: "self",
          senderName: "You",
          isFromSelf: true,
        };
        state.messages.push(sent);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ message: sent }));
        return;
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  let stoppedCount = 0;

  const sidecar = {
    isConfigured: () => true,
    isRunning: () => true,
    ensureRunning: async () => ({ port, token }),
    request: async (endpointPath, body) => {
      const response = await fetch(`http://127.0.0.1:${port}${endpointPath}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
      const parsed = await response.json();
      if (!response.ok) {
        const err = new Error(parsed.error || `HTTP ${response.status}`);
        err.httpStatus = response.status;
        throw err;
      }
      return parsed;
    },
    stop: async () => {
      stoppedCount += 1;
    },
    close: async () => {
      stoppedCount += 1;
    },
    getStoppedCount: () => stoppedCount,
  };

  return {
    state,
    sidecar,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("GoogleMessagesChannel pairs with Google emoji flow, seals session in vault, syncs, paginates, sends with SendClaims fencing, and cleans up on logout", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-gm-channel-test-"));
  const stub = await createLoopbackBridgeStub();
  const vault = createInMemoryVault(true);
  const events = [];
  let resolveLoginCompleted;
  const loginCompleted = new Promise((resolve) => {
    resolveLoginCompleted = resolve;
  });

  const runtime = new ChannelRuntime({
    home,
    binaryDir: home,
    allowLocal: true,
    emit: (event) => {
      events.push(event);
      if (event?.service === "googlemessages" && event?.event === "login.completed") {
        resolveLoginCompleted(event);
      }
    },
    googleMessagesDeps: {
      sidecar: stub.sidecar,
      vault,
      pollIntervalMs: 10,
      syncMinIntervalMs: 0,
      signIn: async () => ({
        ok: true,
        cookies: { SID: "fake-sid", HSID: "fake-hsid" },
      }),
      cancelSignIn: () => {},
    },
  });

  try {
    // Initially disconnected.
    const initial = await runtime.call("status", "googlemessages");
    assert.equal(initial.connected, false);
    assert.equal(initial.configured, true);

    // Start Google Account + emoji pairing.
    const started = await runtime.call("login", "googlemessages", { method: "google" });
    assert.equal(started.connected, false);
    assert.equal(started.loginPending, true);
    assert.equal(started.pairingMethod, "google");
    assert.equal(started.pairingEmoji, "🚀");

    // Wait for background poll to emit login.completed.
    await loginCompleted;
    const afterPoll = await runtime.call("status", "googlemessages");
    assert.equal(afterPoll.connected, true);
    assert.equal(afterPoll.loginPending, false);
    assert.equal(afterPoll.user.displayName, "Pixel 9 Pro");
    // Session secret must NEVER leak across IPC status responses.
    assert.ok(!JSON.stringify(afterPoll).includes("opaque-sealed-bridge-session-secret"));
    assert.equal(vault.read().session, "opaque-sealed-bridge-session-secret");

    const accountId = afterPoll.user.id;
    assert.ok(accountId.startsWith("gm-"));

    // Conversations & messages sync into local SQLite.
    const conversations = await runtime.call("conversations", "googlemessages");
    assert.equal(conversations.length, 1);
    assert.equal(conversations[0].id, "conv-1");
    assert.equal(conversations[0].title, "Alice");

    const allMessages = await runtime.call("messages", "googlemessages", "conv-1", 50);
    assert.equal(allMessages.length, 2);
    assert.equal(allMessages[0].id, "gm-m1");
    assert.equal(allMessages[1].id, "gm-m2");

    // Pagination with beforeId returns only older messages.
    const older = await runtime.call("messages", "googlemessages", "conv-1", 50, "gm-m2");
    assert.equal(older.length, 1);
    assert.equal(older[0].id, "gm-m1");

    // Send with stable actionId (SendClaims fencing).
    const action1 = crypto.randomUUID();
    const sent = await runtime.call(
      "send",
      "googlemessages",
      "conv-1",
      "Hello locally",
      action1,
      accountId,
    );
    assert.equal(sent.content, "Hello locally");
    assert.equal(sent.id, "gm-sent-1");
    assert.equal(stub.state.sendCalls.length, 1);

    // Retrying the same actionId returns the confirmed receipt without double-sending.
    const retried = await runtime.call(
      "send",
      "googlemessages",
      "conv-1",
      "Hello locally",
      action1,
      accountId,
    );
    assert.equal(retried.id, "gm-sent-1");
    assert.equal(stub.state.sendCalls.length, 1);

    // Uncertain failure on HTTP 502 marks the claim uncertain and blocks blind duplicate sends on retry.
    const action2 = crypto.randomUUID();
    stub.state.failNextSendWith502 = true;
    await assert.rejects(
      runtime.call("send", "googlemessages", "conv-1", "Might deliver", action2, accountId),
      /transient upstream disconnect/i,
    );
    assert.equal(stub.state.sendCalls.length, 2);
    await assert.rejects(
      runtime.call("send", "googlemessages", "conv-1", "Might deliver", action2, accountId),
      /Delivery is uncertain/i,
    );
    // Still only 2 bridge /v1/send calls (no blind double-send on uncertain retry).
    assert.equal(stub.state.sendCalls.length, 2);

    // Sending with a mismatched accountId is refused.
    await assert.rejects(
      runtime.call(
        "send",
        "googlemessages",
        "conv-1",
        "Wrong account",
        crypto.randomUUID(),
        "gm-wrong-account",
      ),
      /account/i,
    );

    // Knowledge packet creation works for local googlemessages and binds accountId.
    const packet = await runtime.call("packet", "googlemessages", "conv-1", accountId);
    assert.ok(packet.messageCount >= 3);
    assert.match(fs.readFileSync(packet.path, "utf8"), /Alice/);
    await assert.rejects(
      runtime.call("packet", "googlemessages", "conv-1", "gm-stale-account"),
      /account/i,
    );

    // Opt-in cloud sync selection works for googlemessages.
    const syncStatuses = await runtime.syncCall(
      "select",
      "uid-test-1",
      "googlemessages",
      "conv-1",
      true,
      accountId,
    );
    assert.equal(syncStatuses.length, 1);
    assert.equal(syncStatuses[0].provider, "googlemessages");

    // Account switch helper stops sidecar cleanly.
    const beforeStop = stub.sidecar.getStoppedCount();
    await runtime.stopGoogleMessagesSidecar();
    assert.equal(stub.sidecar.getStoppedCount(), beforeStop + 1);

    // Logout clears vault, wipes SQLite cache, and stops sidecar.
    const loggedOut = await runtime.call("logout", "googlemessages");
    assert.equal(loggedOut.connected, false);
    assert.equal(vault.read(), null);
    assert.equal((await runtime.call("conversations", "googlemessages")).length, 0);
    assert.equal(stub.sidecar.getStoppedCount(), beforeStop + 2);
  } finally {
    await runtime.close();
    await stub.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("GoogleMessagesChannel supports QR fallback and cancel-login cleanly", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-gm-qr-test-"));
  const stub = await createLoopbackBridgeStub();
  const vault = createInMemoryVault(true);
  let signInCancelCalled = 0;

  const runtime = new ChannelRuntime({
    home,
    binaryDir: home,
    allowLocal: true,
    emit: () => {},
    googleMessagesDeps: {
      sidecar: stub.sidecar,
      vault,
      pollIntervalMs: 60_000,
      syncMinIntervalMs: 0,
      signIn: async () => ({ ok: false, code: "closed" }),
      cancelSignIn: () => {
        signInCancelCalled += 1;
      },
    },
  });

  try {
    const qrStart = await runtime.call("login", "googlemessages", { method: "qr" });
    assert.equal(qrStart.connected, false);
    assert.equal(qrStart.loginPending, true);
    assert.equal(qrStart.pairingMethod, "qr");
    assert.match(qrStart.qrDataUrl || "", /^data:image\/png;base64,/);

    signInCancelCalled = 0;
    const cancelled = await runtime.call("cancel-login", "googlemessages");
    assert.equal(cancelled.loginPending, false);
    assert.equal(signInCancelCalled, 1);
  } finally {
    await runtime.close();
    await stub.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("GoogleMessagesChannel rolls back sync_cursor when bridge returns an invalid message", async () => {
  const { GoogleMessagesChannel } = require("../src/google-messages-channel.cjs");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-gm-cursor-rollback-"));
  const vault = createInMemoryVault(true);
  vault.save({
    accountId: "gm-rollback-1",
    displayName: "Pixel 9",
    session: "opaque-session",
  });

  let returnBadBatch = true;
  const channel = new GoogleMessagesChannel({
    stateDir: home,
    vault,
    syncMinIntervalMs: 0,
    sidecar: {
      isConfigured: () => true,
      ensureRunning: async () => ({ port: 12345, token: "t" }),
      stop: async () => {},
      request: async (endpoint) => {
        assert.equal(endpoint, "/v1/sync");
        if (returnBadBatch) {
          return {
            threads: [
              {
                threadId: "conv-1",
                threadName: "Alice",
                threadKind: "direct",
                lastMessageAt: "2026-11-29T10:00:00Z",
              },
            ],
            messages: [
              {
                messageId: "gm-good-1",
                threadId: "conv-1",
                text: "Valid message",
                timestamp: "2026-11-29T10:00:00Z",
              },
              {
                messageId: "",
                threadId: "conv-1",
                text: "Missing ID should roll back batch",
                timestamp: "not-a-timestamp",
              },
            ],
            nextCursor: "cursor-should-not-commit",
          };
        }
        return {
          threads: [
            {
              threadId: "conv-1",
              threadName: "Alice",
              threadKind: "direct",
              lastMessageAt: "2026-11-29T10:01:00Z",
            },
          ],
          messages: [
            {
              messageId: "gm-good-1",
              threadId: "conv-1",
              text: "Valid message",
              timestamp: "2026-11-29T10:00:00Z",
            },
          ],
          nextCursor: "cursor-clean-1",
        };
      },
    },
  });

  try {
    await assert.rejects(
      channel.syncNow({ force: true }),
      /without an id, thread, or readable timestamp/i,
    );
    assert.equal(channel.getMeta("sync_cursor"), "");

    returnBadBatch = false;
    const ok = await channel.syncNow({ force: true });
    assert.equal(ok.synced, true);
    assert.equal(channel.getMeta("sync_cursor"), "cursor-clean-1");
  } finally {
    channel.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("ChannelRuntime forwards resolved googlemessages accountId and rejects reads when account swaps before adapter read", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-gm-acct-read-"));
  const vault = createInMemoryVault(true);
  vault.save({
    accountId: "gm-acct-A",
    displayName: "Phone A",
    session: "session-A",
  });

  const runtime = new ChannelRuntime({
    home,
    binaryDir: home,
    allowLocal: true,
    emit: () => {},
    googleMessagesDeps: {
      vault,
      syncMinIntervalMs: 0,
      sidecar: {
        isConfigured: () => true,
        ensureRunning: async () => ({ port: 12345, token: "t" }),
        stop: async () => {},
        request: async () => ({ threads: [], messages: [], nextCursor: "c1" }),
      },
    },
  });

  try {
    // Swap the active vault account right after resolveReadAccount returns gm-acct-A
    // and before the adapter reads conversations or messages.
    const origResolve = runtime.resolveReadAccount.bind(runtime);
    runtime.resolveReadAccount = async (service, requested) => {
      const resolved = await origResolve(service, requested);
      vault.save({
        accountId: "gm-acct-B",
        displayName: "Phone B",
        session: "session-B",
      });
      return resolved;
    };

    await assert.rejects(
      runtime.call("conversations", "googlemessages"),
      /local account changed/i,
    );

    vault.save({
      accountId: "gm-acct-A",
      displayName: "Phone A",
      session: "session-A",
    });
    await assert.rejects(
      runtime.call("messages", "googlemessages", "conv-1", 50),
      /local account changed/i,
    );
  } finally {
    await runtime.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("GoogleMessagesChannel uses catalog-first sync, on-demand thread fetch with scroll-up pagination, and respects 429 rate-limit backoff", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-gm-strategic-"));
  const vault = createInMemoryVault(true);
  vault.save({
    accountId: "gm-acct-1",
    displayName: "Pixel 9",
    session: "session-1",
  });

  const { GoogleMessagesChannel } = require("../src/google-messages-channel.cjs");
  let nowMs = Date.parse("2026-12-02T12:00:00.000Z");
  const calls = [];
  let rateLimitNext = false;

  const channel = new GoogleMessagesChannel({
    stateDir: home,
    vault,
    now: () => nowMs,
    syncMinIntervalMs: 0,
    threadFetchMinIntervalMs: 5000,
    backgroundSyncIntervalMs: 0,
    sidecar: {
      isConfigured: () => true,
      ensureRunning: async () => ({ port: 12345, token: "t" }),
      stop: async () => {},
      close: async () => {},
      request: async (endpoint, body) => {
        calls.push({ endpoint, body });
        if (rateLimitNext) {
          rateLimitNext = false;
          const err = new Error("Google Messages is temporarily rate-limiting requests");
          err.httpStatus = 429;
          err.retryAfterSeconds = 45;
          throw err;
        }
        if (endpoint === "/v1/sync") {
          return {
            threads: [
              {
                threadId: "conv-1",
                threadName: "Alex",
                threadKind: "dm",
                lastMessageAt: "2026-12-02T11:55:00.000Z",
              },
              {
                threadId: "conv-old",
                threadName: "Old Contact",
                threadKind: "dm",
                lastMessageAt: "2025-05-01T10:00:00.000Z",
              },
            ],
            messages: [],
            nextCursor: "cur-live-1",
          };
        }
        if (endpoint === "/v1/thread-messages") {
          if (body.threadId === "conv-old" && !body.cursor) {
            return {
              thread: {
                threadId: "conv-old",
                threadName: "Old Contact",
                threadKind: "dm",
                lastMessageAt: "2025-05-01T10:00:00.000Z",
              },
              messages: [
                {
                  threadId: "conv-old",
                  messageId: "m-2",
                  timestamp: "2025-05-01T10:00:00.000Z",
                  text: "Page 1 msg",
                  senderName: "Old Contact",
                  isFromSelf: false,
                },
              ],
              nextCursor: "page-2-cursor",
              hasMore: true,
            };
          }
          if (body.threadId === "conv-old" && body.cursor === "page-2-cursor") {
            return {
              messages: [
                {
                  threadId: "conv-old",
                  messageId: "m-1",
                  timestamp: "2025-04-30T10:00:00.000Z",
                  text: "Page 2 older msg",
                  senderName: "Old Contact",
                  isFromSelf: false,
                },
              ],
              nextCursor: "",
              hasMore: false,
            };
          }
        }
        throw new Error(`unexpected request ${endpoint}`);
      },
    },
  });

  try {
    // 1. Initial conversations() uses catalog mode to load contacts without crawling messages.
    const convs = await channel.conversations("gm-acct-1");
    assert.equal(convs.length, 2);
    assert.equal(calls[0].endpoint, "/v1/sync");
    assert.equal(calls[0].body.mode, "catalog");

    // 2. Tapping an old contact calls /v1/thread-messages directly and exposes hasMoreOlder=true.
    const firstPage = await channel.messages("conv-old", 50, "", "gm-acct-1");
    assert.equal(firstPage.length, 1);
    assert.equal(firstPage[0].id, "m-2");
    assert.equal(firstPage[0].hasMoreOlder, true);
    assert.equal(calls[1].endpoint, "/v1/thread-messages");
    assert.equal(calls[1].body.threadId, "conv-old");

    // 3. Scrolling up (beforeId) fetches the next older page using stored thread_sync cursor.
    const olderPage = await channel.messages("conv-old", 50, "m-2", "gm-acct-1");
    assert.equal(olderPage.length, 1);
    assert.equal(olderPage[0].id, "m-1");
    assert.equal(olderPage[0].hasMoreOlder, false);
    assert.equal(calls[2].endpoint, "/v1/thread-messages");
    assert.equal(calls[2].body.cursor, "page-2-cursor");

    // 4. A 429 rate-limit response sets cooldown so non-forced syncs and forced thread fetches back off instead of hammering.
    rateLimitNext = true;
    await assert.rejects(channel.syncNow({ force: true, mode: "live" }), /rate-limiting/i);
    const statusDuringLimit = await channel.status();
    assert.equal(statusDuringLimit.connected, true);
    assert.match(statusDuringLimit.detail, /rate-limited/i);

    const callsBeforeBackoff = calls.length;
    const skipped = await channel.syncNow({ mode: "live" });
    assert.equal(skipped.rateLimited, true);
    const forcedThreadDuringLimit = await channel.fetchThreadMessages("conv-recent", {
      force: true,
    });
    assert.equal(forcedThreadDuringLimit.rateLimited, true);
    await assert.rejects(
      channel.fetchThreadMessages("conv-recent", { cursor: "older-cursor", force: true }),
      /rate-limiting/i,
    );
    assert.equal(calls.length, callsBeforeBackoff);

    // After 45s cooldown elapses, sync resumes cleanly.
    nowMs += 46_000;
    const resumed = await channel.syncNow({ mode: "live" });
    assert.equal(resumed.synced, true);
  } finally {
    await channel.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("GoogleMessagesChannel keeps fetching short cursor pages and propagates errors or account switches", async () => {
  const { GoogleMessagesChannel } = require("../src/google-messages-channel.cjs");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-gm-pagination-"));
  let currentAccountId = "gm-acct-1";
  let failCursor = "";
  let switchOnCursor = "";
  const channel = new GoogleMessagesChannel({
    stateDir: home,
    syncMinIntervalMs: 0,
    threadFetchMinIntervalMs: 0,
    backgroundSyncIntervalMs: 0,
    vault: {
      available: () => true,
      read: () => ({ accountId: currentAccountId, session: "tok" }),
      save: () => {},
      clear: () => {},
    },
    sidecar: {
      isConfigured: () => true,
      ensureRunning: async () => ({ port: 12345, token: "t" }),
      stop: async () => {},
      close: async () => {},
      request: async (endpoint, body) => {
        assert.equal(endpoint, "/v1/thread-messages");
        if (!body.cursor) {
          return {
            messages: [
              {
                threadId: "conv-1",
                messageId: "m-4",
                timestamp: "2026-12-02T10:04:00.000Z",
                text: "Msg 4",
                senderName: "Alex",
                isFromSelf: false,
              },
            ],
            nextCursor: "c-3",
            hasMore: true,
          };
        }
        if (body.cursor === failCursor) {
          const err = new Error("bridge timeout");
          err.httpStatus = 503;
          throw err;
        }
        if (body.cursor === switchOnCursor) {
          currentAccountId = "gm-acct-2";
          return { messages: [], nextCursor: "", hasMore: false };
        }
        if (body.cursor === "c-3") {
          return {
            messages: [
              {
                threadId: "conv-1",
                messageId: "m-3",
                timestamp: "2026-12-02T10:03:00.000Z",
                text: "Msg 3",
                senderName: "Alex",
                isFromSelf: false,
              },
            ],
            nextCursor: "c-2",
            hasMore: true,
          };
        }
        if (body.cursor === "c-2") {
          return {
            messages: [
              {
                threadId: "conv-1",
                messageId: "m-2",
                timestamp: "2026-12-02T10:02:00.000Z",
                text: "Msg 2",
                senderName: "Alex",
                isFromSelf: false,
              },
            ],
            nextCursor: "c-1",
            hasMore: true,
          };
        }
        return { messages: [], nextCursor: "", hasMore: false };
      },
    },
  });

  try {
    const latest = await channel.messages("conv-1", 2, "", "gm-acct-1");
    assert.equal(latest.length, 1);
    assert.equal(latest[0].hasMoreOlder, true);

    // Fails when cursor fetch throws and no cached older rows exist (must not return []).
    failCursor = "c-3";
    await assert.rejects(channel.messages("conv-1", 2, "m-4", "gm-acct-1"), /bridge timeout/);
    failCursor = "";

    // Fetches multiple short cursor pages until limit (2) is satisfied and keeps hasMoreOlder=true.
    const older = await channel.messages("conv-1", 2, "m-4", "gm-acct-1");
    assert.deepEqual(
      older.map((m) => m.id),
      ["m-2", "m-3"],
    );
    assert.equal(older[0].hasMoreOlder, true);

    // Account change mid-pagination must throw even if cached rows existed before the fetch.
    switchOnCursor = "c-1";
    await assert.rejects(
      channel.messages("conv-1", 5, "m-4", "gm-acct-1"),
      /local account changed/i,
    );
  } finally {
    await channel.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("GoogleMessagesChannel persists archived state, downloads encrypted media via ChannelRuntime without leaking keys, and uploads attachments", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-gm-media-"));
  const vault = createInMemoryVault(true);
  vault.save({
    accountId: "gm-acct-media",
    displayName: "user@example.com",
    session: "sealed-session-1",
  });

  let downloadCalls = 0;
  let lastSendBody = null;
  const runtime = new ChannelRuntime({
    home,
    binaryDir: home,
    allowLocal: true,
    emit: () => {},
    googleMessagesDeps: {
      vault,
      syncMinIntervalMs: 0,
      threadFetchMinIntervalMs: 0,
      backgroundSyncIntervalMs: 0,
      sidecar: {
        isConfigured: () => true,
        ensureRunning: async () => ({ port: 12345, token: "t" }),
        stop: async () => {},
        close: async () => {},
        request: async (endpoint, body) => {
          if (endpoint === "/v1/sync") {
            return {
              threads: [
                {
                  threadId: "conv-active",
                  threadName: "Wife Romanee",
                  threadKind: "dm",
                  lastMessageAt: "2026-12-02T12:00:00.000Z",
                  archived: false,
                },
                {
                  threadId: "conv-spam",
                  threadName: "37994",
                  threadKind: "dm",
                  lastMessageAt: "2026-12-02T11:50:00.000Z",
                  archived: true,
                },
              ],
              messages: [],
              nextCursor: "cur-1",
            };
          }
          if (endpoint === "/v1/thread-messages") {
            return {
              messages: [
                {
                  threadId: "conv-active",
                  messageId: "m-photo",
                  timestamp: "2026-12-02T12:00:00.000Z",
                  text: "Look at this",
                  senderName: "Wife Romanee",
                  isFromSelf: false,
                  replyToMessageId: "m-parent",
                  attachments: [
                    {
                      type: "image",
                      name: "PXL_1234.jpg",
                      contentType: "image/jpeg",
                      size: 4200,
                      width: 800,
                      height: 600,
                      mediaId: "media-xyz",
                      decryptionKey: "c2VjcmV0LWtleQ==",
                    },
                  ],
                },
              ],
              nextCursor: "",
              hasMore: false,
            };
          }
          if (endpoint === "/v1/send") {
            lastSendBody = body;
            return {
              message: {
                threadId: "conv-active",
                messageId: "m-sent-1",
                timestamp: "2026-12-02T12:05:00.000Z",
                text: body.text || "",
                senderName: "You",
                isFromSelf: true,
                attachments: [
                  {
                    type: "image",
                    name: "reply.png",
                    contentType: "image/png",
                    mediaId: "uploaded-1",
                    decryptionKey: "dXBsb2FkLWtleQ==",
                  },
                ],
              },
            };
          }
          throw new Error(`unexpected endpoint ${endpoint}`);
        },
        requestBinary: async (endpoint, body) => {
          assert.equal(endpoint, "/v1/media/download");
          assert.equal(body.mediaId, "media-xyz");
          assert.equal(body.decryptionKey, "c2VjcmV0LWtleQ==");
          downloadCalls += 1;
          return {
            bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
            contentType: "image/jpeg",
          };
        },
      },
    },
  });

  try {
    const convs = await runtime.call("conversations", "googlemessages");
    assert.equal(convs.length, 2);
    assert.equal(convs.find((c) => c.id === "conv-active").archived, false);
    assert.equal(convs.find((c) => c.id === "conv-spam").archived, true);

    const msgs = await runtime.call("messages", "googlemessages", "conv-active", 50);
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0].replyToId, "m-parent");
    const att = msgs[0].attachments[0];
    assert.equal(att.filename, "PXL_1234.jpg");
    assert.equal(att.contentType, "image/jpeg");
    assert.equal(att.decryptionKey, undefined, "decryptionKey must never leak to renderer");
    assert.equal(att.mediaId, undefined, "mediaId must never leak to renderer");
    assert.match(att.url, /^local-media:\/\/googlemessages\/conv-active\/m-photo\//);

    // Fetch decrypted attachment through ChannelRuntime twice -> second hit comes from disk cache.
    const fetched1 = await runtime.call("fetch-attachment", "googlemessages", att.url);
    assert.equal(fetched1.contentType, "image/jpeg");
    assert.deepEqual(Array.from(fetched1.bytes), [0xff, 0xd8, 0xff, 0xe0]);
    const fetched2 = await runtime.call("fetch-attachment", "googlemessages", att.url);
    assert.deepEqual(Array.from(fetched2.bytes), [0xff, 0xd8, 0xff, 0xe0]);
    assert.equal(downloadCalls, 1);

    // Send attachment-only message through ChannelRuntime.
    const sent = await runtime.call(
      "send",
      "googlemessages",
      "conv-active",
      "",
      "11111111-1111-4111-8111-111111111111",
      "gm-acct-media",
      undefined,
      {
        attachments: [
          {
            name: "reply.png",
            bytes: new Uint8Array([137, 80, 78, 71]),
            contentType: "image/png",
          },
        ],
      },
    );
    assert.equal(lastSendBody.attachments.length, 1);
    assert.equal(lastSendBody.attachments[0].name, "reply.png");
    assert.equal(
      lastSendBody.attachments[0].data,
      Buffer.from([137, 80, 78, 71]).toString("base64"),
    );
    assert.equal(sent.attachments[0].decryptionKey, undefined);
    assert.match(sent.attachments[0].url, /^local-media:\/\/googlemessages\/conv-active\/m-sent-1\//);
  } finally {
    await runtime.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("GoogleMessagesChannel skips caching thumbnail fallbacks, evicts bounded media cache, and preserves large keyless sent uploads", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-gm-media-bounds-"));
  const vault = createInMemoryVault(true);
  vault.save({
    accountId: "gm-acct-bounds",
    displayName: "user@example.com",
    session: "sealed-session-bounds",
  });

  let primaryAttempts = 0;
  let sendCounter = 0;
  const channel = new GoogleMessagesChannel({
    stateDir: home,
    vault,
    syncMinIntervalMs: 0,
    threadFetchMinIntervalMs: 0,
    backgroundSyncIntervalMs: 0,
    maxMediaCacheBytes: 6 * 1024 * 1024,
    maxMediaCacheFiles: 3,
    sidecar: {
      isConfigured: () => true,
      ensureRunning: async () => ({ port: 12345, token: "t" }),
      stop: async () => {},
      close: async () => {},
      request: async (endpoint, body) => {
        if (endpoint === "/v1/thread-messages") {
          return {
            messages: [
              {
                threadId: "conv-1",
                messageId: "m-thumb",
                timestamp: "2026-12-02T12:00:00.000Z",
                text: "Photo",
                senderName: "Alex",
                isFromSelf: false,
                attachments: [
                  {
                    id: "att-thumb",
                    type: "image",
                    name: "photo.jpg",
                    contentType: "image/jpeg",
                    mediaId: "primary-media",
                    decryptionKey: "cHJpbWFyeQ==",
                    thumbnailMediaId: "thumb-media",
                    thumbnailDecryptionKey: "dGh1bWI=",
                  },
                ],
              },
            ],
            nextCursor: "",
            hasMore: false,
          };
        }
        if (endpoint === "/v1/send") {
          sendCounter += 1;
          if (sendCounter === 1) {
            // Echo with NO attachments at all
            return {
              message: {
                threadId: "conv-1",
                messageId: "m-big-empty-echo",
                timestamp: "2026-12-02T12:05:00.000Z",
                text: body.text || "",
                senderName: "You",
                isFromSelf: true,
              },
            };
          }
          // Echo with keyless attachment entry
          return {
            message: {
              threadId: "conv-1",
              messageId: "m-big-keyless-echo",
              timestamp: "2026-12-02T12:06:00.000Z",
              text: body.text || "",
              senderName: "You",
              isFromSelf: true,
              attachments: [
                {
                  id: "echo-att-1",
                  type: "image",
                  name: "large2.bin",
                  contentType: "application/octet-stream",
                },
              ],
            },
          };
        }
        return { threads: [], messages: [], nextCursor: "" };
      },
      requestBinary: async (_endpoint, body) => {
        if (body.mediaId === "primary-media") {
          primaryAttempts += 1;
          if (primaryAttempts === 1) {
            throw new Error("transient primary failure");
          }
          return { bytes: Buffer.from("FULL-SIZE-BYTES"), contentType: "image/jpeg" };
        }
        if (body.mediaId === "thumb-media") {
          return { bytes: Buffer.from("THUMB-BYTES"), contentType: "image/jpeg" };
        }
        throw new Error(`unexpected mediaId ${body.mediaId}`);
      },
    },
  });

  try {
    const initial = await channel.messages("conv-1", 20, "", "gm-acct-bounds");
    const thumbAttId = initial[0].attachments[0].id;
    // First fetch fails primary and returns thumbnail WITHOUT poisoning cache.
    const first = await channel.fetchAttachment("conv-1", "m-thumb", thumbAttId, "gm-acct-bounds");
    assert.equal(Buffer.from(first.bytes).toString("utf8"), "THUMB-BYTES");
    // Second fetch retries primary and succeeds with full-size bytes.
    const second = await channel.fetchAttachment("conv-1", "m-thumb", thumbAttId, "gm-acct-bounds");
    assert.equal(Buffer.from(second.bytes).toString("utf8"), "FULL-SIZE-BYTES");
    assert.equal(primaryAttempts, 2);

    // Send a 2.5 MiB attachment where the bridge echo omits attachments completely.
    const big1 = Buffer.alloc(2.5 * 1024 * 1024, 0x41);
    const sent1 = await channel.send("conv-1", "", "22222222-2222-4222-8222-222222222222", {
      attachments: [{ name: "large1.bin", bytes: big1, contentType: "application/octet-stream" }],
    });
    assert.equal(sent1.attachments.length, 1);
    assert.match(sent1.attachments[0].url, /^local-media:\/\/googlemessages\/conv-1\/m-big-empty-echo\//);
    assert.equal(sent1.attachments[0].inlineData, undefined);
    const fetchedBig1 = await channel.fetchAttachment(
      "conv-1",
      "m-big-empty-echo",
      sent1.attachments[0].id,
      "gm-acct-bounds",
    );
    assert.equal(fetchedBig1.bytes.byteLength, big1.byteLength);

    // Send a 2.5 MiB attachment where the bridge echo returns a keyless attachment entry.
    const big2 = Buffer.alloc(2.5 * 1024 * 1024, 0x42);
    const sent2 = await channel.send("conv-1", "", "33333333-3333-4333-8333-333333333333", {
      attachments: [{ name: "large2.bin", bytes: big2, contentType: "application/octet-stream" }],
    });
    assert.match(
      sent2.attachments[0].url,
      /^local-media:\/\/googlemessages\/conv-1\/m-big-keyless-echo\/m-big-keyless-echo-att-0$/,
    );
    const fetchedBig2 = await channel.fetchAttachment(
      "conv-1",
      "m-big-keyless-echo",
      sent2.attachments[0].id,
      "gm-acct-bounds",
    );
    assert.equal(fetchedBig2.bytes.byteLength, big2.byteLength);

    // Persisted messages loaded from SQLite must retain local-media URLs without leaking inline bytes.
    const reloaded = await channel.messages("conv-1", 20, "", "gm-acct-bounds");
    const persistedBig1 = reloaded.find((m) => m.id === "m-big-empty-echo");
    const persistedBig2 = reloaded.find((m) => m.id === "m-big-keyless-echo");
    assert.match(
      persistedBig1.attachments[0].url,
      /^local-media:\/\/googlemessages\/conv-1\/m-big-empty-echo\//,
    );
    assert.equal(persistedBig1.attachments[0].localCached, undefined);
    assert.equal(
      persistedBig2.attachments[0].url,
      "local-media://googlemessages/conv-1/m-big-keyless-echo/m-big-keyless-echo-att-0",
    );

    // Bounded media cache eviction: writing 5 distinct 2 MiB files enforces <= 6 MiB & <= 3 files.
    for (let i = 0; i < 5; i += 1) {
      const p = channel.mediaCachePath("gm-acct-bounds", "conv-1", `m-evict-${i}`, "a-1");
      channel.writeMediaCache(p, Buffer.alloc(2 * 1024 * 1024, i + 1));
    }
    const cacheFiles = fs.readdirSync(channel.mediaCacheDir);
    assert.ok(cacheFiles.length <= 3, `expected <= 3 cached files, got ${cacheFiles.length}`);
    const totalCacheBytes = cacheFiles.reduce(
      (sum, name) => sum + fs.statSync(path.join(channel.mediaCacheDir, name)).size,
      0,
    );
    assert.ok(
      totalCacheBytes <= 6 * 1024 * 1024,
      `expected <= 6 MiB cached bytes, got ${totalCacheBytes}`,
    );
  } finally {
    await channel.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("GoogleMessagesChannel preserves localCached attachments across sync upserts, persists cache MIME, skips oversized cache writes, and drops dead local-media URLs after eviction", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-gm-debt-"));
  const vault = createInMemoryVault(true);
  vault.save({
    accountId: "gm-acct-debt",
    displayName: "user@example.com",
    session: "sealed-session-debt",
  });

  let downloadCalls = 0;
  const channel = new GoogleMessagesChannel({
    stateDir: home,
    vault,
    syncMinIntervalMs: 0,
    threadFetchMinIntervalMs: 0,
    backgroundSyncIntervalMs: 0,
    maxMediaCacheBytes: 3 * 1024 * 1024,
    maxMediaCacheFiles: 3,
    sidecar: {
      isConfigured: () => true,
      ensureRunning: async () => ({ port: 12345, token: "t" }),
      stop: async () => {},
      close: async () => {},
      request: async (endpoint, body) => {
        if (endpoint === "/v1/send") {
          return {
            message: {
              threadId: "conv-1",
              messageId: "m-sent-keyless",
              timestamp: "2026-12-02T12:10:00.000Z",
              text: body.text || "",
              senderName: "You",
              isFromSelf: true,
              attachments: [
                {
                  id: "m-sent-keyless-att-0",
                  type: "image",
                  name: "photo",
                },
              ],
            },
          };
        }
        if (endpoint === "/v1/thread-messages") {
          return {
            messages: [
              {
                threadId: "conv-1",
                messageId: "m-sent-keyless",
                timestamp: "2026-12-02T12:10:00.000Z",
                text: "caption",
                senderName: "You",
                isFromSelf: true,
                attachments: [
                  {
                    id: "m-sent-keyless-att-0",
                    type: "image",
                    name: "photo",
                  },
                ],
              },
              {
                threadId: "conv-1",
                messageId: "m-wildcard",
                timestamp: "2026-12-02T12:11:00.000Z",
                text: "",
                senderName: "Alex",
                isFromSelf: false,
                attachments: [
                  {
                    id: "att-wild",
                    type: "image",
                    name: "mystery",
                    mediaId: "m-wild-id",
                    decryptionKey: "d2lsZC1rZXk=",
                  },
                ],
              },
              {
                threadId: "conv-1",
                messageId: "m-huge",
                timestamp: "2026-12-02T12:12:00.000Z",
                text: "",
                senderName: "Alex",
                isFromSelf: false,
                attachments: [
                  {
                    id: "att-huge",
                    type: "file",
                    name: "huge.bin",
                    contentType: "application/octet-stream",
                    mediaId: "m-huge-id",
                    decryptionKey: "aHVnZS1rZXk=",
                  },
                ],
              },
            ],
            nextCursor: "",
            hasMore: false,
          };
        }
        return { threads: [], messages: [], nextCursor: "" };
      },
      requestBinary: async (_endpoint, body) => {
        downloadCalls += 1;
        if (body.mediaId === "m-wild-id") {
          return { bytes: Buffer.from("WEBP-BYTES"), contentType: "image/webp" };
        }
        if (body.mediaId === "m-huge-id") {
          return {
            bytes: Buffer.alloc(3.5 * 1024 * 1024, 0x55),
            contentType: "application/octet-stream",
          };
        }
        throw new Error(`unexpected mediaId ${body.mediaId}`);
      },
    },
  });

  try {
    // 1. Send >2 MiB keyless attachment (localCached only, no inlineData) then refresh thread with keyless echo.
    const sent = await channel.send("conv-1", "caption", "44444444-4444-4444-8444-444444444444", {
      attachments: [
        { name: "photo", bytes: Buffer.alloc(2.1 * 1024 * 1024, 0x33), contentType: "image/png" },
      ],
    });
    assert.match(sent.attachments[0].url, /^local-media:\/\//);

    // Trigger thread refresh which returns keyless metadata for m-sent-keyless.
    await channel.fetchThreadMessages("conv-1", { force: true });
    const afterRefresh = await channel.messages("conv-1", 20, "", "gm-acct-debt");
    const refreshedSent = afterRefresh.find((m) => m.id === "m-sent-keyless");
    assert.match(
      refreshedSent.attachments[0].url,
      /^local-media:\/\/googlemessages\/conv-1\/m-sent-keyless\//,
      "ON CONFLICT upsert must preserve localCached attachment",
    );
    assert.equal(refreshedSent.attachments[0].contentType, "image/png");

    // 2. Wildcard metadata attachment gets concrete MIME persisted for disk cache hits.
    const wildAttId = afterRefresh.find((m) => m.id === "m-wildcard").attachments[0].id;
    const hugeAttId = afterRefresh.find((m) => m.id === "m-huge").attachments[0].id;
    const wild1 = await channel.fetchAttachment("conv-1", "m-wildcard", wildAttId, "gm-acct-debt");
    assert.equal(wild1.contentType, "image/webp");
    assert.equal(downloadCalls, 1);
    const wild2 = await channel.fetchAttachment("conv-1", "m-wildcard", wildAttId, "gm-acct-debt");
    assert.equal(wild2.contentType, "image/webp");
    assert.equal(downloadCalls, 1, "second fetch must hit disk cache with persisted concrete MIME");

    // 3. Oversized download (> maxMediaCacheBytes=3 MiB) must NOT wipe existing cached entries.
    const huge = await channel.fetchAttachment("conv-1", "m-huge", hugeAttId, "gm-acct-debt");
    assert.equal(huge.bytes.byteLength, 3.5 * 1024 * 1024);
    const wild3 = await channel.fetchAttachment("conv-1", "m-wildcard", wildAttId, "gm-acct-debt");
    assert.equal(wild3.contentType, "image/webp");
    assert.equal(downloadCalls, 2, "oversized download must not evict prior cached entry");

    // 4. If a localCached-only file is evicted from disk, sanitizer must omit the dead local-media:// URL.
    const sentCachePath = channel.mediaCachePath(
      "gm-acct-debt",
      "conv-1",
      "m-sent-keyless",
      refreshedSent.attachments[0].id,
    );
    fs.rmSync(sentCachePath, { force: true });
    const afterEvict = await channel.messages("conv-1", 20, "", "gm-acct-debt");
    const evictedSent = afterEvict.find((m) => m.id === "m-sent-keyless");
    assert.equal(
      evictedSent.attachments[0].url,
      undefined,
      "evicted localCached attachment must not advertise dead local-media:// URL",
    );
    // sanitizeMessageForClient must also omit dead local-media:// URLs when the cache file is gone.
    const sanitizedEvicted = channel.sanitizeMessageForClient(
      {
        id: "m-sent-keyless",
        channelId: "conv-1",
        content: "caption",
        timestamp: "2026-12-02T12:10:00.000Z",
        author: { displayName: "You", isSelf: true },
        attachments: [
          {
            id: refreshedSent.attachments[0].id,
            filename: "photo",
            contentType: "image/png",
            localCached: true,
          },
        ],
      },
      "gm-acct-debt",
    );
    assert.equal(
      sanitizedEvicted.attachments[0].url,
      undefined,
      "sanitizeMessageForClient must check disk existence for localCached attachments",
    );

    // 5. Reordered or replaced attachments with synthetic IDs must never inherit bytes/MIME from a different file.
    const multiSent = await channel.send(
      "conv-1",
      "two files",
      "55555555-5555-4555-8555-555555555555",
      {
        attachments: [
          { name: "first.png", bytes: Buffer.from("FIRST-PNG"), contentType: "image/png" },
          { name: "second.pdf", bytes: Buffer.from("SECOND-PDF"), contentType: "application/pdf" },
        ],
      },
    );
    assert.ok(multiSent.id);
    // Simulate SQLite having two locally cached attachments on m-reorder, then a sync returning
    // (a) removed first.png leaving only second.pdf at index 0, and (b) a totally different third.txt at index 0.
    channel.db
      .prepare(
        `INSERT INTO messages(id, conversation_id, content, timestamp, sender_id, sender_name, is_from_self, attachments_json, reply_to_id)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "m-reorder",
        "conv-1",
        "docs",
        "2026-12-02T12:15:00.000Z",
        "",
        "You",
        1,
        JSON.stringify([
          {
            id: "m-reorder-att-0",
            filename: "first.png",
            contentType: "image/png",
            inlineData: Buffer.from("FIRST-PNG").toString("base64"),
          },
          {
            id: "m-reorder-att-1",
            filename: "second.pdf",
            contentType: "application/pdf",
            inlineData: Buffer.from("SECOND-PDF").toString("base64"),
          },
        ]),
        "",
      );
    // Sync response removes first.png and replaces index 0 with unrelated third.txt (same synthetic id m-reorder-att-0).
    const origReq = channel.sidecar.request;
    channel.sidecar.request = async (endpoint, body) => {
      if (endpoint === "/v1/thread-messages") {
        return {
          messages: [
            {
              threadId: "conv-1",
              messageId: "m-reorder",
              timestamp: "2026-12-02T12:15:00.000Z",
              text: "docs",
              senderName: "You",
              isFromSelf: true,
              attachments: [
                { type: "file", name: "third.txt" },
                { type: "file", name: "second.pdf" },
              ],
            },
          ],
          nextCursor: "",
          hasMore: false,
        };
      }
      return origReq(endpoint, body);
    };
    await channel.fetchThreadMessages("conv-1", { force: true });
    const afterReorder = await channel.messages("conv-1", 20, "", "gm-acct-debt");
    const reorderedMsg = afterReorder.find((m) => m.id === "m-reorder");
    assert.equal(reorderedMsg.attachments[0].filename, "third.txt");
    assert.equal(
      reorderedMsg.attachments[0].url,
      undefined,
      "unrelated third.txt at index 0 must NOT inherit first.png inlineData",
    );
    assert.notEqual(
      reorderedMsg.attachments[0].contentType,
      "image/png",
      "unrelated third.txt must NOT inherit first.png MIME type",
    );
    assert.equal(reorderedMsg.attachments[1].filename, "second.pdf");
    assert.equal(reorderedMsg.attachments[1].contentType, "application/pdf");
    assert.match(
      reorderedMsg.attachments[1].url,
      /^local-media:\/\/googlemessages\/conv-1\/m-reorder\//,
      "matching second.pdf must retain its own preserved bytes",
    );
  } finally {
    await channel.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("GoogleMessagesChannel background sync uses catalog mode until conversations are populated, then switches to live mode", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-gm-bgsync-"));
  const vault = createInMemoryVault(true);
  vault.save({
    accountId: "gm-acct-bg",
    displayName: "Pixel 9",
    session: "opaque-session",
  });
  const modes = [];
  let resolveTwoSyncs;
  const twoSyncsDone = new Promise((resolve) => {
    resolveTwoSyncs = resolve;
  });

  const channel = new GoogleMessagesChannel({
    stateDir: home,
    vault,
    syncMinIntervalMs: 0,
    backgroundSyncIntervalMs: 15,
    sidecar: {
      isConfigured: () => true,
      ensureRunning: async () => ({ port: 12345, token: "t" }),
      stop: async () => {},
      close: async () => {},
      request: async (endpoint, body) => {
        if (endpoint === "/v1/sync") {
          modes.push(body.mode || "");
          if (modes.length === 1) {
            return {
              threads: [
                {
                  threadId: "conv-1",
                  threadName: "Alice",
                  threadKind: "dm",
                  lastMessageAt: "2026-12-03T12:00:00Z",
                  archived: false,
                },
              ],
              messages: [],
              nextCursor: "cur-1",
            };
          }
          if (modes.length >= 2) {
            resolveTwoSyncs();
          }
          return { threads: [], messages: [], nextCursor: "cur-2" };
        }
        throw new Error(`unexpected endpoint ${endpoint}`);
      },
    },
  });

  try {
    channel.ensureBackgroundSyncScheduled();
    await Promise.race([
      twoSyncsDone,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("timed out waiting for background sync ticks")), 3000),
      ),
    ]);
    assert.equal(modes[0], "catalog");
    assert.equal(modes[1], "live");
  } finally {
    await channel.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("GoogleMessagesChannel serves locally cached conversations and messages immediately on cold reopen while syncing in the background", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-gm-fast-launch-"));
  const vault = createInMemoryVault(true);
  vault.save({
    accountId: "gm-acct-fast",
    displayName: "user@example.com",
    session: "opaque-session-fast",
  });

  // 1. Seed a previous desktop session's local SQLite cache, then close it.
  const seedChannel = new GoogleMessagesChannel({
    stateDir: home,
    vault,
    syncMinIntervalMs: 0,
    threadFetchMinIntervalMs: 0,
    backgroundSyncIntervalMs: 0,
    sidecar: {
      isConfigured: () => true,
      ensureRunning: async () => ({ port: 12345, token: "t" }),
      stop: async () => {},
      close: async () => {},
      request: async (endpoint) => {
        if (endpoint === "/v1/sync") {
          return {
            threads: [
              {
                threadId: "conv-omar",
                threadName: "Omar",
                threadKind: "dm",
                lastMessageAt: "2026-12-04T12:09:00.000Z",
              },
              {
                threadId: "conv-uncached",
                threadName: "Uncached Contact",
                threadKind: "dm",
                lastMessageAt: "2026-12-01T10:00:00.000Z",
              },
            ],
            messages: [
              {
                threadId: "conv-omar",
                threadName: "Omar",
                threadKind: "dm",
                messageId: "m-omar-1",
                timestamp: "2026-12-04T12:09:00.000Z",
                text: "One sec",
                senderName: "Omar",
                isFromSelf: false,
              },
            ],
            nextCursor: "cur-seed-1",
          };
        }
        throw new Error(`unexpected seed endpoint ${endpoint}`);
      },
    },
  });
  await seedChannel.conversations("gm-acct-fast");
  await seedChannel.close();

  // 2. Simulate reopening Ditto Desktop with a slow/blocked bridge sidecar.
  let resolveSync;
  let resolveOmarThread;
  let syncCalls = 0;
  let syncMode = "";
  let threadCalls = 0;
  const events = [];

  const reopened = new GoogleMessagesChannel({
    stateDir: home,
    vault,
    syncMinIntervalMs: 5000,
    threadFetchMinIntervalMs: 5000,
    backgroundSyncIntervalMs: 0,
    onEvent: (evt) => events.push(evt),
    sidecar: {
      isConfigured: () => true,
      ensureRunning: async () => ({ port: 12345, token: "t" }),
      stop: async () => {},
      close: async () => {},
      request: async (endpoint, body) => {
        if (endpoint === "/v1/sync") {
          syncCalls += 1;
          syncMode = body.mode || "";
          return new Promise((resolve) => {
            resolveSync = resolve;
          });
        }
        if (endpoint === "/v1/thread-messages") {
          threadCalls += 1;
          if (body.threadId === "conv-omar") {
            return new Promise((resolve) => {
              resolveOmarThread = resolve;
            });
          }
          if (body.threadId === "conv-uncached") {
            return {
              messages: [
                {
                  threadId: "conv-uncached",
                  messageId: "m-uncached-1",
                  timestamp: "2026-12-01T10:00:00.000Z",
                  text: "Fetched on demand",
                  senderName: "Uncached Contact",
                  isFromSelf: false,
                },
              ],
              nextCursor: "",
              hasMore: false,
            };
          }
        }
        throw new Error(`unexpected endpoint ${endpoint}`);
      },
    },
  });

  try {
    // conversations() must return locally synced threads immediately while /v1/sync is still pending.
    const cachedConvs = await reopened.conversations("gm-acct-fast");
    assert.equal(cachedConvs.length, 2);
    assert.equal(cachedConvs[0].id, "conv-omar");
    assert.equal(cachedConvs[0].title, "Omar");
    assert.equal(syncCalls, 1);
    assert.equal(syncMode, "live");
    assert.equal(typeof resolveSync, "function", "background /v1/sync must be in flight");

    // messages() for a conversation with cached rows must return immediately while /v1/thread-messages is pending.
    const cachedMsgs = await reopened.messages("conv-omar", 50, "", "gm-acct-fast");
    assert.equal(cachedMsgs.length, 1);
    assert.equal(cachedMsgs[0].id, "m-omar-1");
    assert.equal(cachedMsgs[0].content, "One sec");
    assert.equal(cachedMsgs[0].hasMoreOlder, false);
    assert.equal(threadCalls, 1);
    assert.equal(
      typeof resolveOmarThread,
      "function",
      "background /v1/thread-messages must be in flight",
    );

    // Uncached catalog-only conversation still awaits P0 tap-to-fetch.
    const uncachedMsgs = await reopened.messages("conv-uncached", 50, "", "gm-acct-fast");
    assert.equal(uncachedMsgs.length, 1);
    assert.equal(uncachedMsgs[0].content, "Fetched on demand");

    // Resolve background /v1/sync with a new thread -> emits directory.changed and updates cache.
    const syncDone = reopened.syncFlight;
    resolveSync({
      threads: [
        {
          threadId: "conv-new",
          threadName: "Brand New",
          threadKind: "dm",
          lastMessageAt: "2026-12-05T01:30:00.000Z",
        },
      ],
      messages: [],
      nextCursor: "cur-live-2",
    });
    await syncDone;
    assert.ok(events.some((e) => e.event === "directory.changed"));
    const updatedConvs = await reopened.conversations("gm-acct-fast");
    assert.equal(updatedConvs[0].id, "conv-new");

    // Resolve background /v1/thread-messages for conv-omar with a newer message AND newly discovered older pagination cursor.
    const omarFlight = reopened.threadFlights.get("conv-omar\0");
    resolveOmarThread({
      messages: [
        {
          threadId: "conv-omar",
          messageId: "m-omar-1",
          timestamp: "2026-12-04T12:09:00.000Z",
          text: "One sec",
          senderName: "Omar",
          isFromSelf: false,
        },
        {
          threadId: "conv-omar",
          messageId: "m-omar-2",
          timestamp: "2026-12-05T01:32:00.000Z",
          text: "Done",
          senderName: "Omar",
          isFromSelf: false,
        },
      ],
      nextCursor: "older-cursor-1",
      hasMore: true,
    });
    await omarFlight;
    assert.ok(
      events.some(
        (e) => e.event === "message.created" && e.data?.id === "m-omar-2",
      ),
    );
    assert.ok(
      events.some(
        (e) => e.event === "channel.synced" && e.data?.channelId === "conv-omar",
      ),
      "background thread refresh discovering pagination cursor must emit channel.synced",
    );
    const updatedMsgs = await reopened.messages("conv-omar", 50, "", "gm-acct-fast");
    assert.deepEqual(
      updatedMsgs.map((m) => m.id),
      ["m-omar-1", "m-omar-2"],
    );
    assert.equal(updatedMsgs[0].hasMoreOlder, true);
  } finally {
    await reopened.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("GoogleMessagesChannel status() when disconnected does not initialize SQLite on disk", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-gm-lazy-db-"));
  const stateDir = path.join(home, "state");
  const dbPath = path.join(stateDir, "googlemessages-cache.sqlite");
  const channel = new GoogleMessagesChannel({
    stateDir,
    vault: {
      available: () => true,
      read: () => null,
      write: () => {},
      clear: () => {},
    },
    sidecar: {
      isConfigured: () => true,
      ensureRunning: async () => {
        throw new Error("sidecar must not start when disconnected");
      },
      request: async () => {
        throw new Error("sidecar must not be queried when disconnected");
      },
      stop: async () => {},
      close: async () => {},
    },
  });
  try {
    assert.equal(fs.existsSync(dbPath), false);
    const st = await channel.status();
    assert.equal(st.connected, false);
    assert.equal(st.configured, true);
    assert.equal(
      fs.existsSync(dbPath),
      false,
      "checking disconnected status must not create or open SQLite",
    );
    await channel.close();
    assert.equal(
      fs.existsSync(dbPath),
      false,
      "closing an untouched channel must not create SQLite",
    );
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("GoogleMessagesChannel rejects lazy SQLite initialization after close() completes mid-fetch", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-gm-close-race-"));
  const stateDir = path.join(home, "state");
  const dbPath = path.join(stateDir, "googlemessages-cache.sqlite");
  let resolveSync;
  let markSyncStarted;
  const syncStarted = new Promise((resolve) => {
    markSyncStarted = resolve;
  });
  const channel = new GoogleMessagesChannel({
    stateDir,
    vault: {
      available: () => true,
      read: () => ({
        accountId: "gm-close-1",
        displayName: "close@example.com",
        sessionJson: JSON.stringify({ session: "close" }),
      }),
      write: () => {},
      clear: () => {},
    },
    sidecar: {
      isConfigured: () => true,
      ensureRunning: async () => {},
      request: async (endpoint) => {
        if (endpoint === "/v1/sync") {
          return new Promise((resolve) => {
            resolveSync = resolve;
            markSyncStarted();
          });
        }
        return { threads: [], messages: [], nextCursor: "" };
      },
      stop: async () => {},
      close: async () => {},
    },
  });
  try {
    const convPromise = channel.conversations("gm-close-1");
    await syncStarted;
    assert.equal(typeof resolveSync, "function");

    await channel.close();
    fs.rmSync(dbPath, { force: true });
    assert.equal(channel._db, null);

    resolveSync({
      threads: [
        {
          threadId: "conv-after-close",
          threadName: "Late",
          threadKind: "dm",
          lastMessageAt: "2026-12-05T02:00:00.000Z",
        },
      ],
      messages: [],
      nextCursor: "",
    });

    await assert.rejects(convPromise, /Local chats are closing\./);
    assert.equal(channel._db, null, "close() must not leak a reopened DB handle");
    assert.equal(
      fs.existsSync(dbPath),
      false,
      "resuming after close() must not recreate googlemessages-cache.sqlite",
    );
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("GoogleMessagesChannel logout()/clearCache() clears an existing cache after close() without throwing or leaking a DB handle", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-gm-logout-closed-"));
  const stateDir = path.join(home, "state");
  const dbPath = path.join(stateDir, "googlemessages-cache.sqlite");
  let savedSession = {
    accountId: "gm-logout-1",
    displayName: "logout@example.com",
    sessionJson: JSON.stringify({ session: "logout" }),
  };
  let stoppedSidecar = false;
  const channel = new GoogleMessagesChannel({
    stateDir,
    vault: {
      available: () => true,
      read: () => savedSession,
      write: (s) => {
        savedSession = s;
      },
      clear: () => {
        savedSession = null;
      },
    },
    sidecar: {
      isConfigured: () => true,
      ensureRunning: async () => {},
      request: async (endpoint) => {
        if (endpoint === "/v1/sync") {
          return {
            threads: [
              {
                threadId: "conv-1",
                threadName: "Omar",
                threadKind: "dm",
                lastMessageAt: "2026-12-05T02:00:00.000Z",
              },
            ],
            messages: [],
            nextCursor: "",
          };
        }
        return { threads: [], messages: [], nextCursor: "" };
      },
      stop: async () => {
        stoppedSidecar = true;
      },
      close: async () => {},
    },
  });
  try {
    const initial = await channel.conversations("gm-logout-1");
    assert.equal(initial.length, 1);
    assert.equal(fs.existsSync(dbPath), true);

    await channel.close();
    assert.equal(channel._db, null);

    const res = await channel.logout();
    assert.deepEqual(res, { connected: false });
    assert.equal(stoppedSidecar, true);
    assert.equal(channel._db, null, "logout after close() must not leave a DB handle open");
    assert.equal(
      fs.existsSync(dbPath),
      false,
      "logout after close() must remove the on-disk SQLite cache",
    );
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("Google Messages connection state persists across simulated desktop version upgrade while Discord, Telegram, and Slack stay connected", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-gm-upgrade-"));
  const bridge = await createLoopbackBridgeStub();
  let persistedRecord = null;
  let ownerHash = "0123456789abcdef0123456789abcdef";
  let currentVersion = "3.297.0";
  const sharedVault = {
    available: () => true,
    inspect: ({ expectedOwnerAccountHash } = {}) => {
      if (!persistedRecord) return { state: "absent" };
      if (
        expectedOwnerAccountHash &&
        persistedRecord.ownerAccountHash &&
        persistedRecord.ownerAccountHash !== expectedOwnerAccountHash
      ) {
        return {
          state: "invalid",
          reason: "owner_mismatch",
          accountId: persistedRecord.accountId,
          displayName: persistedRecord.displayName,
        };
      }
      return {
        state: "valid",
        version: persistedRecord.ownerAccountHash ? 2 : 1,
        ownerAccountHash: persistedRecord.ownerAccountHash || null,
        appVersion: persistedRecord.appVersion || null,
        record: {
          accountId: persistedRecord.accountId,
          displayName: persistedRecord.displayName,
          session: persistedRecord.session,
        },
      };
    },
    read: () =>
      persistedRecord
        ? {
            accountId: persistedRecord.accountId,
            displayName: persistedRecord.displayName,
            session: persistedRecord.session,
          }
        : null,
    save: (next, meta = {}) => {
      persistedRecord = {
        ...next,
        ...(meta.ownerAccountHash ? { ownerAccountHash: meta.ownerAccountHash } : {}),
        ...(meta.appVersion ? { appVersion: meta.appVersion } : {}),
      };
    },
    clear: () => {
      persistedRecord = null;
    },
  };

  const makeMockSidecar = (serviceName, displayName) => ({
    child: { pid: 100 },
    request: async (method) => {
      if (method === "status") {
        return {
          connected: true,
          configured: true,
          user: { id: `${serviceName}-1`, displayName },
        };
      }
      if (method === "connection.restore") {
        return {
          connected: true,
          configured: true,
          user: { id: `${serviceName}-1`, displayName },
        };
      }
      return {};
    },
    close: () => {},
  });

  const makeLocalChannels = (version) => {
    currentVersion = version;
    const { LocalChannels } = require("../src/channels.cjs");
    const channels = new LocalChannels(home, home, () => {}, {
      isSessionPersistenceEnabled: () => true,
      localSlack: {
        statusAsync: async () => ({
          connected: true,
          configured: true,
          readOnly: true,
          accounts: [{ accountId: "slack-ws-1", connected: true }],
        }),
      },
      googleMessagesDeps: {
        sidecar: bridge.sidecar,
        vault: sharedVault,
        signIn: async () => ({ ok: true, cookies: { SID: "sid-value" } }),
        getOwnerAccountHash: () => ownerHash,
        getAppVersion: () => currentVersion,
        pollIntervalMs: 10,
        backgroundSyncIntervalMs: 0,
      },
    });
    channels.clients.discord = makeMockSidecar("discord", "Discord User");
    channels.clients.telegram = makeMockSidecar("telegram", "Telegram User");
    return channels;
  };

  try {
    // Version 3.297.0: pair Google Messages and verify all local chat apps are connected.
    const v1 = makeLocalChannels("3.297.0");
    await v1.googleMessages.completePairing(
      "opaque-sealed-bridge-session-secret",
      "Pixel 9 Pro",
    );
    assert.equal(persistedRecord.ownerAccountHash, ownerHash);
    assert.equal(persistedRecord.appVersion, "3.297.0");
    const v1Conversations = await v1.googleMessages.conversations(
      persistedRecord.accountId,
    );
    assert.equal(v1Conversations.length, 1);
    await v1.close();

    // Version 3.298.0: fresh LocalChannels / GoogleMessagesChannel after simulated update.
    const v2 = makeLocalChannels("3.298.0");
    const [gmStatus, discordStatus, telegramStatus, slackStatus] =
      await Promise.all([
        v2.status("googlemessages"),
        v2.status("discord"),
        v2.status("telegram"),
        v2.status("slack"),
      ]);
    assert.equal(gmStatus.connected, true);
    assert.equal(gmStatus.user.displayName, "Pixel 9 Pro");
    assert.equal(gmStatus.reconnectRequired, undefined);
    assert.equal(discordStatus.connected, true);
    assert.equal(telegramStatus.connected, true);
    assert.equal(slackStatus.connected, true);

    const v2Conversations = await v2.googleMessages.conversations(
      persistedRecord.accountId,
    );
    assert.equal(v2Conversations.length, 1);
    assert.equal(v2Conversations[0].title, "Alice");
    await v2.close();
  } finally {
    await bridge.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("truly invalid Google Messages session shows reconnectRequired for Google Messages only while Discord and Telegram stay connected", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-gm-invalid-"));
  const { LocalChannels } = require("../src/channels.cjs");
  const events = [];
  let flagEnabled = true;
  let vaultCorrupted = false;
  let syncUnauthorized = false;
  let savedRecord = {
    accountId: "gm-pixel-invalid",
    displayName: "Pixel 9",
    session: "stale-session-secret",
  };
  let vaultCleared = false;

  const vault = {
    available: () => true,
    inspect: () => {
      if (vaultCorrupted) {
        return {
          state: "invalid",
          reason: "decryption_failed",
          accountId: savedRecord.accountId,
          displayName: savedRecord.displayName,
        };
      }
      if (!savedRecord) return { state: "absent" };
      return {
        state: "valid",
        version: 2,
        ownerAccountHash: "0123456789abcdef0123456789abcdef",
        appVersion: "3.298.0",
        record: { ...savedRecord },
      };
    },
    read: () => (vaultCorrupted || !savedRecord ? null : { ...savedRecord }),
    save: (next) => {
      vaultCorrupted = false;
      savedRecord = { ...next };
    },
    clear: () => {
      vaultCleared = true;
      savedRecord = null;
    },
  };

  const channels = new LocalChannels(
    home,
    home,
    (evt) => {
      events.push(evt);
    },
    {
      isSessionPersistenceEnabled: () => flagEnabled,
      googleMessagesDeps: {
        vault,
        sidecar: {
          isConfigured: () => true,
          ensureRunning: async () => {},
          request: async (endpoint) => {
            if (endpoint === "/v1/sync" && syncUnauthorized) {
              const err = new Error("HTTP 401: session unpaired on phone");
              err.httpStatus = 401;
              throw err;
            }
            return { threads: [], messages: [], nextCursor: "" };
          },
          stop: async () => {},
          close: async () => {},
        },
        backgroundSyncIntervalMs: 0,
      },
    },
  );
  channels.clients.discord = {
    child: { pid: 201 },
    request: async () => ({
      connected: true,
      configured: true,
      user: { id: "d-1", displayName: "Discord User" },
    }),
    close: () => {},
  };
  channels.clients.telegram = {
    child: { pid: 202 },
    request: async () => ({
      connected: true,
      configured: true,
      user: { id: "t-1", displayName: "Telegram User" },
    }),
    close: () => {},
  };

  try {
    // Case 1: Vault decryption failure after an update -> reconnectRequired on Google Messages only, vault preserved.
    vaultCorrupted = true;
    const [gmVaultInvalid, discordAfterVaultInvalid, telegramAfterVaultInvalid] =
      await Promise.all([
        channels.status("googlemessages"),
        channels.status("discord"),
        channels.status("telegram"),
      ]);
    assert.equal(gmVaultInvalid.connected, false);
    assert.equal(gmVaultInvalid.reconnectRequired, true);
    assert.equal(gmVaultInvalid.reconnectReason, "decryption_failed");
    assert.equal(vaultCleared, false, "invalid vault must not be deleted");
    assert.equal(discordAfterVaultInvalid.connected, true);
    assert.equal(discordAfterVaultInvalid.reconnectRequired, undefined);
    assert.equal(telegramAfterVaultInvalid.connected, true);
    assert.equal(telegramAfterVaultInvalid.reconnectRequired, undefined);

    // Flag OFF preserves legacy status behavior (no reconnectRequired).
    flagEnabled = false;
    const gmFlagOff = await channels.status("googlemessages");
    assert.equal(gmFlagOff.connected, false);
    assert.equal(gmFlagOff.reconnectRequired, undefined);

    // Case 2: Runtime HTTP 401 / unpaired sync error -> emits connection.status with reconnectRequired for Google Messages only.
    flagEnabled = true;
    vaultCorrupted = false;
    channels.googleMessages.pairingFailure = "Old pairing failure";
    syncUnauthorized = true;
    await assert.rejects(
      () => channels.googleMessages.syncNow({ force: true }),
      /401/,
    );
    const gmExpired = await channels.status("googlemessages");
    assert.equal(gmExpired.connected, false);
    assert.equal(gmExpired.reconnectRequired, true);
    assert.equal(gmExpired.reconnectReason, "session_expired");
    assert.match(gmExpired.detail, /session expired or was unpaired/);
    assert.equal(vaultCleared, false);
    assert.ok(
      events.some(
        (e) =>
          e.service === "googlemessages" &&
          e.event === "connection.status" &&
          e.data?.reconnectRequired === true,
      ),
    );
    // Canceling a reconnect emits the same invalidated status (connected: false, reconnectRequired: true).
    const eventsBeforeCancel = events.length;
    const cancelResult = await channels.googleMessages.cancelLogin();
    assert.equal(cancelResult.connected, false);
    assert.equal(cancelResult.reconnectRequired, true);
    const cancelEvent = events
      .slice(eventsBeforeCancel)
      .find(
        (e) => e.service === "googlemessages" && e.event === "connection.status",
      );
    assert.ok(cancelEvent);
    assert.equal(cancelEvent.data?.connected, false);
    assert.equal(cancelEvent.data?.reconnectRequired, true);
    assert.equal((await channels.status("discord")).connected, true);
    assert.equal((await channels.status("telegram")).connected, true);

    // Re-pairing clears reconnectRequired and restores connected state; stale-generation 401 is ignored.
    const oldGeneration = channels.googleMessages.sessionGeneration;
    syncUnauthorized = false;
    await channels.googleMessages.completePairing("fresh-session-token", "Pixel 9");
    const staleErr = new Error("HTTP 401: stale");
    staleErr.httpStatus = 401;
    channels.googleMessages.recordSyncError(staleErr, oldGeneration);
    const gmRecovered = await channels.status("googlemessages");
    assert.equal(gmRecovered.connected, true);
    assert.equal(gmRecovered.reconnectRequired, undefined);

    // Owner mismatch blocks both status() and syncNow() so another account's session is never used.
    channels.googleMessages.getOwnerAccountHash = () => "fedcba9876543210fedcba9876543210";
    const origInspect = vault.inspect;
    vault.inspect = ({ expectedOwnerAccountHash } = {}) => {
      if (
        expectedOwnerAccountHash &&
        expectedOwnerAccountHash !== "0123456789abcdef0123456789abcdef"
      ) {
        return {
          state: "invalid",
          reason: "owner_mismatch",
          accountId: savedRecord.accountId,
          displayName: savedRecord.displayName,
        };
      }
      return origInspect();
    };
    const gmMismatch = await channels.status("googlemessages");
    assert.equal(gmMismatch.connected, false);
    assert.equal(gmMismatch.reconnectRequired, true);
    assert.equal(gmMismatch.reconnectReason, "owner_mismatch");
    await assert.rejects(
      () => channels.googleMessages.syncNow({ force: true }),
      /No connected Google Messages account/,
    );
  } finally {
    await channels.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("Discord restore failure persists reconnectRequired across subsequent settled status polls without touching Telegram", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-discord-restore-"));
  const { LocalChannels } = require("../src/channels.cjs");
  const channels = new LocalChannels(home, home, () => {}, {
    isSessionPersistenceEnabled: () => true,
  });
  let restoreCalls = 0;
  channels.clients.discord = {
    child: { pid: 301 },
    request: async (method) => {
      if (method === "connection.restore") {
        restoreCalls += 1;
        const err = new Error("keychain decrypt failed for discord vault");
        err.code = "decryption_failed";
        throw err;
      }
      return {
        connected: false,
        configured: true,
        loginPending: false,
        detail: "Not connected.",
      };
    },
    close: () => {},
  };
  channels.clients.telegram = {
    child: { pid: 302 },
    request: async () => ({
      connected: true,
      configured: true,
      user: { id: "t-1", displayName: "Telegram User" },
    }),
    close: () => {},
  };
  try {
    const first = await channels.status("discord");
    const second = await channels.status("discord");
    const telegram = await channels.status("telegram");
    assert.equal(restoreCalls, 1);
    assert.equal(first.reconnectRequired, true);
    assert.equal(first.reconnectReason, "decryption_failed");
    assert.equal(second.reconnectRequired, true);
    assert.equal(second.reconnectReason, "decryption_failed");
    assert.equal(telegram.connected, true);
    assert.equal(telegram.reconnectRequired, undefined);
  } finally {
    await channels.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("Google pairing keeps a terminal phone error through status refresh without polling a consumed flow", async () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "gm-pairing-error-"));
  const events = [];
  const hint = "The emoji didn't match. Sign in again and tap the matching emoji.";
  const channel = new GoogleMessagesChannel({
    stateDir, vault: createInMemoryVault(), pollIntervalMs: 60_000,
    onEvent: (e) => events.push(e),
    signIn: async () => ({ ok: true, cookies: {} }),
    sidecar: {
      ensureRunning: async () => {},
      stop: async () => {},
      request: async (_, {credentials}) => {
        if (credentials.poll) {
          throw Object.assign(new Error(hint), { code: "pairing_failed", httpStatus: 502 });
        }
        return { challenge: { kind: "emoji", prompt: "🌵", state: { flowID: "test" } } };
      },
    },
  });
  try {
    await channel.startLogin();
    await channel.pollPairingOnce(channel.loginGeneration, "test", "google");
    const result = await channel.status();
    assert.equal(result.loginPending, false);
    assert.equal(result.detail, hint);
    assert.equal(events.at(-1).event, "login.failed");
    assert.equal((await channel.startLogin()).pairingEmoji, "🌵");
    assert.notEqual((await channel.cancelLogin()).detail, hint);
  } finally {
    await channel.close();
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

test("GoogleMessagesChannel warm open bounds synchronous vault reads across status, conversations, and messages", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "gm-warm-vault-budget-"));
  let vaultReads = 0;
  const record = {
    accountId: "gm-acct-warm",
    displayName: "Pixel 9",
    session: "session-warm",
    ownerAccountHash: "owner-hash-1",
  };
  const vault = {
    available: () => true,
    inspect: () => {
      vaultReads += 1;
      return { state: "valid", version: 2, record: { ...record } };
    },
    read: () => {
      vaultReads += 1;
      return { ...record };
    },
    save: () => {},
    clear: () => {},
  };
  const gm = new GoogleMessagesChannel({
    stateDir: home,
    vault,
    isSessionPersistenceEnabled: () => true,
    getOwnerAccountHash: () => "owner-hash-1",
    backgroundSyncIntervalMs: 60_000,
    sidecar: {
      isConfigured: () => true,
      ensureRunning: async () => {},
      request: async () => {
        await new Promise((r) => setTimeout(r, 50));
        return { threads: [], messages: [], nextCursor: "c1" };
      },
      stop: async () => {},
    },
  });
  gm.db
    .prepare(
      "INSERT INTO conversations(id, title, kind, latest_message_at, archived) VALUES(?, ?, ?, ?, 0)",
    )
    .run("c-1", "Sam", "direct", "2026-12-13T10:00:00.000Z");
  gm.db
    .prepare(
      "INSERT INTO messages(id, conversation_id, content, timestamp, sender_id, sender_name, is_from_self, attachments_json, client_action_id, reply_to_id) VALUES(?, ?, ?, ?, ?, ?, 0, ?, NULL, ?)",
    )
    .run("m-1", "c-1", "Hello", "2026-12-13T10:00:00.000Z", "u-1", "Sam", "[]", "");
  gm.lastSyncAt = Date.now();

  const runtime = new ChannelRuntime({
    home,
    binaryDir: home,
    googleMessages: gm,
    localSlack: false,
  });
  try {
    vaultReads = 0;
    const st = await runtime.call("status", "googlemessages");
    assert.equal(st.connected, true);
    const convs = await runtime.call("conversations", "googlemessages");
    assert.equal(convs.length, 1);
    const msgs = await runtime.call("messages", "googlemessages", "c-1", 50, "");
    assert.equal(msgs.length, 1);
    // Previously 9 synchronous vault reads; with GM-4 + DS-3 warm open performs exactly 3
    // (1 in status, 1 in conversations, 1 in messages).
    assert.equal(
      vaultReads,
      3,
      `expected 3 synchronous vault reads on warm open, got ${vaultReads}`,
    );
  } finally {
    await runtime.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("GoogleMessagesChannel status inspects vault only once when persistence vault is absent", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "gm-absent-vault-"));
  let inspectCalls = 0;
  let readCalls = 0;
  const vault = {
    available: () => true,
    inspect: () => {
      inspectCalls += 1;
      return { state: "absent" };
    },
    read: () => {
      readCalls += 1;
      return null;
    },
    save: () => {},
    clear: () => {},
  };
  const gm = new GoogleMessagesChannel({
    stateDir: home,
    vault,
    isSessionPersistenceEnabled: () => true,
    getOwnerAccountHash: () => "owner-hash-1",
    backgroundSyncIntervalMs: 0,
    sidecar: {
      isConfigured: () => true,
      ensureRunning: async () => {},
      request: async () => ({}),
      stop: async () => {},
    },
  });
  try {
    const status = await gm.status();
    assert.equal(status.connected, false);
    assert.equal(inspectCalls, 1, "absent vault must only be inspected once");
    assert.equal(readCalls, 0, "absent vault must not fall back to vault.read()");
  } finally {
    await gm.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});
