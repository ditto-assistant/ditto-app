const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const childProcess = require("node:child_process");
const { promisify } = require("node:util");
const { createRequire } = require("node:module");
const { createKnowledgePacket } = require("../src/packets.cjs");

async function fixture(t, allow = true) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ditto-imessage-test-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const database = path.join(directory, "chat.db");
  await promisify(childProcess.execFile)("/usr/bin/sqlite3", [
    database,
    `
    CREATE TABLE chat (display_name TEXT, chat_identifier TEXT, style INTEGER);
    CREATE TABLE handle (id TEXT);
    CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER);
    CREATE TABLE message (text TEXT, is_from_me INTEGER, handle_id INTEGER, date INTEGER, attributedBody BLOB);
    CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);
    INSERT INTO chat VALUES ('QA direct', '+15555550100', 45), ('QA group', 'chat123', 43),
      ('Ambiguous', 'chat456', 45), ('Empty', 'chat789', 45);
    INSERT INTO handle VALUES ('+15555550100'), ('+15555550101');
    INSERT INTO chat_handle_join VALUES (1,1), (2,1), (2,2), (3,1), (3,2);
    INSERT INTO message VALUES ('Incoming fixture',0,1,1000000000,NULL),
      ('Outgoing fixture',1,0,2000000000,NULL), ('Group fixture',0,2,3000000000,NULL);
    INSERT INTO chat_message_join VALUES (1,1), (1,2), (2,3);
  `,
  ]);
  const sends = [];
  const sourcePath = path.join(__dirname, "../src/channels.cjs");
  const sourceRequire = createRequire(sourcePath);
  const module = { exports: {} };
  const execFile = (command, args, options, callback) => {
    if (command !== "/usr/bin/osascript")
      return childProcess.execFile(command, args, options, callback);
    sends.push(Array.from(args.slice(-2)));
    callback(null, "", "");
  };
  execFile[promisify.custom] = (command, args, options) =>
    new Promise((resolve, reject) => {
      execFile(command, args, options, (error, stdout, stderr) => {
        if (error) reject(error);
        else resolve({ stdout, stderr });
      });
    });
  vm.runInNewContext(await fs.readFile(sourcePath, "utf8"), {
    module,
    process,
    Buffer,
    setTimeout,
    clearTimeout,
    require: (name) =>
      name === "node:child_process"
        ? {
            ...childProcess,
            execFile,
          }
        : sourceRequire(name),
  });
  const channels = new module.exports.LocalChannels("/unused", directory);
  channels.imessageDatabase = database;
  if (allow) {
    channels.setMessagesPermission("read", true);
    channels.setMessagesPermission("send", true);
  }
  return { channels, sends, directory };
}

test("native iMessage reads identity, history and knowledge packets from a disposable SQLite database", async (t) => {
  const { channels, sends, directory } = await fixture(t);
  assert.equal((await channels.status("imessage")).connected, true);
  const rows = await channels.conversations("imessage");
  assert.equal(rows.find((row) => row.id === "1").handle, "+15555550100");
  assert.equal(rows.find((row) => row.id === "2").kind, "group");
  const history = await channels.messages("imessage", "1", 2);
  assert.deepEqual(
    Array.from(history, (message) => message.content),
    ["Incoming fixture", "Outgoing fixture"],
  );
  assert.equal(history[0].author.isSelf, false);
  assert.equal(history[1].author.isSelf, true);
  assert.equal((await channels.messages("imessage", "1", 1))[0].content, "Outgoing fixture");
  await assert.rejects(channels.messages("imessage", "1 OR 1=1"), /Invalid/);
  const packet = await createKnowledgePacket(directory, channels, "imessage", "1");
  assert.equal(packet.messageCount, 2);
  assert.match(
    await fs.readFile(path.join(packet.folder, "transcript.md"), "utf8"),
    /Outgoing fixture/,
  );
  assert.equal(sends.length, 0);
});

test("native iMessage sending rejects groups, stale recipients and unavailable chats before Messages is invoked", async (t) => {
  const { channels, sends } = await fixture(t);
  for (const [id, handle] of [
    ["2", "+15555550100"],
    ["1", "+15555550101"],
    ["3", "+15555550100"],
    ["4", "+15555550100"],
    ["999", "+15555550100"],
    ["1 OR 1=1", "+15555550100"],
  ]) {
    await assert.rejects(
      channels.send("imessage", id, "Fixture only", handle),
      /read-only|verified|Invalid/,
    );
  }
  assert.equal(sends.length, 0);
  await channels.send("imessage", "1", "Fixture only", "+15555550100");
  assert.deepEqual(sends, [["+15555550100", "Fixture only"]]);
});

