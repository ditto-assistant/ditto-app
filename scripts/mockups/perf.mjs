// Tap-to-motion for each option in one build: 4x CPU slowdown, 160 replies in
// the open chat, 6 opens and 6 closes each. Options run one after another so
// they never compete for the machine.
import { phone, serve } from "./sidebar-lib.mjs"
import { openChat } from "./chat.mjs"
const s = await serve()
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]
const rows = []
for (const v of ["today", "cover", "push", "rail"]) {
  const { browser, page } = await phone(s.origin)
  page.setDefaultTimeout(8000)
  try {
    await openChat(page, s.origin, v, 160)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 })
    const sel = v === "today" ? "#mobile-sidebar" : "#proto-nav"
    await page.evaluate((sel) => {
      window.arm = () => {
        window.out = null
        const before =
          document.querySelector(sel)?.getBoundingClientRect().right ?? 0
        document.addEventListener(
          "click",
          (e) => {
            const t0 = e.timeStamp
            const frames = []
            let first
            const tick = () => {
              const now = performance.now()
              frames.push(now)
              const right =
                document.querySelector(sel)?.getBoundingClientRect().right ?? 0
              if (first === undefined && Math.abs(right - before) > 2)
                first = now - t0
              if (now - t0 < 550) return requestAnimationFrame(tick)
              let worst = frames[0] - t0
              for (let i = 1; i < frames.length; i++)
                worst = Math.max(worst, frames[i] - frames[i - 1])
              window.out = { first, worst }
            }
            requestAnimationFrame(tick)
          },
          { capture: true, once: true }
        )
      }
    }, sel)
    const sample = async (tap) => {
      await page.evaluate(() => window.arm())
      await tap()
      await page.waitForFunction(() => window.out)
      return page.evaluate(() => window.out)
    }
    const opens = []
    const closes = []
    for (let i = 0; i < 6; i++) {
      opens.push(
        await sample(() =>
          page.locator('[aria-label="Open app menu"]').tap({ force: true })
        )
      )
      await page.waitForTimeout(200)
      closes.push(
        await sample(() =>
          v === "today"
            ? page
                .locator("#mobile-sidebar")
                .getByText("Travel Cross-Agent QA", { exact: true })
                .first()
                .tap({ force: true })
            : page.locator('[aria-label="Close sidebar"]').tap({ force: true })
        )
      )
      await page.waitForTimeout(200)
    }
    const f = (a, k) => Math.round(med(a.map((x) => x[k] ?? 9999)))
    rows.push({
      v,
      n: opens.length,
      openFirstMove: f(opens, "first"),
      openWorstGap: f(opens, "worst"),
      closeFirstMove: f(closes, "first"),
      closeWorstGap: f(closes, "worst"),
      rawOpen: opens.map((x) => Math.round(x.first ?? -1)).join(","),
    })
  } catch (e) {
    console.log(v, String(e).slice(0, 300))
  } finally {
    await browser.close()
  }
}
console.log(JSON.stringify(rows, null, 1))
process.exit(0)
