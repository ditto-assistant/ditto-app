// Regression tests for the DITTO-3585 review follow-ups to the Video Studio
// service, its engine adapter and the relay host's token refresh.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { execFileSync } = require("node:child_process");
const { VideoService, VideoStudioSettings } = require("../src/video-service.cjs");
const { ToolRunError, createVideoEngine, engineError, runProcess } = require("../src/video-engine.cjs");
const { createComputerRelayHost } = require("../computer-relay-host.cjs");

const OLD_TOKEN = "synthetic-ditto-id-token-old-0123456789";
const NEW_TOKEN = "synthetic-ditto-id-token-new-9876543210";
const API = "https://api.heyditto.ai";
const REPO = "example-org/demo-app";

function tmp(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "video-fixes-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function git(cwd, ...args) {
  return execFileSync("git", ["-C", cwd, ...args], {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.com",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.com",
    },
  }).toString();
}

function makeRepo(root, config = '[simulator]\nserve = "bun run serve"\n', files = {}) {
  const dir = path.join(root, "checkout");
  fs.mkdirSync(dir);
  git(dir, "init", "-q");
  git(dir, "remote", "add", "origin", "https://github.com/example-org/demo-app.git");
  fs.mkdirSync(path.join(dir, ".ditto"));
  fs.writeFileSync(path.join(dir, ".ditto", "config.toml"), config);
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), body);
  }
  git(dir, "add", ".ditto/config.toml");
  git(dir, "commit", "-qm", "config");
  return dir;
}

function deferred() {
  let resolve;
  const promise = new Promise((res) => (resolve = res));
  return { promise, resolve };
}

// The engine's delivery stages as the real CLI reports them: files in
// <work>/out named after the cut.
const DELIVERY_STAGES = {
  thumbnail: async ({ work }) => {
    const out = path.join(work, "out");
    fs.mkdirSync(out, { recursive: true });
    const landscape = path.join(out, "launch-thumb.jpg");
    const portrait = path.join(out, "launch-thumb-9x16.jpg");
    fs.writeFileSync(landscape, "jpeg-16x9");
    fs.writeFileSync(portrait, "jpeg-9x16");
    return { t: 1, scene: "s1", landscape, portrait };
  },
  reframe: async ({ work, aspect }) => {
    const tag = aspect === "9:16" ? "9x16" : "1x1";
    const out = path.join(work, "out");
    const mp4 = path.join(out, `launch-${tag}.mp4`);
    const srt = path.join(out, `launch-${tag}.srt`);
    fs.writeFileSync(mp4, `mp4-${tag}`);
    fs.writeFileSync(srt, "1\n00:00:00,000 --> 00:00:01,000\nHi\n");
    return { aspect, mp4, srt, width: 1080, height: 1920, durationSec: 1, moves: 2, warnings: [] };
  },
};

function fakeEngine(handlers = {}) {
  handlers = { ...DELIVERY_STAGES, ...handlers };
  const calls = [];
  return {
    calls,
    missing: () => null,
    engine: (op, options, ctx = {}) => {
      calls.push({ op, options, ctx });
      return handlers[op] ? handlers[op](options, ctx) : Promise.resolve({});
    },
    omnisynthRender: async () => ({ output: { lufs: -16, durationSec: 2 } }),
    shrinkJpeg:
      handlers.shrinkJpeg ||
      (async (_input, output) => {
        fs.writeFileSync(output, "small");
        return output;
      }),
  };
}

function fakeChild() {
  const child = new EventEmitter();
  child.pid = 424242;
  child.exitCode = null;
  child.kill = () => {};
  return child;
}

async function service(t, options = {}) {
  const root = tmp(t);
  const repo = makeRepo(root, options.config, options.files);
  const settings = new VideoStudioSettings({ userDataDir: path.join(root, "userData") });
  settings.setEnabled(true);
  await settings.addRepo(repo);
  const svc = new VideoService({
    settings,
    workRoot: path.join(root, "studio"),
    engine: options.engine || fakeEngine(),
    inlineWaitMs: options.inlineWaitMs ?? 20,
    spawnImpl: options.spawnImpl || (() => fakeChild()),
    killImpl: () => {},
    fetchImpl: options.fetchImpl || (async () => ({ ok: true, status: 200 })),
    simReadyMs: options.simReadyMs,
    quickCallMs: options.quickCallMs,
    uploadTimeoutMs: options.uploadTimeoutMs,
    maxRunningJobs: options.maxRunningJobs,
    allocatePortImpl: options.allocatePortImpl,
  });
  t.after(() => svc.close());
  return { svc, repo, root };
}

const structured = (result) => result.structuredContent;

// A video project whose narration uses the billed ditto TTS provider.
function dittoVoice(svc, slug = "launch") {
  const dir = path.join(svc.settings.resolveRepo("example-org/demo-app"), ".ditto", "videos", slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "video.json"), JSON.stringify({ tts: { provider: "ditto", voiceId: "v" } }));
}

async function settle(svc, result) {
  const s = structured(result);
  if (s.state !== "running") return s;
  return structured(await svc.call("video_job_status", { jobId: s.jobId, waitSec: 10 }));
}

