import type { User } from "firebase/auth"
import { z } from "zod"
import { AgentArtifactSchema } from "@/api/agentArtifacts"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const MAX_AUDIO_ARTIFACT_UPLOAD_BYTES = 200 * 1024 * 1024 // 200 MiB

const AUDIO_EXTENSIONS = new Set([
  "mp3",
  "m4a",
  "wav",
  "ogg",
  "flac",
  "aac",
  "opus",
  "webm",
  "mpeg",
  "mpga",
  "mp4",
])

export function isAudioUploadFile(file: Pick<File, "name" | "type">): boolean {
  const mime = (file.type || "").trim().toLowerCase()
  if (mime.startsWith("audio/")) return true
  if (mime.startsWith("video/")) return false
  const name = (file.name || "").trim().toLowerCase()
  const dot = name.lastIndexOf(".")
  if (dot < 0 || dot === name.length - 1) return false
  const ext = name.slice(dot + 1)
  return !["mp4", "webm", "mpeg"].includes(ext) && AUDIO_EXTENSIONS.has(ext)
}

/**
 * Extracts appID from a Space KG identifier ("app_<appID>_<ownerUID>").
 * Matches backend kgauth.ParseAppKGID (last underscore separates ownerUID).
 */
export function parseSpaceAppIdFromKg(kg?: string | null): string | null {
  const value = (kg ?? "").trim()
  if (!value.startsWith("app_")) return null
  const rest = value.slice(4)
  const sep = rest.lastIndexOf("_")
  if (sep <= 0 || sep >= rest.length - 1) return null
  const appId = rest.slice(0, sep).trim()
  return appId || null
}

export const SpaceMediaIngestJobSchema = z.object({
  id: z.string(),
  appID: z.string().default(""),
  kgID: z.string().default(""),
  artifactId: z.string().optional().default(""),
  mediaType: z.string().default("audio"),
  sourceHash: z.string().default(""),
  sourceName: z.string().optional().default(""),
  title: z.string().optional().default(""),
  contentType: z.string().optional().default(""),
  language: z.string().optional().default(""),
  status: z.enum(["queued", "running", "completed", "failed"]),
  errorCode: z.string().optional().default(""),
  errorMessage: z.string().optional().default(""),
  sizeBytes: z.number().default(0),
  durationSeconds: z.number().default(0),
  audioSegments: z.number().default(0),
  chunksTotal: z.number().default(0),
  chunksSaved: z.number().default(0),
  chunksSkipped: z.number().default(0),
  createdAt: z.string().default(""),
  updatedAt: z.string().default(""),
  startedAt: z.string().nullable().optional(),
  completedAt: z.string().nullable().optional(),
})
export type SpaceMediaIngestJob = z.infer<typeof SpaceMediaIngestJobSchema>

export const EnqueueSpaceMediaIngestSchema = z.object({
  job: SpaceMediaIngestJobSchema,
  deduplicated: z.boolean().default(false),
})
export type EnqueueSpaceMediaIngestResponse = z.infer<
  typeof EnqueueSpaceMediaIngestSchema
>

export const ListSpaceMediaIngestJobsSchema = z.object({
  jobs: z.array(SpaceMediaIngestJobSchema).default([]),
})

export const UploadAudioArtifactResponseSchema = z.object({
  artifact: AgentArtifactSchema,
  ingestJob: SpaceMediaIngestJobSchema.optional(),
  ingestError: z.string().optional().default(""),
})
export type UploadAudioArtifactResponse = z.infer<
  typeof UploadAudioArtifactResponseSchema
>

export function uploadSpaceAudioArtifact(
  input: {
    agentId?: string
    kg?: string
    file: File
    title?: string
    path?: string
    ingestToGraph?: boolean
    /** Store under the next free name when the path is taken. */
    keepBoth?: boolean
  },
  options: { user?: User; signal?: AbortSignal } = {}
) {
  const agent = encodeURIComponent((input.agentId ?? "").trim() || "main")
  const kgQuery = input.kg?.trim()
    ? `?kg=${encodeURIComponent(input.kg.trim())}`
    : ""
  const form = new FormData()
  form.append("file", input.file, input.file.name)
  if (input.title?.trim()) form.append("title", input.title.trim())
  if (input.path?.trim()) form.append("path", input.path.trim())
  if (input.ingestToGraph) form.append("ingestToGraph", "true")
  if (input.keepBoth) form.append("keepBoth", "true")

  return fetchDittoAPIOrThrow(
    `/api/v5/agents/${agent}/artifacts/upload${kgQuery}`,
    UploadAudioArtifactResponseSchema,
    {
      method: "POST",
      body: form,
      user: options.user,
      signal: options.signal,
    }
  )
}

export function enqueueSpaceMediaIngest(
  appId: string,
  input: {
    artifactId?: string
    url?: string
    title?: string
    sourceName?: string
  },
  options: { user?: User } = {}
) {
  return fetchDittoAPIOrThrow(
    `/api/v5/graphs/${encodeURIComponent(appId)}/media-ingest`,
    EnqueueSpaceMediaIngestSchema,
    {
      method: "POST",
      body: input,
      user: options.user,
    }
  )
}

export function listSpaceMediaIngestJobs(
  appId: string,
  limit = 50,
  options: { user?: User } = {}
) {
  return fetchDittoAPIOrThrow(
    `/api/v5/graphs/${encodeURIComponent(appId)}/media-ingest?limit=${encodeURIComponent(String(limit))}`,
    ListSpaceMediaIngestJobsSchema,
    {
      method: "GET",
      user: options.user,
    }
  )
}
