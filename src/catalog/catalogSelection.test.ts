import { expect, it } from "vitest"
import { catalogIconVariant, normalizeCatalogDevice } from "./catalogSelection"

it.each([
  [null, "both"],
  ["x", "both"],
  ["both", "both"],
  ["mobile", "mobile"],
  ["desktop", "desktop"],
])("normalizes device %s to %s", (input, expected) => {
  expect(normalizeCatalogDevice(input)).toBe(expected)
})
it("uses the valid iconName when name is a fixture label, preserving valid name precedence", () => {
  expect(
    catalogIconVariant({ name: "Human title", iconName: "close" }, [
      "close",
      "open",
    ])
  ).toBe("close")
  expect(
    catalogIconVariant({ name: "open", iconName: "close" }, ["close", "open"])
  ).toBe("open")
  expect(
    catalogIconVariant({ name: "missing", iconName: "missing" }, ["close"])
  ).toBeUndefined()
  expect(
    catalogIconVariant({ localComponent: "open" }, ["close", "open"])
  ).toBe("open")
  expect(
    catalogIconVariant({ localComponent: "unknown" }, ["close", "open"])
  ).toBeUndefined()
  expect(catalogIconVariant(null, ["close", "open"])).toBeUndefined()
  expect(catalogIconVariant(["open"], ["close", "open"])).toBeUndefined()
})
