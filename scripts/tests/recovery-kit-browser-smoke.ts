import { readFileSync } from "node:fs"
import jsQR from "jsqr"
import { PDFDocument } from "pdf-lib"
import { chromium, type Download } from "playwright"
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

const browser = await chromium.launch({ headless: true })
try {
  for (const width of [375, 1440]) {
    const page = await browser.newPage({
      viewport: { width, height: 1000 },
      acceptDownloads: true,
    })
    await page.goto(simulatorURL)
    await page.waitForFunction(() => Boolean(window.__dittoSimulator))
    // The simulator seeds a vault; these flows start from none.
    await page.evaluate(() =>
      window.__dittoSimulator!.resetSecretsVault("empty")
    )
    await page.evaluate(() =>
      window.__dittoSimulator!.openSettingsTab("groups")
    )
    await page
      .getByLabel("Choose a passphrase", { exact: true })
      .fill("Synthetic recovery smoke only")
    await page
      .getByLabel("Confirm passphrase", { exact: true })
      .fill("Synthetic recovery smoke only")
    await page
      .getByRole("button", { name: "Create vault", exact: true })
      .click()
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
    console.log(
      `PASS recovery-kit browser downloads, QR round-trip and acknowledgements at ${width}px`
    )
    await page.close()
  }

  // Replacing a lost or leaked kit (Settings > Secrets > Recovery kit): a
  // wrong passphrase is refused in place, the right one shows a NEW code whose
  // QR round-trips, and the dialog cannot be dismissed until both
  // acknowledgements are ticked.
  for (const width of [375, 1440]) {
    const page = await browser.newPage({
      viewport: { width, height: 1000 },
      acceptDownloads: true,
    })
    await page.goto(simulatorURL)
    await page.waitForFunction(() => Boolean(window.__dittoSimulator))
    // The simulator seeds a vault; these flows start from none.
    await page.evaluate(() =>
      window.__dittoSimulator!.resetSecretsVault("empty")
    )
    await page.evaluate(() =>
      window.__dittoSimulator!.openSettingsTab("secrets")
    )
    const passphrase = "Synthetic recovery smoke only"
    await page
      .getByLabel("Choose a passphrase", { exact: true })
      .fill(passphrase)
    await page
      .getByLabel("Confirm passphrase", { exact: true })
      .fill(passphrase)
    await page
      .getByRole("button", { name: "Create vault", exact: true })
      .click()
    const setupCode = await page
      .getByTestId("secrets-recovery-code")
      .innerText()
    await page.getByTestId("secrets-recovery-ack").check()
    await page.getByTestId("secrets-recovery-loss-ack").check()
    await page.getByRole("button", { name: "Continue", exact: true }).click()

    await page.getByRole("button", { name: "Replace", exact: true }).click()
    const dialog = page.getByRole("dialog")
    await dialog
      .getByLabel("Current passphrase", { exact: true })
      .fill("not the passphrase at all")
    await dialog
      .getByRole("button", { name: "Get a new recovery kit", exact: true })
      .click()
    await page
      .getByText("That isn't your current passphrase", { exact: false })
      .first()
      .waitFor()
    if ((await dialog.getByTestId("secrets-recovery-code").count()) !== 0)
      throw new Error("A wrong passphrase must not issue a recovery kit")
    if ((await dialog.getByTestId("forgot-passphrase-link").count()) !== 1)
      throw new Error("The kit dialog must offer the forgot-passphrase route")

    await dialog
      .getByLabel("Current passphrase", { exact: true })
      .fill(passphrase)
    await dialog
      .getByRole("button", { name: "Get a new recovery kit", exact: true })
      .click()
    const codeEl = dialog.getByTestId("secrets-recovery-code")
    await codeEl.waitFor()
    const newCode = await codeEl.innerText()
    if (!newCode.startsWith("ditto_rec_") || newCode === setupCode)
      throw new Error("Replacing the kit must show a new code")

    const pngEvent = page.waitForEvent("download")
    await dialog
      .getByRole("button", { name: "Save QR image", exact: true })
      .click()
    const png = PNG.sync.read(await bytes(await pngEvent))
    const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height)
    if (decoded?.data !== newCode)
      throw new Error("Replacement QR does not match the displayed code")

    // The old kit is already dead here: nothing but "Continue" may close it.
    await page.keyboard.press("Escape")
    await page.mouse.click(2, 2)
    if (!(await codeEl.isVisible()))
      throw new Error("The replacement code was dismissed before it was saved")
    const done = dialog.getByRole("button", { name: "Continue", exact: true })
    if (!(await done.isDisabled()))
      throw new Error("Continue must wait for both acknowledgements")
    await dialog.getByTestId("secrets-recovery-ack").check()
    await dialog.getByTestId("secrets-recovery-loss-ack").check()
    await done.click()
    await dialog.waitFor({ state: "detached" })
    console.log(
      `PASS recovery-kit replacement: refusal, new code, QR round-trip and dismissal guard at ${width}px`
    )
    await page.close()
  }
} finally {
  await browser.close()
}
