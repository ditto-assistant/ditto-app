const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const { MemoryStore } = require("../src/memory.cjs");

const ID = "01234567-1234-1234-1234-0123456789ab";
const OTHER_ID = "01234567-1234-1234-1234-0123456789ac";
const user = (text) => ({ type: "userMessage", content: [{ type: "text", text }] });
const agent = (text, phase = "final") => ({ type: "agentMessage", text, phase });

async function fixture(t, { optionalColumns = true, indexed = true } = {}) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-codex-sqlite-"));
  const source = path.join(root, "codex");
  await fsp.mkdir(source);
  const stateFile = path.join(source, "state_5.sqlite");
  const historyFile = path.join(source, "thread_history_1.sqlite");
  const state = new DatabaseSync(stateFile);
  state.exec(`CREATE TABLE threads(id TEXT PRIMARY KEY,title TEXT,updated_at INTEGER,history_mode TEXT${optionalColumns ? ",name TEXT" : ""})`);
  const history = new DatabaseSync(historyFile);
  history.exec(`CREATE TABLE thread_items(thread_id TEXT,rollout_ordinal INTEGER,item_type TEXT,item_json TEXT${optionalColumns ? ",created_at_ms INTEGER" : ""})`);
  if (indexed) history.exec("CREATE UNIQUE INDEX idx_thread_items_page ON thread_items(thread_id,rollout_ordinal)");
  const addThread = (id = ID, title = "Original first message", name = "Useful renamed conversation") => {
    state.prepare(`INSERT INTO threads VALUES(?,?,?,?${optionalColumns ? ",?" : ""})`)
      .run(...[id, title, 1700000000, "paginated", ...(optionalColumns ? [name] : [])]);
  };
  const add = (ordinal, item, id = ID, type = item.type, milliseconds = 1700000000000 + ordinal * 1000) => {
    history.prepare(`INSERT INTO thread_items VALUES(?,?,?,?${optionalColumns ? ",?" : ""})`)
      .run(...[id, ordinal, type, typeof item === "string" ? item : JSON.stringify(item), ...(optionalColumns ? [milliseconds] : [])]);
  };
  const data = path.join(root, "memory");
  let store = new MemoryStore(data);
  const options = { roots: [], trajectoryRoots: [], codexSQLiteRoots: [source] };
  t.after(() => { store.close(); history.close(); state.close(); return fsp.rm(root, { recursive: true, force: true }); });
  return { root, source, stateFile, historyFile, state, history, addThread, add, options,
    get store() { return store; },
    reopen() { store.close(); store = new MemoryStore(data); },
    docs() { return store.db.prepare("SELECT * FROM docs WHERE source='codex' ORDER BY path,part").all(); },
  };
}

test("imports only typed conversation text in ordinal order with names, timestamps, and redaction", async (t) => {
  const f = await fixture(t);
  f.addThread();
  f.add(6, agent("Final reply"));
  f.add(0, user("Synthetic question ghp_abcdefghijklmnopqrstuvwxyz"));
  f.add(2, { type: "commandExecution", command: "TOOL_ONLY_SENTINEL" });
  f.add(3, agent("Progress reply", "commentary"));
  f.add(4, { type: "userMessage", content: [{ type: "image", text: "IMAGE_ONLY_SENTINEL" }] });
  f.add(5, { type: "commandExecution", text: "MISMATCH_SENTINEL" }, ID, "agentMessage");
  const result = await f.store.scan(f.options);
  assert.equal(result.codex, 3);
  const docs = f.docs();
  assert.deepEqual(docs.map((d) => d.body), ["Synthetic question [credential removed]", "Progress reply", "Final reply"]);
  assert.deepEqual(docs.map((d) => d.role), ["user", "assistant", "assistant"]);
  assert.ok(docs.every((d) => d.path === `codex:${ID}` && d.title.startsWith("Useful renamed conversation")));
  assert.equal(docs[2].modified_at, "2023-11-14T22:13:26.000Z");
  assert.equal((await f.store.scan(f.options)).codex, 0);
});

