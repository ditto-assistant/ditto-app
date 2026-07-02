import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

// File-organization suggestions from the backend's background "dreaming" job
// (like memory sync): folder_merge proposals rename look-alike folders across
// agents to one shared name so they merge into a single super-folder, and
// file_group proposals move loose root-level files into an existing or new
// folder.

export const FolderSuggestionMemberSchema = z.object({
  folderPath: z.string().optional().default(""),
  filePath: z.string().optional().default(""),
  agentId: z.string(),
  fileCount: z.number().optional().default(0),
})

export const FolderMergeSuggestionSchema = z.object({
  id: z.string(),
  kind: z.string().optional().default("folder_merge"),
  suggestedName: z.string(),
  rationale: z.string().optional().default(""),
  confidence: z.number().optional().default(0),
  members: z.array(FolderSuggestionMemberSchema),
  status: z.string(),
  createdAt: z.string().optional().default(""),
})

const FolderMergeSuggestionsResponseSchema = z.object({
  suggestions: z
    .array(FolderMergeSuggestionSchema)
    .nullish()
    .transform((value) => value ?? []),
})

const FolderMergeAcceptResultSchema = z.object({
  suggestion: FolderMergeSuggestionSchema,
  renamedFiles: z.number().optional().default(0),
})

export type FolderMergeSuggestion = z.infer<typeof FolderMergeSuggestionSchema>
export type FolderMergeAcceptResult = z.infer<
  typeof FolderMergeAcceptResultSchema
>

const suggestionsPath = "/api/v5/artifact-folder-suggestions"

export function listFolderMergeSuggestions() {
  return fetchDittoAPIOrThrow(
    suggestionsPath,
    FolderMergeSuggestionsResponseSchema
  ).then((response) => response.suggestions)
}

export function acceptFolderMergeSuggestion(suggestionId: string) {
  return fetchDittoAPIOrThrow(
    `${suggestionsPath}/${encodeURIComponent(suggestionId)}/accept`,
    FolderMergeAcceptResultSchema,
    { method: "POST" }
  )
}

export function dismissFolderMergeSuggestion(suggestionId: string) {
  return fetchDittoAPIOrThrow(
    `${suggestionsPath}/${encodeURIComponent(suggestionId)}/dismiss`,
    FolderMergeSuggestionSchema,
    { method: "POST" }
  )
}
