const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { randomUUID } = require("node:crypto")
const { ChannelRuntime } = require("../channel-host.cjs")
const {
  ChatAccountMultiplexer,
  normalizeAccounts,
  resolveTargetAccount,
  supportsMultiAccount,
} = require("../src/account-mux.cjs")
const { startChannelAgent } = require("../src/channel-agent.cjs")

const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`

// Multi-account Discord sidecar fixture that speaks protocol v2 over stdio JSONL:
// supports QR login.start ({ addAccount: true }), accounts.list, per-account
// conversations.list / messages.list / message.send / logout, and rejects
// omitted accountId when >1 accounts are connected (matching the Go sidecar).
function writeMultiAccountFixture(binDir) {
  const scriptPath = path.join(binDir, "multi-account-peer.cjs")
  const fixtureCode = `
const readline = require("node:readline");
const state = {
  accounts: new Map([
    ["acct-alpha", { id: "acct-alpha", displayName: "Alpha", handle: "alpha_dev", token: "SUPER_SECRET_TOKEN_ALPHA_999" }],
  ]),
  loginPending: false,
  addAccount: false,
  messages: {
    "acct-alpha": {
      "chan-shared": [{ id: "m-a1", accountId: "acct-alpha", channelId: "chan-shared", content: "alpha initial", timestamp: "2026-11-28T00:00:00Z", author: { id: "other", displayName: "Other", isSelf: false } }],
    },
    "acct-beta": {
      "chan-shared": [{ id: "m-b1", accountId: "acct-beta", channelId: "chan-shared", content: "beta initial", timestamp: "2026-11-28T00:00:01Z", author: { id: "other", displayName: "Other", isSelf: false } }],
    },
  },
  seq: 0,
};
const write = (msg) => process.stdout.write(JSON.stringify(msg) + "\\n");
function listAccounts() {
  return [...state.accounts.values()].map((a) => ({
    accountId: a.id,
    connected: true,
    user: { id: a.id, displayName: a.displayName, handle: a.handle },
  }));
}
function statusPayload() {
  const accounts = listAccounts();
  return {
    connected: accounts.length > 0,
    configured: true,
    loginPending: state.loginPending,
    accounts,
    user: accounts.length === 1 ? accounts[0].user : undefined,
    detail: accounts.length > 1 ? accounts.length + " Discord accounts connected" : "Connected",
  };
}
function resolveAcct(id) {
  if (id) {
    const a = state.accounts.get(id);
    if (!a) throw { code: "account_not_found", message: "Unknown account: " + id };
    return a;
  }
  if (state.accounts.size > 1) {
    throw { code: "account_required", message: "Multiple Discord accounts are connected; specify accountId explicitly." };
  }
  return [...state.accounts.values()][0];
}
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  try {
    let result;
    switch (req.method) {
      case "status":
      case "connection.restore":
        result = statusPayload();
        break;
      case "accounts.list":
        result = listAccounts();
        break;
      case "login.start": {
        const add = Boolean(req.params && req.params.addAccount);
        state.loginPending = false;
        state.addAccount = add;
        // Simulate immediate QR code scan completion for second account (no token paste).
        if (add) {
          state.accounts.set("acct-beta", {
            id: "acct-beta",
            displayName: "Beta",
            handle: "beta_ops",
            token: "SUPER_SECRET_TOKEN_BETA_888",
          });
          write({ event: "login.completed", accountId: "acct-beta", data: { accountId: "acct-beta", user: { id: "acct-beta", displayName: "Beta", handle: "beta_ops" } } });
        }
        result = {
          ...statusPayload(),
          qrUrl: "https://discord.com/ra/fake-qr-fingerprint",
          expiresInSeconds: 120,
        };
        break;
      }
      case "login.cancel":
        state.loginPending = false;
        result = statusPayload();
        break;
      case "logout": {
        const id = req.params && req.params.accountId;
        if (id) state.accounts.delete(id);
        else state.accounts.clear();
        result = statusPayload();
        break;
      }
      case "conversations.list": {
        const acct = resolveAcct(req.params && req.params.accountId);
        result = [
          {
            id: "chan-shared",
            accountId: acct.id,
            title: "general",
            kind: "channel",
            guildId: "guild-1",
            guildName: "HQ",
          },
        ];
        break;
      }
      case "messages.list": {
        const acct = resolveAcct(req.params && req.params.accountId);
        const ch = (req.params && req.params.channelId) || "chan-shared";
        result = (state.messages[acct.id] && state.messages[acct.id][ch]) || [];
        break;
      }
      case "message.send": {
        const acct = resolveAcct(req.params && req.params.accountId);
        const ch = req.params.channelId;
        const msg = {
          id: "sent-" + acct.id + "-" + (++state.seq),
          accountId: acct.id,
          channelId: ch,
          content: req.params.content,
          replyToId: req.params.replyToId || "",
          timestamp: "2026-11-28T00:05:00Z",
          author: { id: acct.id, displayName: acct.displayName, handle: acct.handle, isSelf: true },
        };
        state.messages[acct.id] ||= {};
        state.messages[acct.id][ch] ||= [];
        state.messages[acct.id][ch].push(msg);
        result = msg;
        break;
      }
      case "message.receipt":
        result = { receipt: null };
        break;
      default:
        throw { code: "unsupported", message: "Unsupported: " + req.method };
    }
    write({ id: req.id, result });
  } catch (err) {
    write({ id: req.id, error: { code: err.code || "error", message: err.message || String(err) } });
  }
});
`
  fs.writeFileSync(scriptPath, fixtureCode, { mode: 0o600 })
  const wrapperPath = path.join(binDir, "ditto-discord-sidecar")
  fs.writeFileSync(
    wrapperPath,
    `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(scriptPath)} "$@"\n`,
    { mode: 0o700 }
  )
}

test("generic ChatAccountMultiplexer supports Discord multi-account, gates Telegram, and rejects implicit defaults", () => {
  const mux = new ChatAccountMultiplexer()
  assert.equal(supportsMultiAccount("discord"), true)
  assert.equal(supportsMultiAccount("telegram"), false)
  assert.equal(supportsMultiAccount("imessage"), false)
  assert.equal(mux.capability("discord").loginMethod, "qr")
  assert.equal(mux.capability("telegram").loginMethod, "qr")

  const twoAccountsStatus = {
    connected: true,
    accounts: [
      {
        accountId: "u-1",
        connected: true,
        user: { id: "u-1", displayName: "One", handle: "one" },
      },
      {
        accountId: "u-2",
        connected: true,
        user: { id: "u-2", displayName: "Two", handle: "two" },
      },
    ],
  }
  assert.equal(normalizeAccounts("discord", twoAccountsStatus).length, 2)
  assert.equal(
    resolveTargetAccount("discord", "u-1", twoAccountsStatus).accountId,
    "u-1"
  )
  assert.equal(
    resolveTargetAccount("discord", "u-2", twoAccountsStatus).accountId,
    "u-2"
  )
  assert.throws(
    () => resolveTargetAccount("discord", "", twoAccountsStatus),
    /no default account/i
  )
  assert.throws(
    () => resolveTargetAccount("discord", undefined, twoAccountsStatus),
    /no default account/i
  )
  assert.throws(
    () => resolveTargetAccount("discord", "u-unknown", twoAccountsStatus),
    /not connected/i
  )
})

test("ChannelRuntime gates multi-account QR login behind feature flag and enforces explicit accountId with 2 accounts", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-multi-acct-"))
  const bin = path.join(root, "bin")
  const stateDir = path.join(root, "state")
  fs.mkdirSync(bin)
  writeMultiAccountFixture(bin)

  const host = new ChannelRuntime({
    home: stateDir,
    binaryDir: bin,
    multiAccountEnabled: false,
  })
  t.after(async () => {
    await host.close()
    fs.rmSync(root, { recursive: true, force: true })
  })

  // Feature flag OFF by default: adding a second account is rejected.
  const initial = await host.call("status", "discord")
  assert.equal(initial.multiAccountEnabled, false)
  assert.equal(initial.accounts.length, 1)
  await assert.rejects(
    host.call("login", "discord", { addAccount: true }),
    /not enabled/i
  )

  // Enable feature flag (e.g. for omniaura.ai): Telegram still rejected, Discord QR addAccount allowed.
  await host.call("set-multi-account", true)
  await assert.rejects(
    host.call("login", "telegram", { addAccount: true }),
    /not yet supported/i
  )

  const loginResult = await host.call("login", "discord", { addAccount: true })
  assert.ok(loginResult.qrDataUrl?.startsWith("data:image/png;base64,"))

  const accounts = await host.call("accounts", "discord")
  assert.deepEqual(
    accounts.map((a) => a.accountId),
    ["acct-alpha", "acct-beta"]
  )

  // With 2 connected accounts, omitting accountId MUST be rejected on reads, sends, and logout.
  await assert.rejects(host.call("conversations", "discord"), /no default account/i)
  await assert.rejects(
    host.call("messages", "discord", "chan-shared", 50),
    /no default account/i
  )
  await assert.rejects(
    host.call("send", "discord", "chan-shared", "hi", randomUUID(), ""),
    /Refresh this local account/i
  )
  await assert.rejects(host.call("logout", "discord"), /no default account/i)

  // Explicit accountId routes reads, sends, and replies to the exact chosen account.
  const alphaMsgs = await host.call(
    "messages",
    "discord",
    "chan-shared",
    50,
    "",
    "acct-alpha"
  )
  const betaMsgs = await host.call(
    "messages",
    "discord",
    "chan-shared",
    50,
    "",
    "acct-beta"
  )
  assert.equal(alphaMsgs[0].content, "alpha initial")
  assert.equal(betaMsgs[0].content, "beta initial")

  const sentAlpha = await host.call(
    "send",
    "discord",
    "chan-shared",
    "hello from alpha",
    randomUUID(),
    "acct-alpha"
  )
  assert.equal(sentAlpha.accountId, "acct-alpha")
  const sentBetaReply = await host.call(
    "send",
    "discord",
    "chan-shared",
    "reply from beta",
    randomUUID(),
    "acct-beta",
    undefined,
    { replyToId: "m-b1" }
  )
  assert.equal(sentBetaReply.accountId, "acct-beta")
  assert.equal(sentBetaReply.replyToId, "m-b1")

  // Health diagnostics log must never contain tokens.
  const healthFile = path.join(stateDir, "channel-health.jsonl")
  if (fs.existsSync(healthFile)) {
    const logContent = fs.readFileSync(healthFile, "utf8")
    assert.equal(logContent.includes("SUPER_SECRET_TOKEN"), false)
  }

  // Per-account logout disconnects only acct-alpha and keeps acct-beta connected.
  await host.call("logout", "discord", "acct-alpha")
  const remaining = await host.call("accounts", "discord")
  assert.deepEqual(
    remaining.map((a) => a.accountId),
    ["acct-beta"]
  )
})

test("channel-agent bridge requires explicit accountId when >1 connected and enforces approval (never auto-sends)", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-chan-agent-"))
  const bin = path.join(root, "bin")
  const stateDir = path.join(root, "state")
  fs.mkdirSync(bin)
  writeMultiAccountFixture(bin)

  const host = new ChannelRuntime({
    home: stateDir,
    binaryDir: bin,
    multiAccountEnabled: true,
  })
  await host.call("login", "discord", { addAccount: true })

  const approvalRequests = []
  let approvalMode = "decline"
  const bridge = await startChannelAgent({
    channelRuntime: host,
    services: ["discord"],
    approve: async (details) => {
      approvalRequests.push(details)
      if (approvalMode === "throw") throw new Error("dialog unavailable")
      return approvalMode
    },
  })
  t.after(async () => {
    await bridge.close()
    await host.close()
    fs.rmSync(root, { recursive: true, force: true })
  })

  const callTool = async (payload) => {
    const res = await fetch(`http://127.0.0.1:${bridge.port}/channel`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${bridge.token}`,
      },
      body: JSON.stringify(payload),
    })
    return { status: res.status, body: await res.json() }
  }

  // 1. list_accounts shows both accounts and signals requiresExplicitAccountId=true.
  const list = await callTool({ action: "list_accounts", service: "discord" })
  assert.equal(list.status, 200)
  assert.equal(list.body.requiresExplicitAccountId, true)
  assert.equal(list.body.accounts.length, 2)

  // 2. Omitting accountId on read, send, or reply is rejected BEFORE approval.
  const omittedRead = await callTool({
    action: "read_messages",
    service: "discord",
    channelId: "chan-shared",
  })
  assert.equal(omittedRead.status, 400)
  assert.match(omittedRead.body.error, /no default account/i)

  const omittedSend = await callTool({
    action: "send_message",
    service: "discord",
    channelId: "chan-shared",
    content: "should not prompt",
  })
  assert.equal(omittedSend.status, 400)
  assert.equal(
    approvalRequests.length,
    0,
    "omitted accountId must fail before requesting approval"
  )

  // 3. Explicit read works for both accounts independently.
  const readAlpha = await callTool({
    action: "read_messages",
    service: "discord",
    accountId: "acct-alpha",
    channelId: "chan-shared",
  })
  assert.equal(readAlpha.status, 200)
  assert.equal(readAlpha.body.accountId, "acct-alpha")
  assert.equal(readAlpha.body.messages[0].content, "alpha initial")

  const readBeta = await callTool({
    action: "read_messages",
    service: "discord",
    accountId: "acct-beta",
    channelId: "chan-shared",
  })
  assert.equal(readBeta.status, 200)
  assert.equal(readBeta.body.accountId, "acct-beta")
  assert.equal(readBeta.body.messages[0].content, "beta initial")

  // 4. Declined approval blocks send (never auto-sends).
  approvalMode = "decline"
  const declined = await callTool({
    action: "send_message",
    service: "discord",
    accountId: "acct-alpha",
    channelId: "chan-shared",
    content: "blocked message",
  })
  assert.equal(declined.status, 400)
  assert.match(declined.body.error, /declined/i)
  assert.equal(approvalRequests.length, 1)
  assert.equal(approvalRequests[0].accountId, "acct-alpha")

  // 5. Errored approval fails closed (never auto-sends) and reports approval error distinctly.
  approvalMode = "throw"
  const errored = await callTool({
    action: "reply_message",
    service: "discord",
    accountId: "acct-beta",
    channelId: "chan-shared",
    replyToId: "m-b1",
    content: "also blocked",
  })
  assert.equal(errored.status, 400)
  assert.match(errored.body.error, /Could not complete send approval/i)

  // Verify neither blocked send landed in the fixture.
  const alphaAfterDecline = await host.call(
    "messages",
    "discord",
    "chan-shared",
    50,
    "",
    "acct-alpha"
  )
  assert.equal(alphaAfterDecline.length, 1)

  // 6. Accepted approval sends and replies as the exact chosen account.
  approvalMode = "accept"
  const sentA = await callTool({
    action: "send_message",
    service: "discord",
    accountId: "acct-alpha",
    channelId: "chan-shared",
    content: "approved from alpha",
  })
  assert.equal(sentA.status, 200)
  assert.equal(sentA.body.sent, true)
  assert.equal(sentA.body.accountId, "acct-alpha")
  assert.equal(sentA.body.message.content, "approved from alpha")

  const repliedB = await callTool({
    action: "reply_message",
    service: "discord",
    accountId: "acct-beta",
    channelId: "chan-shared",
    replyToId: "m-b1",
    content: "approved reply from beta",
  })
  assert.equal(repliedB.status, 200)
  assert.equal(repliedB.body.sent, true)
  assert.equal(repliedB.body.accountId, "acct-beta")
  assert.equal(repliedB.body.message.replyToId, "m-b1")
})
