import { agentInferenceEndpointId, type ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import { MAIN_AGENT_ID } from "@/components/threads/agentFolders"

/**
 * Grouping behind {@link AgentPicker}: the flat agent list becomes
 * Main agent · Inference endpoints · Ditto agents · one group per chat app
 * (Telegram, Discord, …), so a few hundred remote chats collapse into one row
 * that can be selected as a whole or expanded to pick specific chats.
 */

export type AgentPickerGroupKind = "main" | "endpoints" | "ditto" | "app"

export interface AgentPickerItem {
  id: string
  /** Display name; "" for the Main agent (the component labels it). */
  name: string
  kind: ChatAgent["kind"]
}

export interface AgentPickerGroup {
  /** `main`, `endpoints`, `ditto` or `app:<source>`. */
  key: string
  kind: AgentPickerGroupKind
  /** Lower-cased app source for `app` groups ("telegram"); "" otherwise. */
  source: string
  /** Human label for `app` groups ("Telegram"); "" for the fixed groups. */
  label: string
  items: AgentPickerItem[]
}

export interface AgentPickerGroupOptions {
  exclude?: readonly string[]
  /** Add the Main agent row (default true). */
  includeMain?: boolean
  /** Add the Inference endpoints group (default true). */
  includeEndpoints?: boolean
}

/** Brand spellings for the chat apps a connector can front. */
const APP_LABELS: Record<string, string> = {
  telegram: "Telegram",
  discord: "Discord",
  whatsapp: "WhatsApp",
  slack: "Slack",
  imessage: "iMessage",
  signal: "Signal",
  messenger: "Messenger",
  instagram: "Instagram",
  email: "Email",
  sms: "SMS",
  teams: "Teams",
  matrix: "Matrix",
  line: "LINE",
  wechat: "WeChat",
  "claude.ai": "Claude",
  cursor: "Cursor",
}

function metadataString(
  metadata: Record<string, unknown> | null | undefined,
  key: string
): string {
  const value = metadata?.[key]
  return typeof value === "string" ? value.trim() : ""
}

function appLabel(source: string, connectorName: string): string {
  if (connectorName) return connectorName
  const known = APP_LABELS[source]
  if (known) return known
  return source.charAt(0).toUpperCase() + source.slice(1)
}

export interface AgentSourceApp {
  source: string
  label: string
}

/**
 * The chat app an agent fronts, or `null` for an in-app (Ditto) agent.
 * Preference order: the agent's own `metadata.source` / `platform` /
 * `provider`, then its main thread's `source` / `provider`, then a connector
 * connection, then the agent kind (`connector` without any hint).
 */
export function agentSourceApp(
  agent: Pick<ChatAgent, "kind" | "metadata" | "connections">,
  mainSession: Session | undefined
): AgentSourceApp | null {
  const own =
    metadataString(agent.metadata, "source") ||
    metadataString(agent.metadata, "platform") ||
    metadataString(agent.metadata, "provider")
  const sessionMeta = mainSession?.metadata
  const fromSession =
    (sessionMeta?.source?.trim() || sessionMeta?.provider?.trim()) ?? ""
  const connector = agent.connections.find(
    (c) => c.kind === "connector" && !c.revokedAt
  )
  const raw =
    own ||
    fromSession ||
    connector?.name.trim() ||
    (agent.kind === "connector" || connector ? "connector" : "")
  if (!raw || raw.startsWith("inference:")) return null
  const source = raw.toLowerCase()
  const connectorName =
    metadataString(agent.metadata, "connector") ||
    sessionMeta?.connector?.trim() ||
    ""
  return { source, label: appLabel(source, connectorName) }
}

function isEndpointAgent(agent: ChatAgent): boolean {
  return (
    agent.kind === "inference_endpoint" ||
    agentInferenceEndpointId(agent) !== null
  )
}

function isLive(agent: ChatAgent): boolean {
  return !!agent.id && agent.status !== "archived" && agent.status !== "deleted"
}

function byName(a: AgentPickerItem, b: AgentPickerItem): number {
  // Untitled agents sink to the bottom of their group.
  if (!a.name !== !b.name) return a.name ? -1 : 1
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
}

/** Index main threads by agent so a lookup never scans the whole list. */
function mainSessionsByAgent(
  sessions: readonly Session[]
): Map<string, Session> {
  const byId = new Map<string, Session>()
  const byAgent = new Map<string, Session>()
  for (const session of sessions) {
    byId.set(session.id, session)
    if (session.agentId && session.threadKind === "main") {
      byAgent.set(session.agentId, session)
    }
  }
  return new Map<string, Session>([...byId, ...byAgent])
}

export function buildAgentPickerGroups(
  agents: readonly ChatAgent[],
  sessions: readonly Session[],
  options: AgentPickerGroupOptions = {}
): AgentPickerGroup[] {
  const exclude = new Set(options.exclude ?? [])
  const includeMain = options.includeMain ?? true
  const includeEndpoints = options.includeEndpoints ?? true
  const sessionIndex = mainSessionsByAgent(sessions)

  const main: AgentPickerItem[] = []
  const endpoints: AgentPickerItem[] = []
  const ditto: AgentPickerItem[] = []
  const apps = new Map<string, AgentPickerGroup>()
  const seen = new Set<string>()

  for (const agent of agents) {
    if (!isLive(agent) || exclude.has(agent.id) || seen.has(agent.id)) continue
    seen.add(agent.id)
    const item: AgentPickerItem = {
      id: agent.id,
      name: agent.name.trim(),
      kind: agent.kind,
    }
    if (agent.id === MAIN_AGENT_ID || agent.kind === "main") {
      if (includeMain && agent.id === MAIN_AGENT_ID) main.push(item)
      continue
    }
    if (isEndpointAgent(agent)) {
      if (includeEndpoints) endpoints.push(item)
      continue
    }
    const mainSession =
      sessionIndex.get(agent.id) ??
      (agent.mainThreadId ? sessionIndex.get(agent.mainThreadId) : undefined)
    const app = agentSourceApp(agent, mainSession)
    if (!app) {
      ditto.push(item)
      continue
    }
    const key = `app:${app.source}`
    let group = apps.get(key)
    if (!group) {
      group = {
        key,
        kind: "app",
        source: app.source,
        label: app.label,
        items: [],
      }
      apps.set(key, group)
    }
    group.items.push(item)
  }

  if (includeMain && main.length === 0 && !exclude.has(MAIN_AGENT_ID)) {
    main.push({ id: MAIN_AGENT_ID, name: "", kind: "main" })
  }

  const groups: AgentPickerGroup[] = []
  if (main.length > 0) {
    groups.push({
      key: "main",
      kind: "main",
      source: "",
      label: "",
      items: main,
    })
  }
  if (endpoints.length > 0) {
    groups.push({
      key: "endpoints",
      kind: "endpoints",
      source: "",
      label: "",
      items: endpoints.sort(byName),
    })
  }
  if (ditto.length > 0) {
    groups.push({
      key: "ditto",
      kind: "ditto",
      source: "",
      label: "",
      items: ditto.sort(byName),
    })
  }
  const appGroups = [...apps.values()]
    .map((group) => ({ ...group, items: group.items.sort(byName) }))
    .sort(
      (a, b) =>
        b.items.length - a.items.length || a.label.localeCompare(b.label)
    )
  groups.push(...appGroups)
  return groups
}

/** Item names that a search query matches; a matching group label matches all. */
export function filterAgentPickerGroups(
  groups: readonly AgentPickerGroup[],
  query: string,
  labels: { main: string; endpoints: string; ditto: string }
): AgentPickerGroup[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...groups]
  const out: AgentPickerGroup[] = []
  for (const group of groups) {
    const groupLabel = (
      group.kind === "app" ? group.label : labels[group.kind]
    ).toLowerCase()
    if (groupLabel.includes(needle)) {
      out.push(group)
      continue
    }
    const items = group.items.filter((item) => {
      const name = item.id === MAIN_AGENT_ID ? labels.main : item.name
      return name.toLowerCase().includes(needle)
    })
    if (items.length > 0) out.push({ ...group, items })
  }
  return out
}

