import { brotliDecompressSync } from "node:zlib"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import { createRequire } from "node:module"
import { arch, platform } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

// Bundle the official Grok Build CLI next to the channel sidecars when its npm
// package (@xai-official/grok, as in the source desktop build) or an explicit
// DITTO_GROK_BINARY is present. ditto-app does not depend on that package yet:
// shipping xAI's binary is part of the DITTO-1273 distribution review, so an
// ordinary build skips this and Grok falls back to an installed CLI.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const grokBinaryName = platform() === "win32" ? "grok.exe" : "grok"
const output = join(root, "desktop/runtime/native/bin", grokBinaryName)
const require = createRequire(join(root, "package.json"))
let binary = process.env.DITTO_GROK_BINARY
if (!binary) {
  try {
    const grokRoot = dirname(require.resolve("@xai-official/grok/package.json"))
    const vendor = dirname(
      require.resolve(
        `@xai-official/grok-${platform()}-${arch()}/package.json`,
        {
          paths: [grokRoot],
        }
      )
    )
    binary = join(vendor, "bin", grokBinaryName)
  } catch {
    console.log(
      "Grok CLI package is not installed; skipping the bundled Grok binary."
    )
    process.exit(0)
  }
}
const data = existsSync(binary)
  ? readFileSync(binary)
  : brotliDecompressSync(readFileSync(`${binary}.br`))
mkdirSync(dirname(output), { recursive: true })
writeFileSync(output, data, { mode: 0o755 })
if (platform() !== "win32") chmodSync(output, 0o755)
console.log("Official Grok Build CLI bundled.")
