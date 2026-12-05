const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DesktopChatSync, ACTIVE_CHAT_WINDOW_MS } = require("../src/chat-sync.cjs");

const sourceId = "11111111-1111-4111-8111-111111111111";
const secondSourceId = "22222222-2222-4222-8222-222222222222";

function fixture(t, opts = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-chat-sync-"));
  let nowMs = opts.nowMs ?? Date.parse("2026-11-30T12:00:00Z");
  let accounts = opts.accounts ?? [
    { accountId: "discord-account", displayName: "QA", handle: "qa_handle", connected: true },
  ];
  let gmConnected = opts.gmConnected ?? false;
  let conversations = opts.conversations ?? [
    {
      id: "room",
      title: "QA",
      kind: "direct",
      latestMessageAt: new Date(nowMs - 60_000).toISOString(),
    },
  ];
  let rows = opts.rows ?? [
    {
      id: "1",
      timestamp: new Date(nowMs - 60_000).toISOString(),
      content: "Synthetic QA only",
      author: { id: "bot", displayName: "QA Bot" },
    },
  ];
  const channels = {
    status: async (provider) => {
      if (provider === "googlemessages") {
        return {
          connected: gmConnected,
          user: { id: "gm-account", displayName: "Phone" },
        };
      }
      return {
        connected: accounts.some((a) => a.connected !== false),
        user: accounts[0]
          ? {
              id: accounts[0].accountId,
              displayName: accounts[0].displayName,
              handle: accounts[0].handle,
            }
          : undefined,
        accounts: accounts.map((a) => ({
          accountId: a.accountId,
          connected: a.connected !== false,
          user: { id: a.accountId, displayName: a.displayName, handle: a.handle },
        })),
      };
    },
    conversations: async (_provider, _accountId) => conversations,
    messages: async () => rows,
  };
  let queue = new DesktopChatSync(directory, channels, { now: () => nowMs });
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
      queue = new DesktopChatSync(directory, channels, { now: () => nowMs });
    },
    advance(ms) {
      nowMs += ms;
    },
    setAccounts(next) {
      accounts = next;
    },
    setAccount(id) {
      accounts = [{ accountId: id, displayName: "QA", handle: "qa", connected: true }];
    },
    setConversations(next) {
      conversations = next;
    },
    setRows(next) {
      rows = next;
    },
  };
}