export type AgentSelectionSummary =
  | { kind: "none" }
  | { kind: "main" }
  | { kind: "agent"; name: string }
  | { kind: "group"; group: AgentPickerGroup; count: number }
  | { kind: "count"; count: number }

/**
 * What the trigger says about a selection: one agent's name, "All Telegram
 * chats (137)" when exactly one whole group is selected, else a count.
 */
export function summarizeAgentSelection(
  groups: readonly AgentPickerGroup[],
  selected: readonly string[]
): AgentSelectionSummary {
  const known = new Map<string, AgentPickerItem>()
  for (const group of groups) {
    for (const item of group.items) known.set(item.id, item)
  }
  const ids = [...new Set(selected)].filter((id) => known.has(id))
  if (ids.length === 0) return { kind: "none" }
  if (ids.length === 1) {
    const item = known.get(ids[0])!
    if (item.id === MAIN_AGENT_ID) return { kind: "main" }
    return { kind: "agent", name: item.name }
  }
  const set = new Set(ids)
  for (const group of groups) {
    if (
      group.kind !== "main" &&
      group.items.length === ids.length &&
      group.items.every((item) => set.has(item.id))
    ) {
      return { kind: "group", group, count: group.items.length }
    }
  }
  return { kind: "count", count: ids.length }
}

/** Selection state of a group header checkbox in `multi` mode. */
export function groupSelectionState(
  group: AgentPickerGroup,
  selected: ReadonlySet<string>
): "all" | "some" | "none" {
  let count = 0
  for (const item of group.items) if (selected.has(item.id)) count += 1
  if (count === 0) return "none"
  return count === group.items.length ? "all" : "some"
}
