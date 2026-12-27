/**
 * video-engine: a thin dispatcher over the engine's stages, for people,
 * make.sh and Ditto Desktop. See ../README.md for the full interface.
 *
 *   video-engine <command> <project-dir> [--manifest <path>] [--work <dir>]
 *                [--json] [command options]
 *   video-engine sim-snapshot|sim-control --sim-url <url> [--json] [options]
 *   video-engine voices [--provider <id>] [--language <code>] [--key-file <path>] [--json]
 *
 * With --json, every child's output goes to stderr and stdout carries exactly
 * one JSON line: {ok: true, command, engineVersion, project, manifest, work,
 * result} or {ok: false, command, engineVersion, error: {code, message,
 * exitCode}}. Secrets (DITTO_TOKEN, ELEVENLABS_API_KEY,
 * GOOGLE_TTS_ACCESS_TOKEN) pass through the environment or --key-file only,
 * never as arguments.
 */
import { spawn } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs"
import { constants as osConstants } from "node:os"
import { basename, dirname, isAbsolute, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

import { UnsafeTargetError } from "./atomic-write"
import { chromiumInstalled } from "./chromium"
import {
  dittoRegistry,
  FLAG_SOURCES,
  FlagRegistryError,
  type FlagRegistrySnapshot,
  type FlagSource,
  growthBookRegistry,
  launchDarklyRegistry,
  manifestFlags,
} from "./flag-registry"
import { builtMp4, inspect, InspectError } from "./inspect"
import { Hero3dError, runHero3d } from "./hero3d"
import {
  mediaPaths,
  patchManifestFile,
  relativeFile,
  validateManifest,
} from "./manifest-patch"
import {
  type Aspect,
  ASPECTS,
  reframe,
  ReframeError,
  thumbnail,
} from "./reframe"
import { perceptualDiff, PerceptualError, readTimeline } from "./perceptual"
import { LOCATOR_FAILURE_FILE } from "./record-lib"
import {
  clearLocatorFailures,
  cliStageRunner,
  failedLocators,
  rebuild,
  RebuildError,
  SLUG,
} from "./rebuild"
import { compileSceneFile, StepError } from "./scene-compile"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const PY_DIR = resolve(ROOT, "python")
const SRC_DIR = resolve(ROOT, "src")
const VERSION: string = JSON.parse(
  readFileSync(resolve(ROOT, "package.json"), "utf8")
).version
const PYTHON = [
  "uv",
  "run",
  "-q",
  "--python",
  "3.12",
  "--with",
  "numpy",
  "--with",
  "scipy",
  "--with",
  "soundfile",
  "--with",
  "kokoro-onnx",
  "python",
  "-I",
]
const INSTALL: Record<string, string> = {
  uv: "brew install uv",
  ffmpeg: "brew install ffmpeg",
  ffprobe: "brew install ffmpeg",
}

export const MAX_BYTES_DEFAULT = 1024 * 1024

interface Spec {
  flags: readonly string[]
  values: readonly string[]
  /** Values the command cannot run without. */
  required?: readonly string[]
  /** false: no <project-dir> (the sim commands). */
  project?: boolean
  /** Whether the manifest must exist. */
  manifest?: boolean
}

const COMMANDS = {
  tts: { flags: ["--no-cache", "--cache-only"], values: ["--key-file"] },
  chrome: { flags: [], values: [] },
  record: {
    flags: [],
    values: ["--sim-url", "--scenes", "--sim-journal", "--scenario"],
  },
  film: { flags: [], values: ["--stills"] },
  build: { flags: ["--audio-only", "--stems", "--phone"], values: [] },
  captions: { flags: [], values: ["--out"] },
  qa: { flags: [], values: ["--flag-registry"] },
  rebuild: {
    flags: ["--dry-run", "--update-committed"],
    values: ["--slug", "--sim-url", "--scenario", "--action-timeout"],
    manifest: false,
  },
  "flag-registry": {
    flags: [],
    values: ["--source", "--file", "--out"],
    required: ["--out"],
  },
  "scene-compile": {
    flags: [],
    values: ["--scene", "--steps"],
    required: ["--scene", "--steps"],
    manifest: false,
  },
  "manifest-patch": { flags: [], values: ["--patch"], required: ["--patch"] },
  "sim-snapshot": {
    flags: [],
    values: [
      "--sim-url",
      "--route",
      "--out",
      "--max-bytes",
      "--journal",
      "--scenario",
    ],
    required: ["--sim-url", "--out"],
    project: false,
  },
  "sim-control": {
    flags: [],
    values: ["--sim-url", "--op", "--args", "--journal", "--scenario"],
    required: ["--sim-url", "--op"],
    project: false,
  },
  inspect: {
    flags: [],
    values: ["--at", "--out", "--max-bytes"],
    required: ["--at", "--out"],
  },
  reframe: { flags: [], values: ["--aspect"], required: ["--aspect"] },
  diff: { flags: [], values: ["--old"], required: ["--old"] },
  thumbnail: { flags: [], values: ["--at"] },
  voices: {
    flags: [],
    values: ["--provider", "--language", "--key-file"],
    project: false,
  },
  hero3d: {
    flags: ["--dry-run"],
    values: [
      "--image",
      "--out",
      "--duration",
      "--fps",
      "--yaw",
      "--pitch",
      "--card-x",
      "--accent",
      "--card-bg",
      "--bg",
      "--backdrop",
      "--spp",
      "--size",
      "--bloodshot-dir",
      "--still",
    ],
    required: ["--image", "--out"],
    project: false,
  },
} as const satisfies Record<string, Spec>
type Command = keyof typeof COMMANDS
const spec = (c: Command): Spec => COMMANDS[c]

const USAGE = `usage: video-engine <command> <project-dir> [--manifest <path>] [--work <dir>] [--json] [options]

commands:
  tts             voice lines -> <work>/audio/vo     [--key-file <path>] [--no-cache | --cache-only]
  chrome          browser frames -> <work>/chrome
  record          run <project-dir>/record.ts        [--sim-url <url>] [--scenes a,b] [--sim-journal <file>] [--scenario S]
  build           cut -> <work>/out/<output>.mp4     [--audio-only] [--stems] [--phone]
  film            film.html scenes -> <work>/build/video.mp4; then build --audio-only   [--stills 0.5,3.2]
  captions        generate SRT -> <work>/out/<output>.srt [--out <file.srt>]
  qa              check the cut -> <work>/build/qa.json   [--flag-registry <snapshot.json>]
  rebuild         <repo-dir>: record, tts, chrome, build and qa every committed .ditto/videos/<slug>/
                  against the repo's own [simulator]   [--slug a,b] [--dry-run] [--update-committed]
                  [--sim-url <url>] [--scenario S] [--action-timeout <ms>]   (--work: the work root)
  flag-registry   flag rollout snapshot for the audit    --out <file.json> [--source ditto|growthbook|launchdarkly] [--file <features.json>]
  scene-compile   steps -> <project-dir>/scenes/<scene>.ts   --scene <name> --steps <file.json>
  manifest-patch  RFC 6902 patch on the manifest     --patch <file.json>
  inspect         contact sheet of the cut           --at <1.5,3|scenes> --out <file.jpg> [--max-bytes N]
  reframe         narrow cut following the cursor    --aspect <9:16|1:1>  -> <work>/out/<output>-9x16.mp4 + .srt
  diff            old cut vs the built one, dHash per scene   --old <file.mp4>   -> {scenes, changed, markdown}
  thumbnail       1280x720 and 720x1280 cover JPEGs  [--at <seconds>]    (default: the longest scene's midpoint)

  video-engine sim-snapshot --sim-url <url> [--route R] --out <file.jpg> [--max-bytes N] [--journal <file>] [--scenario S]
  video-engine sim-control  --sim-url <url> --op <op> [--args <file.json>] [--journal <file>] [--scenario S]
  video-engine voices       [--provider <id>] [--language <code>] [--key-file <path>]   voices per provider
  video-engine hero3d       --image <lifted.png> --out <clip.mp4> [--duration 4.0] [--fps 30] [--yaw -14] [--pitch 4]
                            [--accent "#22c55e"] [--bg dark|light|wavegrid] [--backdrop <img.png>] [--still <sec>]
                            [--bloodshot-dir <path>] [--dry-run]   macOS Apple Silicon Bloodshot 3D hero-card plate

qa without --flag-registry fetches the snapshot from the manifest's flags.registry
(ditto reads DITTO_TOKEN and DITTO_API_BASE) into <work>/build/flag-registry.json.

--scenario opens every simulator page with ?scenario=S (letters, digits, - and _).

--manifest defaults to <project-dir>/video.json; --work defaults to <project-dir>.
video-engine --version prints the engine version.`

export class EngineError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly exitCode = 1,
    /** Structured detail for --json callers (error.details). */
    readonly details?: unknown
  ) {
    super(message)
  }
}

