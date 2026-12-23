import { expect, test } from "bun:test"
import { build } from "./build-capability-manifest"
import type { AuthoredCapability } from "../src/capabilities/prose"

test("curated alternative requirements infer conditional availability", () => {
  const gated: AuthoredCapability = {
    id: "test.alternative-gate",
    title: "Fixture capability",
    summary: "A generator fixture with an alternative requirement.",
    category: "integrations",
    kind: "integration",
    exampleQueries: [],
    requiresAny: ["feature:fixture-a", "feature:fixture-b"],
  }
  const { manifest, errors } = build([
    gated,
    { ...gated, id: "test.planned", availability: "planned" },
    { ...gated, id: "test.ungated", requiresAny: [] },
  ])
  expect(errors).toEqual([])
  const byId = new Map(manifest.capabilities.map((c) => [c.id, c]))
  expect(byId.get(gated.id)?.availability).toBe("conditional")
  expect(byId.get(gated.id)?.requiresAny).toEqual(gated.requiresAny)
  expect(byId.get("test.planned")?.availability).toBe("planned")
  expect(byId.get("test.ungated")?.availability).toBe("shipped")
})
