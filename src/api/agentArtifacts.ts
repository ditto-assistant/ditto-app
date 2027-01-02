import { z } from "zod"
import type { User } from "firebase/auth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { DittoHTTPError, hasErrorStatus } from "@/types/errors"

export const ARTIFACT_DETAIL_INITIAL_LINE_LIMIT = 5000

export const AgentArtifactSchema = z.object({
  id: z.string(),
  kgId: z.string().optional(),
  userId: z.string().optional().default(""),
  agentId: z.string(),
  path: z.string(),
  title: z.string(),
  artifactType: z.string(),
  fileType: z.string(),
  contentType: z.string(),
  content: z.string().optional().default(""),
  downloadURL: z.string().optional().default(""),
  fileURL: z.string().optional().default(""),
  previewURL: z.string().optional().default(""),
  contentURL: z.string().optional(),
  storageKey: z.string().optional().default(""),
  fileID: z.string().optional().default(""),
  originalFilename: z.string().optional().default(""),
  sourcePairID: z.string().optional().default(""),
  sourceUserContentID: z.number().optional().nullable(),
  messageRole: z.string().optional().default(""),
  contentIndex: z.number().optional().nullable(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  // The DittoCode run (agent job) that produced this artifact, when applicable.
  jobID: z.string().optional(),
  revision: z.number(),
  previousRevision: z.number().optional(),
  editable: z.boolean(),
  sizeBytes: z.number(),
  totalLines: z.number(),
  // Who created the artifact — surfaced in the viewer for shared/company docs so
  // a member sees who added it. Backend-populated; optional for older responses.
  createdByUid: z.string().optional(),
  createdByName: z.string().optional(),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
})

export const AgentArtifactListResultSchema = z.object({
  items: z.array(AgentArtifactSchema),
  page: z.number(),
  nextPage: z.number().optional(),
  prevPage: z.number().optional(),
  pageSize: z.number(),
  total: z.number(),
})

const AgentArtifactAttachmentSchema = z.object({
  kind: z.string(),
  url: z.string().optional().default(""),
  previewURL: z.string().optional().default(""),
  fileURL: z.string().optional().default(""),
  contentType: z.string(),
  fileType: z.string(),
  filename: z.string().optional().default(""),
  modelReadable: z.boolean(),
  hint: z.string().optional().default(""),
})

export const AgentArtifactReadResultSchema = z.object({
  artifact: AgentArtifactSchema,
  startLine: z.number(),
  endLine: z.number(),
  totalLines: z.number(),
  totalBytes: z.number(),
  revision: z.number(),
  truncated: z.boolean(),
  logicalLineWrapping: z.boolean(),
  maxDisplayLineBytes: z.number(),
  content: z.string(),
  attachment: AgentArtifactAttachmentSchema.optional(),
  hint: z.string().optional().default(""),
})

export type AgentArtifact = z.infer<typeof AgentArtifactSchema>
export type AgentArtifactAttachment = z.infer<
  typeof AgentArtifactAttachmentSchema
>
export type AgentArtifactReadResult = z.infer<
  typeof AgentArtifactReadResultSchema
>
export type AgentArtifactListResult = z.infer<
  typeof AgentArtifactListResultSchema
>

export interface CreateAgentArtifactInput {
  agentId: string
  // The active knowledge graph ("" = main). Company/shared graph creates must
  // target the graph owner's artifact namespace, matching list/read/edit.
  kg?: string
  path?: string
  title?: string
  artifactType?: string
  content?: string
  fileType?: string
  contentType?: string
  originalFilename?: string
  contentBase64?: string
  conversationId?: string
  userMessage?: string
  assistantMessage?: string
  metadata?: Record<string, unknown>
  /**
   * When the path is taken, store the file under the next free name
   * ("notes (2).txt") instead of refusing it. Read the name off the result.
   */
  keepBoth?: boolean
}

export interface UpdateAgentArtifactContentInput {
  requireUnpublished?: boolean
  agentId: string
  artifactId: string
  content: string
  path?: string
  title?: string
  baseRevision?: number
  silent?: boolean
  // The active knowledge graph ("" = main). Writes must be scoped like reads
  // so a shared/subscribed graph resolves to the OWNER's artifact rows.
  kg?: string
}

export interface UpdateAgentArtifactBinaryInput {
  agentId: string
  artifactId: string
  contentBase64: string
  baseRevision: number
  title?: string
  kg?: string
}

export interface RenameAgentArtifactInput {
  agentId: string
  artifactId: string
  path: string
  title?: string
  baseRevision?: number
  silent?: boolean
  // See UpdateAgentArtifactContentInput.kg.
  kg?: string
}

export interface ListAgentArtifactsOptions {
  page?: number
  pageSize?: number
  artifactType?: string
  fileType?: string
  contentType?: string
  path?: string
  // Files category applied by the backend before pagination.
  surface?: "documents" | "images" | "audio" | "bookmarks"
  // When true, the server returns only artifacts that belong to a project
  // (metadata.projectDir is set). Keeps the Projects view from downloading the
  // entire artifact corpus and filtering client-side.
  project?: boolean
  // When set, returns only the files of a single project (exact match on
  // metadata.projectDir). Used to lazily load one project's files on demand
  // (preview / zip download) instead of up front.
  projectDir?: string
  // Restricts results to media artifacts of a kind server-side, so the
  // Images/Audio views load only what they show instead of scanning the corpus.
  kind?: "image" | "audio"
  // Case-insensitive substring match over title, path, and original filename,
  // applied server-side to the page AND the total. Search sends this instead
  // of downloading the corpus and matching in the browser — the fan-out that
  // saturated the connection pool on large accounts. Empty means no filter.
  q?: string
  // When true, the server skips preview presigning and allows a larger page
  // size (up to 1000). Tree/folder views set this so a big project loads in one
  // request; previews are presigned on the per-artifact read instead.
  compact?: boolean
  // The active knowledge graph ("" = main). Scopes the list to that workspace and,
  // for a subscribed/shared graph, lets the server read the OWNER's artifacts.
  kg?: string
}

export interface ReadAgentArtifactOptions {
  kg?: string
  startLine?: number
  endLine?: number
  maxLines?: number
}

const normalizeAgentId = (agentId: string) => agentId.trim() || "main"

const artifactsPath = (agentId: string) =>
  `/api/v5/agents/${encodeURIComponent(normalizeAgentId(agentId))}/artifacts`

const artifactPath = (agentId: string, artifactId: string) =>
  `${artifactsPath(agentId)}/${encodeURIComponent(artifactId)}`

const kgQuery = (kg?: string) => (kg ? `?kg=${encodeURIComponent(kg)}` : "")

export const agentArtifactCreatePath = (agentId: string, kg?: string) =>
  `${artifactsPath(agentId)}${kgQuery(kg)}`

export const agentArtifactReadPath = (
  agentId: string,
  artifactId: string,
  options: ReadAgentArtifactOptions = {}
) => {
  const params = new URLSearchParams()
  if (options.kg) params.set("kg", options.kg)
  if (options.startLine !== undefined) {
    params.set("startLine", String(options.startLine))
  }
  if (options.endLine !== undefined) {
    params.set("endLine", String(options.endLine))
  }
  if (options.maxLines !== undefined) {
    params.set("maxLines", String(options.maxLines))
  }
  const query = params.toString()
  return `${artifactPath(agentId, artifactId)}${query ? `?${query}` : ""}`
}

export function listAgentArtifactsPage(
  agentId: string,
  options: ListAgentArtifactsOptions = {}
) {
  const page = options.page ?? 1
  const pageSize = options.pageSize ?? 10
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  })
  if (options.artifactType) params.set("artifactType", options.artifactType)
  if (options.fileType) params.set("fileType", options.fileType)
  if (options.contentType) params.set("contentType", options.contentType)
  if (options.path) params.set("path", options.path)
  if (options.surface) params.set("surface", options.surface)
  if (options.q) params.set("q", options.q)
  if (options.project) params.set("project", "true")
  if (options.projectDir) params.set("projectDir", options.projectDir)
  if (options.kind) params.set("kind", options.kind)
  if (options.compact) params.set("compact", "true")
  if (options.kg) params.set("kg", options.kg)

  return fetchDittoAPIOrThrow(
    () => `${artifactsPath(agentId)}?${params.toString()}`,
    AgentArtifactListResultSchema
  )
}

