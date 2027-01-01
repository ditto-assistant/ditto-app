import { z } from "zod"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"
import type { User } from "firebase/auth"
import { abortable } from "@/lib/abortable"

// How a connector authenticates. Drives which credential form the Connections
// tab renders for a given provider.
//   token        → a bearer/user token
//   phone        → phone number + login code (Telegram)
//   oauth        → server-driven redirect flow (Slack, Discord; no inline form)
//   qr           → scan a QR to link a device (WhatsApp, Google Messages)
//   cookies      → compatibility flow for bridges that import a web session
//   unknown      → a kind this build predates; that one card degrades
//
// Deliberately not a bare enum: the catalog is a single array, so one
// unrecognized value would fail the whole parse and blank the ENTIRE
// Apps tab. That is not hypothetical — dropping "app_password" from the
// frontend while a backend still advertised it did exactly that, and any
// backend that adds a kind before the frontend ships would do it again.
// Degrade the one connector instead of the page; `unknown` has no form branch,
// so it renders read-only and existing switches stay exhaustive.
export const ConnectorAuthKindSchema = z
  .enum(["token", "phone", "oauth", "qr", "cookies", "account", "unknown"])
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
  // more than one (e.g. Google Messages: QR on web, Google Account cookies
  // via Ditto Desktop). Empty means `authKind` is the only flow.
  authMethods: z
    .array(ConnectorAuthKindSchema)
    .nullable()
    .transform((v) => v ?? [])
    .optional(),
  logoKey: z.string().optional().default(""),
  description: z.string().optional().default(""),
  enabled: z.boolean().optional().default(true),
  comingSoon: z.boolean().optional().default(false),
  officialApi: z.boolean().optional().default(false),
  risk: ConnectorRiskSchema.optional(),
  setupSummary: z.string().optional().default(""),
  setupUrl: z.string().optional().default(""),
  // Tokens this account can still earn by connecting this app for the first
  // time (the chat app bonus). Not part of the catalog entry on the wire:
  // listConnectors copies it in from the response's connectionBonuses map.
  connectionBonus: z.number().nonnegative().optional().default(0),
})
export type Connector = z.infer<typeof ConnectorSchema>

/**
 * Auth flows the UI can offer for a connector, preferred first. `authKind`
 * always leads; `authMethods` adds alternatives. Unknown kinds are omitted so
 * a future backend flow cannot become a dead control.
 */
export function connectorAuthMethods(
  connector: Pick<Connector, "authKind" | "authMethods">
): ConnectorAuthKind[] {
  const methods: ConnectorAuthKind[] = []
  for (const kind of [connector.authKind, ...(connector.authMethods ?? [])]) {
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
  connectionBonuses: z
    .record(z.string(), z.number().nonnegative())
    .nullable()
    .optional()
    .transform((v) => v ?? {}),
})

export const ConnectionStatusSchema = z.enum([
  "active",
  "error",
  "disconnected",
  "pending",
])
export type ConnectionStatus = z.infer<typeof ConnectionStatusSchema>

// How a send actually reaches the platform, for honest status labeling:
//   user      → posts as the user's own account
//   webhook   → posts as the user via a bot webhook (e.g. Discord)
//   read_only → the connection cannot send at all
// Tolerant end to end: absent (older backend) or an unrecognized future value
// degrades to undefined rather than failing the whole connections parse.
export const ConnectorSendModeSchema = z
  .enum(["user", "webhook", "read_only"])
  .optional()
  .catch(undefined)
export type ConnectorSendMode = z.infer<typeof ConnectorSendModeSchema>

// What the user can DO on this connection beyond reading. `canSend` gates the
// native connector-chat composer; `sendHint` explains a false (e.g. "Reconnect
// Slack to enable sending") or discloses an enabled transport caveat beside the
// composer; `sendMode` records HOW a send posts without changing the gating.
// Optional end to end: an older backend
// that omits the object simply reads as read-only.
export const ConnectionCapabilitiesSchema = z.object({
  canSend: z
    .boolean()
    .nullable()
    .optional()
    .transform((v) => v ?? false),
  // Sending messages does not imply that this provider supports typing.
  // Older backends omit this field; callers must require an explicit true.
  canSendTyping: z.boolean().optional(),
  sendHint: z.string().optional().default(""),
  sendMode: ConnectorSendModeSchema,
})
export type ConnectionCapabilities = z.infer<
  typeof ConnectionCapabilitiesSchema
