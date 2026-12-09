const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

// The only file that knows the command lines of the local video tools. Video
// Studio (video-service.cjs) calls these functions; an interface change in the
// video engine CLI (@heyditto/video-engine, packages/video-engine, DITTO-3581)
// or the OmniSynth CLI touches this file and its tests only.
//
// Engine CLI (packages/video-engine/README.md). Every call passes --json; the
// engine prints exactly one stdout line, {ok: true, command, engineVersion,
// ..., result} or {ok: false, ..., error: {code, message, exitCode}}, and
// stage logs go to stderr.
//
//   video-engine scene-compile  <project> --scene S --steps F             -> {file, record}
//   video-engine manifest-patch <project> --patch F                       -> {ok, errors[]}
//   video-engine sim-snapshot --sim-url U [--route R] --out F --max-bytes N --journal J [--scenario S]
//                                                 -> {a11yTree, screenshot, inflight}
//   video-engine sim-control  --sim-url U --op O --args F --journal J [--scenario S] -> {ok, state?}
//   video-engine record  <project> --work W --sim-url U [--scenes a,b] --sim-journal J [--scenario S]
//                                                 -> {scenes[], durationSec, events}
//   (--scenario: the scenario video_sim_start was given; every page opens with ?scenario=S)
//   video-engine tts     <project> --work W       -> {lines: [{key, durSec, aligned, source}]}
//                        (DITTO_TOKEN and DITTO_API_BASE in env, never argv)
//   video-engine chrome  <project> --work W       -> {dir, variants[]} (before a full build)
//   video-engine build   <project> --work W [--audio-only]
//                                                 -> {mp4, srt, durationSec, lufs, truePeakDb, audioOnly}
//   video-engine inspect <project> --work W --at 1.5,3|scenes --out F --max-bytes N
//   video-engine reframe <project> --work W --aspect 9:16|1:1
//   video-engine thumbnail <project> --work W [--at S]
//                                                 -> {contactSheet, frames[]}
//   video-engine qa      <project> --work W [--manifest M] -> {mp4, srt, durationSec, lufs, truePeakDb,
//                                                     cues, captionIssues[], overlaps[], pass}
//
// Simulator state lives in the page and every engine call opens a fresh one,
// so Desktop owns one control journal per running simulator (`journal`
// below): sim-control appends to it, sim-snapshot and record replay it.
//
// Error codes: video_dependency_missing passes through (with its install
// command); every other engine code becomes video_tool_failed with the
// message scrubbed of secrets and local paths.
//
// The engine is `video-engine` on PATH, else, in a dev build running from a
// ditto-app checkout, the checkout's packages/video-engine/bin/video-engine.
//
// OmniSynth 0.2.1: `omnisynth render <file.strudel> --out <wav> --json`.

const MAX_STDOUT = 8 * 1024 * 1024;
const STDERR_TAIL = 8 * 1024;
const KILL_GRACE_MS = 5000;

const DEPENDENCIES = Object.freeze({
  "video-engine": {
    bins: ["video-engine"],
    install: "from a ditto-app checkout: bun add -g ./packages/video-engine",
  },
  uv: { bins: ["uv"], install: "brew install uv" },
  ffmpeg: { bins: ["ffmpeg"], install: "brew install ffmpeg" },
  omnisynth: { bins: ["omnisynth"], install: "brew install omniaura/tap/omnisynth" },
  chromium: { install: "bunx playwright install chromium" },
});

// A GUI app's PATH usually lacks Homebrew, uv and bun. Children get the same
// search path so tools find their own helpers.
function searchPath(env = process.env, home = os.homedir()) {
  const extra =
    process.platform === "win32"
      ? [
          env.APPDATA ? path.join(env.APPDATA, "npm") : "",
          path.join(home, ".local", "bin"),
          path.join(home, ".bun", "bin"),
        ].filter(Boolean)
      : [
          "/opt/homebrew/bin",
          "/usr/local/bin",
          path.join(home, ".local", "bin"),
          path.join(home, ".bun", "bin"),
          "/usr/bin",
          "/bin",
        ];
  const parts = String(env.PATH || env.Path || "")
    .split(path.delimiter)
    .filter(Boolean);
  return [...new Set([...parts, ...extra])].join(path.delimiter);
}

