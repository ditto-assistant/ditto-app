import { removesListItem } from "@/lib/doubleClick"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  CHANNEL_PRIVILEGE_LEVELS,
  CHANNEL_PRIVILEGE_PROPOSE_TOOL,
  type ChannelPrivilege,
  type ChannelPrivilegeAuditEntry,
  channelPrivilegeAuditQueryKey,
  type ChannelPrivilegeLevel,
  channelPrivilegesQueryKey,
  listChannelPrivilegeAudit,
  listChannelPrivileges,
  proposeChannelPrivilegeChange,
} from "@/api/channelPrivileges"
import { ToolApprovalCard } from "@/components/chat-message/ToolApprovalCard"
import { channelPrivilegeRefusalText } from "@/components/chat-message/channelPrivilegeErrors"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { useAppScopedThreads } from "@/hooks/useAppScopedThreads"
import { useAuth } from "@/hooks/useAuth"
import { useToolApproval } from "@/hooks/useToolApproval"
import { msg, T, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { getErrorCode, getErrorStatus } from "@/types/errors"
import { Loader2, Send } from "@/components/shell/AppIcons"

type Translate = ReturnType<typeof useT>

/** Max recipients on one app's allowlist (the backend's limit too). */
const MAX_RECIPIENTS = 50
const MAX_REASON = 300

function levelLabel(t: Translate, level: string): string {
  switch (level) {
    case "ask_every_time":
      return t(msg("Ask every time"))
    case "allowlisted_recipients":
      return t(msg("Always send to allowlisted recipients"))
    case "unrestricted":
      return t(msg("Unrestricted (automation account)"))
    default:
      return t(msg("Default"))
  }
}

function levelHint(t: Translate, level: ChannelPrivilegeLevel): string {
  switch (level) {
    case "ask_every_time":
      return t(
        msg(
          "Every send waits for your approval, including chats you marked Always allow."
        )
      )
    case "allowlisted_recipients":
      return t(
        msg(
          "Ditto sends to the chats you pick without asking, from your main chat only. Everything else asks."
        )
      )
    case "unrestricted":
      return t(
        msg(
          "Ditto sends from one account you set up for automation without asking, from your main chat only. Never use a personal account."
        )
      )
  }
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  })
}

/** Copy for a refused request: by the backend's code, never its text. */
function proposeErrorText(t: Translate, error: unknown): string {
  const code = getErrorCode(error)
  const known = channelPrivilegeRefusalText(t, code)
  if (known) return known
  if (code === "channel_privilege_invalid") {
    return t(
      msg(
        "Ditto couldn't request that change. Check the chats or account you picked and try again."
      )
    )
  }
  const status = getErrorStatus(error)
  if (status !== undefined && status >= 400 && status < 500) {
    return t(msg("Ditto couldn't request that change. Nothing was changed."))
  }
  return t(msg("Couldn't reach Ditto. Nothing was changed — try again."))
}

const SETTLED = new Set(["applied", "rejected", "failed", "expired"])

/**
 * Watches one raised card and refreshes the levels and the trail once it is
 * decided. The card itself (ToolApprovalCard) shows and decides it.
 */
function PendingCard(props: {
  approvalId: string
  toolTitle?: string | null
  onSettled: () => void
}) {
  const row = useToolApproval(() => props.approvalId)
  let settled = false
  createEffect(
    () => queryData(row)?.status,
    (status) => {
      if (!settled && status && SETTLED.has(status)) {
        settled = true
        props.onSettled()
      }
    }
  )
  return (
    <div class="px-4 pb-4" data-channel-privilege-card={props.approvalId}>
      <ToolApprovalCard
        proposal={{
          kind: "tool_approval_proposal",
          approvalId: props.approvalId,
          spec: {
            approvalId: props.approvalId,
            toolName: CHANNEL_PRIVILEGE_PROPOSE_TOOL,
            toolTitle: props.toolTitle ?? undefined,
          },
        }}
      />
    </div>
  )
}

