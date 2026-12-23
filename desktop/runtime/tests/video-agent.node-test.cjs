const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const {
  VideoAgentRunner,
  VideoAgentSettings,
  parseToolCalls,
  openAiTools,
  validateStoryboard,
} = require("../src/video-agent.cjs");
const { SimVideoWorld } = require("../../../scripts/video-studio/sim-world.cjs");

const STORYBOARD = {
  title: "Ledgerly: new invoice",
  repo: "acme/ledgerly",
  slug: "invoice-test",
  scenario: "default",
  manifest: {
    output: "invoice-test.mp4",
    tts: { provider: "kokoro" },
    vo: {
      s1: "This is the invoice list.",
      s2: "Choose New invoice to bill a client.",
    },
    music: { file: "audio/music.wav", gainDb: -20 },
    scenes: [
      { name: "s1", vo: "s1", voOffset: 0.3 },
      { name: "s2", vo: "s2", voOffset: 0.3 },
    ],
  },
  scenes: [
    { name: "s1", route: "/invoices", action: "Show the invoice list." },
    { name: "s2", action: "Click New invoice." },
  ],
  world: {
    routes: {
      "/invoices": [
        { role: "heading", name: "Invoices" },
        { role: "link", name: "New invoice" },
      ],
    },
  },
};

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "video-agent-test-"));

