import { describe, expect, it } from "vitest"
import type { LLMModel } from "@/api/services"
import {
  mayKeepPrompts,
  modelDataPolicy,
  routedWithDittoPrivacy,
} from "./modelDataPolicy"

type Fields = Parameters<typeof modelDataPolicy>[0]

const model = (fields: Partial<Fields>): Fields => ({
  name: "openai/gpt-6-luna" as LLMModel["name"],
  openrouterName: "openai/gpt-6-luna",
  catalogProvider: "openrouter",
  zeroDataRetentionSupported: false,
  ...fields,
})

// DITTO-2772: Ditto-funded calls always deny data collection, and ZDR-badged
// models also request zero retention; prefix-picked providers keep their own
// terms.
describe("modelDataPolicy", () => {
  it("says only what the server reports, whoever serves the model", () => {
    expect(modelDataPolicy(model({ zeroDataRetentionSupported: true }))).toBe(
      "zero-retention"
    )
    expect(modelDataPolicy(model({}))).toBe("may-keep")
    // The label is left out, for example when the person's own key answers.
    expect(
      modelDataPolicy(model({ zeroDataRetentionSupported: undefined }))
    ).toBe("unknown")
    expect(
      modelDataPolicy(
        model({
          name: "gm/gpt-6-luna" as LLMModel["name"],
          openrouterName: "gm/gpt-6-luna",
          catalogProvider: "gm",
        })
      )
    ).toBe("may-keep")
  })

  it("treats vendor catalogs as Ditto-routed and prefix catalogs as not", () => {
    for (const catalogProvider of [
      "openrouter",
      "openai",
      "anthropic",
    ] as const)
      expect(routedWithDittoPrivacy(model({ catalogProvider }))).toBe(true)
    for (const catalogProvider of [
      "gm",
      "chutes",
      "engy",
      "instant",
      "google-ai",
    ] as const)
      expect(routedWithDittoPrivacy(model({ catalogProvider }))).toBe(false)
  })

  it("falls back to the model name when openrouterName is empty", () => {
    expect(
      routedWithDittoPrivacy(
        model({
          name: "chutes/foo" as LLMModel["name"],
          openrouterName: "",
          catalogProvider: undefined,
        })
      )
    ).toBe(false)
  })

  it("says nothing it cannot back up when a prefix provider has no metadata", () => {
    expect(
      modelDataPolicy(
        model({
          name: "chutes/foo" as LLMModel["name"],
          openrouterName: "chutes/foo",
          catalogProvider: "chutes",
          zeroDataRetentionSupported: undefined,
        })
      )
    ).toBe("unknown")
  })
})

describe("mayKeepPrompts", () => {
  it("speaks only when the catalog says there is no zero retention", () => {
    expect(mayKeepPrompts(model({ zeroDataRetentionSupported: false }))).toBe(
      true
    )
    expect(mayKeepPrompts(model({ zeroDataRetentionSupported: true }))).toBe(
      false
    )
    expect(
      mayKeepPrompts(model({ zeroDataRetentionSupported: undefined }))
    ).toBe(false)
  })

  it.each([
    ["openrouter", true],
    ["openai", true],
    ["anthropic", true],
    ["gm", true],
    ["instant", true],
    ["google-ai", true],
    ["chutes", true],
    ["engy", true],
  ] as const)("follows the flag for a %s model: %s", (id, expected) => {
    const name = `${id}/some-model`
    const row = { name: name as LLMModel["name"], openrouterName: undefined }
    expect(mayKeepPrompts(model({ ...row, catalogProvider: id }))).toBe(
      expected
    )
    expect(mayKeepPrompts(model({ ...row, catalogProvider: undefined }))).toBe(
      expected
    )
  })

  it("adds nothing to a confidential model", () => {
    const gm = model({
      name: "gm/some-model-tee" as LLMModel["name"],
      openrouterName: undefined,
      catalogProvider: "gm",
    })
    expect(mayKeepPrompts(gm)).toBe(false)
    expect(mayKeepPrompts({ ...gm, tee: true })).toBe(false)
    // The server's answer wins over the name.
    expect(mayKeepPrompts({ ...gm, tee: false })).toBe(true)
  })

  it.each([true, false, undefined])(
    "puts the TEE statement first with the retention flag %s",
    (zeroDataRetentionSupported) => {
      for (const catalogProvider of ["gm", "chutes"] as const) {
        const row = model({
          name: `${catalogProvider}/some-model` as LLMModel["name"],
          openrouterName: undefined,
          catalogProvider,
          zeroDataRetentionSupported,
        })
        expect(modelDataPolicy({ ...row, tee: true })).toBe("tee")
        expect(modelDataPolicy({ ...row, tee: false })).not.toBe("tee")
      }
    }
  )
})
