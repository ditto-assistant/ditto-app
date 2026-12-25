const path = require("node:path");

const MAX_ATTACHMENT_NAME_BYTES = 256;
const MAX_ATTACHMENT_URL_BYTES = 2048;
const MAX_ATTACHMENTS = 10;

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".bmp", ".ico"]);
const VIDEO_EXTS = new Set([".mp4", ".mov", ".webm", ".m4v", ".ogv", ".mkv"]);
const AUDIO_EXTS = new Set([".mp3", ".wav", ".ogg", ".oga", ".opus", ".m4a", ".flac", ".aac"]);

function utf8Truncate(value, maxBytes) {
  const str = typeof value === "string" ? value : "";
  if (Buffer.byteLength(str, "utf8") <= maxBytes) return str;
  let end = str.length;
  while (end > 0 && Buffer.byteLength(str.slice(0, end), "utf8") > maxBytes) {
    end -= Math.max(1, Math.ceil((Buffer.byteLength(str.slice(0, end), "utf8") - maxBytes) / 4));
  }
  if (end > 0) {
    const code = str.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  }
  return str.slice(0, end);
}

function isSafeHttpsUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl || Buffer.byteLength(rawUrl, "utf8") > MAX_ATTACHMENT_URL_BYTES)
    return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" && Boolean(parsed.hostname) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function safeHttpsUrl(rawUrl) {
  return isSafeHttpsUrl(rawUrl) ? rawUrl : "";
}

function inferAttachmentType(contentType, filename) {
  const major =
    typeof contentType === "string"
      ? contentType.split(";")[0].trim().toLowerCase().split("/")[0]
      : "";
  if (major === "image" || major === "audio" || major === "video") return major;
  const ext = typeof filename === "string" ? path.extname(filename.trim()).toLowerCase() : "";
  if (IMAGE_EXTS.has(ext)) return "image";
  if (VIDEO_EXTS.has(ext)) return "video";
  if (AUDIO_EXTS.has(ext)) return "audio";
  return "file";
}

function formatDiscordMentionsForDisplay(text, mentions) {
  if (typeof text !== "string" || !text || !Array.isArray(mentions) || mentions.length === 0) {
    return typeof text === "string" ? text : "";
  }
  const byId = new Map();
  for (const m of mentions) {
    if (m && typeof m.id === "string" && m.id) {
      const label = (typeof m.displayName === "string" && m.displayName.trim())
        || (typeof m.handle === "string" && m.handle.trim())
        || m.id;
      byId.set(m.id, label);
    }
  }
  if (byId.size === 0) return text;
  return text.replace(/<@!?(\d{5,25})>/g, (match, id) => {
    const name = byId.get(id);
    return name ? `@${name}` : match;
  });
}

function formatDiscordEmbedsText(baseText, embeds) {
  const base = typeof baseText === "string" ? baseText : "";
  if (!Array.isArray(embeds) || embeds.length === 0) return base;
  const blocks = [];
  for (const embed of embeds) {
    if (!embed || typeof embed !== "object") continue;
    const lines = [];
    if (typeof embed.authorName === "string" && embed.authorName.trim()) {
      lines.push(`**${embed.authorName.trim()}**`);
    }
    if (typeof embed.title === "string" && embed.title.trim()) {
      const title = embed.title.trim();
      const safeUrl = safeHttpsUrl(embed.url);
      lines.push(safeUrl ? `[${title}](${safeUrl})` : `**${title}**`);
    }
    if (typeof embed.description === "string" && embed.description.trim()) {
      lines.push(embed.description.trim());
    }
    if (Array.isArray(embed.fields)) {
      for (const field of embed.fields) {
        if (!field || typeof field !== "object") continue;
        const name = typeof field.name === "string" ? field.name.trim() : "";
        const value = typeof field.value === "string" ? field.value.trim() : "";
        if (name && value) lines.push(`**${name}**: ${value}`);
        else if (name) lines.push(`**${name}**`);
        else if (value) lines.push(value);
      }
    }
    if (typeof embed.footerText === "string" && embed.footerText.trim()) {
      lines.push(`_${embed.footerText.trim()}_`);
    }
    const summary = lines.join("\n").trim();
    if (!summary) continue;
    if (
      typeof embed.url === "string" &&
      embed.url &&
      base.includes(embed.url) &&
      !embed.description &&
      !embed.authorName &&
      (!Array.isArray(embed.fields) || embed.fields.length === 0)
    ) {
      continue;
    }
    blocks.push(summary);
  }
  if (blocks.length === 0) return base;
  const combined = blocks.join("\n\n");
  return base.trim() ? `${base}\n\n${combined}` : combined;
}

