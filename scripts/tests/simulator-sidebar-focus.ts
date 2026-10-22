#!/usr/bin/env bun
/** Run against `bun run simulator --host 127.0.0.1 --port 3001`.
 * A fresh WebKit focus state can show keyboard rings before any pointer input.
 */
import { strict as assert } from "node:assert"
import { chromium, webkit } from "playwright"

for (const engine of [webkit, chromium]) {
  const browser = await engine.launch({ headless: true })
  try {
    for (const theme of ["light", "dark"]) {
      const page = await browser.newPage({
        viewport: { width: 393, height: 852 },
        hasTouch: true,
        isMobile: true,
      })
      try {
        await page.addInitScript((theme) => {
          localStorage.setItem("ditto-ui-theme", theme)
        }, theme)
        await page.goto(process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001", {
          waitUntil: "domcontentloaded",
        })
        await page.waitForFunction(() => !!window.__dittoSimulator)
        await page.evaluate(() => {
          const capacitor = (
            window as unknown as {
              Capacitor: typeof import("@capacitor/core").Capacitor
            }
          ).Capacitor
          capacitor.isNativePlatform = () => true
          capacitor.getPlatform = () => "ios"
          document.body.classList.add("platform-native", "platform-ios")
        })
        const trigger = page.getByRole("button", {
          name: "Open app menu",
          exact: true,
        })
        const panel = page.getByRole("dialog", { name: "App menu" })
        const logo = panel.getByRole("button", { name: "Ditto home" })

        // Open without a preceding mouse/pointer event. A tap alone resets the
        // browser's focus-visible heuristic and masks the cold-launch bug.
        await trigger.evaluate((button) =>
          (button as HTMLButtonElement).click()
        )
        await panel.waitFor()
        await page.waitForFunction(
          () => document.activeElement?.closest("#v2-mobile-sidebar") !== null
        )
        assert(
          await panel.evaluate((node) => document.activeElement === node),
          "opening must focus the dialog, not automatically highlight its logo"
        )
        for (const target of [panel, logo]) {
          const styles = await target.evaluate((node) => {
            const style = getComputedStyle(node)
            return { outline: style.outlineStyle, shadow: style.boxShadow }
          })
          assert.equal(styles.outline, "none")
          assert.equal(styles.shadow, "none")
        }

        // Real keyboard navigation still reaches the logo with a visible ring.
        await page.keyboard.press("Tab")
        assert(await logo.evaluate((node) => document.activeElement === node))
        assert(
          await logo.evaluate(
            (node) =>
              node.matches(":focus-visible") &&
              (getComputedStyle(node).boxShadow !== "none" ||
                getComputedStyle(node).outlineStyle !== "none")
          )
        )
        await page.keyboard.press("Shift+Tab")
        assert(
          await panel.evaluate(
            (node) =>
              node.contains(document.activeElement) &&
              document.activeElement !== node
          ),
          "Shift+Tab must wrap inside the dialog"
        )
        await page.keyboard.press("Tab")
        assert(await logo.evaluate((node) => document.activeElement === node))
        await page.keyboard.press("Escape")
        await panel.waitFor({ state: "detached" })
        await page.waitForFunction(
          () =>
            document.activeElement?.getAttribute("aria-label") ===
            "Open app menu"
        )
        await trigger.tap()
        await panel.waitFor()
        await page.waitForFunction(
          () => document.activeElement?.id === "v2-mobile-sidebar"
        )
        assert.equal(
          await logo.evaluate((node) => getComputedStyle(node).boxShadow),
          "none"
        )
        console.log(`PASS ${engine.name()} ${theme}: launch, keyboard, reopen`)
      } finally {
        await page.close()
      }
    }
  } finally {
    await browser.close()
  }
}
