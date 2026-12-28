import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { Radio } from "lucide-solid"
import {
  AlertTriangle,
  AtSign,
  Check,
  Clock,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Terminal,
  Trash2,
} from "@/components/shell/AppIcons"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type {
  BittensorDiscordConnection,
  ConfirmResult,
  SigningCommands,
} from "@/api/bittensorDiscord"
import type { ChatAgent } from "@/api/chatAgents"
import { normalizeKg } from "@/components/agents/agentMoveMerge"
import {
  companyGraphParentPath,
  type GraphSwitcherGroup,
  groupGraphSwitcherGraphs,
} from "@/components/graphSwitcherGraphs"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import {
  useBittensorDiscordConnections,
  useConfirmBittensorDiscordConnection,
  useDisconnectBittensorDiscordConnection,
  useStartBittensorDiscordChallenge,
  useTestBittensorDiscordWebhook,
  useUpdateBittensorDiscordConnection,
} from "@/hooks/useBittensorDiscord"
import { useChatAgents } from "@/hooks/useChatAgents"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useRetainedQueryData } from "@/hooks/useRetainedQueryData"
import {
  SettingsAppDialog,
  SettingsAppSection,
  type SettingsAppStatus,
  SettingsAppStatusPill,
} from "@/components/modals/Settings/SettingsAppShell"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { toUserFacingError } from "@/lib/errors"
import { latestQueryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"

type WizardStep = "configure" | "sign" | "verify"
type SigningTab = "coldkey" | "proxy" | "hardware" | "python"

const POLL_INTERVAL_MS = 4000

export const BittensorSubnetGlyph: Component<{ class?: string }> = (props) => (
  <div
    class={
      props.class ??
      "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-cyan-500/10 text-cyan-400"
    }
    aria-hidden="true"
  >
    <Radio class="h-5 w-5" />
  </div>
)

export interface BittensorDiscordPanelProps {
  active?: boolean
  inline?: boolean
  defaultNetuid?: number
  defaultAgentId?: string
  defaultKgId?: string
  authorName?: string
}

export interface BittensorDiscordDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

function computeBittensorOverallStatus(
  list: readonly BittensorDiscordConnection[]
): SettingsAppStatus {
  if (
    list.some(
      (c) =>
        Boolean(c.lastError) || (c.webhookHealth?.consecutive_failures ?? 0) > 0
    )
  ) {
    return "attention"
  }
  if (list.some((c) => c.status === "active")) return "connected"
  return "available"
}

function formatCountdown(remainingSeconds: number): string {
  if (remainingSeconds <= 0) return "0:00"
  const mins = Math.floor(remainingSeconds / 60)
  const secs = remainingSeconds % 60
  return `${mins}:${secs.toString().padStart(2, "0")}`
}

function formatShortTimestamp(iso?: string | null): string {
  if (!iso) return ""
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return iso
  return parsed.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

function spaceGroupLabel(
  group: GraphSwitcherGroup,
  t: ReturnType<typeof useT>
): string {
  switch (group.kind) {
    case "main":
      return t(msg("Personal Space"))
    case "personal":
      return t(msg("Your Spaces"))
    case "shared":
      return t(msg("Shared with me"))
    case "subscribed":
      return t(msg("Subscribed"))
    default:
      return group.label
  }
}

function spaceOptionLabel(
  graph: AccessibleKnowledgeGraph,
  t: ReturnType<typeof useT>
): string {
  if (graph.isMain) return t(msg("Personal Space"))
  const label = graph.name?.trim() || graph.alias
  const parent = companyGraphParentPath(graph)
  return parent ? `${parent} / ${label}` : label
}

function spaceSummaryLabel(
  kgId: string,
  graphs: readonly AccessibleKnowledgeGraph[],
  t: ReturnType<typeof useT>
): string {
  const normalized = normalizeKg(kgId)
  if (!normalized) return t(msg("Personal Space"))
  const graph = graphs.find((g) => g.kgID === normalized)
  if (!graph) return normalized
  if (graph.isMain) return t(msg("Personal Space"))
  const explicitName = graph.name?.trim()
  if (!explicitName) return graph.alias
  if (graph.isCompanyMain) return explicitName
  if (graph.companyID) {
    const company = graph.companyName?.trim() || graph.companySlug?.trim() || ""
    const parent = companyGraphParentPath(graph)
    return [company, parent, explicitName].filter(Boolean).join(" / ")
  }
  return explicitName
}

function normalizeAgentIdForSpace(
  agentId: string | undefined | null,
  kgId: string | undefined | null
): string {
  const trimmed = agentId?.trim() || "main"
  const normalizedKg = normalizeKg(kgId)
  if (normalizedKg && trimmed === `main:${normalizedKg}`) return "main"
  return trimmed
}

function buildAgentOptions(
  agents: readonly ChatAgent[] | undefined,
  mainLabel: string,
  kgId: string
): Array<{ id: string; name: string }> {
  const normalizedKg = normalizeKg(kgId)
  const spaceMainId = normalizedKg ? `main:${normalizedKg}` : ""
  const list = agents ?? []
  const mainAgent = list.find(
    (a) =>
      a.status !== "archived" &&
      a.status !== "deleted" &&
      (a.kind === "main" ||
        a.id === "main" ||
        (spaceMainId !== "" && a.id === spaceMainId))
  )
  const base: Array<{ id: string; name: string }> = [
    { id: "main", name: mainAgent?.name?.trim() || mainLabel },
  ]
  for (const a of list) {
    if (
      a.id &&
      a.id !== "main" &&
      a.id !== spaceMainId &&
      a.kind !== "main" &&
      a.status !== "archived" &&
      a.status !== "deleted"
    ) {
      base.push({ id: a.id, name: a.name?.trim() || a.id })
    }
  }
  return base
}

const SpaceSelect: Component<{
  value: string
  onChange: (kgId: string) => void
  groups: GraphSwitcherGroup[]
  graphs: readonly AccessibleKnowledgeGraph[]
  testId?: string
}> = (props) => {
  const t = useT()
  const normalizedValue = () => normalizeKg(props.value)
  const hasValueInOptions = createMemo(() => {
    const current = normalizedValue()
    if (!current) return true
    return props.groups.some((group) =>
      group.items.some((graph) => graph.kgID === current)
    )
  })

  return (
    <select
      value={normalizedValue()}
      data-testid={props.testId}
      onChange={(e) => props.onChange(normalizeKg(e.currentTarget.value))}
      class="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      <option value="" selected={normalizedValue() === ""}>
        {t(msg("Personal Space"))}
      </option>
      <For each={props.groups}>
        {(group) => (
          <optgroup label={spaceGroupLabel(group, t)}>
            <For each={group.items}>
              {(graph) => (
                <option
                  value={graph.kgID}
                  selected={graph.kgID === normalizedValue()}
                >
                  {spaceOptionLabel(graph, t)}
                </option>
              )}
            </For>
          </optgroup>
        )}
      </For>
      <Show when={!hasValueInOptions()}>
        <option value={normalizedValue()} selected>
          {spaceSummaryLabel(normalizedValue(), props.graphs, t)}
        </option>
      </Show>
    </select>
  )
}

const CopyCommandBlock: Component<{
  label: string
  command: string
  hint?: string
}> = (props) => {
  const t = useT()
  const [copied, setCopied] = createSignal(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => {
    if (timer) clearTimeout(timer)
  })

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(props.command)
    if (!ok) {
      toast.error(t(msg("Failed to copy to clipboard")))
      return
    }
    setCopied(true)
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => setCopied(false), 1800)
  }

  return (
    <div class="space-y-1.5">
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-medium text-muted-foreground">
          {props.label}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          class="h-7 gap-1.5 px-2.5 text-xs"
          onClick={() => void handleCopy()}
        >
          <Show when={copied()} fallback={<Copy class="h-3.5 w-3.5" />}>
            <Check class="h-3.5 w-3.5 text-emerald-500" />
          </Show>
          {copied() ? t(msg("Copied")) : t(msg("Copy"))}
        </Button>
      </div>
      <pre class="overflow-x-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs leading-relaxed text-foreground">
        <code>{props.command}</code>
      </pre>
      <Show when={props.hint}>
        <p class="text-xs text-muted-foreground">{props.hint}</p>
      </Show>
    </div>
  )
}