function which(bin, env = process.env, home = os.homedir()) {
  const names =
    process.platform === "win32" && !/\.(?:exe|cmd|bat)$/i.test(bin)
      ? [`${bin}.exe`, `${bin}.cmd`, `${bin}.bat`, bin]
      : [bin];
  const accessMode = process.platform === "win32" ? fs.constants.F_OK : fs.constants.X_OK;
  for (const dir of searchPath(env, home).split(path.delimiter)) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        fs.accessSync(candidate, accessMode);
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        /* not here */
      }
    }
  }
  return null;
}

// Dev builds run from a ditto-app checkout (desktop/runtime/src); the
// checkout's engine works without a global install. Packaged apps have none.
function devEngineBin(start = __dirname) {
  let dir = start;
  const accessMode = process.platform === "win32" ? fs.constants.F_OK : fs.constants.X_OK;
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, "packages", "video-engine", "bin", "video-engine");
    try {
      fs.accessSync(candidate, accessMode);
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      /* not here */
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function chromiumInstalled(home = os.homedir()) {
  const cache =
    process.platform === "win32"
      ? path.join(
          process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"),
          "ms-playwright",
        )
      : process.platform === "darwin"
        ? path.join(home, "Library", "Caches", "ms-playwright")
        : path.join(home, ".cache", "ms-playwright");
  try {
    return fs.readdirSync(cache).some((entry) => /^chromium(_headless_shell)?-\d+$/.test(entry));
  } catch {
    return false;
  }
}

// Child env: a fixed allowlist from this process, plus explicit extras. Nothing
// else from the Desktop environment (tokens, keys) reaches a child.
function childEnv(extra = {}, env = process.env, home = os.homedir()) {
  const base = {};
  for (const key of ["HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "SHELL", "TERM"])
    if (typeof env[key] === "string") base[key] = env[key];
  base.PATH = searchPath(env, home);
  return { ...base, ...extra };
}

function redact(text, secrets, home = os.homedir()) {
  let out = String(text || "");
  for (const secret of secrets || [])
    if (typeof secret === "string" && secret.length >= 8) out = out.split(secret).join("[redacted]");
  if (home && home.length > 1) out = out.split(home).join("~");
  return out;
}

// The engine's --json envelope, or null when stdout holds none.
function parseEnvelope(stdout) {
  const value = parseJsonOutput(stdout);
  if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.ok !== "boolean") return null;
  return value;
}

// The last lines a failed stage wrote to stderr (a Python traceback ends with
// the exception), so "build exited with code 1" says why. Scrubbed like the
// message.
const STAGE_TAIL_LINES = 3;
const STAGE_TAIL_CHARS = 600;
function stageTail(stderr, secrets, home) {
  const lines = redact(stderr, secrets, home)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("{"));
  const tail = lines.slice(-STAGE_TAIL_LINES).join(" | ");
  return tail.length > STAGE_TAIL_CHARS ? `…${tail.slice(-STAGE_TAIL_CHARS)}` : tail;
}

// Maps an engine error to a Video Studio error. Only a missing dependency
// keeps its own code; its message names the install command.
function engineError(error, secrets, home = os.homedir(), stderr = "") {
  const code = typeof error?.code === "string" ? error.code : "internal";
  let fullMessage = redact(typeof error?.message === "string" ? error.message : "", secrets, home).trim();
  if (code === "step_failed" || code === "internal") {
    const tail = stageTail(stderr, secrets, home);
    if (tail) fullMessage = `${fullMessage} (${tail})`;
  }
  // The install hint can sit past the cut, so read it from the whole message.
  const install = /install it with: (.+)$/m.exec(fullMessage)?.[1]?.trim();
  const message = fullMessage.slice(0, 2000);
  if (code === "video_dependency_missing") {
    return new ToolRunError("video_dependency_missing", message || "A video dependency is not installed.", {
      ...(install ? { install } : {}),
    });
  }
  return new ToolRunError(
    "video_tool_failed",
    `The video engine failed (${code})${message ? `: ${message}` : "."}`,
    { engineCode: code },
  );
}

function parseJsonOutput(stdout) {
  const text = stdout.trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    const last = text.split("\n").filter(Boolean).pop();
    try {
      return JSON.parse(last);
    } catch {
      return null;
    }
  }
}