interface Args {
  command: Command
  project: string
  manifest: string
  work: string
  json: boolean
  flags: string[]
  values: Record<string, string>
}

export function parseArgs(argv: string[]): Args {
  const [command, ...rest] = argv
  if (!command || !(command in COMMANDS)) {
    throw new EngineError(
      "usage",
      command ? `unknown command ${command}\n${USAGE}` : USAGE,
      2
    )
  }
  const sp = spec(command as Command)
  const positional: string[] = []
  const flags: string[] = []
  const values: Record<string, string> = {}
  let json = false
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]
    if (a === "--json") json = true
    else if (sp.flags.includes(a)) flags.push(a)
    else if (
      (sp.project !== false && (a === "--manifest" || a === "--work")) ||
      sp.values.includes(a)
    ) {
      const v = rest[++i]
      if (!v || v.startsWith("--"))
        throw new EngineError("usage", `${a} needs a value`, 2)
      values[a] = v
    } else if (a.startsWith("--"))
      throw new EngineError("usage", `${command} does not take ${a}`, 2)
    else positional.push(a)
  }
  if (sp.project === false) {
    if (positional.length) {
      throw new EngineError("usage", `${command} takes no <project-dir>`, 2)
    }
  } else if (positional.length !== 1) {
    throw new EngineError("usage", `${command} takes one <project-dir>`, 2)
  }
  for (const r of sp.required ?? []) {
    if (!values[r]) throw new EngineError("usage", `${command} needs ${r}`, 2)
  }
  if (
    values["--max-bytes"] !== undefined &&
    !/^[1-9][0-9]{3,8}$/.test(values["--max-bytes"])
  ) {
    throw new EngineError(
      "usage",
      "--max-bytes must be a whole number from 1000",
      2
    )
  }
  if (
    values["--provider"] !== undefined &&
    !/^[a-z][a-z0-9_-]{0,31}$/.test(values["--provider"])
  ) {
    throw new EngineError("usage", "--provider must be a provider id", 2)
  }
  if (
    values["--language"] !== undefined &&
    !/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(values["--language"])
  ) {
    throw new EngineError("usage", "--language must be a BCP-47 code", 2)
  }
  if (
    values["--scenario"] !== undefined &&
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(values["--scenario"])
  ) {
    throw new EngineError(
      "usage",
      "--scenario must be letters, digits, - and _",
      2
    )
  }
  if (
    values["--aspect"] !== undefined &&
    !Object.hasOwn(ASPECTS, values["--aspect"])
  ) {
    throw new EngineError("usage", "--aspect must be 9:16 or 1:1", 2)
  }
  if (
    command === "thumbnail" &&
    values["--at"] !== undefined &&
    !/^\d+(\.\d+)?$/.test(values["--at"])
  ) {
    throw new EngineError("usage", "--at must be a number of seconds", 2)
  }
  if (
    values["--stills"] !== undefined &&
    !/^\d+(\.\d+)?(,\d+(\.\d+)?)*$/.test(values["--stills"])
  ) {
    throw new EngineError("usage", "--stills must be seconds, like 0.5,3.2", 2)
  }
  if (
    command === "hero3d" &&
    values["--duration"] !== undefined &&
    !/^\d+(\.\d+)?$/.test(values["--duration"])
  ) {
    throw new EngineError("usage", "--duration must be a number of seconds", 2)
  }
  if (
    command === "hero3d" &&
    values["--fps"] !== undefined &&
    !/^\d+$/.test(values["--fps"])
  ) {
    throw new EngineError("usage", "--fps must be a whole number", 2)
  }
  if (
    command === "hero3d" &&
    values["--yaw"] !== undefined &&
    !/^-?\d+(\.\d+)?$/.test(values["--yaw"])
  ) {
    throw new EngineError("usage", "--yaw must be a number in degrees", 2)
  }
  if (
    command === "hero3d" &&
    values["--pitch"] !== undefined &&
    !/^-?\d+(\.\d+)?$/.test(values["--pitch"])
  ) {
    throw new EngineError("usage", "--pitch must be a number in degrees", 2)
  }
  if (
    command === "hero3d" &&
    values["--card-x"] !== undefined &&
    !/^-?\d+(\.\d+)?$/.test(values["--card-x"])
  ) {
    throw new EngineError("usage", "--card-x must be a number", 2)
  }
  if (
    command === "hero3d" &&
    values["--spp"] !== undefined &&
    !/^\d+$/.test(values["--spp"])
  ) {
    throw new EngineError("usage", "--spp must be a whole number", 2)
  }
  if (
    command === "hero3d" &&
    values["--still"] !== undefined &&
    !/^\d+(\.\d+)?$/.test(values["--still"])
  ) {
    throw new EngineError("usage", "--still must be a number of seconds", 2)
  }
  if (flags.includes("--no-cache") && flags.includes("--cache-only")) {
    throw new EngineError("usage", "--no-cache and --cache-only conflict", 2)
  }
  const project = resolve(positional[0] ?? ".")
  const manifestArg = values["--manifest"] ?? "video.json"
  const manifest = isAbsolute(manifestArg)
    ? manifestArg
    : resolve(project, manifestArg)
  const work = resolve(values["--work"] ?? project)
  delete values["--manifest"]
  delete values["--work"]
  return {
    command: command as Command,
    project,
    manifest,
    work,
    json,
    flags,
    values,
  }
}

