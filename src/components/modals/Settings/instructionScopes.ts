import { type ChatAgent } from "@/api/chatAgents"
import { chatProviderName } from "@/components/shell/chatContacts"
import {
  isRouterEndpointAgent,
  routerEndpointName,
} from "@/components/shell/dittoCodeFilter"
import { msg, type useT } from "@/i18n"
import { mainAgentVisibleName } from "@/lib/mainAgentIdentity"
import { mcpHarnessIdentity } from "@/lib/mcpHarness"
import { DITTO_CODE_INSTRUCTION_SCOPE } from "@/lib/settingsDeepLinks"

type Translate = ReturnType<typeof useT>

export type InstructionScopeType =
  | "account"
  | "agent"
  | "conversation"
  | "app"
  | "router"

/** One row of the "Apply to" picker. `id` is what gets loaded and saved. */
export interface InstructionScopeOption {
  id: string
  type: InstructionScopeType
  name: string
  /** What tells this target apart from others with the same name. */
  detail: string
}

const SCOPE_TYPES: readonly { type: InstructionScopeType; label: string }[] = [
  { type: "account", label: msg("Account") },
  { type: "agent", label: msg("Agents") },
  { type: "conversation", label: msg("Conversations") },
  { type: "app", label: msg("Connected apps") },
  { type: "router", label: msg("Ditto Router endpoints") },
]

export const instructionScopeTypeLabel = (
  type: InstructionScopeType,
  t: Translate
): string => t(SCOPE_TYPES.find((entry) => entry.type === type)!.label)

const text = (value: unknown): string =>
  typeof value === "string" ? value.trim() : ""

const same = (a: string, b: string): boolean =>
  a.toLocaleLowerCase() === b.toLocaleLowerCase()

function scopeType(agent: ChatAgent): InstructionScopeType {
  if (isRouterEndpointAgent(agent)) return "router"
  if (agent.kind === "connector") return "conversation"
  if (agent.kind === "mcp") return "app"
  return "agent"
}

/** Where the target lives: its chat app, connection or client, in words. */
function scopeDetail(agent: ChatAgent, name: string): string {
  const provider = text(agent.metadata.provider)
  const parts = [
    chatProviderName(provider) || text(agent.metadata.connector) || provider,
    mcpHarnessIdentity(agent.metadata)?.name ?? "",
    ...agent.connections
      .filter((connection) => !connection.revokedAt)
      .map((connection) => text(connection.name)),
  ]
  const shown: string[] = []
  for (const part of parts) {
    if (
      !part ||
      same(part, "ditto") ||
      same(part, name) ||
      shown.some((seen) => same(seen, part))
    )
      continue
    shown.push(part)
  }
  return shown.slice(0, 2).join(" · ")
}

const labelKey = (option: InstructionScopeOption): string =>
  `${option.name}\n${option.detail}`.toLocaleLowerCase()

/**
 * Adds `more(id)` to every agent row that still reads the same as another.
 * The built-in rows never change; an agent that shares their name does.
 */
function tellApart(
  options: InstructionScopeOption[],
  agents: ReadonlyMap<string, ChatAgent>,
  more: (agent: ChatAgent) => string
): InstructionScopeOption[] {
  const counts = new Map<string, number>()
  for (const option of options)
    counts.set(labelKey(option), (counts.get(labelKey(option)) ?? 0) + 1)
  return options.map((option) => {
    const agent = agents.get(option.id)
    if (!agent || counts.get(labelKey(option)) === 1) return option
    const extra = more(agent)
    return extra
      ? {
          ...option,
          detail: option.detail ? `${option.detail} · ${extra}` : extra,
        }
      : option
  })
}

/**
 * Every target instructions can apply to, grouped by type with the account
 * first. No two rows read the same (DITTO-3244).
 */
export function buildInstructionScopes(
  agents: readonly ChatAgent[],
  t: Translate,
  mainName?: string
): InstructionScopeOption[] {
  let options: InstructionScopeOption[] = [
    { id: "", type: "account", name: t(msg("Your account")), detail: "" },
    {
      id: "main",
      type: "agent",
      name: mainAgentVisibleName(mainName, t(msg("Ditto"))),
      detail: "",
    },
    {
      id: DITTO_CODE_INSTRUCTION_SCOPE,
      type: "agent",
      name: t(msg("Ditto Code")),
      detail: "",
    },
    ...agents.map((agent) => {
      const type = scopeType(agent)
      const name =
        (type === "router" ? routerEndpointName(agent) : agent.name.trim()) ||
        t(msg("Untitled Ditto"))
      return { id: agent.id, type, name, detail: scopeDetail(agent, name) }
    }),
  ]
  const byId = new Map(agents.map((agent) => [agent.id, agent]))
  options = tellApart(options, byId, (agent) =>
    agent.createdAt
      ? t(msg("Created {{date}}"), {
          date: agent.createdAt.toLocaleDateString(undefined, {
            year: "numeric",
            month: "short",
            day: "numeric",
          }),
        })
      : ""
  )
  options = tellApart(options, byId, (agent) =>
    t(msg("ID {{id}}"), { id: agent.id.replace(/[^a-z0-9]/gi, "").slice(-6) })
  )
  options = tellApart(options, byId, (agent) => agent.id)
  return SCOPE_TYPES.flatMap(({ type }) =>
    options.filter((option) => option.type === type)
  )
}

/** Rows whose name, detail or type contain every word of the query. */
export function searchInstructionScopes(
  options: readonly InstructionScopeOption[],
  query: string,
  t: Translate
): InstructionScopeOption[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return options.filter((option) => {
    const haystack = [
      option.name,
      option.detail,
      instructionScopeTypeLabel(option.type, t),
    ]
      .join(" ")
      .toLocaleLowerCase()
    return words.every((word) => haystack.includes(word))
  })
}

/** Who a response style choice reaches, for the type of target selected. */
export function instructionStyleHelp(
  type: InstructionScopeType,
  t: Translate
): string {
  switch (type) {
    case "account":
      return t(
        msg("Default leaves it to Ditto. Agents can override each choice.")
      )
    case "conversation":
      return t(
        msg(
          "Default uses your account's choice. A choice here applies to this conversation only."
        )
      )
    case "app":
      return t(
        msg(
          "Default uses your account's choice. A choice here applies to this connected app only."
        )
      )
    case "router":
      return t(
        msg(
          "Default uses your account's choice. A choice here applies to this endpoint only."
        )
      )
    default:
      return t(
        msg(
          "Default uses your account's choice. A choice here applies to this agent only."
        )
      )
  }
}