const projectsPath = (agentId: string) =>
  `/api/v5/agents/${encodeURIComponent(normalizeAgentId(agentId))}/projects`

export const AgentProjectSchema = z.object({
  projectDir: z.string(),
  name: z.string(),
  description: z.string().optional().default(""),
  projectType: z.string().optional().default("app"),
  entrypoint: z.string().optional().default("index.html"),
  // The server omits/nulls repos for non-repo projects; tolerate both.
  repos: z
    .array(z.string())
    .nullish()
    .transform((value) => value ?? []),
  serviceURL: z.string().optional().default(""),
  fileCount: z.number().optional().default(0),
  hasBackend: z.boolean().optional().default(false),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
})

export type AgentProject = z.infer<typeof AgentProjectSchema>

export const AgentProjectsResponseSchema = z.object({
  projects: z.array(AgentProjectSchema).optional().default([]),
})

// listAgentProjectsPage returns one aggregated row per DittoCode project for the
// agent, so the Projects view never has to page through every file artifact.
export function listAgentProjectsPage(agentId: string, kg?: string) {
  const qs = kg ? `?kg=${encodeURIComponent(kg)}` : ""
  return fetchDittoAPIOrThrow(
    () => `${projectsPath(agentId)}${qs}`,
    AgentProjectsResponseSchema
  )
}

