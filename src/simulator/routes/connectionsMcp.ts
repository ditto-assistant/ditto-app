/**
 * Settings → MCP servers. The list and create calls are answered by the legacy
 * `/api/v2/mcp/servers` block in mockFetchDittoAPI.ts, which reads and writes
 * this same store, so a server created there can be opened, edited, toggled,
 * deleted and asked for its tools here.
 *
 * The store starts empty on purpose: the simulator stability harness drives the
 * MCP tab from that state (server form, cold query reset), and a seeded list
 * would shift the panel it measures.
 */
import { SIMULATOR_USER_ID } from "../simulatorConfig"
import { failure, route, type SimulatorRoute } from "./router"

type McpConfig = {
  url?: string
  headers?: Record<string, string>
  auth_type?: "headers" | "oauth"
}

export type SimulatorMcpServer = {
  id: string
  user_id: string
  name: string
  description?: string
  transport: "sse" | "streamable_http"
  config: McpConfig
  enabled: boolean
  created_at: string
  updated_at: string
  last_used_at?: string | null
  metadata?: Record<string, unknown>
  oauth_status?: "not_connected" | "connected" | "expired"
}

type McpTool = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

const MCP_BASE_TIME = Date.parse("2026-09-24T15:00:00.000Z")

let mcpServers: SimulatorMcpServer[] = []
let mcpServerCounter = 0
let mcpClockTicks = 0

/** Advances a fixed demo clock so created/updated stamps stay deterministic. */
const nextMcpTimestamp = () =>
  new Date(MCP_BASE_TIME + ++mcpClockTicks * 60_000).toISOString()

const cloneServer = (server: SimulatorMcpServer): SimulatorMcpServer => ({
  ...server,
  config: {
    ...server.config,
    ...(server.config.headers ? { headers: { ...server.config.headers } } : {}),
  },
  ...(server.metadata ? { metadata: { ...server.metadata } } : {}),
})

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {}

const readConfig = (value: unknown): McpConfig => {
  const raw = asRecord(value)
  const config: McpConfig = {}
  if (typeof raw.url === "string") config.url = raw.url
  if (raw.headers && typeof raw.headers === "object") {
    config.headers = Object.fromEntries(
      Object.entries(raw.headers as Record<string, unknown>).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string"
      )
    )
  }
  if (raw.auth_type === "oauth" || raw.auth_type === "headers") {
    config.auth_type = raw.auth_type
  }
  return config
}

const withOAuthStatus = (server: SimulatorMcpServer): SimulatorMcpServer => {
  if (server.config.auth_type === "oauth") {
    return { ...server, oauth_status: server.oauth_status ?? "not_connected" }
  }
  const { oauth_status: _dropped, ...rest } = server
  return rest
}

export function listSimulatorMcpServers(): SimulatorMcpServer[] {
  return mcpServers.map(cloneServer)
}

export function createSimulatorMcpServer(
  body: unknown
): SimulatorMcpServer | null {
  const input = asRecord(body)
  const name = typeof input.name === "string" ? input.name.trim() : ""
  if (!name) return null
  const now = nextMcpTimestamp()
  const server = withOAuthStatus({
    id: `sim-mcp-server-${++mcpServerCounter}`,
    user_id: SIMULATOR_USER_ID,
    name,
    ...(typeof input.description === "string" && input.description
      ? { description: input.description }
      : {}),
    transport:
      input.transport === "streamable_http" ? "streamable_http" : "sse",
    config: readConfig(input.config),
    enabled: input.enabled !== false,
    created_at: now,
    updated_at: now,
    last_used_at: null,
    ...(input.metadata && typeof input.metadata === "object"
      ? { metadata: { ...(input.metadata as Record<string, unknown>) } }
      : {}),
  })
  mcpServers = [...mcpServers, server]
  return cloneServer(server)
}

/** Test hook: return the store to its first-load state. */
export function resetSimulatorMcpServers(): void {
  mcpServers = []
  mcpServerCounter = 0
  mcpClockTicks = 0
}

