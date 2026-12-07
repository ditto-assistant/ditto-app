"use strict";

// Ditto Video: the local inner-loop video agent (DITTO-3645).
//
// Given an approved storyboard, the runner drives the Video Studio tools on
// this Mac with a model behind any OpenAI-compatible /chat/completions
// endpoint (Ollama, vLLM, an MLX server). Tool calls go through
// VideoService.createSession(), the same session and checks the Local
// Computers relay uses, so a local STOP, the on/off switch, path confinement
// and the action log all apply. Story, final review, post copy and fixture
// design stay with frontier models: the model asks for them with
// ask_frontier, which calls Ditto Router with the signed-in user's token.
//
// Fallback: when the local endpoint is unreachable, misses the per-call
// timeout, or emits unparseable tool calls `maxParseFailures` times, the
// rest of the episode runs on a frontier model through Ditto Router. The
// tools, transcript and checks are the same; only cost differs.
//
// Each episode appends one JSON line of reward signals (cut_qa pass, action
// time vs narration per scene, locator failures, LUFS, frontier escalations)
// to <work dir>/agent-episodes.jsonl, and writes its transcript in the
// OpenAI chat format to <work dir>/agent/<episode>.json for later eval.

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const SETTINGS_FILE = "video-agent.json";
const DEFAULT_BASE_URL = "http://127.0.0.1:11434/v1";
const DEFAULT_FRONTIER_MODEL = "anthropic/claude-sonnet-5.5";
const DEFAULT_CALL_TIMEOUT_SEC = 180;
const DEFAULT_MAX_PARSE_FAILURES = 3;
const DEFAULT_MAX_TURNS = 80;
// Local turns before an episode with no QA-passing cut moves to the frontier
// model (auto mode): a local model that writes valid calls but does not
// converge would otherwise spend the whole turn budget.
const DEFAULT_LOCAL_TURN_BUDGET = 40;
const DEFAULT_EPISODE_LIMIT_MS = 90 * 60 * 1000;
const FRONTIER_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_TOOL_RESULT_CHARS = 2400;
// The accessibility tree is what the model picks locators from; keep more.
const MAX_SNAPSHOT_RESULT_CHARS = 12000;
const MAX_ESCALATION_CHARS = 6000;
const MAX_ESCALATION_CONTEXT = 12000;
const MAX_STORYBOARD_BYTES = 64 * 1024;
const MAX_EPISODES_KEPT = 20;
const STUCK_REPEATS = 3;
// Times the runner sends a model back to work after an unverified finish.
const MAX_NUDGES = 2;
const MUTATING_TOOLS = new Set([
  "manifest_update",
  "scene_write",
  "scene_record",
  "voice_render",
  "music_render",
  "cut_build",
  "sim_control",
]);
const TARGET_LUFS = -16;
const LUFS_TOLERANCE = 0.5;
const DEFAULT_VO_OFFSET = 0.5;
const MODES = new Set(["auto", "local", "frontier"]);
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const SAFE_MODEL = /^[A-Za-z0-9._:/@+-]{1,128}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SCENE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const REPO_KEY = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9_.-]{1,100}$/;
// Tool results that end the episode: the user stopped this Mac or turned
// Video Studio off. The agent never retries them.
const STOP_CODES = new Set(["local_stopped", "video_studio_disabled", "video_session_closed", "account_changed"]);

// ---- tool schemas (design §4.2, OpenAI format) -----------------------------

const str = (description, extra = {}) => ({ type: "string", description, ...extra });
const SLUG_P = str("Video project slug.");
const SIM_P = str("Simulator id from sim_start.");
const LOCATOR = {
  type: "object",
  description:
    'Element to act on, from sim_snapshot: {"role","name"} (add "exact": true for an exact name), {"label"} for a form field, or {"text"}.',
};
const STEP = {
  type: "object",
  description:
    'One step, exactly one action key: {"url": "/route", "show"?: "domain/path"} | {"click": LOCATOR, "ms"?: move ms} | {"type": "text", "into": LOCATOR, "min"?: ms/char, "max"?: ms/char, "clear"?: true} | {"select": LOCATOR, "option": "label"} | {"scroll": LOCATOR, "block"?: "start"|"center"|"end"} | {"hold": ms} | {"ev": "send"|"card"|"success"|...}.',
};