function need(...tools: string[]) {
  for (const t of tools) {
    if (!Bun.which(t)) {
      throw new EngineError(
        "video_dependency_missing",
        `${t} is not installed; install it with: ${INSTALL[t] ?? t}`,
        127
      )
    }
  }
}

function run(
  cmd: string[],
  json: boolean,
  env: Record<string, string> = {}
): Promise<number> {
  return new Promise((done, fail) => {
    const child = spawn(cmd[0], cmd.slice(1), {
      // Under --json only the result line may reach stdout.
      stdio: json ? ["ignore", 2, 2] : "inherit",
      env: { ...process.env, ...env },
    })
    child.on("error", fail)
    child.on("close", (code, signal) =>
      done(code ?? (signal ? 128 + (osConstants.signals[signal] ?? 0) : 1))
    )
  })
}

/** Runs cmd and returns its stdout; stderr goes where run() sends it. */
function capture(
  cmd: string[],
  json: boolean
): Promise<{ code: number; stdout: string }> {
  return new Promise((done, fail) => {
    const child = spawn(cmd[0], cmd.slice(1), {
      stdio: ["ignore", "pipe", json ? 2 : "inherit"],
      env: process.env,
    })
    let stdout = ""
    child.stdout?.setEncoding("utf8")
    child.stdout?.on("data", (d: string) => (stdout += d))
    child.on("error", fail)
    child.on("close", (code, signal) =>
      done({
        code: code ?? (signal ? 128 + (osConstants.signals[signal] ?? 0) : 1),
        stdout,
      })
    )
  })
}

export interface VoiceList {
  providers: {
    id: string
    name: string
    where: "local" | "proxy" | "byok"
    available: boolean
    voices: { id: string; name: string }[]
    error?: string
  }[]
}

/** voices without --json: one block per provider. */
export function formatVoices(list: VoiceList): string {
  return list.providers
    .map((p) => {
      const head = `${p.id} (${p.name}, ${p.where})`
      if (!p.available) return `${head}: ${p.error ?? "unavailable"}`
      const rows = p.voices.map((v) =>
        v.name && v.name !== v.id ? `  ${v.id}  ${v.name}` : `  ${v.id}`
      )
      return [`${head}: ${p.voices.length} voice(s)`, ...rows].join("\n")
    })
    .join("\n\n")
}

