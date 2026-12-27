import { z } from "zod"
import { normalizeConnectSlug } from "@/lib/composioConnectFlow"
import { findStructuredOutputRecord } from "@/lib/structuredToolOutput"

/** The tool allowed to produce this card for a built-in app (backend trust binding too). */
export const OFFER_ACCOUNT_CONNECTION_TOOL = "offer_account_connection"

/** The one tool allowed to produce this card for a remote MCP server (DITTO-2575). */
export const CONNECT_MCP_SERVER_TOOL = "connect_mcp_server"

const KIND = "connector_account_action"

const ConnectorAccountActionSchema = z
  .object({
    kind: z.literal(KIND),
    action: z.enum(["add_account", "reconnect", "connect"]),
    app: z.object({
      source: z.enum(["google", "composio", "app", "mcp"]),
      slug: z.string().min(1).max(80),
      name: z.string().trim().min(1).max(200),
      provider: z.string().max(80).optional().default(""),
    }),
    account: z
      .object({
        accountId: z.string().min(1).max(400),
        connectionId: z.string().min(1).max(200),
        name: z.string().max(200).optional().default(""),
        email: z.string().max(320).optional().default(""),
      })
      .optional(),
    // A remote MCP server row the caller owns; the backend created or reused
    // it for this person (connect_mcp_server).
    mcp: z
      .object({
        serverId: z.string().min(1).max(200),
        url: z.string().url().max(2048).startsWith("https://"),
      })
      .optional(),
  })
  // An MCP card may carry any action: connect_mcp_server sends "connect" for
  // a first sign-in, "reconnect" for a row whose sign-in expired and
  // "add_account" for a second account. Each one signs in to the card's own
  // server row (mcp.serverId), so one OAuth start serves all three; only the
  // copy differs.
  .refine(
    (card) =>
      card.app.source === "mcp" ||
      card.action === "add_account" ||
      (card.action === "reconnect" && !!card.account),
    { message: "a reconnect names its account" }
  )
  .refine(
    (card) =>
      (card.app.source === "mcp") ===
        (!!card.mcp && card.mcp.serverId === card.app.slug) &&
      (card.action !== "connect" || card.app.source === "mcp"),
    { message: "an MCP card names its own server, and only it connects" }
  )
  .refine(
    (card) =>
      card.app.source !== "composio" ||
      normalizeConnectSlug(card.app.slug) === card.app.slug,
    { message: "composio slug must be canonical" }
  )
  .refine((card) => card.app.source !== "app" || card.app.provider !== "", {
    message: "a native app names its provider",
  })

export type ConnectorAccountAction = z.infer<
  typeof ConnectorAccountActionSchema
>

/**
 * Parses the card offer_account_connection or connect_mcp_server returns.
 * Only those tools' results may become this card, and each only its own kind
 * of account: a lookalike `kind` from any other tool is data.
 */
export function parseConnectorAccountAction(
  toolName: string | undefined,
  value: unknown
): ConnectorAccountAction | undefined {
  if (
    toolName !== OFFER_ACCOUNT_CONNECTION_TOOL &&
    toolName !== CONNECT_MCP_SERVER_TOOL
  )
    return undefined
  const record = findStructuredOutputRecord(
    value,
    (record) => record.kind === KIND
  )
  const parsed = ConnectorAccountActionSchema.safeParse(record)
  if (!parsed.success) return undefined
  const fromMcpTool = toolName === CONNECT_MCP_SERVER_TOOL
  return (parsed.data.app.source === "mcp") === fromMcpTool
    ? parsed.data
    : undefined
}
