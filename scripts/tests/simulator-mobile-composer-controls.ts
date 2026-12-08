/** Actual mobile composer controls, stable drafts and model/recall handoffs.
 * SIMULATOR_URL=http://127.0.0.1:3031 bun scripts/tests/simulator-mobile-composer-controls.ts
 * COMPOSER_BEFORE_URL optionally captures the unchanged app for comparison.
 */
import { chromium } from "playwright"
import { mkdir } from "node:fs/promises"
import { resolve } from "node:path"

const output = resolve(
  process.env.COMPOSER_QA_OUTPUT ?? "artifacts/compact-composer"
)
await mkdir(output, { recursive: true })
const browser = await chromium.launch({
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
  ],
})
const cases = [
  { width: 320, theme: "dark" },
  { width: 390, theme: "dark" },
  { width: 390, theme: "light" },
  { width: 768, theme: "dark" },
  { width: 1440, theme: "dark" },
] as const
const results = []
try {
  for (const item of cases) {
    console.log(`Checking ${item.width}px ${item.theme}`)
    const page = await browser.newPage({
      viewport: { width: item.width, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: item.width < 1024,
      colorScheme: item.theme,
    })
    page.setDefaultTimeout(12_000)
    await page.addInitScript((theme) => {
      localStorage.setItem("ditto-appearance", JSON.stringify({ theme }))
    }, item.theme)
    await page.goto(process.env.SIMULATOR_URL ?? "http://127.0.0.1:3031")
    await page.waitForFunction(() => !!window.__dittoSimulator)
    await page.evaluate(() =>
      window.__dittoSimulator!.openThread("sim-agent-research-main")
    )
    const field = page.getByTestId("chat-composer-textarea")
    await field.waitFor({ state: "visible" })
    await page.waitForFunction(
      () => !!document.querySelector(".composer-model-chip")
    )
    const frame = page.locator(".composer-frame")
    const main = await page.locator("#main-content").elementHandle()
    const originalField = await field.elementHandle()
    const textareaHeight = (await field.boundingBox())!.height
    if (item.width < 1024) {
      const mic = page.getByRole("button", {
        name: "Dictate message",
        exact: true,
      })
      const originalMic = await mic.elementHandle()
      const model = page.locator(".composer-model-chip")
      const plus = page.getByRole("button", {
        name: "Add context or action",
        exact: true,
      })
      const live = page.getByRole("button", {
        name: "Start live mode",
        exact: true,
      })
      await live.waitFor({ state: "visible" })
      const controls = await frame.locator("button:visible").all()
      if (controls.length !== 4)
        throw Error(
          `Expected four compact pill controls (+, model, mic, live); got ${controls.length}`
        )
      for (const control of controls) {
        const box = await control.boundingBox()
        if (!box || box.width < 44 || box.height < 44)
          throw Error("Undersized touch target")
      }
      await main!.evaluate((node) => {
        node.setAttribute("data-test-removals", "0")
        new MutationObserver((records) => {
          for (const record of records)
            for (const removed of record.removedNodes) {
              if (
                removed === node ||
                (removed instanceof Element && removed.contains(node))
              ) {
                node.setAttribute(
                  "data-test-removals",
                  String(Number(node.getAttribute("data-test-removals")) + 1)
                )
              }
            }
        }).observe(document.body, { subtree: true, childList: true })
      })
      if (item.width === 390) {
        await page.screenshot({ path: `${output}/after-${item.theme}.png` })
        await page.screenshot({
          path: `${output}/after-${item.theme}-detail.png`,
          clip: { x: 0, y: 670, width: 390, height: 174 },
        })
      }
      await field.fill("Help me plan today")
      await page
        .getByRole("button", { name: "Send message", exact: true })
        .waitFor({ state: "visible" })
      if (await live.isVisible()) throw Error("Live stayed visible beside Send")
      if (
        !(await mic.evaluate(
          (node, original) => node === original,
          originalMic
        ))
      )
        throw Error("Mic remounted while typing")
      if (item.width === 390)
        await page.screenshot({
          path: `${output}/typing-${item.theme}-detail.png`,
          clip: { x: 0, y: 670, width: 390, height: 174 },
        })
      await plus.tap()
      const controlsMenuItem = page.getByTestId("composer-attach-controls-item")
      await controlsMenuItem.waitFor({ state: "visible" })
      const modelMenuItem = page.getByTestId("composer-attach-model-item")
      await modelMenuItem.waitFor({ state: "visible" })
      await modelMenuItem.tap()
      // The model item opens the full picker directly on a phone.
      await page
        .locator('#v2-composer-model-picker[data-active="true"]')
        .waitFor({ state: "visible" })
      await page.keyboard.press("Escape")
      if ((await field.inputValue()) !== "Help me plan today")
        throw Error("Model picker lost the draft")
      await plus.tap()
      await controlsMenuItem.waitFor({ state: "visible" })
      await controlsMenuItem.tap()
      const controlsSheet = page.locator(
        '#v2-composer-controls-sheet[data-active="true"]'
      )
      await controlsSheet.waitFor({ state: "visible" })
      await page
        .getByTestId("composer-sheet-agent-memory-link")
        .waitFor({ state: "visible" })
      await page.keyboard.press("Escape")
      // Closing the sheet hands focus back to the draft cleanly.
      await controlsSheet.waitFor({ state: "hidden" })
      await page.waitForFunction(
        () =>
          document.activeElement ===
          document.querySelector(
            'textarea[data-testid="chat-composer-textarea"]'
          )
      )
      await field.fill("First line\nSecond line\nThird line")
      await page.waitForFunction(
        (initial) =>
          document
            .querySelector('textarea[data-testid="chat-composer-textarea"]')!
            .getBoundingClientRect().height > initial,
        textareaHeight
      )
      if (!(await mic.isVisible()) || !(await model.isVisible()))
        throw Error("Multiline draft hid controls")
      await field.fill("")
      await live.waitFor({ state: "visible" })
      if (
        await page
          .getByRole("button", { name: "Send message", exact: true })
          .isVisible()
      )
        throw Error("Send stayed visible after clearing")
      if (
        !(await field.evaluate(
          (node, original) => node === original,
          originalField
        ))
      )
        throw Error("Textarea remounted")
      if (
        !(await main!.evaluate(
          (node) =>
            node.isConnected && node.getAttribute("data-test-removals") === "0"
        ))
      )
        throw Error("Main content remounted")
      if (item.width === 320 || (item.width === 390 && item.theme === "dark")) {
        await page.evaluate(() => {
          window.__dittoSimulatorStreamConfig = { paragraphs: 12, chunkMs: 90 }
          window.__dittoSimulator!.setEndpointOverride("/prompt/stop", {
            status: 204,
            method: "POST",
          })
        })
        await field.fill("Composer controls smoke test")
        await page
          .getByRole("button", { name: "Send message", exact: true })
          .click()
        const stop = page.getByRole("button", {
          name: "Stop generation",
          exact: true,
        })
        await stop.waitFor({ state: "visible" })
        if (await page.getByTestId("composer-interrupt-cue").count())
          throw Error("Busy empty composer showed removed Interrupt cue")
        await field.fill("Keep this follow-up draft")
        const send = page.getByRole("button", {
          name: "Send message",
          exact: true,
        })
        await send.waitFor({ state: "visible" })
        if (await stop.isVisible())
          throw Error("Stop stayed visible beside a non-empty draft")
        if ((await send.innerText()).trim().length > 0)
          throw Error("Busy Send button rendered text label instead of icon")
        await frame.evaluate((el) =>
          Promise.all(
            el
              .getAnimations({ subtree: true })
              .filter((animation) =>
                Number.isFinite(
                  animation.effect?.getComputedTiming().endTime ?? Infinity
                )
              )
              .map((animation) => animation.finished.catch(() => {}))
          )
        )
        for (const control of [
          plus,
          send,
          mic,
          ...((await model.isVisible()) ? [model] : []),
        ]) {
          const box = await control.boundingBox()
          if (
            !box ||
            box.width < 43.99 ||
            box.height < 43.99 ||
            box.x + box.width > item.width + 1
          )
            throw Error(
              `Busy controls overflow or lose their touch target (${JSON.stringify(box)})`
            )
        }
        await field.fill("")
        await stop.waitFor({ state: "visible" })
        if (await send.isVisible())
          throw Error("Send stayed visible after clearing busy draft")
        await stop.click()
        await stop.waitFor({ state: "hidden" })
      }
      results.push({
        ...item,
        controls: 3,
        liveSendTransition: true,
        stableMicAndDraft: true,
        modelAndRecall: true,
        multiline: true,
      })
    } else {
      if (await frame.getAttribute("data-compact-mobile"))
        throw Error("Desktop set data-compact-mobile")
      if (
        !(await page
          .getByRole("button", { name: "Dictate message", exact: true })
          .isVisible())
      )
        throw Error("Dedicated inline mic missing on desktop")
      results.push({ ...item, desktopAdaptive: true })
    }
    await page.close()
  }
  if (process.env.COMPOSER_BEFORE_URL) {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    })
    await page.goto(process.env.COMPOSER_BEFORE_URL)
    await page.waitForFunction(() => !!window.__dittoSimulator)
    await page.evaluate(() =>
      window.__dittoSimulator!.openThread("sim-agent-research-main")
    )
    await page
      .getByTestId("chat-composer-textarea")
      .waitFor({ state: "visible" })
    await page.screenshot({ path: `${output}/before.png` })
    await page.screenshot({
      path: `${output}/before-detail.png`,
      clip: { x: 0, y: 670, width: 390, height: 174 },
    })
    await page.close()
  }
  console.log(JSON.stringify({ status: "PASS", results }, null, 2))
} finally {
  await browser.close()
}