const findServer = (id: string) => mcpServers.find((server) => server.id === id)

const replaceServer = (next: SimulatorMcpServer) => {
  mcpServers = mcpServers.map((server) =>
    server.id === next.id ? next : server
  )
  return cloneServer(next)
}

const notFound = () => failure(404, "MCP server not found")

const objectSchema = (
  properties: Record<string, { type: string; description: string }>,
  required: string[]
) => ({ type: "object", properties, required })

const TOOLSETS: Array<{ match: RegExp; tools: McpTool[] }> = [
  {
    match: /ephemeris/,
    tools: [
      {
        name: "forecast",
        description: "Simulator fixture: probabilistic time-series forecast.",
        inputSchema: objectSchema(
          {
            mode: {
              type: "string",
              description: "explicit, route or ensemble",
            },
            series: { type: "array", description: "Time-series observations" },
            horizon: { type: "integer", description: "Forecast steps" },
            idempotency_key: {
              type: "string",
              description: "Retained request key",
            },
          },
          ["mode", "series"]
        ),
      },
      ...["list_models", "get_balance", "get_usage"].map((name) => ({
        name,
        description: `Simulator fixture: ${name}.`,
        inputSchema: objectSchema({}, []),
      })),
    ],
  },
  {
    match: /figma/,
    tools: [
      {
        name: "get_design_context",
        description:
          "Read the layout, styles and components used in a Figma frame.",
        inputSchema: objectSchema(
          {
            fileKey: { type: "string", description: "Figma file key" },
            nodeId: { type: "string", description: "Frame or layer id" },
          },
          ["fileKey", "nodeId"]
        ),
      },
      {
        name: "get_variable_defs",
        description: "List the color, spacing and type variables a frame uses.",
        inputSchema: objectSchema(
          { fileKey: { type: "string", description: "Figma file key" } },
          ["fileKey"]
        ),
      },
      {
        name: "get_screenshot",
        description: "Render a frame to an image for review.",
        inputSchema: objectSchema(
          { nodeId: { type: "string", description: "Frame id" } },
          ["nodeId"]
        ),
      },
    ],
  },
  {
    match: /linear/,
    tools: [
      {
        name: "list_issues",
        description: "Find issues by team, state, assignee or label.",
        inputSchema: objectSchema(
          { query: { type: "string", description: "Search text or filter" } },
          []
        ),
      },
      {
        name: "create_issue",
        description: "Open a new issue in a Linear team.",
        inputSchema: objectSchema(
          {
            teamId: { type: "string", description: "Team to file under" },
            title: { type: "string", description: "Issue title" },
          },
          ["teamId", "title"]
        ),
      },
      {
        name: "update_issue",
        description: "Change an issue's state, assignee or priority.",
        inputSchema: objectSchema(
          { id: { type: "string", description: "Issue id" } },
          ["id"]
        ),
      },
    ],
  },
  {
    match: /notion/,
    tools: [
      {
        name: "search",
        description: "Search pages and databases in the workspace.",
        inputSchema: objectSchema(
          { query: { type: "string", description: "Search text" } },
          ["query"]
        ),
      },
      {
        name: "fetch_page",
        description: "Read a page with its blocks.",
        inputSchema: objectSchema(
          { pageId: { type: "string", description: "Page id" } },
          ["pageId"]
        ),
      },
    ],
  },
  {
    match: /github/,
    tools: [
      {
        name: "search_code",
        description: "Search code across the repositories you can read.",
        inputSchema: objectSchema(
          { query: { type: "string", description: "Code search query" } },
          ["query"]
        ),
      },
      {
        name: "get_pull_request",
        description: "Read a pull request with its review comments.",
        inputSchema: objectSchema(
          {
            repo: { type: "string", description: "owner/name" },
            number: { type: "number", description: "Pull request number" },
          },
          ["repo", "number"]
        ),
      },
    ],
  },
]

