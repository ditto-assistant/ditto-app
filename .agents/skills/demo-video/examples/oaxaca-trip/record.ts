/**
 * "One sentence to Oaxaca": Maya says "Make a page about the Oaxaca trip and
 * send it to my friend." to Ditto Desktop. Ditto finds Theo and their hot
 * chocolate tradition in her memory, the class's new time in her latest
 * email, writes a travel page, and sends Theo an unlisted link in Google
 * Messages, each step through its real approval card. Then Theo's phone.
 *
 * Desktop: the real Electron shell on the simulator build
 * (`?demo&scenario=oaxaca-trip`, src/simulator/scenarios/oaxacaTrip.ts),
 * through launchDesktop (packages/video-engine/src/desktop.ts). The voice is
 * the composer's real dictation path, scripted (src/simulator/simulatorDictation.ts):
 * the voiced line plays into the microphone and the live transcript follows
 * its ElevenLabs word timings.
 *
 * Phone: serve.ts serves Theo's Google Messages render (site/messages.html)
 * and the page Ditto saved. Open http://127.0.0.1:3051/ in the iOS Simulator
 * with the device tools, start a recording, then `curl -X POST
 * 127.0.0.1:3051/cue?n=1` delivers Maya's message; tap the preview and pan
 * the page by hand (real touches). site/inbox.html is the email source insert.
 *
 * All people, addresses and links are fictional. Run with Node (Playwright's
 * CDP attach to Electron hangs under Bun), after
 * `bunx electron-vite build --config electron.vite.config.ts`, the voice step
 * (`video-engine tts`; the recorder pads its maya.wav into build/mic.wav) and
 * a simulator build served on SIM_URL:
 *
 *   bunx tsx record.ts <work-dir> [--narrow]
 *
 * `--narrow` records the same run in a 560x960 window, for the portrait cut.
 */
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { launchDesktop } from "../../../../../packages/video-engine/src/desktop"
import { Scene, SIM_URL, sleep } from "../../../../../packages/video-engine/src/record-lib"

const W = resolve(process.argv[2] ?? ".tmp/demo-video/oaxaca-trip")
const narrow = process.argv.includes("--narrow")
const tag = narrow ? "-narrow" : ""

const app = await launchDesktop(`${SIM_URL}/?demo&scenario=oaxaca-trip`)
const { page } = app
const cdp = await page.context().newCDPSession(page)
try {
  // A fresh Main Ditto chat; the New chat menu lives in the wide sidebar.
  await page.getByRole("button", { name: "Ditto actions for Ditto" }).waitFor({ timeout: 30_000 })
  await sleep(1500)
  await page.getByRole("button", { name: "Ditto actions for Ditto" }).click()
  await page.getByRole("menuitem", { name: "New chat" }).click()
  await sleep(1200)
  if (narrow)
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 560, height: 960, deviceScaleFactor: 2, mobile: false })
  await page.addStyleTag({ content: ".chat-jump-latest{display:none!important}" })
  const hidePixel = page.getByRole("button", { name: "Hide Pixel" })
  if (await hidePixel.count()) {
    await hidePixel.first().click()
    await page.getByText("Pixel hidden").waitFor({ state: "hidden", timeout: 20_000 }).catch(() => {})
  }

  // The voiced line (padded 0.5 s) as the microphone, its timings as the transcript.
  const mic = `${W}/build/mic.wav`
  if (!existsSync(mic)) {
    mkdirSync(`${W}/build`, { recursive: true })
    execFileSync("ffmpeg", ["-v", "error", "-y", "-i", `${W}/audio/vo/maya.wav`, "-af", "adelay=500:all=1,apad=pad_dur=1", "-ac", "1", mic])
  }
  const wav = readFileSync(mic).toString("base64")
  const align = JSON.parse(readFileSync(`${W}/audio/vo/maya.align.json`, "utf8"))
  await page.evaluate(
    ({ wav, align }) => {
      const words: { text: string; atMs: number }[] = []
      for (const m of align.text.matchAll(/\S+/g))
        words.push({ text: m[0], atMs: Math.round(align.start[m.index] * 1000) + 500 })
      ;(window as any).__dittoSimulator.setDictationScript({ text: align.text, words, audioURL: `data:audio/wav;base64,${wav}` })
    },
    { wav, align }
  )

  const s = new Scene(W, `take${tag}`, page)
  await s.start("Ditto")
  await s.hold(900)
  await s.click(page.getByRole("button", { name: "Dictate message" }))
  s.ev("mic")
  await s.hold(4400) // 0.5 s lead-in plus the 3.2 s line, then a beat
  await s.click(page.getByTestId("dictation-send-button"), 500)
  s.ev("send")

  const open = page.getByRole("button", { name: "Open artifact Oaxaca · Maya & Theo" }).first()
  await open.waitFor({ timeout: 30_000 })
  s.ev("page-card")
  await page.waitForFunction(
    () => [...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Create link" && !b.disabled),
    null,
    { timeout: 30_000 }
  )
  s.ev("link-card")
  await s.hold(1800)

  // The page, full frame: open it, view it full screen, tuck the chat away.
  await s.click(open, 750)
  await s.hold(1500)
  await s.click(page.getByRole("button", { name: "View full screen" }).first(), 600)
  // The chat dock sits in an aria-hidden layer, so query it by label.
  const minimize = page.locator('button[aria-label="Minimize chat"]')
  if (await minimize.waitFor({ timeout: 4000 }).then(() => true, () => false)) await s.click(minimize, 600)
  s.ev("page-full")
  await s.hold(2400)
  const frame = await (await page.locator('iframe[title="Oaxaca · Maya & Theo"][sandbox*="allow-scripts"]').elementHandle())!.contentFrame()
  s.ev("glide")
  await frame!.evaluate(async () => {
    const target = document.getElementById("saturday")!
    const from = scrollY
    const to = target.getBoundingClientRect().top + scrollY - 24
    const t0 = performance.now()
    document.documentElement.style.scrollBehavior = "auto"
    await new Promise<void>((done) => {
      const step = (t: number) => {
        const k = Math.min(1, (t - t0) / 3200)
        const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2
        scrollTo(0, from + (to - from) * e)
        if (k < 1) requestAnimationFrame(step)
        else done()
      }
      requestAnimationFrame(step)
    })
  })
  s.ev("saturday")
  await s.hold(3600)
  await s.click(page.getByRole("button", { name: /^close/i }).first(), 600)
  await s.hold(900)

  // The link, then the send: two separate approvals.
  await page.locator('[data-tool-approval="oaxaca-page-link"]').evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "center" }))
  await s.hold(1600)
  await s.click(page.getByRole("button", { name: "Create link" }), 650)
  s.ev("create-link")
  const send = page.getByRole("button", { name: "Send", exact: true }).last()
  await send.waitFor({ timeout: 30_000 })
  await send.scrollIntoViewIfNeeded()
  s.ev("send-card")
  await s.hold(2600)
  await s.click(send, 650)
  s.ev("approve-send")
  await page.getByText("Sent to Theo in Google Messages.").waitFor({ timeout: 30_000 })
  s.ev("sent")
  await s.hold(2800)
  await s.stop()

  // Source insert: the recalled memory, opened from its pill.
  const m = new Scene(W, `memory${tag}`, page)
  await page.getByTestId("recalled-memory-pill").first().scrollIntoViewIfNeeded()
  await m.start("Ditto")
  await m.hold(700)
  await m.click(page.getByTestId("recalled-memory-pill").first(), 700)
  m.ev("pill")
  await m.hold(4200)
  await m.stop()
} finally {
  await app.close()
}
