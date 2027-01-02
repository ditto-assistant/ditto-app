import { KeyRound, Link2, MessagesSquare, Pencil, Trash2 } from "lucide-solid"
import {
  type Component,
  createEffect,
  createSignal,
  For,
  Show,
  untrack,
} from "solid-js"
import { createStore, reconcile } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import type { MCPAPIKeyListItem } from "@/api/mcpKeys"
import { type OAuthGrant, revokeConnectorAccount } from "@/api/oauth"
import { toast } from "@/lib/toast"
import {
  ConnectionChatApps,
  grantCanReadChats,
} from "@/components/chatApps/ConnectionChatApps"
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
  useChatAppChoices,
  useMCPKeysList,
  useRevokeMCPKey,
} from "@/hooks/useMCPKeys"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { mainAgentVisibleName } from "@/lib/mainAgentIdentity"
import { isPartnerGuideScope } from "@/lib/partnerOAuth"
import { useAuth } from "@/hooks/useAuth"
import { hasErrorStatus } from "@/types/errors"
import { queryData } from "@/lib/queryData"
import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"

function retainedRows<T, D>(
  query: { isSuccess: boolean; data?: D; error?: unknown },
  select: (data: D) => readonly T[],
  key: keyof T & string
) {
  const { user } = useAuth()
  const [items, setItems] = createStore<T[]>([])
  let retainedUserID = untrack(() => user()?.uid)
  createEffect(
    () => user()?.uid,
    (userID) => {
      if (retainedUserID !== userID || !userID) {
        retainedUserID = userID
        setItems(reconcile([], key))
      }
    }
  )
  createEffect(
    () => ({
      error: query.error,
      data:
        query.isSuccess && query.data !== undefined
          ? [...select(query.data)]
          : undefined,
    }),
    ({ error, data }) => {
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403))
        setItems(reconcile([], key))
      else if (data !== undefined) setItems(reconcile(data, key))
    }
  )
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
  const agent = agents?.find((a) => a.id === agentId)
  if (agentId === MAIN_AGENT_ID)
    return mainAgentVisibleName(agent?.name, labels.main)
  return agent?.name?.trim() || labels.untitled
}

/**
 * Every external MCP connection the user has — API keys and OAuth grants —
 * with the agent each one writes into. OAuth grants can be renamed, moved to
 * another agent, or revoked here; keys are revoked here and re-attached from
 * the MCP tab's create form.
 */
