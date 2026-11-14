import { describe, expect, it } from "vitest"
import { RoastResultSchema } from "@/api/roast"
import { findSimulatorMemory, simulatorMemoryText } from "./memoryFixtures"
import { roastRoutes } from "./roast"
import type { SimulatorReply } from "./router"

const roast = (body: Record<string, unknown>) =>
  roastRoutes[0]!.handler({
    params: {},
    query: new URLSearchParams(),
    body,
    method: "POST",
    path: "/api/v5/roast",
  }) as SimulatorReply

describe("simulator roast", () => {
  it.each(["en", "es", "pt-BR", "ko", "ja", "ar"])(
    "serves a schema-valid roast in %s whose receipts open real memories",
    (language) => {
      const res = roast({ intensity: "spicy", language })
      const out = RoastResultSchema.parse(res.body)
      expect(out.jabs.length).toBeGreaterThanOrEqual(5)
      expect(out.jabs.length).toBeLessThanOrEqual(7)
      for (const jab of out.jabs) {
        for (const r of jab.receipts) {
          const memory = findSimulatorMemory(r.pairId)
          expect(memory?.id).toBe(r.pairId)
          // The snippet is the memory's own words, not invented copy.
          expect(simulatorMemoryText(memory!, "prompt")).toBe(r.snippet)
        }
      }
    }
  )

  it("keeps sensitive receipts out unless the person opts in", () => {
    const off = RoastResultSchema.parse(
      roast({ intensity: "gentle", language: "en" }).body
    )
    const ids = (r: typeof off) =>
      r.jabs.flatMap((j) => j.receipts.map((x) => x.pairId))
    expect(ids(off)).not.toContain("sim-roast-dentist")
    expect(off.withheld).toBeGreaterThan(0)
    const on = RoastResultSchema.parse(
      roast({ intensity: "gentle", language: "en", includeSensitive: true })
        .body
    )
    expect(ids(on)).toContain("sim-roast-dentist")
    expect(on.jabs.length).toBeLessThanOrEqual(7)
  })

  it("rejects an unknown intensity", () => {
    expect(roast({ intensity: "nuclear", language: "en" }).status).toBe(400)
  })
})
