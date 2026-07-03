import { useQueryClient } from "@tanstack/solid-query"
import { debounce } from "perfect-debounce"
import { Accessor } from "solid-js"
import {
  type AgentDraft,
  agentDraftPath,
  AgentDraftSchema,
  deleteAgentDraft,
  saveAgentDraft,
} from "@/api/userDrafts"
import { useAuth } from "@/hooks/useAuth"
import { useThreads } from "@/hooks/useThreads"
import { MAIN_SESSION_ID } from "@/lib/chatSocketBridge"
import { useDittoQuery } from "@/lib/useDittoQuery"

interface PromptStorageData {
  /** The active agent's saved draft, or undefined until its query resolves. */
  promptData: AgentDraft | undefined
  /** The active agent id the draft is scoped to ("main" for the default thread). */
  agentId: Accessor<string>
  isLoading: boolean
  error: Error | null
  savePrompt: (prompt: string) => void
}

/** Query key for one agent's draft (useDittoQuery appends the uid segment). */
const agentDraftKey = (agentID: string) => ["agentDraft", agentID] as const

/**
 * Per-agent composer draft storage with debounced saves.
 *
 * Drafts are keyed by the active thread/agent id ("main" for the default
 * thread) and backed by the agent-scoped endpoints
 * (GET/PATCH/DELETE /api/v5/agents/{id}/draft): switching agents re-keys the
 * query so the composer restores that agent's in-progress text, and each
 * agent's writes are debounced on their OWN timer so a switch mid-debounce
 * never coalesces one agent's text into another agent's save.
 *
 * Call directly in ComposeContext. The GET query only executes when the
 * component mounts and does not refetch on remount (staleTime keeps it from
 * clobbering in-progress typing).
 */
export function usePromptStorage(): PromptStorageData {
  const { user } = useAuth()
  const { activeThreadId } = useThreads()
  const queryClient = useQueryClient()

  const agentId = (): string => activeThreadId() ?? MAIN_SESSION_ID

  // Per-agent debounced network writers. perfect-debounce keeps only the LAST
  // call's args on a single shared function, so one shared debouncer would let
  // a switch made mid-debounce save agent A's text under agent B. A writer per
  // agent binds the id in its closure and keeps each agent's save independent.
  const savers = new Map<string, (prompt: string) => Promise<void>>()
  const saverFor = (id: string): ((prompt: string) => Promise<void>) => {
    let saver = savers.get(id)
    if (!saver) {
      saver = debounce(async (prompt: string) => {
        // An emptied composer clears the stored draft (DELETE) rather than
        // persisting an empty string.
        const result =
          prompt === ""
            ? await deleteAgentDraft(id)
            : await saveAgentDraft(id, prompt)
        if (result.err) {
          console.error("Error saving draft:", result.err)
        }
      }, 300)
      savers.set(id, saver)
    }
    return saver
  }

  // FUNCTION forms so the active agent id is TRACKED reactively — the draft
  // re-keys and (re)fetches when the user switches agents. A plain array/string
  // would freeze the id at mount and never swap on switch.
  const query = useDittoQuery({
    queryKey: () => agentDraftKey(agentId()),
    url: () => agentDraftPath(agentId()),
    schema: AgentDraftSchema,
    fallback: { prompt: "" }, // 204 (no saved draft) → empty draft, not undefined
    staleTime: 60 * 1000, // 60s — prevent refetch while the user is typing
    refetchOnMount: false, // only fetch on initial load per agent, not on remount
  })

  return {
    get promptData() {
      // Return undefined while loading (don't coerce to null) — ComposeContext
      // checks `data !== undefined` to know when this agent's query has loaded.
      if (query.isLoading || query.isPending) return undefined
      return query.data
    },
    agentId,
    get isLoading() {
      return query.isLoading
    },
    get error() {
      return query.error as Error | null
    },
    savePrompt: (prompt: string) => {
      // Capture the agent id SYNCHRONOUSLY so the debounced network write is
      // bound to the agent that was active at the keystroke, not whichever
      // agent happens to be active when the debounce fires.
      const id = agentId()
      // Optimistically reflect the draft in this agent's cache so switching
      // away and back restores the in-progress text immediately, without
      // waiting for the debounced write or a refetch.
      queryClient.setQueryData<AgentDraft>(
        [...agentDraftKey(id), user()?.uid],
        { prompt }
      )
      void saverFor(id)(prompt)
    },
  }
}
