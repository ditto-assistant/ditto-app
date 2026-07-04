import {
  ArrowUpDown,
  Bot,
  Command,
  FileText,
  Hash,
  Loader2,
  type LucideIcon,
  MessageSquare,
  Search,
  Settings,
  Sparkles,
  X,
} from "lucide-solid"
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
import { createHotkeys } from "@tanstack/solid-hotkeys"
import { Badge } from "@/components/ui/badge"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useUnifiedMemorySearch } from "@/hooks/useUnifiedMemorySearch"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"
import {
  requestFiles,
  requestMemories,
  requestNewChat,
  requestSettings,
  requestSubjectView,
  requestThreadView,
  setMemoriesTab,
  setSettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { setWorkspacePanel } from "@/hooks/useWorkspaceMode"
import { useThreads } from "@/hooks/useThreads"
import { track } from "@/lib/analytics"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { cn } from "@/lib/utils"
import type { Memory } from "@/api/memories"
import type { Session } from "@/api/sessions"
import type { Subject } from "@/types/common"
import { getMemoryText } from "@/lib/memory-utils"
import "./QuickSearch.css"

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

type QuickSearchScope = "all" | "chats" | "memories" | "subjects"

interface QuickSearchCommandResult {
  key: string
  title: string
  description: string
  scope: QuickSearchScope
  icon: LucideIcon
  run: () => void
}

type QuickSearchNavigationResult =
  | {
      key: string
      type: "command"
      command: QuickSearchCommandResult
    }
  | {
      key: string
      type: "thread"
      thread: QuickSearchThreadResult
    }
  | {
      key: string
      type: "subject"
      subject: Subject
    }
  | {
      key: string
      type: "memory"
      memory: Memory
    }

const SEARCH_SCOPES: Array<{ id: QuickSearchScope; label: string }> = [
  { id: "all", label: "All" },
  { id: "chats", label: "Chats" },
  { id: "memories", label: "Memories" },
  { id: "subjects", label: "Subjects" },
]

const QuickSearch: Component<QuickSearchProps> = (props) => {
  const unifiedSearch = useUnifiedMemorySearch()
  const { focusMainInput } = useComposeContext()
  const { activeThreadId, setActiveThreadId, sessions } = useThreads()

  const [inputValue, setInputValue] = createSignal("")
  const [searchScope, setSearchScope] = createSignal<QuickSearchScope>("all")
  const [inputRef, setInputRef] = createSignal<HTMLInputElement | null>(null)
  const [selectedResultIndex, setSelectedResultIndex] = createSignal(-1)
  let panelRef: HTMLDivElement | undefined
  let debounceTimer: ReturnType<typeof setTimeout> | undefined

  const threadResults = createMemo(() => {
    const term = inputValue().trim().toLowerCase()
    if (!term || !scopeAllows("chats", searchScope())) return []

    const mainThread: QuickSearchThreadResult = {
      id: null,
      title: "Main Agent",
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

  const visibleThreadResults = createMemo(() => threadResults().slice(0, 6))

  const visibleSubjectResults = createMemo(() =>
    scopeAllows("subjects", searchScope())
      ? unifiedSearch.subjects.filter((s) => s.id && s.subjectText).slice(0, 5)
      : []
  )

  const visibleMemoryResults = createMemo(() =>
    scopeAllows("memories", searchScope())
      ? [...unifiedSearch.memories]
          .sort(
            (a, b) =>
              new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
          )
          .slice(0, 5)
      : []
  )

  const commandResults = createMemo(() => {
    const term = inputValue().trim().toLowerCase()
    const scope = searchScope()
    const commands: QuickSearchCommandResult[] = [
      {
        key: "quick-search-command-new-chat",
        title: "New chat with Main Agent",
        description: "Start from the composer",
        scope: "chats",
        icon: Bot,
        run: () => {
          setWorkspacePanel("chat")
          requestNewChat()
          focusMainInput()
        },
      },
      {
        key: "quick-search-command-files",
        title: "Open Files",
        description: "Browse workspace files and sources",
        scope: "all",
        icon: FileText,
        run: () => {
          setWorkspacePanel("files")
          requestFiles()
        },
      },
      {
        key: "quick-search-command-insights",
        title: "Open For You insights",
        description: "Review patterns, subjects, and priority objects",
        scope: "memories",
        icon: Sparkles,
        run: () => {
          setWorkspacePanel("memories")
          requestMemories()
          setMemoriesTab("insights")
        },
      },
      {
        key: "quick-search-command-theme",
        title: "Open App Theme Preferences",
        description: "Adjust color, type, density, and appearance",
        scope: "all",
        icon: Settings,
        run: () => {
          setSettingsSurfaceTab("preferences")
          requestSettings()
        },
      },
    ]

    return commands
      .filter((command) => scopeAllows(command.scope, scope))
      .filter((command) => {
        if (!term) return true
        return [command.title, command.description, command.scope]
          .join(" ")
          .toLowerCase()
          .includes(term)
      })
      .slice(0, term ? 4 : 5)
  })

  const suggestedCommands = createMemo(() => commandResults().slice(0, 4))

  const navigationResults = createMemo<QuickSearchNavigationResult[]>(() => [
    ...commandResults().map((command) => ({
      key: command.key,
      type: "command" as const,
      command,
    })),
    ...visibleThreadResults().map((thread) => ({
      key: getThreadResultKey(thread),
      type: "thread" as const,
      thread,
    })),
    ...visibleSubjectResults().map((subject) => ({
      key: getSubjectResultKey(subject),
      type: "subject" as const,
      subject,
    })),
    ...visibleMemoryResults().map((memory) => ({
      key: getMemoryResultKey(memory),
      type: "memory" as const,
      memory,
    })),
  ])

  // Focus input when opened
  createEffect(
    on(
      () => props.isOpen,
      (open) => {
        if (open) {
          requestAnimationFrame(() => inputRef()?.focus())
        } else {
          setInputValue("")
          setSearchScope("all")
          setSelectedResultIndex(-1)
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

  createEffect(() => {
    const resultCount = navigationResults().length

    setSelectedResultIndex((currentIndex) => {
      if (resultCount === 0) return -1
      if (currentIndex < 0) return 0
      return Math.min(currentIndex, resultCount - 1)
    })
  })

  createEffect(() => {
    if (!props.isOpen || selectedResultIndex() < 0) return

    const selectedResult = navigationResults()[selectedResultIndex()]
    if (!selectedResult) return

    requestAnimationFrame(() => {
      const selectedElement = panelRef?.querySelector<HTMLElement>(
        "[data-quick-search-result][data-selected='true']"
      )

      selectedElement?.scrollIntoView({ block: "nearest" })
    })
  })

  onCleanup(() => {
    clearTimeout(debounceTimer)
  })

  const handleInput = (value: string) => {
    setInputValue(value)
    setSelectedResultIndex(value.trim() ? 0 : -1)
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

  const handleScopeSelect = (scope: QuickSearchScope) => {
    setSearchScope(scope)
    setSelectedResultIndex(inputValue().trim() ? 0 : -1)
  }

  const handleCommandClick = (command: QuickSearchCommandResult) => {
    track("quick_search", { action: "command_click", command: command.key })
    props.onClose()
    command.run()
  }

  const handleMemoryClick = (memory: Memory) => {
    track("quick_search", { action: "memory_click" })
    props.onClose()
    setPendingMemory(memory)
  }

  const handleSubjectClick = (subject: Subject) => {
    track("quick_search", { action: "subject_click" })
    props.onClose()
    requestSubjectView({
      id: subject.id,
      name: subject.subjectText,
      description: subject.description,
      pairCount: subject.pairCount,
    })
  }

  const handleThreadClick = (thread: QuickSearchThreadResult) => {
    track("quick_search", { action: "thread_click" })
    props.onClose()
    setWorkspacePanel("chat")
    requestThreadView()
    setActiveThreadId(thread.id)
    focusMainInput()
  }

  const hasResults = () => navigationResults().length > 0

  const isSelectedResult = (key: string) =>
    navigationResults()[selectedResultIndex()]?.key === key

  const selectResultByKey = (key: string) => {
    const resultIndex = navigationResults().findIndex(
      (result) => result.key === key
    )
    if (resultIndex >= 0) {
      setSelectedResultIndex(resultIndex)
    }
  }

  const moveSelection = (delta: number) => {
    const resultCount = navigationResults().length
    if (resultCount === 0) return

    setSelectedResultIndex((currentIndex) => {
      const safeIndex = currentIndex < 0 ? 0 : currentIndex
      return (safeIndex + delta + resultCount) % resultCount
    })
  }

  const activateSelectedResult = () => {
    const selectedResult =
      navigationResults()[selectedResultIndex()] ?? navigationResults()[0]
    if (!selectedResult) return

    if (selectedResult.type === "thread") {
      handleThreadClick(selectedResult.thread)
      return
    }

    if (selectedResult.type === "subject") {
      handleSubjectClick(selectedResult.subject)
      return
    }

    if (selectedResult.type === "command") {
      handleCommandClick(selectedResult.command)
      return
    }

    handleMemoryClick(selectedResult.memory)
  }

  const prepareSearchHotkeyEvent = (event: KeyboardEvent) => {
    if (event.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    return true
  }

  createHotkeys(
    () => [
      {
        hotkey: "ArrowDown",
        callback: (event) => {
          if (!prepareSearchHotkeyEvent(event)) return
          moveSelection(1)
        },
      },
      {
        hotkey: "ArrowUp",
        callback: (event) => {
          if (!prepareSearchHotkeyEvent(event)) return
          moveSelection(-1)
        },
      },
      {
        hotkey: "Tab",
        callback: (event) => {
          if (!prepareSearchHotkeyEvent(event)) return
          const scopes = SEARCH_SCOPES.map((scope) => scope.id)
          const currentIndex = scopes.indexOf(searchScope())
          const nextIndex = event.shiftKey
            ? (currentIndex - 1 + scopes.length) % scopes.length
            : (currentIndex + 1) % scopes.length
          handleScopeSelect(scopes[nextIndex])
        },
      },
      {
        hotkey: "Enter",
        callback: (event) => {
          if (!prepareSearchHotkeyEvent(event)) return
          activateSelectedResult()
        },
      },
    ],
    () => ({
      enabled: props.isOpen,
      ignoreInputs: false,
      preventDefault: false,
      stopPropagation: false,
      target: inputRef(),
    })
  )

  return (
    <Show when={props.isOpen}>
      <div
        ref={(dialog) => {
          panelRef = dialog
        }}
        data-modal-root="true"
        data-modal-z-index="130"
        class="quick-search-root fixed inset-0"
        style={{ "z-index": 130 }}
        role="dialog"
        aria-label="Quick search"
        aria-modal="true"
      >
        {/* Backdrop */}
        <div
          class="quick-search-backdrop absolute inset-0"
          onClick={props.onClose}
          aria-hidden="true"
        />

        {/* Search panel */}
        <div
          class={cn(
            "quick-search-panel absolute top-14 left-1/2 w-[min(640px,calc(100%-1.5rem))] -translate-x-1/2 overflow-hidden",
            "animate-in fade-in slide-in-from-top-1 duration-150"
          )}
        >
          <div class="quick-search-title-row flex items-center justify-between gap-3 px-4 pt-3">
            <div>
              <div class="quick-search-title">Search Ditto</div>
              <div class="quick-search-subtitle">
                Find chats, memories, subjects, and actions
              </div>
            </div>
            <div class="quick-search-command-badge" aria-hidden="true">
              <Command class="h-3.5 w-3.5" />
              <span>⌘K</span>
            </div>
          </div>

          {/* Search input */}
          <div class="quick-search-input-row mx-3 mt-3 flex items-center gap-3 px-3 py-2.5">
            <Search class="quick-search-muted-icon h-4 w-4 shrink-0" />
            <input
              ref={setInputRef}
              type="text"
              placeholder="Search chats, memories, subjects, or actions..."
              value={inputValue()}
              onInput={(e) => handleInput(e.currentTarget.value)}
              class={cn(
                "quick-search-input flex-1 bg-transparent text-sm",
                "focus:outline-none"
              )}
              aria-label="Search workspace"
              aria-activedescendant={
                navigationResults()[selectedResultIndex()]?.key
              }
            />
            <Show when={unifiedSearch.isSearching}>
              <Loader2 class="quick-search-muted-icon h-4 w-4 animate-spin" />
            </Show>
            <button
              onClick={props.onClose}
              class="quick-search-close rounded-md p-1"
              aria-label="Close search"
            >
              <X class="quick-search-muted-icon h-4 w-4" />
            </button>
          </div>

          <div class="quick-search-scope-row flex gap-1 px-3 py-2">
            <For each={SEARCH_SCOPES}>
              {(scope) => (
                <button
                  type="button"
                  class={cn(
                    "quick-search-scope",
                    searchScope() === scope.id && "quick-search-scope-active"
                  )}
                  onClick={() => handleScopeSelect(scope.id)}
                  aria-pressed={searchScope() === scope.id}
                >
                  {scope.label}
                </button>
              )}
            </For>
          </div>

          {/* Results */}
          <div class="quick-search-results max-h-[60vh] overflow-y-auto overflow-x-hidden">
            <Show when={!inputValue().trim()}>
              <div class="quick-search-default px-3 pb-3">
                <div class="quick-search-section-label px-1 mb-2">
                  Suggested
                </div>
                <div class="space-y-0.5">
                  <For each={suggestedCommands()}>
                    {(command) => {
                      const selected = () => isSelectedResult(command.key)
                      return (
                        <CommandResultButton
                          command={command}
                          selected={selected()}
                          onSelect={() => selectResultByKey(command.key)}
                          onClick={() => handleCommandClick(command)}
                        />
                      )
                    }}
                  </For>
                </div>
                <div class="quick-search-hint-strip mt-3">
                  <span>Type to search everything Ditto knows.</span>
                  <span>Tab changes scope.</span>
                </div>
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
              <div class="quick-search-empty px-4 py-8 text-center text-sm">
                No results found
              </div>
            </Show>

            {/* Commands */}
            <Show when={inputValue().trim() && commandResults().length > 0}>
              <div class="px-3 pt-3 pb-1">
                <div class="quick-search-section-label px-1 mb-2">Commands</div>
                <div class="space-y-0.5">
                  <For each={commandResults()}>
                    {(command) => {
                      const selected = () => isSelectedResult(command.key)
                      return (
                        <CommandResultButton
                          command={command}
                          selected={selected()}
                          onSelect={() => selectResultByKey(command.key)}
                          onClick={() => handleCommandClick(command)}
                        />
                      )
                    }}
                  </For>
                </div>
              </div>
            </Show>

            {/* Chats */}
            <Show when={visibleThreadResults().length > 0}>
              <div class="px-3 pt-3 pb-1">
                <div class="quick-search-section-label px-1 mb-2">
                  Chats ({threadResults().length})
                </div>
                <div class="space-y-0.5">
                  <For each={visibleThreadResults()}>
                    {(thread) => {
                      const resultKey = getThreadResultKey(thread)
                      const selected = () => isSelectedResult(resultKey)
                      const highlighted = () =>
                        selected() || activeThreadId() === thread.id

                      return (
                        <button
                          id={resultKey}
                          data-quick-search-result="true"
                          data-selected={selected() ? "true" : undefined}
                          onClick={() => handleThreadClick(thread)}
                          onMouseEnter={() => selectResultByKey(resultKey)}
                          class={cn(
                            "quick-search-result flex w-full min-w-0 items-center gap-2 px-2.5 py-2 text-left",
                            highlighted() && "quick-search-result-active"
                          )}
                          aria-current={
                            activeThreadId() === thread.id ? "true" : undefined
                          }
                        >
                          <Bot
                            class={cn(
                              "quick-search-result-icon h-3.5 w-3.5 shrink-0"
                            )}
                          />
                          <div class="flex-1 min-w-0">
                            <div class="quick-search-result-eyebrow">Chat</div>
                            <div
                              class={cn(
                                "quick-search-result-title truncate text-sm",
                                highlighted() && "font-semibold"
                              )}
                            >
                              {thread.title || "Untitled Agent"}
                            </div>
                            <Show
                              when={thread.updatedAt}
                              fallback={
                                <div class="quick-search-result-subtitle mt-0.5">
                                  {thread.description}
                                </div>
                              }
                            >
                              <div class="quick-search-result-subtitle mt-0.5">
                                {formatTimestamp(thread.updatedAt)}
                              </div>
                            </Show>
                          </div>
                          <Show when={thread.type === "external"}>
                            <Badge
                              variant="outline"
                              class="quick-search-badge ml-auto h-4 shrink-0 px-1.5 py-0 text-[11px]"
                            >
                              External
                            </Badge>
                          </Show>
                        </button>
                      )
                    }}
                  </For>
                </div>
              </div>
            </Show>

            {/* Subjects */}
            <Show when={visibleSubjectResults().length > 0}>
              <div class="px-3 pt-3 pb-1">
                <div class="quick-search-section-label px-1 mb-2">
                  Subjects ({unifiedSearch.subjects.length})
                </div>
                <div class="space-y-0.5">
                  <For each={visibleSubjectResults()}>
                    {(subject) => {
                      const resultKey = getSubjectResultKey(subject)
                      const selected = () => isSelectedResult(resultKey)

                      return (
                        <button
                          id={resultKey}
                          data-quick-search-result="true"
                          data-selected={selected() ? "true" : undefined}
                          onClick={() => handleSubjectClick(subject)}
                          onMouseEnter={() => selectResultByKey(resultKey)}
                          class={cn(
                            "quick-search-result flex w-full min-w-0 items-center gap-2 px-2.5 py-2 text-left",
                            selected() && "quick-search-result-active"
                          )}
                        >
                          <Hash
                            class={cn(
                              "quick-search-result-icon h-3.5 w-3.5 shrink-0"
                            )}
                          />
                          <div class="flex-1 min-w-0">
                            <div class="quick-search-result-eyebrow">
                              Subject
                            </div>
                            <div
                              class={cn(
                                "quick-search-result-title truncate text-sm",
                                selected() && "font-semibold"
                              )}
                            >
                              {subject.subjectText}
                            </div>
                          </div>
                          <Show when={subject.pairCount != null}>
                            <Badge
                              variant="secondary"
                              class="quick-search-badge ml-auto h-4 shrink-0 px-1.5 py-0 text-[11px]"
                            >
                              {subject.pairCount}{" "}
                              {subject.pairCount === 1 ? "memory" : "memories"}
                            </Badge>
                          </Show>
                        </button>
                      )
                    }}
                  </For>
                </div>
              </div>
            </Show>

            {/* Memories */}
            <Show when={visibleMemoryResults().length > 0}>
              <div class="px-3 pt-3 pb-3">
                <div class="quick-search-section-label px-1 mb-2">
                  Memories ({unifiedSearch.memories.length})
                </div>
                <div class="space-y-0.5">
                  <For each={visibleMemoryResults()}>
                    {(memory) => {
                      const resultKey = getMemoryResultKey(memory)
                      const selected = () => isSelectedResult(resultKey)
                      const { prompt: promptText } = getMemoryText(memory)
                      const prompt = promptText?.substring(0, 100) || "Memory"
                      return (
                        <button
                          id={resultKey}
                          data-quick-search-result="true"
                          data-selected={selected() ? "true" : undefined}
                          onClick={() => handleMemoryClick(memory)}
                          onMouseEnter={() => selectResultByKey(resultKey)}
                          class={cn(
                            "quick-search-result flex w-full min-w-0 items-start gap-2 px-2.5 py-2 text-left",
                            selected() && "quick-search-result-active"
                          )}
                        >
                          <MessageSquare class="quick-search-result-icon mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <div class="flex-1 min-w-0">
                            <div class="quick-search-result-eyebrow">
                              Memory
                            </div>
                            <div
                              class={cn(
                                "quick-search-result-title truncate text-sm",
                                selected() && "font-semibold"
                              )}
                            >
                              {prompt}
                            </div>
                            <Show when={memory.timestamp}>
                              <div class="quick-search-result-subtitle mt-0.5">
                                {formatTimestamp(
                                  memory.timestamp.toISOString()
                                )}
                              </div>
                            </Show>
                          </div>
                        </button>
                      )
                    }}
                  </For>
                </div>
              </div>
            </Show>
          </div>
          <div class="quick-search-footer flex items-center justify-between gap-3 px-4 py-2">
            <span class="inline-flex items-center gap-1">
              <ArrowUpDown class="h-3 w-3" />
              Select
            </span>
            <span>Enter opens</span>
            <span>Esc closes</span>
          </div>
        </div>
      </div>
    </Show>
  )
}

export default QuickSearch

interface CommandResultButtonProps {
  command: QuickSearchCommandResult
  selected: boolean
  onSelect: () => void
  onClick: () => void
}

function CommandResultButton(props: CommandResultButtonProps) {
  const Icon = props.command.icon
  return (
    <button
      id={props.command.key}
      data-quick-search-result="true"
      data-selected={props.selected ? "true" : undefined}
      onClick={props.onClick}
      onMouseEnter={props.onSelect}
      class={cn(
        "quick-search-result quick-search-command-result flex w-full min-w-0 items-center gap-2.5 px-2.5 py-2 text-left",
        props.selected && "quick-search-result-active"
      )}
    >
      <Icon class="quick-search-result-icon h-3.5 w-3.5 shrink-0" />
      <div class="flex-1 min-w-0">
        <div class="quick-search-result-eyebrow">Command</div>
        <div
          class={cn(
            "quick-search-result-title truncate text-sm",
            props.selected && "font-semibold"
          )}
        >
          {props.command.title}
        </div>
        <div class="quick-search-result-subtitle mt-0.5">
          {props.command.description}
        </div>
      </div>
    </button>
  )
}

function scopeAllows(candidate: QuickSearchScope, active: QuickSearchScope) {
  return active === "all" || candidate === "all" || candidate === active
}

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

function getThreadResultKey(thread: QuickSearchThreadResult) {
  return `quick-search-thread-${thread.id ?? "main"}`
}

function getSubjectResultKey(subject: Subject) {
  return `quick-search-subject-${subject.id}`
}

function getMemoryResultKey(memory: Memory) {
  return `quick-search-memory-${memory.id}`
}
