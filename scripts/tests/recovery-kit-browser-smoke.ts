import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import jsQR from "jsqr"
import { PDFDocument } from "pdf-lib"
import { chromium, type Download, type Page } from "playwright"
import { PNG } from "pngjs"

const simulatorURL = process.env.SIMULATOR_URL
if (
  !simulatorURL ||
  !["127.0.0.1", "localhost", "[::1]"].includes(new URL(simulatorURL).hostname)
)
  throw new Error(
    "Recovery smoke tests require a local simulator; never a real vault"
  )

async function bytes(download: Download) {
  const path = await download.path()
  if (!path || (await download.failure()))
    throw new Error("Recovery download failed")
  return readFileSync(path)
}

/** Real rendered boxes, never a zero-match or hidden-element pass. */
async function measureEncryptionPanel(page: Page) {
  return page.getByTestId("memory-encryption-settings").evaluate((panel) => {
    const bounds = panel.getBoundingClientRect()
    const controls = [
      ...panel.querySelectorAll("button, input, summary"),
    ].filter((el) => el.getClientRects().length > 0)
    const failures: string[] = []
    if (!bounds.width || !bounds.height || controls.length === 0)
      failures.push("missing rendered panel or controls")
    for (const control of controls) {
      const r = control.getBoundingClientRect()
      const label =
        control.textContent?.trim() ||
        control.getAttribute("aria-label") ||
        control.tagName
      if (r.width === 0 || r.height < 44) failures.push(`undersized: ${label}`)
      if (r.left < bounds.left || r.right > bounds.right + 1)
        failures.push(`overflow: ${label}`)
      if (control.tagName === "BUTTON") {
        const text = document.createRange()
        text.selectNodeContents(control)
        const t = text.getBoundingClientRect()
        if (t.left < r.left || t.right > r.right + 1)
          failures.push(`text overflow: ${label}`)
      }
    }
    if (bounds.left < 0 || bounds.right > innerWidth + 1)
      failures.push("panel overflow")
    return { controls: controls.length, failures }
  })
}

async function assertPanel(page: Page, state: string, width: number) {
  const measurement = await measureEncryptionPanel(page)
  assert.deepEqual(measurement.failures, [], `${state} at ${width}px`)
  console.log(
    `PASS encryption ${state} at ${width}px: ${measurement.controls} rendered controls, 0 layout failures`
  )
}

