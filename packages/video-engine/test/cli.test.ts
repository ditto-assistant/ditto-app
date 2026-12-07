import { execFile } from "node:child_process"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { it } from "vitest"

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..")

it(
  "passes the video engine CLI suite in Bun",
  { timeout: 250_000 },
  async () => {
    await promisify(execFile)("bun", ["run", "test:cli"], {
      cwd: packageRoot,
      timeout: 240_000,
    })
  }
)
