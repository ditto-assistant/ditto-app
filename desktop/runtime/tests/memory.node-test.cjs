const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { once } = require("node:events");
const { Readable } = require("node:stream");
const { MemoryStore, parseTrajectoryLine, redact } = require("../src/memory.cjs");

test("extracts user and assistant text without collecting system or tool content", () => {
  const codex = JSON.stringify({
    type: "response_item",
    timestamp: "2026-10-02T00:00:00Z",
    payload: {
      type: "message",
      role: "user",
      content: [{ type: "input_text", text: "Fix the desktop memory scan" }],
    },
  });
  const cursor = JSON.stringify({
    role: "assistant",
    message: { content: [{ type: "text", text: "I fixed the scan." }] },
  });
  assert.equal(parseTrajectoryLine("codex", codex).text, "Fix the desktop memory scan");
  assert.equal(parseTrajectoryLine("cursor", cursor).text, "I fixed the scan.");
  assert.equal(parseTrajectoryLine("codex", codex.replace('"user"', '"system"')), null);
  assert.equal(
    parseTrajectoryLine("cursor", JSON.stringify({ role: "tool", message: { content: "secret" } })),
    null,
  );
});

test("redacts credentials before local persistence", () => {
  assert.equal(redact("token ditto_mcp_abcdefghijklmnopqrstuvwxyz"), "token [credential removed]");
  assert.equal(redact("api_key=abcdefghijklmnopq"), "api_key=[credential removed]");
});

for (const source of ["codex", "cursor"])
  test(`${source} trajectory scans skip non-object records and retain subsequent messages`, async (t) => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-memory-records-"));
    t.after(() => fsp.rm(root, { recursive: true, force: true }));
    const logs = path.join(root, "agent-transcripts");
    await fsp.mkdir(logs);
    const messages = [
      ["user", "Inspect the synthetic café fixture."],
      ["assistant", "The synthetic fixture is unchanged. ✓"],
    ];
    const records = messages.map(([role, text]) =>
      source === "codex"
        ? { type: "response_item", payload: { type: "message", role, content: text } }
        : { role, message: { content: text } },
    );
    await fsp.writeFile(
      path.join(logs, "fixture.jsonl"),
      ["{invalid", "null", "true", "42", "[]", '"diagnostic"', ...records.map(JSON.stringify)].join(
        "\n",
      ),
    );
    const store = new MemoryStore(path.join(root, "data"));
    t.after(() => store.close());
    const options = { roots: [], trajectoryRoots: [[source, logs]] };
    assert.equal((await store.scan(options))[source], 2);
    assert.deepEqual(
      store.db
        .prepare("SELECT role, body FROM docs ORDER BY part")
        .all()
        .map(({ role, body }) => [role, body]),
      messages,
    );
    assert.equal(store.search("synthetic fixture").length, 2);
    assert.equal((await store.scan(options))[source], 0);
  });