function ChannelEditor(props: {
  channel: ChannelPrivilege
  onRaised: (approvalId: string, toolTitle?: string | null) => void
  onCancel: () => void
}) {
  const t = useT()
  const initialLevel = (): ChannelPrivilegeLevel =>
    (CHANNEL_PRIVILEGE_LEVELS as readonly string[]).includes(
      props.channel.level
    )
      ? (props.channel.level as ChannelPrivilegeLevel)
      : "ask_every_time"
  const [level, setLevel] = createSignal<ChannelPrivilegeLevel>(initialLevel())
  const [selected, setSelected] = createSignal<Map<string, string>>(
    new Map(
      props.channel.recipientDetails.map((r) => [
        r.id,
        r.name || t(msg("Chat no longer synced")),
      ])
    )
  )
  const [search, setSearch] = createSignal("")
  // The approved automation account only while it is still the connected one;
  // otherwise a currently connected account, never a stale id.
  const defaultAccount = () =>
    (props.channel.automationAccount?.status === "connected"
      ? props.channel.automationAccount.connectionId
      : undefined) ??
    props.channel.connectedAccounts.find((a) => a.is_default)?.connection_id ??
    (props.channel.connectedAccounts.length === 1
      ? props.channel.connectedAccounts[0].connection_id
      : "")
  const [account, setAccount] = createSignal(defaultAccount())
  const [reason, setReason] = createSignal("")
  const [submitting, setSubmitting] = createSignal(false)
  const [error, setError] = createSignal("")
  const [note, setNote] = createSignal("")

  const threads = useAppScopedThreads({
    provider: () => props.channel.app,
    search,
    enabled: () => level() === "allowlisted_recipients",
  })

  const toggle = (id: string, name: string) => {
    const next = new Map(selected())
    if (next.has(id)) next.delete(id)
    else if (next.size < MAX_RECIPIENTS) next.set(id, name)
    setSelected(next)
  }

  const canSubmit = () => {
    if (submitting()) return false
    if (level() === "allowlisted_recipients") return selected().size > 0
    if (level() === "unrestricted") return Boolean(account())
    return true
  }

  const submit = async () => {
    if (!canSubmit()) return
    setSubmitting(true)
    setError("")
    setNote("")
    const res = await proposeChannelPrivilegeChange({
      app: props.channel.app,
      level: level(),
      recipients:
        level() === "allowlisted_recipients" ? [...selected().keys()] : [],
      connectionId: level() === "unrestricted" ? account() : undefined,
      reason: reason(),
    })
    setSubmitting(false)
    if (res.err) {
      setError(proposeErrorText(t, res.err))
      return
    }
    if (res.ok.status === "unchanged") {
      setNote(
        t(
          msg(
            "{{app}} already has this permission, so there's nothing to approve."
          ),
          {
            app: props.channel.appName,
          }
        )
      )
      return
    }
    props.onRaised(res.ok.approval.id, res.ok.approval.toolTitle)
  }

  return (
    <div
      class="space-y-4 border-t border-border px-4 py-4"
      data-channel-privilege-editor={props.channel.app}
    >
      <fieldset class="space-y-2">
        <legend class="text-sm font-medium">
          <T>Sending permission</T>
        </legend>
        <For each={CHANNEL_PRIVILEGE_LEVELS}>
          {(option) => {
            const disabled = () =>
              option === "unrestricted" && !props.channel.unrestrictedAvailable
            return (
              <label
                class="flex cursor-pointer items-start gap-2 rounded-md border border-border p-2.5 text-sm data-[disabled=true]:cursor-not-allowed data-[disabled=true]:opacity-60"
                data-disabled={disabled()}
              >
                <input
                  type="radio"
                  name={`channel-level-${props.channel.app}`}
                  value={option}
                  class="mt-0.5 accent-primary"
                  checked={level() === option}
                  disabled={disabled()}
                  onChange={() => setLevel(option)}
                  data-channel-level-option={option}
                />
                <span class="min-w-0">
                  <span class="block font-medium">{levelLabel(t, option)}</span>
                  <span class="block text-xs text-muted-foreground">
                    <Show
                      when={!disabled()}
                      fallback={
                        <T>
                          This app's sends go through Ditto Desktop, which has
                          no account Ditto can pin for automation.
                        </T>
                      }
                    >
                      {levelHint(t, option)}
                    </Show>
                  </span>
                </span>
              </label>
            )
          }}
        </For>
      </fieldset>

      <Show when={level() === "allowlisted_recipients"}>
        <div class="space-y-2" data-channel-allowlist-picker>
          <p class="text-sm font-medium">
            <T>Chats Ditto may send to without asking</T>
          </p>
          <Show when={selected().size > 0}>
            <div class="flex flex-wrap gap-1.5">
              <For each={[...selected().entries()]}>
                {([id, name]) => (
                  <Badge variant="secondary" class="gap-1 text-[11px]">
                    {name}
                    <button
                      ref={removesListItem}
                      type="button"
                      class="ml-0.5 text-muted-foreground hover:text-foreground"
                      aria-label={t(msg("Remove {{name}}"), { name })}
                      onClick={() => toggle(id, name)}
                    >
                      ×
                    </button>
                  </Badge>
                )}
              </For>
            </div>
          </Show>
          <Input
            value={search()}
            placeholder={t(msg("Search {{app}} chats"), {
              app: props.channel.appName,
            })}
            onInput={(e) => setSearch(e.currentTarget.value)}
          />
          <div class="max-h-56 overflow-y-auto rounded-md border border-border">
            <Show
              when={!threads.isPending()}
              fallback={
                <div class="p-3">
                  <Skeleton class="h-8 w-full" />
                </div>
              }
            >
              <Show
                when={threads.sessions().length > 0}
                fallback={
                  <p class="p-3 text-sm text-muted-foreground">
                    <T>No synced chats found on this app.</T>
                  </p>
                }
              >
                <For each={threads.sessions()}>
                  {(session) => {
                    const name = () =>
                      session.title?.trim() || t(msg("Untitled chat"))
                    return (
                      <label class="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-muted/40">
                        <input
                          type="checkbox"
                          class="accent-primary"
                          checked={selected().has(session.id)}
                          disabled={
                            !selected().has(session.id) &&
                            selected().size >= MAX_RECIPIENTS
                          }
                          onChange={() => toggle(session.id, name())}
                          data-channel-recipient-option={session.id}
                        />
                        <span class="min-w-0 truncate">{name()}</span>
                      </label>
                    )
                  }}
                </For>
                <Show when={threads.hasNextPage()}>
                  <Button
                    variant="ghost"
                    size="sm"
                    class="w-full"
                    onClick={() => void threads.fetchNextPage()}
                  >
                    <T>Show more chats</T>
                  </Button>
                </Show>
              </Show>
            </Show>
          </div>
        </div>
      </Show>

      <Show when={level() === "unrestricted"}>
        <div class="space-y-2" data-channel-automation-picker>
          <p class="text-sm font-medium">
            <T>Automation account</T>
          </p>
          <Show
            when={props.channel.connectedAccounts.length > 0}
            fallback={
              <p class="text-sm text-muted-foreground">
                <T>
                  Connect the account you set up for automation on this app
                  first.
                </T>
              </p>
            }
          >
            <For each={props.channel.connectedAccounts}>
              {(acct) => (
                <label class="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name={`channel-account-${props.channel.app}`}
                    class="accent-primary"
                    checked={account() === acct.connection_id}
                    onChange={() => setAccount(acct.connection_id)}
                    data-channel-account-option={acct.connection_id}
                  />
                  <span>{acct.label || t(msg("Connected account"))}</span>
                </label>
              )}
            </For>
          </Show>
        </div>
      </Show>

      <div class="space-y-1.5">
        <label
          class="text-sm font-medium"
          for={`channel-reason-${props.channel.app}`}
        >
          <T>Note (optional)</T>
        </label>
        <Textarea
          id={`channel-reason-${props.channel.app}`}
          value={reason()}
          maxlength={MAX_REASON}
          rows={2}
          onInput={(e) => setReason(e.currentTarget.value)}
        />
      </div>

      <Show when={error()}>
        <p
          class="text-sm text-destructive"
          role="alert"
          data-channel-privilege-error
        >
          {error()}
        </p>
      </Show>
      <Show when={note()}>
        <p class="text-sm text-muted-foreground" role="status">
          {note()}
        </p>
      </Show>

      <div class="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={!canSubmit()}
          onClick={() => void submit()}
          data-channel-privilege-submit
        >
          <Show
            when={submitting()}
            fallback={<Send size={14} aria-hidden="true" />}
          >
            <Loader2 size={14} class="animate-spin" aria-hidden="true" />
          </Show>
          <T>Ask for approval</T>
        </Button>
        <Button size="sm" variant="ghost" onClick={props.onCancel}>
          <T>Cancel</T>
        </Button>
        <p class="text-xs text-muted-foreground">
          <T>Nothing changes until you approve the card that appears.</T>
        </p>
      </div>
    </div>
  )
}

