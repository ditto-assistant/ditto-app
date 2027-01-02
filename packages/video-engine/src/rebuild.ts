/**
 * `video-engine rebuild <repo-dir>`: rebuilds a repository's committed videos
 * (`.ditto/videos/<slug>/`) headless, against the repository's own simulator.
 * It is what a Ditto Code job runs for a re-cut or a drift dry run (see
 * ../runner/README.md).
 *
 * For each video it runs `record`, then `tts`, `chrome`, `build` and `qa`, as
 * the CLI's own commands. The simulator is the repository's: the `[simulator]`
 * `build` and `serve` commands of its committed `.ditto/config.toml`, served
 * on 127.0.0.1 and polled at `ready` until it answers. `--sim-url` uses one
 * that is already running instead.
 *
 * `--dry-run` stops after `record` (no audio, no cut) and reports the
 * locators that no longer act. `--update-committed` copies each finished MP4
 * and SRT back into the video's directory, as the committed outputs.
 *
 * Credentials: only the `tts` stage sees a Ditto credential. In a Ditto Code
 * runner the job's own token (AGENT_MCP_TOKEN, a ditto_agent_ token) is the
 * `ditto` provider's DITTO_TOKEN, and DITTO_API_BASE is the job's API origin.
 * An ElevenLabs key is never passed to any stage there. The simulator, the
 * recorder (which runs the repository's record.ts) and the build see neither.
 */
import { spawn } from "node:child_process"
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs"
import { connect, createServer } from "node:net"
import { tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"

import { workFile } from "./confine"
import { type PerceptualDiff, perceptualDiff, readTimeline } from "./perceptual"

/** Whether path is a directory; an entry removed or broken meanwhile is not. */
function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** A video's slug: its directory under .ditto/videos/. */
export const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/

/** Where a repository keeps its simulator config and its videos. */
export const CONFIG_PATH = ".ditto/config.toml"
export const VIDEOS_DIR = ".ditto/videos"

/** A drift dry run's default bound on each Playwright action. */
export const DRY_RUN_ACTION_TIMEOUT_MS = 8000

/** How long the simulator's build command may run. */
const BUILD_TIMEOUT_MS = 20 * 60_000

/** How long the simulator may take to answer `ready` once served. */
const READY_TIMEOUT_MS = 180_000

/** Credentials no stage but `tts` may see. */
const DITTO_SECRETS = [
  "AGENT_MCP_TOKEN",
  "DITTO_TOKEN",
  "DITTO_API_KEY",
  "AGENT_LLM_API_KEY",
  "DITTO_INFERENCE_API_KEY",
  "GITHUB_TOKEN",
  "GH_TOKEN",
]
/** Provider keys a runner must never use. */
const PROVIDER_KEYS = ["ELEVENLABS_API_KEY", "GOOGLE_TTS_ACCESS_TOKEN"]

export class RebuildError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly exitCode = 1
  ) {
    super(message)
  }
}

export interface SimulatorConfig {
  build: string
  serve: string
  ready: string
}

/** The `[simulator]` table's build, serve and ready, checked. */
export function parseSimulatorConfig(text: string): SimulatorConfig {
  let doc: Record<string, unknown>
  try {
    doc = Bun.TOML.parse(text) as Record<string, unknown>
  } catch (e) {
    throw new RebuildError(
      "usage",
      `${CONFIG_PATH} does not parse: ${e instanceof Error ? e.message : String(e)}`,
      2
    )
  }
  const sim = doc.simulator as Record<string, unknown> | undefined
  if (!sim || typeof sim !== "object")
    throw new RebuildError(
      "usage",
      `${CONFIG_PATH} has no [simulator] table`,
      2
    )
  const line = (key: string, v: unknown) => {
    if (typeof v !== "string" || !v.trim())
      throw new RebuildError("usage", `[simulator] ${key} is missing`, 2)
    if (/[\r\n\0]/.test(v) || v.length > 500)
      throw new RebuildError("usage", `[simulator] ${key} must be one line`, 2)
    return v.trim()
  }
  const serve = line("serve", sim.serve)
  if (!serve.includes("{port}"))
    throw new RebuildError("usage", "[simulator] serve must take {port}", 2)
  const ready = sim.ready === undefined ? "/" : line("ready", sim.ready)
  if (!/^\/(?!\/)[^\s\\]*$/.test(ready))
    throw new RebuildError("usage", "[simulator] ready must be a path", 2)
  return { build: line("build", sim.build), serve, ready }
}

