const fs = require("node:fs");
const fsp = require("node:fs/promises");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { execFile, spawn } = require("node:child_process");
const { DEPENDENCIES, ToolRunError, childEnv, createVideoEngine, voiceEnv } = require("./video-engine.cjs");

// Video Studio: video_* tools that cloud agents call over the Local Computers
// relay (docs/architecture/video-studio-bridge.md). The cloud never sends a
// path: `repo` is an owner/name key the user registered on this Mac and
// `slug` is a validated name. Long work runs as jobs keyed by
// (tool, slug|repo, hash(args + inputs)) so a retried call after an unknown
// outcome attaches to the job that is already running.

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
// Scene names follow the engine and manifest (scene-compile SCENE_NAME):
// letters, digits, - and _, e.g. "s1_intro". Still a single path segment.
const SCENE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const REPO_KEY = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9_.-]{1,100}$/;
const SIM_ID = /^sim_[a-f0-9]{32}$/;
const JOB_ID = /^job_[a-f0-9]{32}$/;
const MAX_ARGS_BYTES = 64 * 1024;
const MAX_IMAGE_BYTES = 1024 * 1024;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const JOB_LIMIT_MS = 30 * 60 * 1000;
const INLINE_WAIT_MS = 20 * 1000;
const MAX_WAIT_SEC = 60;
const MAX_FINISHED_JOBS = 200;
const SIM_READY_MS = 3 * 60 * 1000;
// Quick (non-job) engine calls: bounded, and aborted by cancelAll.
const QUICK_CALL_MS = 2 * 60 * 1000;
const UPLOAD_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_RUNNING_JOBS = 4;
// The longest music bed video_music_render renders.
const MAX_MUSIC_SEC = 1800;
const ASPECTS = ["9:16", "1:1"];
const ASPECT_SLUG = { "9:16": "9x16", "1:1": "1x1" };
const POST_COPY_FILE = "post-copy.json";
const POST_COPY_LIMITS = { title: 100, short: 280, long: 2000, hashtags: 8 };
const HASHTAG = /^#?([A-Za-z][A-Za-z0-9_]{0,39})$/;
// Post copy stays plain. These read as hype in product copy, inflections
// included ("unleashed", "seamlessly"); the agent is told the same in its
// guidance, and a rejection names what to change.
const HYPE = [
  "revolutionary",
  "revolutionize",
  "game-changing",
  "game changer",
  "game-changer",
  "groundbreaking",
  "cutting-edge",
  "next-level",
  "supercharge",
  "unleash",
  "blazing",
  "mind-blowing",
  "insanely",
  "magical",
  "seamless",
  "effortless",
  "world-class",
  "best-in-class",
];
// Project inputs the engine reads or Video Studio writes; none may be a symlink.
const PROJECT_INPUTS = ["video.json", "record.ts", "music.strudel", "scenes"];
const SIM_OPS = new Set(["scenario", "setFlags", "override", "clock", "latency", "emit"]);
const DEFAULT_SIM_URL = "http://127.0.0.1:3011";
// `ready` is a path on the simulator, e.g. "/__ditto_sim/health".
const SIM_READY_PATH = /^\/(?!\/)[^\s#\\]*$/;
// A checkout with one of these but no node_modules cannot build or serve.
const LOCKFILES = [
  ["pnpm-lock.yaml", "pnpm install"],
  ["bun.lock", "bun install"],
  ["bun.lockb", "bun install"],
  ["package-lock.json", "npm ci"],
  ["npm-shrinkwrap.json", "npm ci"],
  ["yarn.lock", "yarn install"],
];

const SETTINGS_FILE = "video-studio.json";
// Local tools Settings lists with their install commands, in the order a new
// Mac usually installs them.
// The most recent jobs Settings shows (running and finished).
const STATUS_JOBS = 20;
const SETUP_DEPENDENCIES = ["video-engine", "uv", "ffmpeg", "chromium", "omnisynth"];

// The engine's voice provider registry (packages/video-engine/python/tts.py REGISTRY).
const VOICE_PROVIDERS = Object.freeze(["elevenlabs", "ditto", "google", "kokoro"]);
const LANGUAGE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const strProp = (description, extra = {}) => ({ type: "string", description, ...extra });
const SLUG_PROP = strProp("Video project slug: lowercase letters, digits and dashes.", {
  pattern: SLUG.source,
});
const REPO_PROP = strProp("Registered repository key, owner/name.");
const SIM_PROP = strProp("Simulator id from video_sim_start.");

// Tool catalog for the relay `open` response. Names, modes and observe/act
// classes follow the contract table; the backend owns the agent-facing schema.
const TOOL_DEFS = [
  {
    name: "video_sim_start",
    mode: "job",
    readOnly: false,
    description:
      "Build and serve the repo's simulator using the [simulator] commands in its committed .ditto/config.toml.",
    properties: { repo: REPO_PROP, scenario: strProp("Optional simulator scenario.") },
    required: ["repo"],
  },
  {
    name: "video_sim_stop",
    mode: "sync",
    readOnly: false,
    description: "Stop a running simulator.",
    properties: { simId: SIM_PROP },
    required: ["simId"],
  },
  {
    name: "video_sim_snapshot",
    mode: "sync",
    readOnly: true,
    description: "Accessibility tree, JPEG screenshot (at most 1 MiB) and in-flight requests of the simulator.",
    properties: { simId: SIM_PROP, route: strProp("Optional route to open first.") },
    required: ["simId"],
  },
  {
    name: "video_sim_control",
    mode: "sync",
    readOnly: false,
    description: "Drive the simulator control API: scenario, setFlags, override, clock, latency or emit.",
    properties: {
      simId: SIM_PROP,
      op: { type: "string", enum: [...SIM_OPS] },
      args: { type: "object" },
    },
    required: ["simId", "op"],
  },
  {
    name: "video_scene_write",
    mode: "sync",
    readOnly: false,
    description: "Write one scene from DSL steps; compiled to record.ts in the video project.",
    properties: {
      slug: SLUG_PROP,
      repo: REPO_PROP,
      scene: strProp("Scene name: letters, digits, - and _.", { pattern: SCENE_NAME.source }),
      steps: { type: "array", items: { type: "object" } },
    },
    required: ["slug", "scene", "steps"],
  },
  {
    name: "video_manifest_update",
    mode: "sync",
    readOnly: false,
    description: "Apply an RFC 6902 JSON Patch to the project's video.json and validate it.",
    properties: { slug: SLUG_PROP, repo: REPO_PROP, jsonPatch: { type: "array", items: { type: "object" } } },
    required: ["slug", "jsonPatch"],
  },
  {
    name: "video_scene_record",
    mode: "job",
    readOnly: false,
    description: "Record scenes against a running simulator.",
    properties: {
      slug: SLUG_PROP,
      repo: REPO_PROP,
      simId: SIM_PROP,
      scenes: { type: "array", items: { type: "string", pattern: SCENE_NAME.source } },
    },
    required: ["slug", "simId"],
  },
  {
    name: "video_voice_render",
    mode: "job",
    readOnly: false,
    description: "Render the narration with Ditto TTS. Bills the user's credits.",
    properties: { slug: SLUG_PROP, repo: REPO_PROP },
    required: ["slug"],
  },
  {
    name: "video_voice_list",
    mode: "sync",
    readOnly: true,
    description:
      "Voices per narration provider (the manifest's tts.provider and tts.voiceId), with each provider's models and capabilities. Providers that need the user's own key report it as unavailable.",
    properties: {
      provider: { type: "string", enum: [...VOICE_PROVIDERS], description: "Only this provider." },
      language: strProp("Optional BCP-47 language filter, e.g. en-US.", { pattern: LANGUAGE.source }),
    },
    required: [],
  },
  {
    name: "video_music_render",
    mode: "job",
    readOnly: false,
    description: "Render the music bed with the OmniSynth CLI, from music.strudel or the given Strudel code.",
    properties: {
      slug: SLUG_PROP,
      repo: REPO_PROP,
      strudel: strProp("Optional Strudel code to save first."),
      seconds: {
        type: "number",
        exclusiveMinimum: 0,
        maximum: MAX_MUSIC_SEC,
        description: "Target length in seconds. Defaults to the narration's length (video_voice_render).",
      },
    },
    required: ["slug"],
  },
  {
    name: "video_cut_build",
    mode: "job",
    readOnly: false,
    description: "Build the MP4 and SRT. audioOnly remixes sound onto the existing picture.",
    properties: { slug: SLUG_PROP, repo: REPO_PROP, audioOnly: { type: "boolean" } },
    required: ["slug"],
  },
  {
    name: "video_cut_inspect",
    mode: "sync",
    readOnly: true,
    description: "Contact sheet JPEG (at most 1 MiB) of the built cut at given seconds or at each scene.",
    properties: {
      slug: SLUG_PROP,
      repo: REPO_PROP,
      at: { oneOf: [{ type: "array", items: { type: "number" } }, { type: "string", enum: ["scenes"] }] },
    },
    required: ["slug", "at"],
  },
  {
    name: "video_cut_qa",
    mode: "sync",
    readOnly: true,
    description:
      "Loudness, overlaps, caption issues and the feature-flag audit of the built cut. flagAudit must pass before a cut with visibility public in video.json can be delivered.",
    properties: { slug: SLUG_PROP, repo: REPO_PROP },
    required: ["slug"],
  },
  {
    name: "video_post_copy",
    mode: "sync",
    readOnly: false,
    description:
      "Save the video's post copy (title, short and long descriptions, hashtags) for video_deliver. Plain words: no em-dashes, no hype.",
    properties: {
      slug: SLUG_PROP,
      repo: REPO_PROP,
      title: strProp("Post title.", { maxLength: POST_COPY_LIMITS.title }),
      short: strProp("Short description, e.g. for X.", { maxLength: POST_COPY_LIMITS.short }),
      long: strProp("Optional long description, e.g. for LinkedIn or YouTube.", { maxLength: POST_COPY_LIMITS.long }),
      hashtags: {
        type: "array",
        maxItems: POST_COPY_LIMITS.hashtags,
        items: { type: "string", pattern: HASHTAG.source },
      },
    },
    required: ["slug", "title", "short"],
  },
  {
    name: "video_deliver",
    mode: "job",
    readOnly: false,
    description:
      "Upload the slug's finished MP4 and SRT to the user's own Ditto Library, in one folder per video, with optional 9:16 and 1:1 cuts (reframed to follow the cursor), cover thumbnails and the saved post copy. Every uploaded artifact carries the feature-flag audit and visibility. A cut whose video.json visibility is public is refused before anything uploads while its flag audit fails: cover each non-GA flag with a scene lowerThird, or record an override with a reason in flags.overrides.",
    properties: {
      slug: SLUG_PROP,
      repo: REPO_PROP,
      title: strProp("Library title."),
      aspects: {
        type: "array",
        items: { type: "string", enum: ASPECTS },
        maxItems: ASPECTS.length,
        description: "Narrow cuts to make and upload too.",
      },
      thumbnail: { type: "boolean", description: "Upload 1280x720 and 720x1280 cover JPEGs. Default true." },
      thumbnailAt: {
        type: "number",
        minimum: 0,
        description: "Second of the cut to use for the cover. Default: the middle of the longest scene.",
      },
    },
    required: ["slug", "title"],
  },
  {
    name: "video_job_status",
    mode: "sync",
    readOnly: true,
    description: "State of a video job. Long-polls up to waitSec (at most 60) for a terminal state.",
    properties: {
      jobId: strProp("Job id."),
      waitSec: { type: "number", minimum: 0, maximum: MAX_WAIT_SEC },
    },
    required: ["jobId"],
  },
];
const TOOL_NAMES = new Set(TOOL_DEFS.map((tool) => tool.name));

const CATALOG = Object.freeze(
  TOOL_DEFS.map((tool) =>
    Object.freeze({
      name: tool.name,
      description: `Video Studio on this Mac. ${tool.description}${
        tool.mode === "job" ? " Returns {jobId, state} when the work outlasts the call; poll video_job_status." : ""
      }`,
      inputSchema: {
        type: "object",
        properties: { ...tool.properties, computer: strProp("Target computer.") },
        required: tool.required,
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: tool.readOnly,
        destructiveHint: false,
        idempotentHint: tool.mode === "job" || tool.readOnly,
        openWorldHint: tool.name === "video_voice_render" || tool.name === "video_deliver",
      },
    }),
  ),
);

class VideoToolError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    this.extra = extra;
  }
}

