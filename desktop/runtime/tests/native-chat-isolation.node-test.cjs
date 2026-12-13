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
        browserProfileDir: "/tmp/ditto/browser-profile",
        userDataDir: "/tmp/ditto",
        channelDataDir: "/tmp/ditto/sidecars/discord",
        channelPartition: DEFAULT_ELECTRON_PARTITION,
      }),
    (err) => err && err.code === "native_chat_partition_violation",
  );

  // Missing or blank storage paths must fail closed.
  assert.throws(
    () =>
      assertNativeChatIsolation({
        channel: "discord",
        channelPartition: "discord-captcha-1",
      }),
    (err) => err && err.code === "native_chat_storage_paths_required",
  );

  // Missing partition storage root for persistent browser partition must fail closed.
  assert.throws(
    () =>
      assertNativeChatIsolation({
        channel: "discord",
        browserProfileDir: "/tmp/ditto/browser-profile",
        channelDataDir: "/tmp/ditto/sidecars/discord",
      }),
    (err) => err && err.code === "native_chat_partition_storage_required",
  );

  assert.throws(
    () =>
      assertNativeChatIsolation({
        channel: "google_messages",
        browserProfileDir: "/tmp/ditto/browser-profile",
        userDataDir: "/tmp/ditto",
        channelDataDir: "/tmp/ditto/browser-profile/google-messages",
      }),
    (err) => err && err.code === "native_chat_storage_overlap",
  );

  // Chat storage inside the Electron browser partition directory must be rejected.
  assert.throws(
    () =>
      assertNativeChatIsolation({
        channel: "telegram",
        browserProfileDir: "/tmp/ditto/browser-profile",
        userDataDir: "/tmp/ditto",
        channelDataDir: "/tmp/ditto/Partitions/ditto-browser/telegram",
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
    userDataDir: "/tmp/ditto",
    channelPartition: "discord-captcha-1-abc",
    channelDataDir: "/tmp/ditto/sidecars/discord",
  });
  assert.equal(ok.isolated, true);
});

test("ChannelRuntime reports in-flight operations and active sign-ins for LocalActivityRegistry", () => {
  const { ChannelRuntime } = require("../channel-host.cjs");
  const fakeRuntime = Object.create(ChannelRuntime.prototype);
  fakeRuntime.operations = new Set();
  fakeRuntime.loginInFlight = new Set();
  fakeRuntime.pendingLoginUid = new Map();

  assert.equal(fakeRuntime.hasActiveWork(), false);
  assert.deepEqual(fakeRuntime.getActiveWorkReasons(), []);

  let resolveOp;
  const p = new Promise((resolve) => {
    resolveOp = resolve;
  });
  fakeRuntime.track(p);
  fakeRuntime.loginInFlight.add("discord");
  assert.equal(fakeRuntime.hasActiveWork(), true);
  assert.equal(fakeRuntime.getActiveWorkReasons().length, 2);

  fakeRuntime.loginInFlight.delete("discord");
  resolveOp();
  return p.then(() => {
    assert.equal(fakeRuntime.hasActiveWork(), false);
    assert.deepEqual(fakeRuntime.getActiveWorkReasons(), []);

    // Live pending login still blocks idle updates, while an exited sidecar drops its stale claim.
    fakeRuntime.channels = {
      clients: {
        telegram: { child: { exitCode: null, signalCode: null } },
        discord: { child: { exitCode: 1, signalCode: null } },
      },
    };
    fakeRuntime.pendingLoginUid.set("telegram", "user-1");
    fakeRuntime.pendingLoginUid.set("discord", "user-1");
    fakeRuntime.livePendingOwner = async () => "user-1";
    const reasons = fakeRuntime.getActiveWorkReasons();
    assert.deepEqual(reasons, ["Native chat sign-in or pairing active (telegram)"]);
    assert.equal(fakeRuntime.pendingLoginUid.has("discord"), false);
  });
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
