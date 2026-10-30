import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createRequire } from "node:module"
import { expect, it } from "vitest"

it("writes through fstream into a previously absent directory", async () => {
  const require = createRequire(import.meta.url)
  const fstream = require("fstream")
  const dir = mkdtempSync(join(tmpdir(), "ditto-fstream-check-"))
  const destination = join(dir, "nested", "file.txt")
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("fstream directory creation did not finish")),
        2000
      )
      const writer = fstream.Writer({ path: destination, type: "File" })
      writer.on("error", (error: Error) => {
        clearTimeout(timer)
        reject(error)
      })
      writer.on("close", () => {
        clearTimeout(timer)
        resolve()
      })
      writer.end("Keep workbook bytes")
    })
    expect(readFileSync(destination, "utf8")).toBe("Keep workbook bytes")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