test("scans CommonJS source into searchable, exportable local memory", async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-commonjs-memory-"));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const repo = path.join(root, "project");
  await fsp.mkdir(repo);
  execFileSync("git", ["init", "-q", repo]);
  const file = path.join(repo, "worker.cjs");
  await fsp.writeFile(file, 'module.exports = "COMMONJS_MEMORY_FIXTURE";\n');
  await fsp.writeFile(
    path.join(repo, "worker.js"),
    'export const worker = "JAVASCRIPT_CONTROL";\n',
  );
  const store = new MemoryStore(path.join(root, "data"));
  t.after(() => store.close());
  const options = { roots: [repo], trajectoryRoots: [] };
  const result = await store.scan(options);
  assert.equal(result.code, 2);
  assert.equal(store.search("COMMONJS_MEMORY_FIXTURE")[0]?.path, file);
  assert.equal((await store.scan(options)).code, 0, "unchanged files must not be reindexed");
  const records = (await fsp.readFile(await store.exportCloudBundle(), "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse);
  assert.ok(records.some((record) => JSON.stringify(record).includes("COMMONJS_MEMORY_FIXTURE")));
});

test("code ingestion redacts credentials that cross memory chunk boundaries before export", async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-redaction-chunks-"));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const repo = path.join(root, "project");
  await fsp.mkdir(repo);
  execFileSync("git", ["init", "-q"], { cwd: repo });
  const privatePayload = "FAKE_PRIVATE_PAYLOAD".repeat(40);
  const token = "ghp_" + "NOT_A_REAL_CREDENTIAL".repeat(3);
  await fsp.writeFile(
    path.join(repo, "config.ts"),
    "x".repeat(11980) +
      "-----BEGIN PRIVATE KEY-----\n" +
      privatePayload +
      "\n-----END PRIVATE KEY-----\n",
  );
  await fsp.writeFile(path.join(repo, "settings.ts"), "x".repeat(11995) + " " + token);
  const store = new MemoryStore(path.join(root, "data"));
  t.after(() => store.close());
  // Simulate an older index whose unchanged files would otherwise be skipped.
  for (const name of ["config.ts", "settings.ts"]) {
    const file = path.join(repo, name);
    const content = await fsp.readFile(file, "utf8");
    const stat = await fsp.stat(file);
    const chunks = content.match(/[\s\S]{1,12000}/g);
    chunks.forEach((chunk, part) =>
      store.addDoc("code", file, part, "", name, chunk, stat.mtime.toISOString()),
    );
    store.markScanned("code", file, stat);
  }
  await store.scan({ roots: [repo], trajectoryRoots: [] });
  const persisted = store.db
    .prepare("SELECT body FROM docs ORDER BY path,part")
    .all()
    .map((row) => row.body)
    .join("");
  assert.ok(!persisted.includes("FAKE_PRIVATE_PAYLOAD"));
  assert.ok(!persisted.includes("NOT_A_REAL_CREDENTIAL"));
  assert.ok(persisted.includes("[private key removed]"));
  assert.ok(persisted.includes("[credential removed]"));
  assert.equal((await store.scan({ roots: [repo], trajectoryRoots: [] })).code, 0);
  const bundle = await fsp.readFile(await store.exportCloudBundle(), "utf8");
  const archive = await store.exportDittoImport();
  const imported = execFileSync("unzip", ["-p", archive.files[0]], { encoding: "utf8" });
  for (const exported of [bundle, imported]) {
    assert.ok(!exported.includes("FAKE_PRIVATE_PAYLOAD"));
    assert.ok(!exported.includes("NOT_A_REAL_CREDENTIAL"));
  }
});

test("ranks memory content above a distractor path match", async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-memory-rank-"));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const store = new MemoryStore(root);
  t.after(() => store.close());
  store.addDoc(
    "code",
    "/fake/ditto-local-desktop.ts",
    0,
    "",
    "ditto-local-desktop.ts",
    "This file only defines a generic button.",
    "2026-10-02T00:00:00Z",
  );
  store.addDoc(
    "code",
    "/real/README.md",
    0,
    "",
    "README.md",
    "The local Ditto desktop remembers code, Codex trajectories, and Cursor conversations in private memory.",
    "2026-10-02T00:00:00Z",
  );
  const result = store.search("What does the local Ditto desktop remember?", 2);
  assert.equal(result[0].path, "/real/README.md");
});

