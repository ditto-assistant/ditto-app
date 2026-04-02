import { z } from "zod"
import type { Memory } from "@/api/memories"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { formatTimestamp } from "@/lib/time"
import type { ContentV2 } from "@/types/memory"
import type { Result } from "@/types/common"

const SUBJECT_MEMORIES_DEFAULT_PAGE = 1
const SUBJECT_MEMORIES_DEFAULT_PAGE_SIZE = 10
const SUBJECT_MEMORIES_MAX_PAGE_SIZE = 100

export type SubjectMemoriesOrderBy = "timestamp"
export type SubjectMemoriesOrderDirection = "asc" | "desc"

const SUBJECT_MEMORIES_DEFAULT_ORDER_BY: SubjectMemoriesOrderBy = "timestamp"
const SUBJECT_MEMORIES_DEFAULT_ORDER_DIRECTION: SubjectMemoriesOrderDirection =
  "desc"

const SubjectMemoriesPageParamsSchema = z.object({
  page: z.number().int().min(1).default(SUBJECT_MEMORIES_DEFAULT_PAGE),
  pageSize: z
    .number()
    .int()
    .min(1)
    .max(SUBJECT_MEMORIES_MAX_PAGE_SIZE)
    .default(SUBJECT_MEMORIES_DEFAULT_PAGE_SIZE),
  orderBy: z
    .literal(SUBJECT_MEMORIES_DEFAULT_ORDER_BY)
    .default(SUBJECT_MEMORIES_DEFAULT_ORDER_BY),
  direction: z
    .enum(["asc", "desc"])
    .default(SUBJECT_MEMORIES_DEFAULT_ORDER_DIRECTION),
})

const SubjectMemorySubjectSchema = z.object({
  id: z.string().uuid(),
  subjectText: z.string(),
  description: z.string().nullable(),
})

const ToolCallSchema = z.object({
  id: z.string(),
  name: z.string(),
  args: z.string(),
})

const ToolCallResponseSchema = z.object({
  id: z.string(),
  output: z.string(),
})

const AnnotationURLCitationSchema = z.object({
  end_index: z.number().int(),
  start_index: z.number().int(),
  title: z.string(),
  url: z.string().url(),
})

const ContentAnnotationSchema = z.object({
  type: z.string(),
  url_citation: AnnotationURLCitationSchema.nullable().optional(),
})

const SubjectMemoryUnderlyingContentTypeSchema = z.enum([
  "unknown",
  "image",
  "file",
  "audio",
  "tool_call",
  "text",
])

const SubjectMemoryContentTypeSchema = z.enum([
  "text",
  "reasoning",
  "image",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
  "audio/wav",
  "audio/x-wav",
  "audio/mp3",
  "audio/mpeg",
  "audio/mp4",
  "audio/x-m4a",
  "audio/flac",
  "audio/ogg",
  "audio/aac",
  "audio/x-aac",
  "audio/m4a",
  "audio/mpga",
  "audio/pcm",
  "audio/webm",
  "tool_call",
  "tool_result",
  "tool_result_image",
])

const SubjectMemoryContentBaseSchema = z.object({
  contentType: SubjectMemoryContentTypeSchema,
  underlyingContentType: SubjectMemoryUnderlyingContentTypeSchema,
  content: z.string(),
  annotations: z.array(ContentAnnotationSchema).nullable(),
  id: z.number().int().nullable(),
  originalFilename: z.string().nullable(),
})

const SubjectMemoryContentSchema = z.discriminatedUnion("contentType", [
  SubjectMemoryContentBaseSchema.extend({
    contentType: z.enum([
      "text",
      "reasoning",
      "image",
      "image/png",
      "image/jpeg",
      "image/webp",
      "image/gif",
      "application/pdf",
      "audio/wav",
      "audio/x-wav",
      "audio/mp3",
      "audio/mpeg",
      "audio/mp4",
      "audio/x-m4a",
      "audio/flac",
      "audio/ogg",
      "audio/aac",
      "audio/x-aac",
      "audio/m4a",
      "audio/mpga",
      "audio/pcm",
      "audio/webm",
    ]),
    toolCall: z.null(),
    toolCallResponse: z.null(),
  }),
  SubjectMemoryContentBaseSchema.extend({
    contentType: z.literal("tool_call"),
    toolCall: ToolCallSchema,
    toolCallResponse: z.null(),
  }),
  SubjectMemoryContentBaseSchema.extend({
    contentType: z.literal("tool_result"),
    toolCall: z.null(),
    toolCallResponse: ToolCallResponseSchema,
  }),
  SubjectMemoryContentBaseSchema.extend({
    contentType: z.literal("tool_result_image"),
    toolCall: z.null(),
    toolCallResponse: ToolCallResponseSchema,
  }),
])

