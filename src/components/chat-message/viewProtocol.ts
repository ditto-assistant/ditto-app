import { z } from "zod"
import type { ContentV2 } from "@/api/getMemories"

/**
 * Wire contract for a view: a typed card the chat model asks for with one
 * `show_<kind>` tool call (backend `pkg/services/views`). The backend checks
 * every view and writes the facts a person would take as true (which compare
 * rows differ, timeline order and dates in words, which way a series trends),
 * so this schema only has to recognize the shape.
 *
 * `served-views.json` is a copy of the backend's
 * `pkg/services/views/testdata/served_views.json`; `viewProtocol.test.ts`
 * parses and draws every entry, so a change on either side that the other does
 * not follow fails a test.
 */

export const VIEW_KIND = "view" as const
export const VIEW_VERSION = 1 as const

const ToneSchema = z.enum(["positive", "caution", "negative"])

const SourceSchema = z.object({
  title: z.string(),
  url: z.string().url(),
})

const FactSchema = z.object({ label: z.string(), value: z.string() })

const TableBodySchema = z.object({
  columns: z.array(z.string()).min(1),
  rows: z.array(z.array(z.string())),
  more: z.string().optional(),
})

const ListBodySchema = z.object({
  ranked: z.boolean().optional(),
  items: z.array(
    z.object({
      title: z.string(),
      detail: z.string().optional(),
      tone: ToneSchema.optional(),
    })
  ),
})

const MetricBodySchema = z.object({
  label: z.string(),
  value: z.string(),
  detail: z.string().optional(),
  series: z.array(z.number()).optional(),
  trend: z.enum(["up", "down", "flat"]).optional(),
  estimate: z.boolean().optional(),
})

const CompareBodySchema = z.object({
  options: z.array(z.string()).min(2),
  rows: z.array(
    z.object({
      label: z.string(),
      cells: z.array(z.string()),
      differs: z.boolean(),
    })
  ),
  differing: z.number(),
})

const TimelineBodySchema = z.object({
  events: z.array(
    z.object({
      when: z.string(),
      datetime: z.string(),
      title: z.string(),
      detail: z.string().optional(),
      tone: ToneSchema.optional(),
    })
  ),
  more: z.number().optional(),
  untimed: z.number().optional(),
})

const ViewBaseSchema = z.object({
  kind: z.literal(VIEW_KIND),
  version: z.literal(VIEW_VERSION),
  title: z.string().optional(),
  note: z.string().optional(),
  next: z.array(z.string()).max(3).optional(),
  sources: z.array(SourceSchema).optional(),
  words: z.string(),
})

export const ViewSchema = z.discriminatedUnion("type", [
  ViewBaseSchema.extend({
    type: z.literal("facts"),
    facts: z.array(FactSchema).min(1),
  }),
  ViewBaseSchema.extend({ type: z.literal("table"), table: TableBodySchema }),
  ViewBaseSchema.extend({ type: z.literal("list"), list: ListBodySchema }),
  ViewBaseSchema.extend({
    type: z.literal("metric"),
    metrics: z.array(MetricBodySchema).min(1),
  }),
  ViewBaseSchema.extend({
    type: z.literal("compare"),
    compare: CompareBodySchema,
  }),
  ViewBaseSchema.extend({
    type: z.literal("timeline"),
    timeline: TimelineBodySchema,
  }),
])

export type ViewValue = z.infer<typeof ViewSchema>
export type ViewType = ViewValue["type"]

/** The view tools. `show_workflow` starts with show_ too but is not one. */
export const VIEW_TOOL_NAMES = [
  "show_facts",
  "show_table",
  "show_list",
  "show_metric",
  "show_compare",
  "show_timeline",
] as const

export const isViewToolName = (name: string | undefined): boolean =>
  !!name && (VIEW_TOOL_NAMES as readonly string[]).includes(name)

const parseOutput = (output: string | undefined): unknown => {
  if (!output) return undefined
  try {
    return JSON.parse(output)
  } catch {
    return undefined
  }
}

/** Whether a tool result output is a view the card can draw. */
export const isDrawableViewOutput = (output: string | undefined): boolean =>
  ViewSchema.safeParse(parseOutput(output)).success

/**
 * What a reply's show_* calls came to. A call is refused when its result is
 * anything but a drawable view: the backend's repair error (which carries the
 * turn's error `ref`, DITTO-1229) or a view this app cannot draw.
 */
export type ViewOutcome = {
  /** Call ids of refused views. */
  refusedCallIds: Set<string>
  /** Whether any view in the reply was drawn. */
  anyShown: boolean
  /** Part index of the last refused view's result, or -1. */
  lastRefusedAt: number
  /** The error reference of the last refused view, when the backend sent one. */
  ref?: string
}

export function viewOutcome(parts: readonly ContentV2[]): ViewOutcome {
  const viewCallIds = new Set(
    parts.flatMap((part) =>
      part.type === "tool_call" &&
      part.toolCall?.id &&
      isViewToolName(part.toolCall.name)
        ? [part.toolCall.id]
        : []
    )
  )
  const outcome: ViewOutcome = {
    refusedCallIds: new Set(),
    anyShown: false,
    lastRefusedAt: -1,
  }
  parts.forEach((part, index) => {
    const id = part.toolCallResponse?.id
    if (part.type !== "tool_result" || !id || !viewCallIds.has(id)) return
    const output = parseOutput(part.toolCallResponse?.output)
    if (ViewSchema.safeParse(output).success) {
      outcome.anyShown = true
      return
    }
    outcome.refusedCallIds.add(id)
    outcome.lastRefusedAt = index
    const ref =
      output && typeof output === "object" && "ref" in output
        ? (output as { ref?: unknown }).ref
        : undefined
    outcome.ref = typeof ref === "string" && ref ? ref : undefined
  })
  return outcome
}

/**
 * A finished reply needs a fallback when a view was refused, none was drawn,
 * and nothing readable came after the refusal: the model neither repaired the
 * card nor answered in prose, so without it the person sees only a step row.
 */
export function needsViewFallback(
  parts: readonly ContentV2[],
  outcome: ViewOutcome,
  streaming: boolean
): boolean {
  if (streaming || outcome.anyShown || outcome.lastRefusedAt < 0) return false
  return !parts.some(
    (part, index) =>
      index > outcome.lastRefusedAt &&
      (((part.type === "text" || part.type === "image") &&
        !!part.content?.trim()) ||
        part.type === "tool_result_image")
  )
}