test("an unreadable trajectory does not block healthy sources or prevent a later retry", async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-trajectory-read-error-"));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const codex = path.join(root, "codex");
  const cursor = path.join(root, "cursor", "agent-transcripts");
  await fsp.mkdir(codex);
  await fsp.mkdir(cursor, { recursive: true });
  const blocked = path.join(codex, "blocked.jsonl");
  await fsp.writeFile(
    blocked,
    JSON.stringify({
      type: "response_item",
      payload: { type: "message", role: "user", content: "Recovered Codex trajectory" },
    }) + "\n",
  );
  await fsp.writeFile(
    path.join(cursor, "healthy.jsonl"),
    JSON.stringify({ role: "user", message: { content: "Healthy Cursor trajectory" } }) + "\n",
  );
  const read = fs.createReadStream;
  const denied = t.mock.method(fs, "createReadStream", (file, ...args) => {
    if (file !== blocked) return read(file, ...args);
    return new Readable({
      read() {
        this.destroy(Object.assign(new Error("Fixture permission denied"), { code: "EACCES" }));
      },
    });
  });
  const store = new MemoryStore(path.join(root, "data"));
  t.after(() => store.close());
  const options = {
    roots: [],
    trajectoryRoots: [
      ["codex", codex],
      ["cursor", path.dirname(cursor)],
    ],
  };
  const first = await store.scan(options);
  assert.equal(first.skipped, 1);
  assert.equal(first.cursor, 1);
  assert.equal(store.search("Healthy Cursor trajectory")[0].source, "cursor");
  denied.mock.restore();
  const retry = await store.scan(options);
  assert.equal(retry.codex, 1, "failed reads must not mark the transcript as scanned");
  assert.equal(retry.cursor, 0);
  assert.equal(store.search("Recovered Codex trajectory")[0].source, "codex");
});

test("indexes Git code and both trajectory formats, then exports Ditto import ZIPs", async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-local-test-"));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const repo = path.join(root, "project");
  const codexRoot = path.join(root, "codex");
  const cursorRoot = path.join(root, "cursor");
  await fsp.mkdir(repo);
  await fsp.mkdir(codexRoot);
  await fsp.mkdir(path.join(cursorRoot, "agent-transcripts"), { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: repo });
  await fsp.writeFile(
    path.join(repo, "README.md"),
    "# Memory Garden\nThis project remembers flowers.\n",
  );
  await fsp.writeFile(path.join(repo, ".env"), "API_KEY=do-not-index");
  await fsp.mkdir(path.join(repo, "secrets"));
  await fsp.writeFile(path.join(repo, "secrets", "prod-config.yaml"), "token: secret-dir-not-indexed\n");
  execFileSync("git", ["add", "README.md", "secrets/prod-config.yaml"], { cwd: repo });
  await fsp.writeFile(
    path.join(codexRoot, "session.jsonl"),
    [
      {
        type: "response_item",
        payload: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "Plant roses" }],
        },
      },
      {
        type: "response_item",
        payload: {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "Roses planted" }],
        },
      },
    ]
      .map(JSON.stringify)
      .join("\n"),
  );
  await fsp.writeFile(
    path.join(cursorRoot, "agent-transcripts", "session.jsonl"),
    [
      { role: "user", message: { content: "Make the garden blue" } },
      { role: "assistant", message: { content: "The garden is blue" } },
    ]
      .map(JSON.stringify)
      .join("\n"),
  );
  const store = new MemoryStore(path.join(root, "data"));
  t.after(() => store.close());
  const options = {
    roots: [root],
    trajectoryRoots: [
      ["codex", codexRoot],
      ["cursor", cursorRoot],
    ],
  };
  const first = await store.scan(options);
  assert.equal(first.repos, 1);
  assert.equal(first.code, 1);
  assert.equal(first.codex, 2);
  assert.equal(first.cursor, 2);
  assert.equal(store.search("roses").length, 2);
  assert.equal(store.search("do-not-index").length, 0);
  assert.equal(store.search("secret-dir-not-indexed").length, 0);
  const nativePath = path.join(__dirname, "..", "native", "ditto-harness.node");
  if (fs.existsSync(nativePath)) {
    const { Harness } = require(nativePath);
    const harness = await Harness.open(path.join(root, "ditto-harness.sqlite"), {
      embedder: "hash",
    });
    assert.equal(await store.syncHarness(harness), 2);
    assert.equal(await store.syncHarness(harness), 0);
    assert.ok(
      (await harness.searchMemories("local", "roses", { minSimilarity: 0, limit: 8 })).length > 0,
    );
  }
  const second = await store.scan(options);
  assert.equal(second.code + second.codex + second.cursor, 0);
  const destination = await store.exportCloudBundle();
  const lines = (await fsp.readFile(destination, "utf8")).trim().split("\n");
  assert.equal(lines.length, 5);
  assert.equal(JSON.parse(lines[0]).format, "ditto-local-memory-v1");
  assert.equal(fs.statSync(destination).mode & 0o777, 0o600);
  const dittoImport = await store.exportDittoImport();
  assert.equal(dittoImport.records, 5);
  assert.equal(dittoImport.files.length, 1);
  const entries = execFileSync("unzip", ["-Z", "-1", dittoImport.files[0]], { encoding: "utf8" })
    .trim()
    .split("\n");
  assert.equal(entries.length, 5);
  assert.ok(entries.every((entry) => /^notes\/(code|codex|cursor)\/[a-f0-9]{64}\.md$/.test(entry)));
  assert.equal(fs.statSync(dittoImport.files[0]).mode & 0o777, 0o600);
});

