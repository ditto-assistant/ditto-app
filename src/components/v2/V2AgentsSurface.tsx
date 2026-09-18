import {
  createEffect,
  createMemo,
  createSignal,
  lazy,
  on,
  onCleanup,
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
import { V2Glyph, V2Icon } from "@/components/v2/V2Brand"
import {
  V2SettingsGroup,
  V2SettingsIntro,
  V2SettingsPage,
} from "@/components/v2/V2SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { CHAT_AGENTS_QUERY_KEY, useChatAgents } from "@/hooks/useChatAgents"
import { ModalId, useModal } from "@/hooks/useModal"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { isCanonicalSpaceMainSession } from "@/lib/mainAgentIdentity"
import { hasErrorStatus } from "@/types/errors"
import "./V2AgentsSurface.css"

const AgentIntegrations = lazy(
  () => import("@/components/modals/Settings/AgentIntegrationsTabContent")
)

const agentKindLabel = (agent: ChatAgent): string => {
  switch (agent.kind) {
    case "main":
      return "Main Ditto"
    case "chat":
      return "Agent"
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
export default function V2AgentsSurface() {
  const t = useT()
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const agentsQuery = useChatAgents()
  const queryClient = useQueryClient()
  const threads = useThreads()
  const surfaces = useSurfaceCoordinator()
  const modal = useModal()
  const [search, setSearch] = createSignal("")
  const [integrationsOpen, setIntegrationsOpen] = createSignal(false)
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
  const filtered = createMemo(() => {
    const term = search().trim().toLowerCase()
    return agents().filter(
      (agent) =>
        agent.status === "active" &&
        (!term || agent.name.toLowerCase().includes(term))
    )
  })
  const yourAgents = createMemo(() =>
    filtered().filter((agent) => agent.kind === "chat" || agent.kind === "main")
  )
  const connectedAgents = createMemo(() =>
    filtered().filter((agent) => agent.kind !== "chat" && agent.kind !== "main")
  )
  const empty = () => agents().length === 0

  const cancelEditorRequest = () => {
    editorRequest?.abort()
    editorRequest = undefined
    setLoadingEditor(null)
  }
  createEffect(on(scope, cancelEditorRequest, { defer: true }))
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
    threads.setEditingSession(null)
    openedEditorHere = true
    modal.createOpenHandler(ModalId.newThread)()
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
      modal.createOpenHandler(ModalId.newThread)()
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
    <li class="v2-agent-directory-row">
      <span class="v2-agent-directory-avatar" aria-hidden="true">
        <Show
          when={agent().kind === "main" || agent().kind === "chat"}
          fallback={<V2Icon name="plug" />}
        >
          <V2Glyph size={30} />
        </Show>
      </span>
      <div class="v2-agent-directory-copy">
        <strong>{agent().name.trim() || t(msg("Untitled agent"))}</strong>
        <span>
          {agentKindLabel(agent())} ·{" "}
          {agent().threadCount === 1
            ? t(msg("1 conversation"))
            : t(msg("{{count}} conversations"), { count: agent().threadCount })}
        </span>
      </div>
      <div class="v2-agent-directory-actions">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => openAgent(agent())}
          aria-label={t(msg("Open conversations with {{name}}"), {
            name: agent().name,
          })}
        >
          <V2Icon name="chats" aria-hidden="true" />
          <T>Chats</T>
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={loadingEditor() === agent().id}
          onClick={() => void editAgent(agent())}
          aria-label={t(msg("Configure {{name}}"), { name: agent().name })}
        >
          <V2Icon name="sliders" aria-hidden="true" />
          {loadingEditor() === agent().id
            ? t(msg("Loading…"))
            : t(msg("Configure"))}
        </Button>
      </div>
    </li>
  )

  return (
    <V2SettingsPage class="v2-agent-directory">
      <V2SettingsIntro
        title={<T>Agents</T>}
        description={
          <T>
            Give each agent its own context and tools. Continue its
            conversations in Chats.
          </T>
        }
        action={
          <Button onClick={createAgent}>
            <V2Icon name="plus" aria-hidden="true" />
            <T>New agent</T>
          </Button>
        }
      />
      <label class="v2-agent-directory-search">
        <V2Icon name="search" aria-hidden="true" />
        <input
          type="search"
          value={search()}
          onInput={(event) => setSearch(event.currentTarget.value)}
          placeholder={t(msg("Find an agent"))}
          aria-label={t(msg("Find an agent"))}
        />
      </label>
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
            <T>Create your first agent</T>
          </h3>
          <p>
            <T>
              Start with a name, then choose its tools and add the context it
              should know.
            </T>
          </p>
          <Button onClick={createAgent}>
            <T>Create agent</T>
          </Button>
        </div>
      </Show>
      <Show when={!empty() && filtered().length === 0}>
        <p class="v2-agent-directory-state" role="status">
          <T>No agents match your search.</T>
        </p>
      </Show>
      <Show when={yourAgents().length > 0}>
        <V2SettingsGroup title={<T>Your agents</T>}>
          <ul class="v2-agent-directory-list">
            <Key each={yourAgents()} by="id">
              {renderAgent}
            </Key>
          </ul>
        </V2SettingsGroup>
      </Show>
      <Show when={connectedAgents().length > 0}>
        <V2SettingsGroup
          title={<T>Connected agents</T>}
          description={
            <T>Agents used by your connected services and coding tools.</T>
          }
        >
          <ul class="v2-agent-directory-list">
            <Key each={connectedAgents()} by="id">
              {renderAgent}
            </Key>
          </ul>
        </V2SettingsGroup>
      </Show>
      <details
        class="v2-agent-integrations-disclosure"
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
