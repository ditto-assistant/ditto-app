// Stills of each phone sidebar option: closed, then open.
import { mkdirSync } from "node:fs"
import { phone, serve } from "./sidebar-lib.mjs"
const s = await serve()
mkdirSync("shots", { recursive: true })
await Promise.all(
  ["today", "cover", "push", "rail"].map(async (v) => {
    const { browser, page } = await phone(s.origin)
    page.setDefaultTimeout(8000)
    page.on("pageerror", (e) => console.log(v, String(e).slice(0, 300)))
    try {
      await page.goto(`${s.origin}/?sidebar=${v}`)
      await page.waitForTimeout(3500)
      if (v === "today") {
        await page.getByText("Research agent", { exact: true }).first().tap()
        await page.waitForTimeout(1200)
      }
      await page.screenshot({ path: `shots/${v}-closed.png` })
      await page.locator('[aria-label="Open app menu"]').tap()
      await page.waitForTimeout(900)
      await page.screenshot({ path: `shots/${v}-open.png` })
    } catch (e) {
      console.log(v, String(e).slice(0, 400))
      await page.screenshot({ path: `shots/${v}-fail.png` })
    } finally {
      await browser.close()
    }
  })
)
process.exit(0)
