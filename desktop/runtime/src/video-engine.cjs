const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

// The only file that knows the command lines of the local video tools. Video
// Studio (video-service.cjs) calls these functions; an interface change in the
// video engine CLI (@heyditto/video-engine, DITTO-3581) or the OmniSynth CLI
// touches this file and its tests only.
//
// Engine CLI contract assumed here (one subcommand per tool, `--json` prints a
// single JSON object on stdout; progress is written to stderr as JSON lines
// `{"progress":0.42}`; exit code 0 means success):
//
//   video-engine scene compile  --project D --scene S --steps F --json        -> {file}
//   video-engine manifest patch --project D --patch F --json                  -> {ok, errors[]}
//   video-engine sim snapshot   --url U [--route R] --out F --max-bytes N --json
//                                                       -> {a11yTree, screenshot, inflight}
//   video-engine sim control    --url U --op O --args F --json                -> {ok, state?}
//   video-engine record  --project D --work W --url U [--scenes a,b] --json
//                                                       -> {events, durationSec, locatorFailures[]}
//   video-engine voice   --project D --work W --provider ditto --api-base B --json
//                                                       -> {lines[], creditsUsed}
//                        (bearer token in env DITTO_API_TOKEN, never argv)
//   video-engine build   --project D --work W --output SLUG [--audio-only] --json
//                                                       -> {mp4, srt, durationSec, lufs}
//   video-engine inspect --project D --work W --at 1.5,3|scenes --out F --max-bytes N --json
//                                                       -> {contactSheet, frames[]}
//   video-engine qa      --project D --work W --json
//                                                       -> {lufs, overlaps[], captionIssues[], flagAudit, durationSec}
//
// OmniSynth 0.2.1: `omnisynth render <file.strudel> --out <wav> --json`.

const MAX_STDOUT = 8 * 1024 * 1024;
const STDERR_TAIL = 8 * 1024;
const KILL_GRACE_MS = 5000;

const DEPENDENCIES = Object.freeze({
  "video-engine": {
    bins: ["video-engine"],
    install: "bun add -g @heyditto/video-engine",
  },
  uv: { bins: ["uv"], install: "brew install uv" },
  ffmpeg: { bins: ["ffmpeg"], install: "brew install ffmpeg" },
  omnisynth: { bins: ["omnisynth"], install: "brew install omniaura/tap/omnisynth" },
  chromium: { install: "bunx playwright install chromium" },
});

// A GUI app's PATH usually lacks Homebrew, uv and bun. Children get the same
// search path so tools find their own helpers.
function searchPath(env = process.env, home = os.homedir()) {
  const extra = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.join(home, ".local", "bin"),
    path.join(home, ".bun", "bin"),
    "/usr/bin",
    "/bin",
  ];
  const parts = String(env.PATH || "")
    .split(path.delimiter)
    .filter(Boolean);
  return [...new Set([...parts, ...extra])].join(path.delimiter);
}

function which(bin, env = process.env, home = os.homedir()) {
  for (const dir of searchPath(env, home).split(path.delimiter)) {
    const candidate = path.join(dir, bin);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      /* not here */
    }
  }
  return null;
}

function chromiumInstalled(home = os.homedir()) {
  const cache = path.join(home, "Library", "Caches", "ms-playwright");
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

function redact(text, secrets) {
  let out = String(text || "");
  for (const secret of secrets || [])
    if (typeof secret === "string" && secret.length >= 8) out = out.split(secret).join("[redacted]");
  return out;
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
  { cwd, env, signal, onProgress, secrets = [], spawnImpl = spawn, killImpl = process.kill } = {},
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
      const parsed = parseJsonOutput(stdout);
      if (code !== 0) {
        const detail = redact(
          (parsed && typeof parsed.error === "string" ? parsed.error : stderr).trim().slice(-2000),
          secrets,
        );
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
  sceneCompile: ({ project, scene, stepsFile }) => [
    "scene",
    "compile",
    "--project",
    project,
    "--scene",
    scene,
    "--steps",
    stepsFile,
  ],
  manifestPatch: ({ project, patchFile }) => ["manifest", "patch", "--project", project, "--patch", patchFile],
  simSnapshot: ({ url, route, out, maxBytes }) => [
    "sim",
    "snapshot",
    "--url",
    url,
    ...(route ? ["--route", route] : []),
    "--out",
    out,
    "--max-bytes",
    String(maxBytes),
  ],
  simControl: ({ url, op, argsFile }) => ["sim", "control", "--url", url, "--op", op, "--args", argsFile],
  record: ({ project, work, url, scenes }) => [
    "record",
    "--project",
    project,
    "--work",
    work,
    "--url",
    url,
    ...(scenes?.length ? ["--scenes", csv(scenes)] : []),
  ],
  voice: ({ project, work, apiBase }) => [
    "voice",
    "--project",
    project,
    "--work",
    work,
    "--provider",
    "ditto",
    "--api-base",
    apiBase,
  ],
  build: ({ project, work, output, audioOnly }) => [
    "build",
    "--project",
    project,
    "--work",
    work,
    "--output",
    output,
    ...(audioOnly ? ["--audio-only"] : []),
  ],
  inspect: ({ project, work, at, out, maxBytes }) => [
    "inspect",
    "--project",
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
  qa: ({ project, work }) => ["qa", "--project", project, "--work", work],
};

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
} = {}) {
  const missing = (names) => {
    for (const name of names) {
      const dep = DEPENDENCIES[name];
      const present = name === "chromium" ? chromiumCheck() : dep.bins.every((bin) => whichImpl(bin));
      if (!present) return { dependency: name, install: dep.install };
    }
    return null;
  };
  const engine = (operation, options, { signal, onProgress, extraEnv = {}, secrets = [] } = {}) => {
    const bin = whichImpl("video-engine");
    if (!bin)
      throw new ToolRunError("video_dependency_missing", "The video engine CLI is not installed.", {
        dependency: "video-engine",
        install: DEPENDENCIES["video-engine"].install,
      });
    return runProcess(bin, [...ENGINE_ARGS[operation](options), "--json"], {
      cwd: options.project || home,
      env: childEnv(extraEnv, env, home),
      signal,
      onProgress,
      secrets,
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
  omnisynthRenderArgs,
  parseJsonOutput,
  redact,
  runProcess,
  searchPath,
  which,
};
