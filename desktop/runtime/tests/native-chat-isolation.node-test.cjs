"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const {
  DEFAULT_ELECTRON_PARTITION,
  ElectronBrowserRuntime,
} = require("../src/electron-browser-runtime.cjs");
const {
  NATIVE_CHAT_CHANNELS,
  assertNativeChatIsolation,
} = require("../src/native-chat-isolation.cjs");

test("assertNativeChatIsolation rejects shared browser partition or overlapping profile storage", () => {
  assert.deepEqual(NATIVE_CHAT_CHANNELS, [
    "discord",
    "google_messages",
    "telegram",
    "imessage",
    "slack",
  ]);

  assert.throws(
    () =>
      assertNativeChatIsolation({
        channel: "discord",
        channelPartition: DEFAULT_ELECTRON_PARTITION,
      }),
    (err) => err && err.code === "native_chat_partition_violation",
  );

  assert.throws(
    () =>
      assertNativeChatIsolation({
        channel: "google_messages",
        browserProfileDir: "/tmp/ditto/browser-profile",
        channelDataDir: "/tmp/ditto/browser-profile/google-messages",
      }),
    (err) => err && err.code === "native_chat_storage_overlap",
  );

  // Case-insensitive overlap detection on macOS/Windows paths.
  const { isSameOrNestedPath } = require("../src/native-chat-isolation.cjs");
  assert.equal(
    isSameOrNestedPath("/Users/x/browser-profile", "/Users/x/Browser-Profile/sidecars/discord", "darwin"),
    true,
  );
  assert.equal(
    isSameOrNestedPath("/Users/x/browser-profile", "/Users/x/Browser-Profile", "win32"),
    true,
  );

  const ok = assertNativeChatIsolation({
    channel: "discord",
    browserProfileDir: "/tmp/ditto/browser-profile",
    channelPartition: "discord-captcha-1-abc",
    channelDataDir: "/tmp/ditto/sidecars/discord",
  });
  assert.equal(ok.isolated, true);
});

test("Native chat source modules never reference persist:ditto-browser and browser profile wipe preserves sibling chat data", async () => {
  const desktopDir = path.resolve(__dirname, "..", "..");
  const nativeChatFiles = [
    path.join(desktopDir, "discordCaptcha.ts"),
    path.join(desktopDir, "googleMessagesBrowser.ts"),
    path.join(desktopDir, "googleMessagesSidecar.ts"),
    path.join(desktopDir, "googleMessagesSignIn.ts"),
    path.join(desktopDir, "googleMessagesVault.ts"),
  ];
  for (const filePath of nativeChatFiles) {
    const src = await fsp.readFile(filePath, "utf8");
    assert.ok(
      !src.includes(DEFAULT_ELECTRON_PARTITION),
      `${path.basename(filePath)} must not reference ${DEFAULT_ELECTRON_PARTITION}`,
    );
  }

  // Verify ElectronBrowserRuntime.wipeProfile() leaves sibling native-chat data untouched.
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-chat-iso-"));
  try {
    const browserProfileDir = path.join(tmpRoot, "browser-profile");
    const sidecarsDir = path.join(tmpRoot, "sidecars", "google-messages-bridge");
    const channelStateFile = path.join(sidecarsDir, "vault.enc");
    const partitionSiblingDir = path.join(tmpRoot, "Partitions", "discord-captcha-1");
    const partitionSiblingFile = path.join(partitionSiblingDir, "marker.txt");

    await fsp.mkdir(browserProfileDir, { recursive: true });
    await fsp.writeFile(path.join(browserProfileDir, "cookies.db"), "browser-only");
    await fsp.mkdir(sidecarsDir, { recursive: true });
    await fsp.writeFile(channelStateFile, "native-chat-vault");
    await fsp.mkdir(partitionSiblingDir, { recursive: true });
    await fsp.writeFile(partitionSiblingFile, "discord-ephemeral");

    const rt = new ElectronBrowserRuntime({
      profileDir: browserProfileDir,
      userDataDir: tmpRoot,
    });
    await rt.wipeProfile();

    assert.equal(fs.existsSync(browserProfileDir), false);
    assert.equal(fs.existsSync(channelStateFile), true);
    assert.equal(fs.existsSync(partitionSiblingFile), true);
  } finally {
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});