test("Pi conversations retain their engine and workspace separately from other executions", async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-session-test-"));
  const store = new MemoryStore(root);
  try {
    const id = store.startPiRun("/tmp/pi-project", "Pi turn", "pi", "local-session");
    store.finishPiRun(id, "done", "Pi answer");
    const other = store.startPiRun("/tmp/other-project", "Codex turn", "codex");
    store.finishPiRun(other, "done", "Codex answer");
    assert.equal(store.piSession("local-session").workspace, "/tmp/pi-project");
    assert.equal(store.piSession("local-session").provider, "pi");
    assert.equal(store.piSession("unknown-session"), undefined);
    assert.equal(store.recentPiRuns()[0].session_id, null);
  } finally {
    store.close();
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test("trajectory memories include the completed assistant turn rather than only its progress message", async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-turn-memory-"));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const store = new MemoryStore(root);
  t.after(() => store.close());
  const source = path.join(root, "qa.jsonl");
  store.addDoc("codex", source, 0, "user", "QA", "Copy the fixture file.", null);
  store.addDoc("codex", source, 1, "assistant", "QA", "I will read the fixture.", null);
  const memories = [];
  const harness = { seedUser: async () => {}, saveMemory: async (memory) => memories.push(memory) };
  assert.equal(await store.syncHarness(harness), 1);
  // A later final answer must update ingestion even if progress was already synced.
  store.addDoc("codex", source, 2, "assistant", "QA", "Copied and verified 49 bytes.", null);
  assert.equal(await store.syncHarness(harness), 1);
  assert.equal(memories.at(-1).prompt, "Copy the fixture file.");
  assert.ok(memories.at(-1).response.endsWith("Copied and verified 49 bytes."));
  assert.equal(await store.syncHarness(harness), 0);
  store.addDoc("codex", source, 3, "user", "QA", "Read the result.", null);
  store.addDoc("codex", source, 4, "assistant", "QA", "The result is unchanged.", null);
  assert.equal(await store.syncHarness(harness), 1);
  assert.equal(memories.at(-1).prompt, "Read the result.");
  assert.equal(memories.at(-1).response, "The result is unchanged.");
});

for (const source of ["codex", "cursor"]) {
  test(
    `updated ${source} turns reach the native memory engine even when document IDs stay the same`,
    { skip: !fs.existsSync(path.join(__dirname, "../native/ditto-harness.node")) },
    async (t) => {
      const root = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-memory-edit-"));
      t.after(() => fsp.rm(root, { recursive: true, force: true }));
      let store = new MemoryStore(root);
      t.after(() => store.close());
      // Simulate an existing app database before this new trigger was installed.
      store.db.exec("DROP TRIGGER IF EXISTS docs_harness_edit");
      const file = path.join(root, "trajectory.jsonl");
      store.addDoc(source, file, 0, "user", "QA", "What release label did we choose?", null);
      store.addDoc(source, file, 1, "assistant", "QA", "The release label is AMBER_FIXTURE.", null);
      store.addDoc(source, file, 2, "user", "QA", "What is the unchanged second task?", null);
      store.addDoc(source, file, 3, "assistant", "QA", "The second task remains unchanged.", null);
      const { Harness } = require("../native/ditto-harness.node");
      const harness = await Harness.open(path.join(root, "harness.sqlite"), { embedder: "hash" });
      assert.equal(await store.syncHarness(harness), 2);
      store.close();
      store = new MemoryStore(root);
      assert.equal(
        await store.syncHarness(harness),
        0,
        "upgrade must preserve unchanged sync receipts",
      );
      store.addDoc(
        source,
        file,
        1,
        "assistant",
        "QA",
        "The corrected release label is COBALT_FIXTURE.",
        null,
      );
      assert.equal(
        await store.syncHarness(harness),
        1,
        "changed response must refresh native memory",
      );
      store.addDoc(
        source,
        file,
        0,
        "user",
        "QA",
        "What release label did the NEBULA_FIXTURE project choose?",
        null,
      );
      assert.equal(
        await store.syncHarness(harness),
        1,
        "changed prompt must refresh native memory too",
      );
      assert.equal(await store.syncHarness(harness), 0, "unchanged turns must remain idempotent");
      const memories = JSON.stringify(
        await harness.searchMemories("local", "release label", { minSimilarity: 0, limit: 20 }),
      );
      assert.ok(memories.includes("COBALT_FIXTURE"));
      assert.ok(memories.includes("NEBULA_FIXTURE"));
    },
  );
}

test("a cloud bundle write failure rejects the export instead of crashing the host", async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-export-failure-"));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const repo = path.join(root, "project");
  await fsp.mkdir(repo);
  execFileSync("git", ["init", "-q", repo]);
  await fsp.writeFile(path.join(repo, "worker.cjs"), 'module.exports = "EXPORT_FAILURE_FIXTURE";\n');
  const data = path.join(root, "data");
  const store = new MemoryStore(data);
  t.after(() => store.close());
  await store.scan({ roots: [repo], trajectoryRoots: [] });
  // A directory where the temporary file belongs makes the write stream fail.
  await fsp.mkdir(path.join(data, "cloud-upload-ready.jsonl.tmp"));
  const uncaught = [];
  const onUncaught = (error) => uncaught.push(error);
  process.on("uncaughtException", onUncaught);
  t.after(() => process.off("uncaughtException", onUncaught));
  const streams = [];
  const createWriteStream = fs.createWriteStream;
  t.mock.method(fs, "createWriteStream", (...args) => {
    const stream = createWriteStream.apply(fs, args);
    streams.push(stream);
    return stream;
  });
  await assert.rejects(store.exportCloudBundle(), /EISDIR|illegal operation/);
  assert.equal(streams.length, 1);
  if (!streams[0].closed) await once(streams[0], "close");
  assert.deepEqual(uncaught, []);
  assert.equal(fs.existsSync(path.join(data, "cloud-upload-ready.jsonl")), false);
});