>

// A live connection between the user and a chat app. Each connection becomes a
// per-app agent (its own knowledge graph `graphId` + `agentId`) the user can
// talk to. Counts/timestamps are tolerant of older/partial backend responses.
export const ConnectionSchema = z.object({
  id: z.string(),
  provider: z.string(),
  name: z.string().optional().default(""),
  displayName: z.string().optional().default(""),
  accountBinding: z.string().optional(),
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
  lastCheckedAt: z.coerce.date().nullable().optional(),
  isCatchingUp: z.boolean().optional().default(false),
  // The older-history import finished without some conversations, because the
  // account can no longer read them.
  historyIncomplete: z.boolean().optional(),
  needsReconnect: z.boolean().optional(),
  lastError: z.string().optional().default(""),
  logoKey: z.string().optional().default(""),
  capabilities: ConnectionCapabilitiesSchema.optional(),
  desktopAccounts: z
    .array(z.string())
    .nullable()
    .transform((v) => v ?? undefined)
    .optional(),
  desktopOnly: z.boolean().optional(),
  syncPaused: z.boolean().optional(),
  desktopOnline: z.boolean().optional(),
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
  kind: z.string(), // "code" | "password" | "text" | "oauth" | "select" | "qr" | "emoji"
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
  // Tokens granted by the chat app bonus for this connection; 0 when none
  // (a reconnect, an app already rewarded, or an older backend).
  connectionBonus: z.number().nonnegative().optional().default(0),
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

// Credential shapes by authKind. The Apps tab builds the matching one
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
  ).then((r) =>
    r.err
      ? r
      : {
          ok: r.ok.connectors.map((c) => ({
            ...c,
            connectionBonus: r.ok.connectionBonuses[c.id] ?? 0,
          })),
        }
  )
}

/**
 * Lists the user's live connections. Each entry is a per-app agent with its own
 * graph; the Apps tab renders status, message counts, and sync controls.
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
  creds: ConnectorCredentials,
  signal?: AbortSignal
): Promise<Result<ConnectOutcome>> {
  return fetchDittoAPI(
    (uid) =>
      `/api/v5/users/${encodeURIComponent(uid)}/connectors/${encodeURIComponent(provider)}/connect`,
    ConnectOutcomeSchema,
    { method: "POST", body: creds, signal }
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

export const HistoryImportSchema = z.object({
  /** False when the import is already running or already finished. */
  started: z.boolean(),
  /** Null when the import was accepted but its status could not be read. */
  connection: ConnectionSchema.nullable(),
})

/**
 * Starts the 90-day history import for a Slack connection. Safe to repeat: a
 * running or finished import is left as it is.
 */
export function importConnectionHistory(
  id: string
): Promise<Result<z.infer<typeof HistoryImportSchema>>> {
  return fetchDittoAPI(
    (uid) =>
      `/api/v5/users/${encodeURIComponent(uid)}/connections/${encodeURIComponent(id)}/backfill`,
    HistoryImportSchema,
    { method: "POST" }
  )
}

/**
 * Toggles cloud sync for a hosted connection (e.g. Discord Bot) without
 * disconnecting or removing its credentials.
 */
