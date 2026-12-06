import { z } from "zod"

export interface FileDraftScope {
  uid: string
  kgID: string
  agentId: string
  artifactId: string
}

const DraftSchema = z.object({
  version: z.literal(1),
  uid: z.string().min(1),
  kgID: z.string(),
  agentId: z.string().min(1),
  artifactId: z.string().min(1),
  content: z.string().min(0),
  sourceContent: z.string(),
  baseRevision: z.number().int().nonnegative(),
  updatedAt: z.number().finite(),
})

export type FileDraft = z.infer<typeof DraftSchema>

export const fileDraftKey = (scope: FileDraftScope): string =>
  `ditto:v2:file-draft:${JSON.stringify([scope.kgID, scope.agentId, scope.artifactId])}`

export function readFileDraft(scope: FileDraftScope): FileDraft | null {
  try {
    const raw = localStorage.getItem(fileDraftKey(scope))
    if (raw === null || raw === "") return null
    const result = DraftSchema.safeParse(JSON.parse(raw))
    if (!result.success) return null
    const draft = result.data
    return fileDraftKey(draft) === fileDraftKey(scope) ? draft : null
  } catch {
    return null
  }
}

/** Local recovery only: a successful write never means the server file saved. */
export function writeFileDraft(
  scope: FileDraftScope,
  draft: Pick<FileDraft, "content" | "sourceContent" | "baseRevision">
): boolean {
  try {
    localStorage.setItem(
      fileDraftKey(scope),
      JSON.stringify({
        version: 1,
        ...scope,
        ...draft,
        content: draft.content.trim(),
        sourceContent: draft.content,
        updatedAt: Date.now(),
      })
    )
    return true
  } catch {
    return false
  }
}

export function clearFileDraft(scope: FileDraftScope): boolean {
  try {
    localStorage.removeItem(fileDraftKey(scope))
    return true
  } catch {
    return false
  }
}
