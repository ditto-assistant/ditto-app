import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import type { Memory } from "@/api/memories"
import { friendDisplayName, type FriendUser } from "@/api/friends"
import { settingsNavItems } from "@/components/modals/Settings/settingsNav"
import { V2Icon, type V2IconName } from "@/components/v2/V2Brand"
import {
  ALL_AGENT_ARTIFACTS_ID,
  useAgentArtifactsInfinite,
} from "@/hooks/useAgentArtifacts"
import { useUserSearch } from "@/hooks/useFriends"
import { requestSubjectView } from "@/hooks/useHomeScreen"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import {
  searchHistoryCardOutput,
  type SearchHistoryEntry,
} from "@/api/searchHistory"
import { useSearchHistory } from "@/hooks/useSearchHistory"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { useUnifiedMemorySearch } from "@/hooks/useUnifiedMemorySearch"
import {
  type SearchCardAnswerStatus,
  type SearchStep,
  useSearchCardAnswer,
} from "@/hooks/useSearchCardAnswer"
import { renderGenerativeCard } from "@/components/chat-message/GenerativeCardRuntime"
import {
  type InstantGroup,
  mergeInstantResultsIntoCard,
} from "@/components/v2/v2SearchCardMerge"
import {
  requestV2SearchClear,
  requestV2SearchRestore,
  setV2SearchActiveDescendant,
  setV2SearchCardFlowActive,
  v2SearchAskRequest,
  v2SearchNavigationRequest,
  v2SearchRestoreRequest,
} from "@/components/v2/v2SearchComposer"
import { Key } from "@solid-primitives/keyed"
import { getMemoryText } from "@/lib/memory-utils"

function memoryTitle(memory: Memory): string {
  const text = getMemoryText(memory)
  return (text.prompt || text.response).trim() || "Untitled memory"
}

/** Rows shown per result group. */
const RESULT_LIMIT = 12
const QUICK_RESULT_LIMIT = 5
const ASK_DITTO_ITEM_ID = "v2-search-ask-ditto"

interface QuickNavigationGroup extends InstantGroup {
  icon: V2IconName
}

interface QuickNavigationItem {
  id: string
  domId: string
}

export function quickResultDomID(id: string): string {
  return `v2-search-result-${encodeURIComponent(id)}`
}

export function resolveQuickSelection(
  current: string | null,
  items: readonly QuickNavigationItem[]
): string | null {
  if (
    current &&
    current !== ASK_DITTO_ITEM_ID &&
    items.some((item) => item.domId === current)
  ) {
    return current
  }
  return items[0]?.domId ?? null
}

/**
 * Hard ceiling on how many artifact pages Search will walk.
 *
 * Artifacts have no server-side text filter, so matching is client-side over
 * whatever pages are cached — but in all-agents mode ONE page-step fans out one
 * request PER AGENT (see `useAgentArtifactsInfinite`). Walking to exhaustion
 * therefore cost `pages x agents` requests: an account with ~100 external agents
 * measured 5,985 requests in 66s and still climbing, saturating the connection
 * pool until the Ditto answer stream itself died with ERR_CONNECTION_CLOSED and
 * Search rendered "network error". Bound the walk; a few pages of 100 is already
 * far more than the {@link RESULT_LIMIT} rows the surface can show.
 */
export const MAX_ARTIFACT_PAGE_STEPS = 3

export interface ArtifactWalkState {
  /** Length of the trimmed, lowercased search term. */
  queryLength: number
  /** Status of the Ditto answer turn; its stream shares the connection pool. */
  answerStatus: SearchCardAnswerStatus
  hasNextPage: boolean
  isFetching: boolean
  isFetchingNextPage: boolean
  /** Pages already in cache. Each one cost a request per agent to fetch. */
  loadedPages: number
  /** Artifacts matching the term so far, capped at {@link RESULT_LIMIT}. */
  matchCount: number
}

/**
 * Whether Search should pull one more page of artifacts. Every `false` here is
 * a termination condition, and the last three are the ones that keep an
 * all-agents walk from turning into thousands of concurrent requests.
 */
