import { describe, expect, it } from "vitest"
import { type ChatAgent, ChatAgentSchema } from "@/api/chatAgents"
import {
  buildInstructionScopes,
  searchInstructionScopes,
} from "./instructionScopes"

const t = ((message: string, values?: Record<string, unknown>) =>
  message.replace(/\{\{(\w+)\}\}/g, (_, key) =>
    String(values?.[key])
  )) as Parameters<typeof buildInstructionScopes>[1]

const agent = (id: string, extra: object = {}): ChatAgent =>
  ChatAgentSchema.parse({ id, name: "Helper", ...extra })

const reads = (agents: ChatAgent[]) =>
  buildInstructionScopes(agents, t).map((o) =>
    [o.name, o.detail].filter(Boolean).join(" | ")
  )

describe("buildInstructionScopes", () => {
  it("puts the account first and groups targets by type", () => {
    const scopes = buildInstructionScopes(
      [
        agent("ep", { kind: "inference_endpoint", name: "work" }),
        agent("dm", {
          kind: "connector",
          name: "Sam",
          metadata: { provider: "whatsapp" },
        }),
        agent("claude", { kind: "mcp", name: "Claude Code" }),
        agent("mine", { name: "Planner" }),
      ],
      t
    )
    expect(scopes.map((o) => [o.type, o.name])).toEqual([
      ["account", "Your account"],
      ["agent", "Main Agent"],
      ["agent", "Ditto Code"],
      ["agent", "Planner"],
      ["conversation", "Sam"],
      ["app", "Claude Code"],
      ["router", "work"],
    ])
  })

  it("names the live connection and skips revoked and repeated names", () => {
    const connection = (name: string, revokedAt: string | null = null) => ({
      id: name,
      agentId: "a",
      kind: "mcp_oauth",
      name,
      createdAt: "2026-01-05T12:00:00Z",
      revokedAt,
    })
    expect(
      reads([
        agent("a", {
          connections: [
            connection("Old laptop", "2026-02-01T12:00:00Z"),
            connection("helper"),
            connection("Work laptop"),
          ],
        }),
      ])
    ).toContain("Helper | Work laptop")
  })

  it("tells same-name targets apart by date, then by id", () => {
    const rows = reads([
      agent("agent-aaaaaa", { createdAt: "2026-01-05T12:00:00Z" }),
      agent("agent-bbbbbb", { createdAt: "2026-03-09T12:00:00Z" }),
      agent("agent-cccccc", { createdAt: "2026-03-09T12:00:00Z" }),
      agent("one-dddddd"),
      agent("two-dddddd"),
      agent("own", { name: "Ditto Code" }),
    ])
    expect(new Set(rows).size).toBe(rows.length)
    expect(rows).toContain("Ditto Code")
    expect(rows).toContain("Ditto Code | ID own")
    expect(rows.filter((row) => row.includes("Created"))).toHaveLength(3)
    expect(rows.filter((row) => /Created.*ID/.test(row))).toHaveLength(2)
  })
})

it("searches names, details and types, words in any order", () => {
  const scopes = buildInstructionScopes(
    [
      agent("a", {
        kind: "connector",
        name: "Design",
        metadata: { provider: "discord" },
      }),
      agent("b", {
        kind: "connector",
        name: "Design",
        metadata: { provider: "telegram" },
      }),
    ],
    t
  )
  const ids = (query: string) =>
    searchInstructionScopes(scopes, query, t).map((o) => o.id)
  expect(ids("discord des")).toEqual(["a"])
  expect(ids("conversations")).toEqual(["a", "b"])
  expect(ids("  ")).toHaveLength(scopes.length)
  expect(ids("nothing here")).toEqual([])
})
