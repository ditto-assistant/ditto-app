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
  fs.mkdirSync(path.join(source, "pi/sessions"), { recursive: true });
  fs.writeFileSync(path.join(source, "pi/sessions/session.jsonl"), '{"role":"user","text":"fixture"}\n');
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
  assert.deepEqual(plan.files.map(file => file.relative), ["local-memory.sqlite", "pi/sessions/session.jsonl"]);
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
  fs.symlinkSync(f.database, path.join(f.source, "pi/sessions/redirect.jsonl"));
  assert.throws(() => planMigration(f), /symlink/);
  assert.equal(fs.existsSync(f.database), true);
});

test("changes after review require a fresh plan and incomplete copies cannot activate", async t => {
  const f = fixture(t);
  const plan = planMigration(f);
  fs.appendFileSync(path.join(f.source, "pi/sessions/session.jsonl"), '{"role":"assistant"}\n');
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
  const transcript = path.join(f.destination, "pi/sessions/session.jsonl");
  fs.appendFileSync(transcript, "changed");
  assert.throws(() => verifyMigration(f.destination), /does not match/);
  fs.writeFileSync(receiptPath, JSON.stringify({ version: 1, state: "complete", files: [] }));
  assert.throws(() => verifyMigration(f.destination), /no database/);
  fs.writeFileSync(receiptPath, receipt);
  fs.rmSync(path.join(f.destination, "pi"), { recursive: true });
  fs.symlinkSync(path.join(f.source, "pi"), path.join(f.destination, "pi"));
  assert.throws(() => verifyMigration(f.destination), /does not match/);
});
