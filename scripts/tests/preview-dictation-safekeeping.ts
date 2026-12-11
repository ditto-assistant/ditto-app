#!/usr/bin/env bun
/**
 * Hosted-preview QA for dictation safekeeping (DITTO-3805): proves on a real
 * build, browser and backend that a dictated recording is kept until its text
 * lands. Chromium plays a speech WAV as the microphone; the realtime token is
 * refused so dictation takes the batch path deterministically.
 *
 * Scenarios (DICTATION_QA_SCENARIO):
 *
 *   upload    Account with `dictation_audio_upload` on. PASS: a dictation
 *             session is created, chunks are PUT while recording, Stop
 *             transcribes the session (no WAV POST to /transcribe), text lands
 *             in the composer, and no local copy is left in IndexedDB.
 *   recovery  Any account. Reload mid-recording. PASS: the device copy
 *             survives the reload, the composer offers it back, Recover
 *             transcribes it into the composer, and the copy is deleted.
 *   control   Account with the upload flag off. PASS: no dictation-session
 *             request at all, the WAV goes to /transcribe, text lands.
 *
 * Usage:
 *   PLAYWRIGHT_BASE_URL=<preview> VITE_TEST_EMAIL=<minted account> \
 *   VITE_TEST_PASSWORD=<from Backroom get_preview_login> \
 *   DICTATION_QA_AUDIO=<16-bit mono WAV> DICTATION_QA_SCENARIO=upload \
 *   bun scripts/tests/preview-dictation-safekeeping.ts
 *
 * It logs request paths, status codes and lengths only, never transcript
 * text, and never sends a message.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { chromium, type Page } from "playwright"
import { passOnboardingIfShown } from "./onboardingFlow"

const baseURL = process.env.PLAYWRIGHT_BASE_URL
const email = process.env.VITE_TEST_EMAIL
const password = process.env.VITE_TEST_PASSWORD
const audio = process.env.DICTATION_QA_AUDIO
const scenario = process.env.DICTATION_QA_SCENARIO ?? "upload"
const recordMs = Number(process.env.DICTATION_QA_RECORD_MS ?? "14000")
const out = process.env.DICTATION_QA_OUT ?? ".tmp/dictation-qa"

if (!baseURL || !email || !password || !audio) {
  console.error(
    "PLAYWRIGHT_BASE_URL, VITE_TEST_EMAIL, VITE_TEST_PASSWORD and DICTATION_QA_AUDIO are required"
  )
  process.exit(2)
}
if (!["upload", "recovery", "control"].includes(scenario)) {
  console.error(`unknown DICTATION_QA_SCENARIO ${scenario}`)
  process.exit(2)
}
mkdirSync(out, { recursive: true })

const t0 = Date.now()
const now = () => Number(((Date.now() - t0) / 1000).toFixed(1))
const say = (...a: unknown[]) => console.log(`[${now()}]`, ...a)
const failures: string[] = []
const check = (ok: boolean, what: string) => {
  say(ok ? "PASS" : "FAIL", what)
  if (!ok) failures.push(what)
}

interface Req {
  t: number
  method: string
  path: string
  status?: number
}
const requests: Req[] = []
const API_PATH =
  /\/api\/v4\/users\/[^/]+\/(transcribe(\/realtime-token)?|dictation\/sessions(\/[^/]+(\/chunks\/\d+|\/transcribe)?)?)$/

const browser = await chromium.launch({
  headless: true,
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${audio}`,
    "--autoplay-policy=no-user-gesture-required",
  ],
})
const context = await browser.newContext({
  permissions: ["microphone"],
  viewport: { width: 1280, height: 860 },
})
const page = await context.newPage()

// Refuse the realtime token so dictation records for the batch path.
await page.route(/\/transcribe\/realtime-token$/, (route) =>
  route.fulfill({ status: 503, body: "{}" })
)
page.on("response", (response) => {
  const url = new URL(response.url())
  if (!API_PATH.test(url.pathname)) return
  const path = url.pathname.replace(/\/users\/[^/]+\//, "/users/{uid}/")
  const req = {
    t: now(),
    method: response.request().method(),
    path: path.replace(/sessions\/[0-9a-f-]{8,}/, "sessions/{id}"),
    status: response.status(),
  }
  requests.push(req)
  if (!/\/chunks\//.test(req.path)) say("api", req.method, req.path, req.status)
})

const shot = (name: string) =>
  page
    .screenshot({ path: join(out, `${scenario}-${name}.png`) })
    .catch(() => {})

const composer = (p: Page) =>
  p.locator('[data-testid="chat-composer-textarea"]').first()

async function composerLength(p: Page): Promise<number> {
  return composer(p).evaluate((el) =>
    "value" in el
      ? String((el as HTMLTextAreaElement).value).trim().length
      : (el.textContent ?? "").trim().length
  )
}

/** Recordings in the device store, read the way the app writes them. */
async function localRecordings(p: Page): Promise<number> {
  return p.evaluate(async () => {
    // Opening a database that does not exist yet would create it without
    // the app's stores and break the app's own first open.
    const known = await indexedDB.databases()
    if (!known.some((db) => db.name === "ditto-dictation-recordings")) return 0
    return new Promise<number>((resolve) => {
      const req = indexedDB.open("ditto-dictation-recordings")
      req.onerror = () => resolve(-1)
      req.onsuccess = () => {
        const db = req.result
        if (!db.objectStoreNames.contains("recordings")) {
          db.close()
          resolve(0)
          return
        }
        const count = db
          .transaction("recordings", "readonly")
          .objectStore("recordings")
          .count()
        count.onsuccess = () => {
          db.close()
          resolve(count.result)
        }
        count.onerror = () => resolve(-1)
      }
    })
  })
}