const ROLLOUT = "rollout-2026-10-25T10-00-00-0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b.jsonl";
const codexMessage = (role, text) =>
  JSON.stringify({
    type: "response_item",
    timestamp: "2026-10-25T10:00:00Z",
    payload: { type: "message", role, content: [{ type: "input_text", text }] },
  });
const codexToolOutput = (bytes) =>
  JSON.stringify({
    type: "response_item",
    payload: { type: "function_call_output", output: "x".repeat(bytes) },
  });

async function codexRoots(t) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-codex-dedupe-"));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const sessions = path.join(root, "sessions", "2026", "10", "25");
  const archived = path.join(root, "archived_sessions");
  await fsp.mkdir(sessions, { recursive: true });
  await fsp.mkdir(archived);
  return {
    root,
    sessions,
    archived,
    options: {
      roots: [],
      trajectoryRoots: [
        ["codex", path.join(root, "sessions")],
        ["codex", archived],
      ],
    },
  };
}

test("a Codex rollout in both sessions and archived_sessions is indexed once", async (t) => {
  const { root, sessions, archived, options } = await codexRoots(t);
  const lines = [
    codexMessage("user", "Where is the LANTERN_FIXTURE stored?"),
    codexToolOutput(2000),
    codexMessage("assistant", "LANTERN_FIXTURE lives in the archive."),
  ];
  await fsp.writeFile(path.join(sessions, ROLLOUT), lines.slice(0, 2).join("\n") + "\n");
  await fsp.writeFile(path.join(archived, ROLLOUT), lines.join("\n") + "\n");
  const store = new MemoryStore(path.join(root, "data"));
  t.after(() => store.close());
  const first = await store.scan(options);
  assert.equal(first.aliases, 1);
  assert.equal(first.codex, 2, "the fuller copy is indexed, the other is an alias");
  const rows = store.db.prepare("SELECT DISTINCT path FROM docs WHERE source='codex'").all();
  assert.deepEqual(
    rows.map((row) => row.path),
    ["codex:0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"],
  );
  const hits = store.search("LANTERN_FIXTURE");
  assert.equal(hits.length, 2);
  assert.ok(hits.every((hit) => hit.path === path.join(archived, ROLLOUT)), "search shows the file");
  // Archiving removes the sessions copy; nothing is re-indexed.
  await fsp.rm(path.join(sessions, ROLLOUT));
  assert.equal((await store.scan(options)).codex, 0);
  assert.equal(store.stats().codex, 2);
});