async function executeVoices(a: Args): Promise<VoiceList> {
  need("uv")
  const opt = (flag: string) =>
    a.values[flag] ? [flag, a.values[flag]] : ([] as string[])
  const { code, stdout } = await capture(
    [
      ...PYTHON,
      resolve(PY_DIR, "tts.py"),
      "voices",
      ...opt("--provider"),
      ...opt("--language"),
      ...opt("--key-file"),
    ],
    a.json
  )
  const line = stdout.trim().split("\n").pop() ?? ""
  let list: VoiceList | null = null
  try {
    list = JSON.parse(line) as VoiceList
  } catch {
    list = null
  }
  if (code !== 0) {
    const why = list?.providers?.find((p) => p.error)?.error
    throw new EngineError(
      code === 2 && why ? "voices_unavailable" : "step_failed",
      why ?? `voices exited with code ${code}`,
      code
    )
  }
  if (!list || !Array.isArray(list.providers)) {
    throw new EngineError("result_missing", "voices printed no voice list")
  }
  if (!a.json) console.log(formatVoices(list))
  return list
}

function readJSON<T>(path: string): T {
  if (!existsSync(path)) {
    throw new EngineError(
      "result_missing",
      `expected ${basename(path)} at ${path}`
    )
  }
  return JSON.parse(readFileSync(path, "utf8")) as T
}

interface Manifest {
  output: string
  slug?: string
  scenes?: { name: string }[]
  chrome?: Record<string, unknown>
  flags?: unknown
}

/** The checkout a project lives in: the nearest parent with .git, else the project. */
export function repoRootOf(project: string): string {
  let dir = project
  for (;;) {
    if (existsSync(resolve(dir, ".git"))) return dir
    const up = dirname(dir)
    if (up === dir) return project
    dir = up
  }
}

/** Flags a recorded scene turned on by hand (record-lib's `flags` event). */
function flagsSetByHand(work: string, m: Manifest): string[] {
  const out = new Set<string>()
  for (const { name } of m.scenes ?? []) {
    const f = resolve(work, "rec", name, "events.json")
    if (!existsSync(f)) continue
    try {
      const events = JSON.parse(readFileSync(f, "utf8")) as {
        type?: string
        data?: { flags?: Record<string, unknown> }
      }[]
      for (const e of events)
        if (e?.type === "flags")
          for (const [k, v] of Object.entries(e.data?.flags ?? {}))
            if (v === true) out.add(k)
    } catch {
      // An unreadable event log is qa's to report.
    }
  }
  return [...out]
}

/**
 * The registry snapshot for the manifest's flags, from `source` (default: the
 * manifest's flags.registry, else ditto). Throws FlagRegistryError.
 */
export async function flagRegistrySnapshot(
  a: Args,
  m: Manifest,
  { source, file }: { source?: string; file?: string } = {},
  env: Record<string, string | undefined> = process.env,
  fetchImpl?: typeof fetch
): Promise<FlagRegistrySnapshot> {
  const mf = manifestFlags(m)
  const keys = [
    ...new Set([
      ...mf.used,
      ...mf.overrides.map((o) => o.key),
      ...flagsSetByHand(a.work, m),
    ]),
  ]
  const src = (source ?? mf.registry.source) as FlagSource
  if (!FLAG_SOURCES.includes(src))
    throw new EngineError(
      "usage",
      `--source must be one of ${FLAG_SOURCES.join(", ")}`,
      2
    )
  switch (src) {
    case "ditto": {
      const token = env.DITTO_TOKEN
      if (!token)
        throw new FlagRegistryError(
          "the Ditto flag registry needs a signed-in token (DITTO_TOKEN)"
        )
      if (!keys.length)
        return {
          source: "ditto",
          fetchedAt: new Date().toISOString(),
          flags: [],
        }
      return dittoRegistry(keys, {
        apiBase: env.DITTO_API_BASE || "https://api.heyditto.ai",
        token,
        fetchImpl,
      })
    }
    case "growthbook": {
      const root = repoRootOf(a.project)
      const target = file
        ? resolve(file)
        : mf.registry.file
          ? resolve(root, mf.registry.file)
          : undefined
      if (!target)
        throw new FlagRegistryError(
          "the GrowthBook registry needs flags.registry.file (or --file)"
        )
      // A manifest-named file stays inside the checkout.
      if (!file && !insideDir(target, root))
        throw new FlagRegistryError(
          "flags.registry.file must stay inside the repository"
        )
      return growthBookRegistry(target, keys)
    }
    case "launchdarkly":
      return launchDarklyRegistry(keys, {
        project: mf.registry.project ?? "",
        environment: mf.registry.environment ?? "production",
      })
  }
}

function insideDir(file: string, dir: string): boolean {
  let real: string
  try {
    real = realpathSync(file)
  } catch {
    return resolve(file).startsWith(`${resolve(dir)}${sep}`)
  }
  return real.startsWith(`${realpathSync(dir)}${sep}`)
}

async function step(
  a: Args,
  cmd: string[],
  env?: Record<string, string>
): Promise<void> {
  const code = await run(cmd, a.json, env)
  if (code !== 0) {
    throw new EngineError(
      "step_failed",
      `${a.command} exited with code ${code}`,
      code
    )
  }
}

/**
 * step() for record: when the recording fails and a scene wrote a locator
 * failure, the error is `locator_failed` and names the locators
 * (error.details.locatorFailures).
 */
