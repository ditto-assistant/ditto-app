import { describe, expect, it } from "vitest"
import {
  DEFAULT_TEE_MANUAL_MODEL,
  isTEECatalogProvider,
  isTEEModel,
  isTEEModelId,
} from "./tee"

describe("tee helpers", () => {
  it("classifies GM and Chutes TEE model ids", () => {
    expect(isTEEModelId(DEFAULT_TEE_MANUAL_MODEL)).toBe(true)
    expect(isTEEModelId("gm/kimi-k3-tee")).toBe(true)
    expect(isTEEModelId("chutes/moonshotai/Kimi-K3-TEE")).toBe(true)
    expect(isTEEModelId("chutes/zai-org/GLM-5.2-TEE")).toBe(true)

    expect(isTEEModelId("gm/claude-haiku-5-5")).toBe(false)
    expect(isTEEModelId("gm/-tee")).toBe(false)
    expect(isTEEModelId("chutes/Qwen/Qwen3-32B")).toBe(false)
    expect(isTEEModelId("chutes/org/-TEE")).toBe(false)
    expect(isTEEModelId("openai/gpt-6-luna")).toBe(false)
    expect(isTEEModelId("ditto/auto")).toBe(false)
    expect(isTEEModelId("")).toBe(false)
    expect(isTEEModelId(undefined)).toBe(false)
  })

  it("identifies TEE-capable catalog providers", () => {
    expect(isTEECatalogProvider("gm")).toBe(true)
    expect(isTEECatalogProvider("chutes")).toBe(true)
    expect(isTEECatalogProvider("openrouter")).toBe(false)
    expect(isTEECatalogProvider("openai")).toBe(false)
    expect(isTEECatalogProvider("anthropic")).toBe(false)
  })

  it("prefers backend tee flag and falls back to model id", () => {
    expect(
      isTEEModel({
        name: "gm/custom-confidential",
        catalogProvider: "gm",
        tee: true,
      })
    ).toBe(true)
    expect(
      isTEEModel({
        name: "gm/glm-5.3-flash-tee",
        catalogProvider: "gm",
        tee: false,
      })
    ).toBe(false)
    expect(
      isTEEModel({
        name: "chutes/zai-org/GLM-5.2-TEE",
        catalogProvider: "chutes",
      })
    ).toBe(true)
    expect(
      isTEEModel({
        name: "openai/gpt-6-luna",
        catalogProvider: "openrouter",
      })
    ).toBe(false)
  })
})
