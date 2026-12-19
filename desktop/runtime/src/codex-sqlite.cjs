// Read Codex's paginated history as untrusted text. Never restore its runtime,
// credentials, tools, configuration, or jobs into Ditto.
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { pathToFileURL } = require("node:url");

const THREAD_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_ITEM_BYTES = 8 * 1024 * 1024;
const MAX_THREADS = 100000;
const PAGE_ROWS = 8;
const DISCOVERY_THREADS_PER_SCAN = 2000;

function regularFile(file) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile()) throw new Error("Not a regular Codex database.");
    return stat;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function fingerprint(files) {
  return JSON.stringify(["codex-sqlite-with-orphans-v1", ...files.flatMap((file) =>
    [file, `${file}-wal`, `${file}-shm`].map((name) => {
      const stat = regularFile(name);
      // SQLite's read marks can change without changing any messages.
      return name.endsWith("-shm") ? [name, Boolean(stat)]
        : [name, stat ? [stat.dev, stat.ino, stat.size, stat.mtimeMs] : null];
    }))]);
}

function columns(db, table) {
  const schema = db.prepare("SELECT type,sql FROM sqlite_master WHERE name=?").get(table);
  if (schema?.type !== "table" || /CREATE\s+VIRTUAL/i.test(schema.sql || ""))
    throw new Error("Unsupported Codex history schema.");
  return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name));
}

function openReadOnly(file) {
  // Even SQLite's read-only WAL connections can create or update -shm and
  // -wal files. Only checkpointed WAL snapshots can be read without touching
  // the source; immutable mode must never silently discard a nonempty WAL.
  if (regularFile(`${file}-wal`)?.size || regularFile(`${file}-journal`)?.size)
    throw new Error("Codex database has pending journal data; retry a checkpointed copy.");
  const header = Buffer.alloc(20);
  const fd = fs.openSync(file, "r");
  try { fs.readSync(fd, header, 0, header.length, 0); } finally { fs.closeSync(fd); }
  const uri = pathToFileURL(file);
  uri.searchParams.set("mode", "ro");
  if (header[18] === 2 || header[19] === 2) uri.searchParams.set("immutable", "1");
  const db = new DatabaseSync(uri.href, {
    readOnly: true, allowExtension: false, enableDoubleQuotedStringLiterals: false,
  });
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA busy_timeout=100;");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function parseItem(row) {
  if (typeof row.item_json !== "string") return null;
  let item;
  try { item = JSON.parse(row.item_json); } catch { return null; }
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  if (row.item_type === "userMessage" && item.type === "userMessage") {
    const text = (Array.isArray(item.content) ? item.content : [])
      .filter((part) => part && ["text", "input_text"].includes(part.type))
      .map((part) => (typeof part.text === "string" ? part.text : ""))
      .join("\n").trim();
    return text ? { role: "user", text } : null;
  }
  if (row.item_type === "agentMessage" && item.type === "agentMessage") {
    const text = typeof item.text === "string" ? item.text.trim() : "";
    return text ? { role: "assistant", text } : null;
  }
  return null;
}