test("Discord account defaults off until explicit opt-in, then syncs register (account consent) -> catalog -> active recent messages", async (t) => {
  const f = fixture(t);
  const nowIso = "2026-11-30T11:59:00Z";
  const oldIso = "2026-09-01T00:00:00Z";
  const fetchedChannels = [];
  f.setConversations([
    { id: "recent-dm", title: "Alex", kind: "direct", latestMessageAt: nowIso },
    { id: "ancient-ch", title: "archive", kind: "channel", guildId: "g1", guildName: "HQ", latestMessageAt: oldIso },
  ]);
  f.channels.messages = async (_p, channelId) => {
    fetchedChannels.push(channelId);
    return [
      {
        id: "m-1",
        timestamp: nowIso,
        content: `hello ${channelId}`,
        author: { id: "u1", displayName: "Alex", handle: "alex" },
      },
    ];
  };

  // 0. Newly connected Discord account uploads nothing before explicit user opt-in.
  assert.equal(await f.queue.prepare("owner"), null);
  assert.equal(f.queue.status("owner")[0].accountEnabled, false);
  assert.deepEqual(fetchedChannels, []);

  // 1. Explicit account-level opt-in registers with the distinct account-scope consent version.
  await f.queue.setAccountSync("owner", "discord", "discord-account", true);
  const reg = await f.queue.prepare("owner");
  assert.equal(reg.kind, "register");
  assert.equal(reg.registration.accountId, "discord-account");
  assert.equal(reg.registration.consentVersion, "2026-11-desktop-chat-account-v1");
  assert.equal("credentials" in reg.registration, false);
  f.queue.registered("owner", reg.key, { sourceId, cursor: "" });

  // 2. Syncs full conversation catalog FIRST (both recent and ancient chats indexed).
  const catalog = await f.queue.prepare("owner");
  assert.equal(catalog.kind, "catalog");
  assert.equal(catalog.batch.conversations.length, 2);
  assert.equal(catalog.batch.accountHandle, "qa_handle");
  assert.equal(catalog.batch.accountDisplayName, "QA");
  f.queue.catalogAcked("owner", catalog.key, catalog.catalogDigest);

  // 3. Fetches messages ONLY for active/recent chat, NOT ancient-ch.
  const first = await f.queue.prepare("owner");
  assert.equal(first.kind, "ingest");
  assert.equal(first.batch.messages[0].threadId, "recent-dm");
  assert.deepEqual(fetchedChannels, ["recent-dm"]);
  f.queue.acknowledge("owner", first.key, { sourceId, cursor: first.batch.cursor });

  // Non-forced live touch within the 15s priority cooldown does not re-fetch recent-dm.
  f.queue.touchChat("owner", "discord", "recent-dm", "discord-account");
  assert.equal(await f.queue.prepare("owner"), null);
  assert.deepEqual(fetchedChannels, ["recent-dm"]);

  // 4. Clicking ancient-ch on Desktop calls touchChat(..., { force: true }) -> hydrates immediately on demand.
  f.queue.touchChat("owner", "discord", "ancient-ch", "discord-account", { force: true });
  const onDemand = await f.queue.prepare("owner");
  assert.equal(onDemand.kind, "ingest");
  assert.equal(onDemand.batch.messages[0].threadId, "ancient-ch");
  assert.deepEqual(fetchedChannels, ["recent-dm", "ancient-ch"]);
  f.queue.acknowledge("owner", onDemand.key, { sourceId, cursor: onDemand.batch.cursor });
  assert.equal(await f.queue.prepare("owner"), null);
});

test("Discord supports per-account pause/resume and per-chat exclusion", async (t) => {
  const f = fixture(t);
  const nowIso = "2026-11-30T11:59:00Z";
  f.setConversations([
    { id: "chat-keep", title: "Keep", kind: "direct", latestMessageAt: nowIso },
    { id: "chat-mute", title: "Mute", kind: "channel", latestMessageAt: nowIso },
  ]);

  await f.queue.setAccountSync("owner", "discord", "discord-account", true);
  const reg = await f.queue.prepare("owner");
  f.queue.registered("owner", reg.key, { sourceId, cursor: "" });
  const cat = await f.queue.prepare("owner");
  assert.equal(cat.kind, "catalog");
  f.queue.catalogAcked("owner", cat.key, cat.catalogDigest);

  // Exclude chat-mute via select(..., false).
  await f.queue.select("owner", "discord", "chat-mute", false, "discord-account");
  assert.equal(f.queue.isChatExcluded("owner", "discord", "discord-account", "chat-mute"), true);
  assert.equal(f.queue.isChatExcluded("owner", "discord", "discord-account", "chat-keep"), false);

  // Catalog refreshes without the excluded chat.
  const catAfterExclude = await f.queue.prepare("owner");
  assert.equal(catAfterExclude.kind, "catalog");
  assert.deepEqual(
    catAfterExclude.batch.conversations.map((i) => i.threadId),
    ["chat-keep"],
  );
  f.queue.catalogAcked("owner", catAfterExclude.key, catAfterExclude.catalogDigest);

  // Touching an excluded chat is ignored.
  f.queue.touchChat("owner", "discord", "chat-mute", "discord-account");
  const msgWork = await f.queue.prepare("owner");
  assert.equal(msgWork.kind, "ingest");
  assert.equal(msgWork.batch.messages[0].threadId, "chat-keep");
  f.queue.acknowledge("owner", msgWork.key, { sourceId, cursor: msgWork.batch.cursor });
  assert.equal(await f.queue.prepare("owner"), null);

  // Pause the entire Discord account.
  await f.queue.setAccountSync("owner", "discord", "discord-account", false);
  assert.equal(f.queue.isChatExcluded("owner", "discord", "discord-account", "chat-keep"), true);
  const pauseWork = await f.queue.prepare("owner");
  assert.equal(pauseWork.kind, "pause");
  f.queue.paused("owner", pauseWork.key);
  f.restart();
  assert.equal(await f.queue.prepare("owner"), null);
  assert.equal(f.queue.status("owner")[0].accountEnabled, false);

  // Resume the Discord account.
  await f.queue.setAccountSync("owner", "discord", "discord-account", true);
  const resumeReg = await f.queue.prepare("owner");
  assert.equal(resumeReg.kind, "register");
  f.queue.registered("owner", resumeReg.key, { sourceId, cursor: msgWork.batch.cursor });
  assert.equal(f.queue.status("owner")[0].accountEnabled, true);
});