test("persists bounded keyset progress across reopening and yields the event loop", async (t) => {
  const f = await fixture(t);
  f.addThread();
  for (let i = 0; i < 25; i++) f.add(i, i % 2 ? agent(`Reply ${i}`) : user(`Question ${i}`));
  f.store.trajectoryBudget.turns = 3;
  let yielded = false;
  setImmediate(() => { yielded = true; });
  const first = await f.store.scan(f.options);
  assert.equal(first.deferred, 1);
  assert.equal(f.docs().length, 3);
  assert.equal(yielded, true);
  const cursor = f.store.db.prepare("SELECT * FROM codex_sqlite_scan").get();
  assert.equal(cursor.ordinal, 2);
  f.reopen();
  f.store.trajectoryBudget.turns = 3;
  let scans = 0;
  while ((await f.store.scan(f.options)).deferred) assert.ok(++scans < 20);
  assert.equal(f.docs().length, 25);
  assert.equal(f.docs()[24].body, "Question 24");
});

test("byte budget advances at most one oversized message and skips huge or irrelevant items", async (t) => {
  const f = await fixture(t);
  f.addThread();
  f.add(0, user("A".repeat(500)));
  f.add(1, user("Second question"));
  f.store.trajectoryBudget.bytes = 32;
  assert.equal((await f.store.scan(f.options)).deferred, 1);
  assert.equal(f.docs().length, 1);
  f.store.trajectoryBudget.bytes = 64 * 1024 * 1024;
  f.add(2, user("B".repeat(8 * 1024 * 1024)));
  f.add(3, { type: "commandExecution", text: "C".repeat(8 * 1024 * 1024) });
  f.add(4, agent("Small final reply"));
  for (let i = 0; i < 4; i++) if (!(await f.store.scan(f.options)).deferred) break;
  assert.deepEqual(f.docs().map((d) => d.body.length), [500, 15, 17]);
});

test("refreshes changed text, titles, timestamps and removes deleted trailing messages", async (t) => {
  const f = await fixture(t);
  f.addThread(); f.add(0, user("Question")); f.add(1, agent("Original reply")); f.add(2, agent("Deleted reply"));
  await f.store.scan(f.options);
  f.state.prepare("UPDATE threads SET name=? WHERE id=?").run("New name", ID);
  f.history.prepare("UPDATE thread_items SET item_json=?,created_at_ms=? WHERE rollout_ordinal=1").run(JSON.stringify(agent("Corrected reply")), 1700000010000);
  f.history.exec("DELETE FROM thread_items WHERE rollout_ordinal=2");
  await f.store.scan(f.options);
  assert.deepEqual(f.docs().map((d) => d.body), ["Question", "Corrected reply"]);
  assert.ok(f.docs().every((d) => d.title.startsWith("New name")));
  assert.equal(f.docs()[1].modified_at, "2023-11-14T22:13:30.000Z");
  f.history.prepare("UPDATE thread_items SET created_at_ms=? WHERE rollout_ordinal=0").run(1700000020000);
  await f.store.scan(f.options);
  assert.equal(f.docs()[0].modified_at, "2023-11-14T22:13:40.000Z");
});

test("deduplicates JSONL, archives, and copied SQLite roots by stable conversation UUID", async (t) => {
  const f = await fixture(t);
  f.addThread(); f.add(0, user("Canonical SQLite question")); f.add(1, agent("Canonical SQLite reply"));
  const sessions = path.join(f.source, "sessions");
  const archive = path.join(f.source, "archived_sessions");
  await fsp.mkdir(sessions); await fsp.mkdir(archive);
  const rollout = `rollout-${ID}.jsonl`;
  const line = JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: "Alias JSONL" } }) + "\n";
  await fsp.writeFile(path.join(sessions, rollout), line); await fsp.writeFile(path.join(archive, rollout), line);
  const copy = path.join(f.root, "copy"); await fsp.mkdir(copy);
  await fsp.copyFile(f.stateFile, path.join(copy, "state_5.sqlite"));
  await fsp.copyFile(f.historyFile, path.join(copy, "thread_history_1.sqlite"));
  const result = await f.store.scan({ roots: [f.source, copy], trajectoryRoots: [["codex", sessions], ["codex", archive]] });
  assert.equal(result.aliases, 2);
  assert.deepEqual(f.docs().map((d) => d.body), ["Canonical SQLite question", "Canonical SQLite reply"]);
});

