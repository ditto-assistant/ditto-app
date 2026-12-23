#!/usr/bin/env node
// Video Studio local dry run: drives desktop/runtime/src/video-service.cjs
// the way the Local Computers relay does (create the service, register a
// checkout, enable Video Studio, open a session, call video_* tools by name
// with the contract's JSON args, poll video_job_status for jobs), with no
// relay, backend or Electron.
//
//   node scripts/video-studio/dry-run.cjs --repo-dir <checkout> --plan <plan.json> [options]
//
// Options (each also read from the env var in brackets):
//   --repo-dir <dir>    git checkout to register [VIDEO_DRY_RUN_REPO_DIR]
//   --plan <file>       JSON array of {tool, args, save?, expectError?} calls
//   --out <dir>         where results and images land (default: a temp dir)
//                       [VIDEO_DRY_RUN_OUT]
//   --work-root <dir>   Video Studio work root (default ~/.ditto/studio)
//                       [VIDEO_DRY_RUN_WORK_ROOT]
//   --hold              after the plan, keep the service (and any simulator)
//                       up and accept more calls as JSON on a loopback HTTP
//                       port: POST / {"tool": "...", "args": {...}}.
//                       POST /quit stops everything. Every request needs
//                       "Authorization: Bearer <out>/hold-token" (0600) and
//                       must not carry an Origin header (browsers are refused).
//
// ledgerly-invoice-demo.plan.json beside this file is the full run used for
// DITTO-3585: sim start and snapshot, manifest and five scenes, record, Kokoro
// voice, OmniSynth music, build, QA and a contact sheet, against a checkout
// of ditto-assistant/ledgerly with its dependencies installed.
//
// Plan args may use "${simId}" (and any other key a step saved with
// "save": {"name": "resultKey"}); string values are substituted.
//
// DITTO_TOKEN and DITTO_API_BASE, when both are set, become the signed-in
// credentials (needed only by the ditto TTS provider and video_deliver).
// Nothing here writes a path or token to the repo.

const fs = require("node:fs")
const crypto = require("node:crypto")
const http = require("node:http")
const os = require("node:os")
const path = require("node:path")

const {
  VideoService,
  VideoStudioSettings,
} = require("../../desktop/runtime/src/video-service.cjs")

function parseArgv(argv) {
  const opts = {
    repoDir: process.env.VIDEO_DRY_RUN_REPO_DIR,
    out: process.env.VIDEO_DRY_RUN_OUT,
    workRoot: process.env.VIDEO_DRY_RUN_WORK_ROOT,
    plan: null,
    hold: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => {
      const v = argv[++i]
      if (!v) throw new Error(`${a} needs a value`)
      return v
    }
    if (a === "--repo-dir") opts.repoDir = next()
    else if (a === "--plan") opts.plan = next()
    else if (a === "--out") opts.out = next()
    else if (a === "--work-root") opts.workRoot = next()
    else if (a === "--hold") opts.hold = true
    else throw new Error(`unknown argument ${a}`)
  }
  if (!opts.repoDir)
    throw new Error("--repo-dir (or VIDEO_DRY_RUN_REPO_DIR) is required")
  if (!opts.plan && !opts.hold) throw new Error("pass --plan, --hold or both")
  return opts
}

const log = (...parts) =>
  console.error(`[dry-run ${new Date().toISOString().slice(11, 19)}]`, ...parts)

// A placeholder with no saved value fails the step, naming it, rather than
// sending the literal "${name}", the text "undefined" or a dropped argument.
function lookup(vars, name) {
  if (!Object.hasOwn(vars, name) || vars[name] === undefined)
    throw new Error(`step arg references "\${${name}}", which has no value`)
  return vars[name]
}

function substitute(value, vars) {
  if (typeof value === "string") {
    const whole = value.match(/^\$\{(\w+)\}$/)
    if (whole) return lookup(vars, whole[1])
    return value.replace(/\$\{(\w+)\}/g, (_m, k) => String(lookup(vars, k)))
  }
  if (Array.isArray(value)) return value.map((v) => substitute(v, vars))
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, substitute(v, vars)])
    )
  return value
}

