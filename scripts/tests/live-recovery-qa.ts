#!/usr/bin/env bun
/**
 * Real-provider Live Mode recovery QA (DITTO-296): drives the shipped Live
 * orb with synthetic speech and records what the browser received and showed.
 *
 * Scenarios (LIVE_QA_SCENARIO):
 *
 *   rotation  Healthy client-VAD call for LIVE_QA_TURNS completed replies
 *             (default 8). The backend swaps its provider socket for a fresh
 *             bounded context every 6 completed turns and tells the browser
 *             nothing, so PASS means zero `provider_recovery` and zero
 *             `context_fallback` frames and no recovery caption. Confirm the
 *             rotation itself from the backend log line
 *             "live context replaced at quiet turn boundary". With a fault
 *             controller it then aborts one answer mid-stream and expects
 *             exactly one recovery (reconnecting -> input_required), the orb
 *             caption, and a fresh reply to the next question.
 *   unmute    Blocks the VAD model so the app falls back to continuous
 *             capture, then aborts one answer mid-stream (needs the fault
 *             controller). PASS means the microphone is auto-muted on
 *             recovery, no audio is sent while muted, the explicit Unmute
 *             sends `recovery_input_ready` with the matching id before any
 *             new audio, and the next question gets a reply.
 *
 * Fault injection only works against a backend you run yourself: start
 * `live-provider-fault-proxy.py 18901 18902` and the backend with
 * HTTPS_PROXY=http://127.0.0.1:18901, then pass
 * LIVE_QA_FAULT_CTRL=http://127.0.0.1:18902. Without it only the healthy part
 * of `rotation` runs, which is what a hosted preview supports.
 * LIVE_QA_BACKEND_LOG=<local backend log> also asserts the rotation happened.
 *
 * Usage:
 *   PLAYWRIGHT_BASE_URL=<app origin> VITE_TEST_EMAIL=<minted account> \
 *   VITE_TEST_PASSWORD=<its password> LIVE_QA_SCENARIO=rotation \
 *   LIVE_QA_OUT=.tmp/live-qa bun scripts/tests/live-recovery-qa.ts
 *
 * Speech is generated with macOS `say` unless LIVE_QA_AUDIO names a 16-bit
 * mono WAV (Chromium loops it as the microphone). It never sends typed text
 * and logs only frame types and small fields, never transcript text. Writes
 * events.jsonl, marks.json, screenshots and a summary.json, and exits non-zero
 * when a check fails.
 */
import { spawnSync } from "node:child_process"
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { chromium, type Page } from "playwright"
import { passOnboardingIfShown } from "./onboardingFlow"

const baseURL = process.env.PLAYWRIGHT_BASE_URL
const email = process.env.VITE_TEST_EMAIL
const password = process.env.VITE_TEST_PASSWORD
const scenario = process.env.LIVE_QA_SCENARIO ?? "rotation"
const ctrlURL = process.env.LIVE_QA_FAULT_CTRL
const out = process.env.LIVE_QA_OUT ?? ".tmp/live-recovery-qa"
const turnsWanted = Number(process.env.LIVE_QA_TURNS ?? "8")
const maxMs = Number(process.env.LIVE_QA_MAX_MS ?? String(12 * 60_000))
// A local backend's log, to confirm the rotation the browser must not see.
const backendLog = process.env.LIVE_QA_BACKEND_LOG
const rotationsAtStart = backendLog
  ? readFileSync(backendLog, "utf8").split(
      "live context replaced at quiet turn boundary"
    ).length - 1
  : 0

if (!baseURL || !email || !password) {
  console.error(
    "PLAYWRIGHT_BASE_URL, VITE_TEST_EMAIL and VITE_TEST_PASSWORD are required"
  )
  process.exit(2)
}
if (scenario !== "rotation" && scenario !== "unmute") {
  console.error(`unknown LIVE_QA_SCENARIO ${scenario}`)
  process.exit(2)
}
if (scenario === "unmute" && !ctrlURL) {
  console.error("the unmute scenario needs LIVE_QA_FAULT_CTRL")
  process.exit(2)
}
mkdirSync(out, { recursive: true })

const QUESTIONS = [
  "Hey Ditto, what is a good name for a small orange cat?",
  "Can you tell me one fun fact about octopuses?",
  "What is a quick breakfast I could make in five minutes?",
  "Give me one tip for remembering people's names.",
  "What is the tallest mountain in Africa?",
  "Suggest a short book I could read this weekend.",
]