// Synthetic Foundation NSArchiver output, generated on macOS (no user messages).
for (const [index, archive] of require("./imessage-archives.json").entries()) {
  test(`iMessage reads archived ${archive.mutable ? "mutable" : "immutable"} body ${index}`, async (t) => {
    const { channels, directory } = await fixture(t);
    const bytes = archive.gzipBase64
      ? require("node:zlib").gunzipSync(Buffer.from(archive.gzipBase64, "base64"))
      : Buffer.from(archive.base64, "base64");
    const hex = bytes.toString("hex");
    // Large archives exceed Linux's 128 KiB per-argument limit, so the SQL goes over stdin.
    childProcess.execFileSync("/usr/bin/sqlite3", [channels.imessageDatabase], {
      input: `INSERT INTO message VALUES (NULL,0,1,4000000000,X'${hex}');
       INSERT INTO chat_message_join VALUES (1,last_insert_rowid());`,
    });
    const history = await channels.messages("imessage", "1", 1);
    const text = archive.text ?? archive.repeat.repeat(archive.length);
    const expected = text.replaceAll("\uFFFC", "[Attachment]") || "[Message content unavailable]";
    assert.equal(history[0].content, expected);
    const packet = await createKnowledgePacket(directory, channels, "imessage", "1");
    if (text)
      assert.ok(
        (await fs.readFile(path.join(packet.folder, "transcript.md"), "utf8")).includes(
          expected.slice(0, 10000),
        ),
      );
  });
}

test("iMessage preserves plain text and handles corrupt or unsupported archives without leaking metadata", async (t) => {
  const { channels } = await fixture(t);
  for (const [text, hex, expected] of [
    ["Plain fixture", "1234", "Plain fixture"],
    [null, "1234", "[Message content unavailable]"],
    [
      null,
      Buffer.from(require("./imessage-archives.json")[0].base64, "base64")
        .subarray(0, 90)
        .toString("hex"),
      "[Message content unavailable]",
    ],
    [null, "", "[Message content unavailable]"],
  ]) {
    const plain = text === null ? "NULL" : "'Plain fixture'";
    await promisify(childProcess.execFile)("/usr/bin/sqlite3", [
      channels.imessageDatabase,
      `INSERT INTO message VALUES (${plain},0,1,4000000000,X'${hex}');
       INSERT INTO chat_message_join VALUES (1,last_insert_rowid());`,
    ]);
    assert.equal((await channels.messages("imessage", "1", 1))[0].content, expected);
    await promisify(childProcess.execFile)("/usr/bin/sqlite3", [
      channels.imessageDatabase,
      "DELETE FROM chat_message_join WHERE message_id=(SELECT MAX(ROWID) FROM message); DELETE FROM message WHERE ROWID=(SELECT MAX(ROWID) FROM message);",
    ]);
  }
});

test("Messages consent is off by default and send cannot bypass read", async (t) => {
  const { channels, sends, directory } = await fixture(t, false);
  const fresh = new channels.constructor("/unused", directory);
  fresh.imessageDatabase = channels.imessageDatabase;
  assert.equal((await fresh.status("imessage")).connected, false);
  await assert.rejects(fresh.conversations("imessage"), /disabled/);
  await assert.rejects(fresh.messages("imessage", "1"), /disabled/);
  assert.throws(() => fresh.setMessagesPermission("send", true), /read/);
  fresh.setMessagesPermission("read", true);
  assert.equal((await fresh.status("imessage")).readOnly, true);
  await assert.rejects(fresh.send("imessage", "1", "Hi", "+15555550100"), /disabled/);
  fresh.setMessagesPermission("send", true);
  const reopened = new channels.constructor("/unused", directory);
  reopened.imessageDatabase = fresh.imessageDatabase;
  assert.equal((await reopened.status("imessage")).readOnly, false);
  assert.ok((await reopened.conversations("imessage")).length);
  const inFlight = reopened.messages("imessage", "1");
  reopened.setMessagesPermission("read", false);
  await assert.rejects(reopened.conversations("imessage"), /disabled/);
  await assert.rejects(inFlight, /disabled/);
  assert.equal((await reopened.status("imessage")).connected, false);
  reopened.setMessagesPermission("read", true);
  assert.equal((await reopened.status("imessage")).readOnly, true);
  assert.equal(sends.length, 0);
});

test("the desktop channel host refreshes Messages visibility after consent changes", { skip: process.platform !== "darwin" }, async t => {
  const { ChannelRuntime } = require("../channel-host.cjs");
  const { channels, directory } = await fixture(t, false);
  const host = new ChannelRuntime({ home: directory, binaryDir: "/unused" });
  host.channels.imessageDatabase = channels.imessageDatabase;
  t.after(() => host.close());
  const status = () => host.callAs("test", "status", "imessage");
  assert.equal((await status()).connected, false);
  host.setMessagesPermission("read", true);
  assert.equal((await status()).connected, true);
  assert.equal((await status()).readOnly, true);
  host.setMessagesPermission("read", false);
  assert.equal((await status()).connected, false);
});