async function stepWithLocators(
  a: Args,
  scenes: string[],
  cmd: string[],
  env?: Record<string, string>
): Promise<void> {
  try {
    await step(a, cmd, env)
  } catch (e) {
    const failures = failedLocators(a.work, scenes, LOCATOR_FAILURE_FILE)
    if (!(e instanceof EngineError) || !failures.length) throw e
    const list = failures
      .map((f) => `${f.scene}: ${f.action} ${f.locator}`)
      .join("; ")
    throw new EngineError(
      "locator_failed",
      `a scene's target no longer acts: ${list}`,
      e.exitCode,
      { locatorFailures: failures }
    )
  }
}

/** `rebuild`: <project-dir> is the repository; --work is the work root. */
async function executeRebuild(a: Args): Promise<unknown> {
  const slugs = a.values["--slug"]
    ?.split(",")
    .map((s) => s.trim())
    .filter(Boolean)
  if (slugs?.some((s) => !SLUG.test(s)))
    throw new EngineError(
      "usage",
      "--slug must be video slugs (a-z, 0-9, -)",
      2
    )
  const timeout = a.values["--action-timeout"]
  if (
    timeout !== undefined &&
    (!/^[1-9][0-9]{2,5}$/.test(timeout) || Number(timeout) > 600_000)
  )
    throw new EngineError(
      "usage",
      "--action-timeout must be milliseconds from 100 to 600000",
      2
    )
  if (a.flags.includes("--dry-run") && a.flags.includes("--update-committed"))
    throw new EngineError(
      "usage",
      "--dry-run and --update-committed conflict",
      2
    )
  const simUrl = a.values["--sim-url"]
  if (simUrl !== undefined) {
    let host = ""
    try {
      host = new URL(simUrl).hostname
    } catch {}
    if (host !== "127.0.0.1" && host !== "localhost")
      throw new EngineError(
        "usage",
        "--sim-url must be on 127.0.0.1 or localhost",
        2
      )
  }
  if (
    !existsSync(resolve(a.project, ".git")) &&
    !existsSync(resolve(a.project, ".ditto"))
  )
    throw new EngineError("usage", `${a.project} is not a repository`, 2)
  try {
    const result = await rebuild({
      repo: a.project,
      slugs,
      work: a.work === a.project ? undefined : a.work,
      simUrl,
      dryRun: a.flags.includes("--dry-run"),
      updateCommitted: a.flags.includes("--update-committed"),
      scenario: a.values["--scenario"],
      actionTimeoutMs: timeout ? Number(timeout) : undefined,
      runStage: cliStageRunner(resolve(SRC_DIR, "cli.ts")),
    })
    if (!result.ok) {
      const failed = result.videos.filter((v) => !v.ok)
      throw new EngineError(
        "rebuild_failed",
        failed
          .map((v) => `${v.slug}: ${v.failedStage} failed: ${v.error}`)
          .join("; "),
        1,
        result
      )
    }
    return result
  } catch (e) {
    if (e instanceof RebuildError)
      throw new EngineError(e.code, e.message, e.exitCode)
    throw e
  }
}

const maxBytes = (a: Args) =>
  Number(a.values["--max-bytes"] ?? MAX_BYTES_DEFAULT)

/** A JSON input file named by a flag; any parse failure is a usage error. */
function inputJSON(a: Args, flag: string): unknown {
  const file = a.values[flag]
  try {
    return JSON.parse(readFileSync(file, "utf8"))
  } catch {
    throw new EngineError("usage", `${flag} must name a readable JSON file`, 2)
  }
}

/** Playwright without its browser: the one dependency the sim commands add. */
const CHROMIUM_MISSING =
  "Playwright Chromium is not installed; install it with: bunx playwright install chromium"

async function needChromium() {
  if (!(await chromiumInstalled()))
    throw new EngineError("video_dependency_missing", CHROMIUM_MISSING, 127)
}

/**
 * The package a "cannot find module" error is missing: the module specifier
 * (Bun sets `specifier`; Node quotes it first in the message), reduced to its
 * package name. A resolved path counts only through its node_modules folder,
 * so a project path that merely contains "playwright" never matches.
 */
export function missingPackage(e: unknown): string | null {
  const err = e as { specifier?: unknown; message?: unknown } | null
  const msg = typeof err?.message === "string" ? err.message : String(e)
  const spec =
    typeof err?.specifier === "string"
      ? err.specifier
      : /Cannot find (?:package|module) ['"]([^'"]+)['"]/i.exec(msg)?.[1]
  if (!spec) return null
  const nm = spec.replace(/\\/g, "/").split("/node_modules/")
  if (nm.length > 1) {
    const parts = nm[nm.length - 1].split("/")
    return parts[0].startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]
  }
  if (spec.startsWith(".") || spec.startsWith("/") || /^[A-Za-z]:/.test(spec))
    return null
  const parts = spec.split("/")
  return parts[0].startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]
}

export function playwrightError(e: unknown): never {
  const msg = e instanceof Error ? e.message : String(e)
  // Only a missing playwright/playwright-core is this dependency error; any
  // other missing module (a broken engine file, say) stays itself.
  const pkg = missingPackage(e)
  if (pkg === "playwright" || pkg === "playwright-core") {
    throw new EngineError(
      "video_dependency_missing",
      "The playwright package is not installed; install it with: bun add playwright && bunx playwright install chromium",
      127
    )
  }
  if (/Executable doesn't exist|playwright install/i.test(msg)) {
    throw new EngineError("video_dependency_missing", CHROMIUM_MISSING, 127)
  }
  throw e
}

