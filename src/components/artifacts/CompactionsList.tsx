import { Layers } from "lucide-solid"
import { type Component, createSignal, For, Show } from "solid-js"
import {
  compactionEntryKey,
  type ThreadCompactionEntry,
} from "@/api/threadCompaction"
import {
  CompactionSummaryDialog,
  formatCompactedAt,
} from "@/components/chat/ThreadCompactionGhost"
import { useThreadCompactions } from "@/hooks/useThreadCompaction"
import { msg, T, useT } from "@/i18n"

interface CompactionsListProps {
  /** Thread whose compaction history to list ("main" for the main thread). */
  threadId: string
}

/**
 * "Compactions" category of the files workspace: the thread's compaction
 * passes as an index, newest first. Each row opens the summary dialog at that
 * pass; the dialog's own stepper walks the rest.
 */
export const CompactionsList: Component<CompactionsListProps> = (props) => {
  const t = useT()
  const compactions = useThreadCompactions(() => props.threadId)
  const [activeKey, setActiveKey] = createSignal<string | null>(null)
  const entries = () => compactions.entries()
  const summaryPreview = (entry: ThreadCompactionEntry) =>
    (
      entry.compactedState?.currentObjective ||
      entry.compactedState?.summary ||
      ""
    ).trim()

  return (
    <div class="flex h-full flex-col" data-testid="compactions-list">
      <Show
        when={entries().length > 0}
        fallback={
          <div class="flex h-full flex-col items-center justify-center px-6 text-center">
            <Layers class="h-10 w-10 text-muted-foreground/50" />
            <p class="mt-3 text-sm font-medium">
              <T>No compactions yet</T>
            </p>
            <p class="mt-1 text-xs text-muted-foreground">
              <T>
                Once a conversation grows long, Ditto folds the older turns into
                a summary and lists each pass here.
              </T>
            </p>
          </div>
        }
      >
        <ul class="flex flex-col gap-1.5 p-2" role="list">
          <For each={entries()}>
            {(entry, index) => (
              <li>
                <button
                  type="button"
                  onClick={() => setActiveKey(compactionEntryKey(entry))}
                  class="flex w-full flex-col gap-1 rounded-md border border-dashed border-border bg-muted/10 px-3 py-2 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  data-testid="compactions-list-item"
                >
                  <span class="flex items-center gap-2 text-xs text-muted-foreground">
                    <Layers class="h-3.5 w-3.5" aria-hidden="true" />
                    <span class="font-medium text-foreground">
                      {t(msg("Compaction {{n}}"), {
                        n: entries().length - index(),
                      })}
                    </span>
                    <Show when={entry.foldedPairs > 0}>
                      <span aria-hidden="true">·</span>
                      <span>
                        {t(msg("{{count}} turns"), {
                          count: entry.foldedPairs,
                        })}
                      </span>
                    </Show>
                    <span aria-hidden="true">·</span>
                    <span>{formatCompactedAt(entry.createdAt)}</span>
                  </span>
                  <Show when={summaryPreview(entry)}>
                    <span class="line-clamp-2 text-sm text-foreground/90">
                      {summaryPreview(entry)}
                    </span>
                  </Show>
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <CompactionSummaryDialog
        open={activeKey() !== null}
        onOpenChange={(open) => {
          if (!open) setActiveKey(null)
        }}
        entries={entries()}
        activeKey={activeKey()}
        onActiveKeyChange={setActiveKey}
      />
    </div>
  )
}
