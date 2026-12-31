import type { AgentTool } from "@/api/agentTools"
import {
  GOOGLE_SUPER_SLUG,
  isGoogleMentionSlug,
} from "@/lib/googleProductMentions"

/**
 * Which @mention targets an agent may be offered, derived from its tool
 * allow-list.
 *
 * An agent (a thread's `metadata.allowed_tools`) either allows every tool the
 * workspace is authorized for — no list, the historical default — or exactly
 * the named tools. Mentioning an app the agent cannot call only produces a turn
 * that fails to use it, so a restricted agent is offered just the apps, MCP
 * servers and repositories at least one of its allowed tools belongs to. Files
 * are context, not tools, and are always offered.
 *
 * The tool → app link comes from the agent-tools catalog
 * (`GET /api/v2/users/{uid}/agent-tools`), whose `connectionId` is:
 * - Composio: the toolkit slug normalised by `toolkitConnectionID`;
 * - MCP: the server id (`github-app` for the native GitHub server);
 * - Google Workspace: `google-workspace`.
 */
export type MentionToolPolicy =
  | { kind: "unrestricted" }
  // A restricted agent whose catalog has not loaded yet offers no tool-backed
  // targets: failing closed is the only answer that cannot be wrong.
  | { kind: "pending" }
  | {
      kind: "restricted"
      connections: ReadonlySet<string>
      allowsSpaces?: boolean
      /** Allowed tools of the one Google sign-in, products unknown. */
      allowsEveryGoogleProduct?: boolean
    }

export type MentionTargetKind =
  | "agent"
  | "user"
  | "space"
  | "skill"
  | "artifact"
  | "app"
  | "mcp_server"
  | "repository"
  | "workflow"

export interface MentionTarget {
  kind: MentionTargetKind
  /** The context mention id: toolkit slug, MCP server id or repo full name. */
  id: string
}

/**
 * What an @mention option grants, for the policy: what it sends, not how it
 * is drawn. A branded connector's server is drawn as an app but is still an
 * `mcp_server` mention of that server.
 */
export function mentionPolicyTarget(option: {
  kind: MentionTargetKind
  contextMention?: { type: string; id: string }
}): MentionTarget {
  const mention = option.contextMention
  if (mention?.type === "mcp_server")
    return { kind: "mcp_server", id: mention.id }
  return { kind: option.kind, id: mention?.id ?? "" }
}

const GITHUB_CONNECTIONS = ["github-app", "github"]
const GOOGLE_WORKSPACE_CONNECTION = "google-workspace"
const OLDER_GOOGLE_TOOL_PRODUCTS: Record<string, string> = {
  gmail: "gmail",
  calendar: "googlecalendar",
  docs: "googledocs",
  sheets: "googlesheets",
  drive: "googledrive",
}
const SPACE_READ_TOOL_NAMES = new Set(["list_spaces", "get_space"])

/**
 * The backend's `codeToolIdentifier`: lowercase, runs of anything that is not
 * a letter or digit collapsed to one underscore, trimmed of underscores.
 */
export function toolkitConnectionID(slug: string): string {
  return slug
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_+|_+$/g, "")
}

export function mentionToolPolicy(
  allowedTools: readonly string[] | undefined,
  catalog: readonly AgentTool[] | undefined
): MentionToolPolicy {
  const allowed = new Set(
    (Array.isArray(allowedTools) ? allowedTools : [])
      .filter((name): name is string => typeof name === "string")
      .map((name) => name.trim())
      .filter(Boolean)
  )
  // An empty list is the same as none (see SetAgentAllowedTools).
  if (allowed.size === 0) return { kind: "unrestricted" }
  if (!catalog) return { kind: "pending" }
  const connections = new Set<string>()
  let allowsSpaces = false
  let allowsEveryGoogleProduct = false
  for (const tool of catalog) {
    if (!allowed.has(tool.name)) continue
    if (SPACE_READ_TOOL_NAMES.has(tool.name)) allowsSpaces = true
    if (tool.connectionId) connections.add(tool.connectionId)
    // An agent allowed only Gmail's tools of the one Google sign-in is not
    // offered Calendar. An API that doesn't name the product allows them all.
    if (toolkitConnectionID(tool.connectionId) === GOOGLE_SUPER_SLUG) {
      if (tool.product === undefined) allowsEveryGoogleProduct = true
      else if (tool.product) connections.add(toolkitConnectionID(tool.product))
    }
    // The older Google connection's tools are named for their product, so an
    // agent allowed only calendar_* is not offered Gmail.
    if (tool.connectionId === GOOGLE_WORKSPACE_CONNECTION) {
      const product = OLDER_GOOGLE_TOOL_PRODUCTS[tool.name.split("_", 1)[0]]
      if (product) connections.add(product)
    }
    if (tool.group === "github") connections.add("github-app")
  }
  return {
    kind: "restricted",
    connections,
    allowsSpaces,
    allowsEveryGoogleProduct,
  }
}

export function mentionAllowedByPolicy(
  target: MentionTarget,
  policy: MentionToolPolicy
): boolean {
  if (
    target.kind === "artifact" ||
    target.kind === "agent" ||
    target.kind === "user"
  )
    return true
  if (policy.kind === "unrestricted") return true
  if (policy.kind === "pending") return false
  if (target.kind === "space") return Boolean(policy.allowsSpaces)
  // An agent held to a tool list does not get to start the user's workflows:
  // a workflow runs with its own tools, outside that list. Skills are gated
  // separately by `get_skill` in the slash picker, so fail closed here.
  if (target.kind === "workflow" || target.kind === "skill") return false
  const has = (id: string) => policy.connections.has(id)
  const hasGitHub = () => GITHUB_CONNECTIONS.some(has)
  switch (target.kind) {
    case "repository":
      return hasGitHub()
    case "mcp_server":
      return has(target.id)
    case "app": {
      if (target.id === "github") return hasGitHub()
      if (target.id === GOOGLE_WORKSPACE_CONNECTION) {
        return has(GOOGLE_WORKSPACE_CONNECTION)
      }
      return (
        has(toolkitConnectionID(target.id)) ||
        (isGoogleMentionSlug(target.id) &&
          Boolean(policy.allowsEveryGoogleProduct))
      )
    }
  }
}

/** Prefer trusted native ownership for a shared app ID while keeping unrelated
 * legacy/vendor entries and their presentation order intact. */
export function mergeAppMentionOptions<
  T extends { contextMention?: { id: string } },
>(native: readonly T[], legacy: readonly T[], vendor: readonly T[]): T[] {
  const ids = new Set(
    native.flatMap((app) => (app.contextMention ? [app.contextMention.id] : []))
  )
  return [
    ...legacy.filter(
      (app) => !app.contextMention || !ids.has(app.contextMention.id)
    ),
    ...native,
    ...vendor.filter(
      (app) => !app.contextMention || !ids.has(app.contextMention.id)
    ),
  ]
}