test("an appended rollout resumes from its recorded offset instead of re-reading", async (t) => {
  const { root, sessions, options } = await codexRoots(t);
  const file = path.join(sessions, ROLLOUT);
  await fsp.writeFile(
    file,
    [codexMessage("user", "First question"), codexToolOutput(50000), ""].join("\n"),
  );
  const store = new MemoryStore(path.join(root, "data"));
  t.after(() => store.close());
  assert.equal((await store.scan(options)).codex, 1);
  const before = fs.statSync(file).size;
  await fsp.appendFile(file, codexMessage("assistant", "Appended RESUME_FIXTURE answer") + "\n");
  const reads = [];
  const read = fs.createReadStream;
  t.mock.method(fs, "createReadStream", (name, opts) => {
    reads.push(opts?.start ?? 0);
    return read(name, opts);
  });
  const second = await store.scan(options);
  assert.equal(second.codex, 1);
  assert.deepEqual(reads, [before], "only the appended bytes are read");
  const hit = store.search("RESUME_FIXTURE")[0];
  assert.equal(hit.part, 1, "turn numbering continues after the resumed offset");
  // A rewrite of earlier bytes fails the tail check and re-reads from the start.
  await fsp.writeFile(file, codexMessage("user", "Rewritten question") + "\n");
  reads.length = 0;
  await store.scan(options);
  assert.deepEqual(reads, [0]);
  assert.equal(store.stats().codex, 1, "turns the rewritten file no longer has are dropped");
});

test("the per-scan budget defers the rest of a large rollout to the next scan", async (t) => {
  const { root, sessions, options } = await codexRoots(t);
  const turns = Array.from({ length: 5 }, (_, i) =>
    codexMessage(i % 2 ? "assistant" : "user", `BUDGET_FIXTURE turn ${i}`),
  );
  await fsp.writeFile(path.join(sessions, ROLLOUT), turns.join("\n") + "\n");
  const store = new MemoryStore(path.join(root, "data"));
  t.after(() => store.close());
  store.trajectoryBudget = { bytes: Infinity, turns: 2 };
  const counts = [];
  for (let scan = 0; scan < 4; scan++) {
    const result = await store.scan(options);
    counts.push([result.codex, result.deferred]);
  }
  assert.deepEqual(counts, [
    [2, 1],
    [2, 1],
    [1, 0],
    [0, 0],
  ]);
  assert.equal(store.stats().codex, 5);
});

