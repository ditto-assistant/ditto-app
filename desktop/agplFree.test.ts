import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"

// DITTO-1606: the desktop app carries no AGPL code. Google Messages' only
// protocol implementation (mautrix libgm, wrapped by google-messages-bridge)
// is AGPL-3.0, so nothing in the desktop build may build, package or call it.
const root = join(__dirname, "..")
const self = "desktop/agplFree.test.ts"
const markers = [
  "google-messages-bridge",
  "mautrix-gmessages",
  "libgm",
  "googlemessages-local",
  "googleMessagesSignIn",
]
const skip = new Set(["node_modules", "dist", "out", "native", ".tmp"])

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (skip.has(name)) return []
    const full = join(dir, name)
    return statSync(full).isDirectory() ? files(full) : [full]
  })
}

describe("desktop build stays free of the AGPL Google Messages bridge", () => {
  it("never references the bridge or libgm in desktop sources and packaging", () => {
    const scanned = [
      ...files(join(root, "desktop")),
      ...files(join(root, "scripts/desktop")),
      join(root, "package.json"),
      join(root, "electron-builder.yml"),
      join(root, "electron.vite.config.ts"),
    ]
      .map((file) => relative(root, file))
      // Markdown here is provenance (DEPENDENCIES.md names what was removed).
      .filter((file) => file !== self && !file.endsWith(".md"))
    const hits = scanned.flatMap((file) => {
      const text = readFileSync(join(root, file), "utf8")
      return markers.filter((m) => text.includes(m)).map((m) => `${file}: ${m}`)
    })
    // A scan that read nothing would pass vacuously.
    expect(scanned.length).toBeGreaterThan(100)
    expect(hits).toEqual([])
  })
})