// A fake OpenAI-compatible endpoint. `reply(body, n)` returns a message, or
// {status} / {delayMs, message} / {raw}.
async function fakeModel(reply) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.method === "GET" && req.url.endsWith("/models")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "embeddinggemma" }, { id: "fake-local" }] }));
      return;
    }
    const parsed = JSON.parse(body);
    requests.push({ url: req.url, headers: req.headers, body: parsed });
    const out = await reply(parsed, requests.length);
    if (out.delayMs) await new Promise((r) => setTimeout(r, out.delayMs));
    if (res.destroyed) return;
    if (out.status) {
      res.writeHead(out.status);
      res.end("{}");
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      out.raw ??
        JSON.stringify({
          choices: [{ message: out.message ?? out }],
          usage: { prompt_tokens: 100, completion_tokens: 10 },
        }),
    );
  });
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}/v1`;
  return {
    base,
    requests,
    close: () => new Promise((r) => {
      server.closeAllConnections();
      server.close(r);
    }),
  };
}

let callSeq = 0;
const call = (name, args) => ({
  id: `c${++callSeq}`,
  type: "function",
  function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) },
});
const calls = (...list) => ({ role: "assistant", content: "", tool_calls: list });

// A competent model: snapshot, write both scenes with holds long enough,
// record, music, build, QA, finish.
const GOOD_SCRIPT = [
  () => calls(call("sim_snapshot", { route: "/invoices" })),
  () =>
    calls(
      call("scene_write", {
        scene: "s1",
        steps: [{ url: "/invoices" }, { scroll: { role: "heading", name: "Invoices" } }, { hold: 2500 }],
      }),
      call("scene_write", { scene: "s2", steps: [{ click: { role: "link", name: "New invoice" } }, { hold: 3500 }] }),
    ),
  () => calls(call("scene_record", {})),
  () => calls(call("music_render", {}), call("cut_build", {})),
  () => calls(call("cut_qa", {})),
  () => ({ role: "assistant", content: "Cut passes QA." }),
];

function scripted(script) {
  let i = 0;
  return () => (script[i] ? script[i++]() : { role: "assistant", content: "done" });
}

function runnerFor(world, { local, frontier, settings = {}, ...rest }) {
  const s = new VideoAgentSettings();
  s.set({ baseUrl: local?.base ?? "http://127.0.0.1:9/v1", model: "fake-local", ...settings });
  return new VideoAgentRunner({
    videoService: world,
    settings: s,
    frontierTarget: async () => {
      if (!frontier) throw new Error("no frontier");
      return { baseUrl: frontier.base, token: "router-token" };
    },
    jobWaitSec: 1,
    ...rest,
  });
}

test("drives the tool loop on a local model and logs the episode", async () => {
  const root = tmp();
  const world = new SimVideoWorld({ storyboard: STORYBOARD, root, jobs: true });
  const local = await fakeModel(scripted(GOOD_SCRIPT));
  try {
    const runner = runnerFor(world, { local });
    const result = await runner.run(STORYBOARD);
    const m = result.metrics;
    assert.equal(m.outcome, "finished", JSON.stringify(m.error));
    assert.equal(m.engine, "local");
    assert.equal(m.success, true);
    assert.equal(m.cutQaPass, true);
    assert.equal(m.allScenesCoverVo, true);
    assert.equal(m.locatorFailuresFinal, 0);
    assert.equal(m.lufsInRange, true);
    assert.equal(m.frontierEscalations, 0);
    assert.equal(m.fallback, null);
    assert.equal(m.turns, 6);
    assert.equal(m.toolCalls, 7);
    assert.deepEqual(
      m.actionCoversVo.map((row) => row.scene),
      ["s1", "s2"],
    );

    // Setup ran through the session first: simulator, manifest, narration.
    assert.deepEqual(
      world.calls
        .map((c) => c.name)
        .filter((name) => name !== "video_job_status")
        .slice(0, 3),
      ["video_sim_start", "video_manifest_update", "video_voice_render"],
    );
    // Jobs were polled to completion and project args were filled in.
    assert.ok(world.calls.some((c) => c.name === "video_job_status"));
    const record = world.calls.find((c) => c.name === "video_scene_record");
    assert.equal(record.args.slug, STORYBOARD.slug);
    assert.equal(record.args.repo, STORYBOARD.repo);
    assert.match(record.args.simId, /^sim_/);
    // The episode's simulator stops with it.
    assert.equal(world.calls.at(-1).name, "video_sim_stop");

    // Requests: persona, OpenAI tools, model, no auth header on loopback.
    const first = local.requests[0];
    assert.equal(first.body.model, "fake-local");
    assert.match(first.body.messages[0].content, /^You are Ditto Video/);
    assert.equal(first.body.tools.length, openAiTools().length);
    assert.equal(first.body.tools[0].type, "function");
    assert.ok(first.body.tools.some((t) => t.function.name === "ask_frontier"));
    assert.equal(first.headers.authorization, undefined);
    // The setup results are in the transcript the model reads.
    assert.ok(first.body.messages.some((msg) => msg.role === "tool" && msg.name === "voice_render"));

    // Metrics JSONL and transcript land in the work dir.
    const lines = fs
      .readFileSync(path.join(world.workDir, "agent-episodes.jsonl"), "utf8")
      .trim()
      .split("\n");
    assert.equal(lines.length, 1);
    assert.equal(JSON.parse(lines[0]).episodeId, result.episodeId);
    const transcript = JSON.parse(
      fs.readFileSync(path.join(world.workDir, "agent", `${result.episodeId}.json`), "utf8"),
    );
    assert.equal(transcript.messages.at(-1).content, "Cut passes QA.");
  } finally {
    await local.close();
  }
});

test("records short scenes and locator failures in the metrics", async () => {
  const world = new SimVideoWorld({ storyboard: STORYBOARD, root: tmp() });
  const local = await fakeModel(
    scripted([
      () =>
        calls(
          call("scene_write", { scene: "s1", steps: [{ url: "/invoices" }] }),
          call("scene_write", { scene: "s2", steps: [{ click: { role: "button", name: "Nope" } }] }),
        ),
      () => calls(call("scene_record", {})),
      () => ({ role: "assistant", content: "giving up" }),
    ]),
  );
  try {
    const m = (await runnerFor(world, { local, settings: { mode: "local" } }).run(STORYBOARD)).metrics;
    assert.equal(m.nudges, 2);
    assert.equal(m.outcome, "finished");
    assert.equal(m.success, false);
    assert.equal(m.cutQaPass, false);
    assert.equal(m.locatorFailuresFinal, 1);
    assert.equal(m.allScenesCoverVo, false);
    assert.equal(m.actionCoversVo[0].ok, false);
  } finally {
    await local.close();
  }
});

test("falls back to the frontier model when the local endpoint is unreachable", async () => {
  const world = new SimVideoWorld({ storyboard: STORYBOARD, root: tmp() });
  // Bound until the first request, which it refuses, so no other process
  // can take the port in between.
  const refuser = net.createServer((socket) => {
    socket.destroy();
    refuser.close();
  });
  await new Promise((resolve) => refuser.listen(0, "127.0.0.1", resolve));
  const port = refuser.address().port;
  const frontier = await fakeModel(scripted(GOOD_SCRIPT));
  try {
    const runner = runnerFor(world, { local: { base: `http://127.0.0.1:${port}/v1` }, frontier });
    const m = (await runner.run(STORYBOARD)).metrics;
    assert.equal(m.outcome, "finished", JSON.stringify(m.error));
    assert.equal(m.engine, "local→frontier");
    assert.equal(m.fallback.reason, "local_unreachable");
    assert.equal(m.success, true);
    assert.equal(m.localTurns, 0);
    assert.equal(m.frontierTurns, 6);
    const req = frontier.requests[0];
    assert.equal(req.headers.authorization, "Bearer router-token");
    assert.equal(req.body.model, "anthropic/claude-sonnet-5.5");
    assert.ok(req.body.tools.length > 0);
  } finally {
    await frontier.close();
  }
});

