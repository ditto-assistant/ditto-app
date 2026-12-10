import { describe, expect, it } from "vitest"
import { selectUpdateRelease } from "./updateRelease"

function release(v = "3.30.0") {
  const tag = `desktop-v${v}-abcdef123`
  const base = `https://github.com/ditto-assistant/ditto-desktop-releases/releases/download/${tag}`
  return {
    draft: false,
    prerelease: false,
    published_at: "2026-11-03T00:00:00Z",
    tag_name: tag,
    assets: [`Ditto-${v}-mac-arm64.zip`, "latest-mac.yml"].map((name) => ({
      name,
      state: "uploaded",
      browser_download_url: `${base}/${name}`,
    })),
  }
}

function winRelease(v = "3.30.0") {
  const tag = `desktop-v${v}-abcdef123`
  const base = `https://github.com/ditto-assistant/ditto-desktop-releases/releases/download/${tag}`
  return {
    draft: false,
    prerelease: false,
    published_at: "2026-11-03T00:00:00Z",
    tag_name: tag,
    assets: [`Ditto-${v}-win-x64.exe`, "latest.yml"].map((name) => ({
      name,
      state: "uploaded",
      browser_download_url: `${base}/${name}`,
    })),
  }
}

describe("desktop update release selection", () => {
  it("selects a newer stable Windows x64 NSIS release", () => {
    const selected = selectUpdateRelease(winRelease(), "3.29.9", "win32", "x64")
    expect(selected?.version).toBe("3.30.0")
    expect(selected?.feedURL).toContain("/latest.yml")
    expect(selected?.zipURL).toContain("/Ditto-3.30.0-win-x64.exe")
    expect(
      selectUpdateRelease(winRelease(), "3.30.0", "win32", "x64")
    ).toBeNull()
    expect(
      selectUpdateRelease(winRelease(), "3.29.9", "win32", "arm64")
    ).toBeNull()
    expect(() =>
      selectUpdateRelease(release(), "3.29.9", "win32", "x64")
    ).toThrow()
  })

  it("selects only a newer stable Apple silicon release", () => {
    expect(
      selectUpdateRelease(release(), "3.29.9", "darwin", "arm64")?.version
    ).toBe("3.30.0")
    expect(
      selectUpdateRelease(release(), "3.30.0", "darwin", "arm64")
    ).toBeNull()
    expect(
      selectUpdateRelease(release("3.9.9"), "3.10.0", "darwin", "arm64")
    ).toBeNull()
    expect(selectUpdateRelease(release(), "3.29.9", "darwin", "x64")).toBeNull()
    expect(
      selectUpdateRelease(release(), "3.29.9", "win32", "arm64")
    ).toBeNull()
  })
  it("rejects prereleases, malformed versions and untrusted assets", () => {
    expect(() =>
      selectUpdateRelease(
        { ...release(), prerelease: true },
        "3.29.9",
        "darwin",
        "arm64"
      )
    ).toThrow()
    expect(() =>
      selectUpdateRelease(release("3.30.0-beta.1"), "3.29.9", "darwin", "arm64")
    ).toThrow()
    expect(() =>
      selectUpdateRelease(release(), "3.29.9-beta", "darwin", "arm64")
    ).toThrow()
    const bad = release()
    bad.assets[0].browser_download_url = "https://example.com/evil.zip"
    expect(() =>
      selectUpdateRelease(bad, "3.29.9", "darwin", "arm64")
    ).toThrow()
    expect(() =>
      selectUpdateRelease(
        { ...release(), assets: [] },
        "3.29.9",
        "darwin",
        "arm64"
      )
    ).toThrow()
  })
})
