/**
 * Smaller agent surfaces: in-chat approval cards (Composio actions, held tool
 * calls, browser actions), the live remote browser, the chat-command REST
 * fallback, company tool access requests, WhatsApp history backfill and
 * project deletion from Files.
 */
import { SIMULATOR_EMAIL } from "../simulatorConfig"
import {
  simulatorArtifactsSnapshot,
  updateSimulatorArtifacts,
} from "../mockFetchDittoAPI"
import { simulatorTemplateProjects } from "./agentsAppTemplates"
import { failure, route, type SimulatorRoute } from "./router"

const USER = "/api/v2/users/:userId"
const HOUR_MS = 60 * 60 * 1000
const nowISO = () => new Date().toISOString()
const text = (value: unknown) => (typeof value === "string" ? value : "")

// --- Composio action proposals ------------------------------------------------

type ComposioProposal = {
  proposalId: string
  status: "pending" | "executing" | "approved" | "denied" | "failed" | "expired"
  toolkitSlug: string
  appName: string
  toolSlug: string
  actionName: string
  account?: string
  arguments: Record<string, unknown>
  result?: unknown
  error?: string
  expiresAt: string
  executedAt?: string
  createdAt: string
}

const composioProposals = new Map<string, ComposioProposal>()

/**
 * A card can only exist for a proposal the assistant made, so an id the demo
 * has not seen yet is answered as the pending draft email it most often is.
 */
function composioProposal(proposalId: string): ComposioProposal {
  const existing = composioProposals.get(proposalId)
  if (existing) return existing
  const createdAt = nowISO()
  const proposal: ComposioProposal = {
    proposalId,
    status: "pending",
    toolkitSlug: "gmail",
    appName: "Gmail",
    toolSlug: "GMAIL_SEND_EMAIL",
    actionName: "Send email",
    account: SIMULATOR_EMAIL,
    arguments: {
      recipient_email: "priya@northstar.example",
      subject: "Launch checklist for Thursday",
      body: "Hi Priya, the checklist is attached. The only open item is the rollback owner. Can you confirm by Wednesday?",
    },
    expiresAt: new Date(Date.parse(createdAt) + HOUR_MS).toISOString(),
    createdAt,
  }
  composioProposals.set(proposalId, proposal)
  return proposal
}

function decideComposio(proposalId: string, approve: boolean) {
  const proposal = composioProposal(proposalId)
  if (proposal.status !== "pending")
    return failure(409, "This action was already decided.")
  if (approve) {
    Object.assign(proposal, {
      status: "approved",
      executedAt: nowISO(),
      result: { successful: true, messageId: `sim-gmail-${proposalId}` },
    })
  } else {
    proposal.status = "denied"
  }
  return { ...proposal }
}

// --- Held tool calls ---------------------------------------------------------

// The simulator parks no tool calls (the legacy GET /tool-approvals list is
// empty on purpose), so any decision is on a call that has already settled.
const settledToolApproval = () =>
  failure(404, "This call was already answered or has expired.")

// --- Remote browser ----------------------------------------------------------

// The live view is a cross-origin Browserbase iframe served from the API host,
// which the demo cannot stand up, so the surface shows its own "couldn't open"
// state with a retry instead of an iframe pointing at a real server.
const browserUnavailable = () =>
  failure(403, "The live browser isn't available in the demo.")

let accessRequestCounter = 0

export const agentMiscRoutes: SimulatorRoute[] = [
  route("GET", `${USER}/composio/actions/:proposalId`, ({ params }) => ({
    ...composioProposal(params.proposalId),
  })),
  route("POST", `${USER}/composio/actions/:proposalId/approve`, ({ params }) =>
    decideComposio(params.proposalId, true)
  ),
  route("POST", `${USER}/composio/actions/:proposalId/deny`, ({ params }) =>
    decideComposio(params.proposalId, false)
  ),

  route("POST", "/api/v5/tool-approvals/:id/approve", settledToolApproval),
  route("POST", "/api/v5/tool-approvals/:id/reject", settledToolApproval),

  route("POST", "/api/v5/browser/sessions", browserUnavailable),
  route("GET", "/api/v5/browser/sessions/current/tabs", () => ({ tabs: [] })),
  // Live remote coding sessions (RemoteSessions). None are running in the
  // simulator; answering keeps the sidebar from reporting a refresh failure.
  route("GET", "/api/v5/sessions/active", () => ({ sessions: [] })),
  route(
    "POST",
    "/api/v5/browser/sessions/current/tabs/:tabID/activate",
    browserUnavailable
  ),
  route(
    "POST",
    "/api/v5/browser/sessions/current/clipboard/:operation",
    ({ params, body }) =>
      params.operation === "paste"
        ? { text: text(body.text) }
        : params.operation === "copy"
          ? { text: "" }
          : failure(400, "Unknown clipboard operation.")
  ),
  // An agent's "confirm before I submit" card for a browser step.
  route("POST", "/api/v5/browser/actions/:token/confirm", () => ({
    success: true,
    status: "confirmed",
    page: {
      title: "Order confirmed",
      url: "https://shop.example.com/orders/confirmation",
    },
  })),

  // The chat socket is simulated in-page and always answers commands itself;
  // this REST fallback only runs while it reconnects, so ask for a retry.
  route("POST", "/api/v5/agents/chat/commands", ({ body }) => ({
    type: "command.nack",
    commandID: text(body.commandID),
    error: "Reconnecting to chat. Try again in a moment.",
    code: "socket_reconnecting",
    retryable: true,
  })),

  route("POST", `${USER}/agent-tools/connections/:connectionId/request`, () => {
    accessRequestCounter += 1
    return {
      id: `sim-access-request-${accessRequestCounter}`,
      status: "pending",
    }
  }),

  // The demo's WhatsApp chats already hold their history.
  route(
    "POST",
    "/api/v5/users/:uid/connector-threads/:sessionID/backfill-whatsapp",
    () => ({ imported: 0 })
  ),

  route(
    "DELETE",
    "/api/v5/agents/:agentId/projects/:projectDir",
    ({ params }) => {
      const inProject = (artifact: {
        agentId: string
        metadata: Record<string, unknown>
      }) =>
        (artifact.agentId || "main") === params.agentId &&
        artifact.metadata?.projectDir === params.projectDir
      const template = simulatorTemplateProjects.get(params.projectDir)
      const fromTemplate =
        template?.agentId === params.agentId &&
        simulatorTemplateProjects.delete(params.projectDir)
      const deleted =
        simulatorArtifactsSnapshot().filter(inProject).length +
        (fromTemplate ? Number(template?.fileCount) : 0)
      if (deleted === 0) return failure(404, "This project no longer exists.")
      updateSimulatorArtifacts((artifacts) =>
        artifacts.filter((artifact) => !inProject(artifact))
      )
      return { deleted }
    }
  ),
]