test("falls back when a local call misses the per-call timeout", async () => {
  const world = new SimVideoWorld({ storyboard: STORYBOARD, root: tmp() });
  const local = await fakeModel(() => ({ delayMs: 3000, message: { role: "assistant", content: "late" } }));
  const frontier = await fakeModel(scripted(GOOD_SCRIPT));
  try {
    const runner = runnerFor(world, { local, frontier, settings: { callTimeoutSec: 1 } });
    const m = (await runner.run(STORYBOARD)).metrics;
    assert.equal(m.fallback.reason, "local_timeout");
    assert.equal(m.success, true);
  } finally {
    await local.close();
    await frontier.close();
  }
});

test("falls back after N unparseable tool calls, and fails in local-only mode", async () => {
  const bad = () => calls(call("scene_write", "{not json"));
  for (const mode of ["auto", "local"]) {
    const world = new SimVideoWorld({ storyboard: STORYBOARD, root: tmp() });
    const local = await fakeModel(bad);
    const frontier = await fakeModel(scripted(GOOD_SCRIPT));
    try {
      const runner = runnerFor(world, { local, frontier, settings: { mode, maxParseFailures: 2 } });
      const m = (await runner.run(STORYBOARD)).metrics;
      assert.equal(m.parseFailures, 2);
      if (mode === "auto") {
        assert.equal(m.fallback.reason, "local_tool_parse");
        assert.equal(m.success, true);
        // The transcript the frontier model reads answers every call id.
        const msgs = frontier.requests[0].body.messages;
        const ids = msgs.flatMap((msg) => (msg.tool_calls || []).map((c) => c.id));
        for (const id of ids) assert.ok(msgs.some((msg) => msg.role === "tool" && msg.tool_call_id === id), id);
      } else {
        assert.equal(m.outcome, "failed");
        assert.equal(m.error.code, "video_agent_tool_parse");
        assert.equal(frontier.requests.length, 0);
      }
    } finally {
      await local.close();
      await frontier.close();
    }
  }
});

test("falls back when the local model repeats the same failing call", async () => {
  const world = new SimVideoWorld({ storyboard: STORYBOARD, root: tmp() });
  const local = await fakeModel(() => calls(call("cut_qa", {})));
  const frontier = await fakeModel(scripted(GOOD_SCRIPT));
  try {
    const m = (await runnerFor(world, { local, frontier }).run(STORYBOARD)).metrics;
    assert.equal(m.fallback.reason, "local_stuck");
    assert.equal(m.localTurns, 3);
    assert.equal(m.success, true);
  } finally {
    await local.close();
    await frontier.close();
  }
});

test("falls back when the local model does not converge within its turn budget", async () => {
  const world = new SimVideoWorld({ storyboard: STORYBOARD, root: tmp() });
  // Valid calls that never finish the cut.
  const local = await fakeModel(() => calls(call("sim_snapshot", { route: "/invoices" })));
  const frontier = await fakeModel(scripted(GOOD_SCRIPT));
  try {
    const m = (await runnerFor(world, { local, frontier, settings: { localTurnBudget: 4 } }).run(STORYBOARD)).metrics;
    assert.equal(m.fallback.reason, "local_no_progress");
    assert.equal(m.localTurns, 4);
    assert.equal(m.success, true);
  } finally {
    await local.close();
    await frontier.close();
  }
});