test("diverged server cursor auto-reconciles on register without throwing conflict loop", async (t) => {
  const f = fixture(t);
  await f.queue.setAccountSync("owner", "discord", "discord-account", true);
  const reg = await f.queue.prepare("owner");
  f.queue.registered("owner", reg.key, { sourceId, cursor: "" });
  const cat = await f.queue.prepare("owner");
  f.queue.catalogAcked("owner", cat.key, cat.catalogDigest);
  const page = await f.queue.prepare("owner");
  assert.equal(page.kind, "ingest");

  // Simulate 409 checkpoint conflict where server cursor moved to an unrelated value.
  f.queue.failed("owner", page.key, {
    status: 409,
    code: "desktop_chat_checkpoint_conflict",
    reason: "Cloud sync checkpoint changed. Reconciling on the next sync.",
  });
  const reconcile = await f.queue.prepare("owner");
  assert.equal(reconcile.kind, "register");
  // Previously this threw "Cloud sync checkpoint differs from this Mac. Pause sync and reconnect."
  // Now it adopts the server's authoritative cursor and rebases the pending batch so no messages are lost.
  f.queue.registered("owner", reconcile.key, { sourceId, cursor: "newer-server-cursor" });
  assert.equal(f.queue.status("owner")[0].error, "");
  assert.equal(f.queue.status("owner")[0].queued, true);

  // Next ingest replays the preserved pending batch rebased onto the adopted server cursor.
  const nextPage = await f.queue.prepare("owner");
  assert.equal(nextPage.kind, "ingest");
  assert.equal(nextPage.batch.previousCursor, "newer-server-cursor");
  assert.notEqual(nextPage.batch.cursor, page.batch.cursor);
  assert.deepEqual(nextPage.batch.messages, page.batch.messages);
});

test("multiple Discord accounts maintain independent sync toggles and catalogs", async (t) => {
  const f = fixture(t, {
    accounts: [
      { accountId: "acct-personal", displayName: "Personal", handle: "me", connected: true },
      { accountId: "acct-work", displayName: "Work", handle: "work", connected: true },
    ],
  });

  // Enable only acct-personal while leaving acct-work off.
  await f.queue.setAccountSync("owner", "discord", "acct-personal", true);
  const reg = await f.queue.prepare("owner");
  assert.equal(reg.kind, "register");
  assert.equal(reg.registration.accountId, "acct-personal");
  f.queue.registered("owner", reg.key, { sourceId, cursor: "" });

  // Enable acct-work -> gets its own independent registration.
  await f.queue.setAccountSync("owner", "discord", "acct-work", true);
  const nextWork = await f.queue.prepare("owner");
  assert.ok(nextWork);
  const statuses = f.queue.status("owner");
  assert.equal(statuses.length, 2);
  assert.ok(statuses.every((s) => s.accountEnabled === true));
  // Ensure second source can register independently too.
  if (nextWork.kind === "register") {
    f.queue.registered("owner", nextWork.key, { sourceId: secondSourceId, cursor: "" });
  }
});