export interface CommittedVideo {
  slug: string
  dir: string
}

/**
 * The committed videos: directories under .ditto/videos/ with a video.json
 * and a record.ts. `only` keeps those slugs and fails on an unknown one.
 */
export function committedVideos(
  repo: string,
  only?: string[]
): CommittedVideo[] {
  const root = resolve(repo, VIDEOS_DIR)
  const found = existsSync(root)
    ? readdirSync(root)
        .filter((slug) => SLUG.test(slug))
        .map((slug) => ({ slug, dir: join(root, slug) }))
        .filter(
          (v) =>
            isDir(v.dir) &&
            existsSync(join(v.dir, "video.json")) &&
            existsSync(join(v.dir, "record.ts"))
        )
        .sort((x, y) => x.slug.localeCompare(y.slug))
    : []
  if (!only?.length) return found
  const missing = only.filter((s) => !found.some((v) => v.slug === s))
  if (missing.length)
    throw new RebuildError(
      "usage",
      `no committed video ${missing.join(", ")} under ${VIDEOS_DIR}/`,
      2
    )
  return found.filter((v) => only.includes(v.slug))
}

type Env = Record<string, string | undefined>

/** In a Ditto Code runner: the job carries its own Ditto token. */
export function inRunner(env: Env): boolean {
  return !!env.AGENT_MCP_TOKEN?.startsWith("ditto_agent_")
}

/**
 * Thread limits every stage runs with unless the caller set them. numpy's
 * OpenBLAS, multithreaded, stalls on the mix's long moving averages in a
 * Linux container (minutes of spinning threads for a 7 s cut); one thread
 * runs them in well under a second and keeps the result deterministic.
 */
export function withThreadLimits(env: Env): Env {
  return { OPENBLAS_NUM_THREADS: "1", ...env }
}

/** The environment of every stage but `tts`, and of the simulator. */
export function stageEnv(env: Env): Env {
  const out: Env = withThreadLimits(env)
  for (const k of [...DITTO_SECRETS, "DITTO_API_BASE"]) delete out[k]
  if (inRunner(env)) for (const k of PROVIDER_KEYS) delete out[k]
  return out
}

/**
 * The `tts` stage's environment. In a runner the `ditto` provider uses the
 * job's own token, and the API base is the origin of the job's MCP endpoint
 * (https only); no provider key reaches it. Elsewhere it is the caller's
 * environment, as `video-engine tts` alone would see it.
 */
export function ttsEnv(env: Env): Env {
  if (!inRunner(env)) return withThreadLimits(env)
  const out = stageEnv(env)
  out.DITTO_TOKEN = env.AGENT_MCP_TOKEN
  let base = env.DITTO_API_BASE
  if (!base && env.AGENT_MCP_ENDPOINT) {
    try {
      const u = new URL(env.AGENT_MCP_ENDPOINT)
      if (u.protocol === "https:") base = u.origin
    } catch {}
  }
  if (base) out.DITTO_API_BASE = base
  return out
}

export interface StageResult {
  ok: boolean
  result?: Record<string, unknown>
  error?: { code: string; message: string; exitCode: number; details?: unknown }
}

/** Runs one CLI command as a child and reads its --json line. */
export type StageRunner = (
  command: string,
  args: string[],
  env: Env
) => Promise<StageResult>

export interface LocatorFailure {
  scene: string
  action: string
  locator: string
  message: string
}

export interface VideoReport {
  slug: string
  ok: boolean
  /** The stage that failed, when one did. */
  failedStage?: string
  error?: string
  locatorFailures: LocatorFailure[]
  record?: Record<string, unknown>
  tts?: Record<string, unknown>
  build?: Record<string, unknown>
  qa?: Record<string, unknown>
  /** Committed files this run replaced (--update-committed). */
  updated: string[]
  /**
   * Old committed cut against the new one, dHash per scene
   * (--update-committed, when a cut was committed before).
   */
  perceptualDiff?: PerceptualDiff
  perceptualDiffError?: string
  work: string
}

/** Compares the committed cut with the new one; injectable for tests. */
export type PerceptualDiffer = (o: {
  oldMp4: string
  newMp4: string
  work: string
  title: string
}) => PerceptualDiff

