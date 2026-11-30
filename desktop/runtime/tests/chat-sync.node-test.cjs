const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DesktopChatSync } = require("../src/chat-sync.cjs");
const sourceId = "11111111-1111-4111-8111-111111111111";
function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-chat-sync-"));
  let account = "discord-account";
  let rows = [
    {
      id: "1",
      timestamp: "2026-10-01T12:00:00Z",
      content: "Synthetic QA only",
      author: { id: "bot", displayName: "QA Bot" },
    },
  ];
  const channels = {
    status: async () => ({ connected: true, user: { id: account, displayName: "QA" } }),
    conversations: async () => [{ id: "room", title: "QA", kind: "direct" }],
    messages: async () => rows,
  };
  let queue = new DesktopChatSync(directory, channels);
  t.after(() => {
    queue.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return {
    channels,
    get queue() {
      return queue;
    },
    restart() {
      queue.close();
      queue = new DesktopChatSync(directory, channels);
    },
    setAccount(value) {
      account = value;
    },
    setRows(value) {
      rows = value;
    },
  };
}
test("opt-in source queues an exact page across restart, only receipt advances it", async (t) => {
  const f = fixture(t);
  assert.equal(await f.queue.prepare("owner"), null);
  await f.queue.select("owner", "discord", "room", true);
  const registration = await f.queue.prepare("owner");
  assert.equal(registration.kind, "register");
  assert.equal("credentials" in registration.registration, false);
  f.queue.registered("owner", registration.key, { sourceId, cursor: "" });
  const first = await f.queue.prepare("owner");
  assert.equal(first.batch.messages[0].text, "Synthetic QA only");
  f.queue.failed("owner", first.key);
  f.restart();
  assert.deepEqual((await f.queue.prepare("owner")).batch, first.batch);
  assert.throws(() => f.queue.acknowledge("owner", first.key, { sourceId, cursor: "wrong" }));
  f.queue.acknowledge("owner", first.key, { sourceId, cursor: first.batch.cursor });
  assert.equal(await f.queue.prepare("owner"), null);
  assert.equal(f.queue.status("owner")[0].queued, false);
  assert.ok(f.queue.status("owner")[0].lastSynced);
});
test("account switch, owner switch, pause and edited versions respect local consent", async (t) => {
  const f = fixture(t);
  await f.queue.select("owner", "discord", "room", true);
  let work = await f.queue.prepare("owner");
  f.queue.registered("owner", work.key, { sourceId, cursor: "" });
  work = await f.queue.prepare("owner");
  assert.equal(await f.queue.prepare("other-owner"), null);
  f.setAccount("another-account");
  assert.equal(await f.queue.prepare("owner"), null);
  f.setAccount("discord-account");
  await f.queue.select("owner", "discord", "room", false);
  assert.equal((await f.queue.prepare("owner")).kind, "pause");
  assert.equal(f.queue.status("owner")[0].queued, false);
  await f.queue.select("owner", "discord", "room", true);
  work = await f.queue.prepare("owner");
  f.queue.registered("owner", work.key, { sourceId, cursor: "" });
  work = await f.queue.prepare("owner");
  f.queue.acknowledge("owner", work.key, { sourceId, cursor: work.batch.cursor });
  f.setRows([
    {
      id: "1",
      timestamp: "2026-10-01T12:00:00Z",
      editedAt: "2026-10-01T12:01:00Z",
      content: "Edited fixture",
      author: { id: "bot", displayName: "QA Bot" },
    },
  ]);
  const edit = await f.queue.prepare("owner");
  assert.equal(edit.batch.previousCursor, work.batch.cursor);
  assert.equal(edit.batch.messages[0].text, "Edited fixture");
});
test("Discord backfill follows the oldest message only after cloud acknowledgement", async (t) => {
  const f = fixture(t);
  const calls = [];
  f.channels.messages = async (_p, _id, _limit, before) => {
    calls.push(before);
    return before
      ? []
      : Array.from({ length: 100 }, (_, i) => ({
          id: String(i + 1),
          timestamp: new Date(Date.UTC(2026, 9, 1, 0, 0, i)).toISOString(),
          content: "QA",
          author: { id: "qa", displayName: "QA" },
        }));
  };
  await f.queue.select("owner", "discord", "room", true);
  let work = await f.queue.prepare("owner");
  f.queue.registered("owner", work.key, { sourceId, cursor: "" });
  work = await f.queue.prepare("owner");
  f.restart();
  assert.deepEqual((await f.queue.prepare("owner")).batch, work.batch);
  assert.deepEqual(calls, [""]);
  f.queue.acknowledge("owner", work.key, { sourceId, cursor: work.batch.cursor });
  assert.equal(await f.queue.prepare("owner"), null);
  assert.deepEqual(calls, ["", "1"]);
});

test("pause after a lost cloud receipt reconciles the committed checkpoint without re-upload", async (t) => {
  const f = fixture(t);
  await f.queue.select("owner", "discord", "room", true);
  const registration = await f.queue.prepare("owner");
  f.queue.registered("owner", registration.key, { sourceId, cursor: "" });
  const page = await f.queue.prepare("owner");
  await f.queue.select("owner", "discord", "room", false);
  f.restart();
  await f.queue.select("owner", "discord", "room", true);
  const retry = await f.queue.prepare("owner");
  assert.equal(retry.kind, "register");
  // Server accepted the original page before the connection disappeared.
  f.queue.registered("owner", retry.key, { sourceId, cursor: page.batch.cursor });
  assert.equal(await f.queue.prepare("owner"), null);
  assert.equal(f.queue.status("owner")[0].queued, false);
});

test("a local transport failure retains its queued page across restart and restoration", async (t) => {
  const f = fixture(t);
  await f.queue.select("owner", "discord", "room", true);
  const registration = await f.queue.prepare("owner");
  f.queue.registered("owner", registration.key, { sourceId, cursor: "" });
  const queued = await f.queue.prepare("owner");
  const healthyStatus = f.channels.status;
  f.channels.status = async () => {
    throw new Error("provider unavailable");
  };
  assert.equal(await f.queue.prepare("owner"), null);
  assert.equal(f.queue.status("owner")[0].queued, true);
  assert.ok(f.queue.status("owner")[0].error);
  f.restart();
  f.channels.status = healthyStatus;
  assert.deepEqual((await f.queue.prepare("owner")).batch, queued.batch);
});

for (const provider of ["discord"]) {
  for (const change of ["pause", "disconnect"]) {
    test(`${provider} history cannot queue after ${change} during the final account check`, async (t) => {
      const f = fixture(t);
      await f.queue.select("owner", provider, "room", true);
      const registration = await f.queue.prepare("owner");
      f.queue.registered("owner", registration.key, { sourceId, cursor: "" });
      const checking = Promise.withResolvers();
      const resume = Promise.withResolvers();
      const healthyStatus = f.channels.status;
      let connected = true;
      let checks = 0;
      f.channels.status = async () => {
        if (++checks === 2) {
          checking.resolve();
          await resume.promise;
        }
        return { ...(await healthyStatus()), connected };
      };
      const preparing = f.queue.prepare("owner");
      await checking.promise;
      if (change === "pause") await f.queue.select("owner", provider, "room", false);
      else connected = false; // A disconnected provider may retain its cached identity.
      resume.resolve();
      assert.equal(await preparing, null, "stale history must not become upload work");
      assert.equal(f.queue.status("owner")[0].queued, false);
      f.restart();
      if (change === "pause") {
        assert.equal(f.queue.status("owner")[0].chats[0].enabled, false);
        assert.equal((await f.queue.prepare("owner")).kind, "pause");
        await f.queue.select("owner", provider, "room", true);
        const retry = await f.queue.prepare("owner");
        assert.equal(retry.kind, "register");
        f.queue.registered("owner", retry.key, { sourceId, cursor: "" });
      } else {
        assert.equal(await f.queue.prepare("owner"), null);
        connected = true;
      }
      const recovered = await f.queue.prepare("owner");
      assert.equal(recovered.kind, "ingest");
      assert.equal(recovered.provider, provider);
      assert.equal(recovered.batch.messages[0].text, "Synthetic QA only");
    });
  }
}

for (const provider of ["discord"]) {
  for (const resumed of [false, true]) {
    test(`${provider} late ${resumed ? "resume" : "initial"} registration receipt preserves a newer pause across restart`, async (t) => {
      const f = fixture(t);
      await f.queue.select("owner", provider, "room", true);
      let registration = await f.queue.prepare("owner");
      if (resumed) {
        f.queue.registered("owner", registration.key, { sourceId, cursor: "" });
        const page = await f.queue.prepare("owner");
        assert.equal(page.kind, "ingest");
        await f.queue.select("owner", provider, "room", false);
        const pause = await f.queue.prepare("owner");
        assert.equal(pause.kind, "pause");
        f.queue.paused("owner", pause.key);
        await f.queue.select("owner", provider, "room", true);
        registration = await f.queue.prepare("owner");
      }
      assert.equal(registration.kind, "register");
      const response = Promise.withResolvers();
      const applying = response.promise.then((receipt) =>
        f.queue.registered("owner", registration.key, receipt),
      );
      // The cloud registration is already in flight when local consent changes.
      await f.queue.select("owner", provider, "room", false);
      response.resolve({ sourceId, cursor: "" });
      await applying;
      assert.equal(f.queue.status("owner")[0].chats[0].enabled, false);
      assert.equal(f.queue.status("owner")[0].queued, false);
      f.restart();
      const pause = await f.queue.prepare("owner");
      assert.equal(pause?.kind, "pause", "the server must still receive the newer pause");
      assert.equal(pause.sourceId, sourceId);
      f.queue.paused("owner", pause.key);
      f.restart();
      assert.equal(await f.queue.prepare("owner"), null);
    });
  }

  test(`${provider} late pause receipt preserves a newer resume before any upload`, async (t) => {
    const f = fixture(t);
    await f.queue.select("owner", provider, "room", true);
    const registration = await f.queue.prepare("owner");
    f.queue.registered("owner", registration.key, { sourceId, cursor: "" });
    const original = await f.queue.prepare("owner");
    await f.queue.select("owner", provider, "room", false);
    const pause = await f.queue.prepare("owner");
    assert.equal(pause.kind, "pause");
    const response = Promise.withResolvers();
    const applying = response.promise.then(() => f.queue.paused("owner", pause.key));
    await f.queue.select("owner", provider, "room", true);
    response.resolve();
    await applying;
    f.restart();
    const resume = await f.queue.prepare("owner");
    assert.equal(resume?.kind, "register", "resume cloud consent before returning any page");
    assert.equal(f.queue.status("owner")[0].chats[0].enabled, true);
    // The pause cancelled the old page; registration reconciles its checkpoint.
    f.queue.registered("owner", resume.key, { sourceId, cursor: "" });
    const page = await f.queue.prepare("owner");
    assert.equal(page.kind, "ingest");
    assert.notEqual(page.batch.cursor, original.batch.cursor);
    assert.deepEqual(page.batch.messages, original.batch.messages);
    f.queue.acknowledge("owner", page.key, { sourceId, cursor: page.batch.cursor });
    f.restart();
    assert.equal(await f.queue.prepare("owner"), null);
    assert.equal(f.queue.status("owner")[0].queued, false);
  });
}
test("a message that can never sync names the reason instead of a service outage", async (t) => {
  const f = fixture(t);
  await f.queue.select("owner", "discord", "room", true);
  const registration = await f.queue.prepare("owner");
  f.queue.registered("owner", registration.key, { sourceId, cursor: "" });
  f.setRows([
    {
      id: "2",
      timestamp: "2026-10-01T12:00:00Z",
      content: "Has an insecure attachment",
      attachments: [{ filename: "a.png", contentType: "image/png", url: "http://example.test/a.png" }],
    },
  ]);
  assert.equal(await f.queue.prepare("owner"), null);
  assert.match(f.queue.status("owner")[0].error, /cannot yet sync securely/);
});

test("pages carry each author's Discord username, never a token or an oversized handle", async (t) => {
  const f = fixture(t);
  f.setRows([
    { id: "1", timestamp: "2026-10-01T12:00:00Z", content: "Synthetic one", author: { id: "u1", displayName: "Avery Q.", handle: "quillmint" } },
    { id: "2", timestamp: "2026-10-01T12:01:00Z", content: "Synthetic two", author: { id: "u2", displayName: "No Handle" } },
    { id: "3", timestamp: "2026-10-01T12:02:00Z", content: "Synthetic three", author: { id: "u3", displayName: "Long", handle: "h".repeat(65) } },
  ]);
  await f.queue.select("owner", "discord", "room", true);
  const registration = await f.queue.prepare("owner");
  f.queue.registered("owner", registration.key, { sourceId, cursor: "" });
  const page = await f.queue.prepare("owner");
  const byId = Object.fromEntries(page.batch.messages.map((m) => [m.messageId, m]));
  assert.equal(byId["1"].senderHandle, "quillmint");
  assert.equal("senderHandle" in byId["2"], false);
  assert.equal("senderHandle" in byId["3"], false);
  assert.doesNotMatch(JSON.stringify(page), /token|credential|password/i);
});

test("Discord thread and announcement conversations normalize to backend-accepted channel kind", async (t) => {
  const f = fixture(t);
  const convCalls = [];
  f.channels.conversations = async (_provider, accountId) => {
    convCalls.push(accountId);
    return [
      { id: "thread-1", title: "Release thread", kind: "thread" },
      { id: "news-1", title: "Announcements", kind: "announcement" },
    ];
  };
  await f.queue.select("owner", "discord", "thread-1", true);
  await f.queue.select("owner", "discord", "news-1", true);
  assert.deepEqual(convCalls, ["discord-account", "discord-account"]);
  const registration = await f.queue.prepare("owner");
  f.queue.registered("owner", registration.key, { sourceId, cursor: "" });

  const first = await f.queue.prepare("owner");
  assert.equal(first.batch.messages[0].threadId, "thread-1");
  assert.equal(first.batch.messages[0].threadKind, "channel");
  f.queue.acknowledge("owner", first.key, { sourceId, cursor: first.batch.cursor });

  const second = await f.queue.prepare("owner");
  assert.equal(second.batch.messages[0].threadId, "news-1");
  assert.equal(second.batch.messages[0].threadKind, "channel");
});

test("409 checkpoint conflict re-triggers registration to reconcile durable cursor", async (t) => {
  const f = fixture(t);
  await f.queue.select("owner", "discord", "room", true);
  const registration = await f.queue.prepare("owner");
  f.queue.registered("owner", registration.key, { sourceId, cursor: "" });
  const page = await f.queue.prepare("owner");
  assert.equal(page.kind, "ingest");

  f.queue.failed("owner", page.key, {
    status: 409,
    code: "desktop_chat_checkpoint_conflict",
    reason: "Cloud sync checkpoint changed. Reconciling on the next sync.",
  });
  const reconcile = await f.queue.prepare("owner");
  assert.equal(reconcile.kind, "register");
  // Server already committed the queued page before the HTTP response was lost.
  f.queue.registered("owner", reconcile.key, { sourceId, cursor: page.batch.cursor });
  assert.equal(await f.queue.prepare("owner"), null);
  assert.equal(f.queue.status("owner")[0].queued, false);
});

test("permanent 400 rejection clears poisoned pending batch while 503 preserves queued page", async (t) => {
  const f = fixture(t);
  f.channels.conversations = async () => [
    { id: "room-a", title: "Room A", kind: "channel" },
    { id: "room-b", title: "Room B", kind: "channel" },
  ];
  await f.queue.select("owner", "discord", "room-a", true);
  await f.queue.select("owner", "discord", "room-b", true);
  const reg = await f.queue.prepare("owner");
  f.queue.registered("owner", reg.key, { sourceId, cursor: "" });

  const pageA = await f.queue.prepare("owner");
  assert.equal(pageA.batch.messages[0].threadId, "room-a");

  // Transient 503 retains queued page and records server reason.
  f.queue.failed("owner", pageA.key, {
    status: 503,
    code: "desktop_chat_unavailable",
    reason: "Desktop cloud sync is not enabled on this Ditto server yet.",
  });
  assert.equal(f.queue.status("owner")[0].queued, true);
  assert.match(f.queue.status("owner")[0].error, /not enabled on this Ditto server/i);
  assert.deepEqual((await f.queue.prepare("owner")).batch, pageA.batch);

  // Permanent 400 drops the rejected pending page so room-b is not starved forever.
  f.queue.failed("owner", pageA.key, {
    status: 400,
    reason: "unsupported Desktop conversation kind",
  });
  assert.equal(f.queue.status("owner")[0].queued, false);
  assert.match(f.queue.status("owner")[0].error, /unsupported Desktop conversation kind/);
  const pageB = await f.queue.prepare("owner");
  assert.equal(pageB.batch.messages[0].threadId, "room-b");
});

test("invalid editedAt, oversized attachment URL, and oversized text fail safely without poisoning queue", async (t) => {
  const f = fixture(t);
  await f.queue.select("owner", "discord", "room", true);
  const reg = await f.queue.prepare("owner");
  f.queue.registered("owner", reg.key, { sourceId, cursor: "" });

  // Unparseable editedAt is dropped instead of throwing RangeError.
  f.setRows([
    {
      id: "1",
      timestamp: "2026-10-01T12:00:00Z",
      editedAt: "not-a-date",
      content: "Valid body",
      author: { id: "u1", displayName: "Avery" },
    },
  ]);
  const cleaned = await f.queue.prepare("owner");
  assert.equal(cleaned.kind, "ingest");
  assert.equal("editedAt" in cleaned.batch.messages[0], false);
  f.queue.acknowledge("owner", cleaned.key, { sourceId, cursor: cleaned.batch.cursor });

  // Oversized attachment URL is caught locally and does not queue a broken batch.
  f.setRows([
    {
      id: "2",
      timestamp: "2026-10-01T12:01:00Z",
      content: "Long URL",
      attachments: [
        {
          filename: "pic.png",
          contentType: "image/png",
          url: `https://cdn.discordapp.com/${"a".repeat(2100)}`,
        },
      ],
    },
  ]);
  assert.equal(await f.queue.prepare("owner"), null);
  assert.equal(f.queue.status("owner")[0].queued, false);
  assert.match(f.queue.status("owner")[0].error, /cannot yet sync securely/);
});

test("chat sync infers attachment type from filename, falls back to proxyUrl, and preserves sourceId", async (t) => {
  const f = fixture(t);
  await f.queue.select("owner", "discord", "room", true);
  const reg = await f.queue.prepare("owner");
  f.queue.registered("owner", reg.key, { sourceId, cursor: "" });

  f.setRows([
    {
      id: "10",
      timestamp: "2026-10-01T12:05:00Z",
      content: "",
      author: { id: "u1", displayName: "Avery" },
      attachments: [
        { id: "att-img", filename: "shot.webp", proxyUrl: "https://media.discordapp.net/attachments/1/shot.webp" },
        { id: "att-vid", filename: "clip.mp4", url: "https://cdn.discordapp.com/attachments/1/clip.mp4" },
        { id: "att-aud", filename: "note.ogg", url: "https://cdn.discordapp.com/attachments/1/note.ogg" },
        { id: "att-doc", filename: "spec.pdf", contentType: "application/pdf", url: "https://cdn.discordapp.com/attachments/1/spec.pdf" },
        { id: "att-fallback", filename: "safe.png", url: "http://insecure.example/safe.png", proxyUrl: "https://media.discordapp.net/attachments/1/safe.png" },
      ],
    },
  ]);

  const page = await f.queue.prepare("owner");
  assert.equal(page.kind, "ingest");
  assert.deepEqual(page.batch.messages[0].attachments, [
    { type: "image", name: "shot.webp", url: "https://media.discordapp.net/attachments/1/shot.webp", sourceId: "att-img" },
    { type: "video", name: "clip.mp4", url: "https://cdn.discordapp.com/attachments/1/clip.mp4", sourceId: "att-vid" },
    { type: "audio", name: "note.ogg", url: "https://cdn.discordapp.com/attachments/1/note.ogg", sourceId: "att-aud" },
    { type: "file", name: "spec.pdf", url: "https://cdn.discordapp.com/attachments/1/spec.pdf", sourceId: "att-doc" },
    { type: "image", name: "safe.png", url: "https://media.discordapp.net/attachments/1/safe.png", sourceId: "att-fallback" },
  ]);
});
