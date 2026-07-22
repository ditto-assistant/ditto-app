import { useQueryClient } from "@tanstack/solid-query"
import { debounce, type DebouncedReturn } from "perfect-debounce"
import { Accessor, createEffect, on } from "solid-js"
import {
  type AgentDraft,
  agentDraftPath,
  AgentDraftSchema,
  deleteAgentDraft,
  saveAgentDraft,
} from "@/api/userDrafts"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useThreads } from "@/hooks/useThreads"
import { MAIN_SESSION_ID } from "@/lib/chatSocketBridge"
import { useDittoQuery } from "@/lib/useDittoQuery"

interface PromptStorageData {
  /** The active agent's saved draft, or undefined until its query resolves. */
  promptData: AgentDraft | undefined
  /** The active agent id the draft is scoped to ("main" for the default thread). */
  agentId: Accessor<string>
  /** Stable identity for the exact agent + canonical graph draft. */
  scopeKey: Accessor<string>
  isLoading: boolean
  error: Error | null
  savePrompt: (prompt: string) => void
}

/** Query key for one agent's draft (useDittoQuery appends the uid segment). */
const agentDraftKey = (
  accountVersion: number,
  uid: string,
  agentID: string,
  kgID: string
) => ["agentDraft", accountVersion, uid, agentID, kgID] as const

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
  const { user, accountScopedStateVersion } = useAuth()
  const { activeThreadId } = useThreads()
  const activeGraph = useActiveGraphState()
  const queryClient = useQueryClient()

  const agentId = (): string => activeThreadId() ?? MAIN_SESSION_ID
  const scopeKey = (): string =>
    JSON.stringify([
      accountScopedStateVersion(),
      user()?.uid ?? "",
      agentId(),
      activeGraph().kgID,
    ])

  // Per-agent debounced network writers. perfect-debounce keeps only the LAST
  // call's args on a single shared function, so one shared debouncer would let
  // a switch made mid-debounce save agent A's text under agent B. A writer per
  // agent binds the id in its closure and keeps each agent's save independent.
  type PromptSaver = DebouncedReturn<[string], void>
  const savers = new Map<string, PromptSaver>()
  const saverFor = (
    id: string,
    kgID: string,
    ownerUID: string,
    accountVersion: number
  ): PromptSaver => {
    const key = JSON.stringify([accountVersion, ownerUID, id, kgID])
    let saver = savers.get(key)
    if (!saver) {
      saver = debounce(async (prompt: string) => {
        // A debounced write belongs to the authenticated account that typed it.
        // If auth changed before the timer fired, discard it rather than issuing
        // an A draft write with B credentials.
        if (
          user()?.uid !== ownerUID ||
          accountScopedStateVersion() !== accountVersion
        ) {
          return
        }
        // An emptied composer clears the stored draft (DELETE) rather than
        // persisting an empty string.
        const result =
          prompt === ""
            ? await deleteAgentDraft(id, kgID)
            : await saveAgentDraft(id, kgID, prompt)
        if (result.err) {
          console.error("Error saving draft:", result.err)
        }
      }, 300)
      savers.set(key, saver)
    }
    return saver
  }

  createEffect(
    on(
      accountScopedStateVersion,
      () => {
        for (const saver of savers.values()) saver.cancel()
        savers.clear()
      },
      { defer: true }
    )
  )

  // FUNCTION forms so the active agent id is TRACKED reactively — the draft
  // re-keys and (re)fetches when the user switches agents. A plain array/string
  // would freeze the id at mount and never swap on switch.
  const query = useDittoQuery({
    queryKey: () =>
      agentDraftKey(
        accountScopedStateVersion(),
        user()?.uid ?? "",
        agentId(),
        activeGraph().kgID
      ),
    url: () => agentDraftPath(agentId(), activeGraph().kgID),
    schema: AgentDraftSchema,
    fallback: { agentID: "main", kgID: "", prompt: "" },
    enabled: () => activeGraph().ready,
    staleTime: 60 * 1000, // 60s — prevent refetch while the user is typing
    refetchOnMount: false, // only fetch on initial load per agent, not on remount
  })

  return {
    get promptData() {
      // Return undefined until data is ready (don't coerce to null) — ComposeContext
      // checks `data !== undefined` to know when this agent's query has loaded.
      if (query.isPending) return undefined
      return query.data
    },
    agentId,
    scopeKey,
    get isLoading() {
      return query.isPending
    },
    get error() {
      return query.error as Error | null
    },
    savePrompt: (prompt: string) => {
      // Capture the agent id SYNCHRONOUSLY so the debounced network write is
      // bound to the agent that was active at the keystroke, not whichever
      // agent happens to be active when the debounce fires.
      const id = agentId()
      const ownerUID = user()?.uid
      const accountVersion = accountScopedStateVersion()
      if (!ownerUID) return
      const graph = activeGraph()
      if (!graph.ready) return
      const kgID = graph.kgID
      // Optimistically reflect the draft in this agent's cache so switching
      // away and back restores the in-progress text immediately, without
      // waiting for the debounced write or a refetch.
      queryClient.setQueryData<AgentDraft>(
        [...agentDraftKey(accountVersion, ownerUID, id, kgID), ownerUID],
        { agentID: id, kgID, prompt }
      )
      void saverFor(id, kgID, ownerUID, accountVersion)(prompt)
    },
  }
}