function seedCut(svc, slug = "launch") {
  const dir = path.join(svc.workRoot, "example-org", "demo-app", slug, "out");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${slug}.mp4`), "mp4");
  fs.writeFileSync(path.join(dir, `${slug}.srt`), "1\n00:00:00,000 --> 00:00:01,000\nHi\n");
}

async function startSim(svc) {
  const sim = structured(await svc.call("video_sim_start", { repo: REPO }));
  assert.match(sim.simId, /^sim_/);
  return sim.simId;
}

// ---- token freshness --------------------------------------------------------

test("voice and delivery fetch a fresh token before each cloud call", async (t) => {
  const engine = fakeEngine({ voice: async () => ({ lines: [] }) });
  const auths = [];
  const fetchImpl = async (_url, init) => {
    auths.push(init.headers.Authorization);
    const body = JSON.parse(init.body);
    return { ok: true, status: 201, json: async () => ({ id: `art-${body.path}` }) };
  };
  const { svc } = await service(t, { engine, fetchImpl });
  // The relay linked an hour ago; its token has since expired.
  svc.setCredentials({ token: OLD_TOKEN, apiBase: API });
  let refreshes = 0;
  svc.setCredentialRefresher(async () => {
    refreshes += 1;
    return { token: NEW_TOKEN, apiBase: API };
  });

  dittoVoice(svc);
  assert.equal((await settle(svc, await svc.call("video_voice_render", { slug: "launch" }))).state, "succeeded");
  const voice = engine.calls.find((c) => c.op === "voice");
  assert.equal(voice.ctx.extraEnv.DITTO_TOKEN, NEW_TOKEN);
  assert.deepEqual(voice.ctx.secrets, [NEW_TOKEN]);

  seedCut(svc);
  assert.equal(
    (await settle(svc, await svc.call("video_deliver", { slug: "launch", title: "Launch", thumbnail: false }))).state,
    "succeeded",
  );
  assert.deepEqual(auths, [`Bearer ${NEW_TOKEN}`, `Bearer ${NEW_TOKEN}`]);
  assert.equal(refreshes, 3); // voice, MP4 upload, SRT upload
});

test("a failed token refresh keeps the last token; another API's token is ignored", async (t) => {
  const engine = fakeEngine({ voice: async () => ({ lines: [] }) });
  const { svc } = await service(t, { engine });
  svc.setCredentials({ token: OLD_TOKEN, apiBase: API });
  svc.setCredentialRefresher(async () => {
    throw new Error("renderer gone");
  });
  dittoVoice(svc);
  await settle(svc, await svc.call("video_voice_render", { slug: "launch" }));
  assert.equal(engine.calls.at(-1).ctx.extraEnv.DITTO_TOKEN, OLD_TOKEN);
  svc.setCredentialRefresher(async () => ({ token: NEW_TOKEN, apiBase: "https://elsewhere.example" }));
  assert.deepEqual(await svc.freshCredentials(), { token: OLD_TOKEN, apiBase: API });
  svc.setCredentials(null);
  await assert.rejects(svc.freshCredentials(), { code: "video_auth_required" });
});

test("the relay host asks the renderer for a token and accepts only the same account", async (t) => {
  const events = [];
  const video = {
    enabled: true,
    credentials: null,
    refresher: null,
    setCredentials(creds) {
      video.credentials = creds;
    },
    setCredentialRefresher(fn) {
      video.refresher = fn;
    },
    cancelAll() {},
  };
  const host = createComputerRelayHost({
    userDataDir: os.tmpdir(),
    allowLocal: true,
    getComputerService: () => ({ enabled: false }),
    getVideoService: () => video,
    emit: (value) => events.push(value),
    getDeviceIdentity: () => ({ deviceId: "device-1", hostId: "", hasKey: true }),
  });
  t.after(() => host.close());
  const apiBase = "http://127.0.0.1:9";
  await host.handle("link", "uid-1", OLD_TOKEN, apiBase);
  assert.equal(typeof video.refresher, "function");

  const pending = video.refresher();
  const request = events.find((e) => e?.type === "token-request");
  assert.match(request.requestId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(await host.handle("token", "not-a-request", "uid-1", NEW_TOKEN, apiBase), {
    ok: false,
    code: "unknown-request",
  });
  assert.deepEqual(await host.handle("token", request.requestId, "uid-1", NEW_TOKEN, apiBase), { ok: true });
  assert.deepEqual(await pending, { token: NEW_TOKEN, apiBase });
  assert.deepEqual(video.credentials, { token: NEW_TOKEN, apiBase });

  const second = video.refresher();
  const next = events.filter((e) => e?.type === "token-request").at(-1);
  assert.deepEqual(await host.handle("token", next.requestId, "uid-2", "x".repeat(30), apiBase), {
    ok: false,
    code: "token-mismatch",
  });
  assert.equal(await second, null);
  assert.equal(video.credentials.token, NEW_TOKEN);

  // Signing out drops a request still waiting for the renderer.
  const third = video.refresher();
  await host.handle("unlink");
  assert.equal(await third, null);
});

test("with no renderer to answer, a token request settles at once", async (t) => {
  const video = {
    enabled: true,
    refresher: null,
    setCredentials() {},
    setCredentialRefresher(fn) {
      video.refresher = fn;
    },
    cancelAll() {},
  };
  let renderers = 0;
  const host = createComputerRelayHost({
    userDataDir: os.tmpdir(),
    allowLocal: true,
    getComputerService: () => ({ enabled: false }),
    getVideoService: () => video,
    emit: () => renderers,
    getDeviceIdentity: () => ({ deviceId: "device-1", hostId: "", hasKey: true }),
  });
  t.after(() => host.close());
  await host.handle("link", "uid-1", OLD_TOKEN, "http://127.0.0.1:9");
  const started = Date.now();
  assert.equal(await video.refresher(), null);
  assert.ok(Date.now() - started < 1000, "settled without the 10 s wait");

  // A request that reached a renderer still waits for its answer.
  renderers = 1;
  let settled = false;
  const waiting = video.refresher().then((value) => {
    settled = true;
    return value;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  await host.handle("unlink");
  assert.equal(await waiting, null);
});

// ---- engine adapter ---------------------------------------------------------

function processChild(stdoutChunks, code = 0) {
  const child = fakeChild();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  setImmediate(() => {
    for (const chunk of stdoutChunks) child.stdout.write(chunk);
    child.stdout.end();
    child.stderr.end();
    setImmediate(() => child.emit("close", code));
  });
  return child;
}

test("an ok envelope without an object result is an error", async () => {
  for (const result of [undefined, null, "x", [1]]) {
    const out = JSON.stringify({ ok: true, command: "qa", result });
    await assert.rejects(
      runProcess("/bin/video-engine", [], { envelope: true, spawnImpl: () => processChild([out]) }),
      { code: "video_tool_failed", message: "video-engine returned no result." },
    );
  }
});

test("UTF-8 split across stdout chunks survives", async () => {
  const bytes = Buffer.from(JSON.stringify({ ok: true, result: { text: "café ✓" } }));
  const cut = bytes.indexOf(Buffer.from("é")) + 1; // inside the two-byte é
  const result = await runProcess("/bin/video-engine", [], {
    envelope: true,
    spawnImpl: () => processChild([bytes.subarray(0, cut), bytes.subarray(cut)]),
  });
  assert.equal(result.text, "café ✓");
});

test("the install hint survives a long engine message", () => {
  const error = engineError(
    {
      code: "video_dependency_missing",
      message: `${"x".repeat(2500)}\nChromium is missing; install it with: bunx playwright install chromium`,
    },
    [],
  );
  assert.equal(error.install, "bunx playwright install chromium");
  assert.equal(error.message.length, 2000);
});

test("every engine child runs confined", async () => {
  const envs = [];
  const engine = createVideoEngine({
    whichImpl: (bin) => `/usr/local/bin/${bin}`,
    chromiumCheck: () => true,
    spawnImpl: (_bin, _args, options) => {
      envs.push(options.env);
      return processChild([JSON.stringify({ ok: true, result: {} })]);
    },
    env: { PATH: "/usr/bin", HOME: os.homedir() },
  });
  await engine.engine("qa", { project: os.tmpdir(), work: os.tmpdir() });
  assert.equal(envs[0].VIDEO_ENGINE_CONFINE, "1");
});

// ---- service ----------------------------------------------------------------

test("quick engine calls stop on cancelAll and time out", async (t) => {
  const started = deferred();
  const engine = fakeEngine({
    qa: (_options, ctx) =>
      new Promise((_resolve, reject) => {
        started.resolve(ctx.signal);
        ctx.signal.addEventListener("abort", () =>
          reject(new ToolRunError("video_job_cancelled", "cancelled")),
        );
      }),
  });
  const { svc } = await service(t, { engine, quickCallMs: 60_000 });
  const call = svc.call("video_cut_qa", { slug: "launch" });
  const signal = await started.promise;
  svc.cancelAll("local_stop");
  assert.equal(signal.aborted, true);
  assert.equal(structured(await call).code, "video_job_cancelled");

  const slow = await service(t, {
    engine: fakeEngine({
      qa: (_options, ctx) =>
        new Promise((_resolve, reject) =>
          ctx.signal.addEventListener("abort", () =>
            reject(new ToolRunError("video_job_cancelled", "cancelled")),
          ),
        ),
    }),
    quickCallMs: 30,
  });
  assert.equal(structured(await slow.svc.call("video_cut_qa", { slug: "launch" })).code, "video_tool_timeout");
});

test("the resized snapshot is removed after it is returned", async (t) => {
  const engine = fakeEngine({
    simSnapshot: async (options) => {
      fs.writeFileSync(options.out, Buffer.alloc(1024 * 1024 + 1));
      return { screenshot: options.out, a11yTree: "tree" };
    },
  });
  const { svc } = await service(t, { engine });
  const simId = await startSim(svc);
  const result = await svc.call("video_sim_snapshot", { simId });
  assert.equal(result.content[1].type, "image");
  const simDir = path.join(svc.workRoot, "example-org", "demo-app", "_sim");
  assert.deepEqual(
    fs.readdirSync(simDir).filter((f) => f.endsWith(".jpg")),
    [],
  );
});

test("stopping a simulator cancels its engine calls and removes a late journal", async (t) => {
  const started = deferred();
  const finished = deferred();
  const engine = fakeEngine({
    simControl: (options, ctx) =>
      new Promise((_resolve, reject) => {
        started.resolve();
        ctx.signal.addEventListener("abort", () => {
          // A slow engine writes the journal after the simulator stopped.
          fs.writeFileSync(options.journal, '{"op":"clock","args":{}}\n');
          reject(new ToolRunError("video_job_cancelled", "cancelled"));
          finished.resolve(options.journal);
        });
      }),
  });
  const { svc } = await service(t, { engine });
  const simId = await startSim(svc);
  const call = svc.call("video_sim_control", { simId, op: "clock", args: {} });
  await started.promise;
  await svc.call("video_sim_stop", { simId });
  const journal = await finished.promise;
  assert.equal(structured(await call).code, "video_job_cancelled");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fs.existsSync(journal), false);
});

test("scene recording reports each scene's locator failures", async (t) => {
  const engine = fakeEngine({
    record: async () => ({
      events: 2,
      durationSec: 4,
      scenes: [
        { name: "intro", locatorFailures: [{ step: 3, target: "Save" }] },
        { name: "outro", locatorFailures: [] },
      ],
    }),
  });
  const { svc } = await service(t, { engine });
  const simId = await startSim(svc);
  const done = await settle(svc, await svc.call("video_scene_record", { slug: "launch", simId }));
  assert.deepEqual(done.locatorFailures ?? done.result.locatorFailures, [{ scene: "intro", step: 3, target: "Save" }]);
});

test("a simulator that answers with an error is not ready", async (t) => {
  const { svc } = await service(t, {
    fetchImpl: async () => ({ ok: false, status: 404 }),
    simReadyMs: 50,
  });
  const result = await svc.call("video_sim_start", { repo: REPO });
  assert.equal((await settle(svc, result)).error?.code ?? structured(result).code, "video_sim_serve_failed");
});

test("a simulator that exits right after it answered is reported, not restarted", async (t) => {
  let serves = 0;
  let child;
  const spawnImpl = () => {
    serves += 1;
    child = fakeChild();
    return child;
  };
  const fetchImpl = async () => {
    child.emit("close", 0);
    return { ok: true, status: 200 };
  };
  const { svc } = await service(t, { spawnImpl, fetchImpl });
  const result = await svc.call("video_sim_start", { repo: REPO });
  assert.equal(structured(result).code, "video_sim_serve_failed");
  assert.equal(serves, 1);
});

test("running jobs are bounded", async (t) => {
  const gate = deferred();
  const engine = fakeEngine({ build: () => gate.promise.then(() => ({})) });
  const { svc } = await service(t, { engine, maxRunningJobs: 1 });
  assert.equal(structured(await svc.call("video_cut_build", { slug: "launch" })).state, "running");
  const busy = await svc.call("video_cut_build", { slug: "launch", audioOnly: true });
  assert.equal(structured(busy).code, "video_job_busy");
  gate.resolve();
});

test("cancelling a delivery aborts its upload; a stalled upload times out", async (t) => {
  const seen = deferred();
  const fetchImpl = (_url, init) =>
    new Promise((_resolve, reject) => {
      seen.resolve(init.signal);
      init.signal.addEventListener("abort", () => reject(new Error("aborted")));
    });
  const { svc } = await service(t, { fetchImpl, uploadTimeoutMs: 60_000 });
  seedCut(svc);
  svc.setCredentials({ token: OLD_TOKEN, apiBase: API });
  const first = structured(await svc.call("video_deliver", { slug: "launch", title: "Launch" }));
  const signal = await seen.promise;
  svc.cancelAll("local_stop");
  assert.equal(signal.aborted, true);
  const view = structured(await svc.call("video_job_status", { jobId: first.jobId }));
  assert.equal(view.state, "cancelled");

  const stalled = await service(t, {
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted")))),
    uploadTimeoutMs: 30,
  });
  seedCut(stalled.svc);
  stalled.svc.setCredentials({ token: OLD_TOKEN, apiBase: API });
  const timedOut = await settle(stalled.svc, await stalled.svc.call("video_deliver", { slug: "launch", title: "Launch" }));
  assert.equal(timedOut.error.code, "video_deliver_failed");
  assert.match(timedOut.error.message, /timed out/);
});

test("retrying a delivery whose SRT failed reuses the uploaded MP4", async (t) => {
  let srtFails = true;
  const uploads = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    uploads.push(body.path);
    if (!body.path.endsWith(".mp4") && srtFails) return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, status: 201, json: async () => ({ id: `art-${uploads.length}` }) };
  };
  const { svc } = await service(t, { fetchImpl });
  seedCut(svc);
  svc.setCredentials({ token: OLD_TOKEN, apiBase: API });
  const args = { slug: "launch", title: "Launch", thumbnail: false };
  const failed = await settle(svc, await svc.call("video_deliver", args));
  assert.equal(failed.state, "failed");
  srtFails = false;
  const done = await settle(svc, await svc.call("video_deliver", args));
  assert.equal(done.state, "succeeded");
  assert.deepEqual(uploads, ["videos/launch/launch.mp4", "videos/launch/launch.srt", "videos/launch/launch.srt"]);
  assert.equal(done.mp4ArtifactId ?? done.result.mp4ArtifactId, "art-1");
});

test("music.strudel and other project inputs may not be symlinks", async (t) => {
  const { svc, repo, root } = await service(t);
  const project = path.join(repo, ".ditto", "videos", "launch");
  fs.mkdirSync(project, { recursive: true });
  const victim = path.join(root, "victim.txt");
  fs.writeFileSync(victim, "keep");
  fs.symlinkSync(victim, path.join(project, "music.strudel"));
  const refused = await svc.call("video_music_render", { slug: "launch", strudel: "s('bd')" });
  assert.equal(structured(refused).code, "video_path_refused");
  assert.equal(fs.readFileSync(victim, "utf8"), "keep");

  fs.rmSync(path.join(project, "music.strudel"));
  fs.symlinkSync(victim, path.join(project, "video.json"));
  const manifest = await svc.call("video_manifest_update", {
    slug: "launch",
    jsonPatch: [{ op: "add", path: "/output", value: "x.mp4" }],
  });
  assert.equal(structured(manifest).code, "video_path_refused");

  fs.rmSync(path.join(project, "video.json"));
  await settle(svc, await svc.call("video_music_render", { slug: "launch", strudel: "s('bd')" }));
  assert.equal(fs.readFileSync(path.join(project, "music.strudel"), "utf8"), "s('bd')");
  assert.deepEqual(
    fs.readdirSync(project).filter((f) => f.endsWith(".tmp")),
    [],
  );
});

// ---- #4814 review follow-ups (DITTO-3594) -----------------------------------

test("a recording cancelled before its run callback starts never records", async (t) => {
  const engine = fakeEngine({ record: async () => ({ events: 1, durationSec: 1 }) });
  const { svc } = await service(t, { engine });
  const simId = await startSim(svc);
  // Deliver the cancel before the callback runs: the signal it receives is
  // already aborted, so its abort listener never fires.
  const startJob = svc.startJob.bind(svc);
  svc.startJob = (tool, scope, keyMaterial, run) =>
    startJob(tool, scope, keyMaterial, (ctx) => {
      const early = new AbortController();
      early.abort("Cancelled: stop.");
      return run({ ...ctx, signal: early.signal });
    });
  const done = await settle(svc, await svc.call("video_scene_record", { slug: "launch", simId }));
  assert.equal(done.error?.code ?? done.code, "video_job_cancelled");
  assert.deepEqual(
    engine.calls.filter((c) => c.op === "record"),
    [],
  );
});

const PORT_CONFIG = [
  "[simulator]",
  'build = "pnpm --filter @demo/web sim:build --port {port}"',
  'serve = "pnpm --filter @demo/web sim:start --port {port}"',
  'ready = "/__ditto_sim/health"',
  "",
].join("\n");

function recordingSpawn() {
  const commands = [];
  const spawnImpl = (_sh, argv) => {
    commands.push(argv[1]);
    const child = fakeChild();
    // A build command exits cleanly; serve keeps running.
    if (commands.length === 1 && argv[1].includes("sim:build")) setImmediate(() => child.emit("close", 0));
    return child;
  };
  return { commands, spawnImpl };
}

test("a {port} simulator serves on an allocated port and is ready at its ready path", async (t) => {
  const { commands, spawnImpl } = recordingSpawn();
  const probes = [];
  const fetchImpl = async (url) => {
    probes.push(url);
    return url.endsWith("/__ditto_sim/health") ? { ok: true, status: 200 } : { ok: false, status: 404 };
  };
  const { svc } = await service(t, {
    config: PORT_CONFIG,
    files: { "pnpm-lock.yaml": "lockfileVersion: 9\n", "node_modules/.keep": "" },
    spawnImpl,
    fetchImpl,
    allocatePortImpl: async () => 43123,
  });
  const sim = structured(await svc.call("video_sim_start", { repo: REPO, scenario: "empty" }));
  assert.match(sim.simId, /^sim_/);
  assert.deepEqual(commands, [
    "pnpm --filter @demo/web sim:build --port 43123",
    "pnpm --filter @demo/web sim:start --port 43123",
  ]);
  assert.equal(sim.url, "http://127.0.0.1:43123/?scenario=empty");
  assert.deepEqual(probes, ["http://127.0.0.1:43123/__ditto_sim/health"]);
  assert.equal(svc.sims.get(sim.simId).baseUrl, "http://127.0.0.1:43123");
});

test("the default free-port allocator returns a bindable loopback port", async (t) => {
  const { commands, spawnImpl } = recordingSpawn();
  const { svc } = await service(t, {
    config: '[simulator]\nserve = "serve --port {port}"\n',
    spawnImpl,
  });
  const sim = structured(await svc.call("video_sim_start", { repo: REPO }));
  const port = Number(new URL(sim.url).port);
  assert.ok(port > 0 && port < 65536);
  assert.equal(commands[0], `serve --port ${port}`);
});

test("a route-only simulator is not ready until its ready path answers 2xx", async (t) => {
  // The root 404s and the ready path 503s: not ready, and the error names the path.
  const { svc } = await service(t, {
    config: '[simulator]\nserve = "serve --port {port}"\nready = "/dashboard"\n',
    fetchImpl: async (url) => (url.endsWith("/dashboard") ? { ok: false, status: 503 } : { ok: false, status: 404 }),
    allocatePortImpl: async () => 43124,
    simReadyMs: 50,
  });
  const result = await svc.call("video_sim_start", { repo: REPO });
  const outcome = await settle(svc, result);
  const error = outcome.error ?? structured(result);
  assert.equal(error.code, "video_sim_serve_failed");
  assert.match(error.message, /\/dashboard/);
});

test("an explicit url without {port} is still used, with the default ready path", async (t) => {
  const probes = [];
  const { svc } = await service(t, {
    config: '[simulator]\nserve = "bun run serve"\nurl = "http://localhost:4100"\n',
    fetchImpl: async (url) => {
      probes.push(url);
      return { ok: true, status: 200 };
    },
    allocatePortImpl: async () => assert.fail("no port is allocated without {port}"),
  });
  const sim = structured(await svc.call("video_sim_start", { repo: REPO }));
  assert.equal(sim.url, "http://localhost:4100/");
  assert.deepEqual(probes, ["http://localhost:4100/"]);
});

test("a ready value that is not a path is rejected", async (t) => {
  for (const ready of ["https://example.com/health", "//example.com/x", "health", "/a b"]) {
    const { svc } = await service(t, {
      config: `[simulator]\nserve = "serve --port {port}"\nready = "${ready}"\n`,
    });
    assert.equal(structured(await svc.call("video_sim_start", { repo: REPO })).code, "video_sim_config_invalid", ready);
  }
});

test("a lockfile without node_modules names the install command", async (t) => {
  for (const [lockfile, install] of [
    ["pnpm-lock.yaml", "pnpm install"],
    ["bun.lock", "bun install"],
    ["package-lock.json", "npm ci"],
  ]) {
    let spawned = 0;
    const { svc } = await service(t, {
      config: PORT_CONFIG,
      files: { [lockfile]: "{}\n" },
      spawnImpl: () => {
        spawned += 1;
        return fakeChild();
      },
    });
    const error = structured(await svc.call("video_sim_start", { repo: REPO }));
    assert.equal(error.code, "video_dependency_missing", lockfile);
    assert.equal(error.install, install);
    assert.match(error.message, new RegExp(`${lockfile.replace(".", "\\.")}.*${install}`));
    assert.equal(spawned, 0);
  }
});

// ---- hardening batch 2 (DITTO-3594) -----------------------------------------

test("a non-Node simulator skips the node_modules preflight", async (t) => {
  const { commands, spawnImpl } = recordingSpawn();
  const { svc } = await service(t, {
    config: '[simulator]\nserve = "python3 -m http.server {port} --bind 127.0.0.1"\n',
    files: { "package-lock.json": "{}\n" },
    spawnImpl,
    allocatePortImpl: async () => 43130,
  });
  const sim = structured(await svc.call("video_sim_start", { repo: REPO }));
  assert.match(sim.simId, /^sim_/);
  assert.deepEqual(commands, ["python3 -m http.server 43130 --bind 127.0.0.1"]);
});

test("a Node command inside a compound serve still requires node_modules", async (t) => {
  const { svc } = await service(t, {
    config: '[simulator]\nserve = "cd web && npx vite --port {port}"\n',
    files: { "package-lock.json": "{}\n" },
  });
  assert.equal(structured(await svc.call("video_sim_start", { repo: REPO })).code, "video_dependency_missing");
});

test("a {port} rebuild stops the repo's previous simulator before building", async (t) => {
  const order = [];
  let ports = 43140;
  const spawnImpl = (_sh, argv) => {
    order.push(`spawn:${argv[1]}`);
    const child = fakeChild();
    if (argv[1].includes("sim:build")) setImmediate(() => child.emit("close", 0));
    return child;
  };
  const { svc } = await service(t, {
    config: PORT_CONFIG,
    files: { "pnpm-lock.yaml": "lockfileVersion: 9\n", "node_modules/.keep": "" },
    spawnImpl,
    allocatePortImpl: async () => ports++,
  });
  const stopSim = svc.stopSim.bind(svc);
  svc.stopSim = (id, reason) => {
    order.push(`stop:${reason}`);
    return stopSim(id, reason);
  };
  const first = structured(await svc.call("video_sim_start", { repo: REPO, scenario: "empty" }));
  order.length = 0;
  const second = structured(await svc.call("video_sim_start", { repo: REPO, scenario: "full" }));
  assert.notEqual(first.simId, second.simId);
  assert.equal(svc.sims.has(first.simId), false);
  assert.deepEqual(order.slice(0, 2), ["stop:replaced", "spawn:pnpm --filter @demo/web sim:build --port 43141"]);
});

test("a port allocation failure is a simulator startup error", async (t) => {
  const { svc } = await service(t, {
    config: '[simulator]\nserve = "serve --port {port}"\n',
    allocatePortImpl: async () => {
      throw new Error("listen EPERM 127.0.0.1");
    },
  });
  const result = await svc.call("video_sim_start", { repo: REPO });
  const outcome = await settle(svc, result);
  assert.equal((outcome.error ?? structured(result)).code, "video_sim_serve_failed");
});

test("the allocated port stays reserved through the build and is freed before serve", async (t) => {
  const net = require("node:net");
  const gate = deferred();
  let squatter = null;
  const commands = [];
  const spawnImpl = (_sh, argv) => {
    commands.push(argv[1]);
    const child = fakeChild();
    if (argv[1].startsWith("build")) gate.promise.then(() => child.emit("close", 0));
    return child;
  };
  const { svc } = await service(t, {
    config: '[simulator]\nbuild = "build {port}"\nserve = "serve --port {port}"\n',
    spawnImpl,
  });
  const started = svc.call("video_sim_start", { repo: REPO });
  while (!commands.length) await new Promise((resolve) => setImmediate(resolve));
  const port = Number(commands[0].split(" ")[1]);
  // Another local process cannot claim the port while the build runs.
  const bindError = await new Promise((resolve) => {
    squatter = net.createServer();
    squatter.once("error", resolve);
    squatter.listen(port, "127.0.0.1", () => resolve(null));
  });
  assert.equal(bindError?.code, "EADDRINUSE");
  gate.resolve();
  const sim = await settle(svc, await started);
  assert.equal(commands[1], `serve --port ${port}`);
  assert.ok(sim.simId ?? sim.result?.simId);
  // After the build the hold is released, so serve can bind it.
  await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(port, "127.0.0.1", () => probe.close(resolve));
  });
});

test("the default readiness probe keeps the configured url path", async (t) => {
  const probes = [];
  const { svc } = await service(t, {
    config: '[simulator]\nserve = "bun run serve"\nurl = "http://127.0.0.1:4100/app/"\n',
    files: { "node_modules/.keep": "" },
    fetchImpl: async (url) => {
      probes.push(url);
      return { ok: true, status: 200 };
    },
  });
  const sim = structured(await svc.call("video_sim_start", { repo: REPO }));
  assert.equal(sim.url, "http://127.0.0.1:4100/app/");
  assert.deepEqual(probes, ["http://127.0.0.1:4100/app/"]);
});

test("{port} in build is refused when serve does not bind it", async (t) => {
  const { svc } = await service(t, {
    config: '[simulator]\nbuild = "build --port {port}"\nserve = "serve"\n',
    allocatePortImpl: async () => assert.fail("no port is allocated for an invalid config"),
  });
  const error = structured(await svc.call("video_sim_start", { repo: REPO }));
  assert.equal(error.code, "video_sim_config_invalid");
  assert.match(error.message, /\{port\}/);
});

test("cached artifact ids are dropped on sign-out and account change", async (t) => {
  const { svc } = await service(t);
  svc.setAccount("uid-a");
  svc.setCredentials({ token: OLD_TOKEN, apiBase: API });
  svc.delivered.set("k", new Map([["videos/x/x.mp4", "art-a"]]));
  // A token refresh for the same account keeps it.
  svc.setCredentials({ token: NEW_TOKEN, apiBase: API });
  svc.setAccount("uid-a");
  assert.equal(svc.delivered.get("k").get("videos/x/x.mp4"), "art-a");
  svc.setCredentials(null);
  assert.equal(svc.delivered.size, 0);
  svc.setCredentials({ token: OLD_TOKEN, apiBase: API });
  svc.delivered.set("k", new Map([["videos/x/x.mp4", "art-a"]]));
  svc.setAccount("uid-b");
  assert.equal(svc.delivered.size, 0);
  svc.delivered.set("k", new Map([["videos/x/x.mp4", "art-b"]]));
  svc.setCredentials({ token: OLD_TOKEN, apiBase: "https://pr-1-api.heyditto.ai" });
  assert.equal(svc.delivered.size, 0);
});

test("the relay host names the account to Video Studio on link and clears it on unlink", async (t) => {
  const accounts = [];
  const video = {
    enabled: true,
    setCredentials() {},
    setCredentialRefresher() {},
    setAccount: (uid) => accounts.push(uid),
    cancelAll() {},
    createSession: () => ({ tools: [], call: async () => ({}), close() {} }),
  };
  const host = createComputerRelayHost({
    userDataDir: tmp(t),
    getComputerService: () => ({ enabled: false }),
    getVideoService: () => video,
    getDeviceIdentity: () => ({ deviceId: "device-1", hostId: "", hasKey: true }),
    WebSocketImpl: class {
      constructor() {
        throw new Error("offline");
      }
    },
  });
  t.after(() => host.close());
  await host.handle("link", "uid-a", OLD_TOKEN, API);
  await host.handle("unlink");
  assert.deepEqual(accounts, ["uid-a", null]);
});

test("the chrome stage forwards job progress", async (t) => {
  const engine = fakeEngine({
    chrome: async (_options, ctx) => {
      ctx.onProgress?.({ stage: "chrome", pct: 50 });
      return {};
    },
    build: async (options) => {
      fs.mkdirSync(path.join(options.work, "out"), { recursive: true });
      fs.writeFileSync(path.join(options.work, "out", "launch.mp4"), "x");
      fs.writeFileSync(path.join(options.work, "out", "launch.srt"), "x");
      return { mp4: "out/launch.mp4", srt: "out/launch.srt" };
    },
  });
  const { svc } = await service(t, { engine });
  await settle(svc, await svc.call("video_cut_build", { slug: "launch" }));
  const chrome = engine.calls.find((c) => c.op === "chrome");
  assert.equal(typeof chrome.ctx.onProgress, "function");
  assert.equal(chrome.ctx.onProgress, engine.calls.find((c) => c.op === "build").ctx.onProgress);
});

// ---- #4832 follow-ups (DITTO-3594) -----------------------------------------

test("a second serve-only {port} simulator leaves the repo's other simulators running", async (t) => {
  let ports = 43200;
  const { svc } = await service(t, {
    config: '[simulator]\nserve = "serve --port {port}"\n',
    allocatePortImpl: async () => ports++,
  });
  const stops = [];
  const stopSim = svc.stopSim.bind(svc);
  svc.stopSim = (id, reason) => {
    stops.push([id, reason]);
    return stopSim(id, reason);
  };
  const empty = structured(await svc.call("video_sim_start", { repo: REPO, scenario: "empty" }));
  const full = structured(await svc.call("video_sim_start", { repo: REPO, scenario: "full" }));
  assert.notEqual(empty.simId, full.simId);
  assert.equal(svc.sims.has(empty.simId), true);
  assert.equal(svc.sims.has(full.simId), true);
  assert.deepEqual(stops, []);

  // Replacing the same scenario and config stops only that simulator.
  svc.jobsByKey.clear();
  const again = structured(await svc.call("video_sim_start", { repo: REPO, scenario: "full" }));
  assert.deepEqual(stops, [[full.simId, "replaced"]]);
  assert.equal(svc.sims.has(empty.simId), true);
  assert.equal(svc.sims.has(again.simId), true);
});

test("the start scenario reaches snapshots, controls and recordings", async (t) => {
  const engine = fakeEngine({
    simSnapshot: async (options) => {
      fs.writeFileSync(options.out, "jpg");
      return { a11yTree: "", screenshot: options.out, inflight: [] };
    },
    simControl: async () => ({ ok: true }),
    record: async () => ({ events: 1, durationSec: 1 }),
  });
  const { svc } = await service(t, { engine });
  const sim = structured(await svc.call("video_sim_start", { repo: REPO, scenario: "overdue" }));
  assert.match(sim.url, /[?&]scenario=overdue/);
  await svc.call("video_sim_snapshot", { simId: sim.simId, route: "/invoices" });
  await svc.call("video_sim_control", { simId: sim.simId, op: "clock", args: {} });
  await settle(svc, await svc.call("video_scene_record", { slug: "launch", simId: sim.simId }));
  for (const op of ["simSnapshot", "simControl", "record"]) {
    const call = engine.calls.find((c) => c.op === op);
    assert.ok(call, `${op} ran`);
    assert.equal(call.options.scenario, "overdue", op);
  }
  // Without a scenario, nothing is passed.
  svc.jobsByKey.clear();
  const plain = structured(await svc.call("video_sim_start", { repo: REPO }));
  engine.calls.length = 0;
  await svc.call("video_sim_control", { simId: plain.simId, op: "clock", args: {} });
  assert.equal(engine.calls[0].options.scenario, null);
});

test("the engine argv carries --scenario only when there is one", () => {
  const { ENGINE_ARGS } = require("../src/video-engine.cjs");
  const base = { url: "http://127.0.0.1:3011", out: "/o.jpg", maxBytes: 1048576, journal: "/j" };
  assert.deepEqual(ENGINE_ARGS.simSnapshot({ ...base, scenario: "overdue" }).slice(-2), ["--scenario", "overdue"]);
  assert.equal(ENGINE_ARGS.simSnapshot({ ...base, scenario: null }).includes("--scenario"), false);
  assert.deepEqual(
    ENGINE_ARGS.simControl({ url: base.url, op: "clock", argsFile: "/a", journal: "/j", scenario: "s" }).slice(-2),
    ["--scenario", "s"],
  );
  assert.deepEqual(
    ENGINE_ARGS.record({ project: "/p", work: "/w", url: base.url, journal: "/j", scenario: "s" }).slice(-2),
    ["--scenario", "s"],
  );
});

test("music renders to the narration's length unless seconds is given", async (t) => {
  const renders = [];
  const engine = fakeEngine();
  engine.omnisynthRender = async (options) => {
    renders.push(options);
    return { output: { lufs: -16, durationSec: options.seconds ?? 2 } };
  };
  const { svc } = await service(t, { engine });
  const work = path.join(svc.workRoot, "example-org", "demo-app", "launch");
  fs.mkdirSync(path.join(work, "audio", "vo"), { recursive: true });
  fs.writeFileSync(path.join(work, "audio", "vo", "durations.json"), JSON.stringify({ a: 12.4, b: 20.3 }));

  const byVo = await settle(svc, await svc.call("video_music_render", { slug: "launch", strudel: "s('bd')" }));
  assert.equal(byVo.state, "succeeded");
  assert.equal(renders[0].seconds, 33);
  assert.equal((byVo.result ?? byVo).targetSec, 33);

  const explicit = await settle(svc, await svc.call("video_music_render", { slug: "launch", seconds: 45.5 }));
  assert.equal((explicit.result ?? explicit).targetSec, 45.5);
  assert.equal(renders[1].seconds, 45.5);

  const bad = await svc.call("video_music_render", { slug: "launch", seconds: -1 });
  assert.equal(structured(bad).code, "video_invalid_arguments");

  // Before any narration there is no default length.
  fs.rmSync(path.join(work, "audio", "vo"), { recursive: true });
  fs.writeFileSync(path.join(svc.settings.resolveRepo(REPO), ".ditto", "videos", "launch", "music.strudel"), "s('hh')");
  const none = await settle(svc, await svc.call("video_music_render", { slug: "launch" }));
  assert.equal((none.result ?? none).targetSec, null);
  assert.equal(Object.hasOwn(renders[2], "seconds"), false);
});
