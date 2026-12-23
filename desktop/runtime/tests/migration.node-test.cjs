const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { DatabaseSync } = require("node:sqlite");
const { planMigration, copyReviewedMigration, verifyMigration } = require("../migration.cjs");

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ditto-migration-")));
  const source = path.join(root, "source");
  const destination = path.join(root, "destination");
  fs.mkdirSync(source);
  fs.mkdirSync(path.join(source, "pi-agent/sessions"), { recursive: true });
  fs.writeFileSync(path.join(source, "pi-agent/sessions/session.jsonl"), '{"role":"user","text":"fixture"}\n');
  fs.writeFileSync(path.join(source, "ditto-account.json"), '{"key":"fixture-secret-not-to-copy"}');
  const database = path.join(source, "local-memory.sqlite");
  const db = new DatabaseSync(database);
  db.exec("PRAGMA journal_mode=WAL;CREATE TABLE settings(key TEXT,value TEXT);INSERT INTO settings VALUES('fixture','from WAL');");
  t.after(() => { db.close(); fs.rmSync(root, { recursive: true, force: true }); });
  return { root, source, destination, database, db };
}

test("snapshot includes committed WAL data, preserves source and excludes credentials", async t => {
  const f = fixture(t);
  const before = fs.readFileSync(f.database);
  const wal = fs.readFileSync(f.database + "-wal");
  const plan = planMigration(f);
  assert.deepEqual(plan.files.map(file => file.relative), ["local-memory.sqlite", "pi-agent/sessions/session.jsonl"]);
  await copyReviewedMigration(plan);
  const receipt = verifyMigration(f.destination);
  assert.equal(receipt.files.length, 2);
  const migrated = new DatabaseSync(path.join(f.destination, "local-memory.sqlite"), { readOnly: true });
  assert.equal(migrated.prepare("SELECT value FROM settings WHERE key='fixture'").get().value, "from WAL");
  migrated.close();
  assert.deepEqual(fs.readFileSync(f.database), before);
  assert.deepEqual(fs.readFileSync(f.database + "-wal"), wal);
  assert.equal(fs.existsSync(path.join(f.destination, "ditto-account.json")), false);
  assert.throws(() => planMigration(f), /Destination already exists/);
  await assert.rejects(copyReviewedMigration(plan), /Destination already exists/);
});

test("an existing empty destination and symlink sources are preserved and rejected", async t => {
  const f = fixture(t);
  fs.mkdirSync(f.destination);
  assert.throws(() => planMigration(f), /Destination already exists/);
  fs.rmdirSync(f.destination);
  fs.symlinkSync(f.database, path.join(f.source, "pi-agent/sessions/redirect.jsonl"));
  assert.throws(() => planMigration(f), /symlink/);
  assert.equal(fs.existsSync(f.database), true);
});

test("changes after review require a fresh plan and incomplete copies cannot activate", async t => {
  const f = fixture(t);
  const plan = planMigration(f);
  fs.appendFileSync(path.join(f.source, "pi-agent/sessions/session.jsonl"), '{"role":"assistant"}\n');
  await assert.rejects(copyReviewedMigration(plan), /Source changed/);
  assert.equal(fs.existsSync(f.destination), false);
  fs.mkdirSync(f.destination);
  fs.writeFileSync(path.join(f.destination, "ditto-migration.json"), JSON.stringify({ version: 1, state: "copying" }));
  assert.throws(() => verifyMigration(f.destination), /incomplete/);
  assert.throws(() => planMigration(f), /Destination already exists/);
});

test("receipt verification detects changed files, parent symlinks and empty manifests", async t => {
  const f = fixture(t);
  await copyReviewedMigration(planMigration(f));
  const receiptPath = path.join(f.destination, "ditto-migration.json");
  const receipt = fs.readFileSync(receiptPath);
  const transcript = path.join(f.destination, "pi-agent/sessions/session.jsonl");
  fs.appendFileSync(transcript, "changed");
  assert.throws(() => verifyMigration(f.destination), /does not match|unreviewed/);
  fs.writeFileSync(receiptPath, JSON.stringify({ version: 1, state: "complete", files: [] }));
  assert.throws(() => verifyMigration(f.destination), /no database/);
  fs.writeFileSync(receiptPath, receipt);
  fs.rmSync(path.join(f.destination, "pi-agent"), { recursive: true });
  fs.symlinkSync(path.join(f.source, "pi-agent"), path.join(f.destination, "pi-agent"));
  assert.throws(() => verifyMigration(f.destination), /does not match|unreviewed/);
});

