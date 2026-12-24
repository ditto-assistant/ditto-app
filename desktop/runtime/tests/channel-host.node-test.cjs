const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { ChannelRuntime } = require("../channel-host.cjs");
const quote = text => `'${text.replaceAll("'", "'\\''")}'`;

for (const service of ["discord", "telegram"]) {
  test(`${service}: native host retains read/send receipts and rejects unrelated capabilities`, async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-channel-host-"));
    const bin = path.join(root, "bin");
    fs.mkdirSync(bin);
    const peer = path.join(__dirname, "fixtures/channel-sidecar.cjs");
    fs.writeFileSync(path.join(bin, `ditto-${service}-sidecar`),
      `#!/bin/sh\nexport DITTO_CHANNEL_FIXTURE_SERVICE=${service}\nexec ${quote(process.execPath)} ${quote(peer)} "$@"\n`, { mode: 0o700 });
    const events = [];
    const host = new ChannelRuntime({ home: path.join(root, "state"), binaryDir: bin, emit: e => events.push(e) });
    t.after(async () => { await host.close(); fs.rmSync(root, { recursive: true, force: true }); });
    assert.equal((await host.call("status", service)).connected, true);
    assert.equal((await host.call("conversations", service))[0].id, "fixture-chat");
    assert.equal((await host.call("messages", service, "fixture-chat", 80))[0].content, `${service} local fixture`);
    const intent = randomUUID();
    const first = await host.call("send", service, "fixture-chat", "keep this intent", intent, `${service}-fixture`);
    const retry = await host.call("send", service, "fixture-chat", "keep this intent", intent, `${service}-fixture`);
    assert.equal(retry.id, first.id);
    const requests = fs.readFileSync(path.join(root, "state", "fixture-requests.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
    assert.equal(requests.filter(r => r.method === "message.send").length, 1, "a confirmed retry must not submit again");
    await assert.rejects(host.call("send", service, "fixture-chat", "keep this intent", intent, "changed-account"), /account changed/);
    assert.equal((await host.call("messages", service, "fixture-chat", 80)).length, 2);
    assert.equal(events.filter(e => e.event === "message.created").length, 1);
    await assert.rejects(host.call("send", service, "fixture-chat", "bad identity", "invalid"), /stable intent/);
    await assert.rejects(host.call("messages", service, "fixture-chat", 1000), /page size/);
    await assert.rejects(host.call("messages", service, { arbitrary: "object" }), /Choose a conversation/);
    await assert.rejects(host.call("exec", service, "anything"), /Unsupported/);
    await assert.rejects(host.call("status", "arbitrary-provider"), /Choose a local/);
    assert.deepEqual(await host.syncCall("status", "account-a"), []);
    if (service === "discord") {
      await host.syncCall("select", "account-a", service, "fixture-chat", true);
      assert.equal((await host.syncCall("status", "account-a")).length, 1);
      assert.deepEqual(await host.syncCall("status", "account-b"), []);
    } else await assert.rejects(host.syncCall("select", "account-a", service, "fixture-chat", true), /Unsupported/);
    await host.close();
    await assert.rejects(host.call("status", service), /closing/);
  });
}

test("discord: full desktop actions, attachment staging cleanup, pagination, and account fencing", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-channel-host-discord-"))
  const bin = path.join(root, "bin")
  fs.mkdirSync(bin)
  const peer = path.join(__dirname, "fixtures/channel-sidecar.cjs")
  fs.writeFileSync(
    path.join(bin, "ditto-discord-sidecar"),
    `#!/bin/sh\nexport DITTO_CHANNEL_FIXTURE_SERVICE=discord\nexec ${quote(process.execPath)} ${quote(peer)} "$@"\n`,
    { mode: 0o700 }
  )
  const events = []
  const stateDir = path.join(root, "state")
  const host = new ChannelRuntime({ home: stateDir, binaryDir: bin, emit: e => events.push(e) })
  t.after(async () => {
    await host.close()
    fs.rmSync(root, { recursive: true, force: true })
  })

  assert.equal((await host.call("status", "discord")).connected, true)

  // Send with replyToId + staged attachment bytes (never raw renderer paths).
  const sendIntent = randomUUID()
  const sent = await host.call(
    "send",
    "discord",
    "fixture-chat",
    "with attachment",
    sendIntent,
    "discord-fixture",
    undefined,
    {
      replyToId: "fixture-original",
      attachments: [{ name: "hello.txt", bytes: new Uint8Array(Buffer.from("payload")) }],
    }
  )
  assert.ok(sent.id)
  assert.equal(sent.replyToId, "fixture-original")

  // Ensure temporary staged upload directories are cleaned up after send.
  const remaining = fs.readdirSync(stateDir).filter(entry => entry.startsWith(".upload-"))
  assert.equal(remaining.length, 0, "staged upload temp directory must be removed after send")

  // Pagination with beforeId.
  const older = await host.call("messages", "discord", "fixture-chat", 50, sent.id)
  assert.equal(older.length, 1)
  assert.equal(older[0].id, "fixture-original")

  // Edit, react, unreact, pin, list pins, unpin, delete.
  const edited = await host.call("edit", "discord", "fixture-chat", sent.id, "edited content", "discord-fixture")
  assert.equal(edited.content, "edited content")
  await assert.rejects(
    host.call("edit", "discord", "fixture-chat", sent.id, "hijack", "wrong-account"),
    /account changed/
  )

  await host.call("react", "discord", "fixture-chat", sent.id, "🔥", false, "discord-fixture")
  await host.call("react", "discord", "fixture-chat", sent.id, "🔥", true, "discord-fixture")

  await host.call("pin", "discord", "fixture-chat", sent.id, true, "discord-fixture")
  const pins = await host.call("pins", "discord", "fixture-chat")
  assert.equal(pins.length, 1)
  assert.equal(pins[0].id, sent.id)
  await host.call("pin", "discord", "fixture-chat", sent.id, false, "discord-fixture")
  assert.equal((await host.call("pins", "discord", "fixture-chat")).length, 0)

  // Typing, ack, members, friends, open-dm, create-thread, emojis.
  await host.call("typing", "discord", "fixture-chat", "discord-fixture")
  await assert.rejects(
    host.call("typing", "discord", "fixture-chat", "wrong-account"),
    /account changed/
  )
  await host.call("ack", "discord", "fixture-chat", sent.id, "discord-fixture")
  await assert.rejects(
    host.call("ack", "discord", "fixture-chat", sent.id, "wrong-account"),
    /account changed/
  )
  const members = await host.call("members", "discord", "fixture-chat", undefined, "fix", 25)
  assert.ok(Array.isArray(members) && members.length >= 1)
  const friends = await host.call("friends", "discord")
  assert.ok(Array.isArray(friends) && friends.length >= 1)
  const dm = await host.call("open-dm", "discord", "friend-1", "discord-fixture")
  assert.equal(dm.kind, "direct")
  const thread = await host.call("create-thread", "discord", "fixture-chat", "Release Thread", sent.id, "discord-fixture")
  assert.equal(thread.kind, "thread")
  assert.equal(thread.title, "Release Thread")
  const emojis = await host.call("emojis", "discord")
  assert.ok(Array.isArray(emojis))

  await host.call("delete", "discord", "fixture-chat", sent.id, "discord-fixture")
  const afterDelete = await host.call("messages", "discord", "fixture-chat", 50)
  assert.equal(afterDelete.some(m => m.id === sent.id), false)

  // Non-discord services must reject Discord-only mutations cleanly.
  await assert.rejects(
    host.call("edit", "telegram", "fixture-chat", "msg-1", "nope", "telegram-fixture"),
    /Discord/
  )
})

