import { type Accessor, createMemo, createSignal, For, Show } from "solid-js"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  FLAG_APPROVALS_PAGE_REDESIGN,
  FLAG_CHANNEL_PRIVILEGE_LEVELS,
  FLAG_MULTI_LEVEL_ALWAYS_APPROVE,
  FLAG_SPACE_CHAT_APP_READ_GATE,
} from "@/api/features"
import {
  listSpaceChatAppPermissions,
  listSpaceChatAppReadAudit,
  revokeSpaceChatAppPermission,
  type SpaceChatAppReadPermission,
  spaceChatAppPermissionsQueryKey,
  spaceChatAppReadAuditQueryKey,
} from "@/api/spaceChatAppPermissions"
import {
  consolidateStandingApprovals,
  formatStandingExpiry,
  formatStandingTargetLabel,
  groupStandingApprovalsByTool,
  isOpaqueRawTargetId,
  listStandingApprovalAudit,
  listStandingApprovals,
  revokeStandingApproval,
  standingApprovalAuditQueryKey,
  type StandingApprovalGrant,
  type StandingApprovalToolGroup,
  standingApprovalsQueryKey,
  standingGrantScopeLabel,
  standingTargetKindLabel,
} from "@/api/standingApprovals"
import {
  SettingsGroup,
  SettingsIntro,
  SettingsPage,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import ChannelPrivilegesSection from "./ChannelPrivilegesSection"
import { useAuth } from "@/hooks/useAuth"
import { useCachedFeature } from "@/hooks/useFeatures"
import { msg, T, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import {
  ChevronDown,
  Layers,
  Loader2,
  ShieldCheck,
  Trash2,
} from "@/components/shell/AppIcons"

function tryUseFeatureFlag(key: string): Accessor<boolean> {
  try {
    return useCachedFeature(key)
  } catch {
    return () => false
  }
}

function readKindLabel(kind: string): string {
  switch (kind) {
    case "tool":
      return "Chat app read"
    case "memory_search":
      return "Memory search"
    case "memory_fetch":
      return "Memory fetch"
    case "seed_recall":
      return "Seed recall"
    default:
      return kind
  }
}

function formatGrantDate(iso?: string | null): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  })
}

function formatTodayDate(): string {
  return new Date().toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  })
}

function formatAuditTime(iso?: string | null): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

interface PendingConsolidationDraft {
  groupKey: string
  actionKey: string
  actionLabel: string
  appName: string
  grantIds: string[]
  statement: string
  scopeLabel: string
  createdDate: string
  replacesCount: number
}

function summarizeGroupScope(group: StandingApprovalToolGroup): string {
  if (group.isFullyConsolidated) {
    return group.preview.scopeLabel
  }
  const labels = new Set(
    group.grants.map((grant) => standingGrantScopeLabel(grant).label)
  )
  if (labels.size === 1) {
    const [only] = labels
    return only
  }
  return "Mixed scopes"
}

