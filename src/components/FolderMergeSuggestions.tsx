import { useQuery } from "@tanstack/solid-query"
import { Check, FolderInput, X } from "lucide-solid"
import { type Component, createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import {
  acceptFolderMergeSuggestion,
  dismissFolderMergeSuggestion,
  type FolderMergeSuggestion,
  listFolderMergeSuggestions,
} from "@/api/folderSuggestions"
import { useAuth } from "@/hooks/useAuth"
import { queryClient } from "@/lib/queryClient"

export const folderMergeSuggestionKeys = {
  all: ["folder-merge-suggestions"] as const,
}

// FolderMergeSuggestionsBanner surfaces the backend's folder-merge proposals
// (produced by the background "dreaming" job) above the Docs tree: e.g.
// "apps + applications look like the same folder — merge into apps?".
// Accepting renames the member folders to the shared name so they collapse
// into one super-folder; dismissing buries the group for good.
export const FolderMergeSuggestionsBanner: Component = () => {
  const { user: authUser } = useAuth()
  const [busyId, setBusyId] = createSignal<string | null>(null)

  const suggestionsQuery = useQuery(() => ({
    queryKey: [...folderMergeSuggestionKeys.all, authUser()?.uid ?? ""],
    queryFn: listFolderMergeSuggestions,
    enabled: !!authUser()?.uid,
    staleTime: 60_000,
    retry: 1,
  }))

  const suggestions = () => suggestionsQuery.data ?? []

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: folderMergeSuggestionKeys.all })
  }

  const handleAccept = async (suggestion: FolderMergeSuggestion) => {
    setBusyId(suggestion.id)
    try {
      const result = await acceptFolderMergeSuggestion(suggestion.id)
      toast.success(
        `Merged into “${suggestion.suggestedName}” (${result.renamedFiles} files moved)`
      )
      refresh()
      queryClient.invalidateQueries({ queryKey: ["agent-artifacts"] })
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to merge folders"
      )
    } finally {
      setBusyId(null)
    }
  }

  const handleDismiss = async (suggestion: FolderMergeSuggestion) => {
    setBusyId(suggestion.id)
    try {
      await dismissFolderMergeSuggestion(suggestion.id)
      refresh()
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to dismiss suggestion"
      )
    } finally {
      setBusyId(null)
    }
  }

  const memberSummary = (suggestion: FolderMergeSuggestion) => {
    const names = [
      ...new Set(suggestion.members.map((member) => member.folderPath)),
    ]
    return names.join(" + ")
  }

  return (
    <Show when={suggestions().length > 0}>
      <div class="mb-2 space-y-2">
        <For each={suggestions()}>
          {(suggestion) => (
            <div class="rounded-md border border-[var(--construction-gold,#b58635)]/35 bg-accent/40 px-3 py-2.5">
              <div class="flex items-start gap-2.5">
                <FolderInput class="mt-0.5 h-4 w-4 shrink-0 text-[var(--construction-blue-text)]" />
                <div class="min-w-0 flex-1">
                  <p class="text-sm leading-5">
                    Merge{" "}
                    <span class="font-medium">{memberSummary(suggestion)}</span>{" "}
                    into{" "}
                    <span class="font-semibold">
                      {suggestion.suggestedName}
                    </span>
                    ?
                  </p>
                  <Show when={suggestion.rationale}>
                    <p class="mt-0.5 text-xs text-muted-foreground">
                      {suggestion.rationale}
                    </p>
                  </Show>
                  <div class="mt-2 flex items-center gap-2">
                    <button
                      type="button"
                      class="inline-flex items-center gap-1 rounded-md border border-border bg-primary/10 px-2 py-1 text-xs font-medium transition-colors hover:bg-primary/20 disabled:opacity-50"
                      disabled={busyId() === suggestion.id}
                      onClick={() => void handleAccept(suggestion)}
                    >
                      <Check class="h-3 w-3" />
                      Merge
                    </button>
                    <button
                      type="button"
                      class="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60 disabled:opacity-50"
                      disabled={busyId() === suggestion.id}
                      onClick={() => void handleDismiss(suggestion)}
                    >
                      <X class="h-3 w-3" />
                      Not the same
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </For>
      </div>
    </Show>
  )
}