export function shouldWalkArtifactPage(state: ArtifactWalkState): boolean {
  if (state.queryLength < 2) return false
  // Yield the connection pool: a walk racing the answer stream is what made the
  // stream fail, and the answer matters more than an extra page of file hits.
  if (state.answerStatus === "working") return false
  if (!state.hasNextPage) return false
  if (state.isFetching || state.isFetchingNextPage) return false
  if (state.loadedPages >= MAX_ARTIFACT_PAGE_STEPS) return false
  // Nothing left to fill; more pages cannot change what renders.
  if (state.matchCount >= RESULT_LIMIT) return false
  return true
}

export default function V2SearchSurface() {
  const surfaces = useSurfaceCoordinator()
  const query = surfaces.searchQuery
  const { sessions } = useThreads()
  const files = useV2FilesDirectory()
  const unifiedSearch = useUnifiedMemorySearch()
  const dittoAnswer = useSearchCardAnswer()
  const [selectedItemID, setSelectedItemID] = createSignal<string | null>(null)
  let memorySearchTimer: ReturnType<typeof setTimeout> | undefined

  const normalizedQuery = createMemo(() => query().trim().toLowerCase())
  const peopleQuery = useUserSearch(() => query())
  const artifactsQuery = useAgentArtifactsInfinite(
    () => ALL_AGENT_ARTIFACTS_ID,
    () => ({ compact: true }),
    () => 100,
    {
      enabled: () => normalizedQuery().length >= 2,
      allAgentIds: () => sessions().map((session) => session.id),
    }
  )

  /**
   * The query a restore just wrote, so the effect below can tell it apart from
   * the user typing.
   *
   * Restoring sets the shared query signal to bring the surface out of its
   * empty state, which lands in the same effect that clears the answer on every
   * keystroke -- and that clear runs AFTER the synchronous restore, wiping the
   * card the user just opened. Naming the restored value is what lets the
   * effect skip its clear exactly once.
   */
  let restoringQuery: string | null = null

  createEffect(() => {
    const value = query().trim()
    clearTimeout(memorySearchTimer)
    if (restoringQuery !== null && restoringQuery === value) {
      // A restore, not a keystroke. Keep the card; still refresh the instant
      // hits below so the restored panel merges in current results.
      restoringQuery = null
    } else {
      dittoAnswer.clear()
    }
    if (value.length < 2) {
      unifiedSearch.clear()
      return
    }
    // Instant hits stay on the debounce; Ditto is spawned by Enter (askDitto
    // below). Typing should not fire an agent turn per keystroke.
    memorySearchTimer = setTimeout(() => void unifiedSearch.search(value), 300)
  })
  onCleanup(() => clearTimeout(memorySearchTimer))

  const chats = createMemo(() => {
    const term = normalizedQuery()
    if (!term) return []
    return sessions()
      .filter((session) =>
        [session.title, session.type, session.status]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(term)
      )
      .slice(0, 12)
  })

  const people = createMemo<FriendUser[]>(() =>
    peopleQuery.isPending || peopleQuery.isLoading
      ? []
      : (peopleQuery.data ?? []).slice(0, 12)
  )

  const artifacts = createMemo<AgentArtifact[]>(() => {
    if (artifactsQuery.isPending || artifactsQuery.isLoading) return []
    const term = normalizedQuery()
    return (artifactsQuery.data?.pages ?? [])
      .flatMap((page) => page.items)
      .filter((artifact) =>
        [artifact.title, artifact.path, artifact.originalFilename]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(term)
      )
      .slice(0, RESULT_LIMIT)
  })

  // Page one is not the whole corpus, so without this a user with more than one
  // page of files was told "no results" for anything older than page one. Walk
  // further pages while a search is active — but only far enough to fill the
  // list, and never while Ditto is answering, because these requests compete
  // with that stream for the same connection pool. Reads here are in an effect,
  // so they never suspend.
  createEffect(() => {
    const walk = shouldWalkArtifactPage({
      queryLength: normalizedQuery().length,
      answerStatus: dittoAnswer.status(),
      hasNextPage: !!artifactsQuery.hasNextPage,
      isFetching: !!artifactsQuery.isFetching,
      isFetchingNextPage: !!artifactsQuery.isFetchingNextPage,
      loadedPages: artifactsQuery.data?.pages.length ?? 0,
      matchCount: artifacts().length,
    })
    if (!walk) return
    void artifactsQuery.fetchNextPage()
  })

  const settings = createMemo(() => {
    const term = normalizedQuery()
    if (!term) return []
    return settingsNavItems()
      .filter((item) =>
        [item.label, item.pageTitle, item.id, ...(item.aliases ?? [])]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(term)
      )
      .slice(0, 12)
  })

  const subjects = createMemo(() => unifiedSearch.subjects.slice(0, 8))
  const memories = createMemo(() => unifiedSearch.memories.slice(0, 12))
  // Search is always "all". Scoping was a picker the user had to get past
  // before searching, and it hid matches in whichever bucket they did not
  // choose; the panel groups results by type anyway.
  const show = (): boolean => true
  const isSearching = () =>
    normalizedQuery().length >= 2 &&
    ((show() && (peopleQuery.isPending || peopleQuery.isLoading)) ||
      (show() && (artifactsQuery.isPending || artifactsQuery.isLoading)) ||
      (show() && unifiedSearch.isSearching))

  // The instant hits, flattened into the shape the Gen UI card renders. Filter
  // scopes still apply, so "Files" narrows the panel exactly as it narrowed the
  // old result groups.
  const instantGroups = createMemo<InstantGroup[]>(() => {
    const groups: InstantGroup[] = []
    if (show() && chats().length > 0) {
      groups.push({
        title: "Chats",
        hits: chats().map((session) => ({
          id: `chat:${session.id}`,
          label: session.title || "Untitled chat",
          description: session.status || "Conversation",
        })),
      })
    }
    if (show() && people().length > 0) {
      groups.push({
        title: "People",
        hits: people().map((person) => ({
          id: `person:${person.uid}`,
          label: friendDisplayName(person) || `@${person.username}`,
          description: person.username
            ? `@${person.username}`
            : "Ditto profile",
        })),
      })
    }
    if (show() && artifacts().length > 0) {
      groups.push({
        title: "Files",
        hits: artifacts().map((artifact) => ({
          // Keyed by artifact id, not by path: two files can share a path
          // (or have none), and the lookup on activation then opened the wrong
          // one — or silently nothing.
          id: `file:${artifact.id}`,
          label:
            artifact.title ||
            artifact.originalFilename ||
            artifact.path ||
            "File",
          description: artifact.path || "Workspace file",
        })),
      })
    }
    if (show() && (subjects().length > 0 || memories().length > 0)) {
      groups.push({
        title: "Memories",
        hits: [
          ...subjects().map((subject) => ({
            id: `subject:${subject.id}`,
            label: subject.subjectText,
            description: subject.description || "Memory subject",
          })),
          ...memories().map((memory) => ({
            id: `memory:${memory.id}`,
            label: memoryTitle(memory),
            description: "Memory",
          })),
        ],
      })
    }
    if (show() && settings().length > 0) {
      groups.push({
        title: "Settings",
        hits: settings().map((item) => ({
          id: `setting:${item.id}`,
          label: item.label,
          description: item.pageTitle || "Settings",
        })),
      })
    }
    return groups
  })

  const quickNavigationGroups = createMemo<QuickNavigationGroup[]>(() => {
    const iconFor = (title: string): V2IconName => {
      switch (title) {
        case "Chats":
          return "chats"
        case "People":
          return "people"
        case "Files":
          return "folder"
        case "Memories":
          return "memory-folder"
        case "Settings":
          return "interface-settings"
        default:
          return "search"
      }
    }

    return instantGroups().map((group) => ({
      ...group,
      icon: iconFor(group.title),
      hits: group.hits.slice(0, QUICK_RESULT_LIMIT),
    }))
  })

  const quickNavigationItems = createMemo<QuickNavigationItem[]>(() => [
    ...quickNavigationGroups().flatMap((group) =>
      group.hits.map((hit) => ({
        id: hit.id,
        domId: quickResultDomID(hit.id),
      }))
    ),
    { id: "ask", domId: ASK_DITTO_ITEM_ID },
  ])

  // Once Ditto answers, fold the literal matches into its card. Before that,
  // instant hits use the native quick-navigation directory below: it is denser,
  // keyboard-selectable, and keeps direct destinations visually distinct from
  // the slower synthesized answer.
  const answerCard = createMemo<string | null>(() => {
    const answered = dittoAnswer.card()
    if (!answered) return null
    return mergeInstantResultsIntoCard(answered, instantGroups()) ?? answered
  })

  // The composer hides while a turn is actually running — there is nothing to
  // say to a card that is still thinking, and a second input the agent was not
  // listening to was confusing.
  //
  // It comes BACK once the card is up and waiting. Hiding it then left cards
  // that ask for something they gave no field for ("Add a city or
  // neighborhood") with no way to answer at all: the only control was a
  // Continue button that re-asked the same question, which is the loop people
  // hit. A card can only offer what the model thought to put in it; the
  // composer is the escape hatch for everything else.
  createEffect(() => {
    setV2SearchCardFlowActive(dittoAnswer.status() === "working")
  })
  onCleanup(() => {
    setV2SearchCardFlowActive(false)
    // Direct results remain useful while Ditto synthesizes an answer. If one
    // takes the user away, stop the sessionless prompt before the next chat
    // turn reaches the backend's single-stream lock.
    if (dittoAnswer.status() === "working") dittoAnswer.cancel()
  })

  // The composer is this surface's input, and it lives in ChatFeed's chrome
  // rather than here, so its submit arrives as a bumped counter.
  createEffect(
    on(
      v2SearchAskRequest,
      (request) => {
        if (request.seq === 0) return
        askDitto(request.text)
      },
      { defer: true }
    )
  )

  // Opening a history entry from the sidebar. Deliberately NOT routed through
  // askDitto: the stored card is put straight back on screen, so re-opening a
  // search costs no turn and returns the exact answer the user saw rather than
  // a freshly-worded one.
  //
  // The shared query signal is set too, so the surface leaves its empty state
  // and the restored panel is what the Switch below matches.
  createEffect(
    on(
      v2SearchRestoreRequest,
      (request) => {
        if (request.seq === 0 || !request.card) return
        // Only arm the one-shot skip when setting the query will actually
        // re-run the clearing effect. If the box already holds this exact
        // query, the signal doesn't change and the effect never fires -- an
        // armed skip would then leak and suppress the clear on a later,
        // legitimate search for the same term. Assigning null in that branch
        // also flushes any stale skip from a previous restore.
        const restored = request.query.trim()
        restoringQuery = query().trim() === restored ? null : restored
        surfaces.setSearchQuery(request.query)
        dittoAnswer.restore(request.query, request.card)
      },
      { defer: true }
    )
  )

  const startNewSearch = (): void => {
    // reset, not clear: clear() runs on every keystroke and keeps the flow's
    // context; New search is the one gesture that ends the flow.
    dittoAnswer.reset()
    surfaces.setSearchQuery("")
    // The composer owns its own text; clearing only the shared query left the
    // old term in the box for the next search to be appended to.
    requestV2SearchClear()
  }

  const askDitto = (text: string): void => {
    const value = text.trim()
    if (value.length < 2) return
    void dittoAnswer.ask(value)
  }

  // Card rows carry the same ids instantGroups() minted, so activation routes
  // back to the typed source. Without this the folded-in hits would render as
  // inert text and Search would lose click-to-open entirely.
  const activateInstantHit = (itemId: string): void => {
    const [kind, ...rest] = itemId.split(":")
    const id = rest.join(":")
    switch (kind) {
      case "chat":
        surfaces.openThread(id)
        return
      case "person":
        surfaces.setFriendsSearchQuery(query().trim())
        surfaces.openFriends("explore")
        return
      case "file": {
        const artifact = artifacts().find((candidate) => candidate.id === id)
        if (artifact) {
          files.openArtifact(artifact)
          return
        }
        // The results list moved on between render and activation. Landing on
        // Files is a worse answer than the file itself, but it beats a tap
        // that does nothing at all.
        surfaces.openFiles({ workspaceId: null })
        return
      }
      case "subject": {
        const subject = subjects().find((candidate) => candidate.id === id)
        if (subject) {
          requestSubjectView({
            id: subject.id,
            name: subject.subjectText,
            description: subject.description,
            pairCount: subject.pairCount,
          })
        }
        return
      }
      case "memory": {
        const memory = memories().find((candidate) => candidate.id === id)
        if (memory) setPendingMemory(memory)
        return
      }
      case "setting": {
        // Look the item back up rather than casting: openSettings takes a
        // typed tab id, and a stale card could carry one that no longer exists.
        const item = settings().find((candidate) => candidate.id === id)
        if (item) surfaces.openSettings(item.id)
        return
      }
    }
  }

  const quickNavigationVisible = (): boolean =>
    normalizedQuery().length >= 2 &&
    !answerCard() &&
    // Quick navigation belongs to the TYPING phase. Once a search has been
    // asked — running, answered, or failed — the panel owns the pane, and a
    // lingering "Ask Ditto about X" card under the live status was both
    // clutter and a confusing re-run offer.
    dittoAnswer.status() === "idle"

  const moveQuickSelection = (delta: number): void => {
    const items = quickNavigationItems()
    if (items.length === 0) return
    const currentIndex = items.findIndex(
      (item) => item.domId === selectedItemID()
    )
    const safeIndex = currentIndex < 0 ? 0 : currentIndex
    const nextIndex = (safeIndex + delta + items.length) % items.length
    const next = items[nextIndex].domId
    setSelectedItemID(next)
    // The one selection change that is the user's own gesture — keep it on
    // screen. Typing never scrolls (see the activedescendant effect above).
    requestAnimationFrame(() => {
      document.getElementById(next)?.scrollIntoView({ block: "nearest" })
    })
  }

  const activateQuickSelection = (): void => {
    const items = quickNavigationItems()
    const selected =
      items.find((item) => item.domId === selectedItemID()) ?? items[0]
    // Asking is deliberately explicit: Cmd/Ctrl+Enter or the Ask row itself.
    // Plain Enter only opens a direct destination, so a query with no literal
    // match cannot silently switch modes and start an answer turn.
    if (!selected || selected.domId === ASK_DITTO_ITEM_ID) return
    activateInstantHit(selected.id)
  }

  // Keep the first visible destination selected, but preserve the reader's
  // selection while a refined query still contains that same result.
  createEffect(() => {
    const visible = quickNavigationVisible()
    const items = quickNavigationItems()
    setSelectedItemID((current) => {
      if (!visible) return null
      return resolveQuickSelection(current, items)
    })
  })

  // Focus deliberately remains in the composer. Expose the selection through
  // aria-activedescendant instead of moving DOM focus.
  //
  // Deliberately NO scrollIntoView here: this effect also runs on every
  // KEYSTROKE (typing re-resolves the selection to the first row), and
  // scrolling then yanked the page to the top on each character — and on iOS
  // the programmatic scroll could dismiss the keyboard mid-word. Scrolling
  // the selection into view belongs to the arrow keys, where the selection
  // change is the user's own gesture.
  createEffect(() => {
    const selected = quickNavigationVisible() ? selectedItemID() : null
    setV2SearchActiveDescendant(selected ?? undefined)
  })
  onCleanup(() => setV2SearchActiveDescendant())

  createEffect(
    on(
      v2SearchNavigationRequest,
      (request) => {
        if (request.seq === 0 || !quickNavigationVisible()) return
        switch (request.action) {
          case "next":
            moveQuickSelection(1)
            return
          case "previous":
            moveQuickSelection(-1)
            return
          case "activate":
            activateQuickSelection()
            return
        }
      },
      { defer: true }
    )
  )

  return (
    <section
      class="v2-depth-surface v2-search-surface"
      data-main-surface="search"
    >
      <div class="v2-depth-scroll">
        <header class="v2-search-surface-header">
          <span>
            <p class="v2-files-eyebrow">Search</p>
            <h1>Find anything</h1>
          </span>
          <p>Open a result now, or ask Ditto for an answer.</p>
        </header>

        <div class="v2-search-results" aria-live="polite">
          <Switch>
            <Match when={!normalizedQuery()}>
              <section
                class="v2-search-empty"
                aria-labelledby="v2-search-empty-heading"
              >
                <span class="v2-search-empty-mark" aria-hidden="true">
                  <V2Icon name="search" />
                </span>
                <h2 id="v2-search-empty-heading">What are you looking for?</h2>
                <p class="v2-search-empty-lede">
                  One search covers everything you can reach in Ditto. Chats,
                  people, files, memories, and settings.
                </p>
                <ul class="v2-search-empty-modes">
                  <li>
                    <strong>Type to jump</strong>
                    <small>
                      Instant matches appear as you go. Use <kbd>↑</kbd>
                      <kbd>↓</kbd>, then <kbd>Enter</kbd> to open one.
                    </small>
                  </li>
                  <li>
                    <strong>Ask Ditto</strong>
                    <small>
                      Press <kbd>⌘</kbd>/<kbd>Ctrl</kbd> + <kbd>Enter</kbd> when
                      you want a synthesized answer from everything you can
                      reach.
                    </small>
                  </li>
                </ul>
                <RecentSearches />
              </section>
            </Match>
            <Match when={normalizedQuery().length < 2}>
              <div class="v2-directory-state">
                Enter at least two characters.
              </div>
            </Match>
            <Match when={answerCard()}>
              {(output) => (
                <div
                  class="v2-search-panel"
                  classList={{
                    "is-thinking": dittoAnswer.status() === "working",
                  }}
                >
                  <Show when={dittoAnswer.askedQuery()}>
                    <QueuedQuery
                      query={dittoAnswer.askedQuery()}
                      onNewSearch={startNewSearch}
                    />
                  </Show>
                  <Show when={dittoAnswer.status() === "working"}>
                    <DittoThinking
                      query={dittoAnswer.askedQuery()}
                      steps={dittoAnswer.steps()}
                      onStop={dittoAnswer.cancel}
                    />
                  </Show>
                  <Show when={dittoAnswer.status() === "error"}>
                    <p class="v2-search-answer-error" role="alert">
                      {dittoAnswer.error()}
                    </p>
                  </Show>
                  {renderGenerativeCard(output(), {
                    placement: "chat",
                    attentionDeckEnabled: false,
                    onItemActivate: activateInstantHit,
                  })}
                  <Show when={dittoAnswer.status() === "ready"}>
                    <button
                      type="button"
                      class="v2-search-new is-footer"
                      onClick={startNewSearch}
                    >
                      <V2Icon name="search" />
                      Start a new search
                    </button>
                  </Show>
                </div>
              )}
            </Match>
            <Match when={true}>
              <div class="v2-search-quick">
                <Show when={dittoAnswer.askedQuery()}>
                  <QueuedQuery
                    query={dittoAnswer.askedQuery()}
                    onNewSearch={startNewSearch}
                  />
                </Show>
                <Show when={dittoAnswer.status() === "working"}>
                  <DittoThinking
                    query={dittoAnswer.askedQuery()}
                    steps={dittoAnswer.steps()}
                    onStop={dittoAnswer.cancel}
                  />
                </Show>
                <Show when={dittoAnswer.status() === "error"}>
                  <p class="v2-search-answer-error" role="alert">
                    {dittoAnswer.error()}
                  </p>
                </Show>

                <Show when={quickNavigationVisible()}>
                  <div class="v2-search-quick-heading">
                    <span>
                      <strong>Quick navigation</strong>
                      <small>Direct matches across your Ditto</small>
                    </span>
                    <span class="v2-search-keyboard-hint" aria-hidden="true">
                      <kbd>↑</kbd>
                      <kbd>↓</kbd> move <kbd>↵</kbd> open
                    </span>
                  </div>

                  <div
                    id="v2-search-quick-results"
                    class="v2-search-quick-directory"
                    aria-label="Quick navigation results"
                  >
                    <Key
                      each={quickNavigationGroups()}
                      by={(group) => group.title}
                    >
                      {(group) => (
                        <section class="v2-search-quick-group">
                          <header class="v2-search-quick-group-heading">
                            <span>
                              <V2Icon name={group().icon} />
                              <strong>{group().title}</strong>
                            </span>
                            <small>{group().hits.length}</small>
                          </header>
                          <ul>
                            <Key each={group().hits} by={(hit) => hit.id}>
                              {(hit) => {
                                const domId = quickResultDomID(hit().id)
                                const selected = () =>
                                  selectedItemID() === domId
                                return (
                                  <li>
                                    <button
                                      id={domId}
                                      type="button"
                                      class="v2-search-quick-row"
                                      classList={{ "is-selected": selected() }}
                                      data-selected={
                                        selected() ? "true" : undefined
                                      }
                                      aria-current={
                                        selected() ? "true" : undefined
                                      }
                                      onMouseEnter={() =>
                                        setSelectedItemID(domId)
                                      }
                                      onClick={() =>
                                        activateInstantHit(hit().id)
                                      }
                                    >
                                      <span
                                        class="v2-search-quick-row-icon"
                                        aria-hidden="true"
                                      >
                                        <V2Icon name={group().icon} />
                                      </span>
                                      <span class="v2-search-quick-row-copy">
                                        <strong>{hit().label}</strong>
                                        <small>{hit().description}</small>
                                      </span>
                                      <span
                                        class="v2-search-quick-row-action"
                                        aria-hidden="true"
                                      >
                                        {selected() ? "Open ↵" : "Open"}
                                      </span>
                                    </button>
                                  </li>
                                )
                              }}
                            </Key>
                          </ul>
                        </section>
                      )}
                    </Key>

                    <button
                      id={ASK_DITTO_ITEM_ID}
                      type="button"
                      class="v2-search-quick-ask"
                      classList={{
                        "is-selected": selectedItemID() === ASK_DITTO_ITEM_ID,
                      }}
                      data-selected={
                        selectedItemID() === ASK_DITTO_ITEM_ID
                          ? "true"
                          : undefined
                      }
                      aria-current={
                        selectedItemID() === ASK_DITTO_ITEM_ID
                          ? "true"
                          : undefined
                      }
                      aria-label={`Ask Ditto about “${query().trim()}”`}
                      onMouseEnter={() => setSelectedItemID(ASK_DITTO_ITEM_ID)}
                      onClick={() => askDitto(query())}
                    >
                      <span class="v2-search-quick-ask-icon" aria-hidden="true">
                        <V2Icon name="search" />
                      </span>
                      <span class="v2-search-quick-row-copy">
                        <strong>Ask Ditto about “{query().trim()}”</strong>
                        <small>
                          Search your memories and synthesize an answer
                        </small>
                      </span>
                      <span
                        class="v2-search-quick-row-action v2-search-quick-ask-key"
                        aria-hidden="true"
                      >
                        ⌘/Ctrl ↵
                      </span>
                    </button>
                  </div>

                  <Show when={isSearching()}>
                    <p class="v2-search-quick-status" role="status">
                      Finding more matches…
                    </p>
                  </Show>
                  <Show
                    when={
                      !isSearching() && quickNavigationGroups().length === 0
                    }
                  >
                    <p class="v2-search-quick-status">
                      No direct matches yet. Ask Ditto to search by meaning.
                    </p>
                  </Show>
                </Show>
              </div>
            </Match>
          </Switch>
        </div>
      </div>
    </section>
  )
}