test("discord: attachment contentType, long filename extension preservation, error cleanup, and CDN fetch/refresh", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-channel-host-att-"))
  const bin = path.join(root, "bin")
  const stateDir = path.join(root, "state")
  fs.mkdirSync(bin)
  const peer = path.join(__dirname, "fixtures/channel-sidecar.cjs")
  fs.writeFileSync(
    path.join(bin, "ditto-discord-sidecar"),
    `#!/bin/sh\nexport DITTO_CHANNEL_FIXTURE_SERVICE=discord\nexec ${quote(process.execPath)} ${quote(peer)} "$@"\n`,
    { mode: 0o700 }
  )
  const host = new ChannelRuntime({ home: stateDir, binaryDir: bin })
  const originalFetch = globalThis.fetch
  t.after(async () => {
    globalThis.fetch = originalFetch
    await host.close()
    fs.rmSync(root, { recursive: true, force: true })
  })

  await host.call("status", "discord")

  // Attachment-only send preserves contentType and truncates long filenames while keeping extension.
  const longPdf = `${"a".repeat(140)}.pdf`
  const sent = await host.call(
    "send",
    "discord",
    "fixture-chat",
    "",
    randomUUID(),
    "discord-fixture",
    undefined,
    {
      attachments: [
        { name: longPdf, contentType: "application/pdf", bytes: new Uint8Array(Buffer.from("%PDF-1.4")) },
      ],
    }
  )
  assert.equal(sent.attachments.length, 1)
  assert.equal(sent.attachments[0].contentType, "application/pdf")
  assert.ok(sent.attachments[0].filename.endsWith(".pdf"), "extension must be preserved on truncation")
  assert.ok(sent.attachments[0].filename.length <= 120)

  // Staged temp directory is removed even when the sidecar rejects the upload.
  await assert.rejects(
    host.call("send", "discord", "fixture-chat", "fixture upload error", randomUUID(), "discord-fixture", undefined, {
      attachments: [{ name: "too-big.zip", contentType: "application/zip", bytes: new Uint8Array(Buffer.from("PK")) }],
    }),
    /too large/i
  )
  assert.equal(fs.readdirSync(stateDir).filter(e => e.startsWith(".upload-")).length, 0)

  // fetch-attachment rejects non-Discord CDN URLs (SSRF check).
  await assert.rejects(
    host.call("fetch-attachment", "discord", "https://evil.example/secret.pdf", "discord-fixture"),
    /Only Discord attachment URLs/i
  )

  // fetch-attachment auto-refreshes an expired Discord CDN URL on 403 and cancels error response bodies.
  const fetchedUrls = []
  let cancelledBodies = 0
  globalThis.fetch = async (url) => {
    fetchedUrls.push(String(url))
    if (!String(url).includes("refreshed=1")) {
      return {
        status: 403,
        ok: false,
        headers: new Headers(),
        body: {
          async cancel() {
            cancelledBodies += 1
          },
        },
      }
    }
    return new Response(new Uint8Array(Buffer.from("PDF-BYTES")), {
      status: 200,
      headers: { "content-type": "application/pdf" },
    })
  }
  const fetched = await host.call(
    "fetch-attachment",
    "discord",
    "https://cdn.discordapp.com/attachments/fixture/report.pdf?ex=old",
    "discord-fixture",
    "fixture-chat",
    sent.id
  )
  assert.equal(fetched.refreshed, true)
  assert.equal(cancelledBodies, 1, "403 error response body must be cancelled before retry")
  assert.equal(fetched.contentType, "application/pdf")
  assert.equal(fetched.filename, "report.pdf")
  assert.equal(Buffer.from(fetched.bytes).toString("utf8"), "PDF-BYTES")
  assert.equal(fetchedUrls.length, 2)
  assert.ok(fetchedUrls[1].includes("refreshed=1"))

  // Non-OK (500) responses also cancel their body before throwing.
  globalThis.fetch = async () => ({
    status: 500,
    ok: false,
    headers: new Headers(),
    body: {
      async cancel() {
        cancelledBodies += 1
      },
    },
  })
  await assert.rejects(
    host.call(
      "fetch-attachment",
      "discord",
      "https://cdn.discordapp.com/attachments/fixture/err.pdf",
      "discord-fixture"
    ),
    /HTTP 500/
  )
  assert.equal(cancelledBodies, 2, "500 error response body must be cancelled before throwing")

  // If refreshAttachments rejects after a 403, preserve the original expired-attachment error.
  const origRefresh = host.channels.refreshAttachments.bind(host.channels)
  host.channels.refreshAttachments = async () => {
    throw new Error("Discord account changed")
  }
  globalThis.fetch = async () => new Response("expired", { status: 403 })
  try {
    await assert.rejects(
      host.call(
        "fetch-attachment",
        "discord",
        "https://cdn.discordapp.com/attachments/fixture/gone.pdf",
        "discord-fixture"
      ),
      /Attachment expired or unavailable \(HTTP 403\)/
    )
  } finally {
    host.channels.refreshAttachments = origRefresh
  }

  // Malformed percent-escapes in a Discord CDN filename must not crash fetch-attachment.
  globalThis.fetch = async () =>
    new Response(new Uint8Array(Buffer.from("OK")), {
      status: 200,
      headers: { "content-type": "text/plain" },
    })
  const badPercent = await host.call(
    "fetch-attachment",
    "discord",
    "https://cdn.discordapp.com/attachments/fixture/100%ZZ_notes.txt",
    "discord-fixture"
  )
  assert.equal(Buffer.from(badPercent.bytes).toString("utf8"), "OK")
  assert.ok(badPercent.filename.endsWith(".txt"))
})

