// Real-time 60 fps capture of one option: node record.mjs <variant> <display>
import { spawn } from "node:child_process"
import { mkdirSync } from "node:fs"
import { chromium } from "playwright"
import { openChat } from "./chat.mjs"
import { serve } from "./sidebar-lib.mjs"
const [v, display = "90"] = process.argv.slice(2)
mkdirSync("video", { recursive: true })
const W = 1040
const H = 2100
const x = spawn(
  "Xvfb",
  [`:${display}`, "-screen", "0", `${W}x${H}x24`, "-nocursor"],
  { stdio: "ignore" }
)
await new Promise((r) => setTimeout(r, 800))
const env = { ...process.env, DISPLAY: `:${display}` }
const s = await serve()
const browser = await chromium.launch({
  headless: false,
  env,
  args: [
    "--force-device-scale-factor=2",
    `--window-size=${W / 2},${H / 2}`,
    "--window-position=0,0",
    "--disable-infobars",
    "--hide-scrollbars",
    "--test-type",
  ],
})
const ctx = await browser.newContext({
  viewport: { width: 412, height: 860 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  colorScheme: "dark",
  serviceWorkers: "block",
})
const page = await ctx.newPage()
page.setDefaultTimeout(8000)
await page.route("**/*", (r) =>
  new URL(r.request().url()).origin === s.origin ? r.continue() : r.abort()
)
await page.routeWebSocket(/.*/, (w) => w.close())
await page.addInitScript(() => {
  let dot
  const show = (e) => {
    const t = e.touches[0]
    if (!t) return
    if (!dot) {
      dot = document.createElement("div")
      dot.style.cssText =
        "position:fixed;z-index:2147483647;width:44px;height:44px;margin:-22px;border-radius:50%;background:rgb(255 255 255/.45);border:2px solid rgb(255 255 255/.9);pointer-events:none;opacity:0"
      document.documentElement.append(dot)
    }
    dot.style.transition = "none"
    dot.style.opacity = "1"
    dot.style.left = t.clientX + "px"
    dot.style.top = t.clientY + "px"
  }
  addEventListener("touchstart", show, { capture: true, passive: true })
  addEventListener("touchmove", show, { capture: true, passive: true })
  addEventListener(
    "touchend",
    () => {
      if (!dot) return
      dot.style.transition = "opacity 260ms"
      dot.style.opacity = "0"
    },
    { capture: true, passive: true }
  )
})
const wait = (ms) => page.waitForTimeout(ms)
let code = 0
try {
  await openChat(page, s.origin, v)
  const size = await page.evaluate(() => [
    innerWidth,
    innerHeight,
    devicePixelRatio,
  ])
  console.log(v, "viewport", size.join("x"))
  const cdp = await ctx.newCDPSession(page)
  const touch = (type, x, y) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x, y }],
    })
  const box = await page.locator('[aria-label="Open app menu"]').boundingBox()
  const corner = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const tap = async (x, y) => {
    await touch("touchStart", x, y)
    await wait(60)
    await touch("touchEnd")
  }
  const tapCorner = () => tap(corner.x, corner.y)
  const tapText = async (text, scope) => {
    const b = await page
      .locator(scope)
      .getByText(text, { exact: true })
      .first()
      .boundingBox()
    await tap(b.x + b.width / 2, b.y + b.height / 2)
  }
  const swipe = async (x0, x1, y, ms, hold = 0) => {
    await touch("touchStart", x0, y)
    const t0 = performance.now()
    for (let k = 0; k < 1; ) {
      k = Math.min(1, (performance.now() - t0) / ms)
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2
      await touch("touchMove", x0 + (x1 - x0) * e, y)
      await wait(8)
    }
    await wait(hold)
    await touch("touchEnd")
  }
  const ff = spawn(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-f",
      "x11grab",
      "-draw_mouse",
      "0",
      "-framerate",
      "60",
      "-video_size",
      `${W}x${H}`,
      "-i",
      `:${display}`,
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "12",
      `video/${v}.raw.mp4`,
    ],
    { stdio: ["pipe", "inherit", "inherit"] }
  )
  await wait(1300)
  if (v === "today") {
    await tapCorner()
    await wait(1200)
    // The same corner now belongs to the space switcher.
    await tapCorner()
    await wait(1300)
    await page.keyboard.press("Escape")
    await wait(700)
    await tapText("Travel Cross-Agent QA", "#mobile-sidebar")
    await wait(1200)
    await tapCorner()
    await wait(1000)
    await tapText("Launch", "#mobile-sidebar")
    await wait(1500)
  } else {
    await tapCorner()
    await wait(1100)
    await tapCorner()
    await wait(800)
    // Quick peeks: open and close without moving the thumb.
    await tapCorner()
    await wait(420)
    await tapCorner()
    await wait(420)
    await tapCorner()
    await wait(420)
    await tapCorner()
    await wait(800)
    if (v === "cover") {
      await tapCorner()
      await wait(700)
      await tapText("More", "#proto-nav")
      await wait(900)
      await tapText("Planning agent", "#proto-nav")
      await wait(1500)
    }
    if (v === "push") {
      await swipe(60, 330, 480, 500)
      await wait(900)
      await tap(385, 480)
      await wait(800)
      await swipe(60, 270, 480, 600, 350)
      await wait(900)
      await tapText("Launch", "#proto-nav")
      await wait(1500)
    }
    if (v === "rail") {
      await tapCorner()
      await wait(800)
      const faces = page.locator("#proto-nav .studio-rail__scroll button")
      const n = await faces.count()
      console.log("rail faces", n)
      for (const i of [6, 7, 8]) {
        const b = await faces.nth(i).boundingBox()
        await tap(b.x + b.width / 2, b.y + b.height / 2)
        await wait(1000)
      }
      await tapCorner()
      await wait(1000)
    }
  }
  ff.stdin.write("q")
  await new Promise((r) => ff.on("exit", r))
} catch (e) {
  console.log(v, String(e).slice(0, 500))
  await page.screenshot({ path: `video/${v}-fail.png` }).catch(() => {})
  code = 1
} finally {
  await browser.close()
  x.kill()
}
process.exit(code)