const SubjectMemoryPairItemSchema = z.object({
  id: z.string().uuid(),
  title: z.string().nullable(),
  description: z.string().nullable(),
  source: z.string().nullable(),
  sourceContext: z.string().nullable(),
  input: z.array(SubjectMemoryContentSchema),
  output: z.array(SubjectMemoryContentSchema),
  timestamp: z.iso.datetime({ offset: true }),
  subjects: z.array(SubjectMemorySubjectSchema).nullable(),
})

function parseToolArgs(args: string): {
  args: Record<string, unknown>
  rawArguments?: string
} {
  try {
    const parsed: unknown = JSON.parse(args)
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return {
        args: parsed as Record<string, unknown>,
        rawArguments: args,
      }
    }
  } catch {
    // Fall through to preserve raw arguments below.
  }

  return {
    args: {},
    rawArguments: args,
  }
}

function toContentPart(
  content: z.infer<typeof SubjectMemoryContentSchema>
): ContentV2 {
  return {
    type: content.contentType,
    underlyingContentType: content.underlyingContentType,
    content: content.content,
    annotations: content.annotations ?? undefined,
    id: content.id !== null ? String(content.id) : undefined,
    originalFilename: content.originalFilename ?? undefined,
    toolCall: content.toolCall
      ? {
          id: content.toolCall.id,
          name: content.toolCall.name,
          ...parseToolArgs(content.toolCall.args),
        }
      : undefined,
    toolCallResponse: content.toolCallResponse ?? undefined,
  }
}

export interface SubjectMemorySubject {
  id: string
  subjectText: string
  description: string | null
}

export interface SubjectMemoryPairDetails {
  id: string
  title: string | null
  description: string | null
  source: string | null
  sourceContext: string | null
  timestamp: string
  timestampFormatted: string
  subjects: SubjectMemorySubject[] | null
}

export interface SubjectMemoryItem {
  memory: Memory
  details: SubjectMemoryPairDetails
}

export interface SubjectMemoriesPage {
  items: SubjectMemoryItem[]
  page: number
  nextPage: number
  prevPage?: number
  pageSize: number
}

export const SubjectMemoriesPageSchema: z.ZodType<SubjectMemoriesPage> = z
  .object({
    items: z.array(SubjectMemoryPairItemSchema),
    page: z.number().int().min(1),
    nextPage: z.number().int().min(1),
    prevPage: z.number().int().min(0).optional(),
    pageSize: z.number().int().min(1),
  })
  .transform((data) => ({
    ...data,
    items: data.items.map((item) => ({
      memory: {
        id: item.id,
        timestamp: new Date(item.timestamp),
        input: item.input.map(toContentPart),
        output: item.output.map(toContentPart),
      },
      details: {
        id: item.id,
        title: item.title,
        description: item.description,
        source: item.source,
        sourceContext: item.sourceContext,
        timestamp: item.timestamp,
        timestampFormatted: formatTimestamp(item.timestamp),
        subjects: item.subjects,
      },
    })),
  }))

export function getSubjectMemoriesPage({
  subjectId,
  page = SUBJECT_MEMORIES_DEFAULT_PAGE,
  pageSize = SUBJECT_MEMORIES_DEFAULT_PAGE_SIZE,
  orderBy = SUBJECT_MEMORIES_DEFAULT_ORDER_BY,
  direction = SUBJECT_MEMORIES_DEFAULT_ORDER_DIRECTION,
}: {
  subjectId: string
  page?: number
  pageSize?: number
  orderBy?: SubjectMemoriesOrderBy
  direction?: SubjectMemoriesOrderDirection
}): Promise<Result<SubjectMemoriesPage>> {
  const params = SubjectMemoriesPageParamsSchema.parse({
    page,
    pageSize,
    orderBy,
    direction,
  })

  return fetchDittoAPI((userId) => {
    const query = new URLSearchParams({
      page: String(params.page),
      pageSize: String(params.pageSize),
      orderBy: params.orderBy,
      direction: params.direction,
    })
    return `/api/v5/users/${userId}/kg/subjects/${subjectId}/pairs?${query.toString()}`
  }, SubjectMemoriesPageSchema)
}
