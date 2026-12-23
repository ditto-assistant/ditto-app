import { execFile } from "node:child_process"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { beforeAll, expect, it } from "vitest"

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..")

let output: string

beforeAll(async () => {
  const { stdout, stderr } = await promisify(execFile)(
    "bun",
    ["run", "test:cli"],
    {
      cwd: packageRoot,
      env: { ...process.env, NO_COLOR: "1" },
      timeout: 240_000,
    }
  )
  output = `${stdout}\n${stderr}`
}, 250_000)

it("runs the video engine CLI tests in Bun", () => {
  expect(output).toMatch(/\b[1-9]\d* pass\b/)
})
