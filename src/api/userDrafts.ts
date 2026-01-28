import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

export function savePromptDraft(prompt: string) {
  return fetchDittoAPI((userID) => `/api/v3/users/${userID}/drafts`, z.void(), {
    method: "PATCH",
    body: { prompt },
  })
}
