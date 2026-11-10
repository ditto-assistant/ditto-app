import { mkdir, readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import {
  type RecoveryKitAssets,
  recoveryKitDesigns,
} from "../src/lib/recoveryKitDesign"
import { recoveryPdf, recoveryQr } from "../src/lib/vaultRecoveryKit"

// Public synthetic fixture only. Never accept a real secret on the command line.
const code = `ditto_rec_${"0123456789abcdef".repeat(4)}`
const requestedDesign = process.argv[3]
if (
  requestedDesign &&
  !recoveryKitDesigns.some((design) => design === requestedDesign)
)
  throw new Error(
    `Unknown recovery-kit design. Valid designs: ${recoveryKitDesigns.join(", ")}`
  )
const assets: RecoveryKitAssets = {
  regular: await readFile(
    new URL(
      "../public/assets/brand-kit/fonts/print/DittoDisplay31-Regular.ttf",
      import.meta.url
    )
  ),
  medium: await readFile(
    new URL(
      "../public/assets/brand-kit/fonts/print/DittoDisplay31-Medium.ttf",
      import.meta.url
    )
  ),
  bold: await readFile(
    new URL(
      "../public/assets/brand-kit/fonts/print/DittoDisplay31-Bold.ttf",
      import.meta.url
    )
  ),
}
const output = resolve(process.argv[2] ?? "docs/design/recovery-kit/output/pdf")
await mkdir(output, { recursive: true })
const qr = await recoveryQr(code)
for (const design of recoveryKitDesigns) {
  if (requestedDesign && requestedDesign !== design) continue
  const bytes = await recoveryPdf(code, qr, { design, demo: true, assets })
  const filename = resolve(output, `ditto-recovery-kit-${design}.pdf`)
  await writeFile(filename, bytes)
  console.log(`${design}: ${bytes.length} bytes -> ${filename}`)
}