test("an unverified finish is sent back, then falls back in auto mode", async () => {
  const world = new SimVideoWorld({ storyboard: STORYBOARD, root: tmp() });
  // Claims success without ever building or running QA.
  const local = await fakeModel(() => ({ role: "assistant", content: "All done, QA passed." }));
  const frontier = await fakeModel(scripted(GOOD_SCRIPT));
  try {
    const result = await runnerFor(world, { local, frontier }).run(STORYBOARD);
    const m = result.metrics;
    assert.equal(m.fallback.reason, "local_unverified_finish");
    assert.equal(m.localTurns, 2);
    assert.equal(m.success, true);
    assert.ok(result.transcript.some((msg) => msg.role === "user" && /^Not done yet/.test(msg.content)));
  } finally {
    await local.close();
    await frontier.close();
  }
});

test("setup failures fail the episode without counting setup calls", async () => {
  const world = new SimVideoWorld({ storyboard: STORYBOARD, root: tmp() });
  const local = await fakeModel(scripted(GOOD_SCRIPT));
  const bad = { ...STORYBOARD, manifest: { ...STORYBOARD.manifest, output: "not-a-video" } };
  try {
    const m = (await runnerFor(world, { local }).run(bad)).metrics;
    assert.equal(m.outcome, "failed");
    assert.equal(m.error.code, "video_agent_setup");
    assert.equal(m.toolCalls, 0);
    assert.equal(local.requests.length, 0);
  } finally {
    await local.close();
  }
});

