import {
  ArrowLeft,
  Brain,
  CheckCircle,
  Clock,
  ExternalLink,
  Loader2,
  Network,
  RefreshCw,
  Trash2,
  XCircle,
} from "lucide-solid"
import { Component, createSignal, For, type JSX, onMount, Show } from "solid-js"
import { toast } from "sonner-solid"
import {
  deleteExternalMemory,
  ExternalMemoryListResult,
  getExternalMemories,
} from "@/api/memories"
import { Button } from "@/components/ui/button"
import { LoadingSpinner } from "@/components/ui/loading/LoadingSpinner"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { formatTimestamp } from "@/lib/time"

interface ExternalMemoriesViewProps {
  onBack: () => void
}

const PAGE_SIZE = 20

const ExternalMemoriesView: Component<ExternalMemoriesViewProps> = (props) => {
  const { showConfirmationDialog } = useConfirmationDialog()
  const [memories, setMemories] = createSignal<ExternalMemoryListResult[]>([])
  const [isLoading, setIsLoading] = createSignal(true)
  const [isLoadingMore, setIsLoadingMore] = createSignal(false)
  const [hasMore, setHasMore] = createSignal(false)
  const [page, setPage] = createSignal(1)
  const [error, setError] = createSignal<string | null>(null)
  const [deletingId, setDeletingId] = createSignal<string | null>(null)

  const loadMemories = async (reset = false) => {
    const nextPage = reset ? 1 : page() + 1
    if (reset) {
      setIsLoading(true)
      setError(null)
    } else {
      setIsLoadingMore(true)
    }

    try {
      const result = await getExternalMemories({
        page: nextPage,
        pageSize: PAGE_SIZE,
      })
      const items = result.items
      if (reset) {
        setMemories(items)
      } else {
        setMemories((prev) => [...prev, ...items])
      }
      // No hasMore field on Paginated<T> — infer from page fill.
      setHasMore(items.length === PAGE_SIZE)
      setPage(nextPage)
    } catch {
      setError("Failed to load external memories")
    } finally {
      setIsLoading(false)
      setIsLoadingMore(false)
    }
  }

  onMount(() => loadMemories(true))

  const performDelete = async (id: string) => {
    setDeletingId(id)
    try {
      await deleteExternalMemory(id)
      setMemories((prev) => prev.filter((m) => m.id !== id))
      toast.success("External memory deleted")
    } catch {
      toast.error("Failed to delete memory")
    } finally {
      setDeletingId(null)
    }
  }

  const handleDelete = (id: string) => {
    const mem = memories().find((m) => m.id === id)
    if (!mem) return
    const preview =
      mem.content.length > 200 ? mem.content.slice(0, 200) + "..." : mem.content

    showConfirmationDialog({
      title: "Delete external memory?",
      content: (
        <div class="space-y-3">
          <p>
            This will permanently delete this external memory and its knowledge
            graph subject links. This action cannot be undone.
          </p>
          <div class="rounded-md bg-muted/50 p-2 text-xs">
            <div class="mb-1 text-[10px] font-medium tracking-wider text-cyan-600 uppercase dark:text-cyan-400">
              {mem.source}
            </div>
            <div class="text-muted-foreground">{preview}</div>
          </div>
        </div>
      ) as JSX.Element,
      confirmLabel: "Delete",
      cancelLabel: "Cancel",
      variant: "destructive",
      onConfirm: () => performDelete(id),
    })
  }

  return (
    <div class="flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div class="px-3 py-2 border-b border-border flex items-center justify-between flex-shrink-0">
        <Button
          variant="ghost"
          size="sm"
          onClick={props.onBack}
          class="gap-1.5 p-1 h-auto text-muted-foreground hover:text-foreground"
          aria-label="Back to dashboard"
        >
          <ArrowLeft class="h-4 w-4" />
          <span class="text-sm">Dashboard</span>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => loadMemories(true)}
          class="gap-1 p-1 h-auto text-muted-foreground hover:text-foreground"
          aria-label="Refresh"
          disabled={isLoading()}
        >
          <RefreshCw class="h-3.5 w-3.5" />
        </Button>
      </div>

      {/* Content */}
      <div class="flex-1 overflow-y-auto">
        <Show
          when={!isLoading()}
          fallback={
            <div class="flex flex-col items-center justify-center h-full gap-4 p-8">
              <LoadingSpinner size={24} inline />
              <p class="text-sm text-muted-foreground">
                Loading external memories...
              </p>
            </div>
          }
        >
          <Show
            when={!error()}
            fallback={
              <div class="flex flex-col items-center justify-center h-full gap-3 p-8 text-center">
                <XCircle class="h-8 w-8 text-destructive" />
                <p class="text-sm text-muted-foreground">{error()}</p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => loadMemories(true)}
                >
                  Retry
                </Button>
              </div>
            }
          >
            <Show
              when={memories().length > 0}
              fallback={
                <div class="flex flex-col items-center justify-center h-full gap-3 p-8 text-center">
                  <Brain class="h-10 w-10 text-muted-foreground opacity-40" />
                  <p class="text-sm text-muted-foreground">
                    No external memories yet. External agents (like Cursor with
                    the Ditto MCP plugin) can save memories here via{" "}
                    <code class="text-xs bg-muted px-1 py-0.5 rounded">
                      save_memory
                    </code>
                    .
                  </p>
                </div>
              }
            >
              <div class="p-3 space-y-2">
                <For each={memories()}>
                  {(mem) => (
                    <ExternalMemoryCard
                      memory={mem}
                      isDeleting={deletingId() === mem.id}
                      onDelete={handleDelete}
                    />
                  )}
                </For>
                <Show when={hasMore()}>
                  <Button
                    variant="outline"
                    size="sm"
                    class="w-full"
                    onClick={() => loadMemories(false)}
                    disabled={isLoadingMore()}
                  >
                    <Show
                      when={!isLoadingMore()}
                      fallback={
                        <Loader2 class="h-3.5 w-3.5 animate-spin mr-1.5" />
                      }
                    >
                      <RefreshCw class="h-3.5 w-3.5 mr-1.5" />
                    </Show>
                    Load more
                  </Button>
                </Show>
              </div>
            </Show>
          </Show>
        </Show>
      </div>
    </div>
  )
}

