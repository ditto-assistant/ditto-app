import {
  createEffect,
  createMemo,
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
import { V2Icon } from "@/components/v2/V2Brand"
import {
  ALL_AGENT_ARTIFACTS_ID,
  useAgentArtifactsInfinite,
} from "@/hooks/useAgentArtifacts"
import { useUserSearch } from "@/hooks/useFriends"
import { requestSubjectView } from "@/hooks/useHomeScreen"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { useUnifiedMemorySearch } from "@/hooks/useUnifiedMemorySearch"
import {
  type SearchCardAnswerStatus,
  useSearchCardAnswer,
} from "@/hooks/useSearchCardAnswer"
import { renderGenerativeCard } from "@/components/chat-message/GenerativeCardRuntime"
import {
  type InstantGroup,
  mergeInstantResultsIntoCard,
  provisionalInstantCard,
} from "@/components/v2/v2SearchCardMerge"
import {
  requestV2SearchClear,
  setV2SearchCardFlowActive,
  v2SearchAskRequest,
  v2SearchRestoreRequest,
} from "@/components/v2/v2SearchComposer"
import { getMemoryText } from "@/lib/memory-utils"

function memoryTitle(memory: Memory): string {
  const text = getMemoryText(memory)
  return (text.prompt || text.response).trim() || "Untitled memory"
}

/** Rows shown per result group. */
const RESULT_LIMIT = 12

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
          id: `person:${person.username}`,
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

  // One panel: Ditto's card with the instant hits folded in once it lands,
  // and the instant hits alone in a placeholder card until then.
  const panelCard = createMemo<string | null>(() => {
    const answered = dittoAnswer.card()
    if (answered) {
      return mergeInstantResultsIntoCard(answered, instantGroups()) ?? answered
    }
    const phase =
      dittoAnswer.status() === "working"
        ? "working"
        : dittoAnswer.status() === "error"
          ? "failed"
          : "idle"
    return provisionalInstantCard(query().trim(), instantGroups(), phase)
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
  onCleanup(() => setV2SearchCardFlowActive(false))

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
    dittoAnswer.clear()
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
          <p>Search across the parts of Ditto you can access.</p>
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
                    <strong>Start typing</strong>
                    <small>Instant matches appear as you go.</small>
                  </li>
                  <li>
                    <strong>
                      Press <kbd>Enter</kbd>
                    </strong>
                    <small>
                      Ditto reads your memories and answers the question behind
                      the query.
                    </small>
                  </li>
                </ul>
              </section>
            </Match>
            <Match when={normalizedQuery().length < 2}>
              <div class="v2-directory-state">
                Enter at least two characters.
              </div>
            </Match>
            <Match when={panelCard()}>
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
                      onStop={dittoAnswer.cancel}
                    />
                  </Show>
                  {/* Rendered here, not in a later Switch arm: the panel arm
                      matches whenever there are instant results, so an arm
                      below it never runs and the failure stayed invisible. */}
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
                </div>
              )}
            </Match>
            <Match when={dittoAnswer.status() === "error"}>
              <div class="v2-directory-state" role="alert">
                {dittoAnswer.error()}
              </div>
            </Match>
            <Match when={dittoAnswer.status() === "working"}>
              <div class="v2-search-panel is-thinking">
                <Show when={dittoAnswer.askedQuery()}>
                  <QueuedQuery
                    query={dittoAnswer.askedQuery()}
                    onNewSearch={startNewSearch}
                  />
                </Show>
                <DittoThinking
                  query={dittoAnswer.askedQuery()}
                  onStop={dittoAnswer.cancel}
                />
              </div>
            </Match>
            <Match when={isSearching()}>
              <div class="v2-directory-state" role="status">
                Searching…
              </div>
            </Match>
            <Match when={true}>
              <div class="v2-directory-state">No matching results.</div>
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
function DittoThinking(props: { query: string; onStop: () => void }) {
  return (
    <div class="v2-search-thinking" role="status" aria-live="polite">
      <span class="v2-search-thinking-scan" aria-hidden="true" />
      <span class="v2-search-thinking-copy">
        <strong>Ditto is digging through your memories</strong>
        <small>
          {props.query ? `Working on “${props.query}”` : "Working on it"}
        </small>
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
        New search
      </button>
      <span class="v2-search-queued-bubble">{props.query}</span>
    </div>
  )
}
