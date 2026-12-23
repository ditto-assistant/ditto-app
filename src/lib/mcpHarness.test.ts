import { describe, expect, it } from "vitest"
import {
  mcpConnectionName,
  mcpHarnessIdentity,
  mcpSenderName,
} from "./mcpHarness"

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

  it("recognizes the heyditto CLI as Ditto CLI (DITTO-3930)", () => {
    expect(
      mcpHarnessIdentity({
        mcpHarness: { id: "heyditto-cli", evidence: "initialize" },
      })
    ).toEqual({ name: "Ditto CLI", logoKey: "ditto" })
    expect(
      mcpSenderName({ _dittoMCPSender: { harness: "heyditto-cli" } })
    ).toBe("Ditto CLI")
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

describe("MCP connection name", () => {
  it("reads only the server-recorded connection, trimmed and bounded", () => {
    expect(
      mcpConnectionName({
        _dittoMCPConnection: { name: "  Claude  (personal) " },
      })
    ).toBe("Claude (personal)")
    expect(
      mcpConnectionName({ _dittoMCPConnection: { name: "x".repeat(300) } })
    ).toHaveLength(120)
    // Cut by code point: an emoji straddling the limit is kept whole or
    // dropped, never halved into a lone surrogate.
    const cut = mcpConnectionName({
      _dittoMCPConnection: { name: "x".repeat(119) + "🦊🦊" },
    })!
    expect(Array.from(cut)).toHaveLength(120)
    expect(cut.endsWith("🦊")).toBe(true)
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(cut)).toBe(false)
    for (const metadata of [
      undefined,
      {},
      { _dittoMCPConnection: "Claude" },
      { _dittoMCPConnection: { name: "   " } },
      { _dittoMCPConnection: { name: 7 } },
      { connection: { name: "Claude" } },
    ])
      expect(mcpConnectionName(metadata)).toBeUndefined()
  })
})

describe("MCP sender name", () => {
  it("prefers the recorded connection, then a recognized client, never a raw name", () => {
    expect(
      mcpSenderName({
        _dittoMCPSender: { connection: "Claude (work)", harness: "claude" },
      })
    ).toBe("Claude (work)")
    expect(mcpSenderName({ _dittoMCPSender: { harness: "codex" } })).toBe(
      "Codex"
    )
    expect(
      mcpSenderName({ _dittoMCPSender: { harness: "aura-naming-research" } })
    ).toBeUndefined()
    expect(
      mcpSenderName({ sentFrom: { client: "codex-mcp-client" } })
    ).toBeUndefined()
    expect(mcpSenderName(undefined)).toBeUndefined()
  })
})