test("retains existing conversation docs when databases are missing, invalid, locked or symlinked", async (t) => {
  const f = await fixture(t);
  f.addThread(); f.add(0, user("Preserved question"));
  await f.store.scan(f.options);
  const before = f.docs().map((d) => d.body);
  f.history.exec("BEGIN EXCLUSIVE");
  assert.equal((await f.store.scan(f.options)).skipped, 1);
  f.history.exec("ROLLBACK");
  const saved = `${f.historyFile}.saved`;
  await fsp.rename(f.historyFile, saved);
  assert.equal((await f.store.scan(f.options)).skipped, 1);
  await fsp.writeFile(f.historyFile, "This is not a database");
  assert.equal((await f.store.scan(f.options)).skipped, 1);
  await fsp.rm(f.historyFile); await fsp.symlink(saved, f.historyFile);
  assert.equal((await f.store.scan(f.options)).skipped, 1);
  assert.deepEqual(f.docs().map((d) => d.body), before);
  await fsp.rm(f.historyFile); await fsp.rename(saved, f.historyFile);
  assert.equal((await f.store.scan(f.options)).skipped, 0);
});

test("supports missing optional columns and uses title and updated_at fallbacks", async (t) => {
  const f = await fixture(t, { optionalColumns: false });
  f.addThread(); f.add(0, user("Fallback question"));
  assert.equal((await f.store.scan(f.options)).codex, 1);
  assert.equal(f.docs()[0].title, "Original first message · user");
  assert.equal(f.docs()[0].modified_at, "2023-11-14T22:13:20.000Z");
});

test("skips unsupported schema and missing paging indexes without creating a scan receipt", async (t) => {
  const f = await fixture(t, { indexed: false });
  f.addThread(); f.add(0, user("Unindexed question"));
  assert.equal((await f.store.scan(f.options)).skipped, 1);
  assert.equal(f.docs().length, 0);
  assert.equal(f.store.db.prepare("SELECT count(*) n FROM codex_sqlite_scan").get().n, 0);
  f.history.exec("CREATE UNIQUE INDEX paging ON thread_items(thread_id,rollout_ordinal)");
  f.history.exec("ALTER TABLE thread_items RENAME TO unsupported_items; CREATE VIEW thread_items AS SELECT * FROM unsupported_items");
  assert.equal((await f.store.scan(f.options)).skipped, 1);
});

test("malformed JSON, invalid IDs, non-paginated threads and root symlinks are ignored", async (t) => {
  const f = await fixture(t);
  f.addThread(); f.add(0, "{broken", ID, "userMessage"); f.add(1, "null", ID, "agentMessage"); f.add(2, agent("Healthy final"));
  f.addThread("../../invalid-thread"); f.add(0, user("INVALID_THREAD_SENTINEL"), "../../invalid-thread");
  f.addThread(OTHER_ID); f.add(0, user("JSONL_MODE_SENTINEL"), OTHER_ID);
  f.state.prepare("UPDATE threads SET history_mode='jsonl' WHERE id=?").run(OTHER_ID);
  await f.store.scan(f.options);
  assert.deepEqual(f.docs().map((d) => d.body), ["Healthy final"]);
  const alias = path.join(f.root, "symlink-root"); await fsp.symlink(f.source, alias);
  assert.equal((await f.store.scan({ ...f.options, codexSQLiteRoots: [alias] })).skipped, 1);
});

test("does not mutate source databases or create WAL/config files", async (t) => {
  const f = await fixture(t);
  f.addThread(); f.add(0, user("Read-only fixture"));
  const hash = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const before = [hash(f.stateFile), hash(f.historyFile)];
  const names = await fsp.readdir(f.source);
  await fsp.chmod(f.stateFile, 0o400); await fsp.chmod(f.historyFile, 0o400);
  assert.equal((await f.store.scan(f.options)).codex, 1);
  assert.deepEqual([hash(f.stateFile), hash(f.historyFile)], before);
  assert.deepEqual(await fsp.readdir(f.source), names);
});