export interface RebuildOptions {
  repo: string
  slugs?: string[]
  work?: string
  simUrl?: string
  dryRun?: boolean
  updateCommitted?: boolean
  scenario?: string
  actionTimeoutMs?: number
  env?: Env
  runStage: StageRunner
  startSimulator?: (
    repo: string,
    cfg: SimulatorConfig,
    env: Env
  ) => Promise<{ url: string; stop: () => Promise<void> }>
  log?: (line: string) => void
  diff?: PerceptualDiffer
}

export interface RebuildResult {
  simUrl: string
  dryRun: boolean
  videos: VideoReport[]
  ok: boolean
  /**
   * With --update-committed: every re-cut video's perceptual diff as one
   * markdown block, for a maintenance PR's body.
   */
  markdown?: string
}

const defaultDiff: PerceptualDiffer = ({ oldMp4, newMp4, work, title }) =>
  perceptualDiff({ oldMp4, newMp4, timeline: readTimeline(work), title })

/** Rebuilds every selected video; one failing video never stops the rest. */
export async function rebuild(o: RebuildOptions): Promise<RebuildResult> {
  const env = o.env ?? process.env
  const log = o.log ?? ((l: string) => console.error(l))
  const videos = committedVideos(o.repo, o.slugs)
  if (!videos.length)
    throw new RebuildError(
      "usage",
      `no committed videos under ${VIDEOS_DIR}/ in ${o.repo}`,
      2
    )
  // Without --work each rebuild gets its own directory, so two rebuilds
  // never share (or delete) each other's recordings.
  const workRoot = resolve(
    o.work ?? mkdtempSync(join(tmpdir(), "video-engine-rebuild-"))
  )
  let sim: { url: string; stop: () => Promise<void> } | undefined
  if (!o.simUrl) {
    const cfgPath = resolve(o.repo, CONFIG_PATH)
    if (!existsSync(cfgPath))
      throw new RebuildError(
        "usage",
        `no ${CONFIG_PATH}; pass --sim-url to use a running simulator`,
        2
      )
    const cfg = parseSimulatorConfig(readFileSync(cfgPath, "utf8"))
    sim = await (o.startSimulator ?? startSimulator)(o.repo, cfg, stageEnv(env))
  }
  const simUrl = o.simUrl ?? sim!.url
  const reports: VideoReport[] = []
  try {
    for (const v of videos) {
      log(`rebuild: ${v.slug}`)
      reports.push(await rebuildOne(o, v, join(workRoot, v.slug), simUrl, env))
    }
  } finally {
    await sim?.stop()
  }
  // A video whose diff failed still gets a line, so the PR body never
  // silently omits a re-cut.
  const diffs = reports
    .filter(
      (r) => r.updated.length || r.perceptualDiff || r.perceptualDiffError
    )
    .map(
      (r) =>
        r.perceptualDiff?.markdown ??
        `**${r.slug}**: re-cut; no perceptual diff (${(
          r.perceptualDiffError ?? "no committed cut to compare"
        ).replace(/[\r\n|`]/g, " ")})`
    )
  return {
    simUrl,
    dryRun: !!o.dryRun,
    videos: reports,
    ok: reports.every((r) => r.ok),
    ...(o.updateCommitted && diffs.length
      ? { markdown: diffs.join("\n\n") }
      : {}),
  }
}

async function rebuildOne(
  o: RebuildOptions,
  v: CommittedVideo,
  work: string,
  simUrl: string,
  env: Env
): Promise<VideoReport> {
  mkdirSync(work, { recursive: true })
  const report: VideoReport = {
    slug: v.slug,
    ok: false,
    locatorFailures: [],
    updated: [],
    work,
  }
  const base = ["--work", work]
  const timeout =
    o.actionTimeoutMs ?? (o.dryRun ? DRY_RUN_ACTION_TIMEOUT_MS : undefined)
  const plain = stageEnv(env)
  const recordEnv: Env = timeout
    ? { ...plain, VIDEO_ENGINE_ACTION_TIMEOUT_MS: String(timeout) }
    : plain
  const record = await o.runStage(
    "record",
    [
      v.dir,
      ...base,
      "--sim-url",
      simUrl,
      ...(o.scenario ? ["--scenario", o.scenario] : []),
    ],
    recordEnv
  )
  if (!record.ok) {
    const details = record.error?.details as
      | { locatorFailures?: LocatorFailure[] }
      | undefined
    report.locatorFailures = details?.locatorFailures ?? []
    return fail(report, "record", record)
  }
  report.record = record.result
  report.locatorFailures =
    (record.result?.locatorFailures as LocatorFailure[] | undefined) ?? []
  if (o.dryRun) {
    report.ok = true
    return report
  }
  const tts = await o.runStage("tts", [v.dir, ...base], ttsEnv(env))
  if (!tts.ok) return fail(report, "tts", tts)
  report.tts = tts.result
  const chrome = await o.runStage("chrome", [v.dir, ...base], plain)
  if (!chrome.ok) return fail(report, "chrome", chrome)
  const build = await o.runStage("build", [v.dir, ...base], plain)
  if (!build.ok) return fail(report, "build", build)
  report.build = build.result
  const qa = await o.runStage("qa", [v.dir, ...base], plain)
  if (!qa.ok) return fail(report, "qa", qa)
  report.qa = qa.result
  if (qa.result?.pass === false) {
    report.failedStage = "qa"
    report.error = "the cut does not meet the delivery spec"
    return report
  }
  if (o.updateCommitted) {
    const newMp4 = build.result?.mp4
    const committed =
      typeof newMp4 === "string" ? join(v.dir, basename(newMp4)) : ""
    if (committed && existsSync(committed)) {
      try {
        report.perceptualDiff = (o.diff ?? defaultDiff)({
          oldMp4: committed,
          newMp4: newMp4 as string,
          work,
          title: v.slug,
        })
      } catch (e) {
        report.perceptualDiffError = e instanceof Error ? e.message : String(e)
      }
    }
    report.updated = updateCommitted(v.dir, build.result)
  }
  report.ok = true
  return report
}

function fail(report: VideoReport, stage: string, r: StageResult) {
  report.failedStage = stage
  report.error = r.error?.message ?? `${stage} failed`
  return report
}

/**
 * Copies the built MP4 and SRT over the video's committed outputs: the
 * manifest's `output` and its SRT, next to video.json. Only bare file names
 * are written, so nothing outside the video's directory changes.
 */
export function updateCommitted(
  dir: string,
  build: Record<string, unknown> | undefined
): string[] {
  const updated: string[] = []
  for (const key of ["mp4", "srt"] as const) {
    const from = build?.[key]
    if (typeof from !== "string" || !existsSync(from)) continue
    const name = basename(from)
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.(mp4|srt)$/.test(name)) continue
    // Through a temporary file and a rename, so an interrupted copy never
    // leaves a truncated committed cut.
    const tmp = join(dir, `.${name}.${process.pid}.tmp`)
    try {
      copyFileSync(from, tmp)
      renameSync(tmp, join(dir, name))
    } catch (e) {
      rmSync(tmp, { force: true })
      throw e
    }
    updated.push(join(dir, name))
  }
  return updated
}

/** Whether something already accepts connections on 127.0.0.1:port. */
export function portAnswers(port: number): Promise<boolean> {
  return new Promise((done) => {
    const sock = connect({ host: "127.0.0.1", port })
    sock.setTimeout(500)
    sock.once("connect", () => {
      sock.destroy()
      done(true)
    })
    sock.once("timeout", () => {
      sock.destroy()
      done(false)
    })
    sock.once("error", () => done(false))
  })
}

/** A free TCP port on 127.0.0.1. */
export function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const srv = createServer()
    srv.unref()
    srv.on("error", fail)
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address()
      const port = typeof addr === "object" && addr ? addr.port : 0
      srv.close(() => done(port))
    })
  })
}

function shell(command: string, cwd: string, env: Env, detached = false) {
  return spawn("sh", ["-c", command], {
    cwd,
    env: env as NodeJS.ProcessEnv,
    stdio: ["ignore", 2, 2],
    detached,
  })
}

/**
 * Builds and serves the repository's simulator on a free port of 127.0.0.1
 * and waits for `ready`. `stop` ends the whole serve process group.
 */
export async function startSimulator(
  repo: string,
  cfg: SimulatorConfig,
  env: Env
): Promise<{ url: string; stop: () => Promise<void> }> {
  const code = await new Promise<number | "timeout">((done, fail) => {
    const child = shell(cfg.build, repo, env, true)
    // A hung build is ended, process group and all, instead of blocking the
    // job until its own deadline.
    const timer = setTimeout(() => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL")
      } catch {}
      done("timeout")
    }, BUILD_TIMEOUT_MS)
    child.on("error", (e) => {
      clearTimeout(timer)
      fail(e)
    })
    child.on("close", (c) => {
      clearTimeout(timer)
      done(c ?? 1)
    })
  })
  if (code === "timeout")
    throw new RebuildError(
      "simulator_failed",
      `the simulator build did not finish within ${BUILD_TIMEOUT_MS / 60_000} min`
    )
  if (code !== 0)
    throw new RebuildError(
      "simulator_failed",
      `the simulator build exited with code ${code}`
    )
  // The probe socket closes before the server starts, so another process
  // could take the port meanwhile: a port that already answers is skipped,
  // and readiness counts only while our server is still running.
  let port = 0
  for (let i = 0; i < 6 && port === 0; i++) {
    const candidate = await freePort()
    if (!(await portAnswers(candidate))) port = candidate
  }
  if (port === 0)
    throw new RebuildError(
      "simulator_failed",
      "no free local port for the simulator after 6 tries"
    )
  const url = `http://127.0.0.1:${port}`
  const child = shell(
    cfg.serve.replaceAll("{port}", String(port)),
    repo,
    { ...env, PORT: String(port), HOSTNAME: "127.0.0.1" },
    true
  )
  let exited: number | null = null
  child.on("close", (c) => (exited = c ?? 1))
  const stop = async () => {
    if (exited !== null || child.pid === undefined) return
    try {
      process.kill(-child.pid, "SIGTERM")
    } catch {}
    await new Promise((r) => setTimeout(r, 500))
    try {
      process.kill(-child.pid, "SIGKILL")
    } catch {}
  }
  const deadline = Date.now() + READY_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (exited !== null)
      throw new RebuildError(
        "simulator_failed",
        `the simulator exited with code ${exited} before it was ready`
      )
    try {
      const r = await fetch(url + cfg.ready, {
        signal: AbortSignal.timeout(5000),
      })
      if (r.ok && exited === null) return { url, stop }
    } catch {}
    await new Promise((r) => setTimeout(r, 1000))
  }
  await stop()
  throw new RebuildError(
    "simulator_failed",
    `the simulator did not answer ${cfg.ready} within ${READY_TIMEOUT_MS / 1000} s`
  )
}