// Writes image content blocks to files and returns the structured result
// with the image paths in place of the base64 data.
function persist(result, outDir, label) {
  const images = []
  for (const [i, block] of (result.content || []).entries()) {
    if (block.type !== "image") continue
    const file = path.join(outDir, `${label}-${i}.jpg`)
    fs.writeFileSync(file, Buffer.from(block.data, "base64"))
    images.push(file)
  }
  const view = {
    isError: result.isError === true,
    structured: result.structuredContent ?? null,
    images,
  }
  fs.writeFileSync(
    path.join(outDir, `${label}.json`),
    JSON.stringify(view, null, 2)
  )
  return view
}

async function callTool(session, name, args, outDir, seq) {
  const label = `${String(seq).padStart(2, "0")}-${name}`
  log(`→ ${name}`, JSON.stringify(args).slice(0, 300))
  const started = Date.now()
  let result = await session.call(name, args)
  let structured = result.structuredContent
  // A job tool answers {jobId, state: "running"}; poll until it settles.
  while (
    !result.isError &&
    structured?.state === "running" &&
    structured?.jobId
  ) {
    const status = await session.call("video_job_status", {
      jobId: structured.jobId,
      waitSec: 60,
    })
    if (status.isError) {
      result = status
      break
    }
    const s = status.structuredContent
    log(
      `  … ${name} ${s.state}${s.progress !== undefined ? ` ${Math.round(s.progress * 100)}%` : ""}`
    )
    if (s.state === "running") continue
    result =
      s.state === "succeeded"
        ? {
            content: [],
            structuredContent: { jobId: s.jobId, state: s.state, ...s.result },
          }
        : {
            isError: true,
            content: [],
            structuredContent: { jobId: s.jobId, state: s.state, ...s.error },
          }
    structured = result.structuredContent
  }
  const view = persist(result, outDir, label)
  const secs = ((Date.now() - started) / 1000).toFixed(1)
  const brief = JSON.stringify(view.structured, (k, v) =>
    k === "a11yTree" ? `[${String(v).length} chars]` : v
  )
  log(
    `${view.isError ? "✗" : "✓"} ${name} (${secs}s)`,
    brief.slice(0, 1200),
    view.images.join(" ")
  )
  return view
}

// Records a step's "save": {"name": "resultKey"} values. A key the result
// does not have fails the step instead of saving undefined.
function saveResults(step, view, vars) {
  if (view.isError) return
  if (step.tool === "video_sim_start") vars.simId = view.structured?.simId
  for (const [name, key] of Object.entries(step.save || {})) {
    const value = view.structured?.[key]
    if (value === undefined)
      throw new Error(
        `${step.tool} result has no "${key}" to save as "${name}"`
      )
    vars[name] = value
  }
}

// Hold-mode requests run one at a time, in arrival order, so each step sees
// the values the steps before it saved (a call using ${simId} posted while
// video_sim_start is still running waits for it).
function createStepQueue(run) {
  let chain = Promise.resolve()
  return (step) => {
    const next = chain.then(
      () => run(step),
      () => run(step)
    )
    chain = next.catch(() => {})
    return next
  }
}

// Runs one step: substitute its args, call the tool, save its results. Any
// failure, including a throw from substitute or saveResults (a placeholder
// with no value, a missing result field), counts against the run, so a hold
// session's /quit exits non-zero for it too.
function createStepRunner(call, vars, onFailure) {
  return async (step) => {
    try {
      const args = substitute(step.args || {}, vars)
      const view = await call(step, args)
      if (view.isError !== (step.expectError === true)) onFailure()
      saveResults(step, view, vars)
      return view
    } catch (error) {
      onFailure()
      throw error
    }
  }
}