export function readAgentArtifact(
  agentId: string,
  artifactId: string,
  options: ReadAgentArtifactOptions | string = {}
) {
  const readOptions = typeof options === "string" ? { kg: options } : options
  return fetchDittoAPIOrThrow(
    () => agentArtifactReadPath(agentId, artifactId, readOptions),
    AgentArtifactReadResultSchema
  )
}

export const agentArtifactContentPath = (
  agentId: string,
  artifactId: string,
  kg?: string,
  options: { download?: boolean } = {}
) => {
  const params = new URLSearchParams()
  if (kg) params.set("kg", kg)
  // `download=1` asks the API for an attachment Content-Disposition so the
  // browser saves the bytes instead of rendering them.
  if (options.download) params.set("download", "1")
  const query = params.toString()
  return `${artifactPath(agentId, artifactId)}/content${query ? `?${query}` : ""}`
}

export const ArtifactStreamTokenResponseSchema = z.object({
  streamURL: z.string(),
  expiresAt: z.string(),
  ttlSeconds: z.number(),
  canDownload: z.boolean().optional().default(false),
  contentType: z.string().optional().default(""),
  sizeBytes: z.number().optional().default(0),
})

export type ArtifactStreamTokenResponse = z.infer<
  typeof ArtifactStreamTokenResponseSchema
>

export const agentArtifactStreamTokenPath = (
  agentId: string,
  artifactId: string,
  kg?: string
) => `${artifactPath(agentId, artifactId)}/stream-token${kgQuery(kg)}`

/**
 * Mints a short-lived signed stream URL for inline audio playback through the
 * backend HTTP 206 range proxy. Membership and ACLs are still verified on every
 * range request server-side; viewers never receive a raw or presigned storage URL.
 */
export function mintAgentArtifactStreamToken(
  agentId: string,
  artifactId: string,
  options: { kg?: string; signal?: AbortSignal } = {}
) {
  return fetchDittoAPIOrThrow(
    () => agentArtifactStreamTokenPath(agentId, artifactId, options.kg),
    ArtifactStreamTokenResponseSchema,
    {
      method: "POST",
      body: {},
      signal: options.signal,
    }
  )
}

/** The response, or its failure as a DittoHTTPError. */
async function responseOrThrow(response: Response) {
  if (response.ok) return response
  let detail = ""
  try {
    const body = (await response.json()) as {
      detail?: string
      error?: string
      message?: string
      title?: string
    }
    detail = body.detail || body.message || body.error || body.title || ""
  } catch {
    // Keep status-based copy when the server sends an empty or non-JSON body.
  }
  throw new DittoHTTPError(
    response.status,
    detail ? `HTTP ${response.status}: ${detail}` : `HTTP ${response.status}`
  )
}

