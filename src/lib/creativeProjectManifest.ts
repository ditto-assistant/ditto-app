import { z } from "zod"

const nonempty = z.string().trim().min(1)
const metadataValue = z.union([z.string(), z.number().finite(), z.boolean()])

/** Identity only. The Library artifact remains the owner of bytes and access. */
export const CreativeArtifactRefSchema = z
  .object({
    graphKgID: z.string(),
    agentId: nonempty,
    artifactId: nonempty,
    revision: z.number().int().nonnegative(),
  })
  .strict()

export const CreativeJobRefSchema = z
  .object({
    graphKgID: z.string(),
    jobId: nonempty,
    attempt: z.number().int().positive(),
    provider: nonempty,
    model: nonempty,
    parameters: z.record(z.string(), metadataValue),
  })
  .strict()

export const CreativeOutputRefSchema = CreativeArtifactRefSchema.extend({
  jobId: nonempty.nullable(),
}).strict()

export const CreativeProjectManifestV1Schema = z
  .object({
    version: z.literal(1),
    projectId: nonempty,
    graphKgID: z.string(), // "" is Personal Main Memory.
    title: nonempty.max(200),
    medium: z.enum(["image", "video", "audio", "document"]),
    createdAt: z.number().int().positive(),
    updatedAt: z.number().int().positive(),
    inputs: z
      .object({
        brief: z.string().max(10_000),
        prompt: z.string().max(50_000),
        script: z.string().max(100_000),
        sources: z.array(CreativeArtifactRefSchema).max(50),
      })
      .strict(),
    jobs: z.array(CreativeJobRefSchema).max(100),
    outputs: z.array(CreativeOutputRefSchema).max(100),
    selectedOutput: CreativeArtifactRefSchema.nullable(),
    exportRecipe: z
      .object({
        format: nonempty,
        options: z.record(z.string(), metadataValue),
      })
      .strict()
      .nullable(),
    provenance: z
      .object({
        attribution: z.string().max(2_000),
        rights: z.string().max(2_000),
        notes: z.string().max(5_000),
      })
      .strict(),
  })
  .strict()
  .superRefine((project, ctx) => {
    for (const ref of [...project.inputs.sources, ...project.outputs]) {
      if (ref.graphKgID !== project.graphKgID) {
        ctx.addIssue({
          code: "custom",
          message: "Artifact reference belongs to another graph",
        })
      }
    }
    for (const job of project.jobs) {
      if (job.graphKgID !== project.graphKgID) {
        ctx.addIssue({
          code: "custom",
          message: "Job reference belongs to another graph",
        })
      }
    }
    const jobIds = new Set(project.jobs.map((job) => job.jobId))
    for (const output of project.outputs) {
      if (output.jobId && !jobIds.has(output.jobId)) {
        ctx.addIssue({
          code: "custom",
          message: "Output references a job absent from the project",
        })
      }
    }
    if (project.updatedAt < project.createdAt) {
      ctx.addIssue({
        code: "custom",
        message: "Project dates are out of order",
      })
    }
    const selected = project.selectedOutput
    if (
      selected &&
      !project.outputs.some(
        (output) =>
          output.graphKgID === selected.graphKgID &&
          output.agentId === selected.agentId &&
          output.artifactId === selected.artifactId &&
          output.revision === selected.revision
      )
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Selected output is not in project outputs",
      })
    }
  })

export type CreativeProjectManifestV1 = z.infer<
  typeof CreativeProjectManifestV1Schema
>

export interface CreativeProjectDraftScope {
  uid: string
  graphKgID: string
  projectId: string
}

const CreativeProjectDraftSchema = z
  .object({
    storageVersion: z.literal(1),
    uid: nonempty,
    graphKgID: z.string(),
    projectId: nonempty,
    localRevision: z.number().int().positive(),
    savedAt: z.number().int().positive(),
    manifest: CreativeProjectManifestV1Schema,
  })
  .strict()
  .superRefine((draft, ctx) => {
    if (
      draft.graphKgID !== draft.manifest.graphKgID ||
      draft.projectId !== draft.manifest.projectId
    ) {
      ctx.addIssue({ code: "custom", message: "Draft scope does not match" })
    }
  })