async function main() {
  const opts = parseArgv(process.argv.slice(2))
  const outDir = path.resolve(
    opts.out || fs.mkdtempSync(path.join(os.tmpdir(), "video-dry-run-"))
  )
  fs.mkdirSync(outDir, { recursive: true })
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "video-dry-run-userdata-")
  )
  const service = new VideoService({
    settings: new VideoStudioSettings({ userDataDir }),
    userDataDir,
    ...(opts.workRoot ? { workRoot: path.resolve(opts.workRoot) } : {}),
  })
  if (process.env.DITTO_TOKEN && process.env.DITTO_API_BASE)
    service.setCredentials({
      token: process.env.DITTO_TOKEN,
      apiBase: process.env.DITTO_API_BASE,
    })

  const repo = await service.addRepo(path.resolve(opts.repoDir))
  service.setEnabled(true)
  log(
    `registered ${repo.key}; results in ${outDir}; work root ${service.workRoot}`
  )
  const session = service.createSession()
  log(`session open with ${session.tools.length} tools`)

  const vars = { repo: repo.key }
  let seq = 0
  let failed = 0
  let shutDown = false
  const shutdown = async () => {
    if (shutDown) return
    shutDown = true
    session.close()
    await service.close()
    fs.rmSync(userDataDir, { recursive: true, force: true })
  }
  process.once("SIGINT", () => shutdown().then(() => process.exit(130)))

  const runStep = createStepRunner(
    (step, args) => callTool(session, step.tool, args, outDir, ++seq),
    vars,
    () => failed++
  )

  if (opts.plan) {
    // A throw mid-plan must still stop the service and any simulator it started.
    try {
      const plan = JSON.parse(fs.readFileSync(opts.plan, "utf8"))
      if (!Array.isArray(plan)) throw new Error("the plan must be a JSON array")
      for (const step of plan) {
        const view = await runStep(step)
        if (view.isError && !step.expectError && !step.continueOnError) {
          log(`stopping: ${step.tool} failed`)
          break
        }
      }
    } catch (error) {
      await shutdown()
      throw error
    }
  }

  if (opts.hold) {
    // Loopback is not a trust boundary: any page in the user's browser can
    // POST here. Require a random bearer token (written 0600 next to the
    // port) and refuse browser requests, which always carry an Origin.
    const token = crypto.randomBytes(32).toString("hex")
    const queueStep = createStepQueue(runStep)
    const server = http.createServer((req, res) => {
      // Compare bytes, not UTF-16 lengths: timingSafeEqual throws on a
      // byte-length mismatch, e.g. a header with a multi-byte character.
      const auth = Buffer.from(String(req.headers.authorization || ""))
      const expected = Buffer.from(`Bearer ${token}`)
      const authorized =
        auth.length === expected.length &&
        crypto.timingSafeEqual(auth, expected)
      if (req.method !== "POST" || req.headers.origin || !authorized) {
        res.statusCode = 403
        res.end("forbidden\n")
        req.resume()
        return
      }
      let body = ""
      req.on("data", (d) => (body += d))
      req.on("end", async () => {
        if (req.url === "/quit") {
          res.end("bye\n")
          server.close()
          await shutdown()
          process.exit(failed ? 1 : 0)
        }
        try {
          const step = JSON.parse(body)
          const view = await queueStep(step)
          res.setHeader("content-type", "application/json")
          res.end(JSON.stringify(view))
        } catch (error) {
          res.statusCode = 400
          res.end(String(error?.message || error))
        }
      })
    })
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port
      fs.writeFileSync(path.join(outDir, "hold-port"), String(port))
      fs.writeFileSync(path.join(outDir, "hold-token"), token, { mode: 0o600 })
      log(
        `holding; POST calls to http://127.0.0.1:${port}/ with "Authorization: Bearer $(cat ${path.join(outDir, "hold-token")})"`
      )
    })
    return
  }
  await shutdown()
  log(
    failed
      ? `${failed} call(s) did not end as expected`
      : "all calls ended as expected"
  )
  process.exit(failed ? 1 : 0)
}

module.exports = { createStepQueue, createStepRunner, saveResults, substitute }

if (require.main === module) {
  main().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
