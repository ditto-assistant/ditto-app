import { expect, it } from "vitest"
import { elementIconSource } from "./elementIconSource"

it("uses exported icon metadata when an optional fixture is malformed or null", () => {
  const entry = {
    source: "src/components/icons/Sample.tsx",
    exportName: "SampleIcon",
  }
  expect(elementIconSource({ ...entry, fixture: "{" })).toBe(
    "src/components/icons/Sample.tsx#SampleIcon"
  )
  expect(elementIconSource({ ...entry, fixture: "null" })).toBe(
    "src/components/icons/Sample.tsx#SampleIcon"
  )
  expect(
    elementIconSource({
      source: entry.source,
      exportName: "default",
      fixture: "[1]",
    })
  ).toBe("src/components/icons/Sample.tsx#Sample")
})
