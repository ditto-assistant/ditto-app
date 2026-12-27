"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  formatDiscordMessageForCloud,
  hasPersistableDiscordContent,
  inferAttachmentType,
} = require("../src/discord-format.cjs");
const { DesktopChatSync } = require("../src/chat-sync.cjs");
const { ChannelRelay } = require("../src/channel-relay.cjs");

test("formatDiscordMessageForCloud resolves mentions, formats embeds, converts stickers, and preserves attachment metadata", () => {
  const formatted = formatDiscordMessageForCloud({
    content: "Hey <@123456789012345678> and <@!987654321098765432> check this out",
    mentions: [
      { id: "123456789012345678", displayName: "Alex Dev", handle: "alexdev" },
      { id: "987654321098765432", handle: "sam_ops" },
    ],
    attachments: [
      {
        id: "att-1",
        filename: "diagram.png",
        url: "https://cdn.discordapp.com/attachments/1/2/diagram.png",
        proxyUrl: "https://media.discordapp.net/attachments/1/2/diagram.png",
        size: 204800,
        width: 1280,
        height: 720,
      },
      {
        id: "att-2",
        filename: "spec.pdf",
        contentType: "application/pdf",
        url: "https://cdn.discordapp.com/attachments/1/2/spec.pdf",
        size: 512000,
      },
    ],
    stickers: [
      {
        id: "stk-1",
        name: "Wave",
        formatType: 1,
        url: "https://cdn.discordapp.com/stickers/stk-1.png",
      },
      {
        id: "stk-2",
        name: "SparkleLottie",
        formatType: 3,
      },
    ],
    embeds: [
      {
        authorName: "Build Bot",
        title: "Deploy #42 succeeded",
        url: "https://example.com/deploys/42",
        description: "All checks passed",
        fields: [{ name: "Branch", value: "main" }],
        footerText: "CI Runner",
        imageUrl: "https://cdn.discordapp.com/attachments/1/2/chart.webp",
      },
    ],
  });

  assert.match(formatted.text, /Hey @Alex Dev and @sam_ops check this out/);
  assert.match(formatted.text, /\*\*Build Bot\*\*/);
  assert.match(formatted.text, /\[Deploy #42 succeeded\]\(https:\/\/example\.com\/deploys\/42\)/);
  assert.match(formatted.text, /\*\*Branch\*\*: main/);
  assert.match(formatted.text, /_CI Runner_/);
  assert.match(formatted.text, /\[Sticker: SparkleLottie\]/);

  assert.equal(formatted.attachments.length, 4);
  assert.equal(formatted.attachments[0].type, "image");
  assert.equal(formatted.attachments[0].size, 204800);
  assert.equal(formatted.attachments[0].width, 1280);
  assert.equal(formatted.attachments[0].height, 720);
  assert.equal(formatted.attachments[1].type, "file");
  assert.equal(formatted.attachments[1].contentType, "application/pdf");
  assert.equal(formatted.attachments[2].type, "image");
  assert.equal(formatted.attachments[2].name, "Wave");
  assert.equal(formatted.attachments[3].type, "image");
  assert.equal(formatted.attachments[3].url, "https://cdn.discordapp.com/attachments/1/2/chart.webp");
});

test("embed media only loads from Discord hosts, never from the sender's server", () => {
  const urlsFor = (embed) =>
    formatDiscordMessageForCloud({ content: "", embeds: [embed] }).attachments.map((a) => a.url);
  const proxied = "https://images-ext-1.discordapp.net/external/sig/https/sender.example/a.png";
  assert.deepEqual(
    urlsFor({ imageUrl: "https://sender.example/a.png", imageProxyUrl: proxied }),
    [proxied],
  );
  assert.deepEqual(
    urlsFor({
      imageUrl: "https://sender.example/a.png",
      thumbnailUrl: "https://cdn.discordapp.com.sender.example/t.png",
    }),
    [],
  );
  assert.deepEqual(urlsFor({ type: "video", videoUrl: "https://sender.example/clip.mp4" }), []);
  assert.deepEqual(urlsFor({ type: "gifv", videoUrl: "https://media.tenor.com/abc/clip.mp4" }), [
    "https://media.tenor.com/abc/clip.mp4",
  ]);
});

test("inferAttachmentType falls back to filename extension when contentType is omitted", () => {
  assert.equal(inferAttachmentType("", "photo.webp"), "image");
  assert.equal(inferAttachmentType("", "clip.mov"), "video");
  assert.equal(inferAttachmentType("", "voice.ogg"), "audio");
  assert.equal(inferAttachmentType("application/pdf", "doc.pdf"), "file");
});

test("hasPersistableDiscordContent keeps embed-only and sticker-only Discord messages", () => {
  assert.equal(hasPersistableDiscordContent({ content: "", embeds: [{ title: "Alert" }] }), true);
  assert.equal(hasPersistableDiscordContent({ content: "", stickers: [{ name: "Hi" }] }), true);
  assert.equal(hasPersistableDiscordContent({ content: "   ", attachments: [], embeds: [], stickers: [] }), false);
});

test("ChatSync preserves embed-only Discord messages and rich catalog directory metadata", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-discord-sync-test-"));
  try {
    const convs = [
      {
        id: "chan-100",
        title: "announcements",
        kind: "announcement",
        guildId: "guild-1",
        guildName: "Engineering",
        guildAvatarUrl: "https://cdn.discordapp.com/icons/guild-1/icon.png",
        guildPosition: 0,
        categoryId: "cat-1",
        categoryName: "Info",
        categoryPosition: 1,
        position: 2,
        topic: "Release notes and updates",
        latestMessageAt: "2026-11-20T12:00:00.000Z",
      },
    ];
    const msgs = [
      {
        id: "msg-embed-only",
        content: "",
        timestamp: "2026-11-20T12:00:00.000Z",
        author: {
          id: "bot-1",
          displayName: "Release Bot",
          avatarUrl: "https://cdn.discordapp.com/avatars/bot-1/hash.png",
        },
        embeds: [
          {
            title: "v2.4.0 Shipped",
            description: "Cloud Discord parity landed",
          },
        ],
      },
    ];
    const channels = {
      async status() {
        return {
          connected: true,
          accounts: [
            {
              accountId: "acct-1",
              connected: true,
              user: { id: "acct-1", displayName: "Tester", handle: "tester" },
            },
          ],
        };
      },
      async conversations() {
        return convs;
      },
      async messages() {
        return msgs;
      },
    };
    const sync = new DesktopChatSync(dir, channels, {
      now: () => Date.parse("2026-11-20T12:05:00.000Z"),
    });
    await sync.setAccountSync("uid-1", "discord", "acct-1", true);
    const reg = await sync.prepare("uid-1");
    assert.equal(reg.kind, "register");
    sync.registered("uid-1", reg.key, {
      sourceId: "11111111-1111-4111-8111-111111111111",
      cursor: "",
    });

    // First work unit is catalog sync.
    const catalogWork = await sync.prepare("uid-1");
    assert.equal(catalogWork.kind, "catalog");
    assert.equal(catalogWork.batch.conversations.length, 1);
    const item = catalogWork.batch.conversations[0];
    assert.equal(item.guildAvatarUrl, "https://cdn.discordapp.com/icons/guild-1/icon.png");
    assert.equal(item.categoryName, "Info");
    assert.equal(item.topic, "Release notes and updates");
    assert.equal(item.position, 2);
    sync.catalogAcked("uid-1", catalogWork.key, catalogWork.catalogDigest);

    // Next work unit ingests the embed-only message.
    const ingestWork = await sync.prepare("uid-1");
    assert.equal(ingestWork.kind, "ingest");
    assert.equal(ingestWork.batch.messages.length, 1);
    assert.match(ingestWork.batch.messages[0].text, /\*\*v2\.4\.0 Shipped\*\*/);
    assert.match(ingestWork.batch.messages[0].text, /Cloud Discord parity landed/);
    sync.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("ChannelRelay read_messages formats Discord mentions/embeds/attachments and refresh_attachments delegates safely", async () => {
  const calls = [];
  const channelRuntime = {
    async call(method, ...args) {
      calls.push({ method, args });
      if (method === "status") {
        return {
          connected: true,
          accounts: [{ accountId: "acct-1", connected: true, user: { id: "acct-1", displayName: "Tester" } }],
        };
      }
      if (method === "messages") {
        return [
          {
            id: "m-1",
            content: "Hi <@42424242>",
            mentions: [{ id: "42424242", displayName: "Jordan" }],
            timestamp: "2026-11-20T12:00:00.000Z",
            author: { id: "u-1", displayName: "Alex", avatarUrl: "https://cdn.discordapp.com/avatars/u-1/a.png" },
            attachments: [
              {
                id: "a-1",
                filename: "screenshot.png",
                url: "https://cdn.discordapp.com/attachments/1/2/screenshot.png",
                size: 4096,
              },
            ],
          },
        ];
      }
      if (method === "refresh-attachments") {
        return {
          refreshedUrls: [
            {
              original: "https://cdn.discordapp.com/attachments/1/2/old.png?ex=1",
              refreshed: "https://cdn.discordapp.com/attachments/1/2/old.png?ex=2",
            },
          ],
        };
      }
      throw new Error(`unexpected call ${method}`);
    },
  };
  const relay = new ChannelRelay({ channelRuntime });

  const readRes = await relay.dispatch("discord", "read_messages", {
    accountId: "acct-1",
    channelId: "ch-1",
    limit: 10,
  }, "frame-1");
  assert.equal(readRes.messages.length, 1);
  assert.equal(readRes.messages[0].content, "Hi @Jordan");
  assert.equal(readRes.messages[0].attachments[0].type, "image");
  assert.equal(readRes.messages[0].attachments[0].size, 4096);

  const refreshRes = await relay.dispatch("discord", "refresh_attachments", {
    accountId: "acct-1",
    channelId: "ch-1",
    messageId: "m-1",
    urls: ["https://cdn.discordapp.com/attachments/1/2/old.png?ex=1"],
  }, "frame-2");
  assert.equal(refreshRes.refreshedUrls.length, 1);
  assert.equal(
    refreshRes.refreshedUrls[0].refreshed,
    "https://cdn.discordapp.com/attachments/1/2/old.png?ex=2",
  );
  assert.ok(calls.some((c) => c.method === "refresh-attachments"));
});