export default function StandingApprovalsTabContent() {
  const t = useT()
  const auth = useAuth()
  const queryClient = useQueryClient()
  const multiLevelEnabled = tryUseFeatureFlag(FLAG_MULTI_LEVEL_ALWAYS_APPROVE)
  const redesignEnabled = tryUseFeatureFlag(FLAG_APPROVALS_PAGE_REDESIGN)
  const spaceChatReadGateEnabled = tryUseFeatureFlag(
    FLAG_SPACE_CHAT_APP_READ_GATE
  )
  const channelPrivilegesEnabled = tryUseFeatureFlag(
    FLAG_CHANNEL_PRIVILEGE_LEVELS
  )
  const [revokingId, setRevokingId] = createSignal<string | null>(null)
  const [revokingChatReadId, setRevokingChatReadId] = createSignal<
    string | null
  >(null)
  const [actionError, setActionError] = createSignal("")
  const [expandedOverrides, setExpandedOverrides] = createSignal<
    Record<string, boolean>
  >({})
  const [consolidationDraft, setConsolidationDraft] =
    createSignal<PendingConsolidationDraft | null>(null)
  const [consolidating, setConsolidating] = createSignal(false)
  const [consolidationError, setConsolidationError] = createSignal("")

  const grantsQuery = useQuery(() => ({
    queryKey: standingApprovalsQueryKey(auth.user()?.uid),
    enabled: !!auth.user()?.uid,
    staleTime: 0,
    queryFn: async () => {
      const res = await listStandingApprovals()
      if (res.err) throw res.err
      return res.ok
    },
  }))

  const auditQuery = useQuery(() => ({
    queryKey: standingApprovalAuditQueryKey(auth.user()?.uid),
    enabled: Boolean(auth.user()?.uid && multiLevelEnabled()),
    staleTime: 0,
    queryFn: async () => {
      const res = await listStandingApprovalAudit(50)
      if (res.err) throw res.err
      return res.ok
    },
  }))

  const chatReadPermsQuery = useQuery(() => ({
    queryKey: spaceChatAppPermissionsQueryKey(auth.user()?.uid),
    enabled: Boolean(auth.user()?.uid && spaceChatReadGateEnabled()),
    staleTime: 0,
    queryFn: async () => {
      const res = await listSpaceChatAppPermissions()
      if (res.err) throw res.err
      return res.ok
    },
  }))

  const chatReadAuditQuery = useQuery(() => ({
    queryKey: spaceChatAppReadAuditQueryKey(auth.user()?.uid),
    enabled: Boolean(auth.user()?.uid && spaceChatReadGateEnabled()),
    staleTime: 0,
    queryFn: async () => {
      const res = await listSpaceChatAppReadAudit(50)
      if (res.err) throw res.err
      return res.ok
    },
  }))

  const grants = () => queryData(grantsQuery) ?? []
  const auditEntries = () => queryData(auditQuery) ?? []
  const toolGroups = createMemo(() => groupStandingApprovalsByTool(grants()))
  const chatReadPermissions = () => queryData(chatReadPermsQuery) ?? []
  const chatReadAuditEntries = () => queryData(chatReadAuditQuery) ?? []

  const handleRevokeChatRead = async (perm: SpaceChatAppReadPermission) => {
    if (revokingChatReadId()) return
    const uid = auth.user()?.uid
    setRevokingChatReadId(perm.id)
    setActionError("")
    let res: Awaited<ReturnType<typeof revokeSpaceChatAppPermission>>
    try {
      res = await revokeSpaceChatAppPermission(perm.id)
    } catch (err) {
      setActionError(
        err instanceof Error && err.message
          ? err.message
          : t(msg("Couldn't revoke this chat-app read permission. Try again."))
      )
      if (uid) {
        void queryClient
          .invalidateQueries({
            queryKey: spaceChatAppPermissionsQueryKey(uid),
          })
          .catch(() => {})
      }
      return
    } finally {
      setRevokingChatReadId(null)
    }
    if (res.err) {
      setActionError(
        res.err.message ||
          t(msg("Couldn't revoke this chat-app read permission. Try again."))
      )
      if (uid) {
        void queryClient
          .invalidateQueries({
            queryKey: spaceChatAppPermissionsQueryKey(uid),
          })
          .catch(() => {})
      }
      return
    }
    if (!res.ok?.revoked) {
      setActionError(
        t(msg("Couldn't revoke this chat-app read permission. Try again."))
      )
      if (uid) {
        void queryClient
          .invalidateQueries({
            queryKey: spaceChatAppPermissionsQueryKey(uid),
          })
          .catch(() => {})
      }
      return
    }
    if (uid) {
      queryClient.setQueryData<SpaceChatAppReadPermission[]>(
        spaceChatAppPermissionsQueryKey(uid),
        (prev) => (prev ?? []).filter((item) => item.id !== perm.id)
      )
      void queryClient
        .invalidateQueries({ queryKey: spaceChatAppPermissionsQueryKey(uid) })
        .catch(() => {})
    }
    toast.success(
      t(
        msg(
          "Chat-app read permission revoked. This space will ask again before reading {{appName}}."
        ),
        { appName: perm.appName }
      )
    )
  }

  const isGroupExpanded = (group: StandingApprovalToolGroup): boolean => {
    const overrides = expandedOverrides()
    if (Object.prototype.hasOwnProperty.call(overrides, group.groupKey)) {
      return overrides[group.groupKey]
    }
    return group.count === 1
  }

  const toggleGroupExpanded = (group: StandingApprovalToolGroup) => {
    const next = !isGroupExpanded(group)
    setExpandedOverrides((prev) => ({
      ...prev,
      [group.groupKey]: next,
    }))
  }

  const openConsolidationDialog = (group: StandingApprovalToolGroup) => {
    if (!group.canConsolidate || consolidating()) return
    setConsolidationError("")
    setActionError("")
    // Detach into plain values so no Solid Query proxy enters local dialog state.
    setConsolidationDraft({
      groupKey: group.groupKey,
      actionKey: group.actionKey,
      actionLabel: group.actionLabel,
      appName: group.appName,
      grantIds: [...group.consolidateGrantIds],
      statement: group.preview.statement,
      scopeLabel: group.preview.scopeLabel,
      createdDate: formatTodayDate(),
      replacesCount: group.consolidateGrantIds.length,
    })
  }

  const closeConsolidationDialog = () => {
    if (consolidating()) return
    setConsolidationDraft(null)
    setConsolidationError("")
  }

  const handleConfirmConsolidation = async () => {
    const draft = consolidationDraft()
    if (!draft || consolidating()) return
    const uid = auth.user()?.uid
    setConsolidating(true)
    setConsolidationError("")
    setActionError("")
    let res: Awaited<ReturnType<typeof consolidateStandingApprovals>>
    try {
      res = await consolidateStandingApprovals({
        actionKey: draft.actionKey,
        grantIds: draft.grantIds,
        confirmed: true,
      })
    } catch (err) {
      setConsolidationError(
        err instanceof Error && err.message
          ? err.message
          : t(
              msg(
                "Couldn't consolidate these standing approvals. Your existing grants were not changed."
              )
            )
      )
      return
    } finally {
      setConsolidating(false)
    }
    if (res.err) {
      setConsolidationError(
        res.err.message ||
          t(
            msg(
              "Couldn't consolidate these standing approvals. Your existing grants were not changed."
            )
          )
      )
      return
    }
    if (!res.ok) {
      setActionError(
        t(
          msg(
            "Couldn't confirm whether these standing approvals were consolidated. Your list is being refreshed."
          )
        )
      )
      setConsolidationDraft(null)
      if (uid) {
        void queryClient
          .invalidateQueries({ queryKey: standingApprovalsQueryKey(uid) })
          .catch(() => {})
        void queryClient
          .invalidateQueries({ queryKey: standingApprovalAuditQueryKey(uid) })
          .catch(() => {})
      }
      return
    }
    const newGrant = res.ok.grant
    const replacedSet = new Set(res.ok.replacedGrantIds)
    if (uid) {
      queryClient.setQueryData<StandingApprovalGrant[]>(
        standingApprovalsQueryKey(uid),
        (prev) => {
          const remaining = (prev ?? []).filter(
            (item) => item.id !== newGrant.id && !replacedSet.has(item.id)
          )
          return [newGrant, ...remaining]
        }
      )
      void queryClient
        .invalidateQueries({ queryKey: standingApprovalsQueryKey(uid) })
        .catch(() => {})
      void queryClient
        .invalidateQueries({ queryKey: standingApprovalAuditQueryKey(uid) })
        .catch(() => {})
    }
    setExpandedOverrides((prev) => ({
      ...prev,
      [draft.groupKey]: true,
    }))
    setConsolidationDraft(null)
    toast.success(
      t(msg("Standing approvals consolidated for {{tool}}."), {
        tool: draft.actionLabel,
      })
    )
  }

  const handleRevoke = async (grant: StandingApprovalGrant) => {
    if (revokingId() || consolidating()) return
    const uid = auth.user()?.uid
    setRevokingId(grant.id)
    setActionError("")
    let res: Awaited<ReturnType<typeof revokeStandingApproval>>
    try {
      res = await revokeStandingApproval(grant.id)
    } catch (err) {
      setActionError(
        err instanceof Error && err.message
          ? err.message
          : t(msg("Couldn't revoke this standing approval. Try again."))
      )
      if (uid) {
        void queryClient
          .invalidateQueries({ queryKey: standingApprovalsQueryKey(uid) })
          .catch(() => {})
      }
      return
    } finally {
      setRevokingId(null)
    }
    if (res.err) {
      setActionError(
        res.err.message ||
          t(msg("Couldn't revoke this standing approval. Try again."))
      )
      if (uid) {
        void queryClient
          .invalidateQueries({ queryKey: standingApprovalsQueryKey(uid) })
          .catch(() => {})
      }
      return
    }
    if (uid) {
      queryClient.setQueryData<StandingApprovalGrant[]>(
        standingApprovalsQueryKey(uid),
        (prev) => (prev ?? []).filter((item) => item.id !== grant.id)
      )
      void queryClient
        .invalidateQueries({ queryKey: standingApprovalsQueryKey(uid) })
        .catch(() => {})
    }
    toast.success(
      t(
        msg(
          "Standing approval revoked. Future matching actions will ask for approval again."
        )
      )
    )
  }

  const formatTargetDisplay = (grant: StandingApprovalGrant): string => {
    const summary = grant.scopeSummary?.trim() || ""
    if (
      summary &&
      !isOpaqueRawTargetId(summary) &&
      (grant.scopeLevel === "tool" || grant.scopeLevel === "category")
    ) {
      return summary
    }
    const raw = grant.targetLabel?.trim() || grant.targetValue?.trim() || ""
    if (!raw) return ""
    const human = formatStandingTargetLabel({
      targetKind: grant.targetKind,
      targetLabel: raw,
      appName: grant.appName,
      actionKey: grant.actionKey,
    })
    return `${standingTargetKindLabel(grant.targetKind)}: ${human}`
  }

  const formatMetaLine = (grant: StandingApprovalGrant): string => {
    const parts: string[] = []
    const created = formatGrantDate(grant.createdAt)
    if (created) {
      parts.push(t(msg("Created {{date}}"), { date: created }))
    }
    parts.push(formatStandingExpiry(grant.expiresAt))
    if (grant.useCount > 0) {
      parts.push(
        grant.useCount === 1
          ? t(msg("Used once"))
          : t(msg("Used {{count}} times"), {
              count: grant.useCount,
            })
      )
    }
    return parts.join(" · ")
  }

  return (
    <SettingsPage>
      <SettingsIntro
        title={<T>Standing approvals</T>}
        description={
          <Show
            when={redesignEnabled()}
            fallback={
              <T>
                Actions you chose to always approve after approving them once.
                Each approval is scoped narrowly to one action type and target,
                and revoking takes effect immediately.
              </T>
            }
          >
            <T>
              Standing approvals grouped by tool. Check each grant's scope,
              consolidate per-thread grants when you want tool-wide access, or
              revoke any grant immediately.
            </T>
          </Show>
        }
      />

      <Show when={actionError()}>
        <p class="text-sm text-destructive" role="alert">
          {actionError()}
        </p>
      </Show>

      <SettingsGroup title={<T>Active standing approvals</T>}>
        <Show
          when={!grantsQuery.isPending}
          fallback={
            <div class="space-y-2 p-4" data-testid="standing-approvals-loading">
              <Skeleton class="h-12 w-full" />
              <Skeleton class="h-12 w-full" />
            </div>
          }
        >
          <Show
            when={!grantsQuery.isError}
            fallback={
              <div class="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <p class="text-sm text-muted-foreground">
                  <T>Couldn't load your standing approvals.</T>
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  class="w-full sm:w-auto"
                  onClick={() => void grantsQuery.refetch()}
                >
                  <T>Try again</T>
                </Button>
              </div>
            }
          >
            <Show
              when={grants().length > 0}
              fallback={
                <div
                  class="flex flex-col items-start gap-1.5 p-4 text-sm text-muted-foreground"
                  data-testid="standing-approvals-empty"
                >
                  <div class="flex items-center gap-2 font-medium text-foreground">
                    <ShieldCheck size={16} aria-hidden="true" />
                    <T>No standing approvals yet</T>
                  </div>
                  <p>
                    <T>
                      When you approve an action card in chat and choose Always
                      approve, it appears here so you can review or revoke it at
                      any time.
                    </T>
                  </p>
                </div>
              }
            >
              <Show
                when={redesignEnabled()}
                fallback={
                  <For each={grants()}>
                    {(grant) => {
                      const targetDisplay = () => formatTargetDisplay(grant)
                      const metaLine = () => formatMetaLine(grant)
                      const isBusy = () => revokingId() === grant.id

                      return (
                        <SettingsRow
                          data-standing-grant-id={grant.id}
                          title={
                            <span class="flex flex-wrap items-center gap-2">
                              <span>{grant.actionLabel}</span>
                              <Show when={grant.appName}>
                                {(app) => (
                                  <Badge
                                    variant="secondary"
                                    class="text-[11px]"
                                  >
                                    {app()}
                                  </Badge>
                                )}
                              </Show>
                              <Show when={grant.destructive}>
                                <Badge
                                  variant="destructive"
                                  class="text-[11px]"
                                >
                                  <T>Destructive</T>
                                </Badge>
                              </Show>
                              <Show when={grant.outbound}>
                                <Badge variant="outline" class="text-[11px]">
                                  <T>Outbound</T>
                                </Badge>
                              </Show>
                            </span>
                          }
                          description={
                            <span class="block space-y-0.5">
                              <Show when={targetDisplay()}>
                                {(target) => (
                                  <span class="block font-medium text-foreground/90">
                                    {target()}
                                  </span>
                                )}
                              </Show>
                              <Show when={metaLine()}>
                                {(meta) => (
                                  <span class="block text-xs text-muted-foreground">
                                    {meta()}
                                  </span>
                                )}
                              </Show>
                              <Show when={grant.pausedReason}>
                                {(reason) => (
                                  <span
                                    class="block text-xs text-[var(--status-warning)]"
                                    data-grant-paused={grant.id}
                                  >
                                    {reason()}
                                  </span>
                                )}
                              </Show>
                            </span>
                          }
                          action={
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={revokingId() !== null}
                              onClick={() => void handleRevoke(grant)}
                              data-revoke-grant={grant.id}
                            >
                              <Show
                                when={isBusy()}
                                fallback={
                                  <>
                                    <Trash2 size={14} aria-hidden="true" />{" "}
                                    <T>Revoke</T>
                                  </>
                                }
                              >
                                <Loader2
                                  size={14}
                                  class="animate-spin"
                                  aria-hidden="true"
                                />{" "}
                                <T>Revoking…</T>
                              </Show>
                            </Button>
                          }
                        />
                      )
                    }}
                  </For>
                }
              >
                <div
                  class="divide-y divide-border"
                  data-testid="standing-approvals-grouped"
                >
                  <For each={toolGroups()}>
                    {(group) => {
                      const expanded = () => isGroupExpanded(group)
                      const panelId = `standing-group-${group.groupKey.replace(/[^a-zA-Z0-9_-]/g, "_")}`
                      const scopeSummary = () => summarizeGroupScope(group)

                      return (
                        <section
                          class="bg-transparent"
                          data-approval-tool-group={group.actionKey}
                          aria-label={group.actionLabel}
                        >
                          <div class="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                            <button
                              type="button"
                              class="group flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-3 rounded-md text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                              aria-expanded={expanded() ? "true" : "false"}
                              aria-controls={panelId}
                              data-toggle-tool-group={group.actionKey}
                              onClick={() => toggleGroupExpanded(group)}
                            >
                              <span class="min-w-0 flex-1 space-y-1">
                                <span class="flex flex-wrap items-center gap-2">
                                  <span class="text-sm font-semibold text-foreground">
                                    {group.actionLabel}
                                  </span>
                                  <Badge
                                    variant="secondary"
                                    class="tabular-nums text-[11px]"
                                    data-group-count={group.actionKey}
                                  >
                                    {group.count === 1
                                      ? t(msg("1 grant"))
                                      : t(msg("{{count}} grants"), {
                                          count: group.count,
                                        })}
                                  </Badge>
                                  <Show when={group.appName}>
                                    <Badge
                                      variant="outline"
                                      class="text-[11px]"
                                    >
                                      {group.appName}
                                    </Badge>
                                  </Show>
                                </span>
                                <span class="block text-xs text-muted-foreground">
                                  {scopeSummary()}
                                </span>
                              </span>
                              <ChevronDown
                                size={16}
                                aria-hidden="true"
                                class={`shrink-0 text-muted-foreground transition-transform duration-150 ${
                                  expanded() ? "rotate-180" : ""
                                }`}
                              />
                            </button>

                            <Show when={group.canConsolidate}>
                              <div class="flex shrink-0 items-center sm:pl-2">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  class="w-full sm:w-auto"
                                  disabled={
                                    revokingId() !== null || consolidating()
                                  }
                                  onClick={() => openConsolidationDialog(group)}
                                  data-consolidate-tool={group.actionKey}
                                >
                                  <Layers size={14} aria-hidden="true" />{" "}
                                  <T>Consolidate</T>
                                </Button>
                              </div>
                            </Show>
                          </div>

                          <Show when={expanded()}>
                            <ul
                              id={panelId}
                              class="divide-y divide-border/70 border-t border-border/70 bg-muted/20"
                              data-group-list={group.actionKey}
                            >
                              <For each={group.grants}>
                                {(grant) => {
                                  const scopeInfo = () =>
                                    standingGrantScopeLabel(grant)
                                  const targetDisplay = () =>
                                    formatTargetDisplay(grant)
                                  const metaLine = () => formatMetaLine(grant)
                                  const isBusy = () => revokingId() === grant.id
                                  const consolidatedDetail = () => {
                                    if (
                                      grant.scopeLevel !== "tool" &&
                                      grant.targetKind !== "tool"
                                    ) {
                                      return ""
                                    }
                                    const label = grant.consolidated
                                      ? group.preview.scopeLabel
                                      : formatStandingTargetLabel({
                                          targetKind: grant.targetKind,
                                          targetLabel:
                                            grant.targetLabel ??
                                            grant.targetValue,
                                          appName: grant.appName,
                                          actionKey: grant.actionKey,
                                        })
                                    return label
                                      ? t(msg("Scope: {{scope}}"), {
                                          scope: label,
                                        })
                                      : ""
                                  }

                                  return (
                                    <li
                                      class="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                                      data-standing-grant-id={grant.id}
                                    >
                                      <div class="min-w-0 flex-1 space-y-1">
                                        <div class="flex flex-wrap items-center gap-1.5">
                                          <Badge
                                            variant={
                                              scopeInfo().kind ===
                                              "account_wide"
                                                ? "default"
                                                : "secondary"
                                            }
                                            class="text-[11px]"
                                            data-standing-scope-badge={
                                              scopeInfo().kind
                                            }
                                          >
                                            {scopeInfo().label}
                                          </Badge>
                                          <Show when={grant.destructive}>
                                            <Badge
                                              variant="destructive"
                                              class="text-[11px]"
                                            >
                                              <T>Destructive</T>
                                            </Badge>
                                          </Show>
                                          <Show
                                            when={
                                              grant.outbound &&
                                              !grant.consolidated
                                            }
                                          >
                                            <Badge
                                              variant="outline"
                                              class="text-[11px]"
                                            >
                                              <T>Outbound</T>
                                            </Badge>
                                          </Show>
                                        </div>
                                        <Show when={targetDisplay()}>
                                          {(target) => (
                                            <p class="text-sm font-medium text-foreground">
                                              {target()}
                                            </p>
                                          )}
                                        </Show>
                                        <Show when={consolidatedDetail()}>
                                          {(detail) => (
                                            <p class="text-xs text-muted-foreground">
                                              {detail()}
                                            </p>
                                          )}
                                        </Show>
                                        <Show when={metaLine()}>
                                          {(meta) => (
                                            <p class="text-xs tabular-nums text-muted-foreground">
                                              {meta()}
                                            </p>
                                          )}
                                        </Show>
                                        <Show when={grant.pausedReason}>
                                          {(reason) => (
                                            <p
                                              class="text-xs text-[var(--status-warning)]"
                                              data-grant-paused={grant.id}
                                            >
                                              {reason()}
                                            </p>
                                          )}
                                        </Show>
                                      </div>

                                      <div class="shrink-0">
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          class="w-full sm:w-auto"
                                          disabled={
                                            revokingId() !== null ||
                                            consolidating()
                                          }
                                          onClick={() =>
                                            void handleRevoke(grant)
                                          }
                                          data-revoke-grant={grant.id}
                                        >
                                          <Show
                                            when={isBusy()}
                                            fallback={
                                              <>
                                                <Trash2
                                                  size={14}
                                                  aria-hidden="true"
                                                />{" "}
                                                <T>Revoke</T>
                                              </>
                                            }
                                          >
                                            <Loader2
                                              size={14}
                                              class="animate-spin"
                                              aria-hidden="true"
                                            />{" "}
                                            <T>Revoking…</T>
                                          </Show>
                                        </Button>
                                      </div>
                                    </li>
                                  )
                                }}
                              </For>
                            </ul>
                          </Show>
                        </section>
                      )
                    }}
                  </For>
                </div>
              </Show>
            </Show>
          </Show>
        </Show>
      </SettingsGroup>

      <Dialog
        open={consolidationDraft() !== null}
        onOpenChange={(open) => {
          if (!open) closeConsolidationDialog()
        }}
      >
        <DialogContent
          class="max-w-md"
          data-testid="consolidate-approvals-dialog"
        >
          <Show when={consolidationDraft()}>
            {(draft) => (
              <>
                <DialogHeader>
                  <DialogTitle>
                    {t(msg("Consolidate {{tool}} approvals?"), {
                      tool: draft().actionLabel,
                    })}
                  </DialogTitle>
                  <DialogDescription>
                    <T>
                      Review what this standing approval covers before
                      confirming. Nothing changes until you confirm.
                    </T>
                  </DialogDescription>
                </DialogHeader>

                <div class="space-y-3">
                  <div class="rounded-lg border border-border bg-muted/40 p-3">
                    <p
                      class="text-sm font-medium text-foreground"
                      data-testid="consolidation-statement"
                    >
                      {draft().statement}
                    </p>
                  </div>

                  <dl class="grid grid-cols-1 gap-2 rounded-lg border border-border/70 p-3 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-4">
                    <dt class="text-xs font-medium text-muted-foreground sm:self-center">
                      <T>Tool</T>
                    </dt>
                    <dd class="font-medium text-foreground">
                      {draft().actionLabel}
                      <Show when={draft().appName}>
                        {" "}
                        <span class="text-xs font-normal text-muted-foreground">
                          ({draft().appName})
                        </span>
                      </Show>
                    </dd>

                    <dt class="text-xs font-medium text-muted-foreground sm:self-center">
                      <T>Scope</T>
                    </dt>
                    <dd class="font-medium text-foreground">
                      {draft().scopeLabel}
                    </dd>

                    <dt class="text-xs font-medium text-muted-foreground sm:self-center">
                      <T>Created</T>
                    </dt>
                    <dd class="tabular-nums text-foreground">
                      {draft().createdDate}
                    </dd>

                    <dt class="text-xs font-medium text-muted-foreground sm:self-center">
                      <T>Duration</T>
                    </dt>
                    <dd class="text-foreground">
                      <T>Until revoked</T>
                    </dd>

                    <dt class="text-xs font-medium text-muted-foreground sm:self-center">
                      <T>Replaces</T>
                    </dt>
                    <dd class="tabular-nums text-foreground">
                      {draft().replacesCount === 1
                        ? t(msg("1 existing grant"))
                        : t(msg("{{count}} existing grants"), {
                            count: draft().replacesCount,
                          })}
                    </dd>
                  </dl>

                  <p class="text-xs text-muted-foreground">
                    <T>
                      Existing grants are removed only after the new standing
                      approval is saved. You can revoke it at any time to
                      require approval again.
                    </T>
                  </p>

                  <Show when={consolidationError()}>
                    <p
                      class="text-sm text-destructive"
                      role="alert"
                      data-testid="consolidation-error"
                    >
                      {consolidationError()}
                    </p>
                  </Show>
                </div>

                <DialogFooter>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={consolidating()}
                    onClick={closeConsolidationDialog}
                  >
                    <T>Cancel</T>
                  </Button>
                  <Button
                    size="sm"
                    disabled={consolidating()}
                    onClick={() => void handleConfirmConsolidation()}
                    data-testid="confirm-consolidation-button"
                  >
                    <Show
                      when={consolidating()}
                      fallback={<T>Confirm consolidation</T>}
                    >
                      <Loader2
                        size={14}
                        class="animate-spin"
                        aria-hidden="true"
                      />{" "}
                      <T>Consolidating…</T>
                    </Show>
                  </Button>
                </DialogFooter>
              </>
            )}
          </Show>
        </DialogContent>
      </Dialog>

      <Show when={channelPrivilegesEnabled()}>
        <ChannelPrivilegesSection />
      </Show>

      <Show when={spaceChatReadGateEnabled()}>
        <SettingsGroup title={<T>Space chat-app read permissions</T>}>
          <Show
            when={!chatReadPermsQuery.isPending}
            fallback={
              <div
                class="space-y-2 p-4"
                data-testid="space-chat-read-perms-loading"
              >
                <Skeleton class="h-12 w-full" />
              </div>
            }
          >
            <Show
              when={!chatReadPermsQuery.isError}
              fallback={
                <div class="flex items-center justify-between gap-3 p-4">
                  <p class="text-sm text-muted-foreground">
                    <T>Couldn't load your space chat-app read permissions.</T>
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void chatReadPermsQuery.refetch()}
                  >
                    <T>Try again</T>
                  </Button>
                </div>
              }
            >
              <Show
                when={chatReadPermissions().length > 0}
                fallback={
                  <div
                    class="flex flex-col items-start gap-1.5 p-4 text-sm text-muted-foreground"
                    data-testid="space-chat-read-perms-empty"
                  >
                    <div class="flex items-center gap-2 font-medium text-foreground">
                      <ShieldCheck size={16} aria-hidden="true" />
                      <T>No shared-space chat-app read permissions</T>
                    </div>
                    <p>
                      <T>
                        When you allow a shared space to read messages from a
                        chat app (WhatsApp, Telegram, Discord, Slack, Google
                        Messages, or GroupMe), it appears here so you can revoke
                        access immediately.
                      </T>
                    </p>
                  </div>
                }
              >
                <For each={chatReadPermissions()}>
                  {(perm) => {
                    const isBusy = () => revokingChatReadId() === perm.id
                    const metaLine = () => {
                      const parts: string[] = []
                      const created = formatGrantDate(perm.createdAt)
                      if (created) {
                        parts.push(
                          t(msg("Granted {{date}}"), { date: created })
                        )
                      }
                      parts.push(
                        perm.grantMode === "always"
                          ? t(msg("Until revoked"))
                          : t(msg("Current conversation"))
                      )
                      if (perm.useCount > 0) {
                        parts.push(
                          perm.useCount === 1
                            ? t(msg("Used once"))
                            : t(msg("Used {{count}} times"), {
                                count: perm.useCount,
                              })
                        )
                      }
                      return parts.join(" · ")
                    }

                    return (
                      <SettingsRow
                        data-space-chat-read-perm-id={perm.id}
                        title={
                          <span class="flex flex-wrap items-center gap-2">
                            <span>{perm.spaceName}</span>
                            <Badge variant="secondary" class="text-[11px]">
                              {perm.appName}
                            </Badge>
                            <Badge variant="outline" class="text-[11px]">
                              {perm.grantMode === "always" ? (
                                <T>Always allow</T>
                              ) : (
                                <T>Allow once</T>
                              )}
                            </Badge>
                          </span>
                        }
                        description={
                          <span class="block text-xs text-muted-foreground">
                            {metaLine()}
                          </span>
                        }
                        action={
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={revokingChatReadId() !== null}
                            onClick={() => void handleRevokeChatRead(perm)}
                            data-revoke-chat-read-perm={perm.id}
                          >
                            <Show
                              when={isBusy()}
                              fallback={
                                <>
                                  <Trash2 size={14} aria-hidden="true" />{" "}
                                  <T>Revoke</T>
                                </>
                              }
                            >
                              <Loader2
                                size={14}
                                class="animate-spin"
                                aria-hidden="true"
                              />{" "}
                              <T>Revoking…</T>
                            </Show>
                          </Button>
                        }
                      />
                    )
                  }}
                </For>
              </Show>
            </Show>
          </Show>
        </SettingsGroup>

        <SettingsGroup title={<T>Recent chat-app reads in shared spaces</T>}>
          <Show
            when={!chatReadAuditQuery.isPending}
            fallback={
              <div
                class="space-y-2 p-4"
                data-testid="space-chat-read-audit-loading"
              >
                <Skeleton class="h-10 w-full" />
              </div>
            }
          >
            <Show
              when={!chatReadAuditQuery.isError}
              fallback={
                <div class="flex items-center justify-between gap-3 p-4">
                  <p class="text-sm text-muted-foreground">
                    <T>Couldn't load recent chat-app read activity.</T>
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void chatReadAuditQuery.refetch()}
                  >
                    <T>Try again</T>
                  </Button>
                </div>
              }
            >
              <Show
                when={chatReadAuditEntries().length > 0}
                fallback={
                  <p
                    class="p-4 text-sm text-muted-foreground"
                    data-testid="space-chat-read-audit-empty"
                  >
                    <T>
                      No shared-space chat-app reads recorded yet. Every read
                      under a permission logs the space, app, actor, and time
                      without message content.
                    </T>
                  </p>
                }
              >
                <For each={chatReadAuditEntries()}>
                  {(entry) => (
                    <SettingsRow
                      data-space-chat-read-audit-id={entry.id}
                      title={
                        <span class="flex flex-wrap items-center gap-2">
                          <span>{entry.spaceName}</span>
                          <Badge variant="secondary" class="text-[11px]">
                            {entry.appName}
                          </Badge>
                        </span>
                      }
                      description={
                        <span class="block text-xs text-muted-foreground">
                          {[
                            entry.actorName ||
                              (entry.actorUid === auth.user()?.uid
                                ? t(msg("You"))
                                : entry.actorUid),
                            readKindLabel(entry.readKind),
                            entry.toolName || undefined,
                            formatAuditTime(entry.createdAt),
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      }
                    />
                  )}
                </For>
              </Show>
            </Show>
          </Show>
        </SettingsGroup>
      </Show>

      <Show when={multiLevelEnabled()}>
        <SettingsGroup title={<T>Recent auto-approved actions</T>}>
          <Show
            when={!auditQuery.isPending}
            fallback={
              <div class="space-y-2 p-4" data-testid="standing-audit-loading">
                <Skeleton class="h-10 w-full" />
              </div>
            }
          >
            <Show when={auditQuery.isError}>
              <div
                class="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                data-testid="standing-audit-error"
              >
                <p class="text-sm text-muted-foreground">
                  <T>Couldn't load recent auto-approved actions.</T>
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  class="w-full sm:w-auto"
                  onClick={() => void auditQuery.refetch()}
                >
                  <T>Try again</T>
                </Button>
              </div>
            </Show>
            <Show
              when={auditEntries().length > 0}
              fallback={
                <Show when={!auditQuery.isError}>
                  <p
                    class="p-4 text-sm text-muted-foreground"
                    data-testid="standing-audit-empty"
                  >
                    <T>
                      No actions have been auto-approved yet. When a rule runs
                      an action automatically, it appears here with the tool,
                      target, rule ID, and time.
                    </T>
                  </p>
                </Show>
              }
            >
              <For each={auditEntries()}>
                {(entry) => (
                  <SettingsRow
                    data-standing-audit-id={entry.id}
                    title={
                      <span>{entry.actionLabel?.trim() || entry.tool}</span>
                    }
                    description={
                      <span class="block text-xs text-muted-foreground">
                        {[
                          entry.target,
                          formatAuditTime(entry.time),
                          `Rule ${entry.ruleId.slice(0, 8)}`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    }
                  />
                )}
              </For>
            </Show>
          </Show>
        </SettingsGroup>
      </Show>
    </SettingsPage>
  )
}
