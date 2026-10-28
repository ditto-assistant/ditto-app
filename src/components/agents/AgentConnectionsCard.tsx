import { KeyRound, Link2, Pencil, Trash2 } from "lucide-solid"
import {
  type Component,
  createEffect,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import type { ChatAgent } from "@/api/chatAgents"
import type { MCPAPIKeyListItem } from "@/api/mcpKeys"
import type { OAuthGrant } from "@/api/oauth"
import {
  AgentPicker,
  MAIN_AGENT_ID,
  NEW_AGENT_ID,
} from "@/components/agents/AgentConnectionForm"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  useChatAgents,
  useCreateChatAgent,
  useOAuthGrants,
  useRevokeOAuthGrant,
  useUpdateOAuthGrant,
} from "@/hooks/useChatAgents"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  getMCPKeyDisplayName,
  useMCPKeysList,
  useRevokeMCPKey,
} from "@/hooks/useMCPKeys"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { isPartnerGuideScope } from "@/lib/partnerOAuth"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { hasErrorStatus } from "@/types/errors"

function retainedRows<T, D>(
  query: { isSuccess: boolean; data?: D; error?: unknown },
  select: (data: D) => readonly T[],
  key: keyof T & string
) {
  const { user } = useAuth()
  const [items, setItems] = createStore<T[]>([])
  let retainedUserID = user()?.uid
  createEffect(() => {
    const userID = user()?.uid
    if (retainedUserID !== userID || !userID) {
      retainedUserID = userID
      setItems(reconcile([], { key }))
    }
  })
  createEffect(() => {
    if (hasErrorStatus(query.error, 401) || hasErrorStatus(query.error, 403))
      setItems(reconcile([], { key }))
    else if (query.isSuccess && query.data !== undefined)
      setItems(reconcile([...select(query.data)], { key }))
  })
  return items
}

/** One row of the connections list, whichever credential backs it. */
interface ConnectionRow {
  id: string
  kind: "mcp_api_key" | "mcp_oauth"
  name: string
  agentId: string | null
  // Query-cache hydration can restore Zod-coerced Dates as ISO strings.
  createdAt: Date | string
  lastUsedAt: Date | string | null
  expiresAt: Date | string | null
  /** Rename / re-attach is only wired for OAuth grants today. */
  editable: boolean
  key?: MCPAPIKeyListItem
  grant?: OAuthGrant
}

function validDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function formatDate(
  d: Date | string | null | undefined,
  never: string
): string {
  const date = validDate(d)
  if (!date) return never
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  })
}

function lastActivityTime(row: ConnectionRow): number {
  return (
    validDate(row.lastUsedAt)?.getTime() ??
    validDate(row.createdAt)?.getTime() ??
    0
  )
}

export function agentLabelFor(
  agentId: string | null,
  agents: ChatAgent[] | undefined,
  labels: { main: string; legacy: string; untitled: string }
): string {
  if (!agentId) return labels.legacy
  if (agentId === MAIN_AGENT_ID) return labels.main
  const agent = agents?.find((a) => a.id === agentId)
  return agent?.name?.trim() || labels.untitled
}

/**
 * Every external MCP connection the user has — API keys and OAuth grants —
 * with the agent each one writes into. OAuth grants can be renamed, moved to
 * another agent, or revoked here; keys are revoked here and re-attached from
 * the MCP tab's create form.
 */
export interface AgentConnectionsCardProps {
  /** Exact binding only; never infer a connection from its display name. */
  agentId?: string
  destinationsOnly?: boolean
  onOpenSetup?: () => void
}