test("cancelling during model discovery is not a fallback", async () => {
  const world = new SimVideoWorld({ storyboard: STORYBOARD, root: tmp() });
  let runner;
  // /models never answers; the request itself cancels the episode.
  const server = http.createServer(() => {
    runner.cancelAll("user");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    runner = runnerFor(world, {
      local: { base: `http://127.0.0.1:${server.address().port}/v1` },
      settings: { model: "" },
    });
    const m = (await runner.run(STORYBOARD)).metrics;
    assert.equal(m.outcome, "cancelled");
    assert.equal(m.fallback, null);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("sim world rejects bad patch indexes and traversal scene names", async () => {
  const { applyPatch } = require("../../../scripts/video-studio/sim-world.cjs");
  const doc = { scenes: [{ name: "a" }, { name: "b" }] };
  for (const path of ["/scenes/foo", "/scenes/-1", "/scenes/1.5", "/scenes/2"])
    assert.throws(() => applyPatch(doc, [{ op: "remove", path }]), /does not exist/, path);
  assert.throws(() => applyPatch(doc, [{ op: "add", path: "/scenes/3", value: {} }]), /does not exist/);
  assert.equal(applyPatch(doc, [{ op: "add", path: "/scenes/2", value: { name: "c" } }]).scenes.length, 3);
  assert.deepEqual(applyPatch(doc, [{ op: "remove", path: "/scenes/1" }]).scenes, [{ name: "a" }]);

  const world = new SimVideoWorld({ storyboard: STORYBOARD, root: tmp() });
  const session = world.createSession();
  const sim = await session.call("video_sim_start", { repo: STORYBOARD.repo });
  const traversal = await session.call("video_scene_record", {
    slug: STORYBOARD.slug,
    simId: sim.structuredContent.simId,
    scenes: ["../../escape"],
  });
  assert.equal(traversal.structuredContent.code, "video_invalid_arguments");
});

test("ask_frontier escalates to Ditto Router without tools and is counted", async () => {
  const world = new SimVideoWorld({ storyboard: STORYBOARD, root: tmp() });
  const local = await fakeModel(
    scripted([
      () => calls(call("ask_frontier", { task: "copy", context: "Write the X post for this cut." })),
      ...GOOD_SCRIPT,
    ]),
  );
  const frontier = await fakeModel(() => ({ role: "assistant", content: "Invoices in two clicks." }));
  try {
    const result = await runnerFor(world, { local, frontier }).run(STORYBOARD);
    const m = result.metrics;
    assert.equal(m.frontierEscalations, 1);
    assert.deepEqual(m.escalationsByTask, { copy: 1 });
    assert.equal(m.engine, "local");
    assert.equal(m.success, true);
    assert.equal(frontier.requests.length, 1);
    assert.equal(frontier.requests[0].body.tools, undefined);
    const answer = result.transcript.find((msg) => msg.role === "tool" && msg.name === "ask_frontier");
    assert.match(answer.content, /Invoices in two clicks/);
  } finally {
    await local.close();
    await frontier.close();
  }
});

test("recovers tool calls written as text and JSON-string arguments", () => {
  const tagged = parseToolCalls({
    content: '<tool_call>{"name": "cut_qa", "arguments": {}}</tool_call>',
  });
  assert.equal(tagged.calls.length, 1);
  assert.equal(tagged.calls[0].recovered, true);
  const bare = parseToolCalls({ content: '{"name": "sim_snapshot", "arguments": "{\\"route\\": \\"/\\"}"}' });
  assert.deepEqual(bare.calls[0].args, { route: "/" });
  const unknown = parseToolCalls({ tool_calls: [call("rm_rf", {})] });
  assert.equal(unknown.failures.length, 1);
  assert.equal(parseToolCalls({ content: "All done." }).calls.length, 0);
});

test("a local STOP ends the episode without another model call", async () => {
  const world = new SimVideoWorld({ storyboard: STORYBOARD, root: tmp() });
  const local = await fakeModel((_body, n) => {
    if (n === 1) world.stop();
    return calls(call("sim_snapshot", { route: "/invoices" }));
  });
  try {
    const m = (await runnerFor(world, { local }).run(STORYBOARD)).metrics;
    assert.equal(m.outcome, "stopped");
    assert.equal(m.error.code, "local_stopped");
    assert.equal(local.requests.length, 1);
  } finally {
    await local.close();
  }
});

test("cancel aborts a running episode and only one runs at a time", async () => {
  const world = new SimVideoWorld({ storyboard: STORYBOARD, root: tmp() });
  let arrived;
  const modelCalled = new Promise((resolve) => {
    arrived = resolve;
  });
  const local = await fakeModel(() => {
    arrived();
    return { delayMs: 2000, message: { role: "assistant", content: "x" } };
  });
  try {
    const runner = runnerFor(world, { local });
    const view = runner.start(STORYBOARD);
    assert.equal(view.state, "running");
    assert.throws(() => runner.start(STORYBOARD), { code: "video_agent_busy" });
    await modelCalled;
    assert.equal(runner.cancel(view.episodeId, "user"), true);
    const episode = runner.episodes.get(view.episodeId);
    const result = await episode.promise;
    assert.equal(result.state, "cancelled");
  } finally {
    await local.close();
  }
});

test("settings: loopback-only endpoint, persisted, defaults to Ollama", () => {
  const dir = tmp();
  const settings = new VideoAgentSettings({ userDataDir: dir });
  assert.equal(settings.get().baseUrl, "http://127.0.0.1:11434/v1");
  assert.equal(settings.get().mode, "auto");
  assert.throws(() => settings.set({ baseUrl: "https://example.com/v1" }), { code: "video_agent_invalid_settings" });
  assert.throws(() => settings.set({ baseUrl: "http://10.0.0.2:8000/v1" }), { code: "video_agent_invalid_settings" });
  assert.throws(() => settings.set({ mode: "cloud" }), { code: "video_agent_invalid_settings" });
  settings.set({ baseUrl: "http://localhost:8080/v1/", model: "mlx-community/gemma-4-12b", mode: "local" });
  const again = new VideoAgentSettings({ userDataDir: dir });
  assert.equal(again.get().baseUrl, "http://localhost:8080/v1");
  assert.equal(again.get().model, "mlx-community/gemma-4-12b");
  assert.equal(again.get().mode, "local");
});

test("validates the storyboard", () => {
  assert.doesNotThrow(() => validateStoryboard(STORYBOARD));
  assert.throws(() => validateStoryboard({ ...STORYBOARD, repo: "../etc" }), { code: "video_agent_invalid_storyboard" });
  assert.throws(() => validateStoryboard({ ...STORYBOARD, slug: "Bad Slug" }), { code: "video_agent_invalid_storyboard" });
  assert.throws(() => validateStoryboard({ ...STORYBOARD, scenes: [] }), { code: "video_agent_invalid_storyboard" });
  assert.throws(() => validateStoryboard({ ...STORYBOARD, manifest: { output: "x.mp4" } }), {
    code: "video_agent_invalid_storyboard",
  });
});

test("an unconfigured model resolves to the endpoint's first chat model", async () => {
  const world = new SimVideoWorld({ storyboard: STORYBOARD, root: tmp() });
  const local = await fakeModel(scripted(GOOD_SCRIPT));
  try {
    const runner = runnerFor(world, { local, settings: { model: "" } });
    const m = (await runner.run(STORYBOARD)).metrics;
    assert.equal(local.requests[0].body.model, "fake-local");
    assert.equal(m.localModel, "fake-local");
  } finally {
    await local.close();
  }
});