// name: the model-facing name (design §4.2). `tool`: the VideoService name.
const AGENT_TOOLS = [
  {
    name: "sim_start",
    tool: "video_sim_start",
    description: "Build and serve the repo's simulator. Returns simId and url.",
    parameters: { repo: str("Registered repo key, owner/name."), scenario: str("Simulator scenario.") },
    required: ["repo"],
  },
  {
    name: "sim_stop",
    tool: "video_sim_stop",
    description: "Stop a simulator.",
    parameters: { simId: SIM_P },
    required: ["simId"],
  },
  {
    name: "sim_snapshot",
    tool: "video_sim_snapshot",
    description: "Accessibility tree of the simulator at a route. Use it to find exact element roles, names and labels.",
    parameters: { simId: SIM_P, route: str("Route to open first, e.g. /invoices.") },
    required: ["simId"],
  },
  {
    name: "sim_control",
    tool: "video_sim_control",
    description: "Drive the simulator control API.",
    parameters: {
      simId: SIM_P,
      op: { type: "string", enum: ["scenario", "setFlags", "override", "clock", "latency", "emit"] },
      args: { type: "object" },
    },
    required: ["simId", "op"],
  },
  {
    name: "manifest_update",
    tool: "video_manifest_update",
    description: "Apply an RFC 6902 JSON Patch to video.json and validate it. Returns {ok, errors[]}.",
    parameters: { slug: SLUG_P, jsonPatch: { type: "array", items: { type: "object" } } },
    required: ["slug", "jsonPatch"],
  },
  {
    name: "scene_write",
    tool: "video_scene_write",
    description: "Write one scene as DSL steps (compiled to record.ts). Rewrite a scene to change its holds or locators.",
    parameters: { slug: SLUG_P, scene: str("Scene name from the storyboard."), steps: { type: "array", items: STEP } },
    required: ["slug", "scene", "steps"],
  },
  {
    name: "scene_record",
    tool: "video_scene_record",
    description:
      "Record scenes against the simulator (all scenes when `scenes` is omitted). Returns locatorFailures and per-scene timing.",
    parameters: { slug: SLUG_P, simId: SIM_P, scenes: { type: "array", items: { type: "string" } } },
    required: ["slug", "simId"],
  },
  {
    name: "voice_list",
    tool: "video_voice_list",
    description: "Narration voices per provider.",
    parameters: { provider: str("Only this provider."), language: str("BCP-47 language, e.g. en-US.") },
    required: [],
  },
  {
    name: "voice_render",
    tool: "video_voice_render",
    description: "Render the narration from video.json vo lines. Returns each line's duration and per-scene timing.",
    parameters: { slug: SLUG_P },
    required: ["slug"],
  },
  {
    name: "music_render",
    tool: "video_music_render",
    description: "Render the music bed with OmniSynth from Strudel code (or the saved music.strudel).",
    parameters: { slug: SLUG_P, strudel: str("Strudel code to save first."), seconds: { type: "number" } },
    required: ["slug"],
  },
  {
    name: "cut_build",
    tool: "video_cut_build",
    description: "Build the MP4 and SRT. audioOnly remixes sound onto the existing picture.",
    parameters: { slug: SLUG_P, audioOnly: { type: "boolean" } },
    required: ["slug"],
  },
  {
    name: "cut_inspect",
    tool: "video_cut_inspect",
    description: "Contact sheet of the built cut at given seconds or at each scene. Returns frame times.",
    parameters: {
      slug: SLUG_P,
      at: { oneOf: [{ type: "array", items: { type: "number" } }, { type: "string", enum: ["scenes"] }] },
    },
    required: ["slug", "at"],
  },
  {
    name: "cut_qa",
    tool: "video_cut_qa",
    description: "QA the built cut: LUFS (target -16 ±0.5), overlaps, caption issues, flag audit, pass.",
    parameters: { slug: SLUG_P },
    required: ["slug"],
  },
  {
    name: "ask_frontier",
    tool: null,
    description:
      "Escalate to a frontier model. Only for story or narration changes, a final review question, post copy, or fixture design. Costs money; use rarely.",
    parameters: {
      task: { type: "string", enum: ["story", "review", "copy", "fixture-design"] },
      context: str("The question and the facts it needs."),
    },
    required: ["task", "context"],
  },
];
const AGENT_TOOL_BY_NAME = new Map(AGENT_TOOLS.map((tool) => [tool.name, tool]));
// The episode is tied to one project, so slug/repo are filled in by the runner
// (the model never has to repeat them correctly).
const PROJECT_TOOLS = new Set([
  "manifest_update",
  "scene_write",
  "scene_record",
  "voice_render",
  "music_render",
  "cut_build",
  "cut_inspect",
  "cut_qa",
]);

function openAiTools() {
  return AGENT_TOOLS.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: { type: "object", properties: tool.parameters, required: tool.required },
    },
  }));
}

// ---- prompts ----------------------------------------------------------------

const PERSONA =
  "You are Ditto Video, a local agent that makes narrated product demo videos from an approved storyboard. " +
  "You work only through your tools: simulator, scenes, manifest, voice, music, build and QA. " +
  "You never log into real accounts, never print secrets, and never change the story or narration on your own.";

const SKILL_CARD = `Workflow (one episode = one storyboard to one QA-passing cut). Setup is already done for you: the simulator is running (simId in the setup results), video.json holds the approved manifest, and the narration is rendered, so "timing" gives each scene's voSec (line plus offset) to cover.
1. sim_snapshot each route you need. Use only roles, names and labels the snapshot shows.
2. scene_write each scene, in the storyboard's order, starting the first with {"url": route}. Size holds so each scene lasts at least its voSec.
3. scene_record. "timing" shows actionSec vs voSec per scene. When a scene is short (ok false), add {"hold": ms} (the shortfall plus about 400 ms), rewrite it with scene_write and record that scene again. Never shorten narration.
4. music_render, then cut_build, then cut_qa.
5. Fix what cut_qa reports (locator failures: re-snapshot and fix the locator; LUFS outside -16 ±0.5: manifest_update /music/gainDb; overlaps: raise the next scene's voOffset or hold longer), rebuild and QA again. After a manifest vo change, voice_render again.
6. When cut_qa passes and every scene has actionSec >= voSec, stop calling tools and reply with a two-line summary.
Rules: arguments are JSON objects; slug and repo are filled in for you. A tool error says what to fix. ask_frontier only for story, review, copy or fixture-design questions the tools cannot settle.`;

const FRONTIER_TASKS = {
  story: "You are the story editor for a narrated product demo. Answer the local video agent's question about the storyboard or narration briefly and concretely.",
  review: "You review a product demo cut for truthfulness, brand and clarity. Give a short verdict and the specific fixes.",
  copy: "You write short social post copy for a product demo video. Follow platform norms; no hashtags unless asked.",
  "fixture-design":
    "You design deterministic simulator fixtures for a product demo. Data must be fictional. Answer with the concrete fixture change.",
};

function storyboardBrief(storyboard) {
  const vo = storyboard.manifest.vo;
  const byName = new Map(
    (Array.isArray(storyboard.manifest.scenes) ? storyboard.manifest.scenes : []).map((scene) => [scene?.name, scene]),
  );
  const scenes = storyboard.scenes
    .map((scene, i) => {
      const line = vo[byName.get(scene.name)?.vo ?? scene.name];
      return `${i + 1}. ${scene.name}${scene.route ? ` (route ${scene.route})` : ""}\n   action: ${scene.action}${
        typeof line === "string" ? `\n   narration: ${line}` : ""
      }`;
    })
    .join("\n");
  return `Approved storyboard: ${storyboard.title} (${storyboard.repo}, slug ${storyboard.slug}, scenario ${
    storyboard.scenario ?? "default"
  }). Make this video.\n\nScenes (the action to show while each line plays):\n${scenes}`;
}

