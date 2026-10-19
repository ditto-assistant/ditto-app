import { describe, expect, it } from "vitest"
import { mcpHarnessIdentity } from "./mcpHarness"

describe("MCP harness identity", () => {
  it("renders an unknown OAuth app from server-recorded identity", () => {
    expect(
      mcpHarnessIdentity({
        mcpHarness: {
          id: "oauth:stable",
          name: "Research Notebook",
          logoUri: "https://notebook.example/icon.png",
          evidence: "oauth_profile",
        },
      })
    ).toEqual({
      name: "Research Notebook",
      logoKey: "mcp",
      logoUri: "https://notebook.example/icon.png",
    })
  })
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
