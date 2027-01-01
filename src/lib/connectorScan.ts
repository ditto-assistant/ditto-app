import { createSignal } from "solid-js"
import { z } from "zod"
import type { ComposioReplyTarget } from "@/api/composio"

/** Connections that Ditto reads from only after the person says yes. */
const SCAN_SLUGS = ["gmail", "googlecalendar", "googlesuper"] as const
type ScanSlug = (typeof SCAN_SLUGS)[number]
export const asksBeforeScan = (slug: string): slug is ScanSlug =>
  (SCAN_SLUGS as readonly string[]).includes(slug)

const offers = z.array(
  z.object({
    id: z.string().min(1),
    slug: z.enum(SCAN_SLUGS),
    threadId: z.string(),
    kgID: z.string(),
    expires: z.number(),
  })
)
export type ScanOffer = z.infer<typeof offers>[number]
const [revision, bump] = createSignal(0)
const memory = new Map<string, ScanOffer[]>()
export const scanKey = (uid: string) => "apps:scan-offers:" + uid

export function scanOffers(uid: string) {
  revision()
  const live = (rows: ScanOffer[]) =>
    rows.filter((row) => row.expires > Date.now())
  if (memory.has(uid)) return live(memory.get(uid) ?? [])
  try {
    const parsed = offers.safeParse(
      JSON.parse(localStorage.getItem(scanKey(uid)) ?? "[]")
    )
    return parsed.success ? live(parsed.data) : []
  } catch {
    return live(memory.get(uid) ?? [])
  }
}

function save(uid: string, rows: ScanOffer[]) {
  try {
    if (rows.length) localStorage.setItem(scanKey(uid), JSON.stringify(rows))
    else localStorage.removeItem(scanKey(uid))
    memory.delete(uid)
  } catch {
    memory.set(uid, rows)
  }
  bump((n) => n + 1)
}

export function offerScan(
  uid: string,
  pending: {
    slug: string
    id: string
    reconnect?: boolean
    replyTarget?: ComposioReplyTarget
  }
) {
  const { slug, id, replyTarget: target } = pending
  // Old tabs may already have asked before OAuth. Never ask them twice.
  if (!target || target.gmailScan || pending.reconnect || !asksBeforeScan(slug))
    return false
  const rows = scanOffers(uid)
  if (!rows.some((row) => row.id === id))
    save(uid, [
      ...rows,
      {
        slug,
        id,
        threadId: target.threadId,
        kgID: target.kgID,
        expires: Date.now() + 86400000,
      },
    ])
  return true
}

export function dismissScan(uid: string, id: string) {
  save(
    uid,
    scanOffers(uid).filter((row) => row.id !== id)
  )
}