export function setConnectionSyncEnabled(
  id: string,
  enabled: boolean
): Promise<Result<Connection>> {
  return fetchDittoAPI(
    (uid) =>
      `/api/v5/users/${encodeURIComponent(uid)}/connections/${encodeURIComponent(id)}/sync-enabled`,
    ConnectionEnvelopeSchema,
    { method: "PUT", body: { enabled } }
  ).then((r) => (r.err ? r : { ok: r.ok.connection }))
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

// ---------------------------------------------------------------------------
// Per-message connector threads (native 1:1 chat view)
// ---------------------------------------------------------------------------

// A media/file attachment on a platform message. `type` is tolerant of future
// kinds (degrades to "file" so the chip still renders); `url` is present when
// the backend can serve the asset (an image with a url renders inline).
export const ConnectorAttachmentSchema = z.object({
  type: z
    .enum([
      "image",
      "video",
      "audio",
      "file",
      "poll",
      "event",
      "album",
      "unsupported",
      "emoji",
    ])
    .catch("file"),
  name: z.string().optional().default(""),
  url: z.string().optional().default(""),
  sourceId: z.string().optional(),
  contentType: z.string().optional(),
  size: z.number().int().nonnegative().optional(),
  proxyUrl: z.string().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  durationSecs: z.number().nonnegative().optional(),
})
export type ConnectorAttachment = z.infer<typeof ConnectorAttachmentSchema>

// One platform message inside a connector thread. `id` is the backend row id
// (stable across pages); `messageId` is the platform's own id. `text` may be
// "" for attachment-only messages.
// One reaction bucket on a message: the emoji, how many people chose it, and
// whether the connected account is one of them (which makes the pill a toggle).
// A custom/premium emoji has an id instead of a literal emoji — the app renders
// those with a neutral placeholder rather than inventing artwork.
export const ConnectorReactionSchema = z.object({
  emoji: z.string().optional().default(""),
  customEmojiId: z.string().optional().default(""),
  count: z
    .number()
    .int()
    .nullable()
    .optional()
    .transform((v) => v ?? 0),
  byMe: z
    .boolean()
    .nullable()
    .optional()
    .transform((v) => v ?? false),
})
export type ConnectorReaction = z.infer<typeof ConnectorReactionSchema>

export const ConnectorReactionOptionsSchema = z.object({
  reactions: z.array(
    z.object({ emoji: z.string(), title: z.string().optional().default("") })
  ),
  customAllowed: z.boolean().optional().default(false),
})
export type ConnectorReactionOptions = z.infer<
  typeof ConnectorReactionOptionsSchema
>

export const ConnectorMessageSchema = z.object({
  id: z.string(),
  messageId: z.string().optional().default(""),
  clientActionId: z.string().optional().default(""),
  senderId: z.string().optional().default(""),
  senderName: z.string().optional().default(""),
  mentionNames: z.record(z.string(), z.string()).optional(),
  // Owner-scoped URL serving the sender's cached peer photo (Telegram DM
  // and group avatars). Empty = none cached; render the initials fallback.
  senderAvatarUrl: z.string().optional().default(""),
  text: z.string().optional().default(""),
  sentAt: z.string(),
  // Present only on an edited message; the app renders its marker from it.
  editedAt: z.string().optional().default(""),
  // The provider id of the message this one replies to, resolved against the
  // messages already loaded in the thread.
  replyToMessageId: z.string().optional().default(""),
  // A Slack reply that was also posted to the channel, so it shows in both.
  alsoInConversation: z.boolean().optional(),
  reactions: z
    .array(ConnectorReactionSchema)
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  isFromSelf: z
    .boolean()
    .nullable()
    .optional()
    .transform((v) => v ?? false),
  attachments: z
    .array(ConnectorAttachmentSchema)
    .nullable()
    .optional()
    .transform((v) => v ?? []),
})
export type ConnectorMessage = z.infer<typeof ConnectorMessageSchema>

// Newest-first page; `nextCursor` (opaque, present while hasMore) goes back as
// `?cursor=` to page older.
export const GroupMePageStateSchema = z.object({
  hydrated: z.boolean(),
  hasMore: z.boolean(),
  nextBeforeId: z.string(),
})
export function loadGroupMePage(
  sessionID: string,
  beforeId = "",
  refresh = false
) {
  return fetchDittoAPI(
    (uid) =>
      `/api/v5/users/${encodeURIComponent(uid)}/connector-threads/${encodeURIComponent(sessionID)}/groupme-page`,
    GroupMePageStateSchema.extend({
      messages: z.array(ConnectorMessageSchema),
    }),
    { method: "POST", body: { beforeId, refresh } }
  )
}

export const DesktopHydrateResultSchema = z.object({
  messages: z
    .array(ConnectorMessageSchema)
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  oldestMessageId: z.string().optional().default(""),
  hasMore: z.boolean().optional().default(false),
  desktopOnline: z.boolean().optional().default(false),
})
export type DesktopHydrateResult = z.infer<typeof DesktopHydrateResultSchema>

/**
 * Hydrates one page of a Desktop-synced Discord thread on demand via the user's
 * live Ditto Desktop relay. Safe to call when opening an unvisited catalog-only
 * thread or when scrolling up past the synced history window.
 */
export function hydrateDesktopThread(
  sessionID: string,
  opts?: { beforeId?: string; limit?: number }
): Promise<Result<DesktopHydrateResult>> {
  return fetchDittoAPI(
    (uid) =>
      `/api/v5/users/${encodeURIComponent(uid)}/connector-threads/${encodeURIComponent(sessionID)}/hydrate-desktop`,
    DesktopHydrateResultSchema,
    {
      method: "POST",
      body: {
        ...(opts?.beforeId ? { beforeId: opts.beforeId } : {}),
        ...(opts?.limit ? { limit: opts.limit } : {}),
      },
    }
  )
}

export const DesktopRefreshAttachmentsResultSchema = z.object({
  refreshedUrls: z
    .array(
      z.object({
        original: z.string(),
        refreshed: z.string(),
      })
    )
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  desktopOnline: z.boolean().optional().default(false),
})
export type DesktopRefreshAttachmentsResult = z.infer<
  typeof DesktopRefreshAttachmentsResultSchema
>

/**
 * Asks the user's live Ditto Desktop relay to re-sign expired Discord CDN
 * attachment URLs for one Desktop-synced Discord thread.
 */
export function refreshDesktopDiscordAttachments(
  sessionID: string,
  urls: string[],
  messageId = ""
): Promise<Result<DesktopRefreshAttachmentsResult>> {
  return fetchDittoAPI(
    (uid) =>
      `/api/v5/users/${encodeURIComponent(uid)}/connector-threads/${encodeURIComponent(sessionID)}/refresh-attachments`,
    DesktopRefreshAttachmentsResultSchema,
    {
      method: "POST",
      body: {
        urls,
        ...(messageId ? { messageId } : {}),
      },
    }
  )
}

export const ConnectorMessagesPageSchema = z.object({
  groupMePage: GroupMePageStateSchema.optional(),
  messages: z
    .array(ConnectorMessageSchema)
    .nullable()
    .transform((v) => v ?? []),
  hasMore: z
    .boolean()
    .nullable()
    .optional()
    .transform((v) => v ?? false),
  nextCursor: z
    .string()
    .nullable()
    .optional()
    .transform((v) => v ?? ""),
})
export type ConnectorMessagesPage = z.infer<typeof ConnectorMessagesPageSchema>

export const ConnectorMessageEnvelopeSchema = z.object({
  message: ConnectorMessageSchema,
})

export const ConnectorThreadReadStateSchema = z.object({
  sessionId: z.string(),
  provider: z.string(),
  unreadCount: z.number().int().nonnegative(),
  // When the CONVERSATION last moved: newest message, edit, or reaction change.
  // The session row's updatedAt is row bookkeeping and drifts hours ahead of
  // anything a person did, which is why the sidebar reads this instead.
  lastActivityAt: z.string().optional().default(""),
})
export type ConnectorThreadReadState = z.infer<
  typeof ConnectorThreadReadStateSchema
>

export const ConnectorThreadReadStatesSchema = z.object({
  threads: z
    .array(ConnectorThreadReadStateSchema)
    .nullable()
    .transform((v) => v ?? []),
})

export const ConnectorThreadReadResultSchema =
  ConnectorThreadReadStateSchema.extend({
    nativeSupported: z.boolean().optional().default(false),
    providerSynced: z.boolean().optional().default(false),
  })
export type ConnectorThreadReadResult = z.infer<
  typeof ConnectorThreadReadResultSchema
>

/** Marks every currently stored message in a connector conversation read. */
export function markConnectorThreadRead(
  sessionID: string
): Promise<Result<ConnectorThreadReadResult>> {
  return fetchDittoAPI(
    (uid) =>
      `/api/v5/users/${encodeURIComponent(uid)}/connector-threads/${encodeURIComponent(sessionID)}/read`,
    ConnectorThreadReadResultSchema,
    { method: "POST" }
  )
}

/**
 * Lists the per-message rows of one connector thread, newest first.
 * `cursor` (the opaque `nextCursor` from a previous page) pages older history;
 * the older `before=<RFC3339>` param still works server-side but is deprecated.
 * An empty first page is the signal to fall back to the legacy batch-card view
 * (connections synced before per-message storage existed have no rows).
 */
export function listConnectorMessages(
  sessionID: string,
  opts: { limit?: number; cursor?: string } = {}
): Promise<Result<ConnectorMessagesPage>> {
  const params = new URLSearchParams({ limit: String(opts.limit ?? 50) })
  if (opts.cursor) params.set("cursor", opts.cursor)
  return fetchDittoAPI(
    (uid) =>
      `/api/v5/users/${encodeURIComponent(uid)}/connector-threads/${encodeURIComponent(sessionID)}/messages?${params}`,
    ConnectorMessagesPageSchema
  )
}

/** A suggested reply for the reply box. Empty means: write your own. */
export const ConnectorReplyDraftSchema = z.object({
  draft: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  needsDecision: z
    .boolean()
    .nullish()
    .transform((v) => v ?? false),
})

export const connectorReplyDraftPath = (uid: string, sessionID: string) =>
  `/api/v5/users/${encodeURIComponent(uid)}/connector-threads/${encodeURIComponent(sessionID)}/draft-reply`

export const WhatsAppBackfillResultSchema = z.object({ imported: z.number() })

/** Ask the linked primary phone for an empty WhatsApp chat's recent history. */
export function backfillWhatsAppThread(
  sessionID: string,
  threadID: string
): Promise<Result<z.infer<typeof WhatsAppBackfillResultSchema>>> {
  return fetchDittoAPI(
    (uid) =>
      `/api/v5/users/${encodeURIComponent(uid)}/connector-threads/${encodeURIComponent(sessionID)}/backfill-whatsapp`,
    WhatsAppBackfillResultSchema,
    { method: "POST", body: { threadId: threadID } }
  )
}

/**
 * Loads a connector attachment through Ditto's authenticated media route.
 * Only relative API paths are accepted: this prevents accidentally forwarding
 * the Firebase bearer token to a provider/CDN URL.
 */
export async function fetchConnectorAttachment(
  url: string,
  signal?: AbortSignal,
  failure?: (response: Response) => Promise<Error>
): Promise<Result<Blob>> {
  if (!url.startsWith("/api/")) {
    return { err: new Error("Invalid attachment URL") }
  }
  try {
    const response = await fetchWithDittoHeaders(() => url, { signal })
    if (!response.ok) {
      if (failure) return { err: await failure(response) }
      let message = "Could not load attachment"
      try {
        const body = (await response.json()) as {
          error?: string
          message?: string
        }
        message = body.error || body.message || message
      } catch {
        // A proxy may return a non-JSON body. Keep the calm product-level copy.
      }
      return { err: new Error(message) }
    }
    return { ok: await response.blob() }
  } catch (error) {
    return {
      err:
        error instanceof Error ? error : new Error("Could not load attachment"),
    }
  }
}

/**
 * Loads a sender avatar through the same authenticated media path as
 * attachments: avatars render as plain <img> tags otherwise, and a bare img
 * request cannot carry the Firebase bearer token the API requires.
 *
 * The string form loads a URL the backend already built (message sender
 * avatars). The builder form receives the authenticated user's id so a caller
 * that only knows the peer ref - the sidebar's threadId - can name the
 * owner-scoped route without a second fetch for the uid.
 */
export async function fetchConnectorAvatar(
  url: string | ((userID: string) => string),
  signal?: AbortSignal
): Promise<Result<Blob>> {
  if (typeof url === "function") {
    const { fetchWithDittoHeaders } = await import("@/lib/fetch")
    const response = await fetchWithDittoHeaders(url, { signal })
    if (!response.ok) return { err: await avatarFailure(response) }
    return { ok: await response.blob() }
  }
  return fetchConnectorAttachment(url, signal, avatarFailure)
}

/**
 * The backend's definitive "this conversation has no photo you may see"
 * answer (a 404 with code `no_avatar`). It is not a transient failure: callers
 * keep their fallback and stop asking for the rest of the session.
 */
export const ErrorConnectorAvatarMissing = new Error("No avatar")

async function avatarFailure(response: Response): Promise<Error> {
  if (response.status === 404) {
    try {
      const body = (await response.json()) as { code?: string }
      if (body.code === "no_avatar") return ErrorConnectorAvatarMissing
    } catch {
      // A proxy 404 without the backend's body is not a definitive answer.
    }
  }
  return new Error("Could not load avatar")
}

// Files a single send may carry, mirroring the backend's own caps. The size
// budget is the WHOLE request, so it sits under the route's 96 MiB ceiling with
// room for the multipart overhead. That ceiling is Cloudflare's proxy upload
// limit rather than anything Telegram imposes — checking it here turns a
// far-off opaque 413 into a sentence before the upload starts.
export const CONNECTOR_SEND_MAX_FILES = 10
export const CONNECTOR_SEND_MAX_BYTES = 90 * 1024 * 1024

export interface ConnectorSendOptions {
  files?: readonly File[]
  /** Makes this message a reply to an existing one (provider message id). */
  replyToMessageId?: string
  /** @mentions the composer resolved: which account, and the text to link. */
  mentions?: readonly ConnectorMention[]
}

/** One resolved @mention: the account, and the exact text that names them. */
export interface ConnectorMention {
  userId: string
  label: string
}

/**
 * Sends a message into a connector thread through the linked connection.
 * `actionId` is a client-generated UUID the server dedups on: generate it once
 * per logical send and REUSE it when retrying that same message, so a retry
 * after an ambiguous failure can never double-post.
 * `opts.files` posts attachments (any type the platform accepts) with the text
 * as their caption; `replyToMessageId` makes it a reply; `mentions` links parts
 * of the text to real accounts.
 * 422 carries a connector-level `{error}` meant for the user (rate limits,
 * revoked scopes, …); 403 means the send flag is off for this account.
 */
// Include auth, dispatch, upload and response parsing in one deadline. Text
// should settle promptly; attachments get a separate budget for their bytes.
export const CONNECTOR_SEND_TIMEOUT_MS = 30_000
export const CONNECTOR_UPLOAD_TIMEOUT_MS = 120_000

export async function sendConnectorMessage(
  sessionID: string,
  text: string,
  actionId: string,
  opts: ConnectorSendOptions = {},
  user?: User
): Promise<Result<ConnectorMessage>> {
  const files = opts.files ?? []
  const mentions = opts.mentions ?? []
  const replyToMessageId = opts.replyToMessageId ?? ""
  const controller = new AbortController()
  const timeout = setTimeout(
    () =>
      controller.abort(
        new DOMException("Connector send timed out", "TimeoutError")
      ),
    files.length > 0 ? CONNECTOR_UPLOAD_TIMEOUT_MS : CONNECTOR_SEND_TIMEOUT_MS
  )
  try {
    const result = await abortable(controller.signal, () =>
      fetchDittoAPI(
        (uid) => `${connectorThreadURL(uid, sessionID)}/messages`,
        ConnectorMessageEnvelopeSchema,
        {
          method: "POST",
          signal: controller.signal,
          user,
          // Multipart only when there is something to upload: a plain message keeps
          // the small JSON body (and its much tighter server-side size limit).
          body:
            files.length > 0
              ? connectorSendForm(
                  text,
                  actionId,
                  files,
                  replyToMessageId,
                  mentions
                )
              : { text, actionId, replyToMessageId, mentions },
        }
      )
    )
    return result.err ? result : { ok: result.ok.message }
  } catch (error) {
    return {
      err:
        error instanceof Error || error instanceof DOMException
          ? error
          : new Error("Connector send failed"),
    }
  } finally {
    clearTimeout(timeout)
  }
}

/** The multipart body of a send with attachments; "file" repeats per upload. */
function connectorSendForm(
  text: string,
  actionId: string,
  files: readonly File[],
  replyToMessageId: string,
  mentions: readonly ConnectorMention[]
): FormData {
  const form = new FormData()
  form.append("text", text)
  form.append("actionId", actionId)
  if (replyToMessageId) form.append("replyToMessageId", replyToMessageId)
  // Mentions are structured, so they ride as JSON rather than as an invented
  // flat encoding the server would have to guess at.
  if (mentions.length > 0) form.append("mentions", JSON.stringify(mentions))
  for (const file of files) {
    // The third argument keeps the filename: without it a pasted image arrives
    // as "blob" and the recipient sees an unnamed attachment.
    form.append("file", file, file.name)
  }
  return form
}

const connectorThreadURL = (uid: string, sessionID: string) =>
  `/api/v5/users/${encodeURIComponent(uid)}/connector-threads/${encodeURIComponent(sessionID)}`

export const ConnectorThreadMemorySavingSchema = z.object({
  sessionId: z.string(),
  memorySaving: z.boolean(),
  // True when turning saving back on queued a pass over the messages that
  // arrived while it was off.
  catchUpQueued: z.boolean().optional().default(false),
})
export type ConnectorThreadMemorySaving = z.infer<
  typeof ConnectorThreadMemorySavingSchema
>

/**
 * Turns saving a connected chat to Ditto memories on or off. Off keeps the
 * chat readable but out of what agents can search; nothing is deleted.
 */
export function setConnectorThreadMemorySaving(
  sessionID: string,
  enabled: boolean,
  user?: User
): Promise<Result<ConnectorThreadMemorySaving>> {
  return fetchDittoAPI(
    (uid) => `${connectorThreadURL(uid, sessionID)}/memory-saving`,
    ConnectorThreadMemorySavingSchema,
    { method: "PUT", body: { enabled }, user }
  )
}

export const ConnectorThreadNotificationChannelSchema = z.object({
  sessionId: z.string(),
  notificationChannel: z.boolean(),
})

/**
 * Marks a connected chat as a notification channel (bots and alerts), or not.
 * It still saves to memories; the away summary lists it as updates instead of
 * someone waiting for a reply.
 */
export function setConnectorThreadNotificationChannel(
  sessionID: string,
  enabled: boolean,
  user?: User
): Promise<Result<z.infer<typeof ConnectorThreadNotificationChannelSchema>>> {
  return fetchDittoAPI(
    (uid) => `${connectorThreadURL(uid, sessionID)}/notification-channel`,
    ConnectorThreadNotificationChannelSchema,
    { method: "PUT", body: { enabled }, user }
  )
}

/**
 * Sets this account's reaction on a message; an empty emoji removes it.
 * One call either way — providers model a reaction as "the reaction I have on
 * this message", so the pill in the UI is a genuine toggle.
 */
export function reactToConnectorMessage(
  sessionID: string,
  messageID: string,
  emoji: string,
  user?: User
): Promise<Result<ConnectorMessage>> {
  return fetchDittoAPI(
    (uid) =>
      `${connectorThreadURL(uid, sessionID)}/messages/${encodeURIComponent(messageID)}/reactions`,
    ConnectorMessageEnvelopeSchema,
    { method: "POST", body: { emoji }, user }
  ).then((r) => (r.err ? r : { ok: r.ok.message }))
}

export function listConnectorReactionOptions(
  sessionID: string
): Promise<Result<ConnectorReactionOptions>> {
  return fetchDittoAPI(
    (uid) => `${connectorThreadURL(uid, sessionID)}/reaction-options`,
    ConnectorReactionOptionsSchema
  )
}

/** Rewrites one of the user's own messages at the provider. */
export function editConnectorMessage(
  sessionID: string,
  messageID: string,
  text: string,
  user?: User,
  actionId?: string
): Promise<Result<ConnectorMessage>> {
  return fetchDittoAPI(
    (uid) =>
      `${connectorThreadURL(uid, sessionID)}/messages/${encodeURIComponent(messageID)}`,
    ConnectorMessageEnvelopeSchema,
    { method: "PATCH", body: { text, ...(actionId ? { actionId } : {}) }, user }
  ).then((r) => (r.err ? r : { ok: r.ok.message }))
}

/**
 * Deletes a message. `forEveryone` revokes it for the whole conversation where
 * the platform allows that; otherwise only this account's copy goes.
 */
export function deleteConnectorMessage(
  sessionID: string,
  messageID: string,
  forEveryone: boolean,
  user?: User,
  actionId?: string
): Promise<Result<void>> {
  const params = new URLSearchParams()
  if (forEveryone) params.set("forEveryone", "true")
  if (actionId) params.set("actionId", actionId)
  const serialized = params.toString()
  const query = serialized ? `?${serialized}` : ""
  return fetchDittoAPI(
    (uid) =>
      `${connectorThreadURL(uid, sessionID)}/messages/${encodeURIComponent(messageID)}${query}`,
    z.unknown().transform((): void => undefined),
    { method: "DELETE", user }
  )
}

// Someone who can be @mentioned in a conversation. `username` is the platform
// handle without the @; accounts that have one are mentionable as plain text,
// the rest are linked by id when the message is sent.
export const ConnectorParticipantSchema = z.object({
  id: z.string(),
  name: z.string().optional().default(""),
  username: z.string().optional().default(""),
  isSelf: z
    .boolean()
    .nullable()
    .optional()
    .transform((v) => v ?? false),
  isBot: z
    .boolean()
    .nullable()
    .optional()
    .transform((v) => v ?? false),
})
export type ConnectorParticipant = z.infer<typeof ConnectorParticipantSchema>

export const ConnectorParticipantListSchema = z.object({
  participants: z
    .array(ConnectorParticipantSchema)
    .nullable()
    .transform((v) => v ?? []),
})

/** The people the composer can @mention here, most recently active first. */
export function listConnectorParticipants(
  sessionID: string
): Promise<Result<ConnectorParticipant[]>> {
  return fetchDittoAPI(
    (uid) => `${connectorThreadURL(uid, sessionID)}/participants`,
    ConnectorParticipantListSchema
  ).then((r) => (r.err ? r : { ok: r.ok.participants }))
}

// What someone is doing in a conversation. Telegram distinguishes typing from
// recording a voice note from uploading a photo, and saying which is the
// difference between "Maya is typing…" and "Maya is recording a voice message…".
export const ConnectorTypingActionSchema = z
  .enum(["typing", "photo", "video", "voice", "document", "sticker", "cancel"])
  .catch("typing")
export type ConnectorTypingAction = z.infer<typeof ConnectorTypingActionSchema>

// One person doing something in one conversation. `expiresInMs` is how long the
// notice stays true without a refresh — the indicator has to time itself out,
// because someone who closes their laptop mid-sentence never sends a cancel.
export const ConnectorTypingNoticeSchema = z.object({
  sessionId: z.string(),
  senderId: z.string().optional().default(""),
  senderName: z.string().optional().default(""),
  action: ConnectorTypingActionSchema,
  expiresInMs: z
    .number()
    .int()
    .positive()
    .nullable()
    .optional()
    .transform((v) => v ?? 6000),
})
export type ConnectorTypingNotice = z.infer<typeof ConnectorTypingNoticeSchema>

/**
 * Tells the platform what the user is doing in this conversation, so the person
 * on the other end sees it in their own client.
 *
 * Fire-and-forget: callers do not await it and there is no body to read. A lost
 * typing ping breaks nothing, and the server throttles repeats anyway, so the
 * client can call this on every keystroke without thinking about it.
 */
export function setConnectorTyping(
  sessionID: string,
  action: ConnectorTypingAction = "typing"
): Promise<Result<void>> {
  return fetchDittoAPI(
    (uid) => `${connectorThreadURL(uid, sessionID)}/typing`,
    z.unknown().transform((): void => undefined),
    { method: "POST", body: { action } }
  )
}
