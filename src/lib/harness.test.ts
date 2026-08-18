import { describe, expect, it } from "vitest"
import {
  billingLabelForHarness,
  billingModeLabel,
  HARNESS_ANTIGRAVITY,
  HARNESS_CLAUDE_CODE,
  HARNESS_CODEX,
  HARNESS_CURSOR,
  HARNESS_DITTO_CODE,
  HARNESS_PI,
  HARNESSES,
  harnessLabel,
  harnessNeedsKey,
  harnessOption,
} from "./harness"

describe("harness catalog", () => {
  it("defaults unknown/empty/disabled-OpenHands ids to Pi", () => {
    expect(harnessOption(undefined).id).toBe(HARNESS_PI)
    expect(harnessOption(null).id).toBe(HARNESS_PI)
    expect(harnessOption("").id).toBe(HARNESS_PI)
    expect(harnessOption("nonsense").id).toBe(HARNESS_PI)
    expect(harnessOption(HARNESS_DITTO_CODE).id).toBe(HARNESS_PI)
  })

  it("resolves known harnesses", () => {
    expect(harnessLabel(HARNESS_PI)).toBe("Pi")
    expect(harnessLabel(HARNESS_CLAUDE_CODE)).toBe("Claude Code")
    expect(harnessLabel(HARNESS_CURSOR)).toBe("Cursor")
  })

  it("only Pi needs no connected account", () => {
    expect(harnessNeedsKey(HARNESS_PI)).toBe(false)
    expect(harnessNeedsKey(HARNESS_CLAUDE_CODE)).toBe(true)
    expect(harnessNeedsKey(HARNESS_CURSOR)).toBe(true)
  })

  it("maps BYO harnesses to the expected key-storage providers", () => {
    const byProvider = Object.fromEntries(
      HARNESSES.map((h) => [h.id, h.keyProvider])
    )
    expect(byProvider[HARNESS_PI]).toBeNull()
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
    expect(billingModeLabel("ditto_tokens")).toBe("Ditto tokens")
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

  it("humanizes the billingMode for Pi / unknown / absent harness", () => {
    expect(billingLabelForHarness(HARNESS_PI, "ditto_tokens")).toBe(
      "Ditto tokens"
    )
    expect(billingLabelForHarness(HARNESS_DITTO_CODE, "ditto_tokens")).toBe(
      "Ditto tokens"
    )
    expect(billingLabelForHarness(HARNESS_PI, "byok_openrouter")).toBe(
      "Your OpenRouter key"
    )
    expect(billingLabelForHarness(undefined, "ditto_tokens")).toBe(
      "Ditto tokens"
    )
    expect(billingLabelForHarness("nonsense", "ditto_tokens")).toBe(
      "Ditto tokens"
    )
    expect(billingLabelForHarness(HARNESS_DITTO_CODE, undefined)).toBe("")
  })
})
