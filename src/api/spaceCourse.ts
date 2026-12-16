import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

// Space layouts built from components (DITTO-4054, epic DITTO-4040).
//
// Routes (flag `space_course_layout`, evaluated server-side for the caller or
// the Space owner, so `enabled` in the GET response is the only gate the app
// reads):
//   GET    /api/v5/graphs/{appId}/layout
//   PUT    /api/v5/graphs/{appId}/layout                       (managers)
//   DELETE /api/v5/graphs/{appId}/layout                       (managers)
//   GET    /api/v5/graphs/{appId}/course/progress              (the caller's own)
//   PUT    /api/v5/graphs/{appId}/course/progress/{artifactId} (the caller's own)

// Go encodes an empty slice as null; read both as an empty list.
const list = <T extends z.ZodType>(item: T) =>
  z
    .array(item)
    .nullish()
    .transform((v) => v ?? [])

const text = z
  .string()
  .nullish()
  .transform((v) => v ?? "")

export const LayoutVisibilitySchema = z.enum([
  "all_members",
  "student_only",
  "builder_only",
])
export type LayoutVisibility = z.infer<typeof LayoutVisibilitySchema>

export const LayoutComponentSchema = z.object({
  id: z.string(),
  // Unknown component types from a newer backend are kept and skipped by the
  // renderer rather than failing the whole layout.
  type: z.string(),
  visibility: LayoutVisibilitySchema.catch("builder_only"),
})
export type LayoutComponent = z.infer<typeof LayoutComponentSchema>

export const SpaceLayoutSchema = z.object({
  template: z.string(),
  components: list(LayoutComponentSchema),
  welcomeNote: text,
  instructorName: text,
  updatedAt: text,
})
export type SpaceLayout = z.infer<typeof SpaceLayoutSchema>

const count = z.number().int().nonnegative().catch(0)

export const SpaceLayoutResponseSchema = z.object({
  enabled: z.boolean().catch(false),
  layout: SpaceLayoutSchema.nullish().transform((v) => v ?? null),
  space: z.object({
    appId: z.string(),
    kgId: z.string(),
    name: text,
    description: text,
    instructorName: text,
  }),
  viewer: z.object({
    role: text,
    canManage: z.boolean().catch(false),
    archived: z.boolean().catch(false),
  }),
  lessons: list(
    z.object({ artifactId: z.string(), durationSeconds: z.number() })
  ),
  builder: z
    .object({
      members: count,
      students: count,
      indexing: z.object({
        queued: count,
        running: count,
        completed: count,
        failed: count,
      }),
    })
    .nullish()
    .transform((v) => v ?? null),
})
export type SpaceLayoutResponse = z.infer<typeof SpaceLayoutResponseSchema>

export const LessonProgressSchema = z.object({
  artifactId: z.string(),
  positionSeconds: z.number().catch(0),
  durationSeconds: z.number().catch(0),
  completed: z.boolean().catch(false),
  completedAt: text,
  updatedAt: text,
})
export type LessonProgress = z.infer<typeof LessonProgressSchema>

const ProgressListSchema = z.object({ items: list(LessonProgressSchema) })
const ProgressPutSchema = z.object({ progress: LessonProgressSchema })
const LayoutPutSchema = z.object({ layout: SpaceLayoutSchema })

const layoutPath = (appId: string) =>
  `/api/v5/graphs/${encodeURIComponent(appId)}/layout`
const progressPath = (appId: string) =>
  `/api/v5/graphs/${encodeURIComponent(appId)}/course/progress`

export function fetchSpaceLayout(appId: string, signal?: AbortSignal) {
  return fetchDittoAPIOrThrow(
    () => layoutPath(appId),
    SpaceLayoutResponseSchema,
    { signal }
  )
}

export interface SpaceLayoutUpdate {
  template?: "course"
  welcomeNote?: string
  instructorName?: string
  components?: LayoutComponent[]
}

export function updateSpaceLayout(appId: string, update: SpaceLayoutUpdate) {
  return fetchDittoAPIOrThrow(() => layoutPath(appId), LayoutPutSchema, {
    method: "PUT",
    body: { template: "course", ...update },
  })
}

export function deleteSpaceLayout(appId: string) {
  return fetchDittoAPIOrThrow(() => layoutPath(appId), z.unknown(), {
    method: "DELETE",
  })
}

export function fetchCourseProgress(appId: string, signal?: AbortSignal) {
  return fetchDittoAPIOrThrow(() => progressPath(appId), ProgressListSchema, {
    signal,
  })
}

export interface LessonProgressUpdate {
  positionSeconds: number
  durationSeconds: number
  completed?: boolean
}

export function saveLessonProgress(
  appId: string,
  artifactId: string,
  update: LessonProgressUpdate
) {
  return fetchDittoAPIOrThrow(
    () => `${progressPath(appId)}/${encodeURIComponent(artifactId)}`,
    ProgressPutSchema,
    {
      method: "PUT",
      body: {
        positionSeconds: Math.max(
          0,
          Math.round(update.positionSeconds * 10) / 10
        ),
        durationSeconds: Math.max(
          0,
          Math.round(update.durationSeconds * 10) / 10
        ),
        ...(update.completed === undefined
          ? {}
          : { completed: update.completed }),
      },
    }
  )
}

const TranscriptChunkSchema = z.object({
  index: z.number(),
  startSeconds: z.number(),
  endSeconds: z.number(),
  text: z.string(),
})

const TranscriptListSchema = z.object({
  items: z.array(TranscriptChunkSchema),
})

export type CourseTranscriptChunk = z.infer<typeof TranscriptChunkSchema>

export function fetchCourseLessonTranscript(
  appId: string,
  artifactId: string,
  signal?: AbortSignal
) {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/graphs/${encodeURIComponent(appId)}/course/lessons/${encodeURIComponent(artifactId)}/transcript`,
    TranscriptListSchema,
    { signal }
  )
}

export const spaceLayoutQueryKey = (uid: string, appId: string) =>
  ["space-layout", uid, appId] as const
export const courseProgressQueryKey = (uid: string, appId: string) =>
  ["space-course-progress", uid, appId] as const
export const courseTranscriptQueryKey = (
  uid: string,
  appId: string,
  artifactId: string
) => ["space-course-transcript", uid, appId, artifactId] as const