test("exports multiple SQLite conversations to unique stable note paths with redacted text", async (t) => {
  const f = await fixture(t);
  f.addThread(); f.addThread(OTHER_ID);
  f.add(0, user("First question")); f.add(1, agent("First reply"));
  f.add(0, user("Second question"), OTHER_ID); f.add(1, agent("Second reply"), OTHER_ID);
  await f.store.scan(f.options);
  const archive = await f.store.exportDittoImport();
  const names = execFileSync("unzip", ["-Z1", archive.files[0]], { encoding: "utf8" }).trim().split("\n");
  assert.equal(names.length, 4);
  assert.equal(new Set(names).size, 4, "conversations sharing a DB file need distinct note identities");
  const notes = execFileSync("unzip", ["-p", archive.files[0]], { encoding: "utf8" });
  assert.match(notes, /First question/); assert.match(notes, /Second reply/);
  assert.match(notes, new RegExp(ID)); assert.match(notes, new RegExp(OTHER_ID));
});

test("reads checkpointed WAL-mode archives without creating source sidecars", async (t) => {
  const f = await fixture(t);
  f.addThread(); f.add(0, user("Checkpointed WAL question"));
  f.state.exec("PRAGMA journal_mode=WAL"); f.history.exec("PRAGMA journal_mode=WAL");
  const copy = path.join(f.root, "checkpointed"); await fsp.mkdir(copy);
  await fsp.copyFile(f.stateFile, path.join(copy, "state_5.sqlite"));
  await fsp.copyFile(f.historyFile, path.join(copy, "thread_history_1.sqlite"));
  const before = await fsp.readdir(copy);
  assert.equal((await f.store.scan({ ...f.options, codexSQLiteRoots: [copy] })).codex, 1);
  assert.deepEqual(await fsp.readdir(copy), before);
});

test("defers uncheckpointed WAL data without reading stale main-file rows or touching journals", async (t) => {
  const f = await fixture(t);
  f.addThread(); f.add(0, user("Checkpointed question"));
  await f.store.scan(f.options);
  f.history.exec("PRAGMA journal_mode=WAL");
  f.add(1, agent("Pending WAL reply"));
  const hash = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const names = await fsp.readdir(f.source);
  const before = names.map((name) => hash(path.join(f.source, name)));
  assert.equal((await f.store.scan(f.options)).skipped, 1);
  assert.deepEqual(names.map((name) => hash(path.join(f.source, name))), before);
  assert.deepEqual(f.docs().map((d) => d.body), ["Checkpointed question"]);
});

test("redacts names and additional token formats before local index and export", async (t) => {
  const f = await fixture(t);
  f.addThread(ID, "Fallback title", "github_pat_abcdefghijklmnopqrstuvwxyz");
  f.add(0, user("xoxb-12345678901234567890"));
  await f.store.scan(f.options);
  assert.equal(f.docs()[0].title, "[credential removed] · user");
  assert.equal(f.docs()[0].body, "[credential removed]");
  const bundle = (await fsp.readFile(await f.store.exportCloudBundle(), "utf8")).trim().split("\n").map(JSON.parse);
  assert.equal(bundle[0].conversationId, ID);
  assert.equal(bundle[0].body, "[credential removed]");
});

test("explicit local CLI exports safely and refuses source-contained or reused output folders", async (t) => {
  const f = await fixture(t);
  f.addThread(); f.add(0, user("CLI fixture question")); f.add(1, agent("CLI fixture reply"));
  f.add(0, user("CLI orphan question"), OTHER_ID);
  const script = path.resolve(__dirname, "../../../scripts/desktop/export-codex-sqlite.mjs");
  const output = path.join(f.root, "export");
  const summary = JSON.parse(execFileSync(process.execPath, [script, f.source, output], { encoding: "utf8" }));
  assert.equal(summary.messages, 3);
  assert.equal(summary.conversations, 2);
  assert.equal(summary.orphanConversations, 1);
  assert.equal(summary.cloudUploadPerformed, false);
  assert.ok(fs.existsSync(summary.archives[0]));
  assert.equal(fs.statSync(output).mode & 0o777, 0o700);
  assert.throws(() => execFileSync(process.execPath, [script, f.source, output], { stdio: "pipe" }));
  assert.throws(() => execFileSync(process.execPath, [script, f.source, path.join(f.source, "export")], { stdio: "pipe" }));
  assert.equal(fs.existsSync(path.join(f.source, "export")), false);
});

