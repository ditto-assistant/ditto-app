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
import { useSearchCardAnswer } from "@/hooks/useSearchCardAnswer"
import { renderGenerativeCard } from "@/components/chat-message/GenerativeCardRuntime"
import {
  type InstantGroup,
  mergeInstantResultsIntoCard,
  provisionalInstantCard,
} from "@/components/v2/v2SearchCardMerge"
import {
  setV2SearchCardFlowActive,
  v2SearchAskRequest,
} from "@/components/v2/v2SearchComposer"
import { getMemoryText } from "@/lib/memory-utils"

function memoryTitle(memory: Memory): string {
  const text = getMemoryText(memory)
  return (text.prompt || text.response).trim() || "Untitled memory"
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

  // The artifact filter below runs client-side over whatever pages are already
  // in cache, so any unfetched page is invisible to it: a user with more than
  // one page of files was told "no results" for anything older than page one.
  // Walk the rest of the pages while a search is active. Reads here are in an
  // effect, so they never suspend.
  createEffect(() => {
    if (normalizedQuery().length < 2) return
    if (!artifactsQuery.hasNextPage) return
    if (artifactsQuery.isFetching || artifactsQuery.isFetchingNextPage) return
    void artifactsQuery.fetchNextPage()
  })

  createEffect(() => {
    const value = query().trim()
    clearTimeout(memorySearchTimer)
    dittoAnswer.clear()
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
      .slice(0, 12)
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

  // While a turn runs or an answer card is up, the composer hides and the
  // cards are the conversation. Status drives it rather than askedQuery so a
  // stopped or failed turn hands the composer back for a retry.
  createEffect(() => {
    const status = dittoAnswer.status()
    setV2SearchCardFlowActive(status === "working" || status === "ready")
  })
  onCleanup(() => setV2SearchCardFlowActive(false))

  // The composer is this surface's input, and it lives in ChatFeed's chrome
  // rather than here, so its submit arrives as a bumped counter.
  createEffect(
    on(
      v2SearchAskRequest,
      (count) => {
        if (count === 0) return
        askDitto()
      },
      { defer: true }
    )
  )

  const startNewSearch = (): void => {
    dittoAnswer.clear()
    surfaces.setSearchQuery("")
  }

  const askDitto = (): void => {
    const value = query().trim()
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
