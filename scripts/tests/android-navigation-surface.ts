#!/usr/bin/env bun
/** Requires an installed simulator APK on an explicitly selected disposable emulator.
 * ANDROID_SERIAL=emulator-5556 bun scripts/tests/android-navigation-surface.ts
 * Repeat with NAVIGATION_MODE=threebutton.
 * Checks native screenshot pixels; never sends a chat message.
 */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import { chromium } from "playwright"

const serial = process.env.ANDROID_SERIAL
assert(
  typeof serial === "string" && serial.startsWith("emulator-"),
  "Select a disposable emulator with ANDROID_SERIAL"
)
const adbPath =
  process.env.ADB ??
  `${process.env.HOME}/Library/Android/sdk/platform-tools/adb`
const adb = (...args: string[]) =>
  execFileSync(adbPath, ["-s", serial, ...args])
const output = "/tmp/ditto-navigation-surface-qa"
await mkdir(output, { recursive: true })
adb("shell", "settings", "put", "system", "accelerometer_rotation", "0")
adb("shell", "settings", "put", "system", "user_rotation", "0")
const mode = process.env.NAVIGATION_MODE ?? "gestural"
assert(
  ["gestural", "threebutton"].includes(mode),
  "Unsupported navigation mode"
)
adb(
  "shell",
  "cmd",
  "overlay",
  "enable-exclusive",
  "--category",
  `com.android.internal.systemui.navbar.${mode}`
)
// Changing navigation mode may recreate the WebView. Connect after it settles.
await Bun.sleep(1500)
adb("shell", "am", "start", "-n", "ai.omniaura.ditto/.MainActivity")
await Bun.sleep(1500)
const pid = adb("shell", "pidof", "ai.omniaura.ditto").toString().trim()
adb("forward", "tcp:9224", `localabstract:webview_devtools_remote_${pid}`)
const browser = await chromium.connectOverCDP("http://127.0.0.1:9224")
try {
  const page = browser.contexts()[0].pages()[0]
  page.setDefaultTimeout(15000)
  await page.waitForFunction(() => !!window.__dittoSimulator)
  const check = async (name: string, gesture: boolean) => {
    if (
      /mInputShown=true/.test(
        adb("shell", "dumpsys", "input_method").toString()
      )
    )
      adb("shell", "input", "keyevent", "4")
    await page.waitForTimeout(700)
    const screenshot = adb("exec-out", "screencap", "-p")
    await writeFile(`${output}/${name}.png`, screenshot)
    const colors = await page.evaluate(
      async ({ png, gesture }) => {
        const image = new Image()
        image.src = `data:image/png;base64,${png}`
        await image.decode()
        const canvas = document.createElement("canvas")
        canvas.width = image.width
        canvas.height = image.height
        const context = canvas.getContext("2d")!
        context.drawImage(image, 0, 0)
        const bottom = Math.round(innerHeight * devicePixelRatio)
        const x = Math.round(image.width * 0.4)
        const adjacent = Array.from(
          context.getImageData(x, bottom - 6, 1, 1).data
        )
        const navigation = Array.from(
          context.getImageData(x, bottom + 6, 1, 1).data
        )
        const theme = document.querySelector<HTMLMetaElement>(
          'meta[name="theme-color"]'
        )!.content
        context.fillStyle = theme
        context.fillRect(0, 0, 1, 1)
        const expected = gesture
          ? adjacent
          : Array.from(context.getImageData(0, 0, 1, 1).data)
        return { expected, navigation, reserved: image.height - bottom }
      },
      { png: screenshot.toString("base64"), gesture }
    )
    assert(
      colors.reserved > 0 && colors.reserved <= 150,
      `${name}: navigation area must remain reserved`
    )
    assert(
      colors.expected.every(
        (channel, i) => Math.abs(channel - colors.navigation[i]) <= 2
      ),
      `${name}: mismatched navigation pixels ${JSON.stringify(colors)}`
    )
    console.log(`${name}: PASS ${JSON.stringify(colors)}`)
  }
  const gesture = mode === "gestural"
  for (const theme of ["Signal light", "Signal dark"]) {
    await page.evaluate(() =>
      window.__dittoSimulator!.openSettingsTab("preferences")
    )
    await page
      .locator("details")
      .filter({ has: page.getByText("More themes", { exact: true }) })
      .evaluate((node) => {
        ;(node as HTMLDetailsElement).open = true
      })
    await page.getByRole("radio", { name: theme, exact: true }).click()
    await page.evaluate(() => window.__dittoSimulator!.openNewChat())
    await check(`${mode}-${theme}-chat`, gesture)
    await page
      .getByRole("button", { name: "Open app menu", exact: true })
      .click()
    await check(`${mode}-${theme}-sidebar`, gesture)
    await page.getByTestId("v2-sidebar-stage-dismiss").click({ force: true })
    await page.evaluate(() =>
      window.__dittoSimulator!.openSettingsTab("general")
    )
    await check(`${mode}-${theme}-profile`, gesture)
  }
} finally {
  await browser.close()
  adb("forward", "--remove", "tcp:9224")
}
