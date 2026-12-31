import { z } from "zod"

// Mirrors pkg/api/v5/app_endpoints.go ReceiptsResponse: the signed-in user's
// receipts across billing legs, with the app that spent them when a
// third-party app did (under the user's credits:spend consent).

export const ReceiptSchema = z.object({
  id: z.number(),
  timestamp: z.string(),
  leg: z.string(),
  category: z.string().optional(),
  serviceName: z.string().optional(),
  appID: z.string().optional(),
  model: z.string().optional(),
  provider: z.string().optional(),
  billing: z.string().optional(),
  machineSize: z.string().optional(),
  vcpu: z.number().optional(),
  memoryGiB: z.number().optional(),
  durationSeconds: z.number().optional(),
  hourlyRateMicroUsd: z.number().optional(),
  dittoTokens: z.number().default(0),
  /**
   * Fraction of one week's plan usage this charge took (0.01 is 1%). Present
   * only when a weekly plan paid some of it.
   */
  planShare: z.number().optional(),
  /** The part of the charge a credit balance paid. */
  walletCredits: z.number().optional(),
  /** Receipts one operation wrote, when more than one. */
  receiptCount: z.number().optional(),
  estimatedTokens: z.number().default(0),
  inputTokens: z.number().default(0),
  outputTokens: z.number().default(0),
  totalTokens: z.number().default(0),
  cachedInputTokens: z.number().default(0),
})
export type Receipt = z.infer<typeof ReceiptSchema>

export const ReceiptSummaryLineSchema = z.object({
  leg: z.string(),
  appID: z.string().optional(),
  appName: z.string().optional(),
  calls: z.number().default(0),
  dittoTokens: z.number().default(0),
  /** Weeks of plan usage these calls took (0.01 is 1% of a week). */
  planShare: z.number().optional(),
  walletCredits: z.number().optional(),
  estimatedTokens: z.number().default(0),
})
export type ReceiptSummaryLine = z.infer<typeof ReceiptSummaryLineSchema>

export const ReceiptsResponseSchema = z.object({
  since: z.string().optional(),
  receipts: z.array(ReceiptSchema).default([]),
  summary: z.array(ReceiptSummaryLineSchema).default([]),
  limit: z.number().optional(),
  offset: z.number().optional(),
})
export type ReceiptsResponse = z.infer<typeof ReceiptsResponseSchema>

export const RECEIPT_LEGS = ["", "ditto", "byok", "covered"] as const
export type ReceiptLeg = (typeof RECEIPT_LEGS)[number]

export function receiptsPath(args: {
  leg?: string
  app?: string
  days?: number
  limit?: number
  offset?: number
}): string {
  const params = new URLSearchParams()
  if (args.leg) params.set("leg", args.leg)
  if (args.app) params.set("app", args.app)
  params.set("days", String(args.days ?? 30))
  params.set("limit", String(args.limit ?? 100))
  if (args.offset) params.set("offset", String(args.offset))
  return `/api/v5/me/receipts?${params.toString()}`
}

/** The last receipt a page showed; the next page lists receipts older than it. */
export interface ReceiptCursor {
  timestamp: string
  id: number
}

/** Where one page of a browsing session starts. */
export interface ReceiptPageAnchor {
  /** Lower bound for the page's position in the newest-first list. */
  offset: number
  /** Absent on the first page, which always shows the newest receipts. */
  after?: ReceiptCursor
  /** Rows earlier pages of this session showed (0 on the first page). */
  shownBefore?: number
}

/**
 * Plain-object copy of a page anchor. In Solid 2, `useQuery` exposes
 * `data.nextAnchor` as a live projection proxy; storing that proxy in the
 * signal that feeds `useReceiptsPage` creates a reactive cycle between the
 * query's options memo and its own projection store, locking up and OOMing
 * the tab on Next.
 */
export function snapshotReceiptAnchor(
  anchor: ReceiptPageAnchor
): ReceiptPageAnchor {
  return {
    offset: anchor.offset,
    ...(anchor.shownBefore !== undefined
      ? { shownBefore: anchor.shownBefore }
      : {}),
    ...(anchor.after
      ? {
          after: {
            timestamp: anchor.after.timestamp,
            id: anchor.after.id,
          },
        }
      : {}),
  }
}

