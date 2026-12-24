import { describe, expect, it } from "vitest"
import { automationModelForSpec, automationModelScope } from "./modelScope"

describe("automation payer resolution and autosaved model", () => {
  const active = { ready: true, kgID: "space", companyID: undefined }
  it("preserves a company draft when its company ID is missing despite restrictive personal billing", () => {
    const scope = automationModelScope("space", active, {
      kgId: "space",
      mode: "company",
    })
    expect(scope.ready).toBe(false)
    expect(automationModelForSpec("openrouter/saved", scope.ready, true)).toBe(
      "openrouter/saved"
    )
  })
  it("accepts an authoritative personal space without a company ID", () => {
    const scope = automationModelScope("space", active, {
      kgId: "space",
      mode: "personal",
    })
    expect(scope).toEqual({ ready: true, companyID: undefined })
    expect(automationModelForSpec("openrouter/saved", scope.ready, true)).toBe(
      ""
    )
  })
  it("uses the company payer and keeps its allowed manual selection", () => {
    const scope = automationModelScope("space", active, {
      kgId: "space",
      mode: "company",
      companyID: "org",
    })
    expect(scope).toEqual({ ready: true, companyID: "org" })
    expect(automationModelForSpec("openrouter/saved", scope.ready, false)).toBe(
      "openrouter/saved"
    )
  })
  it("does not borrow a saved scope from a different workspace", () => {
    const scope = automationModelScope("space", active, {
      kgId: "other",
      mode: "personal",
    })
    expect(scope.ready).toBe(false)
    expect(automationModelForSpec("openrouter/saved", scope.ready, true)).toBe(
      "openrouter/saved"
    )
  })
  it("keeps the main personal namespace and explicit Auto authoritative", () => {
    expect(automationModelScope("", active, undefined)).toEqual({ ready: true })
    expect(automationModelForSpec("ditto/auto-balanced", true, true)).toBe(
      "ditto/auto-balanced"
    )
  })

  it("strips non-TEE manual models while preserving TEE and Auto models when TEE-only is enabled", () => {
    expect(automationModelForSpec("openai/gpt-6-luna", true, false, true)).toBe(
      ""
    )
    expect(
      automationModelForSpec("gm/deepseek-v3.2-tee", true, false, true)
    ).toBe("gm/deepseek-v3.2-tee")
    expect(
      automationModelForSpec("ditto/auto-balanced", true, false, true)
    ).toBe("ditto/auto-balanced")
    expect(
      automationModelForSpec("gm/custom-flagged", true, false, true, true)
    ).toBe("gm/custom-flagged")
  })
})
