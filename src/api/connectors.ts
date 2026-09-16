import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// How a connector authenticates. Drives which credential form the Connections
// tab renders for a given provider.
//   token        → a bearer/user token
//   phone        → phone number + login code (Telegram)
//   oauth        → server-driven redirect flow (Slack, Discord; no inline form)
//   cookies      → paste the provider's signed-in web cookies to pair as a
//                  companion device, then confirm on the phone (Google
//                  Messages' Google Account pairing)
//   qr           → scan a QR to link a device (WhatsApp, Google Messages)
//   unknown      → a kind this build predates; that one card degrades
//
// Deliberately not a bare enum: the catalog is a single array, so one
// unrecognized value would fail the whole parse and blank the ENTIRE
// Connections tab. That is not hypothetical — dropping "app_password" from the
// frontend while a backend still advertised it did exactly that, and any
// backend that adds a kind before the frontend ships would do it again.
// Degrade the one connector instead of the page; `unknown` has no form branch,
// so it renders read-only and existing switches stay exhaustive.
export const ConnectorAuthKindSchema = z
  .enum(["token", "phone", "oauth", "cookies", "qr", "unknown"])
  .catch("unknown")
export type ConnectorAuthKind = z.infer<typeof ConnectorAuthKindSchema>

// ToS/ban exposure of linking an account, surfaced as a badge on scaffolds.
export const ConnectorRiskSchema = z.enum(["low", "medium", "high"])
export type ConnectorRisk = z.infer<typeof ConnectorRiskSchema>

// A connector the backend can connect to (the catalog entry). `logoKey` is the
// brand key the UI resolves to a logo (see ConnectorLogo); it falls back to
// `id` when absent. `enabled`/`comingSoon` gate whether the UI shows a real
// connect form or a "coming soon" state, and the setup/risk fields render the
// scaffold's guidance.
export const ConnectorSchema = z.object({
  id: z.string(),
  name: z.string(),
  authKind: ConnectorAuthKindSchema,
  // Every auth flow the connector accepts, preferred first, when it offers
  // more than one (Google Messages: Google Account pairing, then the QR link
  // as a fallback). Empty means `authKind` is the only flow.
  authMethods: z
    .array(ConnectorAuthKindSchema)
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  logoKey: z.string().optional().default(""),
  description: z.string().optional().default(""),
  enabled: z.boolean().optional().default(true),
  comingSoon: z.boolean().optional().default(false),
  officialApi: z.boolean().optional().default(false),
  risk: ConnectorRiskSchema.optional(),
  setupSummary: z.string().optional().default(""),
  setupUrl: z.string().optional().default(""),
})
export type Connector = z.infer<typeof ConnectorSchema>

/**
 * The auth flows the Connections tab can offer for a connector, preferred
 * first. `authKind` always leads; `authMethods` adds the fallbacks. Kinds this
 * build doesn't know how to render are dropped so an unknown fallback can't
 * become a dead button.
 */
export function connectorAuthMethods(
  connector: Connector
): ConnectorAuthKind[] {
  const methods: ConnectorAuthKind[] = []
  for (const kind of [connector.authKind, ...connector.authMethods]) {
    if (kind === "unknown" || methods.includes(kind)) continue
    methods.push(kind)
  }
  return methods
}

export const ConnectorListSchema = z.object({
  connectors: z
    .array(ConnectorSchema)
    .nullable()
    .transform((v) => v ?? []),
})

export const ConnectionStatusSchema = z.enum([
  "active",
  "error",
  "disconnected",
  "pending",
])
export type ConnectionStatus = z.infer<typeof ConnectionStatusSchema>

// A live connection between the user and a chat app. Each connection becomes a
// per-app agent (its own knowledge graph `graphId` + `agentId`) the user can
// talk to. Counts/timestamps are tolerant of older/partial backend responses.
export const ConnectionSchema = z.object({
  id: z.string(),
  provider: z.string(),
  name: z.string().optional().default(""),
  displayName: z.string().optional().default(""),
  status: ConnectionStatusSchema,
  graphId: z.string().optional().default(""),
  agentId: z.string().optional().default(""),
  messageCount: z
    .number()
    .int()
    .nonnegative()
    .nullable()
    .optional()
    .transform((v) => v ?? 0),
  lastSyncedAt: z.coerce.date().nullable().optional(),
  lastError: z.string().optional().default(""),
  logoKey: z.string().optional().default(""),
})
export type Connection = z.infer<typeof ConnectionSchema>