/**
 * Authenticated body of any artifact (image, PDF, audio, DOCX, or the full
 * markdown/HTML/CSV text) used by native artifact viewers and downloads. It
 * streams through the API rather than the presigned storage URL persisted on
 * the row, so it keeps working after that URL expires.
 */
export async function fetchAgentArtifactContent(
  agentId: string,
  artifactId: string,
  options: { kg?: string; signal?: AbortSignal; download?: boolean } = {}
) {
  return responseOrThrow(
    await fetchWithDittoHeaders(
      () =>
        agentArtifactContentPath(agentId, artifactId, options.kg, {
          download: options.download,
        }),
      {
        method: "GET",
        cache: "no-store",
        signal: options.signal,
        headers: { Accept: "application/octet-stream" },
      }
    )
  )
}

/**
 * The .xlsx behind a Library spreadsheet, for anyone who may read the file. It
 * answers 404 when the file's link isn't one its uploader saved there.
 */
export async function fetchAgentArtifactWorkbook(
  agentId: string,
  artifactId: string,
  options: { kg?: string } = {}
) {
  return responseOrThrow(
    await fetchWithDittoHeaders(
      () =>
        `${artifactPath(agentId, artifactId)}/workbook${kgQuery(options.kg)}`,
      {
        method: "GET",
        cache: "no-store",
        headers: { Accept: "application/octet-stream" },
      }
    )
  )
}

export async function readAgentArtifactDetail(
  agentId: string,
  artifactId: string,
  kg?: string
) {
  try {
    return await readAgentArtifact(agentId, artifactId, {
      kg,
      startLine: 1,
      endLine: ARTIFACT_DETAIL_INITIAL_LINE_LIMIT,
      maxLines: ARTIFACT_DETAIL_INITIAL_LINE_LIMIT,
    })
  } catch (error) {
    // Older backends reject a bounded read when a markdown document has zero
    // lines. Retry without a window so empty files and conflict recovery keep
    // working during a staggered frontend/backend rollout.
    if (!hasErrorStatus(error, 400)) throw error
    return readAgentArtifact(agentId, artifactId, { kg })
  }
}

export function createAgentArtifact(
  input: CreateAgentArtifactInput,
  options: { user?: User } = {}
) {
  return fetchDittoAPIOrThrow(
    () => agentArtifactCreatePath(input.agentId, input.kg),
    AgentArtifactSchema,
    {
      method: "POST",
      user: options.user,
      body: {
        path: input.path ?? "",
        title: input.title ?? "",
        artifactType: input.artifactType ?? "",
        content: input.content ?? "",
        fileType: input.fileType ?? "",
        contentType: input.contentType ?? "",
        originalFilename: input.originalFilename ?? "",
        ...(input.contentBase64 !== undefined
          ? { contentBase64: input.contentBase64 }
          : {}),
        conversationId: input.conversationId ?? "",
        userMessage: input.userMessage ?? "",
        assistantMessage: input.assistantMessage ?? "",
        metadata: input.metadata ?? {},
        ...(input.keepBoth ? { keepBoth: true } : {}),
      },
    }
  )
}

export function updateAgentArtifactContent(
  input: UpdateAgentArtifactContentInput,
  options: { user?: User } = {}
) {
  return fetchDittoAPIOrThrow(
    () =>
      `${artifactPath(input.agentId, input.artifactId)}${kgQuery(input.kg)}`,
    AgentArtifactSchema,
    {
      method: "PATCH",
      user: options.user,
      body: {
        content: input.content,
        ...(input.requireUnpublished ? { requireUnpublished: true } : {}),
        ...(input.path ? { path: input.path } : {}),
        title: input.title ?? "",
        ...(input.baseRevision !== undefined
          ? { baseRevision: input.baseRevision }
          : {}),
      },
    }
  )
}