/** Empties the composer so a leftover draft cannot pass for a transcript. */
async function clearComposer(p: Page) {
  // A saved draft hydrates shortly after the composer mounts; let it land
  // first, then clear, then confirm it stayed clear.
  await p.waitForTimeout(2_000)
  await composer(p).fill("")
  await p.waitForTimeout(500)
  return composerLength(p)
}

/** Waits for the transcription response the action triggers, then for the
 * recorder to close, and returns the composer length afterwards. */
async function transcribeAndSettle(
  p: Page,
  action: () => Promise<void>,
  path: RegExp
): Promise<{ status: number | null; length: number }> {
  const response = p
    .waitForResponse(
      (r) =>
        r.request().method() === "POST" && path.test(new URL(r.url()).pathname),
      { timeout: 120_000 }
    )
    .catch(() => null)
  await action()
  const res = await response
  await p
    .getByTestId("inline-voice-recorder")
    .waitFor({ state: "detached", timeout: 30_000 })
    .catch(() => {})
  return { status: res?.status() ?? null, length: await composerLength(p) }
}

const WAV_TRANSCRIBE = /\/api\/v4\/users\/[^/]+\/transcribe$/
const ANY_TRANSCRIBE = /\/transcribe$/

async function startDictation(p: Page) {
  await p.getByRole("button", { name: "Dictate message" }).first().click()
  await p.getByTestId("inline-voice-recorder").waitFor({ timeout: 20_000 })
}

