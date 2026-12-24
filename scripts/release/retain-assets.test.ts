import { afterEach, beforeEach, expect, test } from "bun:test"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { RETAIN_HOURS, retainAssets } from "./retain-assets"

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "retain-assets-"))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const HOUR = 60 * 60 * 1000
const start = Date.parse("2026-12-01T00:00:00Z")
const at = (hours: number) => new Date(start + hours * HOUR)

/** Builds `name` with these assets and runs the deploy step on it. */
const deploy = (name: string, files: string[], hours: number) => {
  const build = join(root, name)
  mkdirSync(join(build, "assets"), { recursive: true })
  for (const file of files) writeFileSync(join(build, "assets", file), file)
  const result = retainAssets(build, join(root, "store"), at(hours))
  return { ...result, has: (f: string) => existsSync(join(build, "assets", f)) }
}

test("serves a retired chunk for the whole grace period, then drops it", () => {
  deploy("a", ["Settings-aaaaaaaa.js", "shared-ssssssss.css"], 0)
  // A quiet week: the chunk was live until this very deploy, so its grace
  // period starts now and not when it was first deployed.
  const b = deploy("b", ["Settings-bbbbbbbb.js", "shared-ssssssss.css"], 168)
  expect(b).toMatchObject({ current: 2, retained: 1, expired: 0 })
  expect(
    readFileSync(join(root, "b/assets/Settings-aaaaaaaa.js"), "utf8")
  ).toBe("Settings-aaaaaaaa.js")

  // Later releases do not restart the clock.
  const c = deploy("c", ["Settings-cccccccc.js"], 168 + RETAIN_HOURS - 1)
  expect(c.has("Settings-aaaaaaaa.js")).toBe(true)
  expect(c.has("Settings-bbbbbbbb.js")).toBe(true)
  const d = deploy("d", ["Settings-dddddddd.js"], 168 + RETAIN_HOURS + 1)
  expect(d.has("Settings-aaaaaaaa.js")).toBe(false)
  expect(d.has("Settings-bbbbbbbb.js")).toBe(true)
  expect(existsSync(join(root, "store/assets/Settings-aaaaaaaa.js"))).toBe(
    false
  )
})

test("a chunk that comes back is current again", () => {
  deploy("a", ["x-aaaaaaaa.js"], 0)
  deploy("b", ["y-bbbbbbbb.js"], 1)
  deploy("c", ["x-aaaaaaaa.js"], 40)
  const d = deploy("d", ["y-bbbbbbbb.js"], 80)
  expect(d.has("x-aaaaaaaa.js")).toBe(true)
})

test("keeps only hashed chunks and never paths from the index", () => {
  deploy("a", ["index-aaaaaaaa.js", "plain.js", "photo-aaaaaaaa.png"], 0)
  const index = join(root, "store/index.json")
  writeFileSync(
    index,
    JSON.stringify({
      ...JSON.parse(readFileSync(index, "utf8")),
      "../index-aaaaaaaa.js": null,
    })
  )
  const b = deploy("b", ["index-bbbbbbbb.js"], 1)
  expect(b.retained).toBe(1)
  expect(b.has("plain.js")).toBe(false)
  expect(b.has("photo-aaaaaaaa.png")).toBe(false)
})

test("a damaged store starts over instead of blocking the deploy", () => {
  deploy("a", ["x-aaaaaaaa.js"], 0)
  writeFileSync(join(root, "store/index.json"), "{")
  expect(deploy("b", ["y-bbbbbbbb.js"], 1)).toMatchObject({ retained: 0 })
  // Nothing will ever expire the file the lost index knew about.
  expect(existsSync(join(root, "store/assets/x-aaaaaaaa.js"))).toBe(false)
  expect(existsSync(join(root, "store/assets/y-bbbbbbbb.js"))).toBe(true)
})

test("refuses a build without chunks", () => {
  expect(() => deploy("a", ["plain.js"], 0)).toThrow("no chunks")
})

test("the live deploy retains chunks between the build and the upload", () => {
  const workflow = Bun.YAML.parse(
    readFileSync(
      join(
        import.meta.dir,
        "../../.github/workflows/firebase-hosting-merge.yml"
      ),
      "utf8"
    )
  ) as { jobs: { build_and_deploy: { steps: Record<string, unknown>[] } } }
  const steps = workflow.jobs.build_and_deploy.steps
  const find = (key: string, text: string) =>
    steps.findIndex((step) => String(step[key] ?? "").includes(text))
  const order = [
    find("run", "bun run build"),
    find("uses", "actions/cache/restore@"),
    find("run", "retain-assets.ts build .retained-assets"),
    find("uses", "action-hosting-deploy@"),
    // Saved last, so a failed deploy is never recorded as having been live.
    find("uses", "actions/cache/save@"),
  ]
  expect(order).not.toContain(-1)
  expect(order).toEqual([...order].sort((a, b) => a - b))
})