const fail = (code, message, extra) => {
  throw new VideoToolError(code, message, extra);
};

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function execGit(cwd, args) {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      ["-C", cwd, ...args],
      { env: childEnv(), timeout: 15000, maxBuffer: 1024 * 1024 },
      (error, stdout) => (error ? reject(error) : resolve(String(stdout))),
    );
  });
}

// owner/name from a GitHub-style remote URL (https, ssh or scp form).
function repoKeyFromRemote(url) {
  const match = String(url || "")
    .trim()
    .match(/[/:]([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_.-]{1,100}?)(?:\.git)?\/?$/);
  if (!match) return null;
  const key = `${match[1]}/${match[2]}`;
  return REPO_KEY.test(key) && !/^\.+$/.test(match[2]) ? key : null;
}

// Minimal TOML reader for one table of string/number/boolean keys. Enough for
// `[simulator] build = "..." serve = "..." ready = "..." url = "..."`; anything
// else in the file is ignored.
function readTomlTable(text, table) {
  const out = {};
  let current = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const header = line.match(/^\[\s*([A-Za-z0-9_.-]+)\s*\]\s*(#.*)?$/);
    if (header) {
      current = header[1];
      continue;
    }
    if (current !== table) continue;
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*=\s*(.+)$/);
    if (!kv) continue;
    const value = kv[2].trim();
    let parsed;
    if (value.startsWith('"')) {
      const end = value.match(/^"((?:[^"\\]|\\.)*)"\s*(#.*)?$/);
      if (end) {
        try {
          parsed = JSON.parse(`"${end[1]}"`);
        } catch {
          parsed = undefined;
        }
      }
    } else if (value.startsWith("'")) {
      const end = value.match(/^'([^']*)'\s*(#.*)?$/);
      if (end) parsed = end[1];
    } else if (/^(true|false)\s*(#.*)?$/.test(value)) parsed = value.startsWith("true");
    else if (/^-?\d+(\.\d+)?\s*(#.*)?$/.test(value)) parsed = Number.parseFloat(value);
    if (parsed !== undefined) out[kv[1]] = parsed;
  }
  return out;
}

// Reserves a free loopback port for a `{port}` simulator. The listener holds
// the port through the (possibly long) build so no other local process can
// claim it; `release()` frees it just before the serve command binds it.
function freeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      let released;
      const release = () => (released ??= new Promise((done) => server.close(() => done())));
      resolve({ port, release });
    });
  });
}

// An allocator may return a bare port (tests) or a { port, release } hold.
function portHold(value) {
  if (value && typeof value === "object") {
    const release = typeof value.release === "function" ? value.release : async () => {};
    return { port: value.port, release };
  }
  return { port: value, release: async () => {} };
}

// Node package-manager commands need the checkout's node_modules; a serve
// command such as `python3 -m http.server` does not.
const NODE_COMMAND = /(^|[\s"';&|()])(node|npx|pnpm|pnpx|npm|yarn|bun|bunx|vite)(?=$|[\s"';&|()])/;
function usesNodeTooling(...commands) {
  return commands.some((command) => typeof command === "string" && NODE_COMMAND.test(command));
}

// The install command for a checkout whose lockfile has no node_modules, or
// null when its dependencies look installed (or it has no lockfile).
function missingNodeModules(repoDir) {
  if (fs.existsSync(path.join(repoDir, "node_modules"))) return null;
  for (const [file, install] of LOCKFILES)
    if (fs.existsSync(path.join(repoDir, file))) return { lockfile: file, install };
  return null;
}

function isLoopbackHttpUrl(raw) {
  try {
    const url = new URL(raw);
    return (
      url.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

// Persisted Mac-local opt-in: enabled flag and registered checkouts.
class VideoStudioSettings {
  constructor({ userDataDir, file = path.join(userDataDir, SETTINGS_FILE), gitImpl = execGit } = {}) {
    this.file = file;
    this.git = gitImpl;
    this.state = this.load();
  }
  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8"));
      const repos = {};
      if (parsed?.repos && typeof parsed.repos === "object")
        for (const [key, dir] of Object.entries(parsed.repos))
          if (REPO_KEY.test(key) && typeof dir === "string" && path.isAbsolute(dir)) repos[key] = dir;
      return { enabled: parsed?.enabled === true, repos };
    } catch {
      return { enabled: false, repos: {} };
    }
  }
  persist() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, ...this.state }, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
  status() {
    return {
      enabled: this.state.enabled,
      repos: Object.entries(this.state.repos).map(([key, dir]) => ({ key, path: dir })),
    };
  }
  setEnabled(enabled) {
    this.state.enabled = enabled === true;
    this.persist();
    return this.status();
  }
  // Registers a checkout chosen in a native folder dialog. Its key comes from
  // the checkout's own origin remote, never from the caller.
  async addRepo(dir) {
    // Each refusal carries a code so Settings can say what to fix without
    // showing the message itself.
    const refuse = (code, message) => Object.assign(new Error(message), { code });
    if (typeof dir !== "string" || !path.isAbsolute(dir)) throw refuse("video-repo-not-checkout", "Choose a repository folder.");
    const real = await fsp.realpath(dir);
    const top = (await this.git(real, ["rev-parse", "--show-toplevel"]).catch(() => "")).trim();
    if (!top || (await fsp.realpath(top)) !== real)
      throw refuse("video-repo-not-checkout", "Choose the top folder of a git checkout.");
    const key = repoKeyFromRemote(await this.git(real, ["remote", "get-url", "origin"]).catch(() => ""));
    if (!key) throw refuse("video-repo-no-origin", "The checkout needs an origin remote named owner/name.");
    this.state.repos[key] = real;
    this.persist();
    return { key, path: real };
  }
  removeRepo(key) {
    delete this.state.repos[key];
    this.persist();
    return this.status();
  }
  resolveRepo(key) {
    if (typeof key !== "string" || !REPO_KEY.test(key)) return null;
    if (!Object.prototype.hasOwnProperty.call(this.state.repos, key)) return null;
    const dir = this.state.repos[key];
    try {
      const real = fs.realpathSync(dir);
      return real === dir && fs.statSync(real).isDirectory() ? real : null;
    } catch {
      return null;
    }
  }
}

// mkdir -p below `root`, refusing any existing component that is a symlink or
// not a directory, so a checked-in symlink cannot redirect writes.
async function confinedDir(root, parts) {
  let current = root;
  for (const part of parts) {
    if (!part || part === "." || part === ".." || part.includes("/") || part.includes("\\"))
      fail("video_path_refused", "Refused a path outside the video project.");
    current = path.join(current, part);
    try {
      const stat = await fsp.lstat(current);
      if (stat.isSymbolicLink() || !stat.isDirectory())
        fail("video_path_refused", "Refused a symlinked or non-directory video path.");
    } catch (error) {
      if (error instanceof VideoToolError) throw error;
      if (error?.code !== "ENOENT") throw error;
      await fsp.mkdir(current, { mode: 0o755 });
    }
  }
  return current;
}

// A path an engine reported must stay inside one of the allowed roots.
function insideRoots(file, roots) {
  if (typeof file !== "string" || !file) return null;
  for (const root of roots) {
    const resolved = path.resolve(root, file);
    if (resolved === root || resolved.startsWith(root + path.sep)) {
      try {
        const real = fs.realpathSync(resolved);
        if (real === root || real.startsWith(fs.realpathSync(root) + path.sep)) return real;
      } catch {
        /* missing */
      }
    }
  }
  return null;
}

async function fingerprintDir(dir, limit = 2000) {
  const entries = [];
  async function walk(current, rel) {
    let names;
    try {
      names = await fsp.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    names.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of names) {
      if (entries.length >= limit) return;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full, childRel);
      else if (entry.isFile()) {
        const stat = await fsp.stat(full).catch(() => null);
        if (stat) entries.push(`${childRel}:${stat.size}:${Math.floor(stat.mtimeMs)}`);
      }
    }
  }
  await walk(dir, "");
  return sha256(entries.join("\n"));
}

// What a build reads from the work dir: each recorded scene's frames.json
// and events.json (rewritten by every recording) and the rendered audio. A
// new recording, voice/music render or music/sfx file must start a new build,
// not attach to the last one.
async function fingerprintWork(workDir) {
  const entries = [];
  const recDir = path.join(workDir, "rec");
  const scenes = await fsp.readdir(recDir, { withFileTypes: true }).catch(() => []);
  for (const scene of scenes.filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    for (const name of ["frames.json", "events.json"]) {
      const stat = await fsp.stat(path.join(recDir, scene.name, name)).catch(() => null);
      if (stat) entries.push(`rec/${scene.name}/${name}:${stat.size}:${Math.floor(stat.mtimeMs)}`);
    }
  }
  // audio/ holds the narration and music renders; music/ and sfx/ hold a
  // track or sfx kit the manifest names relative to the work dir (the engine
  // resolves such paths there when the project has none).
  for (const dir of ["audio", "music", "sfx"]) entries.push(`${dir}:${await fingerprintDir(path.join(workDir, dir))}`);
  return sha256(entries.join("\n"));
}

// A committed symlink at a project input would let the engine read, or Video
// Studio write, a file outside the project. Refuse it.
async function refuseLinkedInputs(projectDir) {
  const names = [...PROJECT_INPUTS];
  try {
    for (const entry of await fsp.readdir(path.join(projectDir, "scenes"), { withFileTypes: true }))
      names.push(path.join("scenes", entry.name));
  } catch {
    /* no scenes yet */
  }
  for (const name of names) {
    const stat = await fsp.lstat(path.join(projectDir, name)).catch(() => null);
    if (stat?.isSymbolicLink())
      fail("video_path_refused", `${name} in the video project is a symlink. Video Studio uses regular files only.`);
  }
}

// Writes a regular file in place of `file`: anything else there (a symlink,
// a directory) is refused, and the text lands through a temp file + rename.
async function writeRegularFile(file, text) {
  const stat = await fsp.lstat(file).catch(() => null);
  if (stat && !stat.isFile())
    fail("video_path_refused", `${path.basename(file)} is not a regular file. Video Studio will not write through it.`);
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    await fsp.writeFile(tmp, text, { mode: 0o644, flag: "wx" });
    await fsp.rename(tmp, file);
  } catch (error) {
    await fsp.rm(tmp, { force: true });
    throw error;
  }
}

function textResult(structured) {
  return {
    content: [{ type: "text", text: JSON.stringify(structured) }],
    structuredContent: structured,
  };
}

function errorResult(code, message, extra = {}) {
  return {
    isError: true,
    content: [{ type: "text", text: message }],
    structuredContent: { code, message, ...extra },
  };
}

class VideoService {
  constructor({
    settings,
    userDataDir,
    workRoot = path.join(os.homedir(), ".ditto", "studio"),
    engine = createVideoEngine(),
    localPolicy = null,
    fetchImpl = (...args) => fetch(...args),
    spawnImpl = spawn,
    killImpl = process.kill,
    gitImpl = execGit,
    onChange = () => {},
    now = () => Date.now(),
    jobLimitMs = JOB_LIMIT_MS,
    inlineWaitMs = INLINE_WAIT_MS,
    simReadyMs = SIM_READY_MS,
    quickCallMs = QUICK_CALL_MS,
    uploadTimeoutMs = UPLOAD_TIMEOUT_MS,
    maxRunningJobs = MAX_RUNNING_JOBS,
    allocatePortImpl = freeLoopbackPort,
  } = {}) {
    this.settings = settings || new VideoStudioSettings({ userDataDir });
    this.workRoot = workRoot;
    this.engine = engine;
    this.localPolicy = localPolicy;
    this.fetch = fetchImpl;
    this.spawn = spawnImpl;
    this.kill = killImpl;
    this.git = gitImpl;
    this.onChange = onChange;
    this.now = now;
    this.jobLimitMs = jobLimitMs;
    this.inlineWaitMs = inlineWaitMs;
    this.simReadyMs = simReadyMs;
    this.quickCallMs = quickCallMs;
    this.uploadTimeoutMs = uploadTimeoutMs;
    this.maxRunningJobs = maxRunningJobs;
    this.allocatePort = allocatePortImpl;
    this.quickCalls = new Set(); // AbortControllers of in-flight quick engine calls
    this.delivered = new Map(); // delivery key -> Map(Library path -> artifact id), kept until the delivery finishes
    this.deliveringScopes = new Map(); // repo#slug -> running deliveries; edits wait for them
    this.editingScopes = new Map(); // repo#slug -> running scene/manifest edits; deliveries wait for them
    this.captionInFlight = new Map(); // repo#slug -> in-flight caption generation promise for resolveXMediaPair
    this.refreshCredentials = null;
    this.jobs = new Map();
    this.jobsByKey = new Map();
    this.sims = new Map();
    this.credentials = null; // { token, apiBase }, memory only
    this.accountUid = null; // the signed-in uid the cached artifact ids belong to
    this.closed = false;
  }