const ConnectedSubnetCard: Component<{
  connection: BittensorDiscordConnection
  dialogOpen: boolean
  accessibleGraphs: readonly AccessibleKnowledgeGraph[]
  writableSpaceGroups: GraphSwitcherGroup[]
  onResumeChallenge: (conn: BittensorDiscordConnection) => void
}> = (props) => {
  const t = useT()
  const { showConfirmationDialog } = useConfirmationDialog()
  const updateMut = useUpdateBittensorDiscordConnection()
  const testMut = useTestBittensorDiscordWebhook()
  const disconnectMut = useDisconnectBittensorDiscordConnection()

  const connectionKg = () => normalizeKg(props.connection.kgId)
  const connectionAgentsQuery = useChatAgents({
    enabled: () => props.dialogOpen,
    kg: connectionKg,
    dittoAgentsOnly: true,
  })
  const connectionAgentOptions = createMemo(() =>
    buildAgentOptions(
      latestQueryData(connectionAgentsQuery)?.agents,
      t(msg("Main Ditto")),
      connectionKg()
    )
  )

  const [editing, setEditing] = createSignal(false)
  const [selectedKg, setSelectedKg] = createSignal(connectionKg())
  const [agentId, setAgentId] = createSignal(
    normalizeAgentIdForSpace(props.connection.agentId, props.connection.kgId)
  )
  const [mentionRoleName, setMentionRoleName] = createSignal(
    props.connection.mentionRoleName || `SN${props.connection.netuid} Agent`
  )
  const [onlyWhenMentioned, setOnlyWhenMentioned] = createSignal(
    props.connection.onlyWhenMentioned
  )
  const [includeThreads, setIncludeThreads] = createSignal(
    props.connection.includeThreads
  )
  const [debounceMs, setDebounceMs] = createSignal(
    String(props.connection.debounceMs ?? 1500)
  )
  const [instructions, setInstructions] = createSignal(
    props.connection.instructions ?? ""
  )
  const [lastPingSummary, setLastPingSummary] = createSignal<string | null>(
    null
  )
  const [cardError, setCardError] = createSignal<string | null>(null)

  const editorAgentsQuery = useChatAgents({
    enabled: () => props.dialogOpen && editing(),
    kg: selectedKg,
    dittoAgentsOnly: true,
  })
  const editorAgentOptions = createMemo(() =>
    buildAgentOptions(
      latestQueryData(editorAgentsQuery)?.agents,
      t(msg("Main Ditto")),
      selectedKg()
    )
  )
  const hasSelectedEditorAgent = createMemo(() =>
    editorAgentOptions().some((a) => a.id === agentId())
  )

  createEffect(
    () => ({
      active: editing(),
      settled: editorAgentsQuery.isSuccess,
      erroredOtherSpace:
        editorAgentsQuery.isError && selectedKg() !== connectionKg(),
      options: editorAgentOptions(),
      current: agentId(),
    }),
    ({ active, settled, erroredOtherSpace, options, current }) => {
      if (!active || (!settled && !erroredOtherSpace)) return
      if (current !== "main" && !options.some((a) => a.id === current)) {
        setAgentId("main")
      }
    }
  )

  const openEditor = () => {
    const connKg = connectionKg()
    setSelectedKg(connKg)
    setAgentId(normalizeAgentIdForSpace(props.connection.agentId, connKg))
    setMentionRoleName(
      props.connection.mentionRoleName || `SN${props.connection.netuid} Agent`
    )
    setOnlyWhenMentioned(props.connection.onlyWhenMentioned)
    setIncludeThreads(props.connection.includeThreads)
    setDebounceMs(String(props.connection.debounceMs ?? 1500))
    setInstructions(props.connection.instructions ?? "")
    setCardError(null)
    setEditing(true)
  }

  const agentLabel = createMemo(() => {
    const rawId = props.connection.agentId || "main"
    const lookupId = normalizeAgentIdForSpace(rawId, connectionKg())
    const match = connectionAgentOptions().find((a) => a.id === lookupId)
    return match
      ? match.name
      : lookupId === "main"
        ? t(msg("Main Ditto"))
        : rawId
  })

  const spaceLabel = createMemo(() => {
    const kg = connectionKg()
    if (!kg) return ""
    const graph = props.accessibleGraphs.find((g) => g.kgID === kg)
    if (graph?.isMain) return ""
    return spaceSummaryLabel(kg, props.accessibleGraphs, t)
  })

  const health = () => props.connection.webhookHealth
  const isActive = () => props.connection.status === "active"
  const hasAttention = () =>
    Boolean(props.connection.lastError) ||
    (health()?.consecutive_failures ?? 0) > 0 ||
    props.connection.lastWebhookTestOk === false

  const pillStatus = (): SettingsAppStatus => {
    if (hasAttention()) return "attention"
    if (isActive()) return "connected"
    return "available"
  }

  const handleSave = async (e: Event) => {
    e.preventDefault()
    if (editorAgentsQuery.isPending || !hasSelectedEditorAgent()) return
    setCardError(null)
    const parsedDebounce = Number.parseInt(debounceMs(), 10)
    if (
      Number.isNaN(parsedDebounce) ||
      parsedDebounce < 0 ||
      parsedDebounce > 10000
    ) {
      setCardError(t(msg("Debounce must be between 0 and 10000 ms.")))
      return
    }
    try {
      await updateMut.mutate({
        connectionId: props.connection.id,
        input: {
          agentId: agentId(),
          kgId: normalizeKg(selectedKg()),
          mentionRoleName: mentionRoleName().trim(),
          onlyWhenMentioned: onlyWhenMentioned(),
          includeThreads: includeThreads(),
          debounceMs: parsedDebounce,
          instructions: instructions().trim(),
        },
      })
      toast.success(
        t(msg("SN{{netuid}} webhook settings synced."), {
          netuid: String(props.connection.netuid),
        })
      )
      setEditing(false)
    } catch (err) {
      setCardError(toUserFacingError(err).message)
    }
  }

  const handleTestPing = async () => {
    setCardError(null)
    setLastPingSummary(null)
    try {
      const res = await testMut.mutate(props.connection.id)
      if (res.test.ok) {
        const ms = Math.round(res.test.latency_ms)
        setLastPingSummary(
          t(msg("Webhook ping passed (HTTP {{code}} · {{ms}} ms)"), {
            code: String(res.test.status_code || 200),
            ms: String(ms),
          })
        )
      } else {
        setCardError(
          res.test.error ||
            t(msg("Webhook test returned HTTP {{code}}."), {
              code: String(res.test.status_code),
            })
        )
      }
    } catch (err) {
      setCardError(toUserFacingError(err).message)
    }
  }

  const handleDisconnect = () => {
    showConfirmationDialog({
      title: t(msg("Disconnect SN{{netuid}} Discord Gateway?"), {
        netuid: String(props.connection.netuid),
      }),
      content: () => (
        <p class="text-sm text-muted-foreground">
          <T>
            Ditto will delete the subnet webhook, remove the auto-created
            mention role, and revoke the gateway bearer token. You can reconnect
            at any time with a new Finney remark.
          </T>
        </p>
      ),
      confirmLabel: t(msg("Disconnect & revoke")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: async () => {
        try {
          await disconnectMut.mutate({
            connectionId: props.connection.id,
            deleteMentionRole: true,
          })
          toast.success(
            t(msg("SN{{netuid}} disconnected and token revoked."), {
              netuid: String(props.connection.netuid),
            })
          )
        } catch (err) {
          setCardError(toUserFacingError(err).message)
        }
      },
    })
  }

  return (
    <div class="space-y-3 rounded-xl border border-border bg-card/50 p-4">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0 space-y-1">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-semibold text-foreground">
              SN{props.connection.netuid}
            </span>
            <Show when={props.connection.channelName}>
              <Badge variant="secondary" class="font-mono text-xs">
                #{props.connection.channelName.replace(/^#/, "")}
              </Badge>
            </Show>
            <Show when={props.connection.subnetName}>
              <span class="text-xs text-muted-foreground">
                {props.connection.subnetName}
              </span>
            </Show>
            <SettingsAppStatusPill status={pillStatus()} />
          </div>

          <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>
              <T>Agent:</T>{" "}
              <span class="font-medium text-foreground">{agentLabel()}</span>
            </span>
            <Show when={spaceLabel()}>
              {(label) => (
                <span class="inline-flex items-center gap-1">
                  <span>
                    <T>Space</T>:
                  </span>{" "}
                  <Badge variant="outline" class="text-xs font-normal">
                    {label()}
                  </Badge>
                </span>
              )}
            </Show>
            <Show when={props.connection.mentionRoleName}>
              <span class="inline-flex items-center gap-1">
                <AtSign class="h-3 w-3" />
                <span class="font-medium text-foreground">
                  {props.connection.mentionRoleName}
                </span>
                <Show when={props.connection.mentionRoleId}>
                  <span class="font-mono opacity-75">
                    ({props.connection.mentionRoleId})
                  </span>
                </Show>
              </span>
            </Show>
            <span>
              {props.connection.onlyWhenMentioned
                ? t(msg("Mentions & replies only"))
                : t(msg("All channel messages"))}
            </span>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <Show when={!isActive() && props.connection.challengeRemark}>
            <Button
              type="button"
              size="sm"
              onClick={() => props.onResumeChallenge(props.connection)}
            >
              <T>Resume verification</T>
            </Button>
          </Show>
          <Show when={isActive()}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              class="gap-1.5"
              disabled={testMut.isPending}
              onClick={() => void handleTestPing()}
            >
              <Show
                when={testMut.isPending}
                fallback={<Send class="h-3.5 w-3.5" />}
              >
                <Loader2 class="h-3.5 w-3.5 animate-spin" />
              </Show>
              <T>Test ping</T>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => (editing() ? setEditing(false) : openEditor())}
            >
              {editing() ? t(msg("Close")) : t(msg("Configure"))}
            </Button>
          </Show>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            class="text-destructive hover:text-destructive"
            disabled={disconnectMut.isPending}
            onClick={handleDisconnect}
            aria-label={t(msg("Disconnect subnet"))}
          >
            <Trash2 class="h-4 w-4" />
          </Button>
        </div>
      </div>

      <Show when={isActive()}>
        <div class="grid grid-cols-2 gap-2 rounded-lg border border-border/70 bg-muted/20 p-2.5 text-xs sm:grid-cols-4">
          <div>
            <div class="text-muted-foreground">
              <T>Delivered</T>
            </div>
            <div class="font-semibold text-foreground">
              {health()?.total_delivered ?? 0}
            </div>
          </div>
          <div>
            <div class="text-muted-foreground">
              <T>Failed</T>
            </div>
            <div class="font-semibold text-foreground">
              {health()?.total_failed ?? 0}
            </div>
          </div>
          <div>
            <div class="text-muted-foreground">
              <T>Last delivery</T>
            </div>
            <div class="truncate font-medium text-foreground">
              {formatShortTimestamp(
                health()?.last_delivery_at ?? props.connection.lastEventAt
              ) || t(msg("Waiting"))}
            </div>
          </div>
          <div>
            <div class="text-muted-foreground">
              <T>Debounce</T>
            </div>
            <div class="font-medium text-foreground">
              {props.connection.debounceMs} ms
            </div>
          </div>
        </div>
      </Show>

      <Show when={lastPingSummary()}>
        {(msgText) => (
          <div class="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
            <ShieldCheck class="h-4 w-4 shrink-0" />
            <span>{msgText()}</span>
          </div>
        )}
      </Show>

      <Show when={cardError() || props.connection.lastError}>
        <div
          class="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          role="alert"
        >
          <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" />
          <span>{cardError() || props.connection.lastError}</span>
        </div>
      </Show>

      <Show when={editing()}>
        <form
          onSubmit={(e) => void handleSave(e)}
          class="space-y-3 border-t border-border pt-3"
        >
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="space-y-1 text-xs">
              <span class="font-medium text-muted-foreground">
                <T>Space</T>
              </span>
              <SpaceSelect
                value={selectedKg()}
                onChange={setSelectedKg}
                groups={props.writableSpaceGroups}
                graphs={props.accessibleGraphs}
                testId={`bittensor-card-space-${props.connection.id}`}
              />
            </label>

            <label class="space-y-1 text-xs">
              <span class="font-medium text-muted-foreground">
                <T>Target Ditto agent</T>
              </span>
              <select
                value={agentId()}
                data-testid={`bittensor-card-agent-${props.connection.id}`}
                onChange={(e) => setAgentId(e.currentTarget.value)}
                class="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <For each={editorAgentOptions()}>
                  {(agent) => (
                    <option value={agent.id} selected={agent.id === agentId()}>
                      {agent.name}
                    </option>
                  )}
                </For>
                <Show when={!hasSelectedEditorAgent()}>
                  <option value={agentId()} selected>
                    {agentId()}
                  </option>
                </Show>
              </select>
            </label>
          </div>

          <label class="block space-y-1 text-xs">
            <span class="font-medium text-muted-foreground">
              <T>Discord @mention role name</T>
            </span>
            <Input
              value={mentionRoleName()}
              onInput={(e) => setMentionRoleName(e.currentTarget.value)}
              placeholder={`SN${props.connection.netuid} Agent`}
            />
          </label>

          <div class="grid gap-3 sm:grid-cols-3">
            <div class="flex items-center justify-between rounded-lg border border-border px-3 py-2">
              <span class="text-xs font-medium">
                <T>Only when mentioned</T>
              </span>
              <Switch
                checked={onlyWhenMentioned()}
                onChange={setOnlyWhenMentioned}
              />
            </div>

            <div class="flex items-center justify-between rounded-lg border border-border px-3 py-2">
              <span class="text-xs font-medium">
                <T>Include threads</T>
              </span>
              <Switch checked={includeThreads()} onChange={setIncludeThreads} />
            </div>

            <label class="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-1.5 text-xs">
              <span class="font-medium">
                <T>Debounce (ms)</T>
              </span>
              <Input
                type="number"
                min={0}
                max={10000}
                value={debounceMs()}
                onInput={(e) => setDebounceMs(e.currentTarget.value)}
                class="h-7 w-24 text-right font-mono text-xs"
              />
            </label>
          </div>

          <label class="block space-y-1 text-xs">
            <span class="font-medium text-muted-foreground">
              <T>Standing agent instructions (optional)</T>
            </span>
            <Textarea
              rows={3}
              value={instructions()}
              onInput={(e) => setInstructions(e.currentTarget.value)}
              placeholder={t(
                msg(
                  "Voice, boundaries, when to stay silent, and when to kick off coding or ops tasks."
                )
              )}
            />
          </label>

          <div class="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setEditing(false)}
            >
              <T>Cancel</T>
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={
                updateMut.isPending ||
                editorAgentsQuery.isPending ||
                !hasSelectedEditorAgent()
              }
            >
              <Show when={updateMut.isPending}>
                <Loader2 class="mr-1.5 h-3.5 w-3.5 animate-spin" />
              </Show>
              <T>Save & sync webhook</T>
            </Button>
          </div>
        </form>
      </Show>
    </div>
  )
}

