/**
 * "Publish a link": Maya publishes the trip plan Ditto wrote for her to a
 * public link, and Theo, who is not on Ditto, opens it in his own browser.
 *
 * Hand-written, not compiled from scene steps: the step DSL has no off-camera
 * setup (opening the Library before the first frame), no second browser
 * context for a second person, and no local third-party page. Run it with
 * `video-engine record` (Video Studio's video_scene_record), which passes the
 * simulator URL, scenario (publish-a-link) and control journal (the flags
 * turned off with setFlags).
 *
 * Maya: the simulator, ?demo&scenario=publish-a-link
 *   (src/simulator/scenarios/publishALink.ts).
 * Theo: his own browser context on site/share.html, a local render of the
 *   public share page (build it with `bun site/build.ts`).
 * All people and plans are fictional.
 */
import { existsSync, readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const libPath = process.env.VIDEO_ENGINE_RECORD_LIB
if (!libPath) throw new Error("run this through video-engine record")
const lib: any = await import(pathToFileURL(libPath).href)
const { Scene, sleep, setCursor, scrollTo } = lib

const HERE = dirname(fileURLToPath(import.meta.url))
const W = resolve(process.argv[2] ?? HERE)
const manifest = JSON.parse(
  readFileSync(
    process.env.VIDEO_MANIFEST ?? resolve(HERE, "video.json"),
    "utf8"
  )
)
const wanted = process.env.VIDEO_SCENES
  ? new Set(process.env.VIDEO_SCENES.split(",").map((n) => n.trim()))
  : null
const want = (name: string) => !wanted || wanted.has(name)

const SHARE_ADDRESS: string = manifest.chrome["theo-share"].url
const SHARE_PAGE = resolve(HERE, "site/share.html")
if (!existsSync(SHARE_PAGE))
  throw new Error("build site/share.html first: bun site/build.ts")
const NEW_TAB =
  "data:text/html,<html><body style='margin:0;background:%23202124'></body></html>"

const { browser, ctx, errors } = await lib.launch()
try {
  // ----- Maya -----
  const maya = await lib.newPage(ctx, errors, "maya")
  await lib.openDittoChat(maya, `${lib.SIM_URL}/?demo&scenario=publish-a-link`)
  // Off camera: the Library, as she left it.
  await maya.getByRole("button", { name: /Apps, code and tools/ }).click()
  await maya.getByRole("menuitem", { name: "Library" }).click()
  const row = maya.getByText("Oaxaca long weekend", { exact: true }).first()
  await row.waitFor()
  await sleep(1500)
  await setCursor(maya, 1180, 640)

  const scroller = () =>
    maya.getByRole("heading", { name: "Friday: markets and mezcal" }).first()

  // S1: the plan is waiting in her Library
  if (want("s1_library")) {
    const s = new Scene(W, "s1_library", maya)
    await s.start("app.heyditto.ai")
    await s.hold(1600)
    await s.moveTo(row, 1400)
    await s.hold(4200)
    await s.stop()
  }

  // S2: open it and read down the plan
  {
    const s = new Scene(W, "s2_plan", maya)
    if (want("s2_plan")) await s.start("app.heyditto.ai")
    await s.click(row, 600)
    await maya
      .getByRole("heading", { name: "Oaxaca long weekend: Maya and Theo" })
      .first()
      .waitFor()
    await s.hold(1800)
    await scrollTo(scroller(), "start")
    await s.hold(1700)
    await scrollTo(
      maya
        .getByRole("heading", { name: "Saturday: the ruins and the falls" })
        .first(),
      "start"
    )
    await s.hold(1700)
    await scrollTo(
      maya.getByRole("heading", { name: "Who's paying what" }).first(),
      "center"
    )
    await s.hold(2400)
    if (want("s2_plan")) await s.stop()
  }
  // Back to the top between scenes, so Share sits over the title.
  await scrollTo(
    maya
      .getByRole("heading", { name: "Oaxaca long weekend: Maya and Theo" })
      .first(),
    "center"
  )
  await sleep(600)

  const dialog = maya.getByRole("dialog", { name: "Share file" })

  // S3: Share; it is private, friends are an option, Theo needs a link
  {
    const s = new Scene(W, "s3_share", maya)
    if (want("s3_share")) await s.start("app.heyditto.ai")
    await s.hold(500)
    await s.click(
      maya.getByRole("button", { name: "Share", exact: true }).first(),
      800
    )
    await dialog.waitFor()
    await s.hold(1300)
    await s.moveTo(dialog.getByRole("button", { name: /^Private/ }), 700)
    await s.hold(1300)
    await s.moveTo(dialog.getByRole("button", { name: /^Friends/ }), 800)
    await s.hold(1600)
    await s.moveTo(dialog.getByRole("button", { name: /^Public/ }), 700)
    await s.hold(900)
    if (want("s3_share")) await s.stop()
  }

  // S4: Public, then Copy link
  {
    const s = new Scene(W, "s4_public", maya)
    if (want("s4_public")) await s.start("app.heyditto.ai")
    await s.hold(400)
    await s.click(dialog.getByRole("button", { name: /^Public/ }), 400)
    const copy = dialog.getByRole("button", { name: /Copy link/ })
    await copy.waitFor()
    s.ev("success")
    await s.hold(1500)
    await s.click(copy, 700)
    s.ev("paste")
    await maya.getByText("Share link copied").first().waitFor()
    await s.hold(2300)
    // The kit's send sound is a tape-stop; it runs out on the cut to Theo.
    s.ev("send")
    await s.hold(1100)
    if (want("s4_public")) await s.stop()
  }
  const link = await maya.evaluate(() => navigator.clipboard.readText())
  if (!link.startsWith("https://share.heyditto.ai/s/"))
    throw new Error(`clipboard holds ${link}`)

  // ----- Theo: his own browser, nothing of Maya's carries over -----
  const theo = await lib.newPage(await lib.newContext(browser), errors, "theo")
  await theo.goto(NEW_TAB)
  await setCursor(theo, 800, 300)

  // S5: he pastes the link into a new tab
  if (want("s5_theo_open") || want("s6_theo_read")) {
    const s = new Scene(W, "s5_theo_open", theo)
    await s.start("")
    await s.hold(1200)
    await s.moveTo({ x: 700, y: 12 }, 700)
    await s.hold(300)
    s.ev("paste")
    await s.hold(500)
    s.ev("url", SHARE_ADDRESS)
    s.ev("answer")
    await theo.goto(pathToFileURL(SHARE_PAGE).href)
    await theo
      .getByRole("heading", { name: "Oaxaca long weekend", exact: true })
      .waitFor()
    await s.moveTo({ x: 1180, y: 560 }, 900)
    await s.hold(3600)
    await s.stop()
  }

  // S6: the whole plan, with Maya's name on it
  if (want("s6_theo_read")) {
    const s = new Scene(W, "s6_theo_read", theo)
    await s.start(SHARE_ADDRESS)
    await s.hold(1400)
    await s.moveTo(theo.getByText("@mayarivera").first(), 900)
    await s.hold(1400)
    await scrollTo(
      theo.getByRole("heading", { name: "Saturday: the ruins and the falls" }),
      "start"
    )
    await s.hold(800)
    await s.moveTo(theo.getByText("Driver picks us up").first(), 900)
    await s.hold(3200)
    await s.stop()
  }

  // S7: back to Maya: Private takes the page down
  {
    const s = new Scene(W, "s7_private", maya)
    if (want("s7_private")) await s.start("app.heyditto.ai")
    await s.hold(900)
    await s.click(dialog.getByRole("button", { name: /^Private/ }), 900)
    await dialog
      .getByRole("button", { name: /Copy link/ })
      .waitFor({ state: "detached" })
    s.ev("success")
    await s.hold(1200)
    await s.moveTo({ x: 1180, y: 640 }, 1000)
    await s.hold(3200)
    if (want("s7_private")) await s.stop()
  }
} finally {
  await browser.close()
}
if (errors.length) {
  console.error("page errors:\n" + errors.join("\n"))
  process.exit(1)
}