/**
 * Replace a binary artifact without coercing its bytes through UTF-8. The
 * backend validates the OOXML package again and applies optimistic revision
 * control before replacing storage.
 */
export function updateAgentArtifactBinary(
  input: UpdateAgentArtifactBinaryInput
) {
  return fetchDittoAPIOrThrow(
    () =>
      `${artifactPath(input.agentId, input.artifactId)}${kgQuery(input.kg)}`,
    AgentArtifactSchema,
    {
      method: "PATCH",
      body: {
        contentBase64: input.contentBase64,
        baseRevision: input.baseRevision,
        title: input.title ?? "",
      },
    }
  )
}

export async function copySpaceFile(
  input: {
    agentId: string
    artifactId: string
    source: string
    destination: string
    revision: number
    path: string
    title: string
  },
  expectedUserID: string
) {
  if (!Number.isSafeInteger(input.revision) || input.revision < 1)
    throw new Error("Invalid source revision")
  const { agentId, artifactId, ...body } = input
  return fetchDittoAPIOrThrow(
    () => `${artifactPath(agentId, artifactId)}/copy`,
    z.object({
      id: z.string(),
      agentId: z.string(),
      revision: z.number(),
      path: z.string(),
    }),
    { method: "POST", expectedUserID, body }
  )
}

export function renameAgentArtifact(
  input: RenameAgentArtifactInput,
  expectedUserID?: string
) {
  return fetchDittoAPIOrThrow(
    () =>
      `${artifactPath(input.agentId, input.artifactId)}${kgQuery(input.kg)}`,
    AgentArtifactSchema,
    {
      ...(expectedUserID ? { expectedUserID } : {}),
      method: "PATCH",
      body: {
        path: input.path,
        title: input.title ?? "",
        ...(input.baseRevision !== undefined
          ? { baseRevision: input.baseRevision }
          : {}),
      },
    }
  )
}

export function smartNameAgentArtifact(input: {
  agentId: string
  artifactId: string
  kg?: string
}) {
  return fetchDittoAPIOrThrow(
    () =>
      `${artifactPath(input.agentId, input.artifactId)}/smart-name${kgQuery(input.kg)}`,
    AgentArtifactSchema,
    { method: "POST", body: {} }
  )
}

export function deleteAgentArtifact(
  agentId: string,
  artifactId: string,
  kg?: string
) {
  return fetchDittoAPIOrThrow(
    () => `${artifactPath(agentId, artifactId)}${kgQuery(kg)}`,
    z.void(),
    {
      method: "DELETE",
    }
  )
}

export const DeleteAgentProjectResponseSchema = z.object({
  deleted: z.number().optional().default(0),
})

export const agentProjectDeletePath = (
  agentId: string,
  projectDir: string,
  kg?: string
) => `${projectsPath(agentId)}/${encodeURIComponent(projectDir)}${kgQuery(kg)}`

// deleteAgentProject removes an entire DittoCode project in one request, keyed
// on its durable projectDir (not a path prefix) so it works even when a file's
// path has drifted off its projectDir (foldermerge orphan case). Fast — the
// backend soft-deletes every file in a single query.
export function deleteAgentProject(
  agentId: string,
  projectDir: string,
  kg?: string
) {
  return fetchDittoAPIOrThrow(
    () => agentProjectDeletePath(agentId, projectDir, kg),
    DeleteAgentProjectResponseSchema,
    {
      method: "DELETE",
    }
  )
}

// --- Artifact subjects -------------------------------------------------------

export const ArtifactSubjectSchema = z.object({
  id: z.string(),
  subjectText: z.string(),
  description: z.string().optional(),
  subjectType: z.string().optional(),
  /**
   * Where this subject came from. "mixed" means a conversation reached the same
   * subject as this file — the convergence the memory graph exists to surface,
   * so the UI calls it out rather than treating all three the same.
   */
  originKind: z.enum(["pair", "artifact", "mixed"]).catch("artifact"),
  isKeySubject: z.boolean().default(false),
  sources: z.array(z.string()).default([]),
  linkedAt: z.string().optional(),
})