export const ConnectionListSchema = z.object({
  connections: z
    .array(ConnectionSchema)
    .nullable()
    .transform((v) => v ?? []),
})

// A single connection wrapper — sync returns the affected connection.
export const ConnectionEnvelopeSchema = z.object({
  connection: ConnectionSchema,
})

// An interactive-auth challenge (e.g. Telegram's login code, then a 2FA
// password). `state` is an opaque, server-encrypted token the client echoes
// back under creds["_state"] on the next connect call.
export const ChallengeSchema = z.object({
  field: z.string(),
  // "code" | "password" | "text" | "oauth" | "select" | "qr" | "emoji". The
  // "qr" and "emoji" kinds are device-pairing waits: `prompt` is the QR payload
  // or the emoji to confirm on the phone, and the client polls by echoing "1"
  // under `field` until the connection lands.
  kind: z.string(),
  prompt: z.string(),
  state: z.string(),
  // Present for kind "select" (e.g. Discord's choose-your-servers step). The
  // picked option ids go back under `field` as a comma-separated string.
  options: z.array(z.object({ id: z.string(), label: z.string() })).optional(),
  multiSelect: z.boolean().optional(),
})
export type Challenge = z.infer<typeof ChallengeSchema>

// connect returns either a finished connection or a challenge to answer next.
export const ConnectOutcomeSchema = z.object({
  connection: ConnectionSchema.optional(),
  challenge: ChallengeSchema.optional(),
})
export type ConnectOutcome = z.infer<typeof ConnectOutcomeSchema>

export const SyncResultSchema = z.object({
  synced: z
    .number()
    .int()
    .nonnegative()
    .nullable()
    .optional()
    .transform((v) => v ?? 0),
  connection: ConnectionSchema,
})
export type SyncResult = z.infer<typeof SyncResultSchema>

// Credential shapes by authKind. The Connections tab builds the matching one
// from its inline form before calling connectProvider.
export interface TelegramCredentials {
  phone: string
}
export type ConnectorCredentials = TelegramCredentials | Record<string, string>

/**
 * Lists the connector catalog — the chat apps Ditto can connect to. Rendered as
 * the provider grid so new server-side adapters appear automatically.
 */
export function listConnectors(): Promise<Result<Connector[]>> {
  return fetchDittoAPI(
    (uid) => `/api/v5/users/${encodeURIComponent(uid)}/connectors`,
    ConnectorListSchema
  ).then((r) => (r.err ? r : { ok: r.ok.connectors }))
}

/**
 * Lists the user's live connections. Each entry is a per-app agent with its own
 * graph; the Connections tab renders status, message counts, and sync controls.
 */
export function listConnections(): Promise<Result<Connection[]>> {
  return fetchDittoAPI(
    (uid) => `/api/v5/users/${encodeURIComponent(uid)}/connections`,
    ConnectionListSchema
  ).then((r) => (r.err ? r : { ok: r.ok.connections }))
}

/**
 * Connects a provider with the credentials its authKind requires. Returns the
 * newly-created connection on success.
 */
export function connectProvider(
  provider: string,
  creds: ConnectorCredentials
): Promise<Result<ConnectOutcome>> {
  return fetchDittoAPI(
    (uid) =>
      `/api/v5/users/${encodeURIComponent(uid)}/connectors/${encodeURIComponent(provider)}/connect`,
    ConnectOutcomeSchema,
    { method: "POST", body: creds }
  )
}

/**
 * Triggers an incremental sync of a connection. Returns how many messages were
 * synced plus the refreshed connection (status, counts, lastSyncedAt).
 */
export function syncConnection(id: string): Promise<Result<SyncResult>> {
  return fetchDittoAPI(
    (uid) =>
      `/api/v5/users/${encodeURIComponent(uid)}/connections/${encodeURIComponent(id)}/sync`,
    SyncResultSchema,
    { method: "POST" }
  )
}

/**
 * Disconnects (deletes) a connection. The backend acknowledges with a small
 * JSON body ({"ok": true}); callers only care about success, so the schema
 * accepts any body and the Result narrows to void. (z.void() here rejected
 * the real response and made every disconnect toast a validation error.)
 */
export function disconnectConnection(id: string): Promise<Result<void>> {
  return fetchDittoAPI(
    (uid) =>
      `/api/v5/users/${encodeURIComponent(uid)}/connections/${encodeURIComponent(id)}`,
    z.unknown().transform((): void => undefined),
    { method: "DELETE" }
  )
}