function ChannelRow(props: {
  channel: ChannelPrivilege
  pending: Accessor<{ approvalId: string; toolTitle?: string | null } | null>
  editing: boolean
  onEdit: () => void
  onCancel: () => void
  onRaised: (approvalId: string, toolTitle?: string | null) => void
  onSettled: () => void
}) {
  const t = useT()
  const updated = () => formatDate(props.channel.updatedAt)
  const isSet = () => props.channel.level !== "default"
  return (
    <div data-channel-privilege-app={props.channel.app}>
      <SettingsRow
        title={
          <span class="flex flex-wrap items-center gap-2">
            <span>{props.channel.appName}</span>
            <Badge
              variant={isSet() ? "default" : "outline"}
              class="text-[11px]"
              data-channel-level={props.channel.level}
            >
              {levelLabel(t, props.channel.level)}
            </Badge>
          </span>
        }
        description={
          <span class="block space-y-1">
            <span class="block text-xs text-muted-foreground">
              {props.channel.levelDescription}
            </span>
            <Show when={props.channel.recipientDetails.length > 0}>
              <span class="block text-xs">
                <span class="text-muted-foreground">
                  <T>Allowlisted:</T>{" "}
                </span>
                <For each={props.channel.recipientDetails}>
                  {(r, i) => (
                    <>
                      <Show when={i() > 0}>{", "}</Show>
                      <Show
                        when={r.found}
                        fallback={
                          <span
                            class="text-muted-foreground"
                            data-recipient-missing={r.id}
                          >
                            <T>a chat no longer synced</T>
                          </span>
                        }
                      >
                        <span class="font-medium text-foreground/90">
                          {r.name || t(msg("Untitled chat"))}
                        </span>
                      </Show>
                    </>
                  )}
                </For>
              </span>
            </Show>
            <Show when={props.channel.automationAccount}>
              {(acct) => (
                <span class="flex flex-wrap items-center gap-1.5 text-xs">
                  <span class="text-muted-foreground">
                    <T>Automation account:</T>
                  </span>
                  <span class="font-medium text-foreground/90">
                    {acct().label || t(msg("Connected account"))}
                  </span>
                  <Show
                    when={acct().status === "connected"}
                    fallback={
                      <Badge
                        variant="warning"
                        class="text-[11px]"
                        data-automation-account-changed
                      >
                        <T>Changed — sends ask again until you approve it</T>
                      </Badge>
                    }
                  >
                    <Badge variant="success" class="text-[11px]">
                      <T>Connected</T>
                    </Badge>
                  </Show>
                </span>
              )}
            </Show>
            <Show when={updated()}>
              <span class="block text-xs text-muted-foreground">
                {t(msg("Approved {{date}}"), { date: updated() })}
              </span>
            </Show>
          </span>
        }
        action={
          <Show when={!props.editing && !props.pending()}>
            <Button
              size="sm"
              variant="outline"
              onClick={props.onEdit}
              data-channel-privilege-edit={props.channel.app}
            >
              <T>Change</T>
            </Button>
          </Show>
        }
      />
      <Show when={props.editing && !props.pending()}>
        <ChannelEditor
          channel={props.channel}
          onRaised={props.onRaised}
          onCancel={props.onCancel}
        />
      </Show>
      <Show when={props.pending()}>
        {(card) => (
          <PendingCard
            approvalId={card().approvalId}
            toolTitle={card().toolTitle}
            onSettled={props.onSettled}
          />
        )}
      </Show>
    </div>
  )
}