test("review binds same-sized content and the concrete destination", async t => {
  const f = fixture(t);
  const plan = planMigration(f);
  const transcript = path.join(f.source, "pi-agent/sessions/session.jsonl");
  fs.writeFileSync(transcript, fs.readFileSync(transcript, "utf8").replace("fixture", "changed"));
  await assert.rejects(copyReviewedMigration(plan), /Source changed/);
  assert.equal(fs.existsSync(f.destination), false);
  const fresh = planMigration(f);
  await assert.rejects(copyReviewedMigration({ ...fresh, destination: path.join(f.root, "unreviewed") }), /plan changed/);
  assert.equal(fs.existsSync(path.join(f.root, "unreviewed")), false);
});

test("WAL recovery operates only on the private copy and creates no source sidecars", async t => {
  const f = fixture(t);
  const main = fs.readFileSync(f.database), wal = fs.readFileSync(f.database + "-wal");
  f.db.close();
  f.db.close = () => {};
  fs.writeFileSync(f.database, main);
  fs.writeFileSync(f.database + "-wal", wal);
  fs.rmSync(f.database + "-shm", { force: true });
  await copyReviewedMigration(planMigration(f));
  assert.equal(fs.existsSync(f.database + "-shm"), false, "even source SQLite shared-memory state must remain untouched");
  assert.deepEqual(fs.readFileSync(f.database), main);
  assert.deepEqual(fs.readFileSync(f.database + "-wal"), wal);
  const copied = new DatabaseSync(path.join(f.destination, "local-memory.sqlite"), { readOnly: true });
  assert.equal(copied.prepare("SELECT value FROM settings WHERE key='fixture'").get().value, "from WAL");
  copied.close();
});

test("profile rehearsal preserves sync queues, receipts and packet assets without activating them", async t => {
  const f = fixture(t);
  const sync = new DatabaseSync(path.join(f.source, "chat-sync.sqlite"));
  sync.exec("PRAGMA journal_mode=WAL;CREATE TABLE sources(key TEXT,value TEXT);INSERT INTO sources VALUES('account-a','{\"pending\":true}');");
  let syncOpen = true;
  t.after(() => { if (syncOpen) sync.close(); });
  fs.writeFileSync(path.join(f.source, "discord-send-receipts.json"), '{"intent":{"channelId":"chat","messageId":"delivered"}}');
  fs.mkdirSync(path.join(f.source, "knowledge-packets", "fixture"), { recursive: true });
  const asset = Buffer.alloc(2 * 1024 * 1024 + 17, 0x5a);
  fs.writeFileSync(path.join(f.source, "knowledge-packets/fixture/asset.bin"), asset);
  fs.writeFileSync(path.join(f.source, "pi-agent/sessions/unrecognized.data"), "preserve at source; review separately");
  const plan = planMigration(f);
  assert.ok(plan.unhandled.includes("ditto-account.json"));
  assert.ok(plan.unhandled.includes("pi-agent/sessions/unrecognized.data"));
  await copyReviewedMigration(plan);
  const receipt = verifyMigration(f.destination);
  assert.equal(receipt.activation, "rehearsal-only");
  assert.deepEqual(fs.readFileSync(path.join(f.destination, "knowledge-packets/fixture/asset.bin")), asset);
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.destination, "discord-send-receipts.json"))).intent.messageId, "delivered");
  const copied = new DatabaseSync(path.join(f.destination, "chat-sync.sqlite"), { readOnly: true });
  assert.equal(copied.prepare("SELECT value FROM sources WHERE key='account-a'").get().value, '{"pending":true}');
  copied.close();
  sync.close();
  syncOpen = false;
  assert.equal(fs.existsSync(path.join(f.destination, "ditto-account.json")), false);
  assert.equal(fs.existsSync(path.join(f.destination, "pi-agent/sessions/unrecognized.data")), false);
});

test("insufficient space rejects before creating a destination", async t => {
  const f = fixture(t), plan = planMigration(f);
  const original = fs.statfsSync;
  fs.statfsSync = () => ({ bavail: 0, bsize: 4096 });
  try { await assert.rejects(copyReviewedMigration(plan), /free space/); }
  finally { fs.statfsSync = original; }
  assert.equal(fs.existsSync(f.destination), false);
});

test("an ancestor symlink and extra destination credential file cannot pass review", async t => {
  const f = fixture(t);
  fs.renameSync(path.join(f.source, "pi-agent"), path.join(f.root, "external-pi"));
  fs.symlinkSync(path.join(f.root, "external-pi"), path.join(f.source, "pi-agent"));
  assert.throws(() => planMigration(f), /real source|symlink/);
  fs.unlinkSync(path.join(f.source, "pi-agent"));
  fs.renameSync(path.join(f.root, "external-pi"), path.join(f.source, "pi-agent"));
  await copyReviewedMigration(planMigration(f));
  fs.writeFileSync(path.join(f.destination, "ditto-account.json"), "fixture-unreviewed");
  assert.throws(() => verifyMigration(f.destination), /unreviewed file/);
});