async function executeSim(a: Args): Promise<unknown> {
  // Loaded lazily: the other commands never need Playwright. A missing
  // playwright package fails this import, so it maps to the dependency error.
  const sim = await import("./sim").catch(playwrightError)
  const journal = a.values["--journal"]
    ? resolve(a.values["--journal"])
    : undefined
  try {
    if (a.command === "sim-snapshot") {
      return await sim.snapshot({
        url: a.values["--sim-url"],
        route: a.values["--route"],
        out: resolve(a.values["--out"]),
        maxBytes: maxBytes(a),
        journal,
        scenario: a.values["--scenario"],
      })
    }
    const args = a.values["--args"] ? inputJSON(a, "--args") : {}
    if (typeof args !== "object" || args === null || Array.isArray(args)) {
      throw new EngineError("usage", "--args must hold a JSON object", 2)
    }
    return await sim.control({
      url: a.values["--sim-url"],
      op: a.values["--op"],
      args,
      journal,
      scenario: a.values["--scenario"],
    })
  } catch (e) {
    simFailure(e, sim.SimError)
  }
}

/** Maps a sim-snapshot/sim-control failure to its engine error. */
export function simFailure(
  e: unknown,
  SimErrorClass: abstract new (...args: never[]) => {
    code: string
    message: string
    exitCode: number
  }
): never {
  if (e instanceof SimErrorClass)
    throw new EngineError(e.code, e.message, e.exitCode)
  // A --out that exists and is not a regular file (a symlink, a dir).
  if (e instanceof UnsafeTargetError)
    throw new EngineError("usage", e.message, 2)
  playwrightError(e)
}

/**
 * VIDEO_ENGINE_CONFINE=1 (set by Ditto Desktop): the manifest's output must
 * be a bare .mp4 name and every file it names must resolve, symlinks
 * included, inside the project or work dir. Skill users keep absolute paths.
 * Returns the violations; [] when confinement is off.
 */
export function confinementErrors(
  a: Pick<Args, "manifest" | "work">,
  m: unknown
): string[] {
  if (process.env.VIDEO_ENGINE_CONFINE !== "1") return []
  const errors = validateManifest(m).filter(
    (e) =>
      e.startsWith("/output") ||
      e.includes("relative path inside") ||
      e === "the manifest must be a JSON object"
  )
  // record.ts opens simRoute and each scene's route in the browser, so an
  // off-app route is refused here, before any Chromium preflight, and never
  // reaches a Desktop recording.
  for (const e of validateManifest(m))
    if (/^\/(simRoute|scenes\/\d+\/route) /.test(e)) errors.push(e)
  if (typeof m !== "object" || m === null || Array.isArray(m)) return errors
  const o = m as Record<string, unknown>
  const roots = [dirname(a.manifest), a.work]
    .filter((d) => existsSync(d))
    .map((d) => realpathSync(d))
  for (const { at, value } of mediaPaths(o)) {
    if (typeof value !== "string" || !relativeFile(value)) continue
    for (const base of [dirname(a.manifest), a.work]) {
      const p = resolve(base, value)
      if (!existsSync(p)) continue
      const real = realpathSync(p)
      if (!roots.some((r) => real === r || real.startsWith(`${r}${sep}`)))
        errors.push(`${at} resolves outside the project`)
    }
  }
  return [...new Set(errors)]
}

function confineManifest(a: Args, m: Manifest) {
  const errors = confinementErrors(a, m)
  if (errors.length)
    throw new EngineError("usage", `video.json: ${errors.join("; ")}`, 2)
}

async function executeHero3d(a: Args): Promise<unknown> {
  const numOpt = (k: string) =>
    a.values[k] === undefined ? undefined : Number(a.values[k])
  try {
    const result = await runHero3d({
      image: a.values["--image"],
      out: a.values["--out"],
      duration: numOpt("--duration"),
      fps: numOpt("--fps"),
      yaw: numOpt("--yaw"),
      pitch: numOpt("--pitch"),
      cardX: numOpt("--card-x"),
      accent: a.values["--accent"],
      cardBg: a.values["--card-bg"],
      bgMode: a.values["--bg"],
      backdrop: a.values["--backdrop"],
      spp: numOpt("--spp"),
      size: a.values["--size"],
      bloodshotDir: a.values["--bloodshot-dir"],
      still: numOpt("--still"),
      dryRun: a.flags.includes("--dry-run"),
      json: a.json,
    })
    if (!a.json) {
      if (result.dryRun) {
        console.log(
          `hero3d dry-run (${result.mode}): ${result.image} -> ${result.out} (${result.size} @ ${result.fps}fps, ${result.durationSec}s)`
        )
        if (result.renderCmd) console.log(result.renderCmd.join(" "))
      } else {
        console.log(
          `hero3d ${result.mode} -> ${result.out} (${result.size} @ ${result.fps}fps)`
        )
      }
    }
    return result
  } catch (e) {
    if (e instanceof Hero3dError)
      throw new EngineError(e.code, e.message, e.exitCode)
    throw e
  }
}

