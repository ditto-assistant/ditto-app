import { describe, expect, it } from "vitest"
import { newestTagVersion, resolveVersion } from "./resolve-version"

describe("newestTagVersion", () => {
  it("compares numerically and ignores non-strict tags", () => {
    expect(
      newestTagVersion(["v2.9.0", "v2.10.0", "vnext", "v3.0.0-rc.1", ""])
    ).toBe("2.10.0")
  })

  it("is empty when no strict tag exists", () => {
    expect(newestTagVersion(["vnext", "android/v2.1.0", ""])).toBe("")
  })
})

describe("resolveVersion", () => {
  const tags = ["v2.1.0", "v2.1.1"]

  it("prefers the release job's version", () => {
    expect(
      resolveVersion({ released: "2.2.0", tags, packageVersion: "2.0.0" })
    ).toEqual({ version: "2.2.0", source: "release job" })
  })

  it("falls back to the newest release tag", () => {
    expect(
      resolveVersion({ released: "", tags, packageVersion: "2.0.0" })
    ).toEqual({ version: "2.1.1", source: "release tag" })
  })

  it("falls back explicitly to package.json when no release tag exists", () => {
    expect(
      resolveVersion({ released: "", tags: ["vnext"], packageVersion: "2.0.0" })
    ).toEqual({ version: "2.0.0", source: "package.json" })
  })

  it("never yields an empty or garbage version", () => {
    expect(() =>
      resolveVersion({ released: "", tags: [], packageVersion: "" })
    ).toThrow(/from package.json/)
    expect(() =>
      resolveVersion({ released: "2.1.0; rm -rf /", tags, packageVersion: "" })
    ).toThrow(/from release job/)
  })
})