class ToolRunError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    Object.assign(this, extra);
  }
}

// Runs one command in its own process group so cancellation also stops its
// children (ffmpeg, Chromium). `secrets` are scrubbed from any error text.
function runProcess(
  bin,
  args,
  {
    cwd,
    env,
    signal,
    onProgress,
    secrets = [],
    envelope = false,
    home = os.homedir(),
    spawnImpl = spawn,
    killImpl = process.kill,
  } = {},
) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ToolRunError("video_job_cancelled", String(signal.reason || "cancelled")));
      return;
    }
    let child;
    try {
      child = spawnImpl(bin, args, { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch {
      reject(new ToolRunError("video_tool_failed", `${path.basename(bin)} could not start.`));
      return;
    }
    let stdout = "";
    let stderr = "";
    let stderrLine = "";
    let killTimer;
    const kill = (sig) => {
      try {
        killImpl(-child.pid, sig);
      } catch {
        try {
          child.kill(sig);
        } catch {
          /* already gone */
        }
      }
    };
    const onAbort = () => {
      kill("SIGTERM");
      killTimer = setTimeout(() => kill("SIGKILL"), KILL_GRACE_MS);
      killTimer.unref?.();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    // Decode incrementally so a multibyte character split across chunks survives.
    child.stdout?.setEncoding?.("utf8");
    child.stderr?.setEncoding?.("utf8");
    child.stdout?.on("data", (data) => {
      if (stdout.length < MAX_STDOUT) stdout += data;
    });
    child.stderr?.on("data", (data) => {
      const text = String(data);
      stderr = (stderr + text).slice(-STDERR_TAIL);
      stderrLine += text;
      const lines = stderrLine.split("\n");
      stderrLine = lines.pop() || "";
      for (const line of lines) {
        if (!onProgress || !line.startsWith("{")) continue;
        try {
          const value = JSON.parse(line);
          if (typeof value?.progress === "number") onProgress(Math.max(0, Math.min(1, value.progress)));
        } catch {
          /* plain log line */
        }
      }
    });
    child.once("error", () => {
      signal?.removeEventListener("abort", onAbort);
      clearTimeout(killTimer);
      reject(new ToolRunError("video_tool_failed", `${path.basename(bin)} could not start.`));
    });
    child.once("close", (code) => {
      signal?.removeEventListener("abort", onAbort);
      clearTimeout(killTimer);
      if (signal?.aborted) {
        reject(new ToolRunError("video_job_cancelled", String(signal.reason || "cancelled")));
        return;
      }
      if (envelope) {
        const env = parseEnvelope(stdout);
        if (env?.ok === true) {
          if (env.result && typeof env.result === "object" && !Array.isArray(env.result)) resolve(env.result);
          else reject(new ToolRunError("video_tool_failed", `${path.basename(bin)} returned no result.`));
          return;
        }
        if (env?.ok === false) {
          reject(engineError(env.error, secrets, home, stderr));
          return;
        }
      }
      const parsed = parseJsonOutput(stdout);
      if (code !== 0) {
        const detail = redact(
          (parsed && typeof parsed.error === "string" ? parsed.error : stderr).trim().slice(-2000),
          secrets,
          home,
        ).trim();
        reject(
          new ToolRunError(
            "video_tool_failed",
            `${path.basename(bin)} exited with code ${code}.${detail ? ` ${detail}` : ""}`,
          ),
        );
        return;
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        reject(new ToolRunError("video_tool_failed", `${path.basename(bin)} returned no JSON result.`));
        return;
      }
      resolve(parsed);
    });
  });
}

function csv(value) {
  return Array.isArray(value) ? value.map(String).join(",") : String(value);
}

// Builds argv per tool. Pure, so tests can check that no secret is ever argv.
const ENGINE_ARGS = {
  sceneCompile: ({ project, scene, stepsFile }) => ["scene-compile", project, "--scene", scene, "--steps", stepsFile],
  manifestPatch: ({ project, patchFile }) => ["manifest-patch", project, "--patch", patchFile],
  simSnapshot: ({ url, route, out, maxBytes, journal, scenario }) => [
    "sim-snapshot",
    "--sim-url",
    url,
    ...(route ? ["--route", route] : []),
    "--out",
    out,
    "--max-bytes",
    String(maxBytes),
    ...(journal ? ["--journal", journal] : []),
    ...(scenario ? ["--scenario", scenario] : []),
  ],
  simControl: ({ url, op, argsFile, journal, scenario }) => [
    "sim-control",
    "--sim-url",
    url,
    "--op",
    op,
    "--args",
    argsFile,
    ...(journal ? ["--journal", journal] : []),
    ...(scenario ? ["--scenario", scenario] : []),
  ],
  record: ({ project, work, url, scenes, journal, scenario }) => [
    "record",
    project,
    "--work",
    work,
    "--sim-url",
    url,
    ...(scenes?.length ? ["--scenes", csv(scenes)] : []),
    ...(journal ? ["--sim-journal", journal] : []),
    ...(scenario ? ["--scenario", scenario] : []),
  ],
  // Video Studio's voice is the engine's tts stage with the ditto provider;
  // the token and API base travel in env (voiceEnv), never argv.
  voice: ({ project, work }) => ["tts", project, "--work", work],
  voices: ({ provider, language }) => [
    "voices",
    ...(provider ? ["--provider", provider] : []),
    ...(language ? ["--language", language] : []),
  ],
  chrome: ({ project, work }) => ["chrome", project, "--work", work],
  build: ({ project, work, audioOnly }) => ["build", project, "--work", work, ...(audioOnly ? ["--audio-only"] : [])],
  inspect: ({ project, work, at, out, maxBytes }) => [
    "inspect",
    project,
    "--work",
    work,
    "--at",
    at === "scenes" ? "scenes" : csv(at),
    "--out",
    out,
    "--max-bytes",
    String(maxBytes),
  ],
  // manifest: a snapshot of video.json to audit instead of the live file.
  qa: ({ project, work, manifest }) => [
    "qa",
    project,
    "--work",
    work,
    ...(manifest ? ["--manifest", manifest] : []),
  ],
  captions: ({ project, work, out }) => ["captions", project, "--work", work, ...(out ? ["--out", out] : [])],
  reframe: ({ project, work, aspect }) => ["reframe", project, "--work", work, "--aspect", aspect],
  thumbnail: ({ project, work, at }) => [
    "thumbnail",
    project,
    "--work",
    work,
    ...(Number.isFinite(at) ? ["--at", String(at)] : []),
  ],
};

// The env the tts stage reads for the ditto provider.
function voiceEnv({ token, apiBase }) {
  return { DITTO_TOKEN: token, DITTO_API_BASE: apiBase };
}

function omnisynthRenderArgs({ input, out, seconds }) {
  return [
    "render",
    input,
    "--out",
    out,
    ...(Number.isFinite(seconds) && seconds > 0 ? ["--seconds", String(seconds)] : []),
    "--json",
  ];
}

function createVideoEngine({
  spawnImpl = spawn,
  killImpl = process.kill,
  env = process.env,
  home = os.homedir(),
  whichImpl = (bin) => which(bin, env, home),
  chromiumCheck = () => chromiumInstalled(home),
  devBinImpl = () => devEngineBin(),
} = {}) {
  const engineBin = () => whichImpl("video-engine") || devBinImpl();
  const missing = (names) => {
    for (const name of names) {
      const dep = DEPENDENCIES[name];
      const present =
        name === "chromium"
          ? chromiumCheck()
          : name === "video-engine"
            ? !!engineBin()
            : dep.bins.every((bin) => whichImpl(bin));
      if (!present) return { dependency: name, install: dep.install };
    }
    return null;
  };
  const engine = (operation, options, { signal, onProgress, extraEnv = {}, secrets = [] } = {}) => {
    const bin = engineBin();
    if (!bin)
      throw new ToolRunError("video_dependency_missing", "The video engine CLI is not installed.", {
        dependency: "video-engine",
        install: DEPENDENCIES["video-engine"].install,
      });
    return runProcess(bin, [...ENGINE_ARGS[operation](options), "--json"], {
      cwd: options.project || home,
      // VIDEO_ENGINE_CONFINE: the engine refuses manifest paths that leave the project.
      env: childEnv({ ...extraEnv, VIDEO_ENGINE_CONFINE: "1" }, env, home),
      signal,
      onProgress,
      secrets,
      envelope: true,
      home,
      spawnImpl,
      killImpl,
    });
  };
  return {
    missing,
    engine,
    omnisynthRender(options, { signal } = {}) {
      const bin = whichImpl("omnisynth");
      if (!bin)
        throw new ToolRunError("video_dependency_missing", "The omnisynth CLI is not installed.", {
          dependency: "omnisynth",
          install: DEPENDENCIES.omnisynth.install,
        });
      return runProcess(bin, omnisynthRenderArgs(options), {
        cwd: path.dirname(options.out),
        env: childEnv({}, env, home),
        signal,
        spawnImpl,
        killImpl,
      });
    },
    // Shrinks a JPEG with ffmpeg until it fits. Returns the new file path.
    async shrinkJpeg(input, output, maxBytes, { signal } = {}) {
      const bin = whichImpl("ffmpeg");
      if (!bin)
        throw new ToolRunError("video_dependency_missing", "ffmpeg is not installed.", {
          dependency: "ffmpeg",
          install: DEPENDENCIES.ffmpeg.install,
        });
      for (const [scale, quality] of [
        [1, 5],
        [0.75, 7],
        [0.5, 9],
        [0.35, 12],
      ]) {
        await new Promise((resolve, reject) => {
          const child = spawnImpl(
            bin,
            [
              "-y",
              "-loglevel",
              "error",
              "-i",
              input,
              "-vf",
              `scale=trunc(iw*${scale}/2)*2:-2`,
              "-q:v",
              String(quality),
              output,
            ],
            { env: childEnv({}, env, home), stdio: "ignore", signal },
          );
          child.once("error", reject);
          child.once("close", (code) =>
            code === 0 ? resolve() : reject(new ToolRunError("video_tool_failed", "ffmpeg could not resize the image.")),
          );
        });
        if (fs.statSync(output).size <= maxBytes) return output;
      }
      throw new ToolRunError("video_result_too_large", "The image is still larger than 1 MiB after resizing.");
    },
  };
}

module.exports = {
  DEPENDENCIES,
  ENGINE_ARGS,
  ToolRunError,
  childEnv,
  chromiumInstalled,
  createVideoEngine,
  devEngineBin,
  engineError,
  omnisynthRenderArgs,
  parseEnvelope,
  voiceEnv,
  parseJsonOutput,
  redact,
  runProcess,
  searchPath,
  which,
};