export const ArtifactSubjectsResponseSchema = z.object({
  artifactId: z.string(),
  /**
   * Explicit status, because an empty `subjects` array has four distinct
   * meanings that are otherwise indistinguishable and read as a bug:
   * not scanned yet, scanned with genuinely nothing to extract, scanned and
   * failed, or scanned at an older revision than the file now has.
   */
  status: z.enum(["pending", "extracted", "failed", "stale"]).catch("pending"),
  summary: z.string().optional(),
  revision: z.number().default(0),
  attempts: z.number().default(0),
  lastError: z.string().optional(),
  extractedAt: z.string().optional(),
  subjects: z.array(ArtifactSubjectSchema).default([]),
})

export type ArtifactSubject = z.infer<typeof ArtifactSubjectSchema>
export type ArtifactSubjectsResponse = z.infer<
  typeof ArtifactSubjectsResponseSchema
>

export const agentArtifactSubjectsPath = (
  agentId: string,
  artifactId: string,
  kg?: string
) => `${artifactPath(agentId, artifactId)}/subjects${kgQuery(kg)}`

/** Knowledge-graph subjects extracted from one artifact. */
export function fetchAgentArtifactSubjects(
  agentId: string,
  artifactId: string,
  kg?: string
) {
  return fetchDittoAPIOrThrow(
    () => agentArtifactSubjectsPath(agentId, artifactId, kg),
    ArtifactSubjectsResponseSchema
  )
}

// ---------------------------------------------------------------------------
// Cross-agent reads.
//
// The Files browser is an overall, agent-agnostic view and the composer's
// mention list is a catalog, but the API only listed one agent at a time — so
// both were rebuilt here by asking every agent and merging in the browser.
// That is one request per agent across ~1000 agents; production saw bursts of
// ~730 inside 3-4 seconds, which saturates the per-host connection pool and
// stalls everything else the app has in flight.
//
// These two calls replace that fan-out. Each is ONE request whose cost does
// not grow with the number of agents.
// ---------------------------------------------------------------------------

/**
 * The Files-browser row: what a tile renders plus what opening it needs.
 * Deliberately narrower than AgentArtifact — no content, and no metadata,
 * which on a materialized artifact embeds the whole parsed document.
 */
export const RecentArtifactSchema = z.object({
  id: z.string(),
  userId: z.string().optional().default(""),
  agentId: z.string(),
  kgId: z.string().optional().default(""),
  path: z.string(),
  title: z.string().optional().default(""),
  artifactType: z.string().optional().default(""),
  fileType: z.string().optional().default(""),
  contentType: z.string().optional().default(""),
  originalFilename: z.string().optional().default(""),
  downloadURL: z.string().optional().default(""),
  // Re-presigned server-side for media rows, so a tile whose stored URL has
  // expired still renders.
  previewURL: z.string().optional().default(""),
  fileURL: z.string().optional().default(""),
  storageKey: z.string().optional().default(""),
  storageUid: z.string().optional().default(""),
  fileId: z.string().optional().default(""),
  jobID: z.string().optional().default(""),
  projectDir: z.string().optional().default(""),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
  revision: z.number().optional().default(0),
  sizeBytes: z.number().optional().default(0),
  totalLines: z.number().optional().default(0),
  editable: z.boolean().optional().default(false),
  // Only on bookmarked messages.
  bookmark: z
    .object({
      /** The message's id in its chat. */
      conversationID: z.string().optional().default(""),
      /** Opens the message. Empty once the message is deleted. */
      sourcePairID: z.string().optional().default(""),
      /** How the saved reply starts. An encrypted graph keeps no copy. */
      reply: z.string().optional().default(""),
    })
    .optional(),
})

export type RecentArtifact = z.infer<typeof RecentArtifactSchema>

export const RecentArtifactsPageSchema = z.object({
  items: z
    .array(RecentArtifactSchema)
    .nullish()
    .transform((v) => v ?? []),
  nextCursor: z.string().optional().default(""),
  hasMore: z.boolean().optional().default(false),
})

export type RecentArtifactsPage = z.infer<typeof RecentArtifactsPageSchema>

