// Disposable protocol peer: no network, Keychain, credentials or provider account.
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const service = process.env.DITTO_CHANNEL_FIXTURE_SERVICE || "discord";
const directory = process.argv[process.argv.indexOf("--state-dir") + 1];
const receipts = new Map();
let connected = true;
const initial = {
  id: "fixture-original",
  channelId: "fixture-chat",
  content: `${service} local fixture`,
  timestamp: "2026-10-28T12:00:00Z",
  author: { id: "fixture-peer", displayName: "Fixture peer", handle: "fixturepeer" },
  attachments: [],
  reactions: [],
  pinned: false,
};
const messages = [initial];
const conversations = [
  {
    id: "fixture-chat",
    title: `${service} fixture conversation`,
    kind: "direct",
    lastMessageId: "fixture-original",
    latestMessageAt: "2026-10-28T12:00:00Z",
    participants: [{ id: "fixture-peer", displayName: "Fixture peer", handle: "fixturepeer" }],
  },
];
const status = () => ({
  configured: true,
  connected,
  user: { id: `${service}-fixture`, displayName: "Disposable local account" },
});
const write = (value) => process.stdout.write(JSON.stringify(value) + "\n");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const request = JSON.parse(line);
  fs.appendFileSync(
    path.join(directory, "fixture-requests.jsonl"),
    JSON.stringify({ service, ...request }) + "\n",
  );
  let result;
  switch (request.method) {
    case "status":
    case "connection.restore":
      result = status();
      break;
    case "login.start":
      connected = true;
      result = status();
      break;
    case "login.cancel":
      result = status();
      break;
    case "logout":
      connected = false;
      result = status();
      break;
    case "conversations.list":
      result = conversations;
      break;
    case "messages.list": {
      const beforeId = request.params?.beforeId || "";
      const limit = request.params?.limit || 50;
      if (beforeId) {
        const idx = messages.findIndex((m) => m.id === beforeId);
        result = idx > 0 ? messages.slice(Math.max(0, idx - limit), idx) : [];
      } else {
        result = messages.slice(-limit);
      }
      break;
    }
    case "message.receipt":
      result = { receipt: receipts.get(request.params.idempotencyKey) || null };
      break;
    case "message.send": {
      const { idempotencyKey, content, replyToId, attachmentPaths, attachments: attachmentMeta } = request.params;
      if (content && content.includes("fixture upload error")) {
        write({ id: request.id, error: { code: "payload_too_large", message: "Discord rejected the upload because the file is too large." } });
        return;
      }
      result = receipts.get(idempotencyKey);
      if (!result) {
        const items = Array.isArray(attachmentMeta) && attachmentMeta.length
          ? attachmentMeta
          : (attachmentPaths || []).map((filePath) => ({ path: filePath, filename: path.basename(filePath), contentType: "" }));
        const attachments = items.map((item, index) => {
          const name = item.filename || path.basename(item.path);
          return {
            id: `att-${index}`,
            filename: name,
            size: fs.existsSync(item.path) ? fs.statSync(item.path).size : 0,
            contentType: item.contentType || "application/octet-stream",
            url: `https://cdn.discordapp.com/attachments/fixture/${encodeURIComponent(name)}`,
          };
        });
        result = {
          id: `receipt-${idempotencyKey}`,
          channelId: request.params.channelId,
          content,
          nonce: idempotencyKey,
          timestamp: new Date().toISOString(),
          author: { id: `${service}-fixture`, displayName: "You", isSelf: true },
          attachments,
          reactions: [],
          ...(replyToId ? { replyToId } : {}),
        };
        receipts.set(idempotencyKey, result);
        messages.push(result);
        write({ event: "message.created", data: result });
        if (content.includes("fixture ambiguous send")) {
          write({ id: request.id, error: { message: "Fixture response lost after delivery" } });
          return;
        }
      }
      break;
    }
    case "attachments.refresh": {
      const urls = Array.isArray(request.params?.urls) ? request.params.urls : [];
      result = {
        accountId: request.params?.accountId || `${service}-fixture`,
        refreshedUrls: urls.map((u) => ({
          original: u,
          refreshed: u.includes("?") ? `${u}&refreshed=1` : `${u}?refreshed=1`,
        })),
      };
      break;
    }
    case "message.edit": {
      const target = messages.find((m) => m.id === request.params.messageId);
      if (!target) {
        write({ id: request.id, error: { code: "not_found", message: "Message not found." } });
        return;
      }
      target.content = request.params.content;
      target.editedAt = new Date().toISOString();
      result = target;
      write({ event: "message.updated", data: target });
      break;
    }
    case "message.delete": {
      const idx = messages.findIndex((m) => m.id === request.params.messageId);
      if (idx >= 0) messages.splice(idx, 1);
      result = { deleted: true, id: request.params.messageId, channelId: request.params.channelId };
      write({ event: "message.deleted", data: { id: request.params.messageId, channelId: request.params.channelId } });
      break;
    }
    case "message.react":
    case "message.unreact": {
      const target = messages.find((m) => m.id === request.params.messageId);
      const remove = request.method === "message.unreact";
      const emoji = request.params.emoji;
      if (target) {
        target.reactions = target.reactions || [];
        const existing = target.reactions.find((r) => r.emoji === emoji || r.customEmojiId === emoji);
        if (remove && existing) {
          existing.count = Math.max(0, existing.count - 1);
          existing.byMe = false;
          target.reactions = target.reactions.filter((r) => r.count > 0);
        } else if (!remove) {
          if (existing) {
            if (!existing.byMe) {
              existing.count += 1;
              existing.byMe = true;
            }
          } else {
            target.reactions.push({ emoji, count: 1, byMe: true });
          }
        }
      }
      result = { ok: true, channelId: request.params.channelId, messageId: request.params.messageId, emoji, removed: remove };
      write({
        event: remove ? "message.reaction.removed" : "message.reaction.added",
        data: { channelId: request.params.channelId, messageId: request.params.messageId, userId: `${service}-fixture`, isSelf: true, emoji },
      });
      break;
    }
    case "pins.list":
      result = messages.filter((m) => m.pinned);
      break;
    case "message.pin":
    case "message.unpin": {
      const pinned = request.method === "message.pin";
      const target = messages.find((m) => m.id === request.params.messageId);
      if (target) target.pinned = pinned;
      result = { pinned, channelId: request.params.channelId, messageId: request.params.messageId };
      break;
    }
    case "typing.start":
      result = { ok: true };
      break;
    case "channel.ack":
      result = { ok: true, channelId: request.params.channelId, messageId: request.params.messageId };
      break;
    case "members.list":
      result = [{ id: "fixture-peer", displayName: "Fixture peer", handle: "fixturepeer" }];
      break;
    case "friends.list":
      result = [{ id: "1234567890", displayName: "Fixture Friend", handle: "fixturefriend" }];
      break;
    case "dm.open": {
      const dm = {
        id: `dm-${request.params.userId}`,
        title: "Fixture Friend",
        kind: "direct",
        participants: [{ id: request.params.userId, displayName: "Fixture Friend", handle: "fixturefriend" }],
      };
      if (!conversations.some((c) => c.id === dm.id)) conversations.push(dm);
      result = dm;
      break;
    }
    case "thread.create": {
      const thread = {
        id: `thread-${Date.now()}`,
        title: request.params.name,
        kind: "thread",
        parentId: request.params.channelId,
        guildId: request.params.guildId || "",
      };
      conversations.push(thread);
      result = thread;
      break;
    }
    case "emojis.list":
      result = [];
      break;
    default:
      write({ id: request.id, error: { message: "Unsupported fixture request" } });
      return;
  }
  write({ id: request.id, result });
});