// The deterministic start of every episode, run through the same session
// before the model's first turn: start the simulator, write the approved
// manifest, render the narration.
function setupCalls(storyboard) {
  return [
    { id: "setup_sim", name: "sim_start", args: { scenario: storyboard.scenario ?? "default" } },
    {
      id: "setup_manifest",
      name: "manifest_update",
      args: {
        jsonPatch: Object.entries(storyboard.manifest).map(([key, value]) => ({
          op: "add",
          path: `/${key.replace(/~/g, "~0").replace(/\//g, "~1")}`,
          value,
        })),
      },
    },
    { id: "setup_voice", name: "voice_render", args: {} },
  ];
}

// ---- settings -----------------------------------------------------------------

function normalizeLoopbackBase(raw) {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 512)
    throw new VideoAgentError("video_agent_invalid_settings", "The endpoint must be a loopback http:// URL.");
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new VideoAgentError("video_agent_invalid_settings", "The endpoint must be a loopback http:// URL.");
  }
  if (
    parsed.protocol !== "http:" ||
    !LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase()) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  )
    throw new VideoAgentError(
      "video_agent_invalid_settings",
      "The local endpoint must use http:// on this Mac (127.0.0.1, localhost or ::1).",
    );
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
}

function clampNumber(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

const DEFAULT_SETTINGS = Object.freeze({
  baseUrl: DEFAULT_BASE_URL,
  model: "",
  frontierModel: DEFAULT_FRONTIER_MODEL,
  mode: "auto",
  callTimeoutSec: DEFAULT_CALL_TIMEOUT_SEC,
  maxParseFailures: DEFAULT_MAX_PARSE_FAILURES,
  maxTurns: DEFAULT_MAX_TURNS,
  localTurnBudget: DEFAULT_LOCAL_TURN_BUDGET,
});

function normalizeSettings(input = {}, base = DEFAULT_SETTINGS) {
  const next = { ...base };
  if (input.baseUrl !== undefined) next.baseUrl = normalizeLoopbackBase(input.baseUrl || DEFAULT_BASE_URL);
  for (const key of ["model", "frontierModel"]) {
    if (input[key] === undefined) continue;
    const value = typeof input[key] === "string" ? input[key].trim() : "";
    if (value && !SAFE_MODEL.test(value))
      throw new VideoAgentError("video_agent_invalid_settings", `${key} is not a valid model name.`);
    next[key] = key === "frontierModel" ? value || DEFAULT_FRONTIER_MODEL : value;
  }
  if (input.mode !== undefined) {
    if (!MODES.has(input.mode))
      throw new VideoAgentError("video_agent_invalid_settings", "mode must be auto, local or frontier.");
    next.mode = input.mode;
  }
  if (input.callTimeoutSec !== undefined)
    next.callTimeoutSec = clampNumber(input.callTimeoutSec, DEFAULT_CALL_TIMEOUT_SEC, 1, 900);
  if (input.maxParseFailures !== undefined)
    next.maxParseFailures = Math.round(clampNumber(input.maxParseFailures, DEFAULT_MAX_PARSE_FAILURES, 1, 20));
  if (input.maxTurns !== undefined)
    next.maxTurns = Math.round(clampNumber(input.maxTurns, DEFAULT_MAX_TURNS, 4, 400));
  if (input.localTurnBudget !== undefined)
    next.localTurnBudget = Math.round(clampNumber(input.localTurnBudget, DEFAULT_LOCAL_TURN_BUDGET, 1, 400));
  return next;
}

// The Desktop setting: endpoint, model and fallback knobs, in userData.
class VideoAgentSettings {
  constructor({ userDataDir, file = userDataDir ? path.join(userDataDir, SETTINGS_FILE) : null } = {}) {
    this.file = file;
    this.value = { ...DEFAULT_SETTINGS };
    if (file) {
      try {
        this.value = normalizeSettings(JSON.parse(fs.readFileSync(file, "utf8")));
      } catch {
        /* defaults */
      }
    }
  }

  get() {
    return { ...this.value };
  }

  set(patch) {
    if (!patch || typeof patch !== "object" || Array.isArray(patch))
      throw new VideoAgentError("video_agent_invalid_settings", "Settings must be an object.");
    this.value = normalizeSettings(patch, this.value);
    if (this.file) {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, `${JSON.stringify(this.value, null, 2)}\n`, { mode: 0o600 });
    }
    return this.get();
  }
}

// ---- storyboard ---------------------------------------------------------------

class VideoAgentError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// The approved storyboard the frontier model and the user settled on:
//   {title, repo, slug, scenario?, manifest: {video.json base with vo lines
//    and scenes}, scenes: [{name, action, route?}], strudel?}
function validateStoryboard(storyboard) {
  const bad = (message) => {
    throw new VideoAgentError("video_agent_invalid_storyboard", message);
  };
  if (!isPlainObject(storyboard)) bad("The storyboard must be an object.");
  if (Buffer.byteLength(JSON.stringify(storyboard)) > MAX_STORYBOARD_BYTES) bad("The storyboard is too large.");
  if (typeof storyboard.repo !== "string" || !REPO_KEY.test(storyboard.repo)) bad("repo must be owner/name.");
  if (typeof storyboard.slug !== "string" || !SLUG.test(storyboard.slug)) bad("slug must be a video slug.");
  if (storyboard.scenario !== undefined && typeof storyboard.scenario !== "string") bad("scenario must be text.");
  if (typeof storyboard.title !== "string" || !storyboard.title.trim()) bad("title is required.");
  if (!isPlainObject(storyboard.manifest)) bad("manifest must be an object.");
  if (!isPlainObject(storyboard.manifest.vo)) bad("manifest.vo must hold the approved narration lines.");
  if (!Array.isArray(storyboard.scenes) || storyboard.scenes.length === 0 || storyboard.scenes.length > 24)
    bad("scenes must list 1 to 24 scenes.");
  for (const scene of storyboard.scenes) {
    if (!isPlainObject(scene) || typeof scene.name !== "string" || !SCENE_NAME.test(scene.name))
      bad("Each scene needs a name of letters, digits, - and _.");
    if (typeof scene.action !== "string" || !scene.action.trim()) bad(`Scene ${scene.name} needs an action.`);
  }
  return storyboard;
}