export interface ListRecentArtifactsOptions {
  cursor?: string
  limit?: number
  q?: string
  /**
   * Category narrowing happens in SQL. Filtering a keyset page client-side
   * makes a full page look short and a category look empty while matching
   * rows sit behind the cursor. "doc" is the server's name for
   * artifactMatchesCategory's default branch: not image, not audio, not a
   * bookmark or memory.
   */
  kind?: "image" | "audio" | "doc" | "bookmark"
  project?: boolean
  kg?: string
  /**
   * Connector-thread files are INCLUDED by default, which is parity with the
   * fan-out this replaces. Excluding them hides nothing noisy — connector
   * ingestion creates no artifacts — but would hide a file the user made by
   * talking to Ditto privately inside a connector thread.
   */
  includeConnectorThreads?: boolean
}

/** One keyset page of the cross-agent Files feed. */
export function listRecentArtifactsPage(
  options: ListRecentArtifactsOptions = {}
) {
  const params = new URLSearchParams()
  if (options.cursor) params.set("cursor", options.cursor)
  if (options.limit) params.set("limit", String(options.limit))
  if (options.q) params.set("q", options.q)
  if (options.kind) params.set("kind", options.kind)
  if (options.project !== undefined)
    params.set("project", String(options.project))
  if (options.kg) params.set("kg", options.kg)
  if (options.includeConnectorThreads === false) {
    params.set("includeConnectorThreads", "false")
  }
  const qs = params.toString()
  return fetchDittoAPIOrThrow(
    () => `/api/v5/artifacts/recent${qs ? `?${qs}` : ""}`,
    RecentArtifactsPageSchema
  )
}

/** The composer's @mention row: enough to match, label and resolve. */
export const MentionArtifactSchema = z.object({
  id: z.string(),
  path: z.string(),
  title: z.string().optional().default(""),
  fileType: z.string().optional().default(""),
  artifactType: z.string().optional().default(""),
  originalFilename: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
})

export type MentionArtifact = z.infer<typeof MentionArtifactSchema>

export const MentionArtifactsResponseSchema = z.object({
  items: z
    .array(MentionArtifactSchema)
    .nullish()
    .transform((v) => v ?? []),
})

/**
 * The mention catalog for one agent. Replaces draining that agent's entire
 * artifact corpus page by page to fuzzy-match four fields client-side; `q`
 * narrows server-side, which the old path never used.
 */
export function listAgentArtifactMentions(
  agentId: string,
  options: {
    q?: string
    limit?: number
    kg?: string
    /** Refuse an answer for anyone else. */
    expectedUserID?: string
  } = {}
) {
  const params = new URLSearchParams()
  if (options.q) params.set("q", options.q)
  if (options.limit) params.set("limit", String(options.limit))
  if (options.kg) params.set("kg", options.kg)
  const qs = params.toString()
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/agents/${encodeURIComponent(normalizeAgentId(agentId))}/artifacts/mentions${qs ? `?${qs}` : ""}`,
    MentionArtifactsResponseSchema,
    ...(options.expectedUserID
      ? [{ expectedUserID: options.expectedUserID }]
      : [])
  )
}

export const RecentProjectSchema = AgentProjectSchema.extend({
  agentId: z.string(),
})

export const RecentProjectsResponseSchema = z.object({
  projects: z
    .array(RecentProjectSchema)
    .nullish()
    .transform((v) => v ?? []),
})

/**
 * Every project across every agent, in one request.
 *
 * The per-agent /projects endpoint exists so the Projects grid never pages
 * through file artifacts — but the grid is agent-agnostic, so it was still
 * calling that endpoint once per agent. `agentId` rides on each row because a
 * project is opened against the agent that owns its files, and without the
 * fan-out the client no longer knows which agent it asked.
 */
export function listRecentProjectsPage(kg?: string) {
  const qs = kg ? `?kg=${encodeURIComponent(kg)}` : ""
  return fetchDittoAPIOrThrow(
    () => `/api/v5/artifacts/projects${qs}`,
    RecentProjectsResponseSchema
  )
}