export const BittensorDiscordPanel: Component<BittensorDiscordPanelProps> = (
  props
) => {
  const t = useT()
  const isActive = () => props.active ?? true
  const initialNetuid = () =>
    props.defaultNetuid !== undefined ? String(props.defaultNetuid) : "118"
  const initialKg = () => normalizeKg(props.defaultKgId)
  const initialAgent = () =>
    normalizeAgentIdForSpace(props.defaultAgentId, initialKg())

  const connectionsQuery = useBittensorDiscordConnections({
    enabled: isActive,
    live: isActive,
  })
  const connectionsData = useRetainedQueryData(connectionsQuery)
  const connections = createMemo(() => connectionsData()?.connections ?? [])

  const accessibleGraphsQuery = useAccessibleKnowledgeGraphs()
  const accessibleGraphsData = useRetainedQueryData(accessibleGraphsQuery)
  const accessibleGraphs = createMemo(
    () =>
      accessibleGraphsData()?.knowledgeGraphs ??
      latestQueryData(accessibleGraphsQuery)?.knowledgeGraphs ??
      []
  )
  const writableSpaceGroups = createMemo(() =>
    groupGraphSwitcherGraphs(
      accessibleGraphs().filter(
        (g) => g.canWrite && !g.isMain && normalizeKg(g.kgID) !== ""
      )
    )
  )

  const startMut = useStartBittensorDiscordChallenge()
  const confirmMut = useConfirmBittensorDiscordConnection()

  // Wizard state
  const [showWizard, setShowWizard] = createSignal(Boolean(props.inline))
  const [step, setStep] = createSignal<WizardStep>("configure")
  const [netuidInput, setNetuidInput] = createSignal(initialNetuid())
  const [wizardKgId, setWizardKgId] = createSignal(initialKg())
  const [agentId, setAgentId] = createSignal(initialAgent())
  const [mentionRoleName, setMentionRoleName] = createSignal("")
  const [onlyWhenMentioned, setOnlyWhenMentioned] = createSignal(false)
  const [includeThreads, setIncludeThreads] = createSignal(true)
  const [debounceMs, setDebounceMs] = createSignal("1500")
  const [instructions, setInstructions] = createSignal("")

  const wizardAgentsQuery = useChatAgents({
    enabled: isActive,
    kg: wizardKgId,
    dittoAgentsOnly: true,
  })
  const wizardAgentOptions = createMemo(() =>
    buildAgentOptions(
      latestQueryData(wizardAgentsQuery)?.agents,
      t(msg("Main Ditto")),
      wizardKgId()
    )
  )
  const hasSelectedWizardAgent = createMemo(() =>
    wizardAgentOptions().some((a) => a.id === agentId())
  )

  createEffect(
    () => ({
      open: isActive(),
      settled: wizardAgentsQuery.isSuccess || wizardAgentsQuery.isError,
      options: wizardAgentOptions(),
      current: agentId(),
    }),
    ({ open, settled, options, current }) => {
      if (!open || !settled) return
      if (current !== "main" && !options.some((a) => a.id === current)) {
        setAgentId("main")
      }
    }
  )

  // Active challenge state
  const [activeConnectionId, setActiveConnectionId] = createSignal("")
  const [activeNetuid, setActiveNetuid] = createSignal<number>(
    props.defaultNetuid ?? 118
  )
  const [activeRemark, setActiveRemark] = createSignal("")
  const [activeExpiresAt, setActiveExpiresAt] = createSignal<string>("")
  const [activeCommands, setActiveCommands] =
    createSignal<SigningCommands | null>(null)
  const [signingTab, setSigningTab] = createSignal<SigningTab>("coldkey")
  const [nowMs, setNowMs] = createSignal(Date.now())

  // Polling / confirmation state
  const [polling, setPolling] = createSignal(false)
  const [pollAttempts, setPollAttempts] = createSignal(0)
  const [confirmResult, setConfirmResult] = createSignal<ConfirmResult | null>(
    null
  )
  const [wizardError, setWizardError] = createSignal<string | null>(null)

  const remainingSeconds = createMemo(() => {
    const exp = activeExpiresAt()
    if (!exp) return 0
    const ms = new Date(exp).getTime() - nowMs()
    return Math.max(0, Math.floor(ms / 1000))
  })

  // Live 1-second countdown ticker during Step 2 & Step 3.
  createEffect(
    () => isActive() && (step() === "sign" || step() === "verify"),
    (ticking) => {
      if (!ticking) return
      setNowMs(Date.now())
      const id = setInterval(() => setNowMs(Date.now()), 1000)
      return () => clearInterval(id)
    }
  )

  const checkFinalityOnce = async () => {
    const connId = activeConnectionId()
    if (!connId || confirmMut.isPending) return
    setWizardError(null)
    try {
      const res = await confirmMut.mutate(connId)
      setPollAttempts((n) => n + 1)
      setConfirmResult(res)
      if (res.status === "confirmed") {
        setPolling(false)
        toast.success(
          t(msg("SN{{netuid}} connected to Ditto!"), {
            netuid: String(res.connection.netuid),
          })
        )
      }
    } catch (err) {
      const verdict = toUserFacingError(err)
      if (remainingSeconds() <= 0 || !verdict.retryable) {
        setPolling(false)
      }
      setWizardError(verdict.message)
    }
  }

  // Auto-poll every 4s while in Step 3 waiting for Finney finalization.
  createEffect(
    () => isActive() && step() === "verify" && polling(),
    (active) => {
      if (!active) return
      const id = setInterval(() => {
        if (remainingSeconds() <= 0) {
          setPolling(false)
          setWizardError(
            t(
              msg(
                "Challenge expired before finalization. Generate a fresh challenge to continue."
              )
            )
          )
          return
        }
        void checkFinalityOnce()
      }, POLL_INTERVAL_MS)
      return () => clearInterval(id)
    }
  )

  // Reset transient state when panel becomes inactive; open wizard automatically when no subnets connected.
  createEffect(
    () => ({
      open: isActive(),
      count: connections().length,
      pending: connectionsQuery.isPending,
      wizardOpen: showWizard(),
    }),
    ({ open, count, pending, wizardOpen }) => {
      if (!open) {
        setPolling(false)
        setWizardError(null)
        return
      }
      if (!pending && count === 0 && !wizardOpen) {
        setShowWizard(true)
        setStep("configure")
      }
    }
  )

  const overallStatus = (): SettingsAppStatus =>
    computeBittensorOverallStatus(connections())

  const handleStartChallenge = async (e: Event) => {
    e.preventDefault()
    if (wizardAgentsQuery.isPending || !hasSelectedWizardAgent()) return
    setWizardError(null)
    const parsedNetuid = Number.parseInt(netuidInput().trim(), 10)
    if (
      Number.isNaN(parsedNetuid) ||
      parsedNetuid < 0 ||
      parsedNetuid > 65535
    ) {
      setWizardError(t(msg("Enter a valid subnet netuid between 0 and 65535.")))
      return
    }
    const parsedDebounce = Number.parseInt(debounceMs().trim(), 10)
    if (
      Number.isNaN(parsedDebounce) ||
      parsedDebounce < 0 ||
      parsedDebounce > 10000
    ) {
      setWizardError(t(msg("Debounce must be between 0 and 10000 ms.")))
      return
    }
    try {
      const selectedKg = normalizeKg(wizardKgId())
      const res = await startMut.mutate({
        netuid: parsedNetuid,
        agentId: agentId(),
        ...(selectedKg ? { kgId: selectedKg } : {}),
        mentionRoleName: mentionRoleName().trim() || `SN${parsedNetuid} Agent`,
        onlyWhenMentioned: onlyWhenMentioned(),
        includeThreads: includeThreads(),
        debounceMs: parsedDebounce,
        instructions: instructions().trim(),
      })
      setActiveConnectionId(res.connection.id)
      setActiveNetuid(res.netuid)
      setActiveRemark(res.remark)
      setActiveExpiresAt(res.expiresAt)
      setActiveCommands(res.signingCommands)
      setConfirmResult(null)
      setPollAttempts(0)
      setStep("sign")
    } catch (err) {
      setWizardError(toUserFacingError(err).message)
    }
  }

  const resumeChallenge = (conn: BittensorDiscordConnection) => {
    setActiveConnectionId(conn.id)
    setActiveNetuid(conn.netuid)
    setNetuidInput(String(conn.netuid))
    const connKg = normalizeKg(conn.kgId)
    setWizardKgId(connKg)
    setAgentId(normalizeAgentIdForSpace(conn.agentId, connKg))
    setActiveRemark(conn.challengeRemark)
    setActiveExpiresAt(conn.challengeExpiresAt ?? "")
    setActiveCommands(conn.signingCommands ?? null)
    setConfirmResult(null)
    setShowWizard(true)
    if (!conn.signingCommands) {
      setWizardError(
        t(
          msg(
            "Challenge expired or signing commands unavailable. Generate a fresh challenge to continue."
          )
        )
      )
      setStep("configure")
      return
    }
    setWizardError(null)
    setStep("sign")
  }

  const startVerifyPolling = () => {
    setStep("verify")
    setPolling(true)
    void checkFinalityOnce()
  }

  const startNewWizard = () => {
    setWizardError(null)
    setConfirmResult(null)
    setPolling(false)
    setNetuidInput(initialNetuid())
    setWizardKgId(initialKg())
    setAgentId(initialAgent())
    setStep("configure")
    setShowWizard(true)
  }

  const defaultRolePlaceholder = createMemo(() => {
    const n = Number.parseInt(netuidInput().trim(), 10)
    return Number.isNaN(n) ? "SN118 Agent" : `SN${n} Agent`
  })

  return (
    <div class="space-y-4">
      <Show when={props.inline}>
        <div class="flex items-start gap-3">
          <BittensorSubnetGlyph />
          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="text-sm font-semibold text-foreground">
                Bittensor Subnet Discord
              </h3>
              <SettingsAppStatusPill status={overallStatus()} />
            </div>
            <p class="text-xs text-muted-foreground">
              <T>
                Connect a Ditto agent to your official Bittensor subnet Discord
                channel via Finney ownership proof and signed HTTPS webhooks.
              </T>
              <Show when={props.authorName}>
                {(name) => (
                  <>
                    {" "}
                    <span>
                      <T>Default responder:</T>{" "}
                      <span class="font-medium text-foreground">{name()}</span>
                    </span>
                  </>
                )}
              </Show>
            </p>
          </div>
        </div>
      </Show>
      <Show when={connections().length > 0}>
        <SettingsAppSection
          title={<T>Connected subnets</T>}
          description={
            <T>
              Inbound messages arrive via HMAC-signed webhooks and wake your
              assigned Ditto agent in real time.
            </T>
          }
        >
          <div class="mb-3 flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              class="gap-1.5"
              disabled={connectionsQuery.isFetching}
              onClick={() => void connectionsQuery.refetch()}
            >
              <RefreshCw
                class={`h-3.5 w-3.5 ${connectionsQuery.isFetching ? "animate-spin" : ""}`}
              />
              <T>Refresh</T>
            </Button>
            <Show when={!showWizard()}>
              <Button
                type="button"
                size="sm"
                class="gap-1.5"
                onClick={startNewWizard}
              >
                <Plus class="h-3.5 w-3.5" />
                <T>Connect subnet</T>
              </Button>
            </Show>
          </div>
          <div class="space-y-3">
            <For each={connections()}>
              {(conn) => (
                <ConnectedSubnetCard
                  connection={conn}
                  dialogOpen={isActive()}
                  accessibleGraphs={accessibleGraphs()}
                  writableSpaceGroups={writableSpaceGroups()}
                  onResumeChallenge={resumeChallenge}
                />
              )}
            </For>
          </div>
        </SettingsAppSection>
      </Show>

      <Show when={showWizard() || connections().length === 0}>
        <SettingsAppSection
          title={<T>Guided Subnet Setup</T>}
          description={
            <T>
              Verify on-chain subnet ownership once with a 15-minute Finney
              remark. Ditto auto-configures your signed webhook, @Agent role,
              and runs a live test ping.
            </T>
          }
        >
          {/* Step indicator */}
          <div class="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div class="flex flex-wrap items-center gap-2">
              <Badge variant={step() === "configure" ? "default" : "secondary"}>
                1. <T>Subnet & Agent</T>
              </Badge>
              <span class="text-muted-foreground">→</span>
              <Badge variant={step() === "sign" ? "default" : "secondary"}>
                2. <T>Sign Finney Remark</T>
              </Badge>
              <span class="text-muted-foreground">→</span>
              <Badge variant={step() === "verify" ? "default" : "secondary"}>
                3. <T>Verify & Webhook Ping</T>
              </Badge>
            </div>
            <Show when={connections().length > 0}>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setPolling(false)
                  setShowWizard(false)
                }}
              >
                <T>Hide setup</T>
              </Button>
            </Show>
          </div>

          <Show when={wizardError()}>
            {(errText) => (
              <div
                class="mb-4 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
                role="alert"
              >
                <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" />
                <span>{errText()}</span>
              </div>
            )}
          </Show>

          {/* Step 1: Configure subnet & agent */}
          <Show when={step() === "configure"}>
            <form
              onSubmit={(e) => void handleStartChallenge(e)}
              class="space-y-4"
            >
              <div class="grid gap-3 sm:grid-cols-2">
                <label class="space-y-1 text-xs">
                  <span class="font-medium text-muted-foreground">
                    <T>Subnet Netuid</T>
                  </span>
                  <Input
                    type="number"
                    min={0}
                    max={65535}
                    value={netuidInput()}
                    onInput={(e) => setNetuidInput(e.currentTarget.value)}
                    placeholder="118"
                    required
                  />
                </label>

                <label class="space-y-1 text-xs">
                  <span class="font-medium text-muted-foreground">
                    <T>Discord @mention role name</T>
                  </span>
                  <Input
                    value={mentionRoleName()}
                    onInput={(e) => setMentionRoleName(e.currentTarget.value)}
                    placeholder={defaultRolePlaceholder()}
                  />
                </label>
              </div>

              <div class="grid gap-3 sm:grid-cols-2">
                <label class="space-y-1 text-xs">
                  <span class="font-medium text-muted-foreground">
                    <T>Space</T>
                  </span>
                  <SpaceSelect
                    value={wizardKgId()}
                    onChange={setWizardKgId}
                    groups={writableSpaceGroups()}
                    graphs={accessibleGraphs()}
                    testId="bittensor-wizard-space"
                  />
                </label>

                <label class="space-y-1 text-xs">
                  <span class="font-medium text-muted-foreground">
                    <T>Ditto Agent to drive this channel</T>
                  </span>
                  <select
                    value={agentId()}
                    data-testid="bittensor-wizard-agent"
                    onChange={(e) => setAgentId(e.currentTarget.value)}
                    class="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <For each={wizardAgentOptions()}>
                      {(agent) => (
                        <option
                          value={agent.id}
                          selected={agent.id === agentId()}
                        >
                          {agent.name}
                        </option>
                      )}
                    </For>
                    <Show when={!hasSelectedWizardAgent()}>
                      <option value={agentId()} selected>
                        {agentId()}
                      </option>
                    </Show>
                  </select>
                </label>
              </div>

              <label class="block space-y-1 text-xs sm:max-w-[calc(50%-0.375rem)]">
                <span class="font-medium text-muted-foreground">
                  <T>Message batch debounce (ms)</T>
                </span>
                <Input
                  type="number"
                  min={0}
                  max={10000}
                  value={debounceMs()}
                  onInput={(e) => setDebounceMs(e.currentTarget.value)}
                />
              </label>

              <div class="grid gap-3 sm:grid-cols-2">
                <div class="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
                  <div class="space-y-0.5 pr-2">
                    <div class="text-xs font-medium">
                      <T>Only when mentioned</T>
                    </div>
                    <div class="text-[11px] text-muted-foreground">
                      <T>Wake agent only on @role mentions or replies</T>
                    </div>
                  </div>
                  <Switch
                    checked={onlyWhenMentioned()}
                    onChange={setOnlyWhenMentioned}
                  />
                </div>

                <div class="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
                  <div class="space-y-0.5 pr-2">
                    <div class="text-xs font-medium">
                      <T>Include threads</T>
                    </div>
                    <div class="text-[11px] text-muted-foreground">
                      <T>Receive and reply inside channel threads</T>
                    </div>
                  </div>
                  <Switch
                    checked={includeThreads()}
                    onChange={setIncludeThreads}
                  />
                </div>
              </div>

              <label class="block space-y-1 text-xs">
                <span class="font-medium text-muted-foreground">
                  <T>Standing agent instructions (optional)</T>
                </span>
                <Textarea
                  rows={3}
                  value={instructions()}
                  onInput={(e) => setInstructions(e.currentTarget.value)}
                  placeholder={t(
                    msg(
                      "Example: Answer miner and validator questions concisely, link docs, and open Ditto coding tasks for reproducible bug reports."
                    )
                  )}
                />
              </label>

              <div class="flex justify-end">
                <Button
                  type="submit"
                  disabled={
                    startMut.isPending ||
                    wizardAgentsQuery.isPending ||
                    !hasSelectedWizardAgent()
                  }
                  class="gap-2"
                >
                  <Show
                    when={startMut.isPending}
                    fallback={<KeyRound class="h-4 w-4" />}
                  >
                    <Loader2 class="h-4 w-4 animate-spin" />
                  </Show>
                  <T>Generate Finney challenge</T>
                </Button>
              </div>
            </form>
          </Show>

          {/* Step 2: Copy-paste Finney signing commands + 15-min countdown */}
          <Show when={step() === "sign" && activeCommands()}>
            {(cmds) => (
              <div class="space-y-4">
                <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2.5">
                  <div class="flex items-center gap-2 text-xs">
                    <Clock class="h-4 w-4 text-cyan-500" />
                    <span class="font-medium">
                      SN{activeNetuid} <T>ownership challenge</T>
                    </span>
                  </div>
                  <Badge
                    variant={
                      remainingSeconds() <= 0
                        ? "destructive"
                        : remainingSeconds() < 120
                          ? "outline"
                          : "secondary"
                    }
                    class="font-mono text-xs"
                  >
                    {remainingSeconds() > 0
                      ? `${formatCountdown(remainingSeconds())} left`
                      : t(msg("Expired"))}
                  </Badge>
                </div>

                <CopyCommandBlock
                  label={t(msg("Challenge remark string"))}
                  command={activeRemark()}
                />

                {/* Signing method selector */}
                <div class="space-y-3">
                  <div class="flex flex-wrap gap-1.5" role="tablist">
                    <Button
                      type="button"
                      size="sm"
                      variant={
                        signingTab() === "coldkey" ? "default" : "outline"
                      }
                      class="h-8 gap-1.5 text-xs"
                      onClick={() => setSigningTab("coldkey")}
                    >
                      <Terminal class="h-3.5 w-3.5" />
                      <T>Owner Coldkey (btcli)</T>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={signingTab() === "proxy" ? "default" : "outline"}
                      class="h-8 text-xs"
                      onClick={() => setSigningTab("proxy")}
                    >
                      <T>Owner Proxy (ProxyType::Owner)</T>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={
                        signingTab() === "hardware" ? "default" : "outline"
                      }
                      class="h-8 text-xs"
                      onClick={() => setSigningTab("hardware")}
                    >
                      <T>Hardware Wallet</T>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={
                        signingTab() === "python" ? "default" : "outline"
                      }
                      class="h-8 text-xs"
                      onClick={() => setSigningTab("python")}
                    >
                      <T>Python SDK</T>
                    </Button>
                  </div>

                  <Show when={signingTab() === "coldkey"}>
                    <CopyCommandBlock
                      label={t(msg("Direct owner coldkey remark (btcli)"))}
                      command={cmds().ownerColdkeyBtcli}
                      hint={t(
                        msg(
                          "Replace <wallet_name> with your subnet owner coldkey wallet name on Finney."
                        )
                      )}
                    />
                  </Show>

                  <Show when={signingTab() === "proxy"}>
                    <div class="space-y-3">
                      <div class="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                        {cmds().ownerProxyNote}
                      </div>
                      <CopyCommandBlock
                        label={t(
                          msg(
                            "ProxyType::Owner via SubtensorModule.subnet_owner_remark (Python SDK — recommended)"
                          )
                        )}
                        command={cmds().ownerProxyPython}
                      />
                      <CopyCommandBlock
                        label={t(msg("btcli --proxy-for reference"))}
                        command={cmds().ownerProxyBtcli}
                      />
                    </div>
                  </Show>

                  <Show when={signingTab() === "hardware"}>
                    <div class="space-y-3">
                      <CopyCommandBlock
                        label={t(msg("Ledger hardware wallet"))}
                        command={cmds().hardwareLedgerBtcli}
                      />
                      <CopyCommandBlock
                        label={t(msg("Polkadot browser extension signer"))}
                        command={cmds().hardwareExtensionBtcli}
                      />
                    </div>
                  </Show>

                  <Show when={signingTab() === "python"}>
                    <CopyCommandBlock
                      label={t(
                        msg(
                          "Direct owner SubtensorModule.subnet_owner_remark (Python SDK)"
                        )
                      )}
                      command={cmds().pythonSdkDirect}
                    />
                  </Show>
                </div>

                <div class="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setStep("configure")}
                  >
                    <T>Back</T>
                  </Button>
                  <div class="flex items-center gap-2">
                    <Show when={remainingSeconds() <= 0}>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setStep("configure")}
                      >
                        <T>Generate fresh challenge</T>
                      </Button>
                    </Show>
                    <Button
                      type="button"
                      size="sm"
                      disabled={remainingSeconds() <= 0}
                      onClick={startVerifyPolling}
                    >
                      <T>I submitted the remark — verify & connect</T>
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </Show>

          {/* Step 3: Live finality polling & webhook auto-setup result */}
          <Show when={step() === "verify"}>
            <div class="space-y-4">
              <Show
                when={
                  confirmResult()?.status === "confirmed"
                    ? confirmResult()
                    : undefined
                }
                fallback={
                  <div class="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
                    <div class="flex items-center justify-between gap-3">
                      <div class="flex items-center gap-2.5">
                        <Show
                          when={polling() || confirmMut.isPending}
                          fallback={
                            <Clock class="h-4 w-4 text-muted-foreground" />
                          }
                        >
                          <Loader2 class="h-4 w-4 animate-spin text-cyan-500" />
                        </Show>
                        <div>
                          <div class="text-sm font-medium text-foreground">
                            <T>Waiting for Finney block finalization...</T>
                          </div>
                          <div class="text-xs text-muted-foreground">
                            SN{activeNetuid} ·{" "}
                            {formatCountdown(remainingSeconds())}{" "}
                            <T>remaining</T> · {pollAttempts()} <T>check(s)</T>
                          </div>
                        </div>
                      </div>
                      <div class="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={confirmMut.isPending}
                          onClick={() => void checkFinalityOnce()}
                        >
                          <T>Check now</T>
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setPolling(false)
                            setStep("sign")
                          }}
                        >
                          <T>View command</T>
                        </Button>
                      </div>
                    </div>
                  </div>
                }
              >
                {(confirmed) => (
                  <div class="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
                    <div class="flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                      <ShieldCheck class="h-5 w-5" />
                      <span>
                        SN{confirmed().connection.netuid}{" "}
                        <T>is live and connected to Ditto!</T>
                      </span>
                    </div>
                    <ul class="space-y-1.5 text-xs text-foreground">
                      <li class="flex items-center gap-2">
                        <Check class="h-3.5 w-3.5 text-emerald-500" />
                        <T>
                          On-chain ownership confirmed & bearer token encrypted
                          at rest
                        </T>
                      </li>
                      <li class="flex items-center gap-2">
                        <Check class="h-3.5 w-3.5 text-emerald-500" />
                        <span>
                          <T>Signed HTTPS webhook active</T>
                          <Show when={confirmed().connection.mentionRoleName}>
                            {" "}
                            · @{confirmed().connection.mentionRoleName}
                          </Show>
                        </span>
                      </li>
                      <Show when={confirmed().webhookTest?.ok}>
                        <li class="flex items-center gap-2">
                          <Check class="h-3.5 w-3.5 text-emerald-500" />
                          <span>
                            <T>Synthetic webhook test ping verified</T> (
                            {Math.round(
                              confirmed().webhookTest?.latency_ms ?? 0
                            )}{" "}
                            ms)
                          </span>
                        </li>
                      </Show>
                    </ul>
                    <Show when={confirmed().webhookWarning}>
                      <div class="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                        {confirmed().webhookWarning}
                      </div>
                    </Show>
                    <div class="flex justify-end">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          setShowWizard(false)
                          setStep("configure")
                        }}
                      >
                        <T>Done</T>
                      </Button>
                    </div>
                  </div>
                )}
              </Show>
            </div>
          </Show>
        </SettingsAppSection>
      </Show>
    </div>
  )
}

export const BittensorDiscordDialog: Component<BittensorDiscordDialogProps> = (
  props
) => {
  const connectionsQuery = useBittensorDiscordConnections({
    enabled: () => props.open,
    live: () => props.open,
  })
  const connectionsData = useRetainedQueryData(connectionsQuery)
  const overallStatus = (): SettingsAppStatus =>
    computeBittensorOverallStatus(connectionsData()?.connections ?? [])

  return (
    <SettingsAppDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      icon={<BittensorSubnetGlyph />}
      name="Bittensor Subnet Discord"
      description={
        <T>
          Connect a Ditto agent directly to your official Bittensor Discord
          subnet channel via the OpenTensor Subnet Discord Gateway — with live
          signed webhooks, @Agent mention role, and read access to #owners and
          all public channels.
        </T>
      }
      status={overallStatus()}
    >
      <BittensorDiscordPanel active={props.open} />
    </SettingsAppDialog>
  )
}

export default BittensorDiscordDialog
