/**
 * Two fictional companies for the "One team of agents" launch film
 * (.agents/skills/demo-video/examples/agent-team):
 *
 * `?scenario=agent-team-law` is a small law firm: one Space per client, all
 * started from the firm's "New client" Space template. A lawyer has messaged
 * the Harbor Bakery Space's agent from Claude.
 *
 * `?scenario=agent-team-software` is a software company: dev and go-to-market
 * agents side by side. The founder has messaged the launch agent from ChatGPT.
 *
 * Both have Jira, Slack and the company's own MCP server connected to the
 * person's own Ditto. Every company, person and number is made up.
 */
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import type { Memory } from "@/types/memory"
import { simulatorScenario } from "../simulatorScenario"

export const isAgentTeamLaw = () => simulatorScenario() === "agent-team-law"
export const isAgentTeamSoftware = () =>
  simulatorScenario() === "agent-team-software"
export const isAgentTeamScenario = () =>
  isAgentTeamLaw() || isAgentTeamSoftware()

const DAY = "2026-12-22"
const at = (time: string) => `${DAY}T${time}:00.000Z`

export const agentTeamCompanyName = () =>
  isAgentTeamLaw() ? "Quillmarsh Law" : "Fernhollow Software"

/** The firm's client Spaces, newest first. The template's source is last. */
export const LAW_SPACES = [
  { id: "harbor", name: "Harbor Bakery" },
  { id: "okafor", name: "Okafor Estate" },
  { id: "brightline", name: "Brightline Dental" },
  { id: "client-template", name: "Client starter" },
].map((space) => ({
  ...space,
  appID: `sim-law-${space.id}`,
  kgID: `app_sim_law_${space.id.replace("-", "_")}`,
}))

const CLIENT_AGENTS = [
  "Matter lead",
  "Contract review",
  "Deadline tracker",
  "Client updates",
]

const SOFTWARE_AGENTS = [
  "Launch lead",
  "Bug triage",
  "Code review",
  "Release notes",
  "Sales ops",
  "Customer success",
]

type AgentRow = Pick<
  ChatAgent,
  "id" | "kind" | "name" | "mainThreadId" | "pinned"
> &
  Partial<Pick<ChatAgent, "kgId" | "lastActivityAt">>

const slug = (name: string) => name.toLowerCase().replaceAll(" ", "-")

/** One agent and its main thread, the way the backend stores a pair. */
const agentWithThread = (name: string, index: number, kgId?: string) => {
  const id = `sim-team-${kgId ? `${kgId}-` : ""}${slug(name)}`
  const seen = at(`${17 - index}:20`)
  const agent: AgentRow = {
    id,
    kind: "chat",
    name,
    mainThreadId: `${id}-main`,
    pinned: false,
    lastActivityAt: new Date(seen),
    ...(kgId ? { kgId } : {}),
  }
  const session: Session = {
    id: `${id}-main`,
    type: "chat",
    title: name,
    status: "active",
    pinned: false,
    metadata: kgId ? { kgId } : {},
    agentId: id,
    threadKind: "main",
    createdAt: at("09:00"),
    updatedAt: seen,
  } as Session
  return { agent, session }
}

const exchange = (
  id: string,
  harness: "chatgpt" | "claude",
  ask: string,
  answer: string
): Memory => ({
  id,
  score: 1,
  timestamp: new Date(at("17:20")),
  vector_distance: 0.82,
  depth: 0,
  input: [{ type: "text", content: ask }],
  output: [{ type: "text", content: answer }],
  messageOrigin: "mcp",
  metadata: { _dittoMCPSender: { harness } },
})

export const LAW_QUESTION = "What's due next for Harbor Bakery?"
export const SOFTWARE_REQUEST =
  "Move the launch post to Thursday and tell me what changes."

export function agentTeamFixture() {
  const rows = isAgentTeamLaw()
    ? LAW_SPACES.flatMap((space) =>
        CLIENT_AGENTS.map((name, i) => agentWithThread(name, i, space.kgID))
      )
    : SOFTWARE_AGENTS.map((name, i) => agentWithThread(name, i))
  const conversations = new Map<string, Memory[]>(
    rows.map(({ session }) => [session.id, []])
  )
  const first = rows[0]?.session.id
  if (first)
    conversations.set(first, [
      isAgentTeamLaw()
        ? exchange(
            "sim-team-law-turn",
            "claude",
            LAW_QUESTION,
            "**Lease renewal notice, January 15.** The draft is ready for your review.\n\nAfter that, the supplier contract renews on February 1."
          )
        : exchange(
            "sim-team-software-turn",
            "chatgpt",
            SOFTWARE_REQUEST,
            "Done. The plan now says **Thursday**.\n\n- Release notes: due Wednesday\n- Customer email: moves to Thursday\n- Sales deck: no change"
          ),
    ])
  return { rows, conversations }
}

/** Jira for the connected-app catalog; Slack is a native Ditto connection. */
export const agentTeamJiraApp = () => ({
  slug: "jira",
  name: "Jira",
  description: "Search, create and update issues and projects.",
  categories: ["Developer tools", "Project management"],
  toolCount: 167,
  triggerCount: 0,
  authSchemes: ["OAUTH2"],
  noAuth: false,
  iconUrl: "https://logos.composio.dev/api/jira",
  source: "composio",
  connections: [
    {
      id: "sim-team-jira",
      status: "ACTIVE",
      alias: "maya@example.com",
      label: "Work",
      identity: { email: "maya@example.com", name: "Maya Rivera" },
    },
  ],
  connectionStatus: "connected",
  maxConnections: 10,
})

/** The company's own MCP server, added to the person's own Ditto. */
export const agentTeamMcpServer = () =>
  isAgentTeamLaw()
    ? {
        name: "Quillmarsh Case Files",
        description: "Matters, filings and court dates",
        config: { url: "https://mcp.quillmarsh.example/mcp" },
      }
    : {
        name: "Fernhollow Admin",
        description: "Accounts, plans and usage",
        config: { url: "https://mcp.fernhollow.example/mcp" },
      }
