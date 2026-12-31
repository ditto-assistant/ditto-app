import {
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { synthesizeAgentMainThread } from "@/components/threads/agentFolders"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
import { notifyError } from "@/lib/errors"
import {
  activeGraphIsStudent,
  beginStudentThreadSelection,
  ensureStudentPrivateThread,
  findStudentPrivateSessionForAgent,
  invalidateStudentPrivateThreadQueries,
  tryUseQueryClient,
} from "@/lib/studentPrivateThread"
import { agentDisplayLabels } from "@/lib/agentDisplayLabels"
import { mainAgentVisibleName } from "@/lib/mainAgentIdentity"
import AgentAvatar from "./AgentAvatar"
import { BrandIcon } from "./Brand"
import { normalizeChatSidebarProvider } from "@/lib/chatSidebarProviders"
import {
  APP_LABELS,
  followAppHistory,
  isOtherAppsContainer,
  MESSAGING_APPS,
  setSidebarDrill,
  sidebarAppDisplayName,
  sidebarAppLogoKey,
  useAgentPaneDirectory,
} from "./agentPane"
import { useShellNavigation } from "./ShellNavigationContext"
import { isComposingKey } from "@/lib/isComposingKey"

export type MobileHomeSearchFilter = "all" | "unread" | "agents" | "apps"

interface AgentResult {
  kind: "agent"
  key: string
  agent: ChatAgent
  name: string
  detail: string
  unread: number
}
interface AppResult {
  kind: "app"
  key: string
  provider: string
  appAgent?: ChatAgent
  threadId?: string
  name: string
  detail: string
  unread: number
}
export type MobileHomeSearchResult = AgentResult | AppResult

/**
 * Filters the home list for the search sheet. Pure so the chips and the
 * matching can be tested without a directory: a term matches a name or the
 * newest message, and "Unread" keeps only rows with something new.
 */
export function filterMobileHomeResults(
  rows: readonly MobileHomeSearchResult[],
  query: string,
  filter: MobileHomeSearchFilter
): MobileHomeSearchResult[] {
  const term = query.trim().toLocaleLowerCase()
  return rows.filter((row) => {
    if (filter === "agents" && row.kind !== "agent") return false
    if (filter === "apps" && row.kind !== "app") return false
    if (filter === "unread" && row.unread <= 0) return false
    if (!term) return row.kind !== "app" || !row.threadId || filter === "unread"
    return (
      row.name.toLocaleLowerCase().includes(term) ||
      row.detail.toLocaleLowerCase().includes(term)
    )
  })
}

/**
 * The phone home's search (DITTO mobile home, option A): a sheet over the
 * agents list with filter chips (All, Unread, Agents, Apps) that narrows the
 * list as you type, and a way into the full search for chats, files and
 * memories with the same term.
 */
export default function MobileHomeSearch(props: {
  onClose: () => void
  onNavigate?: () => void
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const threads = useThreads()
  const navigation = useShellNavigation()
  const activeGraph = useActiveGraphState()
  const queryClient = tryUseQueryClient()
  const pane = useAgentPaneDirectory()
  const { directory } = pane
  const [query, setQuery] = createSignal("")
  const [filter, setFilter] = createSignal<MobileHomeSearchFilter>("all")
  let sheetRef: HTMLDivElement | undefined
  let inputRef: HTMLInputElement | undefined

  let requesting = false
  const requestDirectory = async (event: MouseEvent, nextPage: boolean) => {
    if (requesting || directory.isFetching()) return
    if (nextPage && !directory.hasNextPage()) return
    const keyboard =
      event.detail === 0 && document.activeElement === event.currentTarget
    // A second activation can arrive before the query publishes its busy state.
    requesting = true
    try {
      if (nextPage) await directory.fetchNextPage()
      else await directory.retry()
    } finally {
      requesting = false
      if (keyboard) scheduleRestoreFocusIfDropped(() => inputRef)
    }
  }

  onSettled(() => {
    if (!sheetRef) return
    return activateModalFocusTrap({
      modalElement: sheetRef,
      initialFocusTarget: inputRef ?? sheetRef,
      onClose: props.onClose,
    })
  })

  const rows = createMemo<MobileHomeSearchResult[]>(() => {
    const others = pane.others()
    // Match the student sidebar before applying any search or chip filters.
    const main =
      !activeGraphIsStudent(activeGraph()) || others.length === 0
        ? pane.primary()
        : undefined
    const visible = [main, ...others].filter(
      (agent): agent is ChatAgent => !!agent
    )
    const labels = agentDisplayLabels(visible, (agent) =>
      agent.kind === "main"
        ? mainAgentVisibleName(agent.name, t(msg("Ditto")))
        : agent.name
    )
    const agents: AgentResult[] = visible.map((agent) => ({
      kind: "agent",
      key: `agent:${agent.id}`,
      agent,
      name: labels.get(agent.id)!,
      detail: agent.lastMessage?.text.trim() ?? "",
      unread: agent.unreadMessages ?? 0,
    }))
    const apps: AppResult[] = pane.apps().map((app) => ({
      kind: "app",
      key: `app:${app.provider}`,
      provider: app.provider,
      name: APP_LABELS[app.provider] ?? app.provider,
      detail: "",
      unread: app.unread ?? 0,
    }))
    const clients = pane.aiApps()
    const byId = new Map(clients.map((a) => [a.id, a]))
    for (const appAgent of clients) {
      apps.push({
        kind: "app",
        appAgent,
        key: "client:" + appAgent.id,
        provider: sidebarAppLogoKey(appAgent),
        name: isOtherAppsContainer(appAgent)
          ? t(msg("Other apps"))
          : sidebarAppDisplayName(appAgent) || appAgent.name,
        detail: appAgent.lastMessage?.text ?? "",
        unread: appAgent.unreadMessages ?? 0,
      })
    }
    // Match individual loaded conversations too. Full search below still
    // covers older messages outside the current session pages.
    for (const session of threads.sessions()) {
      if (
        session.status === "deleted" ||
        session.status === "archived" ||
        !session.title
      )
        continue
      const client = byId.get(session.agentId ?? "")
      const provider = client
        ? sidebarAppLogoKey(client)
        : normalizeChatSidebarProvider(session.metadata?.provider)
      if (!client && !MESSAGING_APPS.has(provider)) continue
      apps.push({
        kind: "app",
        key: "thread:" + session.id,
        threadId: session.id,
        provider,
        name: session.title,
        detail: client
          ? sidebarAppDisplayName(client) || client.name
          : (APP_LABELS[provider] ?? provider),
        unread: session.unreadMessages ?? Number(!!session.unread),
      })
    }
    return [...agents, ...apps]
  })
  const results = createMemo(() =>
    filterMobileHomeResults(rows(), query(), filter())
  )
  const unreadTotal = createMemo(
    () => filterMobileHomeResults(rows(), "", "unread").length
  )

  // Keep the current chat and search sheet until the private conversation is
  // ready. Sidebar selections and dismissal supersede a pending search result.
  let finishSelection: (() => void) | undefined
  onCleanup(() => finishSelection?.())

  const openStudentChat = async (agent: ChatAgent, kgID: string) => {
    const thread = threads.activeThreadId()
    const surface = mainSurface()
    const selection = beginStudentThreadSelection(kgID, thread)
    finishSelection = selection.finish
    try {
      let session = findStudentPrivateSessionForAgent(
        agent.id,
        threads.sessions(),
        kgID
      )
      if (!session) {
        const result = await ensureStudentPrivateThread(kgID, agent.id)
        if (
          !selection.isCurrent() ||
          !activeGraphIsStudent(activeGraph()) ||
          activeGraph().kgID !== kgID
        )
          return
        if (!result.ok) {
          notifyError(result.err, t, {
            operation: t(msg("Couldn't open this chat")),
            where: "Sidebar",
          })
          return
        }
        // Navigation cancels a late switch, not feedback on the current request.
        if (mainSurface() !== surface || threads.activeThreadId() !== thread)
          return
        session = result.ok
        invalidateStudentPrivateThreadQueries(queryClient, agent.id)
      }
      threads.registerThreadMetadata(session, [agent])
      surfaces.openThread(session.id)
      props.onClose()
      props.onNavigate?.()
    } finally {
      selection.finish()
    }
  }

  const open = (row: MobileHomeSearchResult, event: MouseEvent): void => {
    finishSelection?.()
    if (row.kind === "app") {
      if (row.threadId) {
        surfaces.openThread(row.threadId)
        props.onClose()
        props.onNavigate?.()
        return
      }
      // The app's chat list replaces the agents list on home; open it at its
      // header, not at the offset home was scrolled to (as ChatAppsSection).
      const scroller = document.querySelector<HTMLElement>(
        ".studio-sidebar.is-mobile-home .studio-sidebar-scroll"
      )
      if (scroller) scroller.scrollTop = 0
      followAppHistory(event, row.appAgent ?? row.provider)
      setSidebarDrill(
        row.appAgent
          ? { kind: "agent", agent: row.appAgent, appOrigin: "search" }
          : { kind: "app", provider: row.provider, fromSearch: true }
      )
      props.onClose()
      return
    }
    const agent = row.agent
    const graph = activeGraph()
    if (activeGraphIsStudent(graph) && graph.kgID) {
      void openStudentChat(agent, graph.kgID)
      return
    }
    if (agent.kind === "main") surfaces.openMainAgent()
    else {
      threads.registerThreadMetadata(synthesizeAgentMainThread(agent), [agent])
      surfaces.openThread(agent.mainThreadId || agent.id)
    }
    props.onClose()
    props.onNavigate?.()
  }

  const searchEverything = (): void => {
    const term = query()
    props.onClose()
    navigation.openQuickSearch(term)
  }

  const chips: { id: MobileHomeSearchFilter; label: string }[] = [
    { id: "all", label: msg("All") },
    { id: "unread", label: msg("Unread") },
    { id: "agents", label: msg("Agents") },
    { id: "apps", label: msg("Apps") },
  ]

  return (
    <div class="mobile-home-search" data-testid="mobile-home-search">
      <div
        ref={(element) => {
          sheetRef = element
        }}
        class="mobile-home-search__sheet"
        role="dialog"
        aria-modal="true"
        aria-label={t(msg("Search agents and chats"))}
        data-modal-root="true"
        data-modal-z-index="130"
        tabindex="-1"
      >
        <div class="mobile-home-search__field-row">
          <label class="mobile-home-search__field">
            <BrandIcon name="search" aria-hidden="true" />
            <input
              ref={(element) => {
                inputRef = element
              }}
              type="search"
              enterkeyhint="search"
              autocomplete="off"
              placeholder={t(msg("Search agents and chats"))}
              aria-label={t(msg("Search agents and chats"))}
              value={query()}
              onInput={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (
                  event.key !== "Enter" ||
                  event.repeat ||
                  isComposingKey(event) ||
                  event.altKey ||
                  event.ctrlKey ||
                  event.metaKey ||
                  event.shiftKey
                )
                  return
                if (query().trim()) searchEverything()
              }}
            />
          </label>
          <button
            type="button"
            class="mobile-home-search__cancel"
            onClick={props.onClose}
          >
            <T>Cancel</T>
          </button>
        </div>
        <div
          class="mobile-home-search__chips"
          role="group"
          aria-label={t(msg("Show"))}
        >
          <For each={chips}>
            {(chip) => (
              <button
                type="button"
                class="mobile-home-search__chip"
                aria-pressed={filter() === chip.id ? "true" : "false"}
                onClick={() => setFilter(chip.id)}
              >
                {t(chip.label)}
                <Show when={chip.id === "unread" && unreadTotal() > 0}>
                  <span class="mobile-home-search__chip-count">
                    {unreadTotal()}
                  </span>
                </Show>
              </button>
            )}
          </For>
        </div>
        <ul class="mobile-home-search__results" aria-label={t(msg("Results"))}>
          <For each={results()} keyed={(row) => row.key}>
            {(row) => (
              <li>
                <button
                  type="button"
                  class="mobile-home-search__row"
                  onClick={(event) => open(row(), event)}
                >
                  <Show
                    when={
                      row().kind === "agent" ? (row() as AgentResult) : null
                    }
                    fallback={
                      <span class="mobile-home-search__logo">
                        <ConnectorLogo
                          provider={(row() as AppResult).provider}
                          decorative
                          size={24}
                        />
                      </span>
                    }
                  >
                    {(agentRow) => (
                      <AgentAvatar listed agent={agentRow().agent} size={40} />
                    )}
                  </Show>
                  <span class="mobile-home-search__copy">
                    <span class="mobile-home-search__name">{row().name}</span>
                    <Show when={row().detail}>
                      <span class="mobile-home-search__detail">
                        {row().detail}
                      </span>
                    </Show>
                  </span>
                  <Show when={row().unread > 0}>
                    {" "}
                    <span
                      class="bot-row__count"
                      role="img"
                      aria-label={
                        row().unread === 1
                          ? t(msg("1 unread message"))
                          : t(msg("{{count}} unread messages"), {
                              count: row().unread,
                            })
                      }
                    >
                      {row().unread > 99 ? "99+" : row().unread}
                    </span>
                  </Show>
                </button>
              </li>
            )}
          </For>
        </ul>
        <Switch>
          <Match when={directory.isError()}>
            <div class="mobile-home-search__empty" role="status">
              <T>Couldn’t load your agents.</T>{" "}
              <button
                type="button"
                class="min-h-11 min-w-11 px-2 underline"
                onClick={(event) => void requestDirectory(event, false)}
              >
                <T>Try again</T>
              </button>
            </div>
          </Match>
          <Match
            when={
              directory.hasNextPage() &&
              !directory.isFetching() &&
              !directory.isPending()
            }
          >
            <button
              type="button"
              class="min-h-11 px-2 underline"
              onClick={(event) => void requestDirectory(event, true)}
            >
              <T>Load more agents</T>
            </button>
          </Match>
          <Match when={results().length === 0}>
            <p class="mobile-home-search__empty" role="status">
              <Switch fallback={<T>No agents or apps match.</T>}>
                <Match when={directory.isPending() || directory.isFetching()}>
                  <T>Loading agents…</T>
                </Match>
                <Match when={filter() === "unread" && !query().trim()}>
                  <T>You're all caught up.</T>
                </Match>
              </Switch>
            </p>
          </Match>
        </Switch>
        <Show when={query().trim()}>
          <button
            type="button"
            class="mobile-home-search__everything"
            onClick={searchEverything}
          >
            <BrandIcon name="search" aria-hidden="true" />
            <span>
              {t(msg("Search chats, files and memories for “{{query}}”"), {
                query: query().trim(),
              })}
            </span>
          </button>
        </Show>
      </div>
    </div>
  )
}
