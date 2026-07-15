import { describe, expect, it } from "vitest"
import {
  HARNESS_CLAUDE_CODE,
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
})