test("Google Messages supports account-level sync with archived catalog state, encrypted attachments, and checkpoint persistence across restart", async (t) => {
  const nowIso = "2026-11-30T11:59:00Z";
  const f = fixture(t, {
    accounts: [],
    gmConnected: true,
    conversations: [
      { id: "room", title: "Romanee", kind: "direct", latestMessageAt: nowIso, archived: false },
      { id: "spam", title: "37994", kind: "direct", latestMessageAt: nowIso, archived: true },
    ],
    rows: [
      {
        id: "1",
        timestamp: nowIso,
        content: "Synthetic QA only",
        author: { id: "p1", displayName: "Romanee" },
        attachments: [
          {
            id: "1-att-0",
            filename: "PXL_1234.jpg",
            contentType: "image/jpeg",
            url: "local-media://googlemessages/room/1/1-att-0",
          },
        ],
      },
    ],
  });
  assert.equal(await f.queue.prepare("owner"), null);
  await f.queue.setAccountSync("owner", "googlemessages", "gm-account", true);
  const reg = await f.queue.prepare("owner");
  assert.equal(reg.kind, "register");
  assert.equal(reg.provider, "googlemessages");
  assert.equal(reg.registration.consentVersion, "2026-11-desktop-chat-account-v1");
  f.queue.registered("owner", reg.key, { sourceId, cursor: "" });
  const cat = await f.queue.prepare("owner");
  assert.equal(cat.kind, "catalog");
  assert.equal(cat.batch.conversations.length, 2);
  assert.equal(cat.batch.conversations.find((c) => c.threadId === "spam").archived, true);
  f.queue.catalogAcked("owner", cat.key, cat.catalogDigest);
  const first = await f.queue.prepare("owner");
  assert.equal(first.kind, "ingest");
  assert.equal(first.batch.messages[0].threadId, "room");
  assert.equal(first.batch.messages[0].text, "Synthetic QA only");
  assert.equal(first.batch.messages[0].attachments[0].url, "");
  assert.equal(first.batch.messages[0].attachments[0].name, "PXL_1234.jpg");
  f.queue.failed("owner", first.key);
  f.restart();
  assert.deepEqual((await f.queue.prepare("owner")).batch, first.batch);
  f.queue.acknowledge("owner", first.key, { sourceId, cursor: first.batch.cursor });
  assert.equal(await f.queue.prepare("owner"), null);
});

test("404 on /catalog degrades gracefully for older backends without stalling ingest", async (t) => {
  const f = fixture(t);
  await f.queue.setAccountSync("owner", "discord", "discord-account", true);
  const reg = await f.queue.prepare("owner");
  f.queue.registered("owner", reg.key, { sourceId, cursor: "" });
  const cat = await f.queue.prepare("owner");
  assert.equal(cat.kind, "catalog");
  f.queue.failed("owner", cat.key, { status: 404, reason: "Not found" });
  assert.equal(f.queue.status("owner")[0].error, "");
  const page = await f.queue.prepare("owner");
  assert.equal(page.kind, "ingest");
});

