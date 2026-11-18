import { describe, expect, it } from "vitest"
import { createSimulatorTerms, SIMULATOR_TERMS } from "./termsState"

describe("simulator Terms state", () => {
  it("answers a re-acceptance: not accepted now, accepted before", () => {
    const terms = createSimulatorTerms(SIMULATOR_TERMS.outdated)
    expect(terms.status("2.0", "t")).toEqual({
      has_accepted: false,
      ever_accepted: true,
      tos_version: undefined,
      accepted_at: undefined,
    })
    terms.accept()
    expect(terms.status("2.0", "t")).toMatchObject({
      has_accepted: true,
      ever_accepted: true,
      tos_version: "2.0",
    })
  })

  it("keeps a past acceptance when the current one is withdrawn", () => {
    const terms = createSimulatorTerms(SIMULATOR_TERMS.never)
    expect(terms.status("2.0", "t").ever_accepted).toBe(false)
    terms.set({ accepted: true })
    terms.set({ accepted: false })
    expect(terms.status("2.0", "t")).toMatchObject({
      has_accepted: false,
      ever_accepted: true,
    })
  })
})