export interface ReceiptsPage {
  page: number
  /** Rows earlier pages of this session showed; this page starts after them. */
  shownBefore: number
  receipts: Receipt[]
  summary: ReceiptSummaryLine[]
  hasNext: boolean
  /** Anchor offset for the page after this one. */
  nextOffset: number
  /**
   * Where the page after this one starts. It keeps this page's cursor when
   * the page came back empty, so a page turn always moves forward.
   */
  nextAnchor: ReceiptPageAnchor
}

// Seconds-resolution epoch plus the fraction as nanoseconds, so RFC 3339
// timestamps with up to nine fractional digits compare exactly (Date.parse
// alone stops at milliseconds, and the backend breaks ties by id below that).
function timestampKey(value: string): [number, number] {
  const match = /^(.*?)(?:\.(\d+))?(Z|[+-]\d\d:?\d\d)?$/i.exec(value)
  if (!match) return [Date.parse(value) || 0, 0]
  const [, base, fraction = "", zone = "Z"] = match
  const seconds = Date.parse(`${base}${zone}`)
  const nanos = Number((fraction + "000000000").slice(0, 9))
  return [Number.isNaN(seconds) ? Date.parse(value) || 0 : seconds, nanos]
}

/**
 * True when `receipt` sorts after `cursor` in the backend's order
 * (`timestamp DESC, id DESC`), i.e. it is older than the cursor row.
 */
export function isOlderThan(
  receipt: Pick<Receipt, "timestamp" | "id">,
  cursor: ReceiptCursor
): boolean {
  const [rs, rn] = timestampKey(receipt.timestamp)
  const [cs, cn] = timestampKey(cursor.timestamp)
  if (rs !== cs) return rs < cs
  if (rn !== cn) return rn < cn
  return receipt.id < cursor.id
}

/** Extra rows fetched past a page so receipts written meanwhile do not shift it. */
export const RECEIPTS_PAGE_SLACK = 24
/** The endpoint's largest page; catch-up fetches use it to skip ahead fast. */
const MAX_LIMIT = 500
const MAX_PAGE_ATTEMPTS = 8

/**
 * Load one page of receipts without duplicating or skipping rows when new
 * receipts arrive between page turns. The endpoint only pages by offset and a
 * new receipt lands at the front of the newest-first list, shifting every
 * later row. So a page after the first fetches from its anchor's offset (a
 * lower bound: inserts only push rows later) with some slack, keeps only rows
 * strictly older than the last row the previous page showed, and moves its
 * offset forward if more receipts arrived than the slack covers.
 */
export async function fetchReceiptsPage(
  load: (path: string) => Promise<ReceiptsResponse | undefined>,
  args: {
    leg: string
    app: string
    days: number
    page: number
    pageSize: number
    anchor: ReceiptPageAnchor
  }
): Promise<ReceiptsPage> {
  const { anchor, pageSize } = args
  let limit = pageSize + 1 + (anchor.after ? RECEIPTS_PAGE_SLACK : 0)
  let offset = anchor.offset
  for (let attempt = 1; ; attempt++) {
    const response = await load(
      receiptsPath({
        leg: args.leg,
        app: args.app,
        days: args.days,
        limit,
        offset,
      })
    )
    const fetched = response?.receipts ?? []
    const after = anchor.after
    const rows = after ? fetched.filter((r) => isOlderThan(r, after)) : fetched
    const skipped = fetched.length - rows.length
    const full = fetched.length === limit
    // Every fetched row was at or before the cursor: more receipts arrived
    // than the slack covers, so start again where the older rows begin.
    // Catch up in the endpoint's largest pages. If even that runs out of
    // attempts, return what was found: nextAnchor keeps the cursor, so the
    // next page turn resumes from here instead of getting stuck.
    if (full && rows.length <= pageSize && attempt < MAX_PAGE_ATTEMPTS) {
      offset += skipped
      limit = MAX_LIMIT
      continue
    }
    const receipts = rows.slice(0, pageSize)
    const nextOffset = offset + skipped + receipts.length
    const last = receipts.at(-1)
    const shownBefore = anchor.shownBefore ?? 0
    return {
      page: args.page,
      shownBefore,
      receipts,
      summary: response?.summary ?? [],
      hasNext: rows.length > pageSize || full,
      nextOffset,
      nextAnchor: {
        offset: nextOffset,
        after: last ? { timestamp: last.timestamp, id: last.id } : after,
        // An empty page adds nothing, so the next range does not jump ahead.
        shownBefore: shownBefore + receipts.length,
      },
    }
  }
}