test("discord: relayed send with staged image cleans temp dir and echoes message.created to ChannelRuntime emit", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-channel-host-relay-"))
  const bin = path.join(root, "bin")
  const stateDir = path.join(root, "state")
  fs.mkdirSync(bin)
  const peer = path.join(__dirname, "fixtures/channel-sidecar.cjs")
  fs.writeFileSync(
    path.join(bin, "ditto-discord-sidecar"),
    `#!/bin/sh\nexport DITTO_CHANNEL_FIXTURE_SERVICE=discord\nexec ${quote(process.execPath)} ${quote(peer)} "$@"\n`,
    { mode: 0o700 }
  )
  const events = []
  const originalFetch = globalThis.fetch
  const imagePayload = Buffer.from("\x89PNG\r\n\x1a\nrelayed-image")
  const transferId = randomUUID()
  globalThis.fetch = async (url) => {
    if (String(url).endsWith(`/api/v5/desktop/channels/attachments/${transferId}`)) {
      return new Response(imagePayload, {
        status: 200,
        headers: { "content-type": "application/octet-stream" },
      })
    }
    return new Response("not found", { status: 404 })
  }
  const host = new ChannelRuntime({
    home: stateDir,
    binaryDir: bin,
    allowLocal: true,
    emit: (e) => events.push(e),
  })
  t.after(async () => {
    globalThis.fetch = originalFetch
    await host.close()
    fs.rmSync(root, { recursive: true, force: true })
  })

  host.relay.base = "http://127.0.0.1:8080"
  host.relay.token = "relay-token"
  const actionId = randomUUID()
  const result = await host.relay.dispatch(
    "discord",
    "send_message",
    {
      accountId: "discord-fixture",
      channelId: "fixture-chat",
      content: "from mobile",
      actionId,
      attachments: [
        {
          id: transferId,
          name: "mobile.png",
          contentType: "image/png",
          size: imagePayload.byteLength,
        },
      ],
    },
    randomUUID()
  )
  assert.equal(result.sent, true)
  assert.equal(result.message.attachments.length, 1)
  assert.equal(result.message.attachments[0].filename, "mobile.png")
  assert.equal(result.message.attachments[0].size, imagePayload.byteLength)

  const remaining = fs.readdirSync(stateDir).filter(entry => entry.startsWith(".upload-"))
  assert.equal(remaining.length, 0, "staged upload temp dir must be cleaned up after relayed send")

  const created = events.filter(e => e.event === "message.created" && e.data?.id === result.message.id)
  assert.ok(created.length >= 1, "relayed send must emit message.created to desktop listeners")
  assert.equal(created[created.length - 1].data.attachments[0].filename, "mobile.png")
})