// Keep these media rules the same as src/desktop/local-chat-model.ts. An embed's
// original media sits on a server its sender can choose, which would learn the
// reader's IP address and when they read the message. Use only the copies on
// Discord's own hosts. Discord proxies outside media through
// images-ext-N.discordapp.net.
function isDiscordMediaHost(hostname) {
  return hostname === "cdn.discordapp.com" || hostname.endsWith(".discordapp.net");
}

function discordMediaUrl(rawUrl) {
  const safe = safeHttpsUrl(rawUrl);
  return safe && isDiscordMediaHost(new URL(safe).hostname) ? safe : "";
}

function isPlayableEmbedVideoUrl(rawUrl, embedType) {
  const safe = safeHttpsUrl(rawUrl);
  if (!safe) return false;
  const parsed = new URL(safe);
  // GIF libraries serve everyone's GIFs, so a sender cannot read their logs.
  if (
    !isDiscordMediaHost(parsed.hostname) &&
    !parsed.hostname.endsWith(".tenor.com") &&
    !parsed.hostname.endsWith(".giphy.com")
  ) {
    return false;
  }
  return (
    embedType === "gifv" || /\.(?:mp4|webm|mov|m4v|ogv)$/.test(parsed.pathname.toLowerCase())
  );
}

/**
 * Formats a raw sidecar Discord message into display text + normalized attachments
 * matching Ditto Desktop's `localConnectorMessage` (mentions, embeds, stickers,
 * filename-extension type inference, and attachment metadata).
 */