const AgentConnectionsCard: Component<AgentConnectionsCardProps> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const keysQuery = useMCPKeysList()
  const grantsQuery = useOAuthGrants()
  const agentsQuery = useChatAgents()
  const revokeKey = useRevokeMCPKey()
  const revokeGrant = useRevokeOAuthGrant()
  const updateGrant = useUpdateOAuthGrant()
  const createAgent = useCreateChatAgent()
  const { showConfirmationDialog } = useConfirmationDialog()

  const retainedKeys = retainedRows(keysQuery, (data) => data.keys, "id")
  const retainedGrants = retainedRows(grantsQuery, (data) => data.grants, "id")
  const retainedAgents = retainedRows(agentsQuery, (data) => data.agents, "id")

  const agents = () => retainedAgents
  const labels = () => ({
    main: t(msg("Main Agent")),
    legacy: t(msg("No fixed agent")),
    untitled: t(msg("Agent unavailable in this Space")),
  })

  const [rows, setRows] = createStore<ConnectionRow[]>([])
  createEffect(() => {
    const out: ConnectionRow[] = []
    {
      for (const grant of retainedGrants) {
        if (grant.revokedAt) continue
        out.push({
          id: `grant:${grant.id}`,
          kind: "mcp_oauth",
          name: grant.name || grant.clientId,
          agentId: grant.agentId,
          createdAt: grant.createdAt,
          lastUsedAt: grant.lastUsedAt,
          expiresAt: grant.authorizationExpiresAt,
          editable: !isPartnerGuideScope(grant.scope),
          grant,
        })
      }
    }
    {
      for (const key of retainedKeys) {
        if (key.revokedAt) continue
        out.push({
          id: `key:${key.id}`,
          kind: "mcp_api_key",
          name: t(getMCPKeyDisplayName(key.name)),
          agentId: key.agentId ?? null,
          createdAt: key.createdAt,
          lastUsedAt: key.lastUsedAt ?? null,
          expiresAt: key.expiresAt ?? null,
          editable: false,
          key,
        })
      }
    }
    setRows(
      reconcile(
        out.sort((a, b) => lastActivityTime(b) - lastActivityTime(a)),
        { key: "id" }
      )
    )
  })

  const [showAll, setShowAll] = createSignal(!props.agentId)
  createEffect(() => setShowAll(!props.agentId))
  const visibleRows = () =>
    showAll() ? rows : rows.filter((row) => row.agentId === props.agentId)
  const noMatchingConnection = () =>
    !showAll() &&
    keysQuery.isSuccess &&
    grantsQuery.isSuccess &&
    visibleRows().length === 0

  const hasLoadError = () => keysQuery.isError || grantsQuery.isError
  const loading = () =>
    (keysQuery.isPending || grantsQuery.isPending) &&
    rows.length === 0 &&
    !hasLoadError()
  const empty = () =>
    keysQuery.isSuccess && grantsQuery.isSuccess && rows.length === 0
  const [retrying, setRetrying] = createSignal(false)
  const retryFailedConnections = async () => {
    if (retrying()) return
    setRetrying(true)
    try {
      await Promise.allSettled([
        ...(keysQuery.isError ? [keysQuery.refetch()] : []),
        ...(grantsQuery.isError ? [grantsQuery.refetch()] : []),
      ])
    } finally {
      setRetrying(false)
    }
  }

  // Inline editor for one OAuth grant: name + agent.
  const [editing, setEditing] = createSignal<string | null>(null)
  const [editName, setEditName] = createSignal("")
  const [editAgent, setEditAgent] = createSignal<string>(MAIN_AGENT_ID)
  const [editNewAgentName, setEditNewAgentName] = createSignal("")
  const [changeDestination, setChangeDestination] = createSignal(false)
  const [editError, setEditError] = createSignal("")
  const [saveNotice, setSaveNotice] = createSignal("")
  const [saving, setSaving] = createSignal(false)
  let disposed = false
  onCleanup(() => {
    disposed = true
  })
  let editorKgID = activeKgID()
  let editorUserID = user()?.uid
  createEffect(() => {
    const userID = user()?.uid
    const kgID = activeKgID()
    if (editorUserID === userID && editorKgID === kgID) return
    editorUserID = userID
    editorKgID = kgID
    setEditing(null)
    setEditName("")
    setEditAgent(MAIN_AGENT_ID)
    setEditNewAgentName("")
    setEditError("")
    setSaveNotice("")
    setChangeDestination(false)
  })

  const startEdit = (row: ConnectionRow) => {
    setEditing(row.id)
    setEditName(row.name)
    setEditAgent(row.agentId ?? "")
    setEditNewAgentName("")
    setChangeDestination(!!props.destinationsOnly)
    setEditError("")
    setSaveNotice("")
  }

  const saveEdit = async (row: ConnectionRow) => {
    if (!row.grant || saving()) return
    const uid = user()?.uid
    const kg = activeKgID()
    const wantsDestination = changeDestination()
    const name = editName().trim()
    let agentId = editAgent()
    if (!uid || kg === undefined || !name || (wantsDestination && !agentId))
      return
    const current = () =>
      !disposed &&
      user()?.uid === uid &&
      activeKgID() === kg &&
      editing() === row.id
    setSaving(true)
    setEditError("")
    try {
      if (wantsDestination && agentId === NEW_AGENT_ID) {
        const newName = editNewAgentName().trim()
        if (!newName) return
        const created = await createAgent.mutateAsync({ name: newName })
        if (!current()) return
        agentId = created.id
        // A failed grant update must not create the agent again on retry.
        setEditAgent(agentId)
      }
      if (!current()) return
      track("agent_connections", { action: "update", context: row.kind })
      await updateGrant.mutateAsync({
        grantId: row.grant.id,
        input: { name, ...(wantsDestination ? { agentId } : {}) },
      })
      if (current()) {
        if (
          props.destinationsOnly &&
          wantsDestination &&
          agentId !== row.agentId
        ) {
          setSaveNotice(
            t(
              msg(
                "Destination saved. An existing connection may still use the previous destination because of a server limitation. Check where your next save appears."
              )
            )
          )
        }
        setEditing(null)
      }
    } catch {
      if (current())
        setEditError(
          t(
            msg(
              "Connection could not be saved. Your changes are still here. Try again."
            )
          )
        )
    } finally {
      if (!disposed) setSaving(false)
    }
  }

  const confirmRevoke = (row: ConnectionRow) => {
    showConfirmationDialog({
      title: t(msg("Revoke connection")),
      content: t(
        msg(
          'Revoke "{{name}}"? Any client using it loses access immediately. Its threads stay in the agent.'
        ),
        { name: row.name }
      ),
      confirmLabel: t(msg("Revoke")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: () => {
        track("agent_connections", { action: "revoke", context: row.kind })
        if (row.grant) revokeGrant.mutate(row.grant.id)
        else if (row.key)
          revokeKey.mutate({ id: row.key.id, name: row.key.name })
      },
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <T>MCP connections</T>
        </CardTitle>
        <p class="mt-1 text-sm text-muted-foreground">
          <T>
            See where connected clients save by default. Choosing an agent keeps
            future activity under that agent; existing chats stay where they
            are.
          </T>
        </p>
      </CardHeader>
      <CardContent class="space-y-2">
        <Show when={saveNotice()}>
          <p role="status" class="rounded-lg border border-border p-3 text-sm">
            {saveNotice()}
          </p>
        </Show>
        <Show when={loading()}>
          <div class="space-y-2" role="status" aria-label={t(msg("Loading"))}>
            <Skeleton class="h-10 w-full" />
            <Skeleton class="h-10 w-full" />
          </div>
        </Show>
        <Show when={hasLoadError()}>
          <div
            role="alert"
            class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3 text-sm"
          >
            <p class="w-full min-w-0 text-muted-foreground sm:w-auto sm:flex-1">
              <Show
                when={rows.length > 0}
                fallback={<T>Connections could not be loaded.</T>}
              >
                <T>
                  Some connection information is unavailable. Available
                  connections are shown below.
                </T>
              </Show>
            </p>
            <Button
              type="button"
              variant="outline"
              class="min-h-11 max-sm:w-full"
              disabled={retrying()}
              aria-busy={retrying()}
              onClick={() => void retryFailedConnections()}
            >
              <Show when={!retrying()} fallback={<T>Retrying…</T>}>
                <T>Retry connections</T>
              </Show>
            </Button>
          </div>
        </Show>
        <Show when={props.agentId && !showAll()}>
          <div class="space-y-2">
            <Show when={noMatchingConnection()}>
              <p role="status" class="text-sm text-muted-foreground">
                <T>
                  No connection is explicitly attached to this agent. A source
                  name alone cannot identify its connection.
                </T>
              </p>
            </Show>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowAll(true)}
            >
              <T>Show all connections</T>
            </Button>
          </div>
        </Show>
        <Show when={empty() && showAll()}>
          <p class="text-sm text-muted-foreground">
            <T>
              No connections yet. Create an MCP API key or authorize an MCP
              client to see it here.
            </T>
          </p>
        </Show>
        <For each={visibleRows()}>
          {(row) => (
            <div
              class="rounded-lg border border-border/60 p-3"
              data-testid="agent-connection-row"
            >
              <div class="flex items-start gap-3">
                <span class="mt-0.5 shrink-0 text-muted-foreground">
                  <Show
                    when={row.kind === "mcp_oauth"}
                    fallback={<KeyRound class="h-4 w-4" aria-hidden="true" />}
                  >
                    <Link2 class="h-4 w-4" aria-hidden="true" />
                  </Show>
                </span>
                <div class="min-w-0 flex-1 space-y-1">
                  <Show
                    when={editing() === row.id}
                    fallback={
                      <>
                        <div class="flex flex-wrap items-center gap-2">
                          <span class="truncate text-sm font-medium">
                            {row.name}
                          </span>
                          <Badge variant="secondary">
                            {row.kind === "mcp_oauth"
                              ? t(msg("OAuth"))
                              : t(msg("API key"))}
                          </Badge>
                        </div>
                        <p class="text-xs text-muted-foreground">
                          <Show
                            when={isPartnerGuideScope(row.grant?.scope)}
                            fallback={
                              <>
                                <T>Writes into</T>{" "}
                                <span class="font-medium text-foreground/90">
                                  {agentLabelFor(
                                    row.agentId,
                                    agents(),
                                    labels()
                                  )}
                                </span>
                              </>
                            }
                          >
                            <T>Partner guides and workflows</T>
                          </Show>
                          {" · "}
                          <T>Expires</T>{" "}
                          {formatDate(row.expiresAt, t(msg("never")))}
                          {" · "}
                          <T>Last used</T>{" "}
                          {formatDate(row.lastUsedAt, t(msg("never")))}
                        </p>
                        <Show
                          when={
                            props.destinationsOnly && row.kind === "mcp_api_key"
                          }
                        >
                          <p class="text-xs text-muted-foreground">
                            <T>
                              API key destinations are chosen during setup.
                              Create a key attached to an agent, then update the
                              client that uses it.
                            </T>
                          </p>
                        </Show>
                      </>
                    }
                  >
                    <div class="space-y-2">
                      <Input
                        aria-label={t(msg("Connection name"))}
                        value={editName()}
                        disabled={saving()}
                        onInput={(e) => setEditName(e.currentTarget.value)}
                      />
                      <p class="text-xs text-muted-foreground">
                        <T>
                          The connection name is a label. Changing it does not
                          move chats.
                        </T>
                      </p>
                      <Show when={!props.destinationsOnly}>
                        <label class="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={changeDestination()}
                            disabled={saving()}
                            onChange={(event) =>
                              setChangeDestination(event.currentTarget.checked)
                            }
                          />
                          <T>Change default save destination</T>
                        </label>
                      </Show>
                      <Show when={changeDestination()}>
                        <p class="text-sm">
                          <T>Choose an agent for future saves</T>
                        </p>
                        <AgentPicker
                          value={editAgent()}
                          newAgentName={editNewAgentName()}
                          agents={agents()}
                          disabled={saving()}
                          onAgent={(value) => {
                            if (!saving()) setEditAgent(value)
                          }}
                          onNewAgentName={setEditNewAgentName}
                        />
                        <p class="text-xs text-muted-foreground">
                          <T>
                            This changes the default for new saves. It does not
                            combine or rename existing threads.
                          </T>
                        </p>
                        <Show
                          when={
                            props.destinationsOnly &&
                            !!editAgent() &&
                            editAgent() !== row.agentId
                          }
                        >
                          <p class="text-sm text-muted-foreground">
                            <T>
                              Changing this setting does not guarantee that an
                              existing connection stops saving to its previous
                              destination.
                            </T>
                          </p>
                        </Show>
                      </Show>
                      <Show when={editError()}>
                        <p role="alert" class="text-sm text-destructive">
                          {editError()}
                        </p>
                      </Show>
                      <div class="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          onClick={() => void saveEdit(row)}
                          disabled={
                            saving() ||
                            updateGrant.isPending ||
                            createAgent.isPending ||
                            !editName().trim() ||
                            (changeDestination() &&
                              (!editAgent() ||
                                (editAgent() === NEW_AGENT_ID &&
                                  !editNewAgentName().trim())))
                          }
                        >
                          <T>Save</T>
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={saving()}
                          onClick={() => setEditing(null)}
                        >
                          <T>Cancel</T>
                        </Button>
                      </div>
                    </div>
                  </Show>
                </div>
                <div class="flex shrink-0 flex-wrap gap-1">
                  <Show when={row.editable && editing() !== row.id}>
                    <Button
                      size={props.destinationsOnly ? "sm" : "icon"}
                      variant="ghost"
                      class={props.destinationsOnly ? "min-h-11" : "h-8 w-8"}
                      disabled={saving()}
                      onClick={() => startEdit(row)}
                      aria-label={t(
                        props.destinationsOnly
                          ? msg("Change destination for {{name}}")
                          : msg("Edit {{name}}"),
                        { name: row.name }
                      )}
                      title={t(msg("Edit"))}
                    >
                      <Show
                        when={props.destinationsOnly}
                        fallback={<Pencil class="h-4 w-4" />}
                      >
                        <T>Change</T>
                      </Show>
                    </Button>
                  </Show>
                  <Show when={!props.destinationsOnly}>
                    <Button
                      size="icon"
                      variant="ghost"
                      class="h-8 w-8 text-destructive hover:text-destructive"
                      onClick={() => confirmRevoke(row)}
                      aria-label={t(msg("Revoke {{name}}"), { name: row.name })}
                      title={t(msg("Revoke"))}
                    >
                      <Trash2 class="h-4 w-4" />
                    </Button>
                  </Show>
                </div>
              </div>
            </div>
          )}
        </For>
        <Show when={props.onOpenSetup}>
          <Button
            variant="outline"
            class="min-h-11"
            onClick={() => props.onOpenSetup?.()}
          >
            <T>Open MCP setup</T>
          </Button>
        </Show>
      </CardContent>
    </Card>
  )
}

export default AgentConnectionsCard
