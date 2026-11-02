import { describe, expect, it } from "vitest"
import {
  billingLabelForHarness,
  billingModeLabel,
  HARNESS_ANTIGRAVITY,
  HARNESS_CLAUDE_CODE,
  HARNESS_CODEX,
  HARNESS_CURSOR,
  HARNESS_DITTO_CODE,
  HARNESSES,
  harnessLabel,
  harnessNeedsKey,
  harnessOption,
} from "./harness"

describe("harness catalog", () => {
  it("defaults unknown/empty ids to Ditto Code", () => {
    expect(harnessOption(undefined).id).toBe(HARNESS_DITTO_CODE)
    expect(harnessOption(null).id).toBe(HARNESS_DITTO_CODE)
    expect(harnessOption("").id).toBe(HARNESS_DITTO_CODE)
    expect(harnessOption("nonsense").id).toBe(HARNESS_DITTO_CODE)
  })

  it("resolves known harnesses", () => {
    expect(harnessLabel(HARNESS_CLAUDE_CODE)).toBe("Claude Code")
    expect(harnessLabel(HARNESS_CURSOR)).toBe("Cursor")
  })

  it("only Ditto Code needs no connected account", () => {
    expect(harnessNeedsKey(HARNESS_DITTO_CODE)).toBe(false)
    expect(harnessNeedsKey(HARNESS_CLAUDE_CODE)).toBe(true)
    expect(harnessNeedsKey(HARNESS_CURSOR)).toBe(true)
  })

  it("maps BYO harnesses to the expected key-storage providers", () => {
    const byProvider = Object.fromEntries(
      HARNESSES.map((h) => [h.id, h.keyProvider])
    )
    expect(byProvider[HARNESS_DITTO_CODE]).toBeNull()
    expect(byProvider["claude-code"]).toBe("claude")
    expect(byProvider["codex"]).toBe("openai")
    expect(byProvider["cursor"]).toBe("cursor")
    expect(byProvider["antigravity"]).toBe("google-ai")
  })

  it("gives every BYO harness a key-docs URL and Ditto Code none", () => {
    for (const h of HARNESSES) {
      if (h.keyProvider === null) {
        expect(h.keyDocsUrl).toBeNull()
      } else {
        expect(h.keyDocsUrl).toMatch(/^https:\/\//)
      }
    }
  })

  it("gives every BYO harness a billing label and the platform default none", () => {
    for (const h of HARNESSES) {
      if (h.keyProvider === null) {
        expect(h.billingLabel).toBeNull()
      } else {
        expect(h.billingLabel).toBeTruthy()
      }
    }
  })
})

describe("billingModeLabel", () => {
  it("humanizes known raw billing modes", () => {
    expect(billingModeLabel("ditto_tokens")).toBe("Ditto credits")
    expect(billingModeLabel("byok_openrouter")).toBe("Your OpenRouter key")
  })

  it("passes through unknown modes and empties to ''", () => {
    expect(billingModeLabel("something_new")).toBe("something_new")
    expect(billingModeLabel(undefined)).toBe("")
    expect(billingModeLabel(null)).toBe("")
    expect(billingModeLabel("")).toBe("")
  })
})

describe("billingLabelForHarness", () => {
  it("shows the user's own key/account for BYO harnesses", () => {
    expect(billingLabelForHarness(HARNESS_CLAUDE_CODE, "ditto_tokens")).toBe(
      "Your Anthropic key"
    )
    expect(billingLabelForHarness(HARNESS_CODEX, "ditto_tokens")).toBe(
      "Your OpenAI key"
    )
    expect(billingLabelForHarness(HARNESS_CURSOR, undefined)).toBe(
      "Your Cursor account"
    )
    expect(billingLabelForHarness(HARNESS_ANTIGRAVITY, "byok_openrouter")).toBe(
      "Your Google key"
    )
  })

  it("humanizes the billingMode for Ditto Code / unknown / absent harness", () => {
    expect(billingLabelForHarness(HARNESS_DITTO_CODE, "ditto_tokens")).toBe(
      "Ditto credits"
    )
    expect(billingLabelForHarness(HARNESS_DITTO_CODE, "byok_openrouter")).toBe(
      "Your OpenRouter key"
    )
    expect(billingLabelForHarness(undefined, "ditto_tokens")).toBe(
      "Ditto credits"
    )
    expect(billingLabelForHarness("nonsense", "ditto_tokens")).toBe(
      "Ditto credits"
    )
    expect(billingLabelForHarness(HARNESS_DITTO_CODE, undefined)).toBe("")
  })
})