export type CreativeProjectDraft = z.infer<typeof CreativeProjectDraftSchema>
type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">
export type CreativeDraftRead =
  | { status: "missing" | "invalid" | "unavailable" }
  | { status: "ready"; draft: CreativeProjectDraft }
export type CreativeDraftWrite =
  | { status: "saved"; localRevision: number }
  | { status: "conflict" | "invalid" | "unavailable" }

const browserStorage = (): DraftStorage | null =>
  typeof localStorage === "undefined" ? null : localStorage

export const creativeProjectDraftKey = (scope: CreativeProjectDraftScope) =>
  `ditto:studio:project-draft:v1:${JSON.stringify([scope.uid, scope.graphKgID, scope.projectId])}`

export function readCreativeProjectDraft(
  scope: CreativeProjectDraftScope,
  storage: DraftStorage | null = browserStorage()
): CreativeDraftRead {
  if (!scope.uid.trim() || !scope.projectId.trim()) return { status: "invalid" }
  if (!storage) return { status: "unavailable" }
  try {
    const raw = storage.getItem(creativeProjectDraftKey(scope))
    if (raw === null) return { status: "missing" }
    let decoded: unknown
    try {
      decoded = JSON.parse(raw)
    } catch {
      return { status: "invalid" }
    }
    const parsed = CreativeProjectDraftSchema.safeParse(decoded)
    if (!parsed.success) return { status: "invalid" }
    const draft = parsed.data
    if (
      draft.uid !== scope.uid ||
      draft.graphKgID !== scope.graphKgID ||
      draft.projectId !== scope.projectId
    )
      return { status: "invalid" }
    return { status: "ready", draft }
  } catch {
    return { status: "unavailable" }
  }
}

/** Local recovery only; the save result makes no claim about backend durability. */
export function writeCreativeProjectDraft(
  scope: CreativeProjectDraftScope,
  manifest: CreativeProjectManifestV1,
  expectedLocalRevision: number,
  storage: DraftStorage | null = browserStorage(),
  now = Date.now()
): CreativeDraftWrite {
  if (
    !scope.uid.trim() ||
    !scope.projectId.trim() ||
    !Number.isInteger(expectedLocalRevision) ||
    expectedLocalRevision < 0 ||
    manifest.projectId !== scope.projectId ||
    manifest.graphKgID !== scope.graphKgID ||
    !CreativeProjectManifestV1Schema.safeParse(manifest).success
  )
    return { status: "invalid" }
  const previous = readCreativeProjectDraft(scope, storage)
  if (previous.status === "invalid" || previous.status === "unavailable")
    return { status: previous.status }
  const currentRevision =
    previous.status === "ready" ? previous.draft.localRevision : 0
  if (currentRevision !== expectedLocalRevision) return { status: "conflict" }
  if (!storage) return { status: "unavailable" }
  const localRevision = currentRevision + 1
  const draft = {
    storageVersion: 1,
    ...scope,
    localRevision,
    savedAt: now,
    manifest,
  }
  if (!CreativeProjectDraftSchema.safeParse(draft).success)
    return { status: "invalid" }
  try {
    storage.setItem(creativeProjectDraftKey(scope), JSON.stringify(draft))
    return { status: "saved", localRevision }
  } catch {
    return { status: "unavailable" }
  }
}

export function clearCreativeProjectDraft(
  scope: CreativeProjectDraftScope,
  storage: DraftStorage | null = browserStorage()
): boolean {
  if (!scope.uid.trim() || !scope.projectId.trim() || !storage) return false
  try {
    storage.removeItem(creativeProjectDraftKey(scope))
    return true
  } catch {
    return false
  }
}
