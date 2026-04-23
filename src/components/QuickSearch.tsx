import { Hash, Loader2, MessageSquare, Network, Search, X } from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  Show,
} from "solid-js"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useUnifiedMemorySearch } from "@/hooks/useUnifiedMemorySearch"
import { setRequestedDashboardView } from "@/hooks/useHomeScreen"
import { useSubjectViewer } from "@/hooks/useSubjectViewer"
import { useMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"
import { ModalId, useModal } from "@/hooks/useModal"
import { useThreads } from "@/hooks/useThreads"
import { track } from "@/lib/analytics"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { cn } from "@/lib/utils"
import type { Memory } from "@/api/memories"
import type { Session } from "@/api/sessions"
import { getMemoryText } from "@/lib/memory-utils"
import type { Subject } from "@/types/common"

interface QuickSearchProps {
  isOpen: boolean
  onClose: () => void
  /** Anchor element for positioning (the search button) */
  anchorRef?: HTMLElement
}

type QuickSearchThreadResult = Pick<Session, "title" | "type" | "updatedAt"> & {
  id: string | null
  description?: string
}

const QuickSearch: Component<QuickSearchProps> = (props) => {
  const unifiedSearch = useUnifiedMemorySearch()
  const { viewSubject } = useSubjectViewer()
  const { showMemoryNetwork } = useMemoryNetwork()
  const { activeThreadId, setActiveThreadId, sessions } = useThreads()
  const modal = useModal()

  const [inputValue, setInputValue] = createSignal("")
  const [inputRef, setInputRef] = createSignal<HTMLInputElement | null>(null)
  let panelRef: HTMLDivElement | undefined
  let debounceTimer: ReturnType<typeof setTimeout> | undefined

  const threadResults = createMemo(() => {
    const term = inputValue().trim().toLowerCase()
    if (!term) return []

    const mainThread: QuickSearchThreadResult = {
      id: null,
      title: "Main Thread",
      type: "chat",
      updatedAt: "",
      description: "All conversations",
    }

    const sessionThreads: QuickSearchThreadResult[] = sessions().map(
      (session) => ({
        id: session.id,
        title: session.title,
        type: session.type,
        updatedAt: session.updatedAt,
      })
    )

    return [mainThread, ...sessionThreads].filter((thread) => {
      const searchableText = [thread.title, thread.type, thread.description]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
      return searchableText.includes(term)
    })
  })

  // Focus input when opened
  createEffect(
    on(
      () => props.isOpen,
      (open) => {
        if (open) {
          requestAnimationFrame(() => inputRef()?.focus())
        } else {
          setInputValue("")
          unifiedSearch.clear()
        }
      }
    )
  )

  createEffect(() => {
    if (!props.isOpen || !panelRef) return

    const activeElement = document.activeElement
    const returnFocusTo =
      props.anchorRef ||
      (activeElement instanceof HTMLElement &&
      activeElement !== document.body &&
      activeElement !== document.documentElement
        ? activeElement
        : null)

    const releaseFocusTrap = activateModalFocusTrap({
      initialFocusTarget: inputRef(),
      modalElement: panelRef,
      onClose: props.onClose,
      returnFocusTo,
    })

    onCleanup(() => {
      releaseFocusTrap()
    })
  })

  const handleInput = (value: string) => {
    setInputValue(value)
    clearTimeout(debounceTimer)
    if (!value.trim()) {
      unifiedSearch.clear()
      return
    }
    debounceTimer = setTimeout(() => {
      track("quick_search", { action: "search" })
      unifiedSearch.search(value.trim())
    }, 300)
  }

  const handleSubjectClick = (subject: Subject) => {
    track("quick_search", { action: "subject_click" })
    props.onClose()
    viewSubject({
      id: subject.id,
      name: subject.subjectText,
      description: subject.description,
    })
  }

  const handleMemoryClick = (memory: Memory) => {
    track("quick_search", { action: "memory_click" })
    props.onClose()
    setPendingMemory(memory)
  }

  const handleThreadClick = (thread: QuickSearchThreadResult) => {
    track("quick_search", { action: "thread_click" })
    props.onClose()
    setActiveThreadId(thread.id)
  }

  const handleShowGraph = (subject: Subject) => {
    track("quick_search", { action: "show_graph", context: "subject" })
    props.onClose()
    setRequestedDashboardView({ type: "subject-graph", subject })
    modal.createOpenHandler(ModalId.memories)()
  }

  const handleShowMemoryGraph = (memory: Memory) => {
    track("quick_search", { action: "show_graph", context: "memory" })
    props.onClose()
    showMemoryNetwork(memory)
  }

  const hasResults = () =>
    threadResults().length > 0 ||
    unifiedSearch.subjects.length > 0 ||
    unifiedSearch.memories.length > 0

  return (
    <Show when={props.isOpen}>
      {/* Backdrop */}
      <div
        class="fixed inset-0 z-50 bg-black/20 dark:bg-black/40 backdrop-blur-[2px]"
        onClick={props.onClose}
        aria-hidden="true"
      />

      {/* Search panel — always centered */}
      <div
        ref={(drawer) => {
          panelRef = drawer
        }}
        data-modal-root="true"
        data-modal-z-index="50"
        class="fixed z-50 top-16 left-1/2 -translate-x-1/2 w-[min(480px,calc(100%-1.5rem))]"
        role="dialog"
        aria-label="Quick search"
        aria-modal="true"
      >
        <div
          class={cn(
            "rounded-2xl border shadow-2xl overflow-hidden",
            "border-border/60 dark:border-border/40",
            "bg-background/95 dark:bg-background/95",
            "backdrop-blur-xl",
            "animate-in fade-in slide-in-from-top-2 duration-200"
          )}
        >
          {/* Search input */}
          <div class="flex items-center gap-3 px-4 py-3 border-b border-border/50">
            <Search class="h-4 w-4 text-muted-foreground shrink-0" />
            <input
              ref={setInputRef}
              type="text"
              placeholder="Search threads, memories, and subjects..."
              value={inputValue()}
              onInput={(e) => handleInput(e.currentTarget.value)}
              class={cn(
                "flex-1 bg-transparent text-sm text-foreground",
                "placeholder:text-muted-foreground/60",
                "focus:outline-none"
              )}
              aria-label="Search threads, memories, and subjects"
            />
            <Show when={unifiedSearch.isSearching}>
              <Loader2 class="h-4 w-4 text-muted-foreground animate-spin" />
            </Show>
            <button
              onClick={props.onClose}
              class="p-1 hover:bg-muted rounded-md transition-colors"
              aria-label="Close search"
            >
              <X class="h-4 w-4 text-muted-foreground" />
            </button>
          </div>

          {/* Results */}
          <div class="max-h-[60vh] overflow-y-auto overflow-x-hidden">
            <Show when={!inputValue().trim()}>
              <div class="px-4 py-8 text-center text-sm text-muted-foreground">
                Search your threads, memories, and subjects
              </div>
            </Show>

            <Show
              when={
                inputValue().trim() &&
                !unifiedSearch.isSearching &&
                !hasResults() &&
                unifiedSearch.searchTerm
              }
            >
              <div class="px-4 py-8 text-center text-sm text-muted-foreground">
                No results found
              </div>
            </Show>

            {/* Threads */}
            <Show when={threadResults().length > 0}>
              <div class="px-3 pt-3 pb-1">
                <div class="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide px-1 mb-2">
                  Threads ({threadResults().length})
                </div>
                <div class="space-y-0.5">
                  <For each={threadResults().slice(0, 6)}>
                    {(thread) => (
                      <button
                        onClick={() => handleThreadClick(thread)}
                        class={cn(
                          "w-full min-w-0 flex items-center gap-2 px-2.5 py-2 rounded-lg",
                          "hover:bg-amber-100/60 dark:hover:bg-amber-900/20",
                          "transition-colors text-left cursor-pointer",
                          activeThreadId() === thread.id &&
                            "bg-amber-100/70 dark:bg-amber-900/25"
                        )}
                        aria-current={
                          activeThreadId() === thread.id ? "true" : undefined
                        }
                      >
                        <MessageSquare class="h-3.5 w-3.5 text-amber-500/70 dark:text-amber-400/60 shrink-0" />
                        <div class="flex-1 min-w-0">
                          <div class="text-sm text-foreground truncate">
                            {thread.title || "Untitled Thread"}
                          </div>
                          <Show
                            when={thread.updatedAt}
                            fallback={
                              <div class="text-[10px] text-muted-foreground mt-0.5">
                                {thread.description}
                              </div>
                            }
                          >
                            <div class="text-[10px] text-muted-foreground mt-0.5">
                              {formatTimestamp(thread.updatedAt)}
                            </div>
                          </Show>
                        </div>
                        <Show when={thread.type === "external"}>
                          <Badge
                            variant="outline"
                            class="ml-auto text-[10px] px-1.5 py-0 h-4 shrink-0"
                          >
                            External
                          </Badge>
                        </Show>
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </Show>

            {/* Subjects */}
            <Show when={unifiedSearch.subjects.length > 0}>
              <div class="px-3 pt-3 pb-1">
                <div class="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide px-1 mb-2">
                  Subjects ({unifiedSearch.subjects.length})
                </div>
                <div class="space-y-0.5">
                  <For each={unifiedSearch.subjects.slice(0, 6)}>
                    {(subject) => (
                      <div class="flex items-center gap-1 min-w-0">
                        <button
                          onClick={() => handleSubjectClick(subject)}
                          class={cn(
                            "flex-1 min-w-0 flex items-center gap-2 px-2.5 py-2 rounded-lg",
                            "hover:bg-violet-100/60 dark:hover:bg-violet-900/20",
                            "transition-colors text-left group cursor-pointer"
                          )}
                        >
                          <Hash class="h-3.5 w-3.5 text-violet-500/60 dark:text-violet-400/50 shrink-0" />
                          <span class="text-sm text-foreground truncate">
                            {subject.subjectText}
                          </span>
                          <Show when={subject.pairCount}>
                            <Badge
                              variant="outline"
                              class="ml-auto text-[10px] px-1.5 py-0 h-4 shrink-0"
                            >
                              {subject.pairCount}
                            </Badge>
                          </Show>
                        </button>
                        <Button
                          variant="ghost"
                          size="icon"
                          class="h-7 w-7 shrink-0"
                          onClick={() => handleShowGraph(subject)}
                          aria-label={`Show graph for ${subject.subjectText}`}
                          title="Show graph"
                        >
                          <Network class="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </div>
                    )}
                  </For>
                </div>
              </div>
            </Show>

            {/* Memories */}
            <Show when={unifiedSearch.memories.length > 0}>
              <div class="px-3 pt-3 pb-3">
                <div class="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide px-1 mb-2">
                  Memories ({unifiedSearch.memories.length})
                </div>
                <div class="space-y-0.5">
                  <For
                    each={[...unifiedSearch.memories]
                      .sort(
                        (a, b) =>
                          new Date(b.timestamp).getTime() -
                          new Date(a.timestamp).getTime()
                      )
                      .slice(0, 5)}
                  >
                    {(memory) => {
                      const { prompt: promptText } = getMemoryText(memory)
                      const prompt = promptText?.substring(0, 100) || "Memory"
                      return (
                        <div class="flex items-center gap-1 min-w-0">
                          <button
                            onClick={() => handleMemoryClick(memory)}
                            class={cn(
                              "flex-1 min-w-0 flex items-start gap-2 px-2.5 py-2 rounded-lg",
                              "hover:bg-cyan-100/60 dark:hover:bg-cyan-900/20",
                              "transition-colors text-left cursor-pointer"
                            )}
                          >
                            <MessageSquare class="h-3.5 w-3.5 text-cyan-500/60 dark:text-cyan-400/50 mt-0.5 shrink-0" />
                            <div class="flex-1 min-w-0">
                              <div class="text-sm text-foreground truncate">
                                {prompt}
                              </div>
                              <Show when={memory.timestamp}>
                                <div class="text-[10px] text-muted-foreground mt-0.5">
                                  {formatTimestamp(
                                    memory.timestamp.toISOString()
                                  )}
                                </div>
                              </Show>
                            </div>
                          </button>
                          <Button
                            variant="ghost"
                            size="icon"
                            class="h-7 w-7 shrink-0"
                            onClick={() => handleShowMemoryGraph(memory)}
                            aria-label="Show memory graph"
                            title="Show graph"
                          >
                            <Network class="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                        </div>
                      )
                    }}
                  </For>
                </div>
              </div>
            </Show>
          </div>

          {/* Footer hint */}
          <Show when={hasResults()}>
            <div class="px-4 py-2 border-t border-border/50 bg-muted/30">
              <span class="text-[10px] text-muted-foreground">
                Click a result to explore, or use the graph icon for network
                view
              </span>
            </div>
          </Show>
        </div>
      </div>
    </Show>
  )
}

export default QuickSearch

function formatTimestamp(ts: string): string {
  const date = new Date(ts)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffDays = Math.floor(diffMs / 86400000)
  if (diffDays < 1)
    return date.toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    })
  if (diffDays < 7) return `${diffDays}d ago`
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  })
}