/** Runs `bun cli.ts <command> ... --json` and parses its one stdout line. */
export function cliStageRunner(cli: string): StageRunner {
  return (command, args, env) =>
    new Promise((done) => {
      const child = spawn(process.execPath, [cli, command, ...args, "--json"], {
        env: env as NodeJS.ProcessEnv,
        stdio: ["ignore", "pipe", 2],
      })
      let out = ""
      child.stdout?.setEncoding("utf8")
      child.stdout?.on("data", (d: string) => (out += d))
      // A stage that cannot start fails that video, never the whole rebuild.
      child.on("error", (error) =>
        done({
          ok: false,
          error: {
            code: "step_failed",
            message: `${command} could not start: ${error.message}`,
            exitCode: 1,
          },
        })
      )
      child.on("close", (code) => {
        const line = out.trim().split("\n").pop() ?? ""
        try {
          done(JSON.parse(line) as StageResult)
        } catch {
          done({
            ok: false,
            error: {
              code: "step_failed",
              message: `${command} exited with code ${code} and no result`,
              exitCode: code ?? 1,
            },
          })
        }
      })
    })
}

/** Removes a previous run's locator failures, so only this run's count. */
export function clearLocatorFailures(work: string, file: string) {
  const rec = join(work, "rec")
  if (!existsSync(rec)) return
  for (const d of readdirSync(rec))
    if (isDir(join(rec, d)))
      rmSync(workFile(work, "rec", d, file), { force: true })
}

/** The locator failures the scenes of one recording wrote. */
export function readLocatorFailures(
  work: string,
  scenes: string[],
  file: string
): LocatorFailure[] {
  const out: LocatorFailure[] = []
  for (const name of scenes) {
    const p = workFile(work, "rec", name, file)
    if (!existsSync(p)) continue
    try {
      const f = JSON.parse(readFileSync(p, "utf8")) as LocatorFailure
      if (typeof f.locator === "string")
        out.push({
          scene: String(f.scene ?? name),
          action: String(f.action ?? ""),
          locator: f.locator,
          message: String(f.message ?? ""),
        })
    } catch {}
  }
  return out
}

/**
 * The locator failures that ended a recording: those of scenes that did not
 * finish. A scene that caught a failed action and went on wrote frames.json,
 * so its stale failure never labels a later, unrelated error.
 */
export function failedLocators(
  work: string,
  scenes: string[],
  file: string
): LocatorFailure[] {
  return readLocatorFailures(work, scenes, file).filter(
    (f) => !existsSync(join(work, "rec", f.scene, "frames.json"))
  )
}
