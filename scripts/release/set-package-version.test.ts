import { describe, expect, it } from "vitest"
import { setPackageVersion } from "./set-package-version"

const pkg = `{\n  "name": "ditto-app",\n  "version": "2.0.0",\n  "private": true\n}\n`

describe("setPackageVersion", () => {
  it("changes only the version line", () => {
    const updated = setPackageVersion(pkg, "2.1.0")
    expect(updated).toBe(pkg.replace('"2.0.0"', '"2.1.0"'))
  })

  it("rejects anything but a plain x.y.z version", () => {
    expect(() => setPackageVersion(pkg, "2.1.0; rm -rf /")).toThrow()
    expect(() => setPackageVersion(pkg, "")).toThrow()
  })

  it("leaves a nested version that appears first untouched", () => {
    const nested = `{\n  "name": "ditto-app",\n  "engines": {\n    "version": "1.0.0"\n  },\n  "version": "2.0.0"\n}\n`
    expect(setPackageVersion(nested, "2.0.0")).toBe(nested)
    expect(setPackageVersion(nested, "2.1.0")).toBe(
      nested.replace('"2.0.0"', '"2.1.0"')
    )
  })

  it("refuses a file with no version field", () => {
    expect(() => setPackageVersion('{\n  "name": "x"\n}\n', "2.1.0")).toThrow()
  })
})
