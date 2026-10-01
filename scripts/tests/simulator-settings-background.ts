#!/usr/bin/env bun
/** Run against `bun run simulator --host 127.0.0.1 --port 3001`.
 * Exercises native CSS and platform-dependent content; no native bridge or purchases.
 */
import { strict as assert } from "node:assert"
import { chromium, webkit } from "playwright"

const baseURL = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001"
const cases = [
  { engine: webkit, platform: "ios", width: 393, height: 852 },
  { engine: webkit, platform: "ios", width: 1024, height: 768 },
  { engine: chromium, platform: "android", width: 393, height: 852 },
  { engine: chromium, platform: "web", width: 1280, height: 900 },
] as const

for (const scenario of cases) {
  const browser = await scenario.engine.launch({ headless: true })
  try {
    for (const theme of ["signal-light", "dark"]) {
      const page = await browser.newPage({
        viewport: { width: scenario.width, height: scenario.height },
        hasTouch: scenario.platform !== "web",
      })
      try {
        // Native billing's catalog is not supplied by the general simulator.
        // Keep this layout check independent of a running backend or store.
        await page.route("**/api/v2/billing/credit-packs", (route) =>
          route.fulfill({ json: { packs: [] } })
        )
        await page.addInitScript((theme) => {
          localStorage.setItem("ditto-ui-theme", theme)
        }, theme)
        await page.goto(baseURL, { waitUntil: "domcontentloaded" })
        await page.waitForFunction(() => !!window.__dittoSimulator)
        await page.evaluate((platform) => {
          if (platform !== "web") {
            // Switch detection after boot so native-only Settings content mounts
            // without starting the app's native notification/auth controllers.
            const capacitor = (
              window as unknown as {
                Capacitor: typeof import("@capacitor/core").Capacitor
              }
            ).Capacitor
            capacitor.isNativePlatform = () => true
            capacitor.getPlatform = () => platform
            document.body.classList.add(
              "platform-native",
              `platform-${platform}`
            )
          }
        }, scenario.platform)
        // Development paint overlays must not obscure the visual evidence.
        await page.addStyleTag({
          content: "[data-solid-pulse] { display: none !important; }",
        })

        for (const tab of ["general", "usage", "keyboard"] as const) {
          await page.evaluate(
            (tab) => window.__dittoSimulator!.openSettingsTab(tab),
            tab
          )
          const content = page
            .locator(
              '.v2-studio-settings-layout[data-space="settings"] .v2-studio-settings-content'
            )
            .first()
          if (tab === "usage" && scenario.platform === "android") {
            await content.locator(".v2-usage-provider-disclosure").waitFor()
          } else if (tab === "usage") {
            await content
              .getByText("Ditto billing", { exact: true })
              .first()
              .waitFor()
          } else {
            await content
              .locator(
                tab === "general"
                  ? ".v2-profile-identity"
                  : ".v2-settings-shortcut-item"
              )
              .first()
              .waitFor()
          }
          const colors = await content.evaluate((element) => {
            const gutter = getComputedStyle(element, "::before").backgroundColor
            // These are page backdrops, not intentional input/card surfaces.
            // Checking only .settings-surface-panel missed Profile (no panel)
            // and the strip above Usage (outside its nested panel).
            const layers = [
              ...element.querySelectorAll<HTMLElement>(
                '.v2-account-surface, .v2-settings-surface, .main-surface-shell[data-main-surface="settings"], .main-surface-body, .settings-surface-panel'
              ),
            ]
              .filter((node) => node.getBoundingClientRect().height > 0)
              .map((node) => ({
                className: node.className,
                color: getComputedStyle(node).backgroundColor,
              }))
            return {
              gutter,
              layers,
              overflow:
                document.documentElement.scrollWidth > window.innerWidth,
            }
          })
          assert(
            colors.layers.length > 0,
            `${tab}: expected visible backdrop layers`
          )
          assert.equal(
            colors.overflow,
            false,
            `${tab}: horizontal page overflow`
          )
          for (const layer of colors.layers) {
            assert(
              layer.color === "rgba(0, 0, 0, 0)" ||
                layer.color === colors.gutter,
              `${scenario.platform} ${theme} ${tab}: ${layer.className} paints ${layer.color}, gutter paints ${colors.gutter}`
            )
          }
          if (process.env.SETTINGS_SCREENSHOT_DIR) {
            await page.screenshot({
              path: `${process.env.SETTINGS_SCREENSHOT_DIR}/${scenario.platform}-${scenario.width}-${theme}-${tab}.png`,
            })
          }
          console.log(
            `PASS ${scenario.engine.name()} ${scenario.platform} ${scenario.width}x${scenario.height} ${theme} ${tab}`
          )
        }
      } finally {
        await page.close()
      }
    }
  } finally {
    await browser.close()
  }
}