test("Google Messages requires explicit on-demand sidecar configuration (no bundled AGPL binary)", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-channel-host-"))
  const host = new ChannelRuntime({ home: root, binaryDir: root })
  t.after(async () => { await host.close(); fs.rmSync(root, { recursive: true, force: true }) })
  const status = await host.call("status", "googlemessages")
  assert.equal(status.connected, false)
  assert.equal(status.configured, false)
  await assert.rejects(host.call("login", "googlemessages"), /not configured/)
})

test("ChannelRuntime reuses fresh connected status for immediate reads and invalidates on lifecycle transitions", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-channel-host-status-cache-"))
  let statusCalls = 0
  let emitEvent = () => {}
  class Channels {
    constructor(_bin, _home, emit) {
      this.clients = {}
      emitEvent = emit
    }
    async status() {
      statusCalls += 1
      return {
        connected: true,
        user: { id: "d-1", displayName: "Me" },
        accounts: [{ accountId: "d-1", connected: true, user: { id: "d-1", displayName: "Me" } }],
      }
    }
    async conversations() { return [{ id: "ch-1", accountId: "d-1", title: "general", kind: "channel" }] }
    async messages() { return [{ id: "m-1", channelId: "ch-1", content: "hi" }] }
    async listEmojis() { return [] }
    async logout() { return { connected: false } }
    close() {}
  }
  let nowMs = 1_000_000
  const host = new ChannelRuntime({
    home: root,
    binaryDir: root,
    Channels,
    Sync: class { close() {} },
    localSlack: false,
    now: () => nowMs,
  })
  t.after(async () => { await host.close(); fs.rmSync(root, { recursive: true, force: true }) })

  // Opening Discord: status -> conversations -> messages + emojis should invoke sidecar status only once.
  assert.equal((await host.call("status", "discord")).connected, true)
  assert.equal((await host.call("conversations", "discord")).length, 1)
  await Promise.all([
    host.call("messages", "discord", "ch-1", 50, ""),
    host.call("emojis", "discord", "g-1"),
  ])
  assert.equal(statusCalls, 1, "immediate read sequence must reuse connected status")

  // Advancing past the TTL expires the cached read status cleanly.
  nowMs += 2500
  assert.equal((await host.call("conversations", "discord")).length, 1)
  assert.equal(statusCalls, 2, "expired cached read status must refresh")

  // Lifecycle event immediately invalidates the read status cache.
  emitEvent({ service: "discord", event: "connection.status", data: { connected: true } })
  assert.equal((await host.call("conversations", "discord")).length, 1)
  assert.equal(statusCalls, 3, "connection.status event must invalidate cached read status")

  // Logout also invalidates the read status cache.
  await host.call("logout", "discord")
  assert.equal((await host.call("conversations", "discord")).length, 1)
  assert.ok(statusCalls >= 5, "logout must invalidate cached read status")
})