test("pages carry senderHandle, avatarUrl, reactions, attachments, and sanitize invalid data safely", async (t) => {
  const f = fixture(t);
  await f.queue.setAccountSync("owner", "discord", "discord-account", true);
  const reg = await f.queue.prepare("owner");
  f.queue.registered("owner", reg.key, { sourceId, cursor: "" });
  const cat = await f.queue.prepare("owner");
  f.queue.catalogAcked("owner", cat.key, cat.catalogDigest);

  f.setRows([
    {
      id: "10",
      timestamp: "2026-11-30T11:59:00Z",
      editedAt: "not-a-date",
      content: "Rich message",
      author: {
        id: "u1",
        displayName: "Avery",
        handle: "quillmint",
        avatarUrl: "https://cdn.discordapp.com/avatars/u1/a.png",
      },
      reactions: [{ emoji: "🔥", count: 2, byMe: true }],
      attachments: [
        {
          id: "att-1",
          filename: "shot.webp",
          proxyUrl: "https://media.discordapp.net/attachments/1/shot.webp",
        },
      ],
    },
  ]);

  const page = await f.queue.prepare("owner");
  assert.equal(page.kind, "ingest");
  const msg = page.batch.messages[0];
  assert.equal(msg.senderHandle, "quillmint");
  assert.equal(msg.senderAvatarUrl, "https://cdn.discordapp.com/avatars/u1/a.png");
  assert.equal("editedAt" in msg, false);
  assert.deepEqual(msg.reactions, [{ emoji: "🔥", count: 2, byMe: true }]);
  assert.deepEqual(msg.attachments, [
    {
      type: "image",
      name: "shot.webp",
      url: "https://media.discordapp.net/attachments/1/shot.webp",
      sourceId: "att-1",
    },
  ]);
  assert.doesNotMatch(JSON.stringify(page), /token|credential|password/i);
  assert.ok(ACTIVE_CHAT_WINDOW_MS > 0);
});

test("legacy Discord source without syncMode stays per-chat and does not upload unselected chats", async (t) => {
  const now = Date.parse("2026-11-30T12:00:00Z");
  const f = fixture(t, {
    nowMs: now,
    conversations: [
      { id: "dm-opted-in", title: "Opted In", kind: "dm", latestMessageAt: new Date(now).toISOString() },
      { id: "dm-unselected", title: "Private Unselected", kind: "dm", latestMessageAt: new Date(now).toISOString() },
    ],
  });
  const byChat = {
    "dm-opted-in": [
      { id: "m1", content: "allowed message", timestamp: new Date(now).toISOString(), author: { id: "u1", displayName: "A" } },
    ],
    "dm-unselected": [
      { id: "m2", content: "must not upload", timestamp: new Date(now).toISOString(), author: { id: "u2", displayName: "B" } },
    ],
  };
  f.channels.messages = async (_service, chatId) => byChat[chatId] || [];

  // Seed a legacy pre-account-mode row directly in SQLite (no syncMode field).
  await f.queue.prepare("owner");
  const key = f.queue.status("owner")[0].key;
  f.queue.db
    .prepare("INSERT OR REPLACE INTO sources(key, value) VALUES(?, ?)")
    .run(
      key,
      JSON.stringify({
        key,
        uid: "owner",
        provider: "discord",
        accountId: "discord-account",
        displayName: "QA",
        sourceId,
        cursor: "",
        chats: [{ id: "dm-opted-in", title: "Opted In", kind: "dm", enabled: true, before: "", complete: false }],
      }),
    );

  const work = await f.queue.prepare("owner");
  assert.equal(work.kind, "ingest");
  assert.deepEqual(
    work.batch.messages.map((m) => m.threadId),
    ["dm-opted-in"],
  );
  f.queue.acknowledge("owner", work.key, { sourceId, cursor: work.batch.cursor });
  const next = await f.queue.prepare("owner");
  assert.equal(next, null);
});

test("failing priority chat is cleared from priority queue so other chats are not starved", async (t) => {
  const now = Date.parse("2026-11-30T12:00:00Z");
  const f = fixture(t, {
    nowMs: now,
    conversations: [
      { id: "broken-chat", title: "Broken", kind: "channel", latestMessageAt: new Date(now).toISOString() },
      { id: "healthy-chat", title: "Healthy", kind: "dm", latestMessageAt: new Date(now).toISOString() },
    ],
  });
  f.channels.messages = async (_service, chatId) => {
    if (chatId === "broken-chat") {
      throw new Error("forbidden");
    }
    return [
      { id: "h1", content: "still syncs", timestamp: new Date(now).toISOString(), author: { id: "u1", displayName: "Friend" } },
    ];
  };

  await f.queue.setAccountSync("owner", "discord", "discord-account", true);
  const reg = await f.queue.prepare("owner");
  f.queue.registered("owner", reg.key, { sourceId, cursor: "" });
  const cat = await f.queue.prepare("owner");
  f.queue.catalogAcked("owner", cat.key, cat.catalogDigest);

  await f.queue.touchChat("owner", "discord", "healthy-chat", "discord-account");
  await f.queue.touchChat("owner", "discord", "broken-chat", "discord-account");

  // First prepare attempts broken-chat, fails, and drops it from priority queue.
  const first = await f.queue.prepare("owner");
  assert.equal(first, null);

  // Next prepare advances to healthy-chat instead of starving on broken-chat.
  const second = await f.queue.prepare("owner");
  assert.equal(second.kind, "ingest");
  assert.equal(second.batch.messages[0].threadId, "healthy-chat");
});

