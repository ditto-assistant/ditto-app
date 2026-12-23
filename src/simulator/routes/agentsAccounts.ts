/**
 * Agent accounts (Settings -> Agents): pause, resume, revoke, read access and
 * thread grants. The legacy GET handlers in mockFetchDittoAPI.ts serve
 * `simulatorAgentAccountList()` and `simulatorAgentAccountThreads()`.
 *
 * Imported by mockFetchDittoAPI.ts: keep this module free of imports from it.
 */
import { simulatorTimestamp } from "../mockChatState"
import { isEmptyAccountScenario } from "../simulatorScenario"
import { failure, route, type SimulatorRoute } from "./router"

const nowISO = () => new Date().toISOString()

type SimulatorAgentAccount = {
  id: string
  agentUserID: string
  agentCaller: string
  status: "active" | "paused" | "revoked"
  readonly: boolean
  readScope: "all" | "restricted"
  claimedAt: string
  lastUsedAt: string
  threadGrantCount: number
}

// The completely empty account has claimed no coding agent yet.
const agentAccounts: SimulatorAgentAccount[] = isEmptyAccountScenario()
  ? []
  : [
      {
        id: "sim-account-1",
        agentUserID: "agent-user-1",
        agentCaller: "Research agent",
        status: "active",
        readonly: false,
        readScope: "restricted",
        claimedAt: simulatorTimestamp,
        lastUsedAt: simulatorTimestamp,
        threadGrantCount: 1,
      },
      {
        id: "sim-account-2",
        agentUserID: "agent-user-2",
        agentCaller: "Writing agent",
        status: "paused",
        readonly: true,
        readScope: "all",
        claimedAt: simulatorTimestamp,
        lastUsedAt: simulatorTimestamp,
        threadGrantCount: 0,
      },
    ]
const threadGrants = new Map<string, string[]>([["sim-account-1", ["main"]]])

/** Served by the legacy GET /api/v5/agents handler in mockFetchDittoAPI.ts. */
export const simulatorAgentAccountList = () =>
  agentAccounts.map((account) => ({ ...account }))

/** Served by the legacy GET /api/v5/agents/{id}/threads handler. */
export const simulatorAgentAccountThreads = (agentId: string) => [
  ...(threadGrants.get(agentId) ?? []),
]

function patchAccount(id: string, patch: Partial<SimulatorAgentAccount>) {
  const account = agentAccounts.find((candidate) => candidate.id === id)
  if (!account) return failure(404, "This agent no longer exists.")
  if (account.status === "revoked" && patch.status !== "revoked")
    return failure(409, "This agent was revoked and can't be changed.")
  Object.assign(account, patch)
  return { ...account }
}

export const agentAccountRoutes: SimulatorRoute[] = [
  route("POST", "/api/v5/agents/:agentId/pause", ({ params }) =>
    patchAccount(params.agentId, { status: "paused" })
  ),
  route("POST", "/api/v5/agents/:agentId/resume", ({ params }) =>
    patchAccount(params.agentId, { status: "active", lastUsedAt: nowISO() })
  ),
  route("POST", "/api/v5/agents/:agentId/revoke", ({ params }) =>
    patchAccount(params.agentId, { status: "revoked" })
  ),
  route("PATCH", "/api/v5/agents/:agentId", ({ params, body }) => {
    const patch: Partial<SimulatorAgentAccount> = {}
    if (typeof body.readonly === "boolean") patch.readonly = body.readonly
    if (body.readScope === "all" || body.readScope === "restricted")
      patch.readScope = body.readScope
    return patchAccount(params.agentId, patch)
  }),
  route("PUT", "/api/v5/agents/:agentId/threads", ({ params, body }) => {
    const account = agentAccounts.find(
      (candidate) => candidate.id === params.agentId
    )
    if (!account) return failure(404, "This agent no longer exists.")
    const threadIds = Array.isArray(body.threadIds)
      ? [
          ...new Set(
            body.threadIds.filter(
              (id): id is string => typeof id === "string" && id.length > 0
            )
          ),
        ]
      : []
    threadGrants.set(account.id, threadIds)
    account.threadGrantCount = threadIds.length
    return { threadIds }
  }),
]