const browser = await chromium.launch({ headless: true })
try {
  for (const width of [375, 1440]) {
    const page = await browser.newPage({
      viewport: { width, height: 1000 },
      acceptDownloads: true,
    })
    const firstTimeURL = new URL(simulatorURL)
    firstTimeURL.pathname = "/"
    firstTimeURL.searchParams.set("scenario", "new-user")
    await page.goto(firstTimeURL.toString())
    // This fixture has already accepted Terms/AI consent. Whether the welcome
    // modal still offers optional setup depends on the onboarding flags, so
    // dismiss it when it opens; it carries no legal or vault acknowledgement.
    const welcome = page.getByTestId("welcome-modal")
    const welcomeShown = await welcome
      .waitFor({ state: "visible", timeout: 5000 })
      .then(
        () => true,
        () => false
      )
    if (welcomeShown) await page.getByTestId("welcome-continue").click()
    await welcome.waitFor({ state: "detached" })
    await page.waitForFunction(() => Boolean(window.__dittoSimulator))
    await page.evaluate(() =>
      window.__dittoSimulator!.openSettingsTab("security")
    )
    const panel = page.getByTestId("memory-encryption-settings")
    const protection = page.locator("details[data-space-protection]")
    if (!(await protection.evaluate((el: HTMLDetailsElement) => el.open)))
      await protection.locator(":scope > summary").click()
    await panel
      .getByRole("status")
      .filter({ hasText: /^Standard protection$/ })
      .waitFor()
    const encrypt = panel.getByRole("button", {
      name: "Add Space protection",
      exact: true,
    })
    await encrypt.waitFor()
    assert.equal(await panel.getByRole("button").count(), 1)
    assert.equal(await panel.getByRole("checkbox").count(), 0)
    assert.equal(
      await panel
        .locator("details")
        .evaluate((el: HTMLDetailsElement) => el.open),
      false
    )
    await assertPanel(page, "standard protection", width)
    // Negative control: the old 32px action must fail the actual geometry probe.
    const previousStyle = await encrypt.getAttribute("style")
    await encrypt.evaluate((el) =>
      el.style.setProperty("height", "32px", "important")
    )
    await encrypt.evaluate((el) =>
      el.style.setProperty("min-height", "32px", "important")
    )
    assert(
      (await measureEncryptionPanel(page)).failures.some((f) =>
        f.startsWith("undersized:")
      )
    )
    await encrypt.evaluate(
      (el, style) =>
        style === null
          ? el.removeAttribute("style")
          : el.setAttribute("style", style),
      previousStyle
    )
    await assertPanel(page, "restored negative control", width)
    // A fresh account creates its vault only after choosing Encrypt. Exercise
    // the actual first-time journey rather than the old automatic setup panel.
    await page
      .getByTestId("memory-encryption-settings")
      .getByRole("button", { name: "Add Space protection", exact: true })
      .click()
    await page
      .getByRole("heading", { name: "Create your passphrase", exact: true })
      .waitFor()
    await assertPanel(page, "create passphrase", width)
    await page
      .getByLabel("Choose a passphrase", { exact: true })
      .fill("Synthetic recovery smoke only")
    await page
      .getByLabel("Confirm passphrase", { exact: true })
      .fill("Synthetic recovery smoke only")
    await page.getByRole("button", { name: "Continue", exact: true }).click()
    const pdfButton = page.getByRole("button", {
      name: "Download recovery kit (PDF)",
      exact: true,
    })
    const pdfEvent = page.waitForEvent("download")
    await pdfButton.click()
    const pdf = await PDFDocument.load(await bytes(await pdfEvent))
    if (pdf.getPageCount() !== 1 || pdf.getTitle() !== "Ditto recovery kit")
      throw new Error("Recovery PDF must be a complete one-page kit")
    const pngEvent = page.waitForEvent("download")
    await page
      .getByRole("button", { name: "Save QR image", exact: true })
      .click()
    const png = PNG.sync.read(await bytes(await pngEvent))
    const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height)
    const displayedCode = await page
      .getByTestId("secrets-recovery-code")
      .innerText()
    if (decoded?.data !== displayedCode)
      throw new Error("Recovery QR does not match displayed code")
    if (
      !(await page
        .getByRole("button", { name: "Continue", exact: true })
        .isDisabled())
    )
      throw new Error("Downloading must not acknowledge safe storage")
    const fits = await pdfButton.evaluate((button) => {
      const r = button.getBoundingClientRect()
      const text = document.createRange()
      text.selectNodeContents(button)
      const textRect = text.getBoundingClientRect()
      return (
        r.height >= 44 &&
        r.left >= 0 &&
        r.right <= innerWidth &&
        textRect.left >= r.left &&
        textRect.right <= r.right
      )
    })
    if (!fits)
      throw new Error("Recovery download control must fit and be touch-sized")
    // Keep the one-time kit gated, then continue through the same full policy.
    await page.getByTestId("secrets-recovery-ack").check()
    await page.getByTestId("secrets-recovery-loss-ack").check()
    await page.getByRole("button", { name: "Continue", exact: true }).click()
    await panel.getByRole("status").filter({ hasText: "Encrypting…" }).waitFor()
    await assertPanel(page, "encrypting", width)
    assert.equal(await panel.getByRole("button").count(), 0)
    await panel
      .getByRole("status")
      .filter({ hasText: /^Extra protection on$/ })
      .waitFor({ timeout: 45_000 })
    await assertPanel(page, "encrypted", width)
    assert.equal(await panel.getByRole("button").count(), 0)
    console.log(
      `PASS recovery-kit browser downloads, QR round-trip and acknowledgements at ${width}px`
    )
    await page.close()
  }
} finally {
  await browser.close()
}