async function execute(a: Args): Promise<unknown> {
  if (a.command === "voices") return executeVoices(a)
  if (a.command === "hero3d") return executeHero3d(a)
  if (a.command === "rebuild") return executeRebuild(a)
  if (spec(a.command).project === false) return executeSim(a)
  if (a.command === "scene-compile") {
    try {
      return compileSceneFile(
        a.project,
        a.values["--scene"],
        resolve(a.values["--steps"])
      )
    } catch (e) {
      if (e instanceof StepError)
        throw new EngineError("invalid_steps", e.message, 2)
      if (e instanceof UnsafeTargetError)
        throw new EngineError("usage", e.message, 2)
      throw e
    }
  }
  if (a.command === "manifest-patch") {
    // The patched manifest passes the same confinement as every other
    // Desktop operation before it is written, so a patch cannot point
    // music, sfx, intro/outro, stems or output outside the project.
    return patchManifestFile(a.manifest, resolve(a.values["--patch"]), {
      confine: (m) => confinementErrors(a, m),
    })
  }
  if (!existsSync(a.manifest)) {
    throw new EngineError("usage", `no manifest at ${a.manifest}`, 2)
  }
  let m: Manifest
  try {
    m = readJSON<Manifest>(a.manifest)
  } catch (e) {
    if (e instanceof SyntaxError) {
      throw new EngineError("usage", `${a.manifest} is not valid JSON`, 2)
    }
    throw e
  }
  confineManifest(a, m)
  const py = (script: string, ...extra: string[]) => [
    ...PYTHON,
    resolve(PY_DIR, script),
    a.manifest,
    a.work,
    ...extra,
  ]
  switch (a.command) {
    case "tts": {
      need("uv", "ffmpeg")
      const keyFile = a.values["--key-file"]
      await step(
        a,
        py("tts.py", ...a.flags, ...(keyFile ? ["--key-file", keyFile] : []))
      )
      const vo = resolve(a.work, "audio/vo")
      const durs = readJSON<Record<string, number>>(
        resolve(vo, "durations.json")
      )
      const sources = existsSync(resolve(vo, "sources.json"))
        ? readJSON<Record<string, string>>(resolve(vo, "sources.json"))
        : {}
      return {
        lines: Object.entries(durs).map(([key, durSec]) => ({
          key,
          durSec,
          aligned: existsSync(resolve(vo, `${key}.align.json`)),
          source: sources[key] ?? null,
        })),
      }
    }
    case "chrome": {
      await step(a, [
        process.execPath,
        resolve(SRC_DIR, "render-chrome.ts"),
        a.manifest,
        a.work,
      ])
      return {
        dir: resolve(a.work, "chrome"),
        variants: Object.keys(m.chrome ?? {}).length
          ? Object.keys(m.chrome ?? {})
          : ["default"],
      }
    }
    case "record": {
      const script = resolve(a.project, "record.ts")
      if (!existsSync(script)) {
        throw new EngineError("usage", `no record.ts in ${a.project}`, 2)
      }
      const simUrl = a.values["--sim-url"]
      const only = a.values["--scenes"]
        ?.split(",")
        .map((name) => name.trim())
        .filter(Boolean)
      if (only?.length) {
        const known = new Set((m.scenes ?? []).map(({ name }) => name))
        const missing = only.filter((name) => !known.has(name))
        if (missing.length) {
          throw new EngineError(
            "usage",
            `no scene named ${missing.join(", ")} in ${a.manifest}`,
            2
          )
        }
      }
      await needChromium()
      const journal = a.values["--sim-journal"]
      const recorded = (m.scenes ?? []).filter(
        ({ name }) => !only?.length || only.includes(name)
      )
      clearLocatorFailures(a.work, LOCATOR_FAILURE_FILE)
      await stepWithLocators(
        a,
        recorded.map(({ name }) => name),
        [process.execPath, script, a.work],
        {
          VIDEO_ENGINE_RECORD_LIB: resolve(SRC_DIR, "record-lib.ts"),
          VIDEO_MANIFEST: a.manifest,
          ...(simUrl ? { SIM_URL: simUrl } : {}),
          ...(only?.length ? { VIDEO_SCENES: only.join(",") } : {}),
          ...(journal ? { SIM_CONTROL_JOURNAL: resolve(journal) } : {}),
          ...(a.values["--scenario"]
            ? { SIM_SCENARIO: a.values["--scenario"] }
            : {}),
        }
      )
      let events = 0
      const scenes = recorded.map(({ name }) => {
        const dir = resolve(a.work, "rec", name)
        const f = readJSON<{ t0: number; end: number }>(
          resolve(dir, "frames.json")
        )
        const ev = existsSync(resolve(dir, "events.json"))
          ? readJSON<unknown[]>(resolve(dir, "events.json")).length
          : 0
        events += ev
        return {
          name,
          durationSec: Math.round((f.end - f.t0) * 1000) / 1000,
          events: ev,
        }
      })
      const durationSec =
        Math.round(scenes.reduce((s, x) => s + x.durationSec, 0) * 1000) / 1000
      return { scenes, durationSec, events, locatorFailures: [] }
    }
    case "film": {
      need("ffmpeg")
      await needChromium()
      const stills = a.values["--stills"]
      await step(a, [
        process.execPath,
        resolve(SRC_DIR, "film.ts"),
        a.manifest,
        a.work,
        ...(stills ? ["--stills", stills] : []),
      ])
      if (stills) {
        return {
          stills: stills
            .split(",")
            .map((t) => resolve(a.work, "film", `still-${t}.jpg`)),
        }
      }
      return {
        picture: resolve(a.work, "build/video.mp4"),
        timeline: readJSON(resolve(a.work, "build/timeline.json")),
      }
    }
    case "build": {
      need("uv", "ffmpeg", "ffprobe")
      await step(a, py("build.py", ...a.flags))
      return readJSON(resolve(a.work, "build/result.json"))
    }
    case "captions": {
      need("uv")
      const outPath = a.values["--out"]
        ? resolve(a.values["--out"])
        : resolve(
            a.work,
            "out",
            `${basename(m.output).replace(/\.[^.]+$/, "")}.srt`
          )
      await step(a, py("captions.py", outPath))
      if (!existsSync(outPath)) {
        throw new EngineError(
          "result_missing",
          `expected captions at ${outPath}`
        )
      }
      const srtText = readFileSync(outPath, "utf8")
      const cueCount = srtText
        .split(/\r?\n\r?\n/)
        .map((block) => block.trim())
        .filter(Boolean).length
      return {
        srt: outPath,
        sizeBytes: Buffer.byteLength(srtText, "utf8"),
        cueCount,
      }
    }
    case "qa": {
      need("uv", "ffmpeg", "ffprobe")
      let registry = a.values["--flag-registry"]
        ? resolve(a.values["--flag-registry"])
        : undefined
      if (
        !registry &&
        (manifestFlags(m).declared || flagsSetByHand(a.work, m).length)
      ) {
        // A registry that cannot be read is an audit issue, not a crash:
        // the snapshot records why, and the audit fails.
        let snapshot:
          | FlagRegistrySnapshot
          | { source: string; error: string; flags: [] }
        try {
          snapshot = await flagRegistrySnapshot(a, m)
        } catch (e) {
          if (!(e instanceof FlagRegistryError)) throw e
          snapshot = {
            source: manifestFlags(m).registry.source,
            error: e.message,
            flags: [],
          }
        }
        mkdirSync(resolve(a.work, "build"), { recursive: true })
        registry = resolve(a.work, "build/flag-registry.json")
        writeFileSync(registry, `${JSON.stringify(snapshot, null, 1)}\n`)
      }
      await step(
        a,
        py("qa.py", ...(registry ? ["--flag-registry", registry] : []))
      )
      return readJSON(resolve(a.work, "build/qa.json"))
    }
    case "flag-registry": {
      let snapshot: FlagRegistrySnapshot
      try {
        snapshot = await flagRegistrySnapshot(a, m, {
          source: a.values["--source"],
          file: a.values["--file"],
        })
      } catch (e) {
        if (e instanceof FlagRegistryError)
          throw new EngineError("flag_registry_unavailable", e.message, 1)
        throw e
      }
      const out = resolve(a.values["--out"])
      writeFileSync(out, `${JSON.stringify(snapshot, null, 1)}\n`)
      return {
        file: out,
        source: snapshot.source,
        flags: snapshot.flags.length,
      }
    }
    case "inspect": {
      need("ffmpeg", "ffprobe")
      try {
        return inspect({
          work: a.work,
          manifest: m,
          at: a.values["--at"],
          out: resolve(a.values["--out"]),
          maxBytes: maxBytes(a),
        })
      } catch (e) {
        if (e instanceof InspectError)
          throw new EngineError(e.code, e.message, e.exitCode)
        throw e
      }
    }
    case "diff": {
      need("ffmpeg", "ffprobe")
      const old = resolve(a.values["--old"])
      if (!existsSync(old))
        throw new EngineError("usage", `no file at ${old}`, 2)
      try {
        return perceptualDiff({
          oldMp4: old,
          newMp4: builtMp4(a.work, m),
          timeline: readTimeline(a.work),
          title: m.slug ?? basename(a.project),
        })
      } catch (e) {
        if (e instanceof PerceptualError || e instanceof InspectError)
          throw new EngineError(e.code, e.message, e.exitCode)
        throw e
      }
    }
    case "reframe":
    case "thumbnail": {
      need("ffmpeg", "ffprobe")
      try {
        return a.command === "reframe"
          ? reframe({
              work: a.work,
              manifest: m,
              aspect: a.values["--aspect"] as Aspect,
            })
          : thumbnail({
              work: a.work,
              manifest: m,
              at:
                a.values["--at"] === undefined
                  ? undefined
                  : Number(a.values["--at"]),
            })
      } catch (e) {
        if (e instanceof ReframeError)
          throw new EngineError(e.code, e.message, e.exitCode)
        throw e
      }
    }
  }
}