test("an unterminated last line is left for the next scan while it is being written", async (t) => {
  const { root, sessions, options } = await codexRoots(t);
  const file = path.join(sessions, ROLLOUT);
  const complete = codexMessage("user", "PARTIAL_FIXTURE complete line");
  const pending = codexMessage("assistant", "PARTIAL_FIXTURE finished line");
  await fsp.writeFile(file, `${complete}\n${pending.slice(0, 40)}`);
  const store = new MemoryStore(path.join(root, "data"));
  t.after(() => store.close());
  assert.equal((await store.scan(options)).codex, 1);
  await fsp.appendFile(file, `${pending.slice(40)}\n`);
  assert.equal((await store.scan(options)).codex, 1);
  assert.equal(store.search("PARTIAL_FIXTURE finished")[0].role, "assistant");
});

test("upgrading re-keys path-keyed Codex rows, drops the duplicate copy and keeps receipts", async (t) => {
  const { root, sessions, archived, options } = await codexRoots(t);
  const lines = [
    codexMessage("user", "UPGRADE_FIXTURE question"),
    codexMessage("assistant", "UPGRADE_FIXTURE answer"),
  ];
  for (const dir of [sessions, archived])
    await fsp.writeFile(path.join(dir, ROLLOUT), lines.join("\n") + "\n");
  const data = path.join(root, "data");
  let store = new MemoryStore(data);
  // Recreate the pre-DITTO-1460 state: both copies keyed by absolute path.
  store.db.exec("DELETE FROM settings WHERE key='trajectoryKeyVersion'");
  for (const dir of [sessions, archived]) {
    const file = path.join(dir, ROLLOUT);
    store.addDoc("codex", file, 0, "user", "old", "UPGRADE_FIXTURE question", null);
    store.addDoc("codex", file, 1, "assistant", "old", "UPGRADE_FIXTURE answer", null);
    store.markScanned("codex", file, fs.statSync(file));
  }
  const memories = [];
  const harness = { seedUser: async () => {}, saveMemory: async (memory) => memories.push(memory) };
  assert.equal(await store.syncHarness(harness), 2);
  const receipts = store.db.prepare("SELECT doc_id FROM harness_synced ORDER BY doc_id").all();
  store.close();
  store = new MemoryStore(data);
  t.after(() => store.close());
  assert.deepEqual(
    store.db
      .prepare("SELECT DISTINCT path FROM docs WHERE source='codex'")
      .all()
      .map((row) => row.path),
    ["codex:0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"],
  );
  const kept = store.db.prepare("SELECT doc_id FROM harness_synced").all();
  assert.equal(kept.length, 1, "the surviving copy keeps its receipt");
  assert.ok(receipts.some((row) => row.doc_id === kept[0].doc_id));
  assert.equal(await store.syncHarness(harness), 0, "no re-sync after the upgrade");
  const reads = [];
  const read = fs.createReadStream;
  t.mock.method(fs, "createReadStream", (name, opts) => {
    reads.push(name);
    return read(name, opts);
  });
  const result = await store.scan(options);
  assert.equal(result.codex, 0);
  assert.deepEqual(reads, [], "unchanged files keep their scan position");
  // Running the migration again (say, its marker was lost) must not discard them.
  store.db.exec("DELETE FROM settings WHERE key='trajectoryKeyVersion'");
  store.close();
  store = new MemoryStore(data);
  assert.equal((await store.scan(options)).codex, 0);
  assert.deepEqual(reads, [], "a repeated migration keeps scan positions");
});