/**
 * The working state for a spawned Ditto turn. Search's instant hits return in
 * milliseconds, so without a distinct signal the slower agent turn reads as
 * "nothing happened" — this names what Ditto is doing and keeps moving while
 * it does it.
 */
/**
 * Up to five prior searches as a quiet chip row on the empty state.
 *
 * The full history lives in the left rail — which a phone only reaches through
 * the drawer, so on narrow screens recents were effectively invisible. The
 * empty state is where every mobile search UI puts them, and it is exactly the
 * moment they help: the box is empty and the last few questions are the most
 * likely next ones. Tapping restores the stored card without spending a turn.
 *
 * Deliberately chips, not the rail's list: no per-row delete, no clear button,
 * no ages. Management stays in the rail; this row's only job is a fast way
 * back in, so it stays one visual register below the tips above it.
 */
function RecentSearches() {
  const surfaces = useSurfaceCoordinator()
  const { entries, genUIEnabled } = useSearchHistory()
  const recent = createMemo(() => entries().slice(0, 5))

  const reopen = (entry: SearchHistoryEntry): void => {
    const card = searchHistoryCardOutput(entry)
    // A card that did not survive the round trip still restores the query, so
    // the tap never does nothing.
    if (card) requestV2SearchRestore(entry.query, card)
    else surfaces.setSearchQuery(entry.query)
  }

  return (
    <Show when={genUIEnabled() && recent().length > 0}>
      <nav class="v2-search-recent" aria-label="Recent searches">
        <span class="v2-search-recent-label">Recent</span>
        <ul class="v2-search-recent-chips">
          <For each={recent()}>
            {(entry) => (
              <li>
                <button
                  type="button"
                  class="v2-search-recent-chip"
                  title={entry.query}
                  onClick={() => reopen(entry)}
                >
                  {entry.query.length > 60
                    ? `${entry.query.slice(0, 57).trimEnd()}…`
                    : entry.query}
                </button>
              </li>
            )}
          </For>
        </ul>
      </nav>
    </Show>
  )
}