function timestamp(milliseconds, seconds) {
  const date = new Date(Number.isFinite(milliseconds) ? milliseconds : seconds * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function openSource(root) {
  if (!fs.lstatSync(root).isDirectory()) throw new Error("Not a Codex data folder.");
  const stateFile = path.join(root, "state_5.sqlite");
  const historyFile = path.join(root, "thread_history_1.sqlite");
  const stateStat = regularFile(stateFile);
  const historyStat = regularFile(historyFile);
  if (!stateStat && !historyStat) return null;
  if (!stateStat || !historyStat) throw new Error("Incomplete Codex database pair.");
  const files = [stateFile, historyFile];
  const revision = fingerprint(files);
  let state;
  let history;
  try {
    state = openReadOnly(stateFile);
    history = openReadOnly(historyFile);
    const metadata = columns(state, "threads");
    const items = columns(history, "thread_items");
    if (!['id', 'title', 'updated_at', 'history_mode'].every((name) => metadata.has(name)) ||
        !['thread_id', 'rollout_ordinal', 'item_type', 'item_json'].every((name) => items.has(name)))
      throw new Error("Unsupported Codex history columns.");
    // Never sort a multi-GB history on each page. Codex supplies this index.
    const indexed = history.prepare("PRAGMA index_list(thread_items)").all().some((index) => {
      const names = history.prepare("SELECT name FROM pragma_index_info(?) ORDER BY seqno").all(index.name);
      return !index.partial && index.unique && names[0]?.name === "thread_id" && names[1]?.name === "rollout_ordinal" && names.length === 2;
    });
    if (!indexed) throw new Error("Codex history is missing its paging index.");
    const name = metadata.has("name") ? "COALESCE(NULLIF(trim(name),''),title)" : "title";
    const nextThread = state.prepare(`SELECT id,substr(${name},1,500) AS title,updated_at
      FROM threads WHERE history_mode='paginated' AND id>? ORDER BY id LIMIT 1`);
    const itemPage = history.prepare(`SELECT rollout_ordinal,item_type,
      ${items.has("created_at_ms") ? "created_at_ms" : "NULL AS created_at_ms"},
      CASE WHEN item_type IN ('userMessage','agentMessage') THEN
        CASE WHEN octet_length(item_json)<=? THEN item_json ELSE NULL END
        ELSE NULL END AS item_json
      FROM thread_items WHERE thread_id=? AND rollout_ordinal>?
      ORDER BY rollout_ordinal LIMIT ?`);
    const ids = state.prepare("SELECT id,history_mode FROM threads ORDER BY id LIMIT ?").all(MAX_THREADS + 1);
    if (ids.length > MAX_THREADS) throw new Error("Codex history exceeds the thread limit.");
    return {
      file: historyFile, revision, files, stat: historyStat,
      metadataIds: new Set(ids.map((row) => row.id)),
      ids: ids.filter((row) => row.history_mode === "paginated").map((row) => row.id).filter((id) => THREAD_ID.test(id)),
      nextThread, itemPage,
      // This seeks past every item belonging to the previous thread using the
      // validated (thread_id, rollout_ordinal) index. DISTINCT/GROUP BY would
      // walk millions of item entries again on every continuation scan.
      nextHistoryId: history.prepare("SELECT thread_id AS id FROM thread_items WHERE thread_id>? ORDER BY thread_id LIMIT 1"),
      close() { history.close(); state.close(); },
    };
  } catch (error) {
    history?.close(); state?.close();
    throw error;
  }
}

async function discoverOrphans(store, source, budget) {
  const cached = store.db.prepare("SELECT * FROM codex_sqlite_discovery WHERE file=?").get(source.file);
  const discovery = cached?.revision === source.revision
    ? { ...cached, ids: JSON.parse(cached.ids) }
    : { last_id: "", seen: 0, ids: [], done: 0 };
  while (!discovery.done && budget.left > 0) {
    const row = source.nextHistoryId.get(discovery.last_id);
    budget.left--;
    if (!row) { discovery.done = 1; break; }
    if (typeof row.id !== "string" || row.id <= discovery.last_id || ++discovery.seen > MAX_THREADS)
      throw new Error("Codex history exceeds the thread discovery limit.");
    discovery.last_id = row.id;
    if (THREAD_ID.test(row.id) && !source.metadataIds.has(row.id)) discovery.ids.push(row.id);
    if (source.ids.length + discovery.ids.length > MAX_THREADS)
      throw new Error("Codex history exceeds the combined thread limit.");
    if (discovery.seen % 32 === 0) await new Promise((resolve) => setImmediate(resolve));
  }
  store.db.prepare(`INSERT INTO codex_sqlite_discovery(file,revision,last_id,seen,ids,done)
    VALUES(?,?,?,?,?,?) ON CONFLICT(file) DO UPDATE SET revision=excluded.revision,
    last_id=excluded.last_id,seen=excluded.seen,ids=excluded.ids,done=excluded.done`)
    .run(source.file, source.revision, discovery.last_id, discovery.seen, JSON.stringify(discovery.ids), discovery.done);
  return discovery;
}

function nextOrphan(ids, previous) {
  let low = 0;
  let high = ids.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (ids[middle] <= previous) low = middle + 1;
    else high = middle;
  }
  return ids[low];
}

async function scanCodexSQLite(store, roots, counts, progress, redact) {
  store.db.exec(`CREATE TABLE IF NOT EXISTS codex_sqlite_scan (
    file TEXT PRIMARY KEY,revision TEXT NOT NULL,last_thread TEXT NOT NULL,
    current_thread TEXT NOT NULL,ordinal INTEGER NOT NULL,part INTEGER NOT NULL,done INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS codex_sqlite_discovery (
    file TEXT PRIMARY KEY,revision TEXT NOT NULL,last_id TEXT NOT NULL,
    seen INTEGER NOT NULL,ids TEXT NOT NULL,done INTEGER NOT NULL
  )`);
  const owned = new Set();
  let rowsLeft = store.trajectoryBudget.turns;
  let bytesLeft = store.trajectoryBudget.bytes;
  const discoveryBudget = { left: DISCOVERY_THREADS_PER_SCAN };
  const readState = store.db.prepare("SELECT * FROM codex_sqlite_scan WHERE file=?");
  const saveState = store.db.prepare(`INSERT INTO codex_sqlite_scan(file,revision,last_thread,current_thread,ordinal,part,done)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(file) DO UPDATE SET revision=excluded.revision,
    last_thread=excluded.last_thread,current_thread=excluded.current_thread,ordinal=excluded.ordinal,part=excluded.part,done=excluded.done`);
  for (const root of [...new Set(roots.map((name) => path.resolve(name)))]) {
    let source;
    try { source = openSource(root); } catch (error) {
      if (error.code !== "ENOENT") counts.skipped++;
      continue;
    }
    if (!source) continue;
    try {
      const discovery = await discoverOrphans(store, source, discoveryBudget);
      const claimed = new Set([...source.ids, ...discovery.ids].filter((id) => !owned.has(`codex:${id.toLowerCase()}`)));
      for (const id of claimed) owned.add(`codex:${id.toLowerCase()}`);
      if (!discovery.done) { counts.deferred++; continue; }
      let cursor = readState.get(source.file);
      if (cursor?.done && cursor.revision === source.revision) continue;
      // Finish an in-flight pass before starting another revision, so live
      // writes elsewhere in Codex cannot starve a large history forever.
      if (!cursor || cursor.done)
        cursor = { revision: source.revision, last_thread: "", current_thread: "", ordinal: -1, part: 0, done: 0 };
      let previous = cursor.last_thread;
      let current = cursor.current_thread;
      let ordinal = cursor.ordinal;
      let part = cursor.part;
      progress("Indexing Codex database conversations…");
      while (rowsLeft > 0 && bytesLeft > 0) {
        const metadata = source.nextThread.get(previous);
        const orphan = nextOrphan(discovery.ids, previous);
        const thread = orphan && (!metadata || orphan < metadata.id)
          ? { id: orphan, title: orphan }
          : metadata;
        if (!thread) { cursor.done = 1; break; }
        if (!claimed.has(thread.id)) {
          previous = thread.id; current = ""; ordinal = -1; part = 0; rowsLeft--;
          continue;
        }
        if (current !== thread.id) { current = thread.id; ordinal = -1; part = 0; }
        const key = `codex:${thread.id.toLowerCase()}`;
        const pageSize = Math.min(PAGE_ROWS, rowsLeft);
        const page = source.itemPage.all(MAX_ITEM_BYTES, thread.id, ordinal, pageSize);
        store.db.exec("BEGIN");
        try {
          let processed = 0;
          for (const row of page) {
            if (rowsLeft <= 0 || bytesLeft <= 0) break;
            if (!Number.isSafeInteger(row.rollout_ordinal) || row.rollout_ordinal <= ordinal)
              throw new Error("Invalid Codex item order.");
            ordinal = row.rollout_ordinal; rowsLeft--; processed++;
            bytesLeft -= row.item_json ? Buffer.byteLength(row.item_json) : 0;
            const item = parseItem(row);
            if (!item) continue;
            const title = `${redact(thread.title || thread.id)} · ${item.role}`;
            const modified = timestamp(row.created_at_ms, thread.updated_at);
            if (store.addDoc("codex", key, part, item.role, title, item.text, modified)) counts.codex++;
            // Metadata can change while the redacted message body stays equal.
            store.db.prepare("UPDATE docs SET role=?,title=?,modified_at=? WHERE source='codex' AND path=? AND part=? AND (role IS NOT ? OR title IS NOT ? OR modified_at IS NOT ?)")
              .run(item.role, title, modified, key, part, item.role, title, modified);
            part++;
          }
          if (processed === page.length && page.length < pageSize) {
            store.db.prepare("DELETE FROM docs WHERE source='codex' AND path=? AND part>=?").run(key, part);
            store.putTrajectory.run("codex", key, source.file, Math.trunc(source.stat.mtimeMs), source.stat.size, 0, part, null, 1);
            previous = thread.id; current = ""; ordinal = -1; part = 0;
            rowsLeft--; // Empty threads also consume bounded work.
          }
          saveState.run(source.file, cursor.revision, previous, current, ordinal, part, 0);
          store.db.exec("COMMIT");
        } catch (error) { store.db.exec("ROLLBACK"); throw error; }
        await new Promise((resolve) => setImmediate(resolve));
      }
      saveState.run(source.file, cursor.revision, previous, current, ordinal, part, cursor.done);
      if (!cursor.done || fingerprint(source.files) !== cursor.revision) counts.deferred++;
    } catch { counts.skipped++; } finally { source.close(); }
  }
  return owned;
}

module.exports = { scanCodexSQLite, parseItem };