  get enabled() {
    return (
      !this.closed &&
      this.settings.status().enabled === true &&
      !this.localPolicy?.status().localStopped
    );
  }

  get tools() {
    return CATALOG;
  }

  status() {
    return {
      ...this.settings.status(),
      active: this.enabled,
      runningJobs: [...this.jobs.values()].filter((job) => job.state === "running").length,
      jobs: [...this.jobs.values()].slice(-STATUS_JOBS).map((job) => this.jobSummary(job)),
      sims: [...this.sims.values()].map((sim) => ({ simId: sim.id, repo: sim.repo, url: sim.url })),
    };
  }

  // What Settings shows: the status, each checkout's committed [simulator]
  // table and the local tools the pipeline needs. Paths stay on this Mac's
  // own renderer; nothing here reaches the relay.
  async details() {
    const status = this.status();
    const repos = await Promise.all(
      status.repos.map(async (entry) => {
        const dir = this.settings.resolveRepo(entry.key);
        return { ...entry, available: !!dir, hasSimulator: dir ? await this.hasSimulator(dir) : false };
      }),
    );
    return { ...status, repos, dependencies: this.dependencyStatus() };
  }

  // Video projects with a finished cut, newest first, across the registered
  // checkouts. Read from the work dir only; nothing is built here.
  async projects() {
    const out = [];
    for (const { key } of this.settings.status().repos) {
      const [owner, name] = key.split("/");
      const repoWork = path.join(this.workRoot, owner, name);
      let slugs = [];
      try {
        slugs = (await fsp.readdir(repoWork, { withFileTypes: true }))
          .filter((entry) => entry.isDirectory() && SLUG.test(entry.name))
          .map((entry) => entry.name);
      } catch {
        continue;
      }
      for (const slug of slugs) {
        const workDir = path.join(repoWork, slug);
        const { mp4, srt } = builtCut({ slug, workDir });
        if (!mp4 || !srt) continue;
        const stat = await fsp.stat(mp4).catch(() => null);
        if (!stat) continue;
        let built = null;
        try {
          built = JSON.parse(await fsp.readFile(path.join(workDir, "build", "result.json"), "utf8"));
        } catch {
          /* fallback cut */
        }
        out.push({
          repo: key,
          slug,
          sizeBytes: stat.size,
          updatedAt: Math.floor(stat.mtimeMs),
          durationSec: Number.isFinite(built?.durationSec) ? built.durationSec : null,
          lufs: Number.isFinite(built?.lufs) ? built.lufs : null,
        });
      }
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  // The finished cut's bytes and captions for the review player on this Mac.
  async readCut(repo, slug) {
    if (!this.enabled) fail("video_studio_disabled", "Video Studio is off on this Mac.");
    const project = await this.project({ repo, slug }, { create: false });
    const { mp4, srt } = builtCut(project);
    if (!mp4 || !srt) fail("video_input_missing", "This video has no finished cut yet.");
    const stat = await fsp.stat(mp4);
    if (stat.size > MAX_UPLOAD_BYTES) fail("video_too_large", "The cut is larger than 25 MiB.");
    const [video, captions] = await Promise.all([fsp.readFile(mp4), fsp.readFile(srt, "utf8")]);
    return { mp4: new Uint8Array(video.buffer, video.byteOffset, video.byteLength), captions };
  }

  async hasSimulator(repoDir) {
    try {
      const text = await this.git(repoDir, ["show", "HEAD:.ditto/config.toml"]);
      const serve = readTomlTable(text, "simulator").serve;
      return typeof serve === "string" && serve.trim().length > 0;
    } catch {
      return false;
    }
  }

  dependencyStatus() {
    return SETUP_DEPENDENCIES.map((name) => {
      let missing = null;
      try {
        missing = this.engine.missing([name]);
      } catch {
        missing = { dependency: name, install: DEPENDENCIES[name]?.install };
      }
      return { name, installed: !missing, install: missing?.install || DEPENDENCIES[name]?.install || "" };
    });
  }

  setEnabled(enabled) {
    const status = this.settings.setEnabled(enabled);
    if (!status.enabled) this.cancelAll("video_studio_disabled");
    this.onChange(this.status());
    return this.status();
  }

  async addRepo(dir) {
    const added = await this.settings.addRepo(dir);
    this.onChange(this.status());
    return added;
  }

  removeRepo(key) {
    this.settings.removeRepo(key);
    for (const sim of [...this.sims.values()]) if (sim.repo === key) this.stopSim(sim.id, "repo_removed");
    this.onChange(this.status());
    return this.status();
  }

  // The relay hands over the signed-in user's token; it is kept in memory and
  // given to the TTS child through its env only.
  setCredentials(credentials) {
    const next =
      credentials && typeof credentials.token === "string" && typeof credentials.apiBase === "string"
        ? { token: credentials.token, apiBase: credentials.apiBase }
        : null;
    // Cached artifact ids belong to the account that uploaded them: revoked
    // credentials or another API (another account's Library) drop them.
    if (!next || next.apiBase !== this.credentials?.apiBase) this.delivered.clear();
    this.credentials = next;
  }

  // The relay names the signed-in account on each link. Jobs, quick calls
  // and simulators belong to the account that started them: when the account
  // changes (or signs out), they are cancelled, so another account's relay
  // never receives their results and narration or Library delivery never
  // runs with the new account's token. Cached artifact ids are dropped.
  setAccount(uid) {
    const next = typeof uid === "string" && uid ? uid : null;
    if (next !== this.accountUid) {
      this.delivered.clear();
      if (this.accountUid) this.cancelAll("account_changed");
    }
    this.accountUid = next;
  }

  // `refresh` asks the relay's token source (the signed-in renderer) for a
  // current token. The relay links with an ID token that lasts about an
  // hour, so every cloud call (TTS, delivery) asks again first.
  setCredentialRefresher(refresh) {
    this.refreshCredentials = typeof refresh === "function" ? refresh : null;
  }

  // The current credentials, refreshed when a source is set. A refresh that
  // fails or times out keeps the last token; a sign-out clears it.
  async freshCredentials() {
    const refresh = this.refreshCredentials;
    if (refresh && this.credentials) {
      try {
        const next = await refresh();
        if (
          next &&
          typeof next.token === "string" &&
          next.token &&
          next.apiBase === this.credentials?.apiBase
        )
          this.credentials = { token: next.token, apiBase: next.apiBase };
      } catch {
        /* keep the last token */
      }
    }
    if (!this.credentials) fail("video_auth_required", "Sign in to Ditto Desktop again.");
    return this.credentials;
  }

  // A quick engine call: aborted by cancelAll (STOP, quit) and bounded, so a
  // hung engine (headless Chromium) cannot keep the relay call open.
  async quickEngine(operation, options, { sim, extraEnv, secrets } = {}) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort("timeout");
    }, this.quickCallMs);
    timer.unref?.();
    this.quickCalls.add(controller);
    const untrack = sim ? this.trackSimCall(sim, controller) : null;
    try {
      return await this.engine.engine(operation, options, {
        signal: controller.signal,
        ...(extraEnv ? { extraEnv, secrets: secrets ?? [] } : {}),
      });
    } catch (error) {
      if (timedOut)
        fail("video_tool_timeout", `The video engine took longer than ${Math.round(this.quickCallMs / 1000)} s.`);
      throw error;
    } finally {
      clearTimeout(timer);
      this.quickCalls.delete(controller);
      untrack?.();
    }
  }

  createSession() {
    if (!this.enabled) throw new Error("Video Studio is off on this Mac.");
    let closed = false;
    return {
      tools: CATALOG,
      call: (name, args) => {
        if (closed) return Promise.resolve(errorResult("video_session_closed", "This turn has ended."));
        return this.call(name, args);
      },
      close: () => {
        closed = true;
      },
    };
  }

  log(name, args, outcome, code, reason) {
    this.localPolicy?.appendLog({
      toolName: name,
      decision: outcome === "denied" ? "refused_locally" : "granted",
      outcome,
      code,
      reason,
      args,
    });
  }

  async call(name, args = {}) {
    if (this.localPolicy?.status().localStopped) {
      this.log(name, args, "denied", "local_stopped", "Local computer control is stopped on this Mac.");
      return errorResult("local_stopped", "Local computer control is stopped on this Mac.");
    }
    if (!this.enabled) {
      this.log(name, args, "denied", "video_studio_disabled", "Video Studio is off on this Mac.");
      return errorResult(
        "video_studio_disabled",
        "Video Studio is off on this Mac. Turn it on in Ditto Desktop settings.",
      );
    }
    if (!TOOL_NAMES.has(name)) return errorResult("video_unknown_tool", "Unsupported video tool.");
    if (
      !args ||
      typeof args !== "object" ||
      Array.isArray(args) ||
      Buffer.byteLength(JSON.stringify(args)) > MAX_ARGS_BYTES
    )
      return errorResult("video_invalid_arguments", "Invalid video tool arguments.");
    const { computer: _computer, ...input } = args;
    try {
      const result = await this.dispatch(name, input);
      this.log(name, input, result.isError ? "failed" : "succeeded", result.structuredContent?.code);
      return result;
    } catch (error) {
      const code =
        error instanceof VideoToolError || error instanceof ToolRunError ? error.code : "video_tool_failed";
      const message =
        error instanceof VideoToolError || error instanceof ToolRunError
          ? error.message
          : "The video tool failed on this Mac.";
      const extra =
        error instanceof VideoToolError
          ? error.extra
          : error instanceof ToolRunError && error.install
            ? { dependency: error.dependency, install: error.install }
            : {};
      this.log(name, input, "failed", code, message);
      return errorResult(code, message, extra);
    }
  }

  async dispatch(name, args) {
    switch (name) {
      case "video_job_status":
        return textResult(await this.jobStatus(args));
      case "video_sim_start":
        return this.simStart(args);
      case "video_sim_stop":
        return textResult(this.simStopTool(args));
      case "video_sim_snapshot":
        return this.simSnapshot(args);
      case "video_sim_control":
        return textResult(await this.simControl(args));
      case "video_scene_write":
        return textResult(await this.sceneWrite(args));
      case "video_manifest_update":
        return textResult(await this.manifestUpdate(args));
      case "video_scene_record":
        return this.sceneRecord(args);
      case "video_voice_render":
        return this.voiceRender(args);
      case "video_voice_list":
        return textResult(await this.voiceList(args));
      case "video_music_render":
        return this.musicRender(args);
      case "video_cut_build":
        return this.cutBuild(args);
      case "video_cut_inspect":
        return this.cutInspect(args);
      case "video_cut_qa":
        return textResult(await this.cutQa(args));
      case "video_post_copy":
        return textResult(await this.postCopy(args));
      case "video_deliver":
        return this.deliver(args);
      default:
        return errorResult("video_unknown_tool", "Unsupported video tool.");
    }
  }

  requireDeps(names) {
    const missing = this.engine.missing(names);
    if (missing)
      fail(
        "video_dependency_missing",
        `${missing.dependency} is not installed on this Mac. Install it with: ${missing.install}`,
        missing,
      );
  }

  // ---- path confinement ----------------------------------------------------

  repoDir(key) {
    if (typeof key !== "string" || !REPO_KEY.test(key))
      fail("video_repo_not_registered", "repo must be an owner/name key registered for Video Studio.");
    const dir = this.settings.resolveRepo(key);
    if (!dir)
      fail(
        "video_repo_not_registered",
        `${key} is not registered for Video Studio on this Mac. Add the checkout in Ditto Desktop.`,
      );
    return dir;
  }

  slugOf(value, field = "slug") {
    if (typeof value !== "string" || !SLUG.test(value))
      fail("video_invalid_slug", `${field} must match ${SLUG.source}.`);
    return value;
  }

  // Resolves {slug, repo?} to the confined project and work dirs. Without
  // `repo` the slug must exist in exactly one registered checkout, or there
  // must be exactly one registered checkout.
  async project(args, { create = true } = {}) {
    const slug = this.slugOf(args.slug);
    let repo = args.repo;
    if (repo === undefined) {
      const repos = this.settings.status().repos.map((entry) => entry.key);
      const owning = repos.filter((key) => {
        const dir = this.settings.resolveRepo(key);
        return dir && fs.existsSync(path.join(dir, ".ditto", "videos", slug));
      });
      if (owning.length === 1) repo = owning[0];
      else if (owning.length === 0 && repos.length === 1) repo = repos[0];
      else
        fail(
          repos.length ? "video_repo_ambiguous" : "video_repo_not_registered",
          repos.length
            ? "Pass repo: this slug matches more than one registered checkout, or none."
            : "Register a repository checkout for Video Studio in Ditto Desktop first.",
        );
    }
    const repoDir = this.repoDir(repo);
    const [owner, name] = repo.split("/");
    const projectDir = create
      ? await confinedDir(repoDir, [".ditto", "videos", slug])
      : path.join(repoDir, ".ditto", "videos", slug);
    await fsp.mkdir(this.workRoot, { recursive: true, mode: 0o700 });
    const workDir = create
      ? await confinedDir(fs.realpathSync(this.workRoot), [owner, name, slug])
      : path.join(this.workRoot, owner, name, slug);
    await refuseLinkedInputs(projectDir);
    return { slug, repo, repoDir, projectDir, workDir };
  }

  async writeScratch(project, name, content) {
    const dir = await confinedDir(project.workDir, ["tmp"]);
    const file = path.join(dir, `${name}-${randomUUID()}.json`);
    await fsp.writeFile(file, content, { mode: 0o600 });
    return file;
  }

  // ---- jobs ----------------------------------------------------------------

  async startJob(tool, scope, keyMaterial, run, { supersede, mode } = {}) {
    const key = `${tool}:${scope}:${sha256(stableStringify(keyMaterial))}`;
    const existingId = this.jobsByKey.get(key);
    const existing = existingId && this.jobs.get(existingId);
    let job = existing && (existing.state === "running" || existing.state === "succeeded") ? existing : null;
    // `supersede` names a lane of jobs that write the same place (for builds,
    // a project's work dir), so they must never run at the same time. A new
    // job in the lane is registered at once and waits for every earlier job
    // in the lane that has not settled (a cancelled job keeps writing until
    // its run stops). A job of the same `mode` on older inputs is cancelled
    // first, since its output is about to be replaced; a job of another mode
    // (a full build before an audio-only one) is waited for, not cancelled.
    // The scan and the registration below have no await between them, so
    // concurrent calls queue up in order instead of racing.
    const lane = supersede === undefined ? undefined : `${tool}:${scope}:${supersede}`;
    let prior = [];
    if (!job && lane) {
      prior = [...this.jobs.values()].filter((candidate) => candidate.lane === lane && !candidate.settled);
      for (const old of prior)
        if (old.state === "running" && old.mode === mode)
          this.cancelJob(old, "video_job_superseded", "A newer run with changed inputs replaced this job.");
    }
    if (!job) {
      // A slot is held from when a job's run starts until the run settles:
      // a job queued behind its lane holds none yet, and a cancelled job keeps
      // its slot until its engine process has actually stopped.
      const running = [...this.jobs.values()].filter(
        (candidate) => !candidate.settled && !candidate.queued,
      ).length;
      if (running >= this.maxRunningJobs)
        fail(
          "video_job_busy",
          `At most ${this.maxRunningJobs} video jobs run at once. Wait for one to finish (video_job_status).`,
        );
      const controller = new AbortController();
      job = {
        id: `job_${randomUUID().replace(/-/g, "")}`,
        key,
        lane,
        mode,
        tool,
        scope,
        state: "running",
        progress: undefined,
        result: undefined,
        error: undefined,
        startedAt: this.now(),
        finishedAt: undefined,
        controller,
        waiters: new Set(),
        queued: prior.length > 0,
      };
      this.jobs.set(job.id, job);
      this.jobsByKey.set(key, job.id);
      // The 30-minute limit counts from when the run starts, not from when the
      // job was queued behind its lane.
      let timer;
      job.done = Promise.resolve()
        .then(() => Promise.all(prior.map((old) => old.done)))
        .then(() => {
          job.queued = false;
          if (controller.signal.aborted)
            throw new VideoToolError("video_job_cancelled", String(controller.signal.reason || "cancelled"));
          timer = setTimeout(
            () => this.cancelJob(job, "video_job_timeout", "The job hit its 30 minute limit."),
            this.jobLimitMs,
          );
          timer.unref?.();
          return run({ signal: controller.signal, progress: (value) => (job.progress = value) });
        })
        .then(
          (result) => this.finishJob(job, "succeeded", { result }),
          (error) => {
            if (job.state !== "running") return;
            const code = error?.code || "video_tool_failed";
            const message =
              error instanceof VideoToolError || error instanceof ToolRunError
                ? error.message
                : "The video job failed on this Mac.";
            const extra =
              error instanceof ToolRunError && error.install
                ? { install: error.install }
                : error instanceof VideoToolError
                  ? { ...error.extra }
                  : {};
            this.finishJob(job, "failed", { error: { code, message, ...extra } });
          },
        )
        .finally(() => {
          clearTimeout(timer);
          job.settled = true;
        });
      this.pruneJobs();
    }
    await this.waitJob(job, this.inlineWaitMs);
    return job;
  }

  finishJob(job, state, { result, error } = {}) {
    if (job.state !== "running") return;
    job.state = state;
    job.result = result;
    job.error = error;
    job.finishedAt = this.now();
    job.progress = state === "succeeded" ? 1 : job.progress;
    for (const wake of job.waiters) wake();
    job.waiters.clear();
  }

  cancelJob(job, code, message) {
    if (job.state !== "running") return;
    this.finishJob(job, "cancelled", { error: { code, message } });
    job.controller.abort(message);
  }

  waitJob(job, ms) {
    if (job.state !== "running" || ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        job.waiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      timer.unref?.();
      job.waiters.add(done);
    });
  }

  pruneJobs() {
    const finished = [...this.jobs.values()].filter((job) => job.state !== "running");
    for (const job of finished.slice(0, Math.max(0, finished.length - MAX_FINISHED_JOBS))) {
      this.jobs.delete(job.id);
      if (this.jobsByKey.get(job.key) === job.id) this.jobsByKey.delete(job.key);
    }
  }

  // A job as the Studio view sees it: no results with paths, no messages.
  jobSummary(job) {
    const [repo, slug] = String(job.scope || "").split("#");
    return {
      jobId: job.id,
      tool: job.tool,
      repo: repo || null,
      slug: slug || null,
      state: job.state,
      progress: typeof job.progress === "number" ? job.progress : null,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt ?? null,
      ...(job.error
        ? { error: { code: job.error.code, ...(job.error.install ? { install: job.error.install } : {}) } }
        : {}),
    };
  }

  jobView(job) {
    return {
      jobId: job.id,
      state: job.state,
      ...(job.progress !== undefined ? { progress: job.progress } : {}),
      ...(job.result !== undefined ? { result: job.result } : {}),
      ...(job.error !== undefined ? { error: job.error } : {}),
    };
  }

  // A job tool answers with the final result when it finished inline, else
  // with {jobId, state: "running"}.
  jobResult(job) {
    if (job.state === "succeeded") return textResult({ jobId: job.id, state: job.state, ...job.result });
    if (job.state === "running")
      return textResult({ jobId: job.id, state: "running", ...(job.progress !== undefined ? { progress: job.progress } : {}) });
    return errorResult(job.error?.code || "video_tool_failed", job.error?.message || "The video job failed.", {
      jobId: job.id,
      state: job.state,
      ...(job.error?.install ? { install: job.error.install } : {}),
    });
  }

  async jobStatus(args) {
    if (typeof args.jobId !== "string" || !JOB_ID.test(args.jobId))
      fail("video_job_not_found", "Unknown jobId.");
    const job = this.jobs.get(args.jobId);
    if (!job) fail("video_job_not_found", "Unknown jobId. Jobs end when Ditto Desktop quits.");
    const waitSec = Number.isFinite(args.waitSec) ? Math.max(0, Math.min(MAX_WAIT_SEC, args.waitSec)) : 0;
    await this.waitJob(job, waitSec * 1000);
    return this.jobView(job);
  }

  // Cancels every running job and stops every simulator. Called on local
  // STOP, Stop all, relay stop, Video Studio off and app quit.
  cancelAll(reason = "cancelled") {
    for (const job of this.jobs.values())
      this.cancelJob(job, "video_job_cancelled", `Cancelled: ${reason}.`);
    for (const controller of this.quickCalls) controller.abort(`Cancelled: ${reason}.`);
    for (const sim of [...this.sims.values()]) this.stopSim(sim.id, reason);
  }

  async close() {
    this.cancelAll("app_quit");
    this.closed = true;
    this.credentials = null;
  }

  // ---- simulator -----------------------------------------------------------

  async simulatorConfig(repoDir) {
    // Read the committed blob, not the working tree, so an uncommitted edit
    // cannot change what runs.
    let text;
    try {
      text = await this.git(repoDir, ["show", "HEAD:.ditto/config.toml"]);
    } catch {
      fail("video_sim_config_missing", "The repo has no committed .ditto/config.toml with a [simulator] table.");
    }
    const config = readTomlTable(text, "simulator");
    if (typeof config.serve !== "string" || !config.serve.trim())
      fail("video_sim_config_missing", "[simulator] in .ditto/config.toml needs a serve command.");
    const build = typeof config.build === "string" && config.build.trim() ? config.build : null;
    // `serve = "... --port {port}"`: Desktop picks a free loopback port and
    // serves there. Without {port}, the explicit (or default) url is used.
    const usesPort = config.serve.includes("{port}");
    // A build that bakes in {port} needs serve to bind that same port;
    // otherwise the simulator would be probed where nothing listens.
    if (!usesPort && build?.includes("{port}"))
      fail("video_sim_config_invalid", "[simulator] build uses {port}, so serve must bind {port} too.");
    const url = typeof config.url === "string" ? config.url : DEFAULT_SIM_URL;
    if (!usesPort && !isLoopbackHttpUrl(url))
      fail("video_sim_config_invalid", "[simulator] url must be an http://127.0.0.1 or localhost URL.");
    // Without `ready`, readiness is the configured url itself (path kept).
    const ready = config.ready === undefined ? null : config.ready;
    if (ready !== null && (typeof ready !== "string" || !SIM_READY_PATH.test(ready)))
      fail("video_sim_config_invalid", '[simulator] ready must be a path on the simulator, such as "/__ditto_sim/health".');
    const head = (await this.git(repoDir, ["rev-parse", "HEAD"]).catch(() => "")).trim();
    return {
      build,
      serve: config.serve,
      usesPort,
      url: usesPort ? null : url,
      ready,
      controlApiVersion: Number.isInteger(config.control_api_version) ? config.control_api_version : 1,
      fingerprint: sha256(`${head}\n${text}`),
    };
  }

  spawnShell(command, cwd, signal) {
    // The simulator gets no secrets: a fixed env allowlist only.
    const child = this.spawn("/bin/sh", ["-c", command], {
      cwd,
      env: childEnv({ CI: "1" }),
      detached: true,
      stdio: "ignore",
    });
    const killTree = (sig) => {
      try {
        this.kill(-child.pid, sig);
      } catch {
        try {
          child.kill(sig);
        } catch {
          /* gone */
        }
      }
    };
    if (signal) {
      const onAbort = () => killTree("SIGTERM");
      signal.addEventListener("abort", onAbort, { once: true });
      child.once("close", () => signal.removeEventListener("abort", onAbort));
    }
    return { child, killTree };
  }

  runShell(command, cwd, signal) {
    return new Promise((resolve, reject) => {
      const { child } = this.spawnShell(command, cwd, signal);
      child.once("error", () => reject(new VideoToolError("video_sim_build_failed", "The build command could not start.")));
      child.once("close", (code) =>
        signal?.aborted
          ? reject(new VideoToolError("video_job_cancelled", "Cancelled."))
          : code === 0
            ? resolve()
            : reject(new VideoToolError("video_sim_build_failed", `The [simulator] build command exited with ${code}.`)),
      );
    });
  }

  async waitForUrl(url, signal, child) {
    const deadline = this.now() + this.simReadyMs;
    while (this.now() < deadline) {
      if (signal.aborted) fail("video_job_cancelled", "Cancelled.");
      if (child.exitCode !== null && child.exitCode !== undefined)
        fail("video_sim_serve_failed", `The [simulator] serve command exited with ${child.exitCode}.`);
      try {
        const response = await this.fetch(url, { signal: AbortSignal.timeout(2000) });
        if (response.ok) return;
      } catch {
        /* not up yet */
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    fail(
      "video_sim_serve_failed",
      `The simulator did not answer ${new URL(url).pathname} with a 2xx status within ${Math.round(this.simReadyMs / 1000)} seconds. Set [simulator] ready to a path it serves.`,
    );
  }

  async simStart(args) {
    const repoDir = this.repoDir(args.repo);
    if (args.scenario !== undefined && (typeof args.scenario !== "string" || !SLUG.test(args.scenario)))
      fail("video_invalid_arguments", "scenario must match the slug pattern.");
    const config = await this.simulatorConfig(repoDir);
    const deps = usesNodeTooling(config.build, config.serve) ? missingNodeModules(repoDir) : null;
    if (deps)
      fail(
        "video_dependency_missing",
        `The checkout has ${deps.lockfile} but no node_modules. Install its dependencies in the repo first: ${deps.install}`,
        { dependency: "node_modules", install: deps.install },
      );
    const job = await this.startJob(
      "video_sim_start",
      args.repo,
      { scenario: args.scenario ?? null, inputs: config.fingerprint },
      async ({ signal }) => {
        let { build, serve, url: baseUrl } = config;
        const scenario = args.scenario ?? null;
        // Stop only what this start replaces: with a build, every simulator
        // of the repo (the rebuild rewrites what they serve); one at the same
        // fixed url (it would answer for this one); and one of the repo in
        // the same scenario and config. A serve-only start on its own {port}
        // leaves the repo's other simulators running.
        for (const sim of [...this.sims.values()]) {
          const sameRepo = sim.repo === args.repo;
          const replaced =
            (sameRepo && !!build) ||
            (baseUrl !== null && sim.baseUrl === baseUrl) ||
            (sameRepo && sim.scenario === scenario && sim.fingerprint === config.fingerprint);
          if (replaced) this.stopSim(sim.id, "replaced");
        }
        let hold = null;
        if (config.usesPort) {
          try {
            hold = portHold(await this.allocatePort());
          } catch {
            fail("video_sim_serve_failed", "No free local port for the simulator.");
          }
          const { port } = hold;
          if (!Number.isInteger(port) || port < 1 || port > 65535) {
            await hold.release();
            fail("video_sim_serve_failed", "No free local port for the simulator.");
          }
          baseUrl = `http://127.0.0.1:${port}`;
          serve = serve.replaceAll("{port}", String(port));
          build = build?.replaceAll("{port}", String(port)) ?? null;
        }
        try {
          if (signal.aborted) fail("video_job_cancelled", "Cancelled.");
          if (build) await this.runShell(build, repoDir, signal);
        } finally {
          // Held through the build; freed only now, right before serve binds it.
          await hold?.release();
        }
        const { child, killTree } = this.spawnShell(serve, repoDir, null);
        const id = `sim_${randomUUID().replace(/-/g, "")}`;
        const url = new URL(baseUrl);
        if (args.scenario) url.searchParams.set("scenario", args.scenario);
        const sim = {
          id,
          repo: args.repo,
          url: url.toString(),
          baseUrl,
          scenario,
          fingerprint: config.fingerprint,
          child,
          killTree,
          jobKey: null,
        };
        this.sims.set(id, sim);
        child.once("close", () => this.stopSim(id, "exited"));
        try {
          // Readiness is a 2xx at `ready`, or at the configured url itself
          // (its path kept) when `ready` is unset. A simulator whose root is
          // not a page names a route that is, e.g. its health check.
          const probe = config.ready ? new URL(config.ready, baseUrl) : new URL(baseUrl);
          await this.waitForUrl(probe.toString(), signal, child);
        } catch (error) {
          this.stopSim(id, "failed");
          throw error;
        }
        return { simId: id, url: sim.url, controlApiVersion: config.controlApiVersion };
      },
    );
    // A stopped simulator must not satisfy a later identical start.
    const sim = job.result?.simId && this.sims.get(job.result.simId);
    if (sim) sim.jobKey = job.key;
    if (job.state === "succeeded" && !sim) {
      // The simulator exited after it answered. Starting again would rerun the
      // same commands, so report it and let the agent decide.
      if (this.jobsByKey.get(job.key) === job.id) this.jobsByKey.delete(job.key);
      fail("video_sim_serve_failed", "The simulator exited right after it started. Check its serve command.");
    }
    return this.jobResult(job);
  }

  stopSim(id, _reason) {
    const sim = this.sims.get(id);
    if (!sim) return false;
    this.sims.delete(id);
    if (sim.jobKey && this.jobsByKey.get(sim.jobKey)) {
      const job = this.jobs.get(this.jobsByKey.get(sim.jobKey));
      if (job?.result?.simId === id) this.jobsByKey.delete(sim.jobKey);
    }
    // The control journal is this simulator's state; a new one starts clean.
    // An engine call still running could write it again, so stop those calls
    // and remove the journal once more after they have settled.
    const removeJournal = () => {
      if (!sim.journal) return;
      try {
        fs.rmSync(sim.journal, { force: true });
      } catch {
        /* already gone */
      }
    };
    removeJournal();
    const inflight = [...(sim.calls?.values() || [])];
    for (const call of inflight) call.controller.abort("The simulator stopped.");
    if (inflight.length) void Promise.allSettled(inflight.map((call) => call.settled)).then(removeJournal);
    sim.killTree("SIGTERM");
    const timer = setTimeout(() => sim.killTree("SIGKILL"), 5000);
    timer.unref?.();
    return true;
  }

  // Registers an engine call that uses this simulator's journal; returns the
  // function that ends it.
  trackSimCall(sim, controller) {
    if (!sim.calls) sim.calls = new Set();
    let done;
    const call = { controller, settled: new Promise((resolve) => (done = resolve)) };
    sim.calls.add(call);
    return () => {
      sim.calls.delete(call);
      done();
    };
  }

  sim(simId) {
    if (typeof simId !== "string" || !SIM_ID.test(simId)) fail("video_sim_not_found", "Unknown simId.");
    const sim = this.sims.get(simId);
    if (!sim) fail("video_sim_not_found", "That simulator is not running. Start it with video_sim_start.");
    return sim;
  }

  simStopTool(args) {
    this.sim(args.simId);
    return { ok: this.stopSim(args.simId, "stopped") };
  }

  async imageContent(file, workDir) {
    const real = insideRoots(file, [workDir]);
    if (!real) fail("video_tool_failed", "The engine returned an image outside the work dir.");
    let out = real;
    try {
      if ((await fsp.stat(real)).size > MAX_IMAGE_BYTES)
        out = await this.engine.shrinkJpeg(real, `${real}.small.jpg`, MAX_IMAGE_BYTES);
      const data = await fsp.readFile(out);
      if (data.length > MAX_IMAGE_BYTES) fail("video_result_too_large", "The image is larger than 1 MiB.");
      return { type: "image", mimeType: "image/jpeg", data: data.toString("base64") };
    } finally {
      // The resized copy lives beside the capture; never leave it behind.
      await fsp.rm(`${real}.small.jpg`, { force: true });
    }
  }

  async simScratch(sim) {
    const [owner, name] = sim.repo.split("/");
    await fsp.mkdir(this.workRoot, { recursive: true, mode: 0o700 });
    const workDir = await confinedDir(fs.realpathSync(this.workRoot), [owner, name, "_sim"]);
    // One control journal per running simulator: the engine replays it on
    // every fresh page (see video-engine.cjs).
    sim.journal = path.join(workDir, `${sim.id}.journal.jsonl`);
    return { workDir, journal: sim.journal };
  }

  async simSnapshot(args) {
    const sim = this.sim(args.simId);
    if (args.route !== undefined && (typeof args.route !== "string" || !args.route.startsWith("/") || args.route.startsWith("//")))
      fail("video_invalid_arguments", "route must be an app path starting with /.");
    this.requireDeps(["video-engine", "chromium"]);
    const scratch = await this.simScratch(sim);
    const out = path.join(scratch.workDir, `snapshot-${randomUUID()}.jpg`);
    const result = await this.quickEngine(
      "simSnapshot",
      {
        url: sim.baseUrl,
        route: args.route,
        out,
        maxBytes: MAX_IMAGE_BYTES,
        journal: scratch.journal,
        scenario: sim.scenario,
      },
      { sim },
    );
    const image = await this.imageContent(result.screenshot || out, scratch.workDir);
    await fsp.rm(out, { force: true });
    const structured = { a11yTree: result.a11yTree ?? null, inflight: result.inflight ?? [] };
    return { content: [{ type: "text", text: JSON.stringify(structured) }, image], structuredContent: structured };
  }

  async simControl(args) {
    const sim = this.sim(args.simId);
    if (!SIM_OPS.has(args.op)) fail("video_invalid_arguments", `op must be one of ${[...SIM_OPS].join(", ")}.`);
    if (args.args !== undefined && (typeof args.args !== "object" || args.args === null))
      fail("video_invalid_arguments", "args must be an object.");
    this.requireDeps(["video-engine", "chromium"]);
    const scratch = await this.simScratch(sim);
    const argsFile = await this.writeScratch(scratch, "control", JSON.stringify(args.args ?? {}));
    try {
      const result = await this.quickEngine(
        "simControl",
        { url: sim.baseUrl, op: args.op, argsFile, journal: scratch.journal, scenario: sim.scenario },
        { sim },
      );
      return { ok: result.ok === true, ...(result.state !== undefined ? { state: result.state } : {}) };
    } finally {
      await fsp.rm(argsFile, { force: true });
    }
  }

  // ---- project tools -------------------------------------------------------

  async sceneWrite(args) {
    if (typeof args.scene !== "string" || !SCENE_NAME.test(args.scene))
      fail("video_invalid_slug", `scene must match ${SCENE_NAME.source}.`);
    const scene = args.scene;
    if (!Array.isArray(args.steps) || args.steps.length === 0 || args.steps.length > 500)
      fail("video_invalid_arguments", "steps must be a non-empty array of at most 500 steps.");
    this.requireDeps(["video-engine"]);
    const project = await this.project(args);
    const release = this.holdEdit(project);
    try {
      const stepsFile = await this.writeScratch(project, "steps", JSON.stringify(args.steps));
      try {
        const result = await this.quickEngine("sceneCompile", { project: project.projectDir, scene, stepsFile });
        const real = insideRoots(result.file, [project.projectDir]);
        if (!real) fail("video_path_refused", "The engine wrote outside the video project.");
        return { file: path.relative(project.repoDir, real) };
      } finally {
        await fsp.rm(stepsFile, { force: true });
      }
    } finally {
      release();
    }
  }

  async manifestUpdate(args) {
    if (!Array.isArray(args.jsonPatch) || args.jsonPatch.length === 0)
      fail("video_invalid_arguments", "jsonPatch must be a non-empty RFC 6902 array.");
    this.requireDeps(["video-engine"]);
    const project = await this.project(args);
    const release = this.holdEdit(project);
    try {
      const patchFile = await this.writeScratch(project, "patch", JSON.stringify(args.jsonPatch));
      try {
        const result = await this.quickEngine("manifestPatch", { project: project.projectDir, patchFile });
        return { ok: result.ok === true, errors: Array.isArray(result.errors) ? result.errors : [] };
      } finally {
        await fsp.rm(patchFile, { force: true });
      }
    } finally {
      release();
    }
  }

  // A delivery reads video.json once and audits that snapshot, so while one
  // runs its video takes no scene or manifest edits, and a delivery does not
  // start while an edit is still writing. Each returns its release.
  holdEdit(project) {
    const scope = `${project.repo}#${project.slug}`;
    if (this.deliveringScopes.has(scope))
      fail(
        "video_project_busy",
        "This video is being delivered. Edit it once video_deliver finishes (video_job_status).",
      );
    return holdScope(this.editingScopes, scope);
  }

  holdDelivery(project) {
    const scope = `${project.repo}#${project.slug}`;
    if (this.editingScopes.has(scope))
      fail("video_project_busy", "A scene or video.json edit of this video is still running. Deliver once it finishes.");
    return holdScope(this.deliveringScopes, scope);
  }

  async sceneRecord(args) {
    const sim = this.sim(args.simId);
    if (args.scenes !== undefined && (!Array.isArray(args.scenes) || args.scenes.some((s) => typeof s !== "string" || !SCENE_NAME.test(s))))
      fail("video_invalid_arguments", "scenes must be scene names.");
    const project = await this.project({ ...args, repo: args.repo ?? sim.repo });
    if (project.repo !== sim.repo) fail("video_invalid_arguments", "The simulator belongs to another repo.");
    this.requireDeps(["video-engine", "chromium"]);
    const { journal } = await this.simScratch(sim);
    const inputs = await fingerprintDir(project.projectDir);
    // The journal is the simulator state the recording replays (flags,
    // overrides, …). A control call after a finished recording must record
    // again, not attach to the old job.
    // A sim stop can remove the journal between any check and the read, so
    // a missing file is simply "no state", read in one step.
    const simState = await fsp.readFile(journal).then(sha256, (e) => {
      if (e && e.code === "ENOENT") return null;
      throw e;
    });
    const job = await this.startJob(
      "video_scene_record",
      `${project.repo}#${project.slug}`,
      { simId: sim.id, scenes: args.scenes ?? null, inputs, simState },
      async ({ signal, progress }) => {
        // A cancel that landed before this callback ran has no event left to
        // fire, so check first.
        if (signal.aborted) fail("video_job_cancelled", "Cancelled.");
        // Stopping the simulator also stops a recording that replays its journal.
        const controller = new AbortController();
        const onAbort = () => controller.abort(signal.reason);
        signal.addEventListener("abort", onAbort, { once: true });
        const untrack = this.trackSimCall(sim, controller);
        try {
          const result = await this.engine.engine(
            "record",
            {
              project: project.projectDir,
              work: project.workDir,
              url: sim.baseUrl,
              scenes: args.scenes,
              journal,
              scenario: sim.scenario,
            },
            { signal: controller.signal, onProgress: progress },
          );
          return {
            events: result.events ?? 0,
            durationSec: result.durationSec ?? 0,
            locatorFailures: locatorFailures(result),
          };
        } finally {
          signal.removeEventListener("abort", onAbort);
          untrack();
        }
      },
    );
    return this.jobResult(job);
  }

  async voiceRender(args) {
    const project = await this.project(args);
    this.requireDeps(["video-engine", "uv"]);
    // Only the ditto provider bills the user and needs their token. Kokoro
    // (also the engine's default without a tts block) runs on this Mac, so a
    // local narration works signed out and never sees the token.
    const billed = (await ttsProvider(project.projectDir)) === "ditto";
    if (billed && !this.credentials)
      fail("video_auth_required", "Sign in to Ditto Desktop so narration can bill your account.");
    const inputs = await fingerprintDir(project.projectDir);
    const job = await this.startJob(
      "video_voice_render",
      `${project.repo}#${project.slug}`,
      { inputs },
      async ({ signal, progress }) => {
        // Long sessions outlive the relay's token; fetch a current one.
        const credentials = billed ? await this.freshCredentials() : null;
        return this.engine
          .engine(
            "voice",
            { project: project.projectDir, work: project.workDir },
            {
              signal,
              onProgress: progress,
              // The token reaches the child through its env only.
              ...(credentials ? { extraEnv: voiceEnv(credentials), secrets: [credentials.token] } : {}),
            },
          )
          .then((result) => ({
            lines: Array.isArray(result.lines)
              ? result.lines.map(({ key, durSec, aligned }) => ({ key, durSec, aligned: aligned === true }))
              : [],
            // Reported only when the engine knows what the narration cost.
            ...(typeof result.creditsUsed === "number" ? { creditsUsed: result.creditsUsed } : {}),
          }));
      },
    );
    return this.jobResult(job);
  }

  // Lists voices without a project and without the user's token: the engine
  // sees no credentials (childEnv), so only local and proxy providers list
  // voices; BYOK providers come back unavailable with what they need.
  async voiceList(args) {
    if (args.provider !== undefined && !VOICE_PROVIDERS.includes(args.provider))
      fail("video_invalid_arguments", `provider must be one of: ${VOICE_PROVIDERS.join(", ")}.`);
    if (args.language !== undefined && (typeof args.language !== "string" || !LANGUAGE.test(args.language)))
      fail("video_invalid_arguments", "language must be a BCP-47 code such as en-US.");
    this.requireDeps(["video-engine", "uv"]);
    const result = await this.quickEngine("voices", { provider: args.provider, language: args.language });
    return { providers: Array.isArray(result.providers) ? result.providers : [] };
  }

  async musicRender(args) {
    if (args.strudel !== undefined && (typeof args.strudel !== "string" || args.strudel.length > 60000))
      fail("video_invalid_arguments", "strudel must be Strudel code under 60 KB.");
    if (
      args.seconds !== undefined &&
      (typeof args.seconds !== "number" ||
        !Number.isFinite(args.seconds) ||
        args.seconds <= 0 ||
        args.seconds > MAX_MUSIC_SEC)
    )
      fail("video_invalid_arguments", `seconds must be a number above 0 and at most ${MAX_MUSIC_SEC}.`);
    const project = await this.project(args);
    this.requireDeps(["omnisynth"]);
    const input = path.join(project.projectDir, "music.strudel");
    if (args.strudel !== undefined) await writeRegularFile(input, args.strudel);
    if (!fs.existsSync(input))
      fail("video_input_missing", "The project has no music.strudel. Pass strudel to write one.");
    const audioDir = await confinedDir(project.workDir, ["audio"]);
    const out = path.join(audioDir, "music.wav");
    // The bed covers the narration unless the agent asks for another length,
    // so it never has to be looped by hand.
    const seconds = args.seconds ?? (await voLengthSec(project.workDir));
    const inputs = sha256(await fsp.readFile(input));
    const job = await this.startJob(
      "video_music_render",
      `${project.repo}#${project.slug}`,
      { inputs, seconds },
      async ({ signal }) => {
        const result = await this.engine.omnisynthRender(
          { input, out, ...(seconds !== null ? { seconds } : {}) },
          { signal },
        );
        return {
          file: path.relative(project.workDir, out),
          lufs: result.output?.lufs ?? null,
          durationSec: result.output?.durationSec ?? null,
          targetSec: seconds,
        };
      },
    );
    return this.jobResult(job);
  }

  async cutBuild(args) {
    if (args.audioOnly !== undefined && typeof args.audioOnly !== "boolean")
      fail("video_invalid_arguments", "audioOnly must be a boolean.");
    const project = await this.project(args);
    const audioOnly = args.audioOnly === true;
    // A full build composites the recording into browser chrome, which the
    // engine's chrome stage renders with Chromium; an audio-only remix keeps
    // the picture it already has.
    this.requireDeps(audioOnly ? ["video-engine", "uv", "ffmpeg"] : ["video-engine", "uv", "ffmpeg", "chromium"]);
    const inputs = await fingerprintDir(project.projectDir);
    const work = await fingerprintWork(project.workDir);
    const job = await this.startJob(
      "video_cut_build",
      `${project.repo}#${project.slug}`,
      { audioOnly, inputs, work },
      async ({ signal, progress }) => {
        if (!audioOnly)
          await this.engine.engine(
            "chrome",
            { project: project.projectDir, work: project.workDir },
            { signal, onProgress: progress },
          );
        const result = await this.engine.engine(
          "build",
          { project: project.projectDir, work: project.workDir, audioOnly: args.audioOnly === true },
          { signal, onProgress: progress },
        );
        const mp4 = insideRoots(result.mp4, [project.workDir]);
        const srt = insideRoots(result.srt, [project.workDir]);
        if (!mp4 || !srt) fail("video_tool_failed", "The engine did not write the MP4 and SRT in the work dir.");
        return {
          mp4: path.relative(project.workDir, mp4),
          srt: path.relative(project.workDir, srt),
          durationSec: result.durationSec ?? null,
          lufs: result.lufs ?? null,
        };
      },
      // Full and audio-only builds write the same work dir, so they share one
      // lane and never run at once; a newer build of the same mode replaces
      // one still running on older inputs.
      { supersede: "build", mode: audioOnly ? "audio" : "full" },
    );
    return this.jobResult(job);
  }

  async cutInspect(args) {
    const at = args.at;
    if (
      at !== "scenes" &&
      (!Array.isArray(at) || at.length === 0 || at.length > 24 || at.some((t) => !Number.isFinite(t) || t < 0))
    )
      fail("video_invalid_arguments", 'at must be "scenes" or up to 24 non-negative seconds.');
    const project = await this.project(args);
    this.requireDeps(["video-engine", "ffmpeg"]);
    const out = path.join(await confinedDir(project.workDir, ["tmp"]), `contact-${randomUUID()}.jpg`);
    const result = await this.quickEngine("inspect", {
      project: project.projectDir,
      work: project.workDir,
      at,
      out,
      maxBytes: MAX_IMAGE_BYTES,
    });
    const image = await this.imageContent(result.contactSheet || out, project.workDir);
    await fsp.rm(out, { force: true });
    const structured = { frames: Array.isArray(result.frames) ? result.frames : [] };
    return { content: [{ type: "text", text: JSON.stringify(structured) }, image], structuredContent: structured };
  }

  // The env for a qa run of a manifest snapshot: the signed-in token only
  // when its flag audit reads the Ditto registry. Signed out, or signed out
  // while the token refreshes, qa runs without it and the audit says why.
  async flagAuditEnv(snapshot) {
    if (!snapshot.needsDittoToken || !this.credentials) return {};
    let credentials;
    try {
      credentials = await this.freshCredentials();
    } catch {
      return {};
    }
    return { extraEnv: voiceEnv(credentials), secrets: [credentials.token] };
  }

  // Runs fn with the path of a private copy of the snapshot's video.json,
  // next to the original so its relative paths resolve the same, and removes
  // it after. With no manifest, fn gets undefined and the engine reports it.
  async withManifestSnapshot(project, snapshot, fn) {
    if (snapshot.text === null) return fn(undefined);
    const file = path.join(project.projectDir, `.video.json.snapshot-${randomUUID()}.json`);
    await fsp.writeFile(file, snapshot.text, { mode: 0o600, flag: "wx" });
    try {
      return await fn(file);
    } finally {
      await fsp.rm(file, { force: true });
    }
  }

  async cutQa(args) {
    const project = await this.project(args);
    this.requireDeps(["video-engine", "ffmpeg", "uv"]);
    // One read of video.json: qa, its credentials and the reported visibility
    // all come from the same manifest.
    const snapshot = await readManifestSnapshot(project);
    const env = await this.flagAuditEnv(snapshot);
    const result = await this.withManifestSnapshot(project, snapshot, (manifest) =>
      this.quickEngine(
        "qa",
        { project: project.projectDir, work: project.workDir, ...(manifest ? { manifest } : {}) },
        env,
      ),
    );
    return {
      visibility: snapshot.visibility,
      lufs: result.lufs ?? null,
      overlaps: Array.isArray(result.overlaps) ? result.overlaps : [],
      captionIssues: Array.isArray(result.captionIssues) ? result.captionIssues : [],
      flagAudit: result.flagAudit ?? null,
      durationSec: result.durationSec ?? null,
      ...(typeof result.pass === "boolean" ? { pass: result.pass } : {}),
    };
  }

  // ---- delivery ------------------------------------------------------------

  // Runs qa on the delivery's manifest snapshot and returns the trimmed flag
  // audit. A public cut is refused when the audit cannot run, fails, or the
  // manifest declares no flags; private and Library delivery keep going with
  // what there is. The qa call is bounded like a quick engine call.
  async deliveryFlagAudit(project, snapshot, signal) {
    const { visibility } = snapshot;
    let audit = null;
    let auditError = null;
    const timeout = AbortSignal.timeout(this.quickCallMs);
    try {
      const env = await this.flagAuditEnv(snapshot);
      const result = await this.withManifestSnapshot(project, snapshot, (manifest) =>
        this.engine.engine(
          "qa",
          { project: project.projectDir, work: project.workDir, ...(manifest ? { manifest } : {}) },
          { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, ...(env.extraEnv ? env : {}) },
        ),
      );
      audit = deliveryAuditSummary(result?.flagAudit);
    } catch (e) {
      if (signal?.aborted) fail("video_job_cancelled", "Cancelled.");
      auditError = timeout.aborted
        ? new VideoToolError(
            "video_tool_timeout",
            `The flag audit took longer than ${Math.round(this.quickCallMs / 1000)} s.`,
          )
        : e;
    }
    const error = auditError ? auditError.message || "The flag audit could not run." : "qa reported no flag audit";
    // An audit that did not run says so: what the manifest declares is unknown.
    if (visibility !== "public")
      return audit ?? { pass: false, ran: false, declared: null, registry: null, flags: [], issues: [error] };
    if (!audit) {
      const install = auditError?.install ?? auditError?.extra?.install;
      fail(
        auditError?.code || "video_flag_audit_failed",
        `A public cut needs a flag audit, and it could not run: ${error}`,
        install ? { install } : undefined,
      );
    }
    if (!audit.declared)
      fail(
        "video_flag_audit_failed",
        'A public cut must declare the flags it shows: set "flags" in video.json ([] when it shows none).',
        { flagAudit: audit },
      );
    if (!audit.pass)
      fail(
        "video_flag_audit_failed",
        `This cut shows features that are not generally available: ${audit.issues.join("; ")}. Add a scene lowerThird, record an override with a reason in flags.overrides, or deliver it as private.`,
        { flagAudit: audit },
      );
    return audit;
  }

  // One Library upload, with a token fetched just before it. Cancelling the
  // job aborts it, and a stalled upload ends after uploadTimeoutMs.
  async uploadArtifact(body, signal) {
    if (signal?.aborted) fail("video_job_cancelled", "Cancelled.");
    const credentials = await this.freshCredentials();
    const url = new URL("/api/v5/agents/main/artifacts", credentials.apiBase);
    const timeout = AbortSignal.timeout(this.uploadTimeoutMs);
    let response;
    try {
      response = await this.fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${credentials.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      if (signal?.aborted) fail("video_job_cancelled", "Cancelled.");
      fail("video_deliver_failed", timeout.aborted ? "The Library upload timed out." : "The Library upload failed.");
    }
    let parsed = null;
    try {
      parsed = await response.json();
    } catch {
      /* no body */
    }
    return { status: response.status, ok: response.ok, id: typeof parsed?.id === "string" ? parsed.id : null };
  }

  // One Library upload per path, reusing the id when an earlier attempt of
  // the same delivery already stored it.
  async uploadOnce(done, body, signal, what) {
    const cached = done.get(body.path);
    if (cached) return cached;
    const upload = await this.uploadArtifact(body, signal);
    if (!upload.ok || !upload.id)
      fail(
        upload.status === 401 ? "video_auth_required" : "video_deliver_failed",
        `The Library refused ${what} (HTTP ${upload.status}). Retrying reuses what was already uploaded.`,
      );
    done.set(body.path, upload.id);
    return upload.id;
  }

  // Captions as a real .srt. Backends that do not admit application/x-subrip
  // yet (HTTP 400) keep them as a text artifact, <name>.srt.md.
  async uploadCaptions(done, { file, libraryPath, title, filename, metadata }, signal) {
    for (const p of [libraryPath, `${libraryPath}.md`]) if (done.has(p)) return done.get(p);
    const captions = await fsp.readFile(file);
    const upload = await this.uploadArtifact(
      {
        path: libraryPath,
        title,
        contentBase64: captions.toString("base64"),
        contentType: "application/x-subrip",
        originalFilename: filename,
        metadata,
      },
      signal,
    );
    if (upload.ok && upload.id) {
      done.set(libraryPath, upload.id);
      return upload.id;
    }
    if (upload.status !== 400)
      fail(
        upload.status === 401 ? "video_auth_required" : "video_deliver_failed",
        `The Library refused the SRT (HTTP ${upload.status}). Retrying reuses what was already uploaded.`,
      );
    return this.uploadOnce(
      done,
      { path: `${libraryPath}.md`, title, content: captions.toString("utf8"), metadata: { ...metadata, format: "srt" } },
      signal,
      "the SRT",
    );
  }

  async postCopy(args) {
    const copy = postCopyOf(args);
    const project = await this.project(args);
    const out = await confinedDir(project.workDir, ["out"]);
    await writeRegularFile(path.join(out, POST_COPY_FILE), `${JSON.stringify(copy, null, 2)}\n`);
    return { file: path.join("out", POST_COPY_FILE), ...copy };
  }

  async deliver(args) {
    if (typeof args.title !== "string" || !args.title.trim() || args.title.length > 200)
      fail("video_invalid_arguments", "title must be 1 to 200 characters.");
    const aspects = args.aspects ?? [];
    if (
      !Array.isArray(aspects) ||
      aspects.some((a) => !ASPECTS.includes(a)) ||
      new Set(aspects).size !== aspects.length
    )
      fail("video_invalid_arguments", `aspects must list distinct values from ${ASPECTS.join(", ")}.`);
    if (args.thumbnail !== undefined && typeof args.thumbnail !== "boolean")
      fail("video_invalid_arguments", "thumbnail must be true or false.");
    const thumbnail = args.thumbnail !== false;
    if (args.thumbnailAt !== undefined && !(Number.isFinite(args.thumbnailAt) && args.thumbnailAt >= 0))
      fail("video_invalid_arguments", "thumbnailAt must be a non-negative number of seconds.");
    const project = await this.project(args, { create: false });
    const { mp4, srt } = builtCut(project);
    if (!mp4 || !srt) fail("video_input_missing", "Build the cut with video_cut_build before delivering it.");
    if (!this.credentials) fail("video_auth_required", "Sign in to Ditto Desktop to deliver to your Library.");
    // Held until the job starts (the job holds its own while it runs), so no
    // scene or manifest edit lands between this read of video.json and the
    // upload. The audit, visibility and credentials all use this snapshot.
    const release = this.holdDelivery(project);
    try {
      return await this.deliverHeld(args, project, { mp4, srt, aspects, thumbnail });
    } finally {
      release();
    }
  }

  async deliverHeld(args, project, { mp4, srt, aspects, thumbnail }) {
    const snapshot = await readManifestSnapshot(project);
    const { visibility } = snapshot;
    // A public cut is audited before anything uploads, so qa's tools must be here.
    if (visibility === "public") this.requireDeps(["video-engine", "ffmpeg", "uv"]);
    else if (aspects.length || thumbnail) this.requireDeps(["video-engine", "ffmpeg"]);
    const [mp4Stat, srtStat] = await Promise.all([fsp.stat(mp4), fsp.stat(srt)]);
    if (mp4Stat.size > MAX_UPLOAD_BYTES)
      fail("video_too_large", "The MP4 is larger than the 25 MiB Library upload limit.");
    const copyFile = insideRoots(path.join("out", POST_COPY_FILE), [project.workDir]);
    let copy = null;
    if (copyFile && fs.existsSync(copyFile)) {
      try {
        copy = postCopyOf(JSON.parse(await fsp.readFile(copyFile, "utf8")));
      } catch {
        fail("video_input_invalid", "out/post-copy.json is not valid post copy. Save it again with video_post_copy.");
      }
    }
    const inputs = [
      `${mp4Stat.size}:${Math.floor(mp4Stat.mtimeMs)}:${srtStat.size}:${Math.floor(srtStat.mtimeMs)}`,
      aspects.join(","),
      thumbnail ? `thumb@${args.thumbnailAt ?? "auto"}` : "nothumb",
      copy ? sha256(stableStringify(copy)) : "nocopy",
      // The flag audit's inputs: a changed visibility or manifest is a new
      // delivery, so its artifacts are not reused with a stale audit.
      `${visibility}:${snapshot.text === null ? "nomanifest" : sha256(snapshot.text)}`,
    ].join("|");
    // A retry of the same delivery reuses the artifacts it already made.
    const deliveryKey = `${project.repo}#${project.slug}:${sha256(`${args.title}\n${inputs}`)}`;
    const job = await this.startJob(
      "video_deliver",
      `${project.repo}#${project.slug}`,
      { title: args.title, inputs },
      async ({ signal, progress }) => {
        const releaseJob = holdScope(this.deliveringScopes, `${project.repo}#${project.slug}`);
        try {
          return await this.deliverJob(args, project, { mp4, srt, aspects, thumbnail, copy, snapshot, deliveryKey }, { signal, progress });
        } finally {
          releaseJob();
        }
      },
    );
    return this.jobResult(job);
  }

  async deliverJob(args, project, { mp4, srt, aspects, thumbnail, copy, snapshot, deliveryKey }, { signal, progress }) {
    const { visibility } = snapshot;
    // The flag audit of this cut, run now so it matches what uploads and
    // before anything reframes or uploads. Private and Library delivery
    // attach it whatever it says; a public cut is refused unless it passes
    // (and the manifest declares flags).
    const flagAudit = await this.deliveryFlagAudit(project, snapshot, signal);
    const folder = `videos/${project.slug}`;
    const base = `${folder}/${project.slug}`;
    // Every artifact of the delivery carries the audit and visibility.
    const metadata = { source: "video_studio", slug: project.slug, visibility, flagAudit };
    // A retry reuses what an earlier attempt uploaded only when its audit
    // matches, so the MP4 and SRT of one delivery never carry different
    // audits; a changed audit uploads everything again.
    const doneKey = `${deliveryKey}:${sha256(stableStringify(auditIdentity(flagAudit)))}`;
    if (!this.delivered.has(doneKey)) this.delivered.set(doneKey, new Map());
    const done = this.delivered.get(doneKey);
    const engineCtx = { signal, onProgress: progress };
    const where = { project: project.projectDir, work: project.workDir };

    const mp4ArtifactId = await this.uploadOnce(
      done,
      {
        path: `${base}.mp4`,
        title: args.title,
        contentBase64: (await fsp.readFile(mp4)).toString("base64"),
        contentType: "video/mp4",
        originalFilename: `${project.slug}.mp4`,
        metadata,
      },
      signal,
      "the MP4",
    );
    const srtArtifactId = await this.uploadCaptions(
      done,
      {
        file: srt,
        libraryPath: `${base}.srt`,
        title: `${args.title} (captions)`,
        filename: `${project.slug}.srt`,
        metadata,
      },
      signal,
    );

    const cuts = [];
    for (const aspect of aspects) {
      const tag = ASPECT_SLUG[aspect];
      const cutPath = `${base}-${tag}.mp4`;
      const known = done.get(cutPath);
      let warnings = [];
      let cutMp4Id = known;
      let cutSrtId = done.get(`${base}-${tag}.srt`) ?? done.get(`${base}-${tag}.srt.md`) ?? null;
      if (!known || !cutSrtId) {
        const result = await this.engine.engine("reframe", { ...where, aspect }, engineCtx);
        warnings = Array.isArray(result.warnings) ? result.warnings : [];
        const cutFile = insideRoots(result.mp4, [project.workDir]);
        if (!cutFile) fail("video_tool_failed", `The engine did not write the ${aspect} cut in the work dir.`);
        if ((await fsp.stat(cutFile)).size > MAX_UPLOAD_BYTES)
          fail("video_too_large", `The ${aspect} cut is larger than the 25 MiB Library upload limit.`);
        cutMp4Id = await this.uploadOnce(
          done,
          {
            path: cutPath,
            title: `${args.title} (${aspect})`,
            contentBase64: (await fsp.readFile(cutFile)).toString("base64"),
            contentType: "video/mp4",
            originalFilename: `${project.slug}-${tag}.mp4`,
            metadata: { ...metadata, aspect },
          },
          signal,
          `the ${aspect} cut`,
        );
        const cutSrt = result.srt ? insideRoots(result.srt, [project.workDir]) : null;
        cutSrtId = cutSrt
          ? await this.uploadCaptions(
              done,
              {
                file: cutSrt,
                libraryPath: `${base}-${tag}.srt`,
                title: `${args.title} (${aspect} captions)`,
                filename: `${project.slug}-${tag}.srt`,
                metadata: { ...metadata, aspect },
              },
              signal,
            )
          : null;
      }
      cuts.push({ aspect, mp4ArtifactId: cutMp4Id, srtArtifactId: cutSrtId, warnings });
    }

    let thumbnails = null;
    if (thumbnail) {
      const thumbs = [
        { key: "landscape", libraryPath: `${base}-thumb.jpg`, label: "cover" },
        { key: "portrait", libraryPath: `${base}-thumb-9x16.jpg`, label: "9:16 cover" },
      ];
      if (thumbs.some((x) => !done.has(x.libraryPath))) {
        const result = await this.engine.engine(
          "thumbnail",
          { ...where, at: args.thumbnailAt },
          engineCtx,
        );
        for (const x of thumbs) {
          const file = insideRoots(result[x.key], [project.workDir]);
          if (!file) fail("video_tool_failed", "The engine did not write the thumbnails in the work dir.");
          await this.uploadOnce(
            done,
            {
              path: x.libraryPath,
              title: `${args.title} (${x.label})`,
              contentBase64: (await fsp.readFile(file)).toString("base64"),
              contentType: "image/jpeg",
              originalFilename: path.basename(x.libraryPath),
              metadata: { ...metadata, thumbnail: x.key },
            },
            signal,
            `the ${x.label}`,
          );
        }
      }
      thumbnails = Object.fromEntries(thumbs.map((x) => [x.key, done.get(x.libraryPath)]));
    }

    const postCopyArtifactId = copy
      ? await this.uploadOnce(
          done,
          {
            path: `${folder}/post-copy.md`,
            title: `${args.title} (post copy)`,
            content: postCopyMarkdown(copy),
            metadata: { ...metadata, format: "post-copy", postCopy: copy },
          },
          signal,
          "the post copy",
        )
      : null;

    this.delivered.delete(doneKey);
    return {
      folder: `${folder}/`,
      mp4ArtifactId,
      srtArtifactId,
      ...(aspects.length ? { cuts } : {}),
      ...(thumbnails ? { thumbnails } : {}),
      postCopyArtifactId,
      visibility,
      flagAudit,
    };
  }

  // Resolves a built Video Studio cut (MP4 + SRT) for device-local X media
  // upload. If the SRT sidecar is missing, generates it locally via
  // `video-engine captions`. Returns local file paths ONLY for the on-device
  // main-process uploader and a separate cloud-safe descriptor (no raw host
  // paths) for the approval card.
  async resolveXMediaPair({ slug, repo, languageCode = "EN", displayName = "English" } = {}) {
    const project = await this.project({ slug, repo }, { create: false });
    let { mp4, srt } = builtCut(project);
    if (!mp4) fail("video_input_missing", "Build the cut with video_cut_build before attaching it to an X post.");
    if (!srt) {
      const scope = `${project.repo}#${project.slug}`;
      let pending = this.captionInFlight.get(scope);
      if (!pending) {
        this.requireDeps(["video-engine", "uv"]);
        const run = (async () => {
          try {
            const generated = await this.quickEngine("captions", {
              project: project.projectDir,
              work: project.workDir,
            });
            const resolvedSrt = insideRoots(generated?.srt, [project.workDir]);
            if (!resolvedSrt) fail("video_tool_failed", "The engine did not write the SRT file inside the work dir.");
            return resolvedSrt;
          } finally {
            if (this.captionInFlight.get(scope) === run) {
              this.captionInFlight.delete(scope);
            }
          }
        })();
        this.captionInFlight.set(scope, run);
        pending = run;
      }
      srt = await pending;
    }
    const [mp4Stat, srtStat] = await Promise.all([fsp.stat(mp4), fsp.stat(srt)]);
    let durationSec = null;
    try {
      const built = JSON.parse(fs.readFileSync(path.join(project.workDir, "build", "result.json"), "utf8"));
      if (typeof built?.durationSec === "number" && Number.isFinite(built.durationSec)) durationSec = built.durationSec;
    } catch {
      /* optional duration metadata */
    }
    const normLang = String(languageCode || "EN")
      .trim()
      .split(/[-_]/)[0]
      .toUpperCase();
    return {
      workDir: project.workDir,
      mp4Path: mp4,
      srtPath: srt,
      descriptor: {
        fileId: `video_studio:${project.repo}:${project.slug}:mp4`,
        fileName: `${project.slug}.mp4`,
        mimeType: "video/mp4",
        sizeBytes: mp4Stat.size,
        origin: "video_studio",
        videoSlug: project.slug,
        mediaCategory: "tweet_video",
        ...(durationSec !== null ? { durationSec } : {}),
        captionTrack: {
          fileId: `video_studio:${project.repo}:${project.slug}:srt`,
          fileName: `${project.slug}.srt`,
          mimeType: "text/srt",
          sizeBytes: srtStat.size,
          languageCode: normLang,
          displayName: String(displayName || "English").trim() || "English",
          origin: "video_studio",
          videoSlug: project.slug,
        },
      },
    };
  }
}

// One more holder of scope in map; returns its idempotent release.
function holdScope(map, scope) {
  map.set(scope, (map.get(scope) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (map.get(scope) ?? 1) - 1;
    if (left > 0) map.set(scope, left);
    else map.delete(scope);
  };
}

// video.json read once: its text (null when missing) and what delivery and
// the flag audit need from it.
async function readManifestSnapshot(project) {
  let text = null;
  try {
    text = await fsp.readFile(path.join(project.projectDir, "video.json"), "utf8");
  } catch {
    /* missing: the engine reports it */
  }
  let manifest = null;
  if (text !== null) {
    try {
      manifest = JSON.parse(text);
    } catch {
      /* unreadable: private */
    }
  }
  return { text, ...manifestFlagsInfo(manifest, project.workDir) };
}

const FLAG_SOURCES = ["ditto", "growthbook", "launchdarkly"];

// What a manifest says about delivery and the flag audit: its visibility
// (private unless it says library or public; an unreadable manifest cannot
// ask for public) and whether the audit reads the Ditto registry, which needs
// the signed-in token. That follows the engine's qa: it reads the registry
// when the manifest declares flags or a recorded scene turned one on, and an
// unknown or missing flags.registry.source means ditto.
function manifestFlagsInfo(manifest, workDir) {
  const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const visibility = ["library", "public"].includes(manifest?.visibility) ? manifest.visibility : "private";
  const flags = isObject(manifest) ? manifest.flags : undefined;
  const declared = Array.isArray(flags) || isObject(flags);
  const registry = isObject(flags) && isObject(flags.registry) ? flags.registry : {};
  const source = FLAG_SOURCES.includes(registry.source) ? registry.source : "ditto";
  const readsRegistry = declared || recordedFlagsOn(workDir, manifest);
  return { visibility, needsDittoToken: readsRegistry && source === "ditto" };
}

// Whether a recorded scene turned a flag on (record-lib's flags event), as
// the engine's flagsSetByHand reads it.
function recordedFlagsOn(workDir, manifest) {
  const scenes = Array.isArray(manifest?.scenes) ? manifest.scenes : [];
  for (const scene of scenes) {
    const name = scene?.name;
    if (typeof name !== "string" || !SCENE_NAME.test(name)) continue;
    let events;
    try {
      events = JSON.parse(fs.readFileSync(path.join(workDir, "rec", name, "events.json"), "utf8"));
    } catch {
      continue;
    }
    if (!Array.isArray(events)) continue;
    for (const e of events)
      if (e?.type === "flags" && e.data?.flags && typeof e.data.flags === "object")
        if (Object.values(e.data.flags).some((v) => v === true)) return true;
  }
  return false;
}

// What makes two audits the same for reusing a retry's uploads: everything
// but when the registry was read.
function auditIdentity(audit) {
  if (!audit?.registry) return audit;
  const { fetchedAt: _fetchedAt, ...registry } = audit.registry;
  return { ...audit, registry };
}

// The audit attached to a delivery: what the engine's flagAudit reports,
// trimmed to what a reviewer needs (statuses, overrides and issues).
function deliveryAuditSummary(audit) {
  if (!audit || typeof audit !== "object") return null;
  const flags = Array.isArray(audit.flags) ? audit.flags : [];
  return {
    pass: audit.pass === true,
    ran: true,
    declared: audit.declared === true,
    registry: audit.registry && typeof audit.registry === "object" ? audit.registry : null,
    flags: flags.slice(0, 100).map((flag) => ({
      key: String(flag?.key ?? ""),
      status: String(flag?.status ?? ""),
      ...(flag?.override && typeof flag.override === "object" ? { override: flag.override } : {}),
    })),
    issues: (Array.isArray(audit.issues) ? audit.issues : []).slice(0, 50).map(String),
  };
}

// Validated post copy from video_post_copy's arguments or a stored
// post-copy.json: trimmed text, hashtags with one leading #, no em-dashes
// and no hype words.
function postCopyOf(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    fail("video_invalid_arguments", "Post copy must be an object.");
  const text = (key, required) => {
    const value = input[key];
    if (value === undefined && !required) return undefined;
    if (typeof value !== "string" || !value.trim())
      fail("video_invalid_arguments", `${key} must be non-empty text.`);
    const trimmed = value.trim();
    if (trimmed.length > POST_COPY_LIMITS[key])
      fail("video_invalid_arguments", `${key} must be at most ${POST_COPY_LIMITS[key]} characters.`);
    if (/[\u2014\u2015]/.test(trimmed) || /\s--\s/.test(trimmed))
      fail("video_post_copy_style", `${key} has an em-dash. Use a comma, a colon or a full stop.`);
    const lower = trimmed.toLowerCase();
    const hype = HYPE.filter((word) => new RegExp(`(^|[^a-z])${word.replace(/[-\s]/g, "[-\\s]")}`).test(lower));
    if (hype.length)
      fail("video_post_copy_style", `${key} reads as hype (${hype.join(", ")}). Say what the feature does instead.`);
    if (/!{2,}/.test(trimmed)) fail("video_post_copy_style", `${key} has repeated exclamation marks.`);
    return trimmed;
  };
  const tags = input.hashtags ?? [];
  if (!Array.isArray(tags) || tags.length > POST_COPY_LIMITS.hashtags)
    fail("video_invalid_arguments", `hashtags must be a list of at most ${POST_COPY_LIMITS.hashtags}.`);
  const hashtags = [];
  for (const tag of tags) {
    const m = typeof tag === "string" ? HASHTAG.exec(tag.trim()) : null;
    if (!m) fail("video_invalid_arguments", "Each hashtag is a letter then letters, digits or _, at most 40.");
    if (!hashtags.some((h) => h.toLowerCase() === `#${m[1]}`.toLowerCase())) hashtags.push(`#${m[1]}`);
  }
  const copy = { title: text("title", true), short: text("short", true) };
  const long = text("long", false);
  if (long) copy.long = long;
  copy.hashtags = hashtags;
  return copy;
}

function postCopyMarkdown(copy) {
  return [
    `# ${copy.title}`,
    "",
    "## Short",
    "",
    copy.short,
    ...(copy.long ? ["", "## Long", "", copy.long] : []),
    ...(copy.hashtags.length ? ["", "## Hashtags", "", copy.hashtags.join(" ")] : []),
    "",
  ].join("\n");
}

// The narration provider video.json asks for: tts.provider, or "kokoro"
// without a tts block (python/tts.py). null when the manifest is unreadable;
// the engine then reports the problem.
// The narration's total length in whole seconds, from the tts stage's
// <work>/audio/vo/durations.json, or null before video_voice_render ran.
async function voLengthSec(workDir) {
  let durations;
  try {
    durations = JSON.parse(await fsp.readFile(path.join(workDir, "audio", "vo", "durations.json"), "utf8"));
  } catch {
    return null;
  }
  if (!durations || typeof durations !== "object" || Array.isArray(durations)) return null;
  const total = Object.values(durations)
    .filter((d) => typeof d === "number" && Number.isFinite(d) && d > 0)
    .reduce((sum, d) => sum + d, 0);
  return total > 0 ? Math.min(MAX_MUSIC_SEC, Math.ceil(total)) : null;
}

async function ttsProvider(projectDir) {
  try {
    const manifest = JSON.parse(await fsp.readFile(path.join(projectDir, "video.json"), "utf8"));
    const tts = manifest?.tts;
    if (!tts || typeof tts !== "object") return "kokoro";
    return typeof tts.provider === "string" ? tts.provider : "elevenlabs";
  } catch {
    return null;
  }
}

// The finished cut: the engine's build/result.json names it (the manifest's
// `output`); a cut named after the slug is the fallback. Both stay in the
// work dir.
function builtCut(project) {
  let built = null;
  try {
    built = JSON.parse(fs.readFileSync(path.join(project.workDir, "build", "result.json"), "utf8"));
  } catch {
    /* no build yet */
  }
  if (built && typeof built.mp4 === "string" && typeof built.srt === "string") {
    const mp4 = insideRoots(built.mp4, [project.workDir]);
    const srt = insideRoots(built.srt, [project.workDir]);
    if (mp4 && srt) return { mp4, srt };
  }
  return {
    mp4: insideRoots(path.join("out", `${project.slug}.mp4`), [project.workDir]),
    srt: insideRoots(path.join("out", `${project.slug}.srt`), [project.workDir]),
  };
}

// The record result's locator failures: top-level, plus each scene's own.
function locatorFailures(result) {
  const top = Array.isArray(result?.locatorFailures) ? result.locatorFailures : [];
  const perScene = Array.isArray(result?.scenes)
    ? result.scenes.flatMap((scene) =>
        Array.isArray(scene?.locatorFailures)
          ? scene.locatorFailures.map((failure) =>
              failure && typeof failure === "object" && !Array.isArray(failure)
                ? { scene: scene.name, ...failure }
                : { scene: scene.name, failure },
            )
          : [],
      )
    : [];
  return [...top, ...perScene];
}

function isVideoToolName(name) {
  return typeof name === "string" && name.startsWith("video_");
}

module.exports = {
  CATALOG,
  JOB_LIMIT_MS,
  MAX_IMAGE_BYTES,
  SLUG,
  REPO_KEY,
  TOOL_NAMES,
  VideoService,
  VideoStudioSettings,
  VideoToolError,
  confinedDir,
  errorResult,
  insideRoots,
  isVideoToolName,
  readTomlTable,
  repoKeyFromRemote,
};
