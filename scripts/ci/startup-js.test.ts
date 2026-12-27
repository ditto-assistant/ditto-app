import { afterEach, describe, expect, test } from "bun:test"
import { randomBytes } from "node:crypto"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { measureStartupJs, STARTUP_JS_LIMIT } from "./startup-js"

const dirs: string[] = []
function build(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "startup-js-"))
  dirs.push(dir)
  mkdirSync(join(dir, "assets"))
  for (const [name, source] of Object.entries(files))
    writeFileSync(join(dir, name), source)
  return dir
}
const html =
  '<script>theme()</script><script type="module" crossorigin src="/assets/index-a.js"></script>'
const check = (dir: string) =>
  Bun.spawnSync(["bun", join(import.meta.dir, "startup-js.ts"), dir])

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true })
})

describe("startup JavaScript", () => {
  test("counts static imports once and leaves dynamic ones out", () => {
    const dir = build({
      "index.html": html,
      "assets/index-a.js":
        'import{a}from"./shared-b.js";a(()=>import("./app-shell-c.js"));',
      "assets/app-shell-c.js":
        'import"./side-d.js";export{a}from"./shared-b.js";import("./later-e.js");',
      "assets/shared-b.js": "export const a=(f)=>f();",
      "assets/side-d.js": 'import"./shared-b.js";',
      "assets/later-e.js": "export default 1;",
    })
    expect(
      measureStartupJs(dir)
        .map(({ file }) => file)
        .sort()
    ).toEqual([
      "assets/app-shell-c.js",
      "assets/index-a.js",
      "assets/shared-b.js",
      "assets/side-d.js",
    ])
    expect(check(dir).exitCode).toBe(0)
  })

  test("fails over the limit", () => {
    const dir = build({
      "index.html": html,
      "assets/index-a.js": "start();",
      // Random text does not compress below its information content.
      "assets/app-shell-c.js": `x="${randomBytes(STARTUP_JS_LIMIT).toString("base64")}";`,
    })
    const result = check(dir)
    expect(result.exitCode).toBe(1)
    expect(result.stderr.toString()).toContain("Over the limit by")
  })

  test("refuses a build it cannot recognize", () => {
    const dir = build({
      "index.html": html,
      "assets/index-a.js": "start();",
    })
    expect(() => measureStartupJs(dir)).toThrow("app-shell")
  })
})