test("Desktop Add folder and Scan now route indexes selected recovered databases per account", async (t) => {
  const f = await fixture(t);
  // Isolate default ~/.codex discovery without changing machine credentials.
  t.mock.method(os, "homedir", () => f.root);
  const { CapabilityRuntime } = require("../capability-host.cjs");
  const host = new CapabilityRuntime({ home: path.join(f.root, "desktop"), harnessBinding: null });
  t.after(() => host.close());
  f.addThread(); f.add(0, user("Selected recovery folder question")); f.add(1, agent("Selected recovery folder reply"));
  await host.call("memory.add-root", "recovery-account", f.source);
  assert.deepEqual((await host.call("memory.status", "recovery-account")).roots, [fs.realpathSync(f.source)]);
  const result = await host.call("memory.scan", "recovery-account");
  assert.equal(result.codex, 2);
  const matches = (await host.call("memory.search", "recovery-account", "Selected recovery")).matches;
  assert.equal(matches.length, 2);
  assert.ok(matches.every((m) => m.title.startsWith("Useful renamed conversation")));
  assert.equal((await host.call("memory.export", "recovery-account")).records, 2);
  assert.equal((await host.call("memory.search", "other-account", "Selected recovery")).matches.length, 0);
});

test("imports history-only UUIDs alongside indexed threads with UUID titles and item timestamps", async (t) => {
  const f = await fixture(t);
  const earlier = "01234567-1234-1234-1234-0123456789aa";
  f.addThread(); f.add(0, user("Indexed metadata question"));
  f.add(1, agent("Earlier orphan reply"), earlier);
  f.add(0, user("Earlier orphan question"), earlier);
  f.add(0, user("Later orphan question"), OTHER_ID);
  f.add(1, agent("Later orphan reply"), OTHER_ID);
  await f.store.scan(f.options);
  const docs = f.docs();
  assert.equal(docs.length, 5);
  assert.deepEqual(docs.map((d) => d.body), ["Earlier orphan question", "Earlier orphan reply", "Indexed metadata question", "Later orphan question", "Later orphan reply"]);
  assert.equal(docs[0].title, `${earlier} · user`);
  assert.equal(docs[4].title, `${OTHER_ID} · assistant`);
  assert.equal(docs[4].modified_at, "2023-11-14T22:13:21.000Z");
  const archive = await f.store.exportDittoImport();
  const names = execFileSync("unzip", ["-Z1", archive.files[0]], { encoding: "utf8" }).trim().split("\n");
  assert.equal(new Set(names).size, 5);
});

test("orphan discovery is bounded, resumes across reopening and is cached for continuation scans", async (t) => {
  const f = await fixture(t);
  f.history.exec("BEGIN");
  for (let i = 0; i < 2005; i++) {
    const id = `11234567-1234-1234-1234-${i.toString(16).padStart(12, "0")}`;
    f.add(0, user(`Orphan fixture ${i}`), id);
  }
  f.history.exec("COMMIT");
  let seeks = 0;
  const prepare = DatabaseSync.prototype.prepare;
  t.mock.method(DatabaseSync.prototype, "prepare", function (sql, ...args) {
    const statement = prepare.call(this, sql, ...args);
    if (sql.startsWith("SELECT thread_id AS id FROM thread_items")) {
      const get = statement.get.bind(statement);
      statement.get = (...values) => { seeks++; return get(...values); };
    }
    return statement;
  });
  assert.equal((await f.store.scan(f.options)).deferred, 1);
  assert.equal(seeks, 2000);
  assert.equal(f.docs().length, 0);
  const discovery = f.store.db.prepare("SELECT * FROM codex_sqlite_discovery").get();
  assert.equal(discovery.seen, 2000);
  assert.equal(discovery.done, 0);
  f.reopen();
  await f.store.scan(f.options);
  assert.equal(seeks, 2006, "resume seeks only the five remaining thread IDs and end marker");
  assert.equal(f.store.db.prepare("SELECT done FROM codex_sqlite_discovery").get().done, 1);
  let passes = 0;
  while ((await f.store.scan(f.options)).deferred) assert.ok(++passes < 5);
  assert.equal(f.docs().length, 2005);
  assert.equal(seeks, 2006, "completed discovery must not rescan history IDs during continuation");
});

test("orphans with no timestamp column use unknown time rather than an invented date", async (t) => {
  const f = await fixture(t, { optionalColumns: false });
  f.add(0, user("Orphan without metadata time"));
  await f.store.scan(f.options);
  assert.equal(f.docs()[0].title, `${ID} · user`);
  assert.equal(f.docs()[0].modified_at, null);
});