export async function main(argv: string[]): Promise<number> {
  if (argv[0] === "--version") {
    console.log(VERSION)
    return 0
  }
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
    console.log(USAGE)
    return argv.length === 0 ? 2 : 0
  }
  const json = argv.includes("--json")
  const command = argv[0]
  try {
    const a = parseArgs(argv)
    const result = await execute(a)
    if (json) {
      const where =
        spec(a.command).project === false
          ? {}
          : a.command === "rebuild"
            ? { project: a.project }
            : { project: a.project, manifest: a.manifest, work: a.work }
      console.log(
        JSON.stringify({
          ok: true,
          command,
          engineVersion: VERSION,
          ...where,
          result,
        })
      )
    }
    return 0
  } catch (e) {
    const err =
      e instanceof EngineError
        ? e
        : new EngineError(
            "internal",
            e instanceof Error ? e.message : String(e),
            1
          )
    if (json) {
      console.log(
        JSON.stringify({
          ok: false,
          command,
          engineVersion: VERSION,
          error: {
            code: err.code,
            message: err.message,
            exitCode: err.exitCode,
            ...(err.details === undefined ? {} : { details: err.details }),
          },
        })
      )
    } else {
      console.error(`video-engine: ${err.message}`)
    }
    return err.exitCode
  }
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)))
}