function formatDiscordMessageForCloud(message, { strictAttachmentUrls = false } = {}) {
  const rawText = typeof message?.content === "string" ? message.content : "";
  let displayText = formatDiscordEmbedsText(
    formatDiscordMentionsForDisplay(rawText, message?.mentions),
    message?.embeds,
  );

  const rawAttachments = Array.isArray(message?.attachments) ? message.attachments : [];
  if (strictAttachmentUrls && rawAttachments.length > MAX_ATTACHMENTS) {
    throw new Error("This conversation has a message with more attachments than cloud sync supports.");
  }

  const attachments = [];
  for (const a of rawAttachments.slice(0, MAX_ATTACHMENTS)) {
    if (!a || typeof a !== "object") continue;
    const primary = safeHttpsUrl(a.url);
    const fallbackProxy = safeHttpsUrl(a.proxyUrl);
    const url = primary || fallbackProxy || (strictAttachmentUrls ? a.url || a.proxyUrl || "" : "");
    if (!strictAttachmentUrls && !url) continue;
    const filename = typeof a.filename === "string" && a.filename ? a.filename : "Attachment";
    const contentType = typeof a.contentType === "string" ? a.contentType.trim().slice(0, 128) : "";
    const entry = {
      type: inferAttachmentType(contentType, filename),
      name: utf8Truncate(filename, MAX_ATTACHMENT_NAME_BYTES) || "Attachment",
      url,
      ...(typeof a.id === "string" && a.id ? { sourceId: utf8Truncate(a.id, 256) } : {}),
      ...(contentType ? { contentType } : {}),
      ...(fallbackProxy && fallbackProxy !== url ? { proxyUrl: fallbackProxy } : {}),
      ...(typeof a.size === "number" && Number.isFinite(a.size) && a.size > 0
        ? { size: Math.trunc(a.size) }
        : {}),
      ...(typeof a.width === "number" && Number.isFinite(a.width) && a.width > 0
        ? { width: Math.trunc(a.width) }
        : {}),
      ...(typeof a.height === "number" && Number.isFinite(a.height) && a.height > 0
        ? { height: Math.trunc(a.height) }
        : {}),
      ...(typeof a.durationSecs === "number" && Number.isFinite(a.durationSecs) && a.durationSecs > 0
        ? { durationSecs: a.durationSecs }
        : {}),
    };
    attachments.push(entry);
  }
  if (strictAttachmentUrls && attachments.some((a) => !isSafeHttpsUrl(a.url))) {
    throw new Error("This conversation has an attachment that cannot yet sync securely.");
  }

  const existingUrls = new Set(attachments.map((a) => a.url).filter(Boolean));

  if (Array.isArray(message?.stickers) && message.stickers.length > 0) {
    const lottieNames = [];
    for (const sticker of message.stickers) {
      if (!sticker || typeof sticker !== "object") continue;
      const stickerUrl = safeHttpsUrl(sticker.url);
      if (
        stickerUrl &&
        sticker.formatType !== 3 &&
        !existingUrls.has(stickerUrl) &&
        attachments.length < MAX_ATTACHMENTS
      ) {
        existingUrls.add(stickerUrl);
        attachments.push({
          type: "image",
          name: utf8Truncate(sticker.name || "Sticker", MAX_ATTACHMENT_NAME_BYTES) || "Sticker",
          url: stickerUrl,
          ...(typeof sticker.id === "string" && sticker.id
            ? { sourceId: utf8Truncate(sticker.id, 256) }
            : {}),
        });
      } else if ((sticker.formatType === 3 || !stickerUrl) && typeof sticker.name === "string" && sticker.name.trim()) {
        lottieNames.push(`[Sticker: ${sticker.name.trim()}]`);
      }
    }
    if (lottieNames.length > 0) {
      const fallback = lottieNames.join(" ");
      displayText = displayText.trim() ? `${displayText.trimEnd()}\n\n${fallback}` : fallback;
    }
  }

  if (Array.isArray(message?.embeds) && message.embeds.length > 0) {
    for (const embed of message.embeds) {
      if (!embed || typeof embed !== "object" || attachments.length >= MAX_ATTACHMENTS) continue;
      const videoCandidate = safeHttpsUrl(embed.videoProxyUrl) || safeHttpsUrl(embed.videoUrl);
      if (
        videoCandidate &&
        isPlayableEmbedVideoUrl(videoCandidate, embed.type) &&
        !existingUrls.has(videoCandidate)
      ) {
        existingUrls.add(videoCandidate);
        attachments.push({
          type: "video",
          name: utf8Truncate(embed.title || "Embedded video", MAX_ATTACHMENT_NAME_BYTES) || "Embedded video",
          url: videoCandidate,
        });
        continue;
      }
      const imageCandidate =
        discordMediaUrl(embed.imageUrl) ||
        discordMediaUrl(embed.imageProxyUrl) ||
        discordMediaUrl(embed.thumbnailUrl) ||
        discordMediaUrl(embed.thumbnailProxyUrl);
      if (imageCandidate && !existingUrls.has(imageCandidate)) {
        existingUrls.add(imageCandidate);
        attachments.push({
          type: "image",
          name: utf8Truncate(embed.title || "Embedded image", MAX_ATTACHMENT_NAME_BYTES) || "Embedded image",
          url: imageCandidate,
        });
      }
    }
  }

  return { text: displayText, attachments };
}

function hasPersistableDiscordContent(message) {
  if (!message || typeof message !== "object") return false;
  if (typeof message.content === "string" && message.content.trim()) return true;
  if (Array.isArray(message.attachments) && message.attachments.length > 0) return true;
  if (Array.isArray(message.stickers) && message.stickers.length > 0) return true;
  if (Array.isArray(message.embeds) && message.embeds.length > 0) return true;
  return false;
}

module.exports = {
  utf8Truncate,
  isSafeHttpsUrl,
  safeHttpsUrl,
  inferAttachmentType,
  formatDiscordMentionsForDisplay,
  formatDiscordEmbedsText,
  formatDiscordMessageForCloud,
  hasPersistableDiscordContent,
};
