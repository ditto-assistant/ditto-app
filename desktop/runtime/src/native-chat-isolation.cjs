"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DEFAULT_ELECTRON_PARTITION } = require("./electron-browser-runtime.cjs");

const NATIVE_CHAT_CHANNELS = Object.freeze([
  "discord",
  "google_messages",
  "telegram",
  "imessage",
  "slack",
]);

function resolveCanonicalPath(rawPath) {
  const resolved = path.resolve(rawPath);
  // Walk up to the nearest existing ancestor and resolve symlinks so symlinked
  // directories or non-existent children under symlinked roots canonicalize accurately.
  const suffix = [];
  let cursor = resolved;
  while (true) {
    try {
      const real = fs.realpathSync(cursor);
      return suffix.length > 0 ? path.join(real, ...suffix.reverse()) : real;
    } catch {
      const parent = path.dirname(cursor);
      if (parent === cursor) return resolved;
      suffix.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

function normalizeForComparison(p, platform = process.platform) {
  const canonical = resolveCanonicalPath(p);
  if (platform === "win32" || platform === "darwin") {
    return canonical.toLowerCase();
  }
  return canonical;
}

function isSameOrNestedPath(a, b, platform = process.platform) {
  const normA = normalizeForComparison(a, platform);
  const normB = normalizeForComparison(b, platform);
  if (normA === normB) return true;
  const relAB = path.relative(normA, normB);
  if (relAB === "" || (!relAB.startsWith("..") && !path.isAbsolute(relAB))) return true;
  const relBA = path.relative(normB, normA);
  if (relBA === "" || (!relBA.startsWith("..") && !path.isAbsolute(relBA))) return true;
  return false;
}

function resolveBrowserPartitionStorageDir({
  browserPartition = DEFAULT_ELECTRON_PARTITION,
  browserPartitionStorageDir = "",
  userDataDir = "",
} = {}) {
  if (typeof browserPartitionStorageDir === "string" && browserPartitionStorageDir.trim()) {
    return path.resolve(browserPartitionStorageDir.trim());
  }
  const cleanPartition = String(browserPartition || DEFAULT_ELECTRON_PARTITION).trim();
  if (
    typeof userDataDir === "string" &&
    userDataDir.trim() &&
    cleanPartition.startsWith("persist:")
  ) {
    const partitionName = cleanPartition.slice("persist:".length).trim();
    if (
      partitionName &&
      !partitionName.includes("/") &&
      !partitionName.includes("\\") &&
      partitionName !== ".."
    ) {
      return path.resolve(userDataDir.trim(), "Partitions", partitionName);
    }
  }
  return "";
}

/**
 * Enforces the Phase 4 isolation invariant between Ditto Browser
 * (`persist:ditto-browser`, `<userData>/browser-profile`, and its Electron
 * partition storage directory) and every native chat runtime (Discord, Google
 * Messages, Telegram, iMessage, Slack).
 *
 * Guarantees:
 * - Native chat partitions can never reuse or match Ditto Browser's partition.
 * - Native chat storage/profile/sidecar paths can never overlap Ditto Browser's
 *   profile directory or partition storage directory so a browser wipe, reset,
 *   or sign-out never disrupts chat sessions or credentials.
 */
function assertNativeChatIsolation({
  channel,
  browserPartition = DEFAULT_ELECTRON_PARTITION,
  browserProfileDir = "",
  browserPartitionStorageDir = "",
  userDataDir = "",
  channelPartition = "",
  channelDataDir = "",
} = {}) {
  const cleanChannel = typeof channel === "string" ? channel.trim().toLowerCase() : "";
  if (!cleanChannel) {
    const err = new Error("assertNativeChatIsolation requires a channel identifier.");
    err.code = "invalid_channel";
    throw err;
  }
  const cleanBrowserPartition = String(browserPartition || DEFAULT_ELECTRON_PARTITION).trim();
  const cleanChannelPartition = typeof channelPartition === "string" ? channelPartition.trim() : "";

  if (cleanChannelPartition) {
    if (
      cleanChannelPartition === cleanBrowserPartition ||
      cleanChannelPartition === DEFAULT_ELECTRON_PARTITION ||
      cleanChannelPartition.startsWith(`${DEFAULT_ELECTRON_PARTITION}:`)
    ) {
      const err = new Error(
        `Native chat channel "${cleanChannel}" cannot share Ditto Browser partition "${DEFAULT_ELECTRON_PARTITION}".`,
      );
      err.code = "native_chat_partition_violation";
      throw err;
    }
  }

  if (
    typeof browserProfileDir !== "string" ||
    !browserProfileDir.trim() ||
    typeof channelDataDir !== "string" ||
    !channelDataDir.trim()
  ) {
    const err = new Error(
      `Native chat channel "${cleanChannel}" isolation requires non-empty browserProfileDir and channelDataDir.`,
    );
    err.code = "native_chat_storage_paths_required";
    throw err;
  }

  if (isSameOrNestedPath(browserProfileDir, channelDataDir)) {
    const err = new Error(
      `Native chat channel "${cleanChannel}" storage path overlaps Ditto Browser profile directory.`,
    );
    err.code = "native_chat_storage_overlap";
    throw err;
  }

  const partitionStorageDir = resolveBrowserPartitionStorageDir({
    browserPartition: cleanBrowserPartition,
    browserPartitionStorageDir,
    userDataDir,
  });
  if (cleanBrowserPartition.startsWith("persist:") && !partitionStorageDir) {
    const err = new Error(
      `Native chat channel "${cleanChannel}" isolation requires browserPartitionStorageDir or userDataDir for persistent browser partition "${cleanBrowserPartition}".`,
    );
    err.code = "native_chat_partition_storage_required";
    throw err;
  }
  if (partitionStorageDir && isSameOrNestedPath(partitionStorageDir, channelDataDir)) {
    const err = new Error(
      `Native chat channel "${cleanChannel}" storage path overlaps Ditto Browser partition storage directory.`,
    );
    err.code = "native_chat_storage_overlap";
    throw err;
  }

  return {
    isolated: true,
    channel: cleanChannel,
    browserPartition: cleanBrowserPartition,
    channelPartition: cleanChannelPartition,
    browserPartitionStorageDir: partitionStorageDir,
  };
}

module.exports = {
  NATIVE_CHAT_CHANNELS,
  assertNativeChatIsolation,
  isSameOrNestedPath,
  resolveBrowserPartitionStorageDir,
};
