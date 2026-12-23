import { z } from "zod"
import { ChatAgentSchema } from "@/api/chatAgents"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { findStructuredOutputRecord } from "@/lib/structuredToolOutput"

/**
 * Suggested agent teams (backend DITTO-2785, behind `suggest_agents`). Ditto
 * proposes a roster of three to six agents, each with a short reason it fits
 * the person, as the last onboarding step (`POST /api/v5/onboarding/agents`
 * answers with the roster, card included, for `<AgentRosterCard rosterId>`)
 * or from the main agent's `suggest_agents` tool (an `agent_roster` tool
 * result). The card adds entries through `/api/v5/agent-rosters/{id}/agents`,
 * which never adds one twice, so a repeated tap, a reload or a second device
 * all land on the same agent.
 *
 * A roster is live: the person keeps shaping the same team by asking Ditto
 * (`update_agent_roster`), so the card draws the roster's current state by id
 * and a later tool result only marks the change.
 */

const AGENT_ROSTER_KIND = "agent_roster"
const SUGGEST_AGENTS_TOOL = "suggest_agents"
const UPDATE_AGENT_ROSTER_TOOL = "update_agent_roster"

const ROSTER_ID = /^ros_[0-9a-f]{32}$/
const ENTRY_ID = /^[a-z0-9]{8}$/

/** A Paper avatar (PaperAvatar `storedPaperLook`). */
const AgentRosterLookSchema = z.object({
  body: z.number().int().min(0).max(6),
  tint: z.number().int().min(0).max(4),
  eyewear: z.number().int().min(0).max(3),
  headwear: z.number().int().min(0).max(6),
  extra: z.number().int().min(0).max(3),
})

const AgentRosterAgentSchema = z.object({
  id: z.string().regex(ENTRY_ID),
  name: z.string().trim().min(1).max(40),
  role: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(240),
  why: z.string().trim().min(1).max(140),
  welcome: z.string().trim().min(1).max(500),
  avatar: AgentRosterLookSchema,
})
export type AgentRosterAgent = z.infer<typeof AgentRosterAgentSchema>

/** A roster as drawn: the tool result, or the server's kept copy. */
const AgentRosterCardSchema = z.object({
  kind: z.literal(AGENT_ROSTER_KIND),
  version: z.literal(1),
  rosterId: z.string().regex(ROSTER_ID),
  title: z.string().trim().min(1).max(60),
  source: z.enum(["chat", "onboarding", "offer"]).catch("chat"),
  fromTemplates: z.boolean().optional(),
  /** Edits so far (1 = as proposed); the newest revision wins. */
  revision: z.number().int().min(1).optional(),
  // One malformed agent is dropped rather than hiding the others.
  agents: z
    .array(z.unknown())
    .max(6)
    .transform((agents) =>
      agents.flatMap((agent) => {
        const parsed = AgentRosterAgentSchema.safeParse(agent)
        return parsed.success ? [parsed.data] : []
      })
    )
    .pipe(z.array(AgentRosterAgentSchema).min(1)),
})
export type AgentRosterCard = z.infer<typeof AgentRosterCardSchema>

const AgentRosterEntryStatusSchema = z.enum(["available", "added", "removed"])

// An entry's id is the card agent id it stands for: one in another shape could
// never be matched to its agent, which would then read as still available.
const AgentRosterEntrySchema = z.object({
  entryId: z.string().regex(ENTRY_ID),
  status: AgentRosterEntryStatusSchema.catch("available"),
  agentId: z.string().optional(),
  agent: ChatAgentSchema.optional(),
})
export type AgentRosterEntry = z.infer<typeof AgentRosterEntrySchema>

/** A roster's server state; `card` is present when the server kept its text. */
export const AgentRosterStateSchema = z.object({
  rosterId: z.string(),
  source: z.string().default("chat"),
  dismissedAt: z.coerce.date().nullable().default(null),
  card: AgentRosterCardSchema.optional().catch(undefined),
  entries: z.array(AgentRosterEntrySchema).default([]),
  revision: z.number().int().min(1).default(1),
  /** In setup the card confirms an added agent in place of opening it. */
  inSetup: z.boolean().default(false),
})
export type AgentRosterState = z.infer<typeof AgentRosterStateSchema>

const CreateRosterAgentResponseSchema = AgentRosterStateSchema.extend({
  entryId: z.string().regex(ENTRY_ID),
  created: z.boolean(),
})
export type CreateRosterAgentResponse = z.infer<
  typeof CreateRosterAgentResponseSchema
>

/**
 * The roster card in a tool result, or null. Only `suggest_agents` may draw
 * one: the caller passes the backend-stamped origin tool name, never a name
 * read from the output itself.
 */
export function parseAgentRosterResult(
  originToolName: string | undefined,
  value: unknown
): AgentRosterCard | null {
  if (originToolName !== SUGGEST_AGENTS_TOOL) return null
  const record = findStructuredOutputRecord(
    value,
    (record) => record.kind === AGENT_ROSTER_KIND
  )
  const parsed = AgentRosterCardSchema.safeParse(record)
  return parsed.success ? parsed.data : null
}

const AgentRosterChangeSchema = z.object({
  op: z.string(),
  entryId: z.string(),
  summary: z.string().trim().min(1).max(200),
})

/** An `update_agent_roster` result: the roster after the change. */
const AgentRosterUpdateSchema = z.object({
  card: AgentRosterCardSchema,
  changes: z
    .array(z.unknown())
    .default([])
    .transform((changes) =>
      changes.flatMap((change) => {
        const parsed = AgentRosterChangeSchema.safeParse(change)
        return parsed.success ? [parsed.data] : []
      })
    ),
  created: z.array(z.string()).default([]),
  failed: z.array(z.string()).default([]),
})
export type AgentRosterUpdate = z.infer<typeof AgentRosterUpdateSchema>

/**
 * The roster change in an `update_agent_roster` result, or null. As with the
 * card, only that tool's own backend-stamped result counts.
 */
export function parseAgentRosterUpdate(
  originToolName: string | undefined,
  value: unknown
): AgentRosterUpdate | null {
  if (originToolName !== UPDATE_AGENT_ROSTER_TOOL) return null
  const record = findStructuredOutputRecord(
    value,
    (record) => record.kind === AGENT_ROSTER_KIND && record.updated === true
  )
  if (!record) return null
  const parsed = AgentRosterUpdateSchema.safeParse({
    card: record,
    changes: record.changes,
    created: record.created,
    failed: record.failed,
  })
  return parsed.success ? parsed.data : null
}

const rosterUrl = (rosterId: string) =>
  `/api/v5/agent-rosters/${encodeURIComponent(rosterId)}`

/** Adds one entry; the text is used only when the server kept none. */
export function addRosterAgent(
  rosterId: string,
  agent: AgentRosterAgent
): Promise<CreateRosterAgentResponse> {
  return fetchDittoAPIOrThrow(
    `${rosterUrl(rosterId)}/agents`,
    CreateRosterAgentResponseSchema,
    {
      method: "POST",
      body: {
        entryId: agent.id,
        name: agent.name,
        role: agent.role,
        description: agent.description,
        why: agent.why,
        welcome: agent.welcome,
        avatar: agent.avatar,
      },
    }
  )
}

export function dismissAgentRoster(
  rosterId: string
): Promise<AgentRosterState> {
  return fetchDittoAPIOrThrow(
    `${rosterUrl(rosterId)}/dismiss`,
    AgentRosterStateSchema,
    { method: "POST" }
  )
}