try {
  await page.goto(baseURL, { waitUntil: "domcontentloaded" })
  await page.fill("#login-email", email)
  await page.fill("#login-password", password)
  await page
    .getByRole("button", { name: "Sign in", exact: false })
    .first()
    .click()
  await passOnboardingIfShown(page).catch(() => false)
  await composer(page).waitFor({ timeout: 60_000 })
  check((await clearComposer(page)) === 0, "composer starts empty")
  const baseline = await localRecordings(page)
  check(baseline === 0, `no saved recording before start (${baseline})`)

  await startDictation(page)
  say("recording for", recordMs, "ms")
  await page.waitForTimeout(recordMs)
  await shot("recording")

  if (scenario === "recovery") {
    const before = await localRecordings(page)
    check(before === 1, `device copy exists while recording (${before})`)
    await page.reload({ waitUntil: "domcontentloaded" })
    await composer(page).waitFor({ timeout: 60_000 })
    check((await clearComposer(page)) === 0, "composer empty after reload")
    const notice = page.getByTestId("dictation-recovery-notice")
    await notice.waitFor({ timeout: 30_000 }).catch(() => {})
    await shot("after-reload")
    check(await notice.isVisible(), "composer offers the recording back")
    const recovered = await transcribeAndSettle(
      page,
      () => page.getByTestId("dictation-recovery-recover").click(),
      WAV_TRANSCRIBE
    )
    await shot("recovered")
    check(
      recovered.status === 200,
      `recovered audio was transcribed (${recovered.status})`
    )
    check(
      recovered.length > 0,
      `recovered text lands in composer (${recovered.length} chars)`
    )
    await page.waitForTimeout(1500)
    check((await localRecordings(page)) === 0, "device copy deleted after use")
    check(!(await notice.isVisible()), "recovery notice gone")
  } else {
    const stopAt = now()
    const done = await transcribeAndSettle(
      page,
      () =>
        page.getByRole("button", { name: "Stop recording" }).first().click(),
      scenario === "upload" ? ANY_TRANSCRIBE : WAV_TRANSCRIBE
    )
    check(done.status === 200, `transcription answered (${done.status})`)
    check(
      done.length > 0,
      `transcript lands in composer (${done.length} chars)`
    )
    await shot("done")
    const sessions = requests.filter((r) => r.path.includes("/dictation/"))
    const created = sessions.find(
      (r) => r.method === "POST" && r.path.endsWith("/dictation/sessions")
    )
    const chunks = sessions.filter((r) => r.method === "PUT")
    const sessionTranscribe = sessions.find(
      (r) => r.method === "POST" && r.path.endsWith("/{id}/transcribe")
    )
    const wavTranscribe = requests.find(
      (r) => r.method === "POST" && /\/users\/\{uid\}\/transcribe$/.test(r.path)
    )
    if (scenario === "upload") {
      check(created?.status === 201, `session created (${created?.status})`)
      const okChunks = chunks.filter((r) => r.status === 204).length
      check(okChunks >= 3, `chunks uploaded while recording (${okChunks})`)
      const early = chunks.filter((r) => r.t < stopAt && r.status === 204)
      check(early.length >= 2, `chunks went up before Stop (${early.length})`)
      check(
        sessionTranscribe?.status === 200,
        `session transcribed (${sessionTranscribe?.status})`
      )
      check(!wavTranscribe, "no WAV re-upload")
    } else {
      check(sessions.length === 0, "no dictation-session traffic")
      check(wavTranscribe?.status === 200, "WAV transcribed via /transcribe")
    }
    await page.waitForTimeout(1500)
    check((await localRecordings(page)) === 0, "device copy deleted after use")
    if (scenario === "upload") {
      const deleted = requests.find(
        (r) => r.method === "DELETE" && r.path.includes("/dictation/sessions/")
      )
      check(deleted?.status === 204, `server copy deleted (${deleted?.status})`)
    }
  }
} catch (err) {
  failures.push(`exception: ${err instanceof Error ? err.message : err}`)
  say("ERROR", err)
  await shot("error")
} finally {
  writeFileSync(
    join(out, `${scenario}-summary.json`),
    JSON.stringify(
      {
        scenario,
        failures,
        requests: requests.map(({ t, method, path, status }) => ({
          t,
          method,
          path,
          status,
        })),
      },
      null,
      2
    )
  )
  await browser.close()
}
say(failures.length === 0 ? "ALL PASS" : `FAILED: ${failures.join("; ")}`)
process.exit(failures.length === 0 ? 0 : 1)
