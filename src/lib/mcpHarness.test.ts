import { describe, expect, it } from "vitest"
import { mcpHarnessIdentity } from "./mcpHarness"

describe("MCP harness identity", () => {
  it("uses the canonical product name and bundled logo", () => {
    expect(
      mcpHarnessIdentity({
        mcpHarness: {
          id: "codex",
          evidence: "initialize",
          name: "Caller name",
        },
      })
    ).toEqual({ name: "Codex", logoKey: "codex" })
  })

  it("recognizes server-attributed Grok", () => {
    expect(
      mcpHarnessIdentity({
        mcpHarness: { id: "grok", evidence: "oauth_redirect" },
      })
    ).toEqual({ name: "Grok", logoKey: "grok" })
  })

  it.each(["constructor", "__proto__", "toString", "unknown"])(
    "rejects unsupported id %s",
    (id) => {
      expect(
        mcpHarnessIdentity({ mcpHarness: { id, evidence: "initialize" } })
      ).toBeUndefined()
    }
  )

  it.each([
    undefined,
    {},
    { source: "codex" },
    { mcpHarness: { id: "codex" } },
    { mcpHarness: { id: "codex", evidence: {} } },
  ])("requires recorded evidence", (metadata) => {
    expect(mcpHarnessIdentity(metadata)).toBeUndefined()
  })
})
