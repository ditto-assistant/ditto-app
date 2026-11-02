import { queryData } from "@/lib/queryData"
import { useQuery } from "@tanstack/solid-query"
import {
  ArrowRight,
  Check,
  ChevronDown,
  FileText,
  Folder,
  FolderInput,
  Loader2,
  Sparkles,
  X,
} from "lucide-solid"
import { type Component, createSignal, For, Show } from "solid-js"
import { toast } from "@/lib/toast"
import {
  acceptFolderMergeSuggestion,
  dismissFolderMergeSuggestion,
  type FolderMergeSuggestion,
  listFolderMergeSuggestions,
} from "@/api/folderSuggestions"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { msg, T, useT } from "@/i18n"
import { queryClient } from "@/lib/queryClient"
import { cn } from "@/lib/utils"

export const folderMergeSuggestionKeys = {
  all: ["folder-merge-suggestions"] as const,
  graph: (userId: string, kgId: string) =>
    ["folder-merge-suggestions", userId, kgId] as const,
}

// FolderMergeSuggestionsBanner surfaces the backend dreaming job's pending
// file-organization proposals above the Docs tree as an approval panel:
//   folder_merge — "apps + applications → apps" (rename to one super-folder)
//   file_group   — "pasta.md, tiramisu.md → recipes/" (file loose docs away)
// Approving applies the move server-side and refreshes the tree; dismissing
// buries that group for good.
export const FolderMergeSuggestionsBanner: Component = () => {
  const t = useT()
  const { user: authUser } = useAuth()
  const activeGraph = useActiveGraphState()
  const [busyId, setBusyId] = createSignal<string | null>(null)
  const [leavingId, setLeavingId] = createSignal<string | null>(null)
  const [collapsed, setCollapsed] = createSignal(false)

  const suggestionsQuery = useQuery(() => ({
    queryKey: folderMergeSuggestionKeys.graph(
      authUser()?.uid ?? "",
      activeGraph().kgID
    ),
    queryFn: () => listFolderMergeSuggestions(activeGraph().kgID),
    enabled: !!authUser()?.uid && activeGraph().ready && activeGraph().canWrite,
    staleTime: 60_000,
    retry: 1,
  }))

  const suggestions = () => queryData(suggestionsQuery) ?? []

  // Let the card's exit transition play before the refetch removes it.
  const settle = async (id: string) => {
    setLeavingId(id)
    await new Promise((resolve) => setTimeout(resolve, 220))
    setLeavingId(null)
    queryClient.invalidateQueries({ queryKey: folderMergeSuggestionKeys.all })
  }

  const handleApprove = async (suggestion: FolderMergeSuggestion) => {
    setBusyId(suggestion.id)
    try {
      const result = await acceptFolderMergeSuggestion(
        suggestion.id,
        suggestion.kgId
      )
      toast.success(
        suggestion.kind === "file_group"
          ? result.renamedFiles === 1
            ? t(msg("Filed {{count}} doc into “{{name}}”"), {
                count: result.renamedFiles,
                name: suggestion.suggestedName,
              })
            : t(msg("Filed {{count}} docs into “{{name}}”"), {
                count: result.renamedFiles,
                name: suggestion.suggestedName,
              })
          : t(msg("Merged into “{{name}}” ({{count}} files moved)"), {
              name: suggestion.suggestedName,
              count: result.renamedFiles,
            })
      )
      await settle(suggestion.id)
      queryClient.invalidateQueries({ queryKey: ["agent-artifacts"] })
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Failed to apply suggestion"))
      )
    } finally {
      setBusyId(null)
    }
  }

  const handleDismiss = async (suggestion: FolderMergeSuggestion) => {
    setBusyId(suggestion.id)
    try {
      await dismissFolderMergeSuggestion(suggestion.id, suggestion.kgId)
      await settle(suggestion.id)
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Failed to dismiss suggestion"))
      )
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Show when={suggestions().length > 0}>
      <div class="mb-3 overflow-hidden rounded-lg border border-[var(--construction-highlight,#b58635)]/30 bg-gradient-to-b from-accent/50 to-transparent">
        <button
          type="button"
          class="flex w-full select-none items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-primary/5"
          aria-expanded={collapsed() ? "false" : "true"}
          onClick={() => setCollapsed((value) => !value)}
        >
          <Sparkles class="h-3.5 w-3.5 shrink-0 text-[var(--construction-highlight,#b58635)]" />
          <span class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <T>Ditto suggests</T>
          </span>
          <span class="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--construction-highlight,#b58635)]/15 px-1 text-[10px] font-semibold text-[var(--construction-highlight,#b58635)]">
            {suggestions().length}
          </span>
          <ChevronDown
            class={cn(
              "ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-200",
              collapsed() && "-rotate-90"
            )}
          />
        </button>
        <Show when={!collapsed()}>
          <div class="space-y-2 px-2 pb-2">
            <For each={suggestions()}>
              {(suggestion) => (
                <SuggestionCard
                  suggestion={suggestion}
                  busy={busyId() === suggestion.id}
                  leaving={leavingId() === suggestion.id}
                  onApprove={() => void handleApprove(suggestion)}
                  onDismiss={() => void handleDismiss(suggestion)}
                />
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  )
}

const SuggestionCard: Component<{
  suggestion: FolderMergeSuggestion
  busy: boolean
  leaving: boolean
  onApprove: () => void
  onDismiss: () => void
}> = (props) => {
  const t = useT()
  const isFileGroup = () => props.suggestion.kind === "file_group"

  // One chip per distinct folder/file (members repeat per agent).
  const sources = () => {
    const seen = new Map<string, number>()
    for (const member of props.suggestion.members) {
      const name = isFileGroup() ? member.filePath : member.folderPath
      if (!name) continue
      seen.set(name, (seen.get(name) ?? 0) + (member.fileCount || 0))
    }
    return [...seen.entries()].map(([name, fileCount]) => ({
      name,
      fileCount,
    }))
  }

  const headline = () =>
    isFileGroup()
      ? sources().length === 1
        ? t(msg("File {{count}} loose doc away"), { count: sources().length })
        : t(msg("File {{count}} loose docs away"), { count: sources().length })
      : t(msg("These folders look like the same thing"))

  return (
    <div
      class={cn(
        "rounded-md border border-border/70 bg-card/80 p-3 shadow-sm transition-all duration-200",
        props.leaving && "translate-y-1 opacity-0"
      )}
    >
      <div class="flex items-start gap-2.5">
        <div class="mt-0.5 rounded-md border border-border bg-muted/40 p-1.5 text-[var(--construction-blue-text)]">
          <FolderInput class="h-3.5 w-3.5" />
        </div>
        <div class="min-w-0 flex-1">
          <p class="text-sm font-medium leading-5">{headline()}</p>
          <Show when={props.suggestion.rationale}>
            <p class="mt-0.5 text-xs leading-4 text-muted-foreground">
              {props.suggestion.rationale}
            </p>
          </Show>

          <div class="mt-2 flex flex-wrap items-center gap-1.5">
            <For each={sources()}>
              {(source) => (
                <span class="inline-flex max-w-[11rem] items-center gap-1 rounded-md border border-border bg-muted/40 px-1.5 py-0.5 text-[11px] leading-4">
                  <Show
                    when={isFileGroup()}
                    fallback={
                      <Folder class="h-3 w-3 shrink-0 text-muted-foreground" />
                    }
                  >
                    <FileText class="h-3 w-3 shrink-0 text-muted-foreground" />
                  </Show>
                  <span class="truncate">{source.name}</span>
                  <Show when={!isFileGroup() && source.fileCount > 0}>
                    <span class="text-muted-foreground">
                      {source.fileCount}
                    </span>
                  </Show>
                </span>
              )}
            </For>
            <ArrowRight class="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" />
            <span class="inline-flex max-w-[11rem] items-center gap-1 rounded-md border border-[var(--construction-highlight,#b58635)]/40 bg-[var(--construction-highlight,#b58635)]/10 px-1.5 py-0.5 text-[11px] font-semibold leading-4">
              <Folder class="h-3 w-3 shrink-0 text-[var(--construction-highlight,#b58635)]" />
              <span class="truncate">{props.suggestion.suggestedName}</span>
            </span>
          </div>

          <div class="mt-2.5 flex items-center gap-2">
            <button
              type="button"
              class="inline-flex items-center gap-1.5 rounded-md bg-[var(--construction-highlight,#b58635)]/90 px-2.5 py-1 text-xs font-semibold text-background transition-all hover:bg-[var(--construction-highlight,#b58635)] disabled:opacity-60"
              disabled={props.busy}
              onClick={props.onApprove}
            >
              <Show
                when={props.busy}
                fallback={<Check class="h-3 w-3" strokeWidth={3} />}
              >
                <Loader2 class="h-3 w-3 animate-spin" />
              </Show>
              {isFileGroup() ? <T>File them</T> : <T>Merge</T>}
            </button>
            <button
              type="button"
              class="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:opacity-50"
              disabled={props.busy}
              onClick={props.onDismiss}
            >
              <X class="h-3 w-3" />
              {isFileGroup() ? <T>Leave them</T> : <T>Not the same</T>}
            </button>
            <Show when={props.suggestion.confidence > 0}>
              <span
                class="ml-auto text-[10px] tabular-nums text-muted-foreground/70"
                title={t(msg("How confident Ditto is in this suggestion"))}
              >
                {Math.round(props.suggestion.confidence * 100)}%
              </span>
            </Show>
          </div>
        </div>
      </div>
    </div>
  )
}
