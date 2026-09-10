import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

// KG-aware single-subject read (v5). Returns the subject metadata + carved memory
// previews. Each memory's `pairId` is the firestore_pair_id the v5 memory-open
// (fetchMemoryByPairID) expects, so opening from a subject no longer 404s in a
// subscribed/ACL-granted graph. Mirrors fetchMemoryByPairID's ?graph convention
// (concrete kg_id from useActiveGraphKgID; "" main KG sends no param).

export const SubjectMemoryPreviewSchema = z.object({
  pairId: z.string(),
  title: z.string().optional().default(""),
  description: z.string().optional().default(""),
  preview: z.string().default(""),
  timestamp: z.string().default(""),
})
export type SubjectMemoryPreview = z.infer<typeof SubjectMemoryPreviewSchema>

export const SubjectFilePreviewSchema = z.object({
  artifactId: z.string(),
  agentId: z.string().default(""),
  path: z.string().default(""),
  title: z.string().optional().default(""),
  fileType: z.string().default(""),
  updatedAt: z.string().optional().default(""),
})
export type SubjectFilePreview = z.infer<typeof SubjectFilePreviewSchema>

export const SubjectWithMemoriesSchema = z.object({
  subject: z.object({
    id: z.string(),
    subjectText: z.string().default(""),
    description: z.string().optional().default(""),
  }),
  memories: z.array(SubjectMemoryPreviewSchema).default([]),
  // Files that produced this subject. A subject extracted only from a document
  // has no memory pairs at all, so without this the viewer says "0 memories"
  // and gives no hint where the subject actually came from.
  // Defaulted so an older backend (no `files` key) still parses.
  files: z.array(SubjectFilePreviewSchema).default([]),
})
export type SubjectWithMemories = z.infer<typeof SubjectWithMemoriesSchema>

export function fetchSubjectWithMemories(
  subjectID: string,
  graphKgID?: string
) {
  const query = graphKgID ? `?graph=${encodeURIComponent(graphKgID)}` : ""
  return fetchDittoAPIOrThrow(
    (userID) =>
      `/api/v5/users/${userID}/kg/subjects/${encodeURIComponent(subjectID)}${query}`,
    SubjectWithMemoriesSchema
  )
}
