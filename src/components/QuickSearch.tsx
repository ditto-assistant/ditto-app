import { Loader2 } from "lucide-solid"
import {
  Bot,
  Hash,
  MessageSquare,
  Pin,
  Search,
  Sparkles,
  X,
} from "@/components/v2/V2AppIcons"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { createHotkeys } from "@tanstack/solid-hotkeys"
import { Badge } from "@/components/ui/badge"
import { useComposeContext } from "@/contexts/ComposeContext"
import { msg, Plural, T, useT, Var } from "@/i18n"
import { useUnifiedMemorySearch } from "@/hooks/useUnifiedMemorySearch"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"
import {
  normalizeSettingsSurfaceTab,
  requestSettings,
  requestSubjectView,
  requestThreadView,
  setSettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import {
  type SettingsNavItem,
  settingsNavItems,
} from "@/components/modals/Settings/settingsNav"
import {
  type Capability,
  parseCapabilityDeepLink,
  searchCapabilities,
} from "@/capabilities"
import { useThreads, useThreadSearch } from "@/hooks/useThreads"
import { track } from "@/lib/analytics"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { cn } from "@/lib/utils"
import type { ChatAgent } from "@/api/chatAgents"
import type { Memory } from "@/api/memories"
import { isSearchCardSession, type Session } from "@/api/sessions"
import { synthesizeAgentMainThread } from "@/components/threads/agentFolders"
import type { Subject } from "@/types/common"
import { getMemoryText } from "@/lib/memory-utils"

// The kinds of result this palette can show. One component, configured by
// props — the global ⌘K search shows all of them; the agent/thread picker
// (the new-chat center tap) passes sections={["agents", "settings"]}.
export type QuickSearchSection = "agents" | "settings" | "subjects" | "memories"
const ALL_SECTIONS: QuickSearchSection[] = [
  "agents",
  "settings",
  "subjects",
  "memories",
]

interface QuickSearchProps {
  isOpen: boolean
  onClose: () => void
  /** Explicit dismissal may restore the trigger; result activation owns focus. */
  onDismiss?: () => void
  /** Render as the primary Search surface instead of a modal dialog. */
  presentation?: "dialog" | "surface" | "header"
  /** Anchor element for positioning (the search button) */
  anchorRef?: HTMLElement
  /** Which result sections to show. Defaults to all (the global ⌘K search). */
  sections?: QuickSearchSection[]
  /**
   * Show the agent/thread list even before the user types (so the picker opens
   * straight onto the agent list). Defaults to false (type-to-search).
   */
  showAgentsWhenEmpty?: boolean
  /** Override the input placeholder. */
  placeholder?: string
  /**
   * Seeds the field on mount and runs the search immediately. The V2 search
   * surface uses this to carry a term over from the shell entry points, which
   * set it before navigating here.
   */
  initialQuery?: string
  /**
   * When set, picking an agent calls this instead of navigating to its thread —
   * lets a host (e.g. the new-chat composer) use the palette purely to choose a
   * target. Settings results still navigate.
   */
  onSelectThread?: (thread: QuickSearchThreadResult) => void
}

type QuickSearchThreadResult = Pick<Session, "title" | "type" | "updatedAt"> & {
  id: string | null
  description?: string
  pinned?: boolean
  session?: Session
}

type QuickSearchNavigationResult =
  | {
      key: string
      type: "thread"
      thread: QuickSearchThreadResult
    }
  | {
      key: string
      type: "settings"
      setting: SettingsNavItem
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
  | {
      key: string
      type: "feature"
      feature: Capability
    }

// Result kinds retain semantic grouping without introducing decorative color.
// The approved V2 direction is monochrome; labels and icons carry the type.
type AccentKey = "blue" | "gold" | "green" | "red" | "purple"

const MONOCHROME_ACCENT = {
  header: "text-foreground",
  chip: "border-border bg-muted text-foreground",
  rowSelected: "is-highlighted border-border bg-muted",
  rowHover: "hover:border-border hover:bg-muted/50",
  titleSelected: "font-semibold text-foreground",
}

const ACCENTS: Record<AccentKey, typeof MONOCHROME_ACCENT> = {
  blue: MONOCHROME_ACCENT,
  gold: MONOCHROME_ACCENT,
  green: MONOCHROME_ACCENT,
  red: MONOCHROME_ACCENT,
  purple: MONOCHROME_ACCENT,
}

const SECTION_HEADER_BASE =
  "v2-quick-search-section text-[10px] font-semibold uppercase tracking-wide px-1 mb-2"
const ROW_BASE =
  "v2-quick-search-result w-full min-w-0 flex items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors text-left cursor-pointer border border-transparent"
const CHIP_BASE =
  "v2-quick-search-result-icon flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border [&_svg]:h-4 [&_svg]:w-4"

const QuickSearch: Component<QuickSearchProps> = (props) => {
  const t = useT()
  const isSurface = () => props.presentation === "surface"
  const isHeader = () => props.presentation === "header"
  const isDialog = () => !isSurface() && !isHeader()
  const dismiss = () => (props.onDismiss ?? props.onClose)()
  const unifiedSearch = useUnifiedMemorySearch()
  const { focusMainInput, message, setMessage } = useComposeContext()
  const {
    activeThreadId,
    setActiveThreadId,
    sessions,
    registerThreadMetadata,
  } = useThreads()

  const [inputValue, setInputValue] = createSignal(props.initialQuery ?? "")
  const [inputRef, setInputRef] = createSignal<HTMLInputElement | null>(null)
  const [selectedResultIndex, setSelectedResultIndex] = createSignal(-1)
  const [memoryContentSearchEnabled, setMemoryContentSearchEnabled] =
    createSignal(false)
  let panelRef: HTMLDivElement | undefined
  let debounceTimer: ReturnType<typeof setTimeout> | undefined

  const sections = createMemo(() => props.sections ?? ALL_SECTIONS)
  const hasSection = (s: QuickSearchSection) => sections().includes(s)
  // Memory/subject content search only runs for an explicit memory/category
  // invocation. The default global palette uses metadata search for people,
  // contacts, agents and settings, and must not download old message bodies just
  // because the user typed a name or handle.
  const memorySearchEnabled = createMemo(
    () =>
      memoryContentSearchEnabled() ||
      (props.sections !== undefined &&
        (hasSection("subjects") || hasSection("memories")))
  )
  const canEnableMemoryContentSearch = createMemo(
    () =>
      props.sections === undefined &&
      (hasSection("subjects") || hasSection("memories")) &&
      !!inputValue().trim() &&
      !memoryContentSearchEnabled()
  )
  const serverThreadSearch = useThreadSearch(() =>
    hasSection("agents") ? inputValue() : ""
  )

  const threadResults = createMemo(() => {
    if (!hasSection("agents")) return []
    const term = inputValue().trim().toLowerCase()
    // The picker (showAgentsWhenEmpty) lists agents before any typing; the
    // global search waits for a term.
    if (!term && !props.showAgentsWhenEmpty) return []

    const mainThread: QuickSearchThreadResult = {
      id: null,
      title: t(msg("Main Agent")),
      type: "chat",
      updatedAt: "",
      description: t(msg("All conversations")),
    }

    // Order: Main Agent first, then the user's pinned agents, then the rest by
    // recency (newest first). Within each group we sort by recency. The render
    // inserts "Pinned"/"Recent" section labels at the group boundaries.
    const byRecency = (
      a: QuickSearchThreadResult,
      b: QuickSearchThreadResult
    ) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    // Search cards have their own surface; listing their backing sessions here
    // would duplicate them as agents. Neither the bounded sidebar endpoint nor
    // its search excludes them, so filter both sources.
    const sourceSessions = (
      term ? serverThreadSearch.sessions() : sessions()
    ).filter((session) => !isSearchCardSession(session))
    const sourceAgents = term ? serverThreadSearch.agents() : []
    const sessionThreads = sourceSessions.map<QuickSearchThreadResult>(
      (session) => ({
        id: session.id,
        title: session.title,
        type: session.type,
        updatedAt: session.updatedAt,
        pinned: session.pinned,
        session,
      })
    )
    const standaloneAgentThreads = standaloneAgentSessions(
      sourceSessions,
      sourceAgents
    ).map<QuickSearchThreadResult>((session) => ({
      id: session.id,
      title: session.title,
      type: session.type,
      updatedAt: session.updatedAt,
      pinned: session.pinned,
      session,
      description: t(msg("Agent")),
    }))
    if (term) {
      const mainMatches = searchableThreadText(mainThread).includes(term)
        ? [mainThread]
        : []
      return dedupeThreadResults([
        ...mainMatches,
        ...sessionThreads,
        ...standaloneAgentThreads,
      ])
    }
    const pinnedThreads = sessionThreads.filter((t) => t.pinned).sort(byRecency)
    const recentThreads = sessionThreads
      .filter((t) => !t.pinned)
      .sort(byRecency)

    return [mainThread, ...pinnedThreads, ...recentThreads].filter((thread) =>
      searchableThreadText(thread).includes(term)
    )
  })

  // Show every agent — the results container scrolls (max-h-[60vh]).
  const visibleThreadResults = createMemo(() => threadResults())

  const settingsResults = createMemo(() => {
    if (!hasSection("settings")) return []
    const term = inputValue().trim().toLowerCase()
    if (!term) return [] // settings only surface once you type

    return settingsNavItems().filter((item) => {
      const searchableText = [
        item.label,
        t(item.label),
        item.pageTitle,
        item.pageTitle ? t(item.pageTitle) : undefined,
        item.id,
        ...(item.aliases ?? []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
      return searchableText.includes(term)
    })
  })

  const visibleSettingsResults = createMemo(() => settingsResults().slice(0, 5))

  // Capability "Features" results come from the local manifest — synchronous,
  // no backend round-trip, so they appear instantly as the user types.
  // Settings-tab capabilities are dropped here because the "Settings" group
  // above already covers them; this group surfaces the additive capabilities
  // (image generation, web search, code tasks, the memory map…).
  const featureResults = createMemo(() => {
    const term = inputValue().trim()
    if (!term) return []
    // Filter BEFORE capping so dropped settings-tab matches don't eat result
    // slots and leave fewer feature rows than exist.
    return searchCapabilities(term, 16)
      .filter((c) => c.kind !== "settings-tab")
      .slice(0, 5)
  })

  const visibleSubjectResults = createMemo(() =>
    hasSection("subjects")
      ? unifiedSearch.subjects.filter((s) => s.id && s.subjectText).slice(0, 5)
      : []
  )

  const visibleMemoryResults = createMemo(() =>
    hasSection("memories")
      ? [...unifiedSearch.memories]
          .sort(
            (a, b) =>
              new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
          )
          .slice(0, 5)
      : []
  )

  const navigationResults = createMemo<QuickSearchNavigationResult[]>(() => [
    ...visibleThreadResults().map((thread) => ({
      key: getThreadResultKey(thread),
      type: "thread" as const,
      thread,
    })),
    ...visibleSettingsResults().map((setting) => ({
      key: getSettingsResultKey(setting),
      type: "settings" as const,
      setting,
    })),
    ...featureResults().map((feature) => ({
      key: getFeatureResultKey(feature),
      type: "feature" as const,
      feature,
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
          requestAnimationFrame(() => {
            if (props.isOpen) inputRef()?.focus({ preventScroll: true })
          })
        } else {
          setInputValue("")
          setMemoryContentSearchEnabled(false)
          setSelectedResultIndex(-1)
          unifiedSearch.clear()
        }
      }
    )
  )

  createEffect(() => {
    if (!props.isOpen || !panelRef || !isDialog()) return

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
      onClose: dismiss,
      returnFocusTo,
    })

    onCleanup(() => {
      releaseFocusTrap()
    })
  })

  createEffect(() => {
    if (!props.isOpen || !isHeader() || !panelRef) return
    const panel = panelRef
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      dismiss()
    }
    const onOutsideInteraction = (event: Event) => {
      if (event.target instanceof Node && !panel.contains(event.target)) {
        props.onClose()
      }
    }
    panel.addEventListener("keydown", onKeyDown)
    document.addEventListener("pointerdown", onOutsideInteraction)
    document.addEventListener("focusin", onOutsideInteraction)
    onCleanup(() => {
      panel.removeEventListener("keydown", onKeyDown)
      document.removeEventListener("pointerdown", onOutsideInteraction)
      document.removeEventListener("focusin", onOutsideInteraction)
    })
  })

  // The on-screen keyboard can shrink the visual viewport without resizing
  // the layout viewport. Keep attached results above it, with their own scroll
  // area, while the header and the underlying page keep their geometry.
  createEffect(() => {
    if (!props.isOpen || !isHeader() || !inputRef() || !panelRef) return
    const panel = panelRef
    const viewport = window.visualViewport
    const updateAvailableHeight = () => {
      const bottom = viewport
        ? viewport.offsetTop + viewport.height
        : window.innerHeight
      panel.style.setProperty(
        "--v2-search-available-height",
        `${Math.max(0, bottom - panel.getBoundingClientRect().bottom - 12)}px`
      )
    }
    updateAvailableHeight()
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(updateAvailableHeight)
    observer?.observe(panel)
    viewport?.addEventListener("resize", updateAvailableHeight)
    viewport?.addEventListener("scroll", updateAvailableHeight)
    window.addEventListener("resize", updateAvailableHeight)
    onCleanup(() => {
      observer?.disconnect()
      viewport?.removeEventListener("resize", updateAvailableHeight)
      viewport?.removeEventListener("scroll", updateAvailableHeight)
      window.removeEventListener("resize", updateAvailableHeight)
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

  // A seeded term arrives already typed, so run it immediately instead of
  // waiting for an input event that will never come.
  onMount(() => {
    const seeded = props.initialQuery?.trim()
    if (!seeded || !memorySearchEnabled()) return
    setSelectedResultIndex(0)
    void unifiedSearch.search(seeded)
  })

  const handleInput = (value: string) => {
    setInputValue(value)
    setSelectedResultIndex(value.trim() || props.showAgentsWhenEmpty ? 0 : -1)
    if (!memorySearchEnabled()) return // picker mode: local filter only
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

  const enableMemoryContentSearch = () => {
    const term = inputValue().trim()
    if (!term) return
    clearTimeout(debounceTimer)
    setMemoryContentSearchEnabled(true)
    setSelectedResultIndex(0)
    track("quick_search", { action: "search_memories" })
    unifiedSearch.search(term)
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
    const selectedSession = thread.session
    const selectedAgents = serverThreadSearch.agents()
    if (selectedSession) {
      registerThreadMetadata(selectedSession, selectedAgents)
    }
    props.onClose()
    if (props.onSelectThread) {
      props.onSelectThread(thread)
      return
    }
    requestThreadView()
    setActiveThreadId(thread.id)
    focusMainInput()
  }

  const handleSettingsClick = (setting: SettingsNavItem) => {
    track("quick_search", { action: "settings_click", context: setting.id })
    props.onClose()
    setSettingsSurfaceTab(setting.id)
    requestSettings()
  }

  const handleFeatureClick = (feature: Capability) => {
    track("quick_search", { action: "feature_click", context: feature.id })
    props.onClose()

    // Settings-backed capability → jump straight to its tab.
    const target = parseCapabilityDeepLink(feature.deepLink)
    if (target?.type === "settings-tab") {
      const tab = normalizeSettingsSurfaceTab(target.tab)
      if (tab) {
        setSettingsSurfaceTab(tab)
        requestSettings()
        return
      }
    }

    // Otherwise it's something Ditto does in chat (image gen, web search, code
    // tasks…) — prefill an example so the user can just hit send and try it.
    // Only when the composer is empty, so we never clobber an in-progress draft.
    const example = feature.exampleQueries[0]
    if (example && !message().trim()) setMessage(example)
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

    if (selectedResult.type === "settings") {
      handleSettingsClick(selectedResult.setting)
      return
    }

    if (selectedResult.type === "subject") {
      handleSubjectClick(selectedResult.subject)
      return
    }

    if (selectedResult.type === "feature") {
      handleFeatureClick(selectedResult.feature)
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
        data-modal-root={isDialog() ? "true" : undefined}
        data-modal-z-index={isDialog() ? "130" : undefined}
        class={cn(
          "v2-quick-search",
          isSurface()
            ? "is-surface h-full min-h-0"
            : isHeader()
              ? "is-header"
              : "fixed inset-0"
        )}
        style={isDialog() ? { "z-index": 130 } : undefined}
        role={isDialog() ? "dialog" : "search"}
        aria-label={
          isDialog() ? t(msg("Quick search")) : t(msg("Search Ditto"))
        }
        aria-modal={isDialog() ? "true" : undefined}
      >
        {/* Backdrop */}
        <Show when={isDialog()}>
          <div
            class="v2-quick-search-backdrop absolute inset-0"
            onClick={dismiss}
            aria-hidden="true"
          />
        </Show>

        {/* Compact desktop panel; full-width drawer on mobile. */}
        <div
          class={cn(
            "v2-quick-search-panel overflow-hidden",
            isSurface()
              ? "mx-auto flex h-full min-h-0 w-full max-w-3xl flex-col px-4 pb-28 pt-6 sm:px-6 sm:pb-10 sm:pt-10"
              : "absolute"
          )}
        >
          <Show when={isSurface()}>
            <header class="mb-5">
              <p class="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                Find anything
              </p>
              <h1 class="mt-1 text-3xl font-semibold tracking-tight">Search</h1>
              <p class="mt-2 text-sm text-muted-foreground">
                Search real chats, settings, features, subjects, and memories.
              </p>
            </header>
          </Show>
          {/* Search input */}
          <div class="v2-quick-search-header">
            <label class="v2-search-field v2-quick-search-field">
              <Search aria-hidden="true" />
              <input
                ref={setInputRef}
                type="text"
                placeholder={props.placeholder ?? t(msg("Search Ditto…"))}
                value={inputValue()}
                onInput={(e) => handleInput(e.currentTarget.value)}
                class={cn(
                  "flex-1 bg-transparent text-sm text-foreground",
                  "placeholder:text-muted-foreground",
                  "focus:outline-none"
                )}
                aria-label={
                  props.placeholder ??
                  t(msg("Search agents, settings, and features"))
                }
                aria-activedescendant={
                  navigationResults()[selectedResultIndex()]?.key
                }
              />
              <Show when={unifiedSearch.isSearching}>
                <Loader2 class="h-4 w-4 text-muted-foreground animate-spin" />
              </Show>
            </label>
            <Show when={!isSurface()}>
              <button
                type="button"
                onClick={dismiss}
                class="v2-icon-action v2-quick-search-close"
                aria-label={t(msg("Close search"))}
              >
                <X aria-hidden="true" />
              </button>
            </Show>
          </div>

          {/* Results */}
          <div
            class={cn(
              "v2-quick-search-results overflow-y-auto overflow-x-hidden",
              isSurface() ? "min-h-0 flex-1 pt-3" : "max-h-[60vh]"
            )}
            classList={{
              "has-content":
                !!inputValue().trim() || !!props.showAgentsWhenEmpty,
            }}
          >
            {/* Idle hint — skipped in picker mode, where agents render up front. */}
            <Show
              when={
                isSurface() &&
                !inputValue().trim() &&
                !props.showAgentsWhenEmpty
              }
            >
              <div class="px-4 py-8 text-center text-sm text-muted-foreground">
                {props.placeholder ??
                  t(
                    msg(
                      "Search agents, settings, and features. Use Search memories for saved content."
                    )
                  )}
              </div>
            </Show>

            <Show when={canEnableMemoryContentSearch()}>
              <div class="px-3 pt-3">
                <button
                  type="button"
                  class={cn(ROW_BASE, "border-dashed", ACCENTS.red.rowHover)}
                  onClick={enableMemoryContentSearch}
                  aria-label={t(msg("Search memories"))}
                >
                  <span
                    class={cn(CHIP_BASE, ACCENTS.red.chip)}
                    aria-hidden="true"
                  >
                    <MessageSquare />
                  </span>
                  <div class="flex-1 min-w-0">
                    <div class="text-sm text-foreground">
                      <T>Search memories</T>
                    </div>
                    <div class="v2-quick-search-result-detail text-[10px] text-muted-foreground mt-0.5 truncate">
                      <T>Search saved memory content for this query</T>
                    </div>
                  </div>
                </button>
              </div>
            </Show>

            <Show
              when={
                inputValue().trim() &&
                !unifiedSearch.isSearching &&
                !hasResults()
              }
            >
              <div class="px-4 py-8 text-center text-sm text-muted-foreground">
                <T>No results found</T>
              </div>
            </Show>

            {/* Agents */}
            <Show when={visibleThreadResults().length > 0}>
              <div class="px-3 pt-3 pb-1">
                <div class={cn(SECTION_HEADER_BASE, ACCENTS.blue.header)}>
                  <T>
                    Agents (<Var>{threadResults().length}</Var>)
                  </T>
                </div>
                <div class="space-y-0.5">
                  <For each={visibleThreadResults()}>
                    {(thread, i) => {
                      const resultKey = getThreadResultKey(thread)
                      const selected = () => isSelectedResult(resultKey)
                      const highlighted = () =>
                        selected() || activeThreadId() === thread.id
                      // Section label ("Pinned"/"Recent") shown at the boundary
                      // where a thread's group differs from the one before it.
                      // Main Agent (id === null) is the implicit top, unlabeled.
                      const groupOf = (t?: QuickSearchThreadResult) =>
                        !t
                          ? ""
                          : t.id === null
                            ? "main"
                            : t.pinned
                              ? "pinned"
                              : "recent"
                      const sectionLabel = () => {
                        const group = groupOf(thread)
                        if (group !== "pinned" && group !== "recent")
                          return null
                        const prev = visibleThreadResults()[i() - 1]
                        if (i() !== 0 && groupOf(prev) === group) return null
                        return group === "pinned"
                          ? t(msg("Pinned"))
                          : t(msg("Recent"))
                      }

                      return (
                        <>
                          <Show when={sectionLabel()}>
                            {(label) => (
                              <div class="mx-1 my-2 flex items-center gap-2">
                                <div class="h-px flex-1 bg-border" />
                                <span class="v2-quick-search-subsection text-[9px] font-medium uppercase tracking-wide text-muted-foreground/70">
                                  {label()}
                                </span>
                                <div class="h-px flex-1 bg-border" />
                              </div>
                            )}
                          </Show>
                          <button
                            id={resultKey}
                            data-quick-search-result="true"
                            data-selected={selected() ? "true" : undefined}
                            onClick={() => handleThreadClick(thread)}
                            onMouseEnter={() => selectResultByKey(resultKey)}
                            class={cn(
                              ROW_BASE,
                              highlighted()
                                ? ACCENTS.blue.rowSelected
                                : ACCENTS.blue.rowHover
                            )}
                            aria-current={
                              activeThreadId() === thread.id
                                ? "true"
                                : undefined
                            }
                          >
                            <span
                              class={cn(CHIP_BASE, ACCENTS.blue.chip)}
                              aria-hidden="true"
                            >
                              <Bot />
                            </span>
                            <div class="flex-1 min-w-0">
                              <div
                                class={cn(
                                  "text-sm truncate",
                                  highlighted()
                                    ? ACCENTS.blue.titleSelected
                                    : "text-foreground"
                                )}
                              >
                                {thread.title || t(msg("Untitled Agent"))}
                              </div>
                              <Show
                                when={thread.updatedAt}
                                fallback={
                                  <div class="v2-quick-search-result-detail text-[10px] text-muted-foreground mt-0.5">
                                    {thread.description}
                                  </div>
                                }
                              >
                                <div class="v2-quick-search-result-detail text-[10px] text-muted-foreground mt-0.5">
                                  {formatTimestamp(thread.updatedAt)}
                                </div>
                              </Show>
                            </div>
                            <Show when={thread.pinned}>
                              <Pin
                                class="ml-auto size-3 shrink-0 fill-current text-muted-foreground/70"
                                aria-label={t(msg("Pinned"))}
                              />
                            </Show>
                            <Show when={thread.type === "external"}>
                              <Badge
                                variant="outline"
                                class={cn(
                                  "text-[10px] px-1.5 py-0 h-4 shrink-0",
                                  thread.pinned ? "ml-1.5" : "ml-auto"
                                )}
                              >
                                <T>External</T>
                              </Badge>
                            </Show>
                          </button>
                        </>
                      )
                    }}
                  </For>
                  <Show
                    when={
                      inputValue().trim() && serverThreadSearch.hasNextPage()
                    }
                  >
                    <button
                      type="button"
                      class="mt-1 w-full rounded-lg px-2.5 py-2 text-center text-xs text-muted-foreground transition-colors hover:bg-muted disabled:opacity-60"
                      disabled={serverThreadSearch.isFetching()}
                      onClick={() => void serverThreadSearch.fetchNextPage()}
                    >
                      {serverThreadSearch.isFetching() ? (
                        <T>Loading more agents...</T>
                      ) : (
                        <T>Load more agents</T>
                      )}
                    </button>
                  </Show>
                </div>
              </div>
            </Show>

            {/* Settings */}
            <Show when={visibleSettingsResults().length > 0}>
              <div class="px-3 pt-3 pb-1">
                <div class={cn(SECTION_HEADER_BASE, ACCENTS.gold.header)}>
                  <T>
                    Settings (<Var>{settingsResults().length}</Var>)
                  </T>
                </div>
                <div class="space-y-0.5">
                  <For each={visibleSettingsResults()}>
                    {(setting) => {
                      const resultKey = getSettingsResultKey(setting)
                      const selected = () => isSelectedResult(resultKey)

                      return (
                        <button
                          id={resultKey}
                          data-quick-search-result="true"
                          data-selected={selected() ? "true" : undefined}
                          onClick={() => handleSettingsClick(setting)}
                          onMouseEnter={() => selectResultByKey(resultKey)}
                          class={cn(
                            ROW_BASE,
                            selected()
                              ? ACCENTS.gold.rowSelected
                              : ACCENTS.gold.rowHover
                          )}
                        >
                          <span
                            class={cn(CHIP_BASE, ACCENTS.gold.chip)}
                            aria-hidden="true"
                          >
                            {setting.icon}
                          </span>
                          <div class="flex-1 min-w-0">
                            <div
                              class={cn(
                                "text-sm truncate",
                                selected()
                                  ? ACCENTS.gold.titleSelected
                                  : "text-foreground"
                              )}
                            >
                              {t(setting.pageTitle ?? setting.label)}
                            </div>
                            <div class="v2-quick-search-result-detail text-[10px] text-muted-foreground mt-0.5">
                              <T>Settings</T>
                            </div>
                          </div>
                        </button>
                      )
                    }}
                  </For>
                </div>
              </div>
            </Show>

            {/* Features */}
            <Show when={featureResults().length > 0}>
              <div class="px-3 pt-3 pb-1">
                <div class={cn(SECTION_HEADER_BASE, ACCENTS.purple.header)}>
                  <T>Features</T>
                </div>
                <div class="space-y-0.5">
                  <For each={featureResults()}>
                    {(feature) => {
                      const resultKey = getFeatureResultKey(feature)
                      const selected = () => isSelectedResult(resultKey)

                      return (
                        <button
                          id={resultKey}
                          data-quick-search-result="true"
                          data-selected={selected() ? "true" : undefined}
                          onClick={() => handleFeatureClick(feature)}
                          onMouseEnter={() => selectResultByKey(resultKey)}
                          class={cn(
                            ROW_BASE,
                            "items-start",
                            selected()
                              ? ACCENTS.purple.rowSelected
                              : ACCENTS.purple.rowHover
                          )}
                        >
                          <span
                            class={cn(CHIP_BASE, ACCENTS.purple.chip)}
                            aria-hidden="true"
                          >
                            <Sparkles />
                          </span>
                          <div class="flex-1 min-w-0">
                            <div
                              class={cn(
                                "text-sm truncate",
                                selected()
                                  ? ACCENTS.purple.titleSelected
                                  : "text-foreground"
                              )}
                            >
                              {feature.title}
                            </div>
                            <div class="v2-quick-search-result-detail text-[10px] text-muted-foreground mt-0.5 line-clamp-1">
                              {feature.summary}
                            </div>
                          </div>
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
                <div class={cn(SECTION_HEADER_BASE, ACCENTS.green.header)}>
                  <T>
                    Subjects (<Var>{unifiedSearch.subjects.length}</Var>)
                  </T>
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
                            ROW_BASE,
                            selected()
                              ? ACCENTS.green.rowSelected
                              : ACCENTS.green.rowHover
                          )}
                        >
                          <span
                            class={cn(CHIP_BASE, ACCENTS.green.chip)}
                            aria-hidden="true"
                          >
                            <Hash />
                          </span>
                          <div class="flex-1 min-w-0">
                            <div
                              class={cn(
                                "text-sm truncate",
                                selected()
                                  ? ACCENTS.green.titleSelected
                                  : "text-foreground"
                              )}
                            >
                              {subject.subjectText}
                            </div>
                          </div>
                          <Show when={subject.pairCount != null}>
                            <Badge
                              variant="secondary"
                              class="ml-auto text-[10px] px-1.5 py-0 h-4 shrink-0"
                            >
                              <Plural
                                n={subject.pairCount!}
                                one="{n} memory"
                                other="{n} memories"
                              />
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
                <div class={cn(SECTION_HEADER_BASE, ACCENTS.red.header)}>
                  <T>
                    Memories (<Var>{unifiedSearch.memories.length}</Var>)
                  </T>
                </div>
                <div class="space-y-0.5">
                  <For each={visibleMemoryResults()}>
                    {(memory) => {
                      const resultKey = getMemoryResultKey(memory)
                      const selected = () => isSelectedResult(resultKey)
                      const { prompt: promptText } = getMemoryText(memory)
                      const prompt =
                        promptText?.substring(0, 100) || t(msg("Memory"))
                      return (
                        <button
                          id={resultKey}
                          data-quick-search-result="true"
                          data-selected={selected() ? "true" : undefined}
                          onClick={() => handleMemoryClick(memory)}
                          onMouseEnter={() => selectResultByKey(resultKey)}
                          class={cn(
                            ROW_BASE,
                            "items-start",
                            selected()
                              ? ACCENTS.red.rowSelected
                              : ACCENTS.red.rowHover
                          )}
                        >
                          <span
                            class={cn(CHIP_BASE, ACCENTS.red.chip)}
                            aria-hidden="true"
                          >
                            <MessageSquare />
                          </span>
                          <div class="flex-1 min-w-0">
                            <div
                              class={cn(
                                "text-sm truncate",
                                selected()
                                  ? ACCENTS.red.titleSelected
                                  : "text-foreground"
                              )}
                            >
                              {prompt}
                            </div>
                            <div class="flex items-center gap-1.5 mt-0.5">
                              <Show when={memory.timestamp}>
                                <span class="v2-quick-search-result-detail text-[10px] text-muted-foreground">
                                  {formatTimestamp(
                                    memory.timestamp.toISOString()
                                  )}
                                </span>
                              </Show>
                              {/* Which search found it. Only the keyword arms
                                  are labelled: "semantic" is the default and
                                  labelling every row with it says nothing. */}
                              <Show
                                when={
                                  memory.retrievedBy === "lexical" ||
                                  memory.retrievedBy === "hybrid"
                                }
                              >
                                <span
                                  class="text-[9px] font-medium px-1 py-px rounded bg-cyan-100/70 dark:bg-cyan-900/30 text-cyan-700 dark:text-cyan-300"
                                  title={
                                    memory.retrievedBy === "hybrid"
                                      ? t(
                                          msg(
                                            "Both searches found this — meaning and an exact keyword match"
                                          )
                                        )
                                      : t(
                                          msg(
                                            "Keyword search found this — it matches your exact words"
                                          )
                                        )
                                  }
                                >
                                  {memory.retrievedBy === "hybrid" ? (
                                    <T>both</T>
                                  ) : (
                                    <T>keyword</T>
                                  )}
                                </span>
                              </Show>
                            </div>
                          </div>
                        </button>
                      )
                    }}
                  </For>
                </div>
              </div>
            </Show>
          </div>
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

function getThreadResultKey(thread: QuickSearchThreadResult) {
  return `quick-search-thread-${thread.id ?? "main"}`
}

function getSettingsResultKey(setting: SettingsNavItem) {
  return `quick-search-settings-${setting.id}`
}

function getSubjectResultKey(subject: Subject) {
  return `quick-search-subject-${subject.id}`
}

function getMemoryResultKey(memory: Memory) {
  return `quick-search-memory-${memory.id}`
}

function getFeatureResultKey(feature: Capability) {
  return `quick-search-feature-${feature.id}`
}

function searchableThreadText(thread: QuickSearchThreadResult) {
  return [thread.title, thread.type, thread.description]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
}

function dedupeThreadResults(results: QuickSearchThreadResult[]) {
  const out: QuickSearchThreadResult[] = []
  const seen = new Set<string>()
  for (const result of results) {
    const key = result.id ?? "main"
    if (seen.has(key)) continue
    seen.add(key)
    out.push(result)
  }
  return out
}

function standaloneAgentSessions(
  sessions: readonly Session[],
  agents: readonly ChatAgent[]
) {
  // v2 hides archived/deleted agents; main (#2743) also treats an inference
  // session's parent thread as claimed so its endpoint agent is not duplicated.
  const claimedAgentIds = new Set<string>()
  const claimedMainThreadIds = new Set<string>()
  for (const session of sessions) {
    claimedMainThreadIds.add(session.id)
    if (session.agentId) claimedAgentIds.add(session.agentId)
    const parentThreadId = session.metadata?.inference?.parentThreadId
    if (parentThreadId) claimedMainThreadIds.add(parentThreadId)
  }
  return agents
    .filter((agent) => {
      const mainThreadId = agent.mainThreadId || agent.id
      return (
        agent.status !== "archived" &&
        agent.status !== "deleted" &&
        !claimedAgentIds.has(agent.id) &&
        !claimedMainThreadIds.has(mainThreadId)
      )
    })
    .map((agent) => synthesizeAgentMainThread(agent))
}