/** Concatenate `say` WAVs with silence so client VAD sees separate turns. */
function makeSpeechLoop(): string {
  const rate = 16000
  const chunks: Buffer[] = []
  const silence = Buffer.alloc(rate * 2 * 14) // 14 s: room for each reply
  for (const [index, text] of QUESTIONS.entries()) {
    const file = join(out, `q${index + 1}.wav`)
    const said = spawnSync("say", [
      "--file-format=WAVE",
      `--data-format=LEI16@${rate}`,
      "-o",
      file,
      text,
    ])
    if (said.status !== 0) throw new Error("say failed; set LIVE_QA_AUDIO")
    const wav = readFileSync(file)
    const data = wav.indexOf("data")
    chunks.push(wav.subarray(data + 8), silence)
  }
  const pcm = Buffer.concat(chunks)
  const header = Buffer.alloc(44)
  header.write("RIFF", 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write("WAVEfmt ", 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write("data", 36)
  header.writeUInt32LE(pcm.length, 40)
  const loop = join(out, "loop.wav")
  writeFileSync(loop, Buffer.concat([header, pcm]))
  return loop
}

const audioFile = process.env.LIVE_QA_AUDIO ?? makeSpeechLoop()
const evlog = join(out, "events.jsonl")
writeFileSync(evlog, "")
const t0 = Date.now()
const now = () => Number(((Date.now() - t0) / 1000).toFixed(1))
const ev = (o: Record<string, unknown>) =>
  appendFileSync(evlog, JSON.stringify({ t: now(), ...o }) + "\n")
const say = (...a: unknown[]) => console.log(`[${now()}]`, ...a)
const ctrl = async (path: string) =>
  (await fetch(ctrlURL + path)).json() as Promise<unknown>

type Frame = { t: number; dir: "rx" | "tx"; type: string; [k: string]: unknown }
const frames: Frame[] = []
const failures: string[] = []
const check = (ok: boolean, what: string) => {
  ev({ kind: "check", ok, what })
  say(ok ? "PASS" : "FAIL", what)
  if (!ok) failures.push(what)
}

const browser = await chromium.launch({
  headless: true,
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${audioFile}`,
    "--autoplay-policy=no-user-gesture-required",
  ],
})
const context = await browser.newContext({
  permissions: ["microphone"],
  viewport: { width: 1280, height: 860 },
})
const page = await context.newPage()
if (scenario === "unmute") {
  // A missing VAD model is the app's real fallback to continuous capture.
  await page.route(/\.onnx(\?|$)/, (route) => route.abort())
}
page.on("console", (m) => {
  if (m.type() === "error")
    ev({ kind: "console.error", text: m.text().slice(0, 200) })
})
page.on("websocket", (ws) => {
  if (!/realtime|live/.test(ws.url())) return
  ev({ kind: "ws.open" })
  ws.on("close", () => ev({ kind: "ws.close" }))
  const record = (dir: "rx" | "tx", payload: string | Buffer) => {
    if (typeof payload !== "string") return
    let d: Record<string, unknown>
    try {
      d = JSON.parse(payload)
    } catch {
      return
    }
    const frame: Frame = { t: now(), dir, type: String(d.type) }
    for (const k of ["id", "status", "role", "resumed", "audioRecoveryId"])
      if (d[k] !== undefined) frame[k] = d[k]
    frames.push(frame)
    if (frame.type !== "audio") {
      ev({ kind: dir, ...frame })
      if (frame.type !== "transcript") say(dir, JSON.stringify(frame))
    }
  }
  ws.on("framereceived", (f) => record("rx", f.payload))
  ws.on("framesent", (f) => record("tx", f.payload))
})

type Sample = {
  orbState: string | null
  dockView: string | null
  caption: string | null
  muteLabel: string | null
}
async function sample(p: Page): Promise<Sample> {
  return p.evaluate(() => {
    const q = (s: string) => document.querySelector(s) as HTMLElement | null
    const mute = [...document.querySelectorAll("button")].find((b) =>
      /^(Mute|Unmute) microphone$/.test(b.getAttribute("aria-label") ?? "")
    )
    return {
      orbState:
        q('[data-testid="live-orb"]')?.getAttribute("data-state") ?? null,
      dockView:
        q('[data-testid="live-dock"]')?.getAttribute("data-view") ?? null,
      // Caption text stays local; only whether it is recovery copy is logged.
      caption: q('[data-testid="live-orb-caption-text"]')?.innerText ?? null,
      muteLabel: mute?.getAttribute("aria-label") ?? null,
    }
  })
}
const RECOVERY_COPY = /^Connection recovered/
let sawRecoveryCaption = false
let lastKey = ""
const sampler = setInterval(async () => {
  try {
    const s = await sample(page)
    const recovery = RECOVERY_COPY.test(s.caption ?? "")
    const unmuteCopy = /unmute/i.test(s.caption ?? "")
    if (recovery) sawRecoveryCaption = true
    const row = {
      orbState: s.orbState,
      dockView: s.dockView,
      captionLen: s.caption?.length ?? null,
      recoveryCaption: recovery,
      unmuteCaption: unmuteCopy,
      muteLabel: s.muteLabel,
    }
    const key = JSON.stringify(row)
    if (key !== lastKey) ev({ kind: "ui", ...row })
    lastKey = key
  } catch {}
}, 500)

const marks: Record<string, unknown>[] = []
async function mark(name: string, extra: Record<string, unknown> = {}) {
  const s = await sample(page).catch(() => null)
  const m = {
    name,
    t: now(),
    orbState: s?.orbState,
    dockView: s?.dockView,
    recoveryCaption: RECOVERY_COPY.test(s?.caption ?? ""),
    muteLabel: s?.muteLabel,
    ...extra,
  }
  marks.push(m)
  ev({ kind: "mark", ...m })
  say("MARK", JSON.stringify(m))
  await page
    .screenshot({
      path: join(out, `${String(marks.length).padStart(2, "0")}-${name}.png`),
    })
    .catch(() => {})
}
async function waitState(states: string[], timeoutS: number, steadyS = 0) {
  const end = Date.now() + timeoutS * 1000
  let since = 0
  while (Date.now() < end) {
    const s = await sample(page).catch(() => null)
    if (s && states.includes(String(s.orbState))) {
      since ||= Date.now()
      if (Date.now() - since >= steadyS * 1000) return true
    } else since = 0
    await page.waitForTimeout(250)
  }
  return false
}
const rx = (type: string) =>
  frames.filter((f) => f.dir === "rx" && f.type === type)
/**
 * Assistant transcripts arrive as many chunks per answer, so count answers:
 * an assistant chunk after user input (activity_start or a user transcript).
 */
const replies = () => {
  let count = 0
  // A greeting before any user input is not an answer.
  let awaitingAnswer = false
  for (const f of frames) {
    if (
      (f.dir === "tx" && f.type === "activity_start") ||
      (f.dir === "rx" && f.type === "transcript" && f.role === "user")
    )
      awaitingAnswer = true
    else if (
      f.dir === "rx" &&
      f.type === "transcript" &&
      f.role === "assistant" &&
      awaitingAnswer
    ) {
      count++
      awaitingAnswer = false
    }
  }
  return count
}
const ROTATION_LOG = "live context replaced at quiet turn boundary"
const rotations = () => {
  if (!backendLog) return undefined
  try {
    const seen = readFileSync(backendLog, "utf8").split(ROTATION_LOG).length - 1
    return seen - rotationsAtStart
  } catch {
    return undefined
  }
}

/** Audio can precede the transcript chunk that makes an answer countable. */
async function waitForReply(before: number, timeoutS: number) {
  const end = Date.now() + timeoutS * 1000
  while (Date.now() < end) {
    if (replies() > before) return true
    await page.waitForTimeout(250)
  }
  return false
}

/** Abort the provider tunnel while it streams an answer; return the recovery id. */
async function abortMidAnswer(): Promise<string | undefined> {
  if (!(await waitState(["speaking"], 120, 1))) {
    check(false, "an answer started streaming before the abort")
    return
  }
  await mark("midanswer-before")
  ev({ kind: "fault", r: await ctrl("/arm?after=4000") })
  const end = Date.now() + 30_000
  while (Date.now() < end) {
    const ready = rx("provider_recovery").find(
      (f) => f.status === "input_required"
    )
    if (ready) return String(ready.id)
    await page.waitForTimeout(250)
  }
  check(false, "provider_recovery input_required arrived within 30 s")
}

let exitCode = 0
try {
  await page.goto(baseURL, { waitUntil: "domcontentloaded" })
  await page.locator("#login-email").waitFor({ timeout: 60_000 })
  await page.fill("#login-email", email)
  await page.fill("#login-password", password)
  await page.locator('form button[type="submit"]').first().click()
  await passOnboardingIfShown(page).catch(() => false)
  const launcher = page.getByTestId("live-mode-launcher").first()
  await launcher.waitFor({ timeout: 60_000 })
  await launcher.click()
  check(await waitState(["listening", "speaking"], 60), "Live Mode connected")
  await mark("connected")

  if (scenario === "rotation") {
    while (replies() < turnsWanted && Date.now() - t0 < maxMs - 120_000)
      await page.waitForTimeout(1000)
    await mark("healthy-turns-done", { replies: replies() })
    check(
      replies() >= turnsWanted,
      `${turnsWanted} replies completed (got ${replies()})`
    )
    check(
      rx("provider_recovery").length === 0,
      "healthy call: no provider_recovery frame"
    )
    check(
      rx("context_fallback").length === 0,
      "healthy call: no context_fallback frame"
    )
    check(!sawRecoveryCaption, "healthy call: no recovery caption")
    const rotated = rotations()
    if (rotated !== undefined)
      check(rotated >= 1, `backend rotated the context (${rotated})`)

    // A browser network blip must reconnect quietly too. It runs after the
    // rotation because the backend counts rotation turns per handler, and a
    // browser reconnect starts a new one.
    const quiet = await waitState(["listening"], 30, 3)
    check(quiet, "call went quiet for the browser blip")
    if (quiet) {
      await context.setOffline(true)
      await page.waitForTimeout(4000)
      await context.setOffline(false)
      check(
        await waitState(["listening", "speaking"], 60),
        "reconnected after browser blip"
      )
      await page.waitForTimeout(3000)
      await mark("after-browser-blip")
      check(
        rx("provider_recovery").length === 0 && !sawRecoveryCaption,
        "browser blip: no recovery notice"
      )
      check(
        rx("resume_unavailable").length === 0 &&
          rx("session_started").some((f) => f.resumed === true),
        "browser blip: the call resumed (no resume_unavailable)"
      )
      // Speech the loop played while offline is genuinely lost, so a
      // transcript-uncertainty notice here is honest; record it, do not fail.
      ev({
        kind: "info",
        contextFallbackAfterBlip: rx("context_fallback").length,
      })
    }

    if (ctrlURL) {
      const before = replies()
      const id = await abortMidAnswer()
      if (id) {
        const ids = new Set(rx("provider_recovery").map((f) => f.id))
        check(
          ids.size === 1,
          `exactly one recovery after rotation and blip (${ids.size})`
        )
        await page.waitForTimeout(1000)
        await mark("recovered")
        check(sawRecoveryCaption, "orb shows the recovery caption")
        const replied = await waitForReply(before, 120)
        await mark("next-reply", { replied })
        check(replied, "next question got a fresh reply")
      }
    }
  } else {
    while (replies() < 2 && Date.now() - t0 < 180_000)
      await page.waitForTimeout(1000)
    const captureFallback = frames.some(
      (f) => f.dir === "tx" && f.type === "activity_start"
    )
    check(!captureFallback, "continuous capture in use (no activity_start)")
    const id = await abortMidAnswer()
    if (id) {
      await page.waitForTimeout(1500)
      await mark("recovered")
      const s = await sample(page)
      check(
        s.muteLabel === "Unmute microphone",
        "microphone auto-muted on recovery"
      )
      const readyAt = rx("provider_recovery").find(
        (f) => f.status === "input_required"
      )!.t
      await page.waitForTimeout(4000)
      const mutedAudio = frames.filter(
        (f) => f.dir === "tx" && f.type === "audio" && f.t > readyAt + 0.5
      ).length
      check(mutedAudio === 0, `no audio sent while muted (${mutedAudio})`)
      const unmuteAt = now()
      await page
        .getByRole("button", { name: "Unmute microphone" })
        .first()
        .click()
      await page.waitForTimeout(1500)
      const after = frames.filter((f) => f.dir === "tx" && f.t >= unmuteAt)
      check(
        after[0]?.type === "recovery_input_ready" && after[0]?.id === id,
        `first frame after Unmute is recovery_input_ready for ${id} (got ${after[0]?.type})`
      )
      const replied = await waitForReply(replies(), 120)
      await mark("next-reply", { replied })
      check(replied, "next question got a fresh reply")
    }
  }

  await waitState(["listening"], 40, 2)
  await page.getByRole("button", { name: "End live mode" }).first().click()
  // The stop acknowledgement can trail the summary the backend writes first.
  const endBy = Date.now() + 30_000
  while (rx("session_ended").length === 0 && Date.now() < endBy)
    await page.waitForTimeout(500)
  await mark("after-end")
  check(
    frames.some((f) => f.dir === "tx" && f.type === "stop_session") &&
      rx("session_ended").length > 0,
    "End sent stop_session and the backend acknowledged session_ended"
  )
} catch (error) {
  failures.push(`harness error: ${String(error).slice(0, 300)}`)
  await mark("error").catch(() => {})
} finally {
  clearInterval(sampler)
  const counts: Record<string, number> = {}
  for (const f of frames)
    counts[`${f.dir}:${f.type}`] = (counts[`${f.dir}:${f.type}`] ?? 0) + 1
  const summary = {
    scenario,
    ok: failures.length === 0,
    failures,
    replies: replies(),
    rotations: rotations(),
    counts,
    durationS: now(),
  }
  writeFileSync(join(out, "marks.json"), JSON.stringify(marks, null, 2))
  writeFileSync(join(out, "summary.json"), JSON.stringify(summary, null, 2))
  console.log(JSON.stringify(summary))
  exitCode = failures.length === 0 ? 0 : 1
  await browser.close()
}
process.exit(exitCode)
