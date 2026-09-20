/** Record the real Live Mode UI with the opt-in, offline speech scenario. */
import { chromium } from "playwright"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { spawnSync } from "node:child_process"
import { LIVE_MODE_DEMO } from "../../src/simulator/scenarios/liveMode"

const base = process.env.SIMULATOR_URL ?? "http://127.0.0.1:4318"
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname)) {
  throw new Error("Record only the local simulator")
}
const outputDir = resolve(process.env.OUTPUT_DIR ?? ".tmp/live-mode-demo")
await mkdir(outputDir, { recursive: true })
const browser = await chromium.launch({
  args: ["--autoplay-policy=no-user-gesture-required"],
})
const context = await browser.newContext({
  viewport: { width: 432, height: 768 },
  deviceScaleFactor: 2.5,
  isMobile: true,
  hasTouch: true,
  colorScheme: "dark",
  recordVideo: { dir: outputDir, size: { width: 432, height: 768 } },
})
let microphoneCalls = 0
await context.exposeBinding("recordMicrophoneCall", () => {
  microphoneCalls++
})
await context.addInitScript(() => {
  navigator.mediaDevices.getUserMedia = async () => {
    await (
      window as unknown as { recordMicrophoneCall(): Promise<void> }
    ).recordMicrophoneCall()
    throw new Error("The demo must never access the microphone")
  }
})
const page = await context.newPage()
const createdAt = Date.now()
const errors: string[] = []
page.on("pageerror", (e) => errors.push(e.message))
try {
  await page.goto(`${base}/?scenario=live-mode-talking&snapshotTheme=dark`)
  await page
    .getByRole("button", { name: "Main Ditto All conversations", exact: true })
    .click()
  // Model router normalization before the user opens Live Mode.
  await page.evaluate(() =>
    window.history.replaceState({}, "", window.location.pathname)
  )
  await page
    .getByRole("button", { name: "Add context or action", exact: true })
    .click()
  await page.getByRole("menuitem", { name: "Live mode", exact: true }).click()
  await page.getByTestId("live-mode-face").waitFor()
  await page.getByText(LIVE_MODE_DEMO.prompt, { exact: false }).waitFor()
  const promptAt = Date.now()
  await page.locator("[data-testid=live-mode-face] svg.is-speaking").waitFor()
  const replyAt = Date.now()
  const shapes: string[] = []
  for (let i = 0; i < 12; i++) {
    shapes.push(
      await page
        .locator("[data-testid=live-mode-face] svg")
        .evaluate((el) => el.style.getPropertyValue("--pd-mouth-open"))
    )
    await page.waitForTimeout(150)
  }
  if (new Set(shapes).size < 3)
    throw new Error("The speaking mouth did not animate")
  await page.screenshot({ path: resolve(outputDir, "speaking.png") })
  await page
    .locator("[data-testid=live-mode-face] svg.is-intrigued")
    .waitFor({ timeout: 25000 })
  await page.waitForTimeout(1200)
  const closedAt = Date.now()
  if (microphoneCalls !== 0) throw new Error("Microphone accessed")
  if (errors.length) throw new Error(errors.join("\n"))
  const video = page.video()!
  await context.close()
  const rawVideo = await video.path()
  const probe = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "csv=p=0",
      rawVideo,
    ],
    { encoding: "utf8" }
  )
  if (probe.status !== 0) throw new Error(probe.stderr)
  const rawDuration = Number(probe.stdout.trim())
  // Account for video initialization before the first page action.
  const offset = rawDuration - (closedAt - createdAt) / 1000
  const trim = (promptAt - createdAt) / 1000 + offset - 1.0
  const replyDelay = Math.round(replyAt - promptAt + 1000)
  const audioRoot = resolve("public/assets/simulator/live-mode")
  const output = resolve(outputDir, "Ditto-Live-Mode-Portrait.mp4")
  const result = spawnSync(
    "ffmpeg",
    [
      "-y",
      "-loglevel",
      "error",
      "-i",
      rawVideo,
      "-i",
      resolve(audioRoot, "prompt.wav"),
      "-f",
      "s16le",
      "-ar",
      "24000",
      "-ac",
      "1",
      "-i",
      resolve(audioRoot, "reply.pcm"),
      "-filter_complex",
      `[0:v]trim=start=${Math.max(0, trim)},setpts=PTS-STARTPTS,scale=1080:1920:flags=lanczos[v];[1:a]adelay=1000:all=1[p];[2:a]volume=3,adelay=${replyDelay}:all=1[r];[p][r]amix=inputs=2:normalize=0,apad[a]`,
      "-map",
      "[v]",
      "-map",
      "[a]",
      "-c:v",
      "libx264",
      "-crf",
      "18",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-shortest",
      "-movflags",
      "+faststart",
      output,
    ],
    { encoding: "utf8" }
  )
  if (result.status !== 0) throw new Error(result.stderr)
  const report = {
    output,
    promptAt,
    replyAt,
    microphoneCalls,
    mouthShapes: new Set(shapes).size,
    errors,
    fixtureDuration:
      (await readFile(resolve(audioRoot, "reply.pcm"))).length / 48000,
  }
  await writeFile(
    resolve(outputDir, "report.json"),
    JSON.stringify(report, null, 2)
  )
  console.log(JSON.stringify(report, null, 2))
} catch (error) {
  await page
    .screenshot({ path: resolve(outputDir, "failure.png") })
    .catch(() => {})
  console.error(
    await page
      .locator("body")
      .innerText()
      .catch(() => "")
  )
  throw error
} finally {
  await browser.close()
}
