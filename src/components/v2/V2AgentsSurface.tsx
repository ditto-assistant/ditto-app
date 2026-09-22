import {
  createEffect,
  createMemo,
  createSignal,
  For,
  lazy,
  on,
  onCleanup,
  onMount,
  Show,
  Suspense,
} from "solid-js"
import { Key } from "@solid-primitives/keyed"
import { useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import type { ChatAgent } from "@/api/chatAgents"
import { SessionSchema } from "@/api/sessions"
import {
  isMainThread,
  synthesizeAgentMainThread,
} from "@/components/threads/agentFolders"
import { V2Icon } from "@/components/v2/V2Brand"
import { V2AgentIdentityIcon } from "@/components/v2/V2AgentIdentityIcon"
import { V2DirectorySearch } from "@/components/v2/V2DirectorySearch"
import { createV2ListMotion } from "./v2ListMotion"
import V2AgentConfiguration, { agentPurpose } from "./V2AgentConfiguration"
import "./V2StudioAgentDetails.css"
import V2NewAgentSheet from "@/components/v2/V2NewAgentSheet"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"
import {
  V2SettingsGroup,
  V2SettingsIntro,
  V2SettingsPage,
} from "@/components/v2/V2SettingsPrimitives"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { CHAT_AGENTS_QUERY_KEY, useChatAgents } from "@/hooks/useChatAgents"
import { ModalId, useModal } from "@/hooks/useModal"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { isCanonicalSpaceMainSession } from "@/lib/mainAgentIdentity"
import { type ChatAgentSort, compareChatAgents } from "@/lib/chatAgentDirectory"
import { resolveChatAgentPresentation } from "@/lib/chatAgentPresentation"
import { hasErrorStatus } from "@/types/errors"
import "./V2AgentsSurface.css"
import "./V2StudioDirectories.css"

const AgentIntegrations = lazy(
  () => import("@/components/modals/Settings/AgentIntegrationsTabContent")
)

const agentKindLabel = (agent: ChatAgent): string => {
  switch (agent.kind) {
    case "main":
      return "Main Ditto"
    case "chat":
      return "Ditto"
    case "inference_endpoint":
      return "Model endpoint"
    case "mcp":
      return "MCP agent"
    case "connector":
      return "Connected conversation"
    case "agent_account":
      return "Connected agent"
    default:
      return "Connected agent"
  }
}

/** The agent registry is the source of truth; threads are opened or edited from here. */
export default function V2AgentsSurface(props: { showTitle?: boolean }) {
  const t = useT()
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const agentsQuery = useChatAgents()
  const queryClient = useQueryClient()
  const threads = useThreads()
  const surfaces = useSurfaceCoordinator()
  const modal = useModal()
  const [selectedAgentId, setSelectedAgentId] = createSignal<
    string | null | undefined
  >(undefined)
  // eslint-disable-next-line no-unassigned-vars -- Solid assigns the DOM ref.
  let directoryList: HTMLDivElement | undefined
  onMount(() => onCleanup(createV2ListMotion(() => directoryList)))
  const [search, setSearch] = createSignal("")
  const [filter, setFilter] = createSignal<"all" | "mine" | "connected">("all")
  // eslint-disable-next-line no-unassigned-vars -- Solid assigns the DOM ref.
  let integrationPanel: HTMLDetailsElement | undefined
  const showIntegrations = () => {
    setIntegrationsOpen(true)
    if (integrationPanel) {
      integrationPanel.open = true
      integrationPanel.scrollIntoView?.({ block: "start", behavior: "smooth" })
      integrationPanel.querySelector("summary")?.focus({ preventScroll: true })
    }
  }
  const [sort, setSort] = createSignal<ChatAgentSort>("name")
  const [integrationsOpen, setIntegrationsOpen] = createSignal(false)
  const [newDittoOpen, setNewDittoOpen] = createSignal(false)
  let newDittoTrigger: HTMLButtonElement | undefined
  const closeNewDitto = () => {
    setNewDittoOpen(false)
    restoreFocusAfterModalClose(newDittoTrigger)
  }
  const [loadingEditor, setLoadingEditor] = createSignal<string | null>(null)
  let editorRequest: AbortController | undefined
  let openedEditorHere = false

  const scope = () => JSON.stringify([user()?.uid, activeKgID()])
  const [retained, setRetained] = createSignal<{
    scope: string
    agents: ChatAgent[]
  }>({ scope: "", agents: [] })
  const [cacheVersion, setCacheVersion] = createSignal(0)
  const unsubscribeCache = queryClient.getQueryCache().subscribe((event) => {
    if (event.query.queryKey[0] === CHAT_AGENTS_QUERY_KEY) {
      setCacheVersion((version) => version + 1)
    }
  })
  onCleanup(unsubscribeCache)
  createEffect(() => {
    const currentScope = scope()
    const uid = user()?.uid
    const kg = activeKgID()
    void cacheVersion()
    void agentsQuery.dataUpdatedAt
    void agentsQuery.isPending
    if (!uid || kg === undefined) {
      setRetained({ scope: currentScope, agents: [] })
      return
    }
    // Read the exact graph/account cache key, never a previous observer's data
    // while the query is re-keying. A reset retains rows only inside this scope.
    const key = [CHAT_AGENTS_QUERY_KEY, kg, uid]
    const error = queryClient.getQueryState(key)?.error
    const denied = hasErrorStatus(error, 401) || hasErrorStatus(error, 403)
    const cached = denied
      ? undefined
      : queryClient.getQueryData<{ agents: ChatAgent[] }>(key)
    setRetained((previous) => {
      if (denied) return { scope: currentScope, agents: [] }
      if (cached) return { scope: currentScope, agents: cached.agents }
      return previous.scope === currentScope
        ? previous
        : { scope: currentScope, agents: [] }
    })
  })
  // Scope filtering is synchronous even before the retention effect runs.
  const agents = createMemo(() =>
    retained().scope === scope() ? retained().agents : []
  )
  const activeAgents = createMemo(() =>
    agents().filter((agent) => agent.status === "active")
  )
  const filtered = createMemo(() => {
    const term = search().trim().toLowerCase()
    return activeAgents()
      .filter(
        (agent) =>
          filter() === "all" ||
          (filter() === "mine"
            ? agent.kind === "main" || agent.kind === "chat"
            : agent.kind !== "main" && agent.kind !== "chat")
      )
      .filter(
        (agent) =>
          !term ||
          [
            agent.name,
            agentPurpose(agent),
            agentKindLabel(agent),
            resolveChatAgentPresentation(agent).sourceLabel,
          ].some((value) => value.toLowerCase().includes(term))
      )
      .sort((left, right) => compareChatAgents(left, right, sort()))
  })
  const yourAgents = createMemo(() =>
    filtered().filter((agent) => agent.kind === "chat" || agent.kind === "main")
  )
  const connectedAgents = createMemo(() =>
    filtered().filter((agent) => agent.kind !== "chat" && agent.kind !== "main")
  )
  const connectedGroups = createMemo(() => {
    const groups = new Map<string, ChatAgent[]>()
    for (const agent of connectedAgents()) {
      const label = resolveChatAgentPresentation(agent).sourceLabel
      const rows = groups.get(label) ?? []
      rows.push(agent)
      groups.set(label, rows)
    }
    return [...groups]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([label, agents]) => ({ label, agents }))
  })
  const selectedAgent = createMemo(() =>
    selectedAgentId() === undefined
      ? filtered().find((agent) => agent.kind === "main")
      : filtered().find((agent) => agent.id === selectedAgentId())
  )
  const empty = () => activeAgents().length === 0

  const cancelEditorRequest = () => {
    editorRequest?.abort()
    editorRequest = undefined
    setLoadingEditor(null)
  }
  createEffect(
    on(
      scope,
      () => {
        cancelEditorRequest()
        setNewDittoOpen(false)
      },
      { defer: true }
    )
  )
  onCleanup(cancelEditorRequest)
  // Existing editor mutates the real main session. Refresh the registry after
  // it closes so edits/creation become visible without navigating away.
  createEffect(
    on(
      () => !!modal.getModalState(ModalId.newThread),
      (open, wasOpen) => {
        if (wasOpen && !open && openedEditorHere) {
          openedEditorHere = false
          void agentsQuery.refetch()
        }
      },
      { defer: true }
    )
  )

  const createAgent = () => {
    cancelEditorRequest()
    newDittoTrigger =
      document.activeElement instanceof HTMLButtonElement
        ? document.activeElement
        : undefined
    setNewDittoOpen(true)
  }
  const openAgent = (agent: ChatAgent) => {
    const session = synthesizeAgentMainThread(agent)
    threads.registerThreadMetadata(session, [agent])
    if (session.id === "main") surfaces.openMainAgent()
    else surfaces.openThread(session.id)
  }
  const editAgent = async (agent: ChatAgent) => {
    const principal = user()
    const kg = activeKgID()
    if (!principal || kg === undefined) return
    cancelEditorRequest()
    const request = new AbortController()
    editorRequest = request
    const requestedScope = scope()
    const threadId = agent.mainThreadId || agent.id
    setLoadingEditor(agent.id)
    try {
      const params = new URLSearchParams()
      if (kg) params.set("kg", kg)
      const suffix = params.size ? `?${params}` : ""
      // Sidebar stand-ins omit allowed_tools/thought_train_id. Always load the
      // complete session before opening the editor, or Save could erase them.
      const session = await fetchDittoAPIOrThrow(
        `/api/v3/users/${encodeURIComponent(principal.uid)}/sessions/${encodeURIComponent(threadId)}${suffix}`,
        SessionSchema,
        { signal: request.signal, user: principal }
      )
      if (
        request.signal.aborted ||
        requestedScope !== scope() ||
        editorRequest !== request
      )
        return
      const resolvedMainAlias =
        threadId === "main" &&
        agent.id === "main" &&
        isCanonicalSpaceMainSession(session, kg)
      if (
        (session.id !== threadId && !resolvedMainAlias) ||
        (kg &&
          threadId === `main:${kg}` &&
          !isCanonicalSpaceMainSession(session, kg)) ||
        !isMainThread(session) ||
        (session.agentId && session.agentId !== agent.id && !resolvedMainAlias)
      )
        throw new Error("The agent configuration could not be loaded")
      threads.registerThreadMetadata(session, [agent])
      const agentName = agent.name.trim()
      threads.setEditingSession(
        agentName ? { ...session, title: agentName } : session
      )
      openedEditorHere = true
      modal.createOpenHandler(ModalId.newThread, undefined, "agent")()
    } catch {
      if (!request.signal.aborted && requestedScope === scope()) {
        toast.error(
          t(msg("Could not load this agent’s configuration. Please try again."))
        )
      }
    } finally {
      if (editorRequest === request) {
        editorRequest = undefined
        setLoadingEditor(null)
      }
    }
  }

  const renderAgent = (agent: () => ChatAgent) => (
    <li
      class="v2-agent-directory-row"
      data-layout-key={agent().id}
      classList={{ "is-selected": selectedAgent()?.id === agent().id }}
    >
      <button
        type="button"
        class="v2-agent-directory-select"
        aria-label={t(msg("View {{name}} details"), { name: agent().name })}
        aria-pressed={selectedAgent()?.id === agent().id}
        onClick={() => setSelectedAgentId(agent().id)}
      >
        <span class="v2-agent-directory-avatar" aria-hidden="true">
          <V2AgentIdentityIcon agent={agent()} size={28} />
        </span>
        <div class="v2-agent-directory-copy">
          <strong>
            {agent().name.trim() || t(msg("Untitled agent"))}
            <Show when={agent().pinned}>
              <span class="v2-agent-directory-pin" title={t(msg("Pinned"))}>
                <V2Icon name="pin" aria-hidden="true" />
                <span class="sr-only">
                  <T>Pinned</T>
                </span>
              </span>
            </Show>
          </strong>
          <span>{agentPurpose(agent()) || agentKindLabel(agent())}</span>
          <small class="v2-agent-last-active">
            {agent().lastActivityAt
              ? t(msg("Active {{date}}"), {
                  date: new Date(agent().lastActivityAt!).toLocaleDateString(
                    undefined,
                    { month: "short", day: "numeric" }
                  ),
                })
              : t(msg("{{count}} conversations"), {
                  count: agent().threadCount,
                })}
          </small>
        </div>
        <V2Icon name="forward" aria-hidden="true" />
      </button>
      <div class="v2-agent-directory-actions">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => openAgent(agent())}
          aria-label={t(msg("Open conversations with {{name}}"), {
            name: agent().name,
          })}
          title={t(msg("Open conversations with {{name}}"), {
            name: agent().name,
          })}
        >
          <V2Icon name="chats" aria-hidden="true" />
          <span class="v2-agent-directory-action-label">
            <T>Open chat</T>
          </span>
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={loadingEditor() === agent().id}
          onClick={() => void editAgent(agent())}
          aria-label={t(msg("Configure {{name}}"), { name: agent().name })}
          title={t(msg("Configure {{name}}"), { name: agent().name })}
        >
          <V2Icon name="sliders" aria-hidden="true" />
          <span class="v2-agent-directory-action-label">
            {loadingEditor() === agent().id
              ? t(msg("Loading…"))
              : t(msg("Configure"))}
          </span>
        </Button>
      </div>
    </li>
  )

  return (
    <V2SettingsPage class="v2-agent-directory">
      <Show when={newDittoOpen()}>
        <V2NewAgentSheet
          onClose={closeNewDitto}
          onCreated={() => void agentsQuery.refetch()}
        />
      </Show>
      <V2SettingsIntro
        headingLevel={1}
        title={props.showTitle === false ? undefined : <T>Agents</T>}
        class="v2-directory-intro"
        action={
          <div class="v2-agent-heading-actions">
            <Button variant="outline" onClick={showIntegrations}>
              <V2Icon name="connections-settings" aria-hidden="true" />
              <T>Connect an agent</T>
            </Button>
            <Button onClick={createAgent}>
              <V2Icon name="plus" aria-hidden="true" />
              <T>New Ditto</T>
            </Button>
          </div>
        }
      />
      <div
        class="v2-agent-filter-tabs"
        role="group"
        aria-label={t(msg("Agent filters"))}
      >
        <For
          each={[
            { id: "all" as const, label: t(msg("All")) },
            { id: "mine" as const, label: t(msg("My assistants")) },
            { id: "connected" as const, label: t(msg("Connected agents")) },
          ]}
        >
          {(item) => (
            <button
              type="button"
              aria-pressed={filter() === item.id}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
            </button>
          )}
        </For>
      </div>
      <div class="v2-agent-directory-toolbar">
        <V2DirectorySearch
          value={search()}
          onInput={setSearch}
          placeholder={t(msg("Find an agent"))}
        />
        <DropdownMenu>
          <DropdownMenuTrigger
            class="v2-agent-directory-sort"
            aria-label={t(msg("Sort agents"))}
          >
            <span class="v2-agent-directory-sort-label">
              {sort() === "recent"
                ? t(msg("Recently active"))
                : sort() === "conversations"
                  ? t(msg("Most conversations"))
                  : t(msg("Name A–Z"))}
            </span>
            <span class="v2-agent-directory-sort-compact">
              {sort() === "name"
                ? t(msg("A–Z"))
                : sort() === "recent"
                  ? t(msg("Recent"))
                  : t(msg("Chats"))}
            </span>
            <V2Icon name="down" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            class="v2-floating-menu v2-portal-scope"
            align="end"
          >
            <DropdownMenuRadioGroup
              value={sort()}
              onChange={(value) => setSort(value as ChatAgentSort)}
            >
              <DropdownMenuRadioItem value="name" closeOnSelect>
                <T>Name A–Z</T>
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="recent" closeOnSelect>
                <T>Recently active</T>
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="conversations" closeOnSelect>
                <T>Most conversations</T>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <Show when={agentsQuery.isPending && empty()}>
        <div class="v2-agent-directory-state" role="status">
          <T>Loading your agents…</T>
        </div>
      </Show>
      <Show when={agentsQuery.isError && empty()}>
        <div class="v2-agent-directory-state" role="alert">
          <p>
            <T>Agents could not be loaded.</T>
          </p>
          <Button variant="outline" onClick={() => void agentsQuery.refetch()}>
            <T>Try again</T>
          </Button>
        </div>
      </Show>
      <Show when={!agentsQuery.isPending && !agentsQuery.isError && empty()}>
        <div class="v2-agent-directory-state">
          <V2Icon name="agents-settings" aria-hidden="true" />
          <h3>
            <T>Create your first Ditto</T>
          </h3>
          <p>
            <T>
              Start with a name, then choose its tools and add the context it
              should know.
            </T>
          </p>
          <Button onClick={createAgent}>
            <T>Create Ditto</T>
          </Button>
        </div>
      </Show>
      <Show when={!empty() && filtered().length === 0}>
        <p class="v2-agent-directory-state" role="status">
          <T>No agents match your search.</T>
        </p>
      </Show>
      <div
        class="v2-studio-agent-columns"
        classList={{ "has-selection": !!selectedAgent() }}
      >
        <div class="v2-studio-agent-list" ref={directoryList}>
          <Show when={yourAgents().length > 0}>
            <V2SettingsGroup title={<T>Your Dittos</T>}>
              <ul class="v2-agent-directory-list">
                <Key each={yourAgents()} by="id">
                  {renderAgent}
                </Key>
              </ul>
            </V2SettingsGroup>
          </Show>
          <Show when={connectedAgents().length > 0}>
            <V2SettingsGroup title={<T>Connected agents</T>}>
              <Key each={connectedGroups()} by="label">
                {(group) => (
                  <div class="v2-agent-directory-source">
                    <h4>
                      <span>{group().label}</span>
                      <span class="v2-agent-directory-count">
                        {group().agents.length}
                      </span>
                    </h4>
                    <ul
                      class="v2-agent-directory-list"
                      aria-label={group().label}
                    >
                      <Key each={group().agents} by="id">
                        {renderAgent}
                      </Key>
                    </ul>
                  </div>
                )}
              </Key>
            </V2SettingsGroup>
          </Show>
        </div>
        <Show when={!empty()}>
          <aside
            class="v2-studio-agent-detail"
            aria-label={t(msg("Agent details"))}
          >
            <Show
              when={selectedAgent()}
              fallback={
                <div class="v2-studio-agent-detail-empty">
                  <V2Icon name="agents-settings" aria-hidden="true" />
                  <h2>
                    <T>Select an agent</T>
                  </h2>
                  <p>
                    <T>View its conversations and connected tools.</T>
                  </p>
                </div>
              }
            >
              {(agent) => (
                <>
                  <div class="v2-studio-agent-detail-top">
                    <span class="v2-agent-directory-avatar">
                      <V2AgentIdentityIcon agent={agent()} size={32} />
                    </span>
                    <button
                      type="button"
                      class="v2-icon-action"
                      aria-label={t(msg("Close agent details"))}
                      onClick={() => setSelectedAgentId(null)}
                    >
                      <V2Icon name="close" />
                    </button>
                  </div>
                  <h2>{agent().name.trim() || t(msg("Untitled agent"))}</h2>
                  <p class="v2-studio-agent-detail-kind">
                    {agentKindLabel(agent())}
                  </p>
                  <V2AgentConfiguration
                    agent={agent()}
                    onEdit={() => void editAgent(agent())}
                  >
                    <Button
                      class="v2-studio-agent-open"
                      onClick={() => openAgent(agent())}
                    >
                      <V2Icon name="chats" aria-hidden="true" />
                      <T>Open conversations</T>
                      <V2Icon name="forward" aria-hidden="true" />
                    </Button>
                  </V2AgentConfiguration>
                  <dl class="v2-studio-agent-facts">
                    <div>
                      <dt>
                        <T>Conversations</T>
                      </dt>
                      <dd>{agent().threadCount}</dd>
                    </div>
                    <Show when={agent().lastActivityAt}>
                      {(date) => (
                        <div>
                          <dt>
                            <T>Last active</T>
                          </dt>
                          <dd>
                            {new Date(date()).toLocaleDateString(undefined, {
                              month: "short",
                              day: "numeric",
                            })}
                          </dd>
                        </div>
                      )}
                    </Show>
                  </dl>
                  <Show when={agent().connections.length > 0}>
                    <section class="v2-studio-agent-connections">
                      <h3>
                        <T>Connections</T>
                      </h3>
                      <For each={agent().connections}>
                        {(connection) => (
                          <div>
                            <V2AgentIdentityIcon
                              agent={{
                                ...agent(),
                                kind: connection.kind,
                                metadata: connection.metadata ?? {},
                                connections: [connection],
                              }}
                              size={18}
                            />
                            <span>{connection.name || connection.kind}</span>
                          </div>
                        )}
                      </For>
                    </section>
                  </Show>
                  <Button
                    variant="outline"
                    class="v2-studio-agent-configure"
                    disabled={loadingEditor() === agent().id}
                    onClick={() => void editAgent(agent())}
                  >
                    <V2Icon name="sliders" aria-hidden="true" />
                    {loadingEditor() === agent().id
                      ? t(msg("Loading…"))
                      : t(msg("Edit agent"))}
                  </Button>
                </>
              )}
            </Show>
          </aside>
        </Show>
      </div>
      <details
        class="v2-agent-integrations-disclosure"
        ref={integrationPanel}
        onToggle={(event) => setIntegrationsOpen(event.currentTarget.open)}
      >
        <summary>
          <V2Icon name="connections-settings" aria-hidden="true" />
          <span>
            <strong>
              <T>Agent integrations</T>
            </strong>
            <small>
              <T>Connect external agents and manage their access to Ditto.</T>
            </small>
          </span>
          <V2Icon name="down" aria-hidden="true" />
        </summary>
        <Show when={integrationsOpen()}>
          <Suspense
            fallback={
              <div class="v2-agent-directory-state" role="status">
                <T>Loading integrations…</T>
              </div>
            }
          >
            <AgentIntegrations />
          </Suspense>
        </Show>
      </details>
    </V2SettingsPage>
  )
}
