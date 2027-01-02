import { z } from "zod"

/**
 * Profile edits that have not been saved, kept for this browser tab so that
 * switching Settings pages or reloading does not lose them. Only the edited
 * fields are kept, so a profile saved elsewhere still shows its new values.
 */
const ProfileDraftSchema = z.object({
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  handle: z.string().optional(),
  profileDescription: z.string().optional(),
  // Half-typed links count too, so the URL is not checked here.
  profileLinks: z
    .array(z.object({ title: z.string(), url: z.string() }))
    .optional(),
})
export type ProfileDraft = z.infer<typeof ProfileDraftSchema>

const storageKey = (uid: string) => `ditto.profileDraft:${uid}`

export function readProfileDraft(uid: string): ProfileDraft {
  try {
    const saved = sessionStorage.getItem(storageKey(uid))
    return saved
      ? (ProfileDraftSchema.safeParse(JSON.parse(saved)).data ?? {})
      : {}
  } catch {
    return {}
  }
}

export function writeProfileDraft(uid: string, draft: ProfileDraft): void {
  try {
    if (Object.keys(draft).length === 0)
      sessionStorage.removeItem(storageKey(uid))
    else sessionStorage.setItem(storageKey(uid), JSON.stringify(draft))
  } catch {
    // Storage can be unavailable; the form still works without it.
  }
}