/**
 * Settings → Approvals: each chat app's sending permission, a way to ask for a
 * change (always an approval card), and the trail of approved changes
 * (DITTO-3839). Rendered only behind channel_privilege_levels.
 */
export default function ChannelPrivilegesSection() {
  const t = useT()
  const auth = useAuth()
  const queryClient = useQueryClient()
  const [editing, setEditing] = createSignal<string | null>(null)
  const [pending, setPending] = createSignal<
    Record<string, { approvalId: string; toolTitle?: string | null }>
  >({})

  const channelsQuery = useQuery(() => ({
    queryKey: channelPrivilegesQueryKey(auth.user()?.uid),
    enabled: Boolean(auth.user()?.uid),
    staleTime: 0,
    queryFn: async () => {
      const res = await listChannelPrivileges()
      if (res.err) throw res.err
      return res.ok
    },
  }))

  const auditQuery = useQuery(() => ({
    queryKey: channelPrivilegeAuditQueryKey(auth.user()?.uid),
    enabled: Boolean(auth.user()?.uid),
    staleTime: 0,
    queryFn: async () => {
      const res = await listChannelPrivilegeAudit(50)
      if (res.err) throw res.err
      return res.ok
    },
  }))

  const channels = () => queryData(channelsQuery) ?? []
  const entries = createMemo<ChannelPrivilegeAuditEntry[]>(
    () => queryData(auditQuery) ?? []
  )

  const refresh = () => {
    const uid = auth.user()?.uid
    void queryClient.invalidateQueries({
      queryKey: channelPrivilegesQueryKey(uid),
    })
    void queryClient.invalidateQueries({
      queryKey: channelPrivilegeAuditQueryKey(uid),
    })
  }

  return (
    <>
      <SettingsGroup
        title={<T>Chat sending permissions</T>}
        description={
          <T>
            How freely Ditto may send messages on each chat app. Every change is
            a card you approve, and every approved change is recorded below.
          </T>
        }
      >
        <Show
          when={!channelsQuery.isPending}
          fallback={
            <div class="space-y-2 p-4" data-testid="channel-privileges-loading">
              <Skeleton class="h-12 w-full" />
              <Skeleton class="h-12 w-full" />
            </div>
          }
        >
          <Show
            when={!channelsQuery.isError}
            fallback={
              <div class="flex items-center justify-between gap-3 p-4">
                <p class="text-sm text-muted-foreground">
                  <T>Couldn't load your chat sending permissions.</T>
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void channelsQuery.refetch()}
                >
                  <T>Try again</T>
                </Button>
              </div>
            }
          >
            <For each={channels()}>
              {(channel) => (
                <ChannelRow
                  channel={channel}
                  editing={editing() === channel.app}
                  pending={() => pending()[channel.app] ?? null}
                  onEdit={() => setEditing(channel.app)}
                  onCancel={() => setEditing(null)}
                  onRaised={(approvalId, toolTitle) => {
                    setPending({
                      ...pending(),
                      [channel.app]: { approvalId, toolTitle },
                    })
                    setEditing(null)
                  }}
                  onSettled={() => {
                    // The decided card leaves the row, so Change is offered
                    // again; the refreshed level and trail show the outcome.
                    setPending((current) => {
                      const next = { ...current }
                      delete next[channel.app]
                      return next
                    })
                    refresh()
                  }}
                />
              )}
            </For>
          </Show>
        </Show>
      </SettingsGroup>

      <SettingsGroup title={<T>Sending permission changes</T>}>
        <Show
          when={entries().length > 0}
          fallback={
            <p
              class="p-4 text-sm text-muted-foreground"
              data-testid="channel-privilege-audit-empty"
            >
              <T>No approved changes yet.</T>
            </p>
          }
        >
          <For each={entries()}>
            {(entry) => (
              <SettingsRow
                title={
                  <span data-channel-privilege-audit={entry.id}>
                    {t(msg("{{app}}: {{from}} → {{to}}"), {
                      app: entry.appName,
                      from: levelLabel(t, entry.previousLevel),
                      to: levelLabel(t, entry.newLevel),
                    })}
                  </span>
                }
                description={
                  <span class="block text-xs text-muted-foreground">
                    {[
                      formatDate(entry.createdAt),
                      entry.newLevel === "allowlisted_recipients"
                        ? entry.newRecipientCount === 1
                          ? t(msg("1 allowlisted chat"))
                          : t(msg("{{count}} allowlisted chats"), {
                              count: entry.newRecipientCount,
                            })
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                }
              />
            )}
          </For>
        </Show>
      </SettingsGroup>
    </>
  )
}