test("DesktopChatSync backs off status polling on Discord rate_limited and captcha_required instead of hammering", async (t) => {
  let nowMs = Date.parse("2026-12-02T12:00:00.000Z");
  let statusCalls = 0;
  let detail = "Discord asked for a CAPTCHA to finish QR sign-in.";
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-chat-sync-backoff-"));
  const queue = new DesktopChatSync(
    directory,
    {
      status: async (provider) => {
        if (provider !== "discord") {
          return { connected: false, loginPending: false, detail: "", accounts: [] };
        }
        statusCalls += 1;
        return { connected: false, loginPending: false, detail, accounts: [] };
      },
      conversations: async () => [],
      messages: async () => [],
    },
    { now: () => nowMs },
  );
  t.after(() => {
    queue.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  // First prepare sees captcha_required and records a 5m status backoff.
  assert.equal(await queue.prepare("owner"), null);
  assert.equal(statusCalls, 1);

  // Subsequent ticks within 5m do not re-poll Discord status.
  nowMs += 60_000;
  assert.equal(await queue.prepare("owner"), null);
  assert.equal(statusCalls, 1);

  // After 5m, polls again; if rate_limited with retry hint, backs off accordingly.
  nowMs += 5 * 60 * 1000;
  detail = "Discord is temporarily rate-limiting this network (HTTP 429 / Cloudflare 1015 (retry after ~10m)).";
  assert.equal(await queue.prepare("owner"), null);
  assert.equal(statusCalls, 2);

  nowMs += 5 * 60 * 1000;
  assert.equal(await queue.prepare("owner"), null);
  assert.equal(statusCalls, 2);

  // After 10m retry hint expires, polls again.
  nowMs += 6 * 60 * 1000;
  assert.equal(await queue.prepare("owner"), null);
  assert.equal(statusCalls, 3);
});

test("per-chat failing priority chat is evicted and touchChat clears source backoff", async (t) => {
  let nowMs = Date.parse("2026-12-02T12:00:00.000Z");
  let failBroken = true;
  let rateLimitOnce = true;
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-chat-sync-gm-"));
  const queue = new DesktopChatSync(
    directory,
    {
      status: async () => ({
        connected: true,
        user: { id: "gm-acct", displayName: "Pixel" },
      }),
      conversations: async () => [
        { id: "gm-broken", title: "Broken", kind: "direct" },
        { id: "gm-healthy", title: "Healthy", kind: "direct" },
      ],
      messages: async (_service, chatId) => {
        if (rateLimitOnce) {
          rateLimitOnce = false;
          const err = new Error("Google Messages rate limited (HTTP 429)");
          err.httpStatus = 429;
          err.retryAfterSeconds = 120;
          throw err;
        }
        if (chatId === "gm-broken" && failBroken) {
          throw new Error("thread fetch failed");
        }
        return [
          {
            id: `${chatId}-m1`,
            content: "hello",
            timestamp: new Date(nowMs).toISOString(),
            author: { id: "u1", displayName: "Friend" },
          },
        ];
      },
    },
    { now: () => nowMs },
  );
  t.after(() => {
    queue.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  await queue.select("owner", "googlemessages", "gm-broken", true);
  await queue.select("owner", "googlemessages", "gm-healthy", true);
  const reg = await queue.prepare("owner");
  queue.registered("owner", reg.key, { sourceId: "src-gm-1", cursor: "" });

  // First prepare hits 429 and sets source backoffUntil.
  assert.equal(await queue.prepare("owner"), null);
  // While backed off, prepare skips the source.
  assert.equal(await queue.prepare("owner"), null);

  // Explicit user tap clears source backoff and prioritizes gm-broken.
  queue.touchChat("owner", "googlemessages", "gm-broken", "gm-acct");
  // gm-broken fails once, gets evicted from priorityChatIds, and advances next.
  assert.equal(await queue.prepare("owner"), null);

  // Next tick reaches gm-healthy without starving on gm-broken.
  const work = await queue.prepare("owner");
  assert.equal(work.kind, "ingest");
  assert.equal(work.batch.messages[0].threadId, "gm-healthy");
  failBroken = false;
});

test("Google Messages cloud sync accepts keyless/evicted empty-URL attachments while rejecting non-HTTPS URLs", async (t) => {
  const nowIso = new Date("2026-11-30T11:59:00Z").toISOString();
  const f = fixture(t, {
    gmConnected: true,
    conversations: [
      {
        id: "conv-1",
        accountId: "gm-account",
        title: "Alex",
        kind: "direct",
        latestMessageAt: nowIso,
        archived: false,
      },
    ],
    rows: [
      {
        id: "m-keyless",
        channelId: "conv-1",
        content: "",
        timestamp: nowIso,
        author: { id: "alex", displayName: "Alex", isSelf: false },
        attachments: [
          {
            id: "m-keyless-att-0",
            filename: "evicted.jpg",
            contentType: "image/jpeg",
          },
        ],
      },
    ],
  });

  await f.queue.setAccountSync("owner", "googlemessages", "gm-account", true);
  const reg = await f.queue.prepare("owner");
  f.queue.registered("owner", reg.key, { sourceId, cursor: "" });
  const cat = await f.queue.prepare("owner");
  assert.equal(cat.kind, "catalog");
  f.queue.catalogAcked("owner", cat.key, cat.catalogDigest);

  const work = await f.queue.prepare("owner");
  assert.equal(work.kind, "ingest");
  assert.equal(work.batch.messages.length, 1);
  assert.equal(work.batch.messages[0].attachments[0].name, "evicted.jpg");
  assert.equal(work.batch.messages[0].attachments[0].url, "");

  // Non-HTTPS attachment URLs (e.g. file://) must still be rejected.
  const fBad = fixture(t, {
    gmConnected: true,
    conversations: [
      {
        id: "conv-bad",
        accountId: "gm-account",
        title: "Alex",
        kind: "direct",
        latestMessageAt: nowIso,
        archived: false,
      },
    ],
    rows: [
      {
        id: "m-bad-url",
        channelId: "conv-bad",
        content: "",
        timestamp: nowIso,
        author: { id: "alex", displayName: "Alex", isSelf: false },
        attachments: [
          {
            id: "m-bad-url-att-0",
            filename: "secret.txt",
            contentType: "text/plain",
            url: "file:///etc/passwd",
          },
        ],
      },
    ],
  });
  await fBad.queue.setAccountSync("owner", "googlemessages", "gm-account", true);
  const regBad = await fBad.queue.prepare("owner");
  fBad.queue.registered("owner", regBad.key, { sourceId: secondSourceId, cursor: "" });
  const catBad = await fBad.queue.prepare("owner");
  fBad.queue.catalogAcked("owner", catBad.key, catBad.catalogDigest);
  assert.equal(await fBad.queue.prepare("owner"), null);
  const badStatus = fBad.queue.status("owner").find((s) => s.provider === "googlemessages");
  assert.match(badStatus.error, /attachment that cannot yet sync securely/i);
});

test("Google Messages disconnected error copy uses cross-platform phrasing", async (t) => {
  const f = fixture(t, { gmConnected: false });
  await assert.rejects(
    () => f.queue.setAccountSync("owner", "googlemessages", "gm-account", true),
    /Connect this chat account on this computer first\./,
  );
});

test("Multi-device leases partition threads, gate catalog uploads, and fall back cleanly on legacy 404 backends", async (t) => {
  const nowIso = "2026-11-30T11:59:00Z";
  const fetched = [];
  const f = fixture(t, {
    gmConnected: true,
    conversations: [
      { id: "chat-a", title: "Alice", kind: "direct", latestMessageAt: nowIso },
      { id: "chat-b", title: "Bob", kind: "direct", latestMessageAt: nowIso },
    ],
  });
  f.channels.messages = async (_p, chatId) => {
    fetched.push(chatId);
    return [
      {
        id: `msg-${chatId}`,
        timestamp: nowIso,
        content: `hello from ${chatId}`,
        author: { id: "u1", displayName: "Peer", isSelf: false },
      },
    ];
  };

  await f.queue.setAccountSync("owner", "googlemessages", "gm-account", true);
  const reg = await f.queue.prepare("owner", { leasesSupported: true });
  assert.equal(reg.kind, "register");
  assert.equal(reg.registration.deviceClass, "desktop");
  f.queue.registered("owner", reg.key, { sourceId, cursor: "" });

  // 1. Before catalog/ingest, claims leases for active candidates.
  const leaseWork = await f.queue.prepare("owner", { leasesSupported: true });
  assert.equal(leaseWork.kind, "lease");
  assert.equal(leaseWork.sourceId, sourceId);
  assert.equal(leaseWork.request.deviceClass, "desktop");
  assert.deepEqual(
    leaseWork.request.candidates.map((c) => c.threadId).sort(),
    ["chat-a", "chat-b"],
  );

  // Backend assigns only chat-a to this device and elects another peer as catalogOwner.
  f.queue.leasesUpdated("owner", leaseWork.key, {
    sourceId,
    deviceClass: "desktop",
    topology: "multi_device",
    assignedThreads: [
      { threadId: "chat-a", workKind: "sync", expiresAt: "2026-11-30T12:05:00Z" },
    ],
    deferredThreads: ["chat-b"],
    catalogOwner: false,
    allowBackfill: true,
    weight: 100,
    totalWeight: 135,
    activePeers: [{ sourceId }, { sourceId: secondSourceId }],
    leaseTtlSeconds: 300,
    renewAfterSeconds: 150,
  });

  const st = f.queue.status("owner").find((s) => s.provider === "googlemessages");
  assert.equal(st.topology, "multi_device");
  assert.equal(st.catalogOwner, false);
  assert.equal(st.assignedThreadCount, 1);
  assert.equal(st.deferredThreadCount, 1);
  assert.equal(st.activePeerCount, 2);

  // 2. Non-catalogOwner skips catalog upload and ONLY syncs its leased thread (chat-a), never chat-b.
  const ingestA = await f.queue.prepare("owner", { leasesSupported: true });
  assert.equal(ingestA.kind, "ingest");
  assert.equal(ingestA.batch.messages[0].threadId, "chat-a");
  f.queue.acknowledge("owner", ingestA.key, { sourceId, cursor: ingestA.batch.cursor });

  // chat-b is deferred to the peer, so prepare returns null without touching chat-b.
  assert.equal(await f.queue.prepare("owner", { leasesSupported: true }), null);
  assert.deepEqual(fetched, ["chat-a"]);

  // 3. When lease expires and backend returns 404 (legacy server), falls back smoothly to catalog + ingest.
  f.advance(310_000);
  const renewWork = await f.queue.prepare("owner", { leasesSupported: true });
  assert.equal(renewWork.kind, "lease");
  f.queue.failed("owner", renewWork.key, {
    status: 404,
    workKind: "lease",
    reason: "Not Found",
  });
  const fallbackCatalog = await f.queue.prepare("owner", { leasesSupported: true });
  assert.equal(fallbackCatalog.kind, "catalog");
});