const DEFAULT_TOOLS: McpTool[] = [
  {
    name: "search",
    description: "Search the documents this server indexes.",
    inputSchema: objectSchema(
      { query: { type: "string", description: "What to look for" } },
      ["query"]
    ),
  },
  {
    name: "fetch",
    description: "Read one document by id.",
    inputSchema: objectSchema(
      { id: { type: "string", description: "Document id" } },
      ["id"]
    ),
  },
]

const toolsFor = (server: SimulatorMcpServer): McpTool[] => {
  const haystack = `${server.name} ${server.config.url ?? ""}`.toLowerCase()
  return (
    TOOLSETS.find((toolset) => toolset.match.test(haystack))?.tools ??
    DEFAULT_TOOLS
  )
}

export const mcpServerRoutes: SimulatorRoute[] = [
  // Fixture only: no provider traffic or real credential validation.
  route("POST", "/api/v2/mcp/ephemeris/validate", ({ body }) => {
    if (body.api_key !== "pc_live_simulator")
      return failure(401, "Use the simulator-only key pc_live_simulator.")
    return { connected: true }
  }),
  route("POST", "/api/v2/mcp/servers/:id/ephemeris/validate", ({ params }) => {
    const server = findServer(params.id)
    if (!server) return notFound()
    if (!server.enabled)
      return failure(409, "Enable the Cascade Ephemeris server first.")
    if (
      server.config.url?.replace(/\/+$/, "") !==
      "https://ephemeris.cascade.industries/api/mcp"
    )
      return failure(400, "This server does not point at Cascade Ephemeris.")
    if (server.config.headers?.Authorization !== "Bearer pc_live_simulator")
      return failure(401, "Use the simulator-only key pc_live_simulator.")
    return { connected: true }
  }),
  route("GET", "/api/v2/mcp/servers/:id/tools", ({ params }) => {
    const server = findServer(params.id)
    if (!server) return notFound()
    if (
      server.config.auth_type === "oauth" &&
      server.oauth_status !== "connected"
    ) {
      return failure(409, "Sign in to this server to load its tools.")
    }
    return { tools: toolsFor(server) }
  }),

  // Real MCP OAuth hands the popup to the provider's consent page, which the
  // demo cannot reach. Answer with a clear refusal instead: the settings tab
  // closes the popup it opened and shows this message in a toast.
  route("POST", "/api/v2/mcp/servers/:id/oauth/start", ({ params }) => {
    if (!findServer(params.id)) return notFound()
    return failure(
      403,
      "Signing in to MCP servers is turned off in this demo. Header authentication works."
    )
  }),

  route("DELETE", "/api/v2/mcp/servers/:id/oauth", ({ params }) => {
    const server = findServer(params.id)
    if (!server) return notFound()
    replaceServer(
      withOAuthStatus({
        ...server,
        oauth_status: undefined,
        updated_at: nextMcpTimestamp(),
      })
    )
    return { success: true, message: "OAuth connection removed" }
  }),

  route("GET", "/api/v2/mcp/servers/:id", ({ params }) => {
    const server = findServer(params.id)
    return server ? cloneServer(server) : notFound()
  }),

  route("PATCH", "/api/v2/mcp/servers/:id", ({ params, body }) => {
    const server = findServer(params.id)
    if (!server) return notFound()
    const next: SimulatorMcpServer = {
      ...server,
      updated_at: nextMcpTimestamp(),
    }
    if (typeof body.name === "string" && body.name.trim()) {
      next.name = body.name.trim()
    }
    if (typeof body.description === "string") {
      next.description = body.description
    }
    if (typeof body.enabled === "boolean") next.enabled = body.enabled
    if (body.config && typeof body.config === "object") {
      next.config = readConfig(body.config)
    }
    if (body.metadata && typeof body.metadata === "object") {
      next.metadata = { ...(body.metadata as Record<string, unknown>) }
    }
    return replaceServer(withOAuthStatus(next))
  }),

  route("DELETE", "/api/v2/mcp/servers/:id", ({ params }) => {
    if (!findServer(params.id)) return notFound()
    mcpServers = mcpServers.filter((server) => server.id !== params.id)
    return { success: true, message: "MCP server deleted" }
  }),
]
