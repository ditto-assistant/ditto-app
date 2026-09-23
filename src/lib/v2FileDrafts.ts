import { z } from "zod"

export interface V2FileDraftScope {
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
  content: z.string(),
  sourceContent: z.string(),
  baseRevision: z.number().int().nonnegative(),
  updatedAt: z.number().finite(),
})

export type V2FileDraft = z.infer<typeof DraftSchema>

export const v2FileDraftKey = (scope: V2FileDraftScope): string =>
  `ditto:v2:file-draft:${JSON.stringify([scope.uid, scope.kgID, scope.agentId, scope.artifactId])}`

export function readV2FileDraft(scope: V2FileDraftScope): V2FileDraft | null {
  try {
    const raw = localStorage.getItem(v2FileDraftKey(scope))
    if (!raw) return null
    const result = DraftSchema.safeParse(JSON.parse(raw))
    if (!result.success) return null
    const draft = result.data
    return v2FileDraftKey(draft) === v2FileDraftKey(scope) ? draft : null
  } catch {
    return null
  }
}

/** Local recovery only: a successful write never means the server file saved. */
export function writeV2FileDraft(
  scope: V2FileDraftScope,
  draft: Pick<V2FileDraft, "content" | "sourceContent" | "baseRevision">
): boolean {
  try {
    localStorage.setItem(
      v2FileDraftKey(scope),
      JSON.stringify({
        version: 1,
        ...scope,
        ...draft,
        updatedAt: Date.now(),
      })
    )
    return true
  } catch {
    return false
  }
}

export function clearV2FileDraft(scope: V2FileDraftScope): boolean {
  try {
    localStorage.removeItem(v2FileDraftKey(scope))
    return true
  } catch {
    return false
  }
}
