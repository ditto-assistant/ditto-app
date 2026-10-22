#!/usr/bin/env bun
/** Real Appearance UI in iOS WebKit and Android/desktop Chromium. Run with the app simulator on port 3001.
 * Native CSS is enabled for mobile; this does not exercise the Capacitor bridge or hardware.
 */
import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { chromium, webkit } from "playwright"
import { openReadySimulator } from "./simulator-mobile-ready"

async function bounded<T>(
  label: string,
  promise: Promise<T>,
  timeout = 15_000
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${label} exceeded ${timeout}ms`)),
          timeout
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
let currentPhase = "start"
const phase = (value: string) => {
  currentPhase = value
  console.log(`[appearance] ${new Date().toISOString()} ${value}`)
}
const deadline = setTimeout(() => {
  console.error(`[appearance] 180s deadline exceeded at ${currentPhase}`)
  process.exit(1)
}, 180_000)
deadline.unref()

const baseURL = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001"
const output = process.env.APPEARANCE_QA_OUTPUT ?? "/tmp/ditto-appearance-qa"
await mkdir(output, { recursive: true })
for (const scenario of [
  { name: "ios", engine: webkit, width: 393, height: 852, touch: true },
  { name: "android", engine: chromium, width: 393, height: 852, touch: true },
  { name: "desktop", engine: chromium, width: 1440, height: 900, touch: false },
]) {
  phase(`${scenario.name}: launch browser`)
  const browser = await bounded(
    currentPhase,
    scenario.engine.launch({ headless: true }),
    30_000
  )
  try {
    for (const theme of ["signal-light", "dark"]) {
      phase(`${scenario.name}/${theme}: create page`)
      const page = await bounded(
        currentPhase,
        browser.newPage({
          viewport: { width: scenario.width, height: scenario.height },
          hasTouch: scenario.touch,
        })
      )
      page.setDefaultTimeout(15_000)
      const browserErrors: string[] = []
      page.on("pageerror", (error) =>
        browserErrors.push(error.stack ?? error.message)
      )
      page.on("console", (message) => {
        if (message.type() === "error") browserErrors.push(message.text())
      })
      page.on("requestfailed", (request) => {
        browserErrors.push(`${request.url()}: ${request.failure()?.errorText}`)
      })
      try {
        await page.addInitScript((theme) => {
          localStorage.setItem("ditto-ui-theme", theme)
        }, theme)
        phase(`${scenario.name}/${theme}: boot`)
        await bounded(currentPhase, openReadySimulator(page, baseURL), 45_000)
        phase(`${scenario.name}/${theme}: open preferences`)
        await page.evaluate((platform) => {
          if (platform !== "desktop")
            document.body.classList.add(
              "platform-native",
              `platform-${platform}`
            )
          window.__dittoSimulator!.openSettingsTab("preferences")
        }, scenario.name)
        await page.addStyleTag({
          content: "[data-solid-pulse] { display: none !important; }",
        })
        const slider = page.getByRole("slider", {
          name: "Text size",
          exact: true,
        })
        await slider.waitFor({ state: "attached" })
        phase(`${scenario.name}/${theme}: fonts ready`)
        await bounded(
          currentPhase,
          page.evaluate(() => document.fonts.ready)
        )
        phase(`${scenario.name}/${theme}: layout assertions`)
        if (scenario.touch) {
          for (const [width, gutter] of [
            [393, 20],
            [580, 23.2],
            [768, 28],
          ]) {
            await page.setViewportSize({ width, height: scenario.height })
            const geometry = await page.evaluate(() => {
              const scroll = document.querySelector<HTMLElement>(
                '.settings-surface-scroll[data-settings-tab="preferences"]'
              )!
              const copy = document
                .querySelector(".v2-personalization-intro")!
                .getBoundingClientRect()
              const box = scroll.getBoundingClientRect()
              return {
                rightInset: innerWidth - box.right,
                copyLeft: copy.left - box.left,
                copyRight: box.right - copy.right,
                overflow: scroll.scrollWidth - scroll.clientWidth,
              }
            })
            assert(
              // Tablet chrome retains a 4px outer shell inset.
              geometry.rightInset <= 4,
              `${scenario.name} ${width}px scrollbar is inset ${geometry.rightInset}px from the screen edge`
            )
            assert(
              Math.abs(geometry.copyLeft - gutter) <= 1 &&
                Math.abs(geometry.copyRight - gutter) <= 1,
              `Content gutters changed: ${JSON.stringify(geometry)}`
            )
            assert(
              geometry.overflow <= 1,
              "Settings must not scroll horizontally"
            )
          }
          await page.setViewportSize({
            width: scenario.width,
            height: scenario.height,
          })
        }
        const gap = await page.evaluate(() => {
          const intro = document.querySelector(".v2-personalization-intro")!
          const copy = intro.querySelector("div > p")!.getBoundingClientRect()
          const separator = intro.nextElementSibling!.getBoundingClientRect()
          return separator.top - copy.bottom
        })
        assert(gap <= 20, `Intro gap must be compact, got ${gap}px`)
        await page.screenshot({
          path: `${output}/${scenario.name}-${theme}-intro.png`,
        })
        phase(`${scenario.name}/${theme}: motion control`)
        const motion = page.getByRole("switch", { name: "Interface motion" })
        await motion.scrollIntoViewIfNeeded()
        for (const checked of [true, false]) {
          assert.equal(
            await motion.getAttribute("aria-checked"),
            String(checked)
          )
          const shape = await motion.evaluate((node) => {
            const rect = node.getBoundingClientRect()
            const track = getComputedStyle(node, "::before")
            return {
              width: parseFloat(track.width),
              height: parseFloat(track.height),
              radius: parseFloat(track.borderRadius),
              hitHeight: rect.height,
              background: getComputedStyle(node).backgroundColor,
            }
          })
          assert(
            shape.width > shape.height * 1.5,
            `Switch track must be oval: ${JSON.stringify(shape)}`
          )
          assert(shape.radius >= shape.height / 2 && shape.hitHeight >= 44)
          assert.equal(
            shape.background,
            "rgba(0, 0, 0, 0)",
            "Only the oval track is painted"
          )
          await page.screenshot({
            path: `${output}/${scenario.name}-${theme}-motion-${checked}.png`,
          })
          await motion.click()
        }
        phase(`${scenario.name}/${theme}: slider gesture`)
        await slider.scrollIntoViewIfNeeded()
        await page.waitForTimeout(250)
        const original = (await slider.boundingBox())!
        const centerY = original.y + original.height / 2
        // Grab the 100% thumb, then sweep both extremes using real range input.
        await page.mouse.move(
          original.x + 12 + (original.width - 24) * (0.15 / 1.15),
          centerY
        )
        await page.mouse.down()
        let maxDrift = 0
        for (const fraction of [0.35, 0.6, 0.9, 1, 0.7, 0.25, 0, 0.15 / 1.15]) {
          phase(`${scenario.name}/${theme}: slider fraction ${fraction}`)
          await page.mouse.move(
            original.x + 12 + (original.width - 24) * fraction,
            centerY
          )
          await page.waitForTimeout(80)
          // The control restores its anchor in rAF. Sample after that callback
          // in the same rendering frame, rather than between style/layout and
          // the next paint on a loaded runner. Keep the two-pixel limit.
          const current = await bounded(
            currentPhase,
            slider.evaluate(
              (element) =>
                new Promise<{
                  x: number
                  y: number
                  width: number
                  height: number
                }>((resolve) => {
                  requestAnimationFrame(() => {
                    requestAnimationFrame(() => {
                      const { x, y, width, height } =
                        element.getBoundingClientRect()
                      resolve({ x, y, width, height })
                    })
                  })
                })
            ),
            5_000
          )
          const drift = Math.abs(current.y + current.height / 2 - centerY)
          maxDrift = Math.max(maxDrift, drift)
          assert(drift <= 2, `Range moved vertically during drag: ${drift}px`)
          assert(
            Math.abs(current.x - original.x) <= 2,
            "Range moved horizontally during drag"
          )
          assert(
            Math.abs(current.width - original.width) <= 2,
            "Range width changed during drag"
          )
          if (fraction === 1) {
            assert.equal(await slider.inputValue(), "2", "Drag must reach 200%")
            assert.equal(
              await page.locator("html").evaluate((n) => n.style.fontSize),
              "200%",
              "Font size previews during drag"
            )
            await page.screenshot({
              path: `${output}/${scenario.name}-${theme}-200-percent.png`,
            })
          }
          if (fraction === 0) assert.equal(await slider.inputValue(), "0.85")
        }
        // Release outside the range to verify the gesture cleans up.
        await page.mouse.move(original.x - 20, centerY + 60)
        await page.mouse.up()
        await page.waitForTimeout(600)
        assert(
          Math.abs((await slider.boundingBox())!.y - original.y) <= 2,
          "Release must retain the anchor"
        )
        // Keyboard has no pointerdown; it must still preserve the viewport anchor.
        phase(`${scenario.name}/${theme}: slider keyboard`)
        await slider.focus()
        for (const key of ["End", "Home", "ArrowRight"]) {
          const before = (await slider.boundingBox())!
          await slider.press(key)
          assert.deepEqual(
            await slider.evaluate((node) => [
              node.style.width,
              node.style.maxWidth,
              node.style.translate,
            ]),
            ["", "", ""],
            `${key} must not freeze pointer-only horizontal geometry`
          )
          await page.waitForTimeout(600)
          assert(
            Math.abs((await slider.boundingBox())!.y - before.y) <= 2,
            `${key} moved the range`
          )
        }
        assert.equal(await slider.inputValue(), "0.9")
        await page.screenshot({
          path: `${output}/${scenario.name}-${theme}-slider.png`,
        })
        assert.equal(
          await slider.evaluate((n) => n.style.width),
          "",
          "Gesture geometry is released"
        )
        assert.equal(
          await page
            .locator(
              '.settings-surface-scroll[data-settings-tab="preferences"]'
            )
            .evaluate((n) => n.style.overflowAnchor),
          "",
          "Browser anchoring is restored"
        )
        phase(`${scenario.name}/${theme}: presets`)
        const presets = page.getByRole("radiogroup", {
          name: "Global font size",
        })
        await presets.scrollIntoViewIfNeeded()
        let maxPresetDrift = 0
        for (const [name, value] of [
          ["Large", "1.15"],
          ["Small", "0.9"],
          ["Medium", "1"],
          ["Large", "1.15"],
        ]) {
          const before = (await presets.boundingBox())!
          const option = presets.getByRole("radio", { name, exact: true })
          if (scenario.touch) await option.tap()
          else await option.click()
          await page.waitForTimeout(600)
          const after = (await presets.boundingBox())!
          const drift = Math.abs(
            after.y + after.height / 2 - before.y - before.height / 2
          )
          maxPresetDrift = Math.max(maxPresetDrift, drift)
          assert(
            drift <= 2,
            `${scenario.name} ${name} preset moved by ${drift}px`
          )
          assert.equal(await slider.inputValue(), value)
          assert.equal(await option.getAttribute("aria-checked"), "true")
        }
        const beforeKeys = (await presets.boundingBox())!
        await presets
          .getByRole("radio", { name: "Large", exact: true })
          .press("Home")
        await page.waitForTimeout(600)
        const afterKeys = (await presets.boundingBox())!
        assert(
          Math.abs(
            afterKeys.y +
              afterKeys.height / 2 -
              beforeKeys.y -
              beforeKeys.height / 2
          ) <= 2,
          "Keyboard preset selection moved the control"
        )
        assert.equal(await slider.inputValue(), "0.9")
        await page.screenshot({
          path: `${output}/${scenario.name}-${theme}-presets.png`,
        })
        console.log(
          `${scenario.name} ${theme}: presets PASS; max drift ${maxPresetDrift.toFixed(2)}px`
        )
        console.log(
          `${scenario.name} ${theme}: spacing, switch states, 85–200% drag, keyboard, release PASS; max drift ${maxDrift.toFixed(2)}px`
        )
      } catch (error) {
        console.error(`[appearance] failed at ${currentPhase}:`, error)
        const prefix = `${output}/${scenario.name}-${theme}-failure`
        await bounded(
          "failure evidence",
          Promise.allSettled([
            page.screenshot({ path: `${prefix}.png` }),
            page.content().then((html) => writeFile(`${prefix}.html`, html)),
            page
              .evaluate(() => ({
                url: location.href,
                bodyClass: document.body.className,
                visibilityState: document.visibilityState,
                hasFocus: document.hasFocus(),
                fontsStatus: document.fonts.status,
                mainContent: !!document.querySelector("#main-content"),
                sliders: Array.from(
                  document.querySelectorAll('input[type="range"]')
                ).map((node) => ({
                  label: node.getAttribute("aria-label"),
                  hiddenAncestor: node
                    .closest('[aria-hidden="true"], [inert]')
                    ?.outerHTML.slice(0, 500),
                })),
                dialogs: Array.from(
                  document.querySelectorAll('[role="dialog"]')
                ).map((node) => node.textContent?.slice(0, 1000)),
              }))
              .then((state) =>
                writeFile(
                  `${prefix}.json`,
                  JSON.stringify(
                    { ...state, phase: currentPhase, browserErrors },
                    null,
                    2
                  )
                )
              ),
          ]),
          10_000
        ).catch((captureError) => console.error(captureError))
        console.error(
          `${scenario.name}/${theme}: failure evidence at ${prefix}\n${browserErrors.join("\n")}`
        )
        throw error
      } finally {
        phase(`${scenario.name}/${theme}: close page`)
        await bounded(currentPhase, page.close(), 5_000)
      }
    }
  } finally {
    phase(`${scenario.name}: close browser`)
    await bounded(currentPhase, browser.close(), 5_000)
  }
}

clearTimeout(deadline)
