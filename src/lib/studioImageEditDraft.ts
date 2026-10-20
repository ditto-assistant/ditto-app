import { type ImageEditRecipe, isImageEditRecipe } from "@/lib/studioImageEdits"

export type StudioEditDraftKey = {
  uid: string
  graphKgID: string
  projectId: string
  source: string
}

const keyFor = ({ uid, graphKgID, projectId, source }: StudioEditDraftKey) =>
  `ditto:studio:image-edit:v1:${JSON.stringify([uid, graphKgID, projectId, source])}`

export function readStudioImageEditDraft(key: StudioEditDraftKey) {
  try {
    const raw = localStorage.getItem(keyFor(key))
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    return isImageEditRecipe(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function writeStudioImageEditDraft(
  key: StudioEditDraftKey,
  recipe: ImageEditRecipe
) {
  try {
    localStorage.setItem(keyFor(key), JSON.stringify(recipe))
    return true
  } catch {
    return false
  }
}

export function clearStudioImageEditDraft(key: StudioEditDraftKey) {
  try {
    localStorage.removeItem(keyFor(key))
  } catch {
    // The saved Library artifact is still authoritative if local recovery is unavailable.
  }
}