interface ExternalMemoryCardProps {
  memory: ExternalMemoryListResult
  isDeleting: boolean
  onDelete: (id: string) => void
}

const ExternalMemoryCard: Component<ExternalMemoryCardProps> = (props) => {
  const truncated = () => {
    const c = props.memory.content
    return c.length > 200 ? c.substring(0, 200) + "..." : c
  }

  const ts = () => formatTimestamp(props.memory.timestamp)

  return (
    <div class="bg-card border border-cyan-500/20 rounded-lg p-3 hover:border-cyan-500/35 transition-colors">
      {/* Source row */}
      <div class="flex items-center gap-2 mb-1.5 justify-between">
        <div class="flex items-center gap-1.5 min-w-0">
          <ExternalLink class="h-3.5 w-3.5 text-cyan-500 flex-shrink-0" />
          <span class="text-[10px] font-medium text-cyan-600 dark:text-cyan-400 uppercase tracking-wider">
            {props.memory.source}
          </span>
          <Show when={props.memory.sourceContext}>
            <span class="text-[10px] text-muted-foreground truncate">
              — {props.memory.sourceContext}
            </span>
          </Show>
        </div>
        <Button
          variant="ghost"
          size="sm"
          class="h-6 w-6 p-0 text-muted-foreground hover:text-destructive flex-shrink-0"
          onClick={() => props.onDelete(props.memory.id)}
          disabled={props.isDeleting}
          aria-label="Delete external memory"
        >
          <Show
            when={!props.isDeleting}
            fallback={<Loader2 class="h-3.5 w-3.5 animate-spin" />}
          >
            <Trash2 class="h-3.5 w-3.5" />
          </Show>
        </Button>
      </div>

      {/* Content */}
      <p class="text-sm text-foreground leading-snug mb-2">{truncated()}</p>

      {/* Footer: timestamp + KG status */}
      <div class="flex items-center gap-3 flex-wrap">
        <Show when={ts()}>
          <span class="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
            <Clock class="h-3 w-3" />
            {ts()}
          </span>
        </Show>
        <Show
          when={props.memory.kgLinked}
          fallback={
            <span class="inline-flex items-center gap-1 text-[10px] text-amber-500">
              <Network class="h-3 w-3" />
              Pending KG
            </span>
          }
        >
          <span class="inline-flex items-center gap-1 text-[10px] text-emerald-500">
            <CheckCircle class="h-3 w-3" />
            KG Linked
          </span>
        </Show>
        <Show when={props.memory.subjectsGenerated && !props.memory.kgLinked}>
          <span class="inline-flex items-center gap-1 text-[10px] text-blue-400">
            <Brain class="h-3 w-3" />
            Subjects ready
          </span>
        </Show>
      </div>
    </div>
  )
}

export default ExternalMemoriesView