const AgentConnectionsCard: Component = () => {
  const t = useT()
  const { user } = useAuth()
  const keysQuery = useMCPKeysList()
  const grantsQuery = useOAuthGrants()
  const agentsQuery = useChatAgents()
  const revokeKey = useRevokeMCPKey()
  const revokeGrant = useRevokeOAuthGrant()
  const updateGrant = useUpdateOAuthGrant()
  const createAgent = useCreateChatAgent()
  const { showConfirmationDialog } = useConfirmationDialog()
  // The person's chat apps with current bindings (DITTO-2804). An older
  // backend has no such route; chat pickers then stay hidden.
  const chatChoices = useChatAppChoices()
  const chatsEnabled = () => queryData(chatChoices)?.enabled === true
  const [chatEditing, setChatEditing] = createSignal<string | null>(null)
  const canPickChats = (row: ConnectionRow) =>
    chatsEnabled() &&
    (!!row.key || (!!row.grant && grantCanReadChats(row.grant)))
  const chatCount = (row: ConnectionRow) =>
    (row.grant?.chatConnections ?? row.key?.chatConnections ?? []).length

  const retainedKeys = retainedRows(keysQuery, (data) => data.keys, "id")
  const retainedGrants = retainedRows(grantsQuery, (data) => data.grants, "id")
  const retainedAgents = retainedRows(agentsQuery, (data) => data.agents, "id")

  const agents = () => retainedAgents
  const labels = () => ({
    main: t(msg("Ditto")),
    legacy: t(msg("By source (legacy)")),
    untitled: t(msg("Untitled agent")),
  })

  // Edit and its name field replace each other. Keep focus in the same row
  // without opening the software keyboard on a touch activation.
  const rowFocus = new WeakMap<ConnectionRow, HTMLElement>()
  const handOffFocus = (event: MouseEvent, row: ConnectionRow) => {
    if (event.detail === 0)
      scheduleRestoreFocusIfDropped(() => rowFocus.get(row))
  }

  const [rows, setRows] = createStore<ConnectionRow[]>([])
  createEffect(
    () => {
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
            editable:
              !isPartnerGuideScope(grant.scope) &&
              !grant.connectorAccounts?.length,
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
      return out.sort((a, b) => lastActivityTime(b) - lastActivityTime(a))
    },
    (out) => {
      setRows(reconcile(out, "id"))
    }
  )

  const hasLoadError = () => keysQuery.isError || grantsQuery.isError
  const loading = () =>
    (keysQuery.isPending || grantsQuery.isPending) &&
    rows.length === 0 &&
    !hasLoadError()
  const empty = () =>
    keysQuery.isSuccess && grantsQuery.isSuccess && rows.length === 0
  let connectionsTitle: HTMLDivElement | undefined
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
  let editRevision = 0
  let editorUserID = untrack(() => user()?.uid)
  createEffect(
    () => user()?.uid,
    (userID) => {
      if (editorUserID === userID) return
      editRevision++
      editorUserID = userID
      setEditing(null)
      setEditName("")
      setEditAgent(MAIN_AGENT_ID)
      setEditNewAgentName("")
    }
  )

  const startEdit = (row: ConnectionRow) => {
    editRevision++
    setEditing(row.id)
    setEditName(row.name)
    setEditAgent(row.agentId ?? MAIN_AGENT_ID)
    setEditNewAgentName("")
  }

  const saveEdit = async (event: MouseEvent, row: ConnectionRow) => {
    if (!row.grant) return
    // Creating the agent can outlive this editor, even when reopening the same row.
    const revision = editRevision
    const grantId = row.grant.id
    const connectionName = editName().trim()
    const owner = user()?.uid
    const selection = editAgent()
    const newAgentName = editNewAgentName().trim()
    let agentId = selection
    if (agentId === NEW_AGENT_ID) {
      if (!newAgentName) return
      try {
        const created = await createAgent.mutate({ name: newAgentName })
        if (user()?.uid !== owner) return
        agentId = created.id
      } catch {
        // The mutation hook reports the error. Keep the draft for retry.
        return
      }
    }
    track("agent_connections", { action: "update", context: row.kind })
    let saved = false
    try {
      await updateGrant.mutate({
        grantId,
        input: { name: connectionName, agentId },
      })
      saved = true
    } catch {
      // Creation already succeeded. Retrying this draft only needs the update.
    }
    if (revision !== editRevision || editing() !== row.id) return
    // Keep edits made while this same row was saving.
    if (selection !== editAgent()) return
    if (
      selection === NEW_AGENT_ID &&
      newAgentName !== editNewAgentName().trim()
    )
      return
    if (!saved || connectionName !== editName().trim()) {
      if (selection === NEW_AGENT_ID) setEditAgent(agentId)
      return
    }
    handOffFocus(event, row)
    setEditing(null)
  }

  const reportHandle = (row: ConnectionRow, id: string) => {
    const prefix = id.slice(0, 8)
    return row.grant?.connectorAccounts?.some(
      (other) => other.id !== id && other.id.startsWith(prefix)
    )
      ? id
      : prefix
  }
  const confirmUnshare = (id: string, name: string, handle: string) => {
    showConfirmationDialog({
      title: t(msg("Stop sharing reports for account {{account}}"), {
        account: handle,
      }),
      content: t(
        msg(
          'Stop sharing this account with "{{name}}"? You will stay signed in.'
        ),
        { name }
      ),
      confirmLabel: t(msg("Stop sharing")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: async () => {
        try {
          const result = await revokeConnectorAccount(id)
          if (result.err || !("ok" in result))
            toast.error(t(msg("Failed to revoke connection")))
          else toast.success(t(msg("Report sharing stopped")))
        } catch {
          toast.error(t(msg("Failed to revoke connection")))
        } finally {
          void grantsQuery.refetch()
        }
      },
    })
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
        <CardTitle
          ref={(el) => {
            connectionsTitle = el
          }}
          tabindex={-1}
        >
          <T>Apps connected to your memory</T>
        </CardTitle>
        <p class="mt-1 text-sm text-muted-foreground">
          <T>
            API keys and OAuth connections (Claude, Cursor, the Ditto CLI) and
            the agent each one writes into. Every burst of activity becomes a
            thread inside that agent.
          </T>
        </p>
      </CardHeader>
      <CardContent class="space-y-2">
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
              aria-busy={retrying() ? "true" : "false"}
              onClick={(event) => {
                // Retry is disabled during loading and disappears on success.
                if (
                  event.detail === 0 &&
                  document.activeElement === event.currentTarget
                )
                  connectionsTitle?.focus()
                void retryFailedConnections()
              }}
            >
              <Show when={!retrying()} fallback={<T>Retrying…</T>}>
                <T>Retry connections</T>
              </Show>
            </Button>
          </div>
        </Show>
        <Show when={empty()}>
          <p class="text-sm text-muted-foreground">
            <T>
              No connections yet. Create an MCP API key or authorize an MCP
              client to see it here.
            </T>
          </p>
        </Show>
        <For each={rows}>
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
                            when={!row.grant?.connectorAccounts?.length}
                            fallback={<T>Read-only reports</T>}
                          >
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
                          </Show>
                          {" · "}
                          <T>Expires</T>{" "}
                          {formatDate(row.expiresAt, t(msg("never")))}
                          {" · "}
                          <T>Last used</T>{" "}
                          {formatDate(row.lastUsedAt, t(msg("never")))}
                          <Show when={canPickChats(row) && chatCount(row) > 0}>
                            {" · "}
                            {t(msg("Reads {{count}} chat apps"), {
                              count: chatCount(row),
                            })}
                          </Show>
                        </p>
                      </>
                    }
                  >
                    <div class="space-y-2">
                      <Input
                        ref={(el) => {
                          rowFocus.set(row, el)
                        }}
                        aria-label={t(msg("Connection name"))}
                        value={editName()}
                        onInput={(e) => setEditName(e.currentTarget.value)}
                      />
                      <AgentPicker
                        value={editAgent()}
                        newAgentName={editNewAgentName()}
                        agents={agents()}
                        onAgent={setEditAgent}
                        onNewAgentName={setEditNewAgentName}
                      />
                      <div class="flex gap-2">
                        <Button
                          size="sm"
                          onClick={(event) => void saveEdit(event, row)}
                          disabled={
                            updateGrant.isPending || createAgent.isPending
                          }
                        >
                          <T>Save</T>
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={(event) => {
                            handOffFocus(event, row)
                            setEditing(null)
                          }}
                        >
                          <T>Cancel</T>
                        </Button>
                      </div>
                    </div>
                  </Show>
                </div>
                <div class="flex shrink-0 gap-1">
                  <Show when={canPickChats(row) && chatEditing() !== row.id}>
                    <Button
                      size="icon"
                      variant="ghost"
                      class="h-8 w-8"
                      onClick={() => {
                        void chatChoices.refetch()
                        setChatEditing(row.id)
                      }}
                      aria-label={t(msg("Chat apps for {{name}}"), {
                        name: row.name,
                      })}
                      title={t(msg("Chat apps"))}
                    >
                      <MessagesSquare class="h-4 w-4" />
                    </Button>
                  </Show>
                  <Show when={row.editable && editing() !== row.id}>
                    <Button
                      size="icon"
                      variant="ghost"
                      class="h-8 w-8"
                      ref={(el) => {
                        rowFocus.set(row, el)
                      }}
                      onClick={(event) => {
                        handOffFocus(event, row)
                        startEdit(row)
                      }}
                      aria-label={t(msg("Edit {{name}}"), { name: row.name })}
                      title={t(msg("Edit"))}
                    >
                      <Pencil class="h-4 w-4" />
                    </Button>
                  </Show>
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
                </div>
              </div>
              <For each={row.grant?.connectorAccounts}>
                {(account) => (
                  <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span>
                      <Show
                        when={account.provider === "google_analytics"}
                        fallback={
                          account.provider === "google_search_console" ? (
                            <T>Search Console</T>
                          ) : (
                            <T>Shared account</T>
                          )
                        }
                      >
                        <T>Google Analytics</T>
                      </Show>
                      {" · "}
                      <code class="break-all">
                        {reportHandle(row, account.id)}
                      </code>
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={t(
                        msg("Stop sharing account {{account}} with {{name}}"),
                        {
                          account: reportHandle(row, account.id),
                          name: row.name,
                        }
                      )}
                      onClick={() =>
                        confirmUnshare(
                          account.id,
                          row.name,
                          reportHandle(row, account.id)
                        )
                      }
                    >
                      <T>Stop sharing</T>
                    </Button>
                  </div>
                )}
              </For>
              <Show when={chatEditing() === row.id && canPickChats(row)}>
                <ConnectionChatApps
                  idPrefix={row.id.replace(":", "-")}
                  choices={queryData(chatChoices)?.connections ?? []}
                  grant={row.grant}
                  mcpKey={row.key}
                  onReloadChoices={() => void chatChoices.refetch()}
                  onDone={() => setChatEditing(null)}
                />
              </Show>
            </div>
          )}
        </For>
      </CardContent>
    </Card>
  )
}

export default AgentConnectionsCard
