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
    const firstTimeURL = new URL(simulatorURL)
    firstTimeURL.pathname = "/"
    firstTimeURL.searchParams.set("scenario", "new-user")
    await page.goto(firstTimeURL.toString())
    // This fixture has already accepted Terms/AI consent. Skip only its
    // optional onboarding questions, not any legal or vault acknowledgement.
    await page.getByTestId("onboarding-skip-setup").click()
    await page.waitForFunction(() => Boolean(window.__dittoSimulator))
    await page.evaluate(() =>
      window.__dittoSimulator!.openSettingsTab("groups")
    )
    // A fresh account creates its vault only after choosing Encrypt. Exercise
    // the actual first-time journey rather than the old automatic setup panel.
    await page
      .getByTestId("memory-encryption-settings")
      .getByRole("button", { name: "Encrypt", exact: true })
      .click()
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
} finally {
  await browser.close()
}
