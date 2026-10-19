import { mergeAppMentionOptions } from "./mentionToolPolicy"
import { describe, expect, it } from "vitest"
import type { AgentTool } from "@/api/agentTools"
import {
  mentionAllowedByPolicy,
  mentionToolPolicy,
  toolkitConnectionID,
} from "@/lib/mentionToolPolicy"

const tool = (
  name: string,
  group: string,
  connectionId: string
): AgentTool => ({
  name,
  label: name,
  description: "",
  group,
  connectionId,
  connectionName: connectionId,
  personalConnection: true,
  available: true,
  blockedReason: "",
})

const catalog: AgentTool[] = [
  tool("GOOGLEDRIVE_FIND_FILE", "composio", "googledrive"),
  tool("GMAIL_SEND_EMAIL", "composio", "gmail"),
  tool("LINEAR_CREATE_ISSUE", "composio", "linear_app"),
  tool("search_code", "github", "github-app"),
  tool("docs_lookup", "mcp", "mcp-123"),
  tool("drive_list", "google", "google-workspace"),
]

describe("toolkitConnectionID", () => {
  it.each([
    ["googledrive", "googledrive"],
    ["Linear App", "linear_app"],
    ["  google-sheets  ", "google_sheets"],
    ["--x--y--", "x_y"],
  ])("%s → %s", (slug, want) => {
    expect(toolkitConnectionID(slug)).toBe(want)
  })
})

describe("mentionToolPolicy", () => {
  it("is unrestricted without an allow-list", () => {
    expect(mentionToolPolicy(undefined, undefined)).toEqual({
      kind: "unrestricted",
    })
    expect(mentionToolPolicy([], catalog)).toEqual({ kind: "unrestricted" })
    expect(mentionToolPolicy(["  "], catalog)).toEqual({
      kind: "unrestricted",
    })
  })

  it("fails closed while a restricted agent's catalog loads", () => {
    const policy = mentionToolPolicy(["GMAIL_SEND_EMAIL"], undefined)
    expect(policy).toEqual({ kind: "pending" })
    expect(mentionAllowedByPolicy({ kind: "app", id: "gmail" }, policy)).toBe(
      false
    )
    expect(
      mentionAllowedByPolicy({ kind: "artifact", id: "file-1" }, policy)
    ).toBe(true)
  })
})

describe("mentionAllowedByPolicy", () => {
  const policy = mentionToolPolicy(
    ["GMAIL_SEND_EMAIL", "LINEAR_CREATE_ISSUE", "docs_lookup"],
    catalog
  )

  it.each([
    [{ kind: "app", id: "gmail" }, true],
    [{ kind: "app", id: "googledrive" }, false],
    [{ kind: "app", id: "Linear App" }, true],
    [{ kind: "app", id: "github" }, false],
    [{ kind: "app", id: "google-workspace" }, false],
    [{ kind: "mcp_server", id: "mcp-123" }, true],
    [{ kind: "mcp_server", id: "mcp-999" }, false],
    [{ kind: "repository", id: "omniaura/backend" }, false],
    [{ kind: "artifact", id: "file-1" }, true],
  ] as const)("%o → %s", (target, want) => {
    expect(mentionAllowedByPolicy(target, policy)).toBe(want)
  })

  it("offers GitHub apps and repositories when a GitHub tool is allowed", () => {
    const github = mentionToolPolicy(["search_code"], catalog)
    expect(mentionAllowedByPolicy({ kind: "app", id: "github" }, github)).toBe(
      true
    )
    expect(
      mentionAllowedByPolicy({ kind: "repository", id: "a/b" }, github)
    ).toBe(true)
  })

  it("offers Google Workspace when one of its tools is allowed", () => {
    const google = mentionToolPolicy(["drive_list"], catalog)
    expect(
      mentionAllowedByPolicy({ kind: "app", id: "google-workspace" }, google)
    ).toBe(true)
  })

  it("offers everything when unrestricted", () => {
    const open = mentionToolPolicy(undefined, undefined)
    expect(
      mentionAllowedByPolicy({ kind: "app", id: "googledrive" }, open)
    ).toBe(true)
    expect(
      mentionAllowedByPolicy({ kind: "repository", id: "a/b" }, open)
    ).toBe(true)
  })
})

describe("native app mention ownership", () => {
  it("replaces matching legacy and vendor IDs while keeping unrelated apps", () => {
    const entry = (id: string, owner: string) => ({
      key: `app:${id}`,
      owner,
      contextMention: { id },
    })
    const merged = mergeAppMentionOptions(
      [entry("github", "ditto"), entry("google-workspace", "ditto")],
      [
        entry("github", "legacy"),
        entry("google-workspace", "legacy"),
        entry("slack", "legacy"),
      ],
      [entry("github", "vendor"), entry("gmail", "vendor")]
    )
    expect(merged.map((app) => [app.contextMention.id, app.owner])).toEqual([
      ["slack", "legacy"],
      ["github", "ditto"],
      ["google-workspace", "ditto"],
      ["gmail", "vendor"],
    ])
    expect(new Set(merged.map((app) => app.key)).size).toBe(merged.length)
  })
  it("keeps unrelated options without context IDs", () => {
    type Option = { key: string; contextMention?: { id: string } }
    const options = mergeAppMentionOptions<Option>(
      [{ key: "native-no-id" }],
      [{ key: "legacy-no-id" }],
      [{ key: "vendor-no-id" }]
    )
    expect(options.map((option) => option.key)).toEqual([
      "legacy-no-id",
      "native-no-id",
      "vendor-no-id",
    ])
  })
})