function DittoThinking(props: {
  query: string
  steps: SearchStep[]
  onStop: () => void
}) {
  return (
    <div class="v2-search-thinking" role="status" aria-live="polite">
      <span class="v2-search-thinking-scan" aria-hidden="true" />
      <span class="v2-search-thinking-copy">
        {/* "your memories" undersold it and confused people whose answer came
            from a file or a connector: the turn reaches across everything the
            account can see, so say so. */}
        <strong>Ditto is searching everything</strong>
        <small>
          {props.query ? `Working on “${props.query}”` : "Working on it"}
        </small>
        {/* The steps stream in as the turn makes each call. Without them a
            long search is one unchanging spinner and looks stuck. */}
        <Show when={props.steps.length > 0}>
          <ul class="v2-search-steps">
            <For each={props.steps}>
              {(step) => (
                <li class="v2-search-step" data-status={step.status}>
                  <span class="v2-search-step-mark" aria-hidden="true" />
                  <span class="v2-search-step-label">{step.label}</span>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </span>
      {/* A smart search can take a while; stopping returns the surface without
          making the user wait the turn out, and the query stays put so it can
          be sent again. */}
      <button
        type="button"
        class="v2-search-stop"
        onClick={() => props.onStop()}
      >
        Stop
      </button>
    </div>
  )
}

/**
 * The submitted query, shown as a sent bubble above the panel. Enter hands the
 * query to Ditto, and without an echo of it there was nothing on screen tying
 * the answer to what was asked — the search field can be edited freely while
 * the turn runs.
 */
function QueuedQuery(props: { query: string; onNewSearch: () => void }) {
  return (
    <div class="v2-search-queued">
      {/* The composer is hidden while cards are the conversation, so this is
          the way out: drop the flow and get the search box back. */}
      <button
        type="button"
        class="v2-search-new"
        onClick={() => props.onNewSearch()}
      >
        <V2Icon name="search" />
        New search
      </button>
      <span class="v2-search-queued-bubble">{props.query}</span>
    </div>
  )
}
