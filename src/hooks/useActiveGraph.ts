import { createSignal } from "solid-js"
import { z } from "zod"
import { useDittoQuery } from "@/lib/useDittoQuery"

// The ACTIVE knowledge graph the chat operates on. "" = the user's main KG (the
// historical default — so nothing changes until the user switches). A module-level
// signal (like selectedKgAlias) so every surface — thread list, prompt send —
// reads the same value, persisted so a reload keeps you in the graph you switched
// into.
const STORAGE_KEY = "ditto.activeGraphKgID"

const initialKgID = (() => {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? ""
  } catch {
    return ""
  }
})()

const [activeGraphKgID, setActiveGraphKgIDSignal] = createSignal(initialKgID)

export { activeGraphKgID }

export function setActiveGraphKgID(kgID: string) {
  setActiveGraphKgIDSignal(kgID)
  try {
    if (kgID) localStorage.setItem(STORAGE_KEY, kgID)
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // ignore storage failures (private mode, etc.)
  }
}

// Graphs the user can WRITE to — i.e. switch into so chats/threads/memories save
// there. Always includes the main KG (leads the list). Mirrors the backend
// /api/v5/graphs/writable shape.
export const WritableGraphSchema = z.object({
  kgID: z.string(),
  name: z.string().default(""),
  role: z.string().default(""),
  isMain: z.boolean().default(false),
  companyID: z.string().default(""),
  companySlug: z.string().default(""),
})
export type WritableGraph = z.infer<typeof WritableGraphSchema>
export const WritableGraphsSchema = z.object({
  graphs: z.array(WritableGraphSchema).default([]),
})

export function useWritableGraphs() {
  return useDittoQuery({
    queryKey: "writableGraphs",
    url: "/api/v5/graphs/writable",
    schema: WritableGraphsSchema,
    fallback: { graphs: [] },
    staleTime: 60 * 1000,
  })
}