// ---- timing and metrics -------------------------------------------------------

function readJsonSync(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

// Per-scene action time (recorded) vs narration time (line plus offset),
// read from the work dir the engine writes: rec/<scene>/frames.json and
// audio/vo/durations.json, with scenes from the project's video.json.
function timingReport(project) {
  const manifest = readJsonSync(path.join(project.projectDir, "video.json"));
  const scenes = Array.isArray(manifest?.scenes) ? manifest.scenes : [];
  const durations = readJsonSync(path.join(project.workDir, "audio", "vo", "durations.json")) || {};
  return scenes
    .filter((scene) => isPlainObject(scene) && typeof scene.name === "string" && SCENE_NAME.test(scene.name))
    .map((scene) => {
      const frames = readJsonSync(path.join(project.workDir, "rec", scene.name, "frames.json"));
      const actionSec =
        frames && Number.isFinite(frames.end) && Number.isFinite(frames.t0) ? round2(frames.end - frames.t0) : null;
      const lineSec = typeof scene.vo === "string" && Number.isFinite(durations[scene.vo]) ? durations[scene.vo] : null;
      const offset = Number.isFinite(scene.voOffset) ? scene.voOffset : DEFAULT_VO_OFFSET;
      const voSec = lineSec === null ? null : round2(lineSec + offset);
      const ok = actionSec !== null && voSec !== null ? actionSec >= voSec : null;
      return {
        scene: scene.name,
        actionSec,
        voSec,
        ...(ok === false ? { shortBySec: round2(voSec - actionSec) } : {}),
        ok,
      };
    });
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function qaPassed(qa) {
  if (!qa) return false;
  if (typeof qa.pass === "boolean") return qa.pass;
  return (
    Number.isFinite(qa.lufs) &&
    Math.abs(qa.lufs - TARGET_LUFS) <= LUFS_TOLERANCE &&
    (qa.overlaps?.length ?? 0) === 0 &&
    (qa.captionIssues?.length ?? 0) === 0
  );
}

// ---- model client ---------------------------------------------------------------

class ModelCallError extends Error {
  constructor(kind, message, status) {
    super(message);
    this.kind = kind; // "unreachable" | "timeout" | "http" | "auth" | "cancelled"
    this.status = status;
  }
}

async function chatCompletion({ fetchImpl, baseUrl, token, model, messages, tools, timeoutMs, signal, extraHeaders }) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const headers = { "Content-Type": "application/json", ...extraHeaders };
  if (token) headers.Authorization = `Bearer ${token}`;
  let response;
  try {
    response = await fetchImpl(`${baseUrl.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        ...(model ? { model } : {}),
        messages,
        ...(tools ? { tools, tool_choice: "auto" } : {}),
        temperature: 0.2,
        stream: false,
      }),
      signal: combined,
    });
  } catch (error) {
    if (signal?.aborted) throw new ModelCallError("cancelled", "Cancelled.");
    if (timeout.aborted) throw new ModelCallError("timeout", `No answer within ${Math.round(timeoutMs / 1000)} s.`);
    throw new ModelCallError("unreachable", `The endpoint is unreachable (${error?.cause?.code || error?.name || "error"}).`);
  }
  if (!response.ok) {
    await response.body?.cancel?.().catch(() => {});
    const kind = response.status === 401 || response.status === 403 || response.status === 402 ? "auth" : "http";
    throw new ModelCallError(kind, `The endpoint answered HTTP ${response.status}.`, response.status);
  }
  let data;
  try {
    data = await response.json();
  } catch {
    if (signal?.aborted) throw new ModelCallError("cancelled", "Cancelled.");
    if (timeout.aborted) throw new ModelCallError("timeout", `No answer within ${Math.round(timeoutMs / 1000)} s.`);
    throw new ModelCallError("http", "The endpoint answered with invalid JSON.");
  }
  const message = data?.choices?.[0]?.message;
  if (!isPlainObject(message)) throw new ModelCallError("http", "The endpoint answered without a message.");
  return { message, usage: isPlainObject(data.usage) ? data.usage : null };
}

// Tool calls from an assistant message. Small models sometimes write the call
// as text (Hermes/Qwen <tool_call> tags or a bare {"name","arguments"}
// object); those are recovered. Returns {calls, failures} where failures are
// calls whose name or arguments could not be used.
function parseToolCalls(message) {
  const calls = [];
  const failures = [];
  const raw = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  for (const call of raw) {
    const id = typeof call?.id === "string" && call.id ? call.id : `call_${randomUUID().slice(0, 8)}`;
    const name = call?.function?.name;
    let args = call?.function?.arguments;
    if (typeof args === "string") {
      try {
        args = args.trim() ? JSON.parse(args) : {};
      } catch {
        failures.push({ id, name, reason: "arguments are not valid JSON" });
        continue;
      }
    }
    if (args === undefined || args === null) args = {};
    if (!isPlainObject(args)) {
      failures.push({ id, name, reason: "arguments must be a JSON object" });
      continue;
    }
    if (typeof name !== "string" || !AGENT_TOOL_BY_NAME.has(name)) {
      failures.push({ id, name, reason: `unknown tool ${JSON.stringify(name)}` });
      continue;
    }
    calls.push({ id, name, args });
  }
  if (raw.length === 0 && typeof message.content === "string") {
    for (const text of textToolCalls(message.content)) {
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        failures.push({ id: `call_${randomUUID().slice(0, 8)}`, name: null, reason: "tool call text is not JSON" });
        continue;
      }
      const name = parsed?.name;
      let args = parsed?.arguments ?? parsed?.parameters ?? {};
      if (typeof args === "string") {
        try {
          args = JSON.parse(args);
        } catch {
          args = null;
        }
      }
      const id = `call_${randomUUID().slice(0, 8)}`;
      if (typeof name !== "string" || !AGENT_TOOL_BY_NAME.has(name) || !isPlainObject(args))
        failures.push({ id, name, reason: "tool call text has no known tool and object arguments" });
      else calls.push({ id, name, args, recovered: true });
    }
  }
  return { calls, failures };
}

function textToolCalls(content) {
  const tagged = [...content.matchAll(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g)].map((m) => m[1]);
  if (tagged.length) return tagged;
  const trimmed = content.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  if (/^\{\s*"name"\s*:/.test(trimmed)) return [trimmed];
  return [];
}

// ---- the runner ----------------------------------------------------------------

function truncate(text, max) {
  return text.length <= max ? text : `${text.slice(0, max - 60)}… [${text.length - max + 60} more characters cut]`;
}

// What the model reads back from a VideoService result: the structured JSON,
// compact, with image blocks named but not inlined.
function resultText(result, extra, max = MAX_TOOL_RESULT_CHARS) {
  const images = (result.content || []).filter((block) => block?.type === "image");
  const body = { ...(result.isError ? { error: true } : {}), ...(result.structuredContent ?? {}), ...extra };
  if (images.length) body.images = images.map((image) => `${image.mimeType || "image"} omitted`);
  return truncate(JSON.stringify(body), max);
}

class VideoAgentRunner {
  constructor({
    videoService,
    settings = new VideoAgentSettings(),
    fetchImpl = (...args) => fetch(...args),
    frontierTarget = null,
    now = () => Date.now(),
    jobWaitSec = 60,
    episodeLimitMs = DEFAULT_EPISODE_LIMIT_MS,
    frontierTimeoutMs = FRONTIER_TIMEOUT_MS,
    onChange = () => {},
  } = {}) {
    if (!videoService) throw new Error("videoService is required");
    this.video = videoService;
    this.settings = settings;
    this.fetch = fetchImpl;
    // async () => {baseUrl, token}: Ditto Router with the user's token.
    this.frontierTarget = frontierTarget || (() => this.routerFromCredentials());
    this.now = now;
    this.jobWaitSec = jobWaitSec;
    this.episodeLimitMs = episodeLimitMs;
    this.frontierTimeoutMs = frontierTimeoutMs;
    this.onChange = onChange;
    this.episodes = new Map();
  }

  // The signed-in user's Ditto Router: the API host's OpenAI-compatible /v1,
  // with a token fetched just before the call.
  async routerFromCredentials() {
    const credentials = await this.video.freshCredentials();
    return { baseUrl: new URL("/v1", credentials.apiBase).toString(), token: credentials.token };
  }

  setSettings(patch) {
    this.settings.set(patch);
    this.onChange(this.status());
    return this.status();
  }

  status() {
    return {
      settings: this.settings.get(),
      episodes: [...this.episodes.values()].map((episode) => episode.view()),
    };
  }

  cancelAll(reason = "cancelled") {
    for (const episode of this.episodes.values()) episode.cancel(reason);
  }

  cancel(id, reason = "cancelled") {
    const episode = this.episodes.get(id);
    if (!episode) return false;
    episode.cancel(reason);
    return true;
  }

  // Starts an episode in the background and returns its id (the Desktop IPC
  // path). `run` awaits it (tests and the eval harness).
  start(storyboard, options = {}) {
    const episode = this.createEpisode(storyboard, options);
    episode.promise.catch(() => {});
    return episode.view();
  }

  async run(storyboard, options = {}) {
    return this.createEpisode(storyboard, options).promise;
  }

  createEpisode(storyboard, options) {
    validateStoryboard(storyboard);
    if (this.video.enabled === false)
      throw new VideoAgentError("video_studio_disabled", "Video Studio is off on this Mac.");
    if ([...this.episodes.values()].some((episode) => episode.state === "running"))
      throw new VideoAgentError("video_agent_busy", "A local video episode is already running.");
    const settings = normalizeSettings(options.settings ?? {}, this.settings.get());
    const episode = new Episode(this, storyboard, settings, options);
    this.episodes.set(episode.id, episode);
    while (this.episodes.size > MAX_EPISODES_KEPT) {
      const oldest = [...this.episodes.values()].find((e) => e.state !== "running");
      if (!oldest) break;
      this.episodes.delete(oldest.id);
    }
    episode.promise = episode.execute().finally(() => this.onChange(this.status()));
    this.onChange(this.status());
    return episode;
  }
}

class Episode {
  constructor(runner, storyboard, settings, options) {
    this.runner = runner;
    this.storyboard = storyboard;
    this.settings = settings;
    this.id = `ep_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    this.state = "running";
    this.engine = settings.mode === "frontier" ? "frontier" : "local";
    this.fallback = null;
    this.controller = new AbortController();
    this.metricsFile = options.metricsFile || null;
    this.transcriptDir = options.transcriptDir || null;
    this.onEvent = typeof options.onEvent === "function" ? options.onEvent : () => {};
    this.startedAt = runner.now();
    this.turns = 0;
    this.localTurns = 0;
    this.frontierTurns = 0;
    this.toolCalls = 0;
    this.parseFailures = 0;
    this.recoveredCalls = 0;
    this.escalations = 0;
    this.escalationsByTask = {};
    this.locatorFailuresTotal = 0;
    this.lastLocatorFailures = null;
    this.lastQa = null;
    this.qaRuns = 0;
    this.nudges = 0;
    this.usage = { local: { prompt: 0, completion: 0 }, frontier: { prompt: 0, completion: 0 } };
    this.error = null;
    this.result = null;
    this.simIds = new Set();
  }

  view() {
    return {
      episodeId: this.id,
      state: this.state,
      repo: this.storyboard.repo,
      slug: this.storyboard.slug,
      engine: this.engine,
      fallback: this.fallback,
      turns: this.turns,
      toolCalls: this.toolCalls,
      escalations: this.escalations,
      startedAt: this.startedAt,
      ...(this.result ? { metrics: this.result } : {}),
      ...(this.error ? { error: this.error } : {}),
    };
  }

  cancel(reason) {
    if (this.state !== "running") return;
    this.cancelReason = reason;
    this.controller.abort(reason);
  }

  emit(type, detail = {}) {
    try {
      this.onEvent({ type, episodeId: this.id, ...detail });
    } catch {
      /* observers never break the episode */
    }
  }

  get signal() {
    return this.controller.signal;
  }

  async execute() {
    const { storyboard } = this;
    const video = this.runner.video;
    let session = null;
    const messages = [
      { role: "system", content: `${PERSONA}\n\n${SKILL_CARD}` },
      { role: "user", content: storyboardBrief(storyboard) },
    ];
    this.messages = messages;
    const limit = setTimeout(() => this.cancel("episode_time_limit"), this.runner.episodeLimitMs);
    limit.unref?.();
    let outcome = "failed";
    try {
      session = video.createSession();
      this.project = await video.project({ repo: storyboard.repo, slug: storyboard.slug });
      this.session = session;
      await this.setup(messages);
      let finalText = "";
      for (;;) {
        if (this.signal.aborted) throw new VideoAgentError("video_agent_cancelled", String(this.signal.reason));
        if (this.turns >= this.settings.maxTurns)
          throw new VideoAgentError("video_agent_turn_limit", `No QA-passing cut within ${this.settings.maxTurns} turns.`);
        this.turns += 1;
        const { message, calls, failures } = await this.nextTurn(messages);
        if (calls.length === 0 && failures.length === 0) {
          finalText = typeof message.content === "string" ? message.content : "";
          messages.push({ role: "assistant", content: finalText });
          // A finish is accepted only when the current cut passed cut_qa
          // and every scene covers its narration.
          const unmet = this.unmetGoal();
          if (!unmet || this.nudges >= MAX_NUDGES) break;
          this.nudges += 1;
          if (this.engine === "local" && this.settings.mode === "auto" && this.nudges > 1)
            this.failOver("local_unverified_finish", unmet);
          messages.push({ role: "user", content: `Not done yet: ${unmet} Continue with the tools.` });
          continue;
        }
        messages.push(assistantRecord(message, calls, failures));
        for (const failure of failures)
          messages.push({
            role: "tool",
            tool_call_id: failure.id,
            name: failure.name || "invalid",
            content: JSON.stringify({ error: true, code: "invalid_tool_call", message: `${failure.reason}. Use one of the listed tools with JSON object arguments.` }),
          });
        for (const call of calls) {
          if (this.signal.aborted) break;
          const text = await this.execTool(call);
          messages.push({ role: "tool", tool_call_id: call.id, name: call.name, content: text });
          this.noteRepeat(call, text);
        }
        if (this.stopped) throw new VideoAgentError(this.stopped.code, this.stopped.message);
      }
      outcome = "finished";
      this.finalText = finalText;
    } catch (error) {
      this.error = {
        code: error?.code || (error instanceof ModelCallError ? `model_${error.kind}` : "video_agent_failed"),
        message: error?.message || "The local video agent failed.",
      };
      outcome = this.signal.aborted || error?.code === "video_agent_cancelled" ? "cancelled" : "failed";
      if (this.stopped) outcome = "stopped";
    } finally {
      clearTimeout(limit);
      // Simulators the episode started stop with it.
      for (const simId of this.simIds) await session?.call("video_sim_stop", { simId }).catch(() => {});
      session?.close();
    }
    this.state = outcome;
    this.result = this.metrics(outcome);
    await this.persist();
    this.emit("done", { state: this.state, metrics: this.result });
    return { ...this.view(), metrics: this.result, transcript: messages };
  }

  async setup(messages) {
    const calls = setupCalls(this.storyboard);
    messages.push(assistantRecord({ content: "" }, calls, []));
    const toolCallsBefore = this.toolCalls;
    try {
      for (const call of calls) {
        const text = await this.execTool(call);
        messages.push({ role: "tool", tool_call_id: call.id, name: call.name, content: text });
        if (this.stopped) throw new VideoAgentError(this.stopped.code, this.stopped.message);
        let body = {};
        try {
          body = JSON.parse(text);
        } catch {
          /* a truncated result is not a setup error */
        }
        if (body.error || body.ok === false)
          throw new VideoAgentError(
            "video_agent_setup",
            `Setup step ${call.name} failed: ${body.message || (body.errors || []).join("; ") || "unknown error"}`,
          );
      }
    } finally {
      // The metric counts the model's own calls, not setup.
      this.toolCalls = toolCallsBefore;
    }
  }

  // One model turn, on the local endpoint until it fails over.
  async nextTurn(messages) {
    if (this.engine === "local" && this.settings.mode === "auto" && this.localTurns >= this.settings.localTurnBudget)
      this.failOver("local_no_progress", `no QA-passing cut after ${this.localTurns} local turns`);
    if (this.engine === "local") {
      try {
        const { message, usage } = await chatCompletion({
          fetchImpl: this.runner.fetch,
          baseUrl: this.settings.baseUrl,
          token: null,
          model: this.settings.model || (await this.localModel()),
          messages,
          tools: openAiTools(),
          timeoutMs: this.settings.callTimeoutSec * 1000,
          signal: this.signal,
        });
        this.addUsage("local", usage);
        this.localTurns += 1;
        const parsed = parseToolCalls(message);
        this.recoveredCalls += parsed.calls.filter((call) => call.recovered).length;
        if (parsed.failures.length) {
          this.parseFailures += parsed.failures.length;
          this.emit("parse_failure", { count: this.parseFailures });
          if (this.parseFailures >= this.settings.maxParseFailures) {
            if (this.settings.mode === "local")
              throw new VideoAgentError("video_agent_tool_parse", "The local model kept emitting invalid tool calls.");
            this.failOver("local_tool_parse", `${this.parseFailures} invalid tool calls`);
            return this.nextTurn(messages);
          }
        }
        return { message, ...parsed };
      } catch (error) {
        if (!(error instanceof ModelCallError) || error.kind === "cancelled" || this.settings.mode === "local") throw error;
        this.failOver(error.kind === "timeout" ? "local_timeout" : "local_unreachable", error.message);
        return this.nextTurn(messages);
      }
    }
    const target = await this.runner.frontierTarget();
    const { message, usage } = await chatCompletion({
      fetchImpl: this.runner.fetch,
      baseUrl: target.baseUrl,
      token: target.token,
      model: this.settings.frontierModel,
      messages,
      tools: openAiTools(),
      timeoutMs: this.runner.frontierTimeoutMs,
      signal: this.signal,
      extraHeaders: { "X-Ditto-Session-Id": `ditto-video-${this.id}` },
    });
    this.addUsage("frontier", usage);
    this.frontierTurns += 1;
    return { message, ...parseToolCalls(message) };
  }

  // With no model configured, the endpoint's first listed chat model.
  async localModel() {
    if (this.resolvedLocalModel) return this.resolvedLocalModel;
    let data = null;
    try {
      const response = await this.runner.fetch(`${this.settings.baseUrl}/models`, {
        signal: AbortSignal.any([this.signal, AbortSignal.timeout(5000)]),
      });
      if (response.ok) data = await response.json();
    } catch {
      if (this.signal.aborted) throw new ModelCallError("cancelled", "Cancelled.");
      throw new ModelCallError("unreachable", "The local endpoint is unreachable.");
    }
    const ids = (Array.isArray(data?.data) ? data.data : [])
      .map((model) => model?.id)
      .filter((id) => typeof id === "string" && !/embed/i.test(id));
    if (!ids.length) throw new ModelCallError("unreachable", "The local endpoint lists no chat model.");
    this.resolvedLocalModel = ids[0];
    return ids[0];
  }

  // The same call failing the same way STUCK_REPEATS times in a row: a
  // local model that is not reading its errors. In auto mode the episode
  // moves to the frontier model.
  noteRepeat(call, text) {
    const failed = text.startsWith('{"error":true');
    const key = failed ? `${call.name} ${JSON.stringify(call.args)} ${text}` : null;
    this.repeat = key && key === this.repeatKey ? this.repeat + 1 : key ? 1 : 0;
    this.repeatKey = key;
    if (this.repeat >= STUCK_REPEATS && this.engine === "local") {
      this.repeat = 0;
      this.repeatKey = null;
      if (this.settings.mode === "local") return;
      this.failOver("local_stuck", `${call.name} failed the same way ${STUCK_REPEATS} times`);
    }
  }

  // Why the episode is not done, or null when it is.
  unmetGoal() {
    if (!this.lastQa) return "run cut_build and cut_qa on the current inputs.";
    if (!qaPassed(this.lastQa)) return "cut_qa does not pass; fix what it reports, rebuild and run cut_qa again.";
    const short = timingReport(this.project).filter((row) => row.ok !== true);
    if (short.length)
      return `scenes ${short.map((row) => row.scene).join(", ")} do not cover their narration (actionSec < voSec); add holds, record, rebuild and QA.`;
    return null;
  }

  failOver(reason, detail) {
    this.engine = "frontier";
    this.fallback = { reason, detail, atTurn: this.turns };
    this.emit("fallback", this.fallback);
  }

  addUsage(side, usage) {
    if (!usage) return;
    this.usage[side].prompt += Number(usage.prompt_tokens) || 0;
    this.usage[side].completion += Number(usage.completion_tokens) || 0;
  }

  // Runs one tool call through the VideoService session and returns the text
  // the model reads back.
  async execTool(call) {
    this.toolCalls += 1;
    const spec = AGENT_TOOL_BY_NAME.get(call.name);
    this.emit("tool", { name: call.name });
    if (spec.name === "ask_frontier") return this.askFrontier(call.args);
    const args = { ...call.args };
    // Small models often send arrays and objects as JSON text.
    for (const [key, value] of Object.entries(args)) {
      const schema = spec.parameters[key];
      if (typeof value === "string" && schema && schema.type !== "string" && /^\s*[[{]/.test(value)) {
        try {
          args[key] = JSON.parse(value);
          this.recoveredCalls += 1;
        } catch {
          /* the tool reports the bad argument */
        }
      }
    }
    if (spec.name === "music_render" && args.strudel === undefined && typeof this.storyboard.strudel === "string")
      args.strudel = this.storyboard.strudel;
    if (PROJECT_TOOLS.has(spec.name)) {
      args.slug = this.storyboard.slug;
      args.repo = this.storyboard.repo;
    }
    // One simulator per episode: the model need not copy its id.
    if (spec.parameters.simId && args.simId === undefined && this.simIds.size > 0)
      args.simId = [...this.simIds].at(-1);
    if (spec.name === "sim_start") {
      args.repo = this.storyboard.repo;
      if (args.scenario === undefined && this.storyboard.scenario) args.scenario = this.storyboard.scenario;
    }
    let result = await this.session.call(spec.tool, args);
    // Jobs: wait here, so the model sees the final result.
    while (!result.isError && result.structuredContent?.state === "running" && result.structuredContent?.jobId) {
      if (this.signal.aborted) break;
      const status = await this.session.call("video_job_status", {
        jobId: result.structuredContent.jobId,
        waitSec: this.runner.jobWaitSec,
      });
      if (status.isError) {
        result = status;
        break;
      }
      const s = status.structuredContent;
      if (s.state === "running") continue;
      result =
        s.state === "succeeded"
          ? { content: [], structuredContent: s.result ?? {} }
          : { isError: true, content: [], structuredContent: { code: s.error?.code || `job_${s.state}`, message: s.error?.message || s.state } };
    }
    const structured = result.structuredContent ?? {};
    if (result.isError && STOP_CODES.has(structured.code)) {
      this.stopped = { code: structured.code, message: structured.message || "Stopped on this Mac." };
      this.controller.abort(structured.code);
    }
    const extra = {};
    if (!result.isError) {
      if (spec.name === "sim_start" && typeof structured.simId === "string") this.simIds.add(structured.simId);
      if (spec.name === "sim_stop") this.simIds.delete(args.simId);
      if (spec.name === "scene_record") {
        const failures = Array.isArray(structured.locatorFailures) ? structured.locatorFailures : [];
        this.locatorFailuresTotal += failures.length;
        this.lastLocatorFailures = failures.length;
      }
      if (spec.name === "cut_qa") {
        this.qaRuns += 1;
        this.lastQa = structured;
      } else if (MUTATING_TOOLS.has(spec.name)) {
        // The last QA no longer describes the cut.
        this.lastQa = null;
      }
      if (spec.name === "scene_record" || spec.name === "voice_render" || spec.name === "cut_build")
        extra.timing = timingReport(this.project);
      if (spec.name === "cut_qa") extra.timing = timingReport(this.project);
    }
    return resultText(result, extra, spec.name === "sim_snapshot" ? MAX_SNAPSHOT_RESULT_CHARS : MAX_TOOL_RESULT_CHARS);
  }

  async askFrontier(args) {
    const task = args.task;
    if (!Object.hasOwn(FRONTIER_TASKS, task) || typeof args.context !== "string" || !args.context.trim())
      return JSON.stringify({ error: true, code: "invalid_tool_call", message: "task must be story, review, copy or fixture-design, with context text." });
    this.escalations += 1;
    this.escalationsByTask[task] = (this.escalationsByTask[task] || 0) + 1;
    this.emit("escalation", { task });
    try {
      const target = await this.runner.frontierTarget();
      const { message, usage } = await chatCompletion({
        fetchImpl: this.runner.fetch,
        baseUrl: target.baseUrl,
        token: target.token,
        model: this.settings.frontierModel,
        messages: [
          { role: "system", content: FRONTIER_TASKS[task] },
          {
            role: "user",
            content: `Storyboard: ${this.storyboard.title} (${this.storyboard.repo}, ${this.storyboard.slug}).\n\n${truncate(args.context, MAX_ESCALATION_CONTEXT)}`,
          },
        ],
        tools: null,
        timeoutMs: this.runner.frontierTimeoutMs,
        signal: this.signal,
        extraHeaders: { "X-Ditto-Session-Id": `ditto-video-${this.id}-ask` },
      });
      this.addUsage("frontier", usage);
      const text = typeof message.content === "string" ? message.content : "";
      return JSON.stringify({ task, answer: truncate(text, MAX_ESCALATION_CHARS) });
    } catch (error) {
      if (error instanceof ModelCallError && error.kind === "cancelled") throw error;
      return JSON.stringify({ error: true, code: error?.code || "frontier_unavailable", message: error?.message || "The frontier model is unavailable." });
    }
  }

  // §4.4 reward signals, free to compute from the run and the work dir.
  metrics(outcome) {
    const timing = this.project ? timingReport(this.project) : [];
    const lufs = Number.isFinite(this.lastQa?.lufs) ? this.lastQa.lufs : null;
    const scenesOk = timing.length > 0 && timing.every((row) => row.ok === true);
    const qaPass = qaPassed(this.lastQa);
    return {
      episodeId: this.id,
      at: new Date(this.startedAt).toISOString(),
      repo: this.storyboard.repo,
      slug: this.storyboard.slug,
      title: this.storyboard.title,
      outcome,
      engine: this.fallback ? "local→frontier" : this.engine,
      mode: this.settings.mode,
      localModel: this.settings.mode === "frontier" ? null : this.settings.model || this.resolvedLocalModel || null,
      frontierModel: this.frontierTurns > 0 || this.escalations > 0 ? this.settings.frontierModel : null,
      fallback: this.fallback,
      cutQaPass: qaPass,
      qaRuns: this.qaRuns,
      actionCoversVo: timing.map(({ scene, actionSec, voSec, ok }) => ({ scene, actionSec, voSec, ok })),
      allScenesCoverVo: scenesOk,
      locatorFailuresFinal: this.lastLocatorFailures,
      locatorFailuresTotal: this.locatorFailuresTotal,
      lufs,
      lufsInRange: lufs !== null && Math.abs(lufs - TARGET_LUFS) <= LUFS_TOLERANCE,
      frontierEscalations: this.escalations,
      escalationsByTask: this.escalationsByTask,
      success: outcome === "finished" && qaPass && scenesOk && this.lastLocatorFailures === 0,
      turns: this.turns,
      localTurns: this.localTurns,
      frontierTurns: this.frontierTurns,
      toolCalls: this.toolCalls,
      parseFailures: this.parseFailures,
      nudges: this.nudges,
      recoveredToolCalls: this.recoveredCalls,
      tokens: this.usage,
      wallSec: round2((this.runner.now() - this.startedAt) / 1000),
      ...(this.error ? { error: this.error } : {}),
    };
  }

  async persist() {
    const workDir = this.project?.workDir;
    const metricsFile = this.metricsFile || (workDir ? path.join(workDir, "agent-episodes.jsonl") : null);
    const transcriptDir = this.transcriptDir || (workDir ? path.join(workDir, "agent") : null);
    try {
      if (metricsFile) {
        await fsp.mkdir(path.dirname(metricsFile), { recursive: true });
        await fsp.appendFile(metricsFile, `${JSON.stringify(this.result)}\n`);
      }
      if (transcriptDir) {
        await fsp.mkdir(transcriptDir, { recursive: true });
        await fsp.writeFile(
          path.join(transcriptDir, `${this.id}.json`),
          JSON.stringify({ id: this.id, metrics: this.result, tools: openAiTools(), messages: this.messages }),
        );
      }
    } catch {
      /* metrics are best effort; the episode's outcome stands */
    }
  }
}

// The assistant message as it goes back into the transcript: only usable
// calls keep their tool_calls entry; failed ones are answered by id too, so
// every failure id must appear.
function assistantRecord(message, calls, failures) {
  const toolCalls = [
    ...calls.map((call) => ({ id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) } })),
    ...failures.map((failure) => ({
      id: failure.id,
      type: "function",
      function: { name: failure.name || "invalid", arguments: "{}" },
    })),
  ];
  const content = typeof message.content === "string" && !calls.some((call) => call.recovered) ? message.content : "";
  return { role: "assistant", content, tool_calls: toolCalls };
}

module.exports = {
  AGENT_TOOLS,
  DEFAULT_BASE_URL,
  DEFAULT_FRONTIER_MODEL,
  PERSONA,
  SKILL_CARD,
  VideoAgentError,
  VideoAgentRunner,
  VideoAgentSettings,
  chatCompletion,
  normalizeSettings,
  openAiTools,
  parseToolCalls,
  qaPassed,
  timingReport,
  validateStoryboard,
};