for (const service of process.platform === "darwin" ? ["imessage"] : []) {
  test(`${service}: an uncertain send without a receipt API stays fenced`, async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-channel-host-"))
    const sends = []
    let lose = true
    class Channels {
      constructor() { this.clients = {} }
      async status() { return { connected: true } }
      async send(...args) {
        sends.push(args)
        if (lose) throw new Error("connection reset after delivery")
        return { id: "sent-1" }
      }
      sidecar() { throw new Error("no sidecar for this service") }
      close() {}
    }
    const host = new ChannelRuntime({ home: root, binaryDir: root, Channels, Sync: class { close() {} } })
    t.after(async () => { await host.close(); fs.rmSync(root, { recursive: true, force: true }) })
    const account = "this-mac"
    assert.equal((await host.call("status", service)).user.id, account)
    const intent = randomUUID()
    await assert.rejects(host.call("send", service, "42", "hello", intent, "someone-else", "+15550100"), /account changed/)
    await assert.rejects(host.call("send", service, "42", "hello", intent, account), /verified recipient/)
    await assert.rejects(host.call("send", service, "42", "hello", intent, account, "+15550100"), /connection reset/)
    lose = false
    await assert.rejects(host.call("send", service, "42", "hello", intent, account, "+15550100"), /uncertain/)
    assert.equal(sends.length, 1, "a retry of an uncertain intent never submits again")
    assert.equal(sends[0][3], "+15550100", "iMessage receives the verified recipient handle")
    const fresh = await host.call("send", service, "42", "hello", randomUUID(), account, "+15550100")
    assert.equal(fresh.id, "sent-1")
  })
}
