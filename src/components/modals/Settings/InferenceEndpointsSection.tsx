import { serviceURL } from "@/lib/previewEnvironment"
import { useQueryClient } from "@tanstack/solid-query"
import {
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Download,
  ExternalLink,
  KeyRound,
  Plus,
  Server,
  Trash2,
} from "lucide-solid"
import {
  type Accessor,
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onMount,
  type Setter,
  Show,
  Switch as SolidSwitch,
  untrack,
} from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { toast } from "sonner-solid"
import { hasErrorStatus } from "@/types/errors"
import {
  getInferenceTraceContent,
  INFERENCE_DEFAULT_MODEL,
  INFERENCE_KEY_EXPIRIES,
  INFERENCE_MAX_ALIASES,
  INFERENCE_MAX_MEMORY_DEPTH,
  INFERENCE_SLUG_PATTERN,
  INFERENCE_UNLIMITED,
  type InferenceAPIKey,
  type InferenceBillingMode,
  type InferenceEndpoint,
  type InferenceGranularity,
  type InferenceKeyExpiry,
  type InferenceModelSeen,
  type InferenceRoutingMode,
  type InferenceSavings,
  type InferenceSession,
  type InferenceSpendPeriod,
  type InferenceTool,
  type InferenceTrace,
  isInferenceEndpointActive,
} from "@/api/inferenceEndpoints"
import type { ChatAgent } from "@/api/chatAgents"
import {
  DEFAULT_MODEL_POLICY,
  type ModelPolicy,
  normalizeModelPolicy,
} from "@/api/modelPolicy"
import { inferenceHarnessLabel } from "@/api/sessions"
import AgentActionsMenu from "@/components/agents/AgentActionsMenu"
import { resolveEndpointAgent } from "@/components/agents/agentMoveMerge"
import { ModelPicker } from "@/components/model-picker/ModelPicker"
import { ModelPicker as ModelNamePicker } from "@/components/model-preferences/ModelPicker"
import NewKeyDisplay from "@/components/MCPKeys/NewKeyDisplay"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { ThemedSelect } from "@/components/ui/themed-select"
import { useSelectedKgID } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useAuth } from "@/hooks/useAuth"
import { useChatAgents } from "@/hooks/useChatAgents"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  mainSurface,
  requestSettings,
  returnFromSettings,
  setMainSurface,
  setSettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { ModalId, useModal } from "@/hooks/useModal"
import { usePlanTierName } from "@/hooks/usePlanTierName"
import { useThreads } from "@/hooks/useThreads"
import {
  useCreateInferenceEndpoint,
  useCreateInferenceKey,
  useDeleteInferenceEndpoint,
  useInferenceEndpointKeys,
  useInferenceEndpoints,
  useInferenceModelsSeen,
  useInferenceSavings,
  useInferenceSessions,
  useInferenceTools,
  useInferenceTraces,
  useRevokeInferenceKey,
  useUpdateInferenceEndpoint,
} from "@/hooks/useInferenceEndpoints"
import { msg, T, useT, Var } from "@/i18n"
import { useCompanies } from "@/hooks/useCompanies"
import { copyTextToClipboard } from "@/lib/clipboard"
import { cn } from "@/lib/utils"
import InferenceIntegrations from "./InferenceIntegrations"
import ToolPicker from "./ToolPicker"

const DEFAULT_MODEL = INFERENCE_DEFAULT_MODEL

/** Plan tier with unlimited endpoints (mirrors backend plan_limits tier 3). */
const UNLIMITED_ENDPOINTS_TIER = 3

/** Endpoint slug the settings surface was deep-linked to (`?endpoint=<slug>`). */
export function endpointSlugFromSearch(search: string): string {
  const params = new URLSearchParams(search.replace(/^\?/, ""))
  return (params.get("endpoint") ?? "").trim().toLowerCase()
}

const SPEND_PERIODS: InferenceSpendPeriod[] = [
  "daily",
  "weekly",
  "monthly",
  "yearly",
  "never",
]
const GRANULARITIES: InferenceGranularity[] = ["final", "tool", "full"]

function periodLabel(p: InferenceSpendPeriod): string {
  switch (p) {
    case "daily":
      return msg("resets daily")
    case "weekly":
      return msg("resets weekly")
    case "monthly":
      return msg("resets monthly")
    case "yearly":
      return msg("resets yearly")
    default:
      return msg("lifetime")
  }
}

function expiryLabel(e: InferenceKeyExpiry): string {
  switch (e) {
    case "1h":
      return msg("1 hour")
    case "4h":
      return msg("4 hours")
    case "8h":
      return msg("8 hours")
    case "12h":
      return msg("12 hours")
    case "1d":
      return msg("1 day")
    case "1w":
      return msg("1 week")
    case "1mo":
      return msg("1 month")
    case "3mo":
      return msg("3 months")
    case "6mo":
      return msg("6 months")
    case "1y":
      return msg("1 year")
    default:
      return msg("never")
  }
}

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(date))
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

const CopyField: Component<{ value: string; label: string }> = (props) => {
  const t = useT()
  const [copied, setCopied] = createSignal(false)
  const copy = async () => {
    if (!(await copyTextToClipboard(props.value))) return
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  return (
    <div class="flex items-center gap-2">
      <code class="flex-1 truncate rounded bg-muted px-3 py-2 font-mono text-xs select-all">
        {props.value}
      </code>
      <Button
        variant="outline"
        size="sm"
        onClick={copy}
        aria-label={t(msg("Copy {{label}}"), { label: props.label })}
      >
        <Show when={copied()} fallback={<ClipboardCopy class="h-4 w-4" />}>
          <Check class="h-4 w-4 text-green-500" />
        </Show>
      </Button>
    </div>
  )
}

/** Spend limit + reset period inputs shared by endpoints and keys. */
const SpendPolicyFields: Component<{
  idPrefix: string
  limit: number
  period: InferenceSpendPeriod
  onLimit: (v: number) => void
  onPeriod: (v: InferenceSpendPeriod) => void
}> = (props) => {
  const t = useT()
  return (
    <div class="grid gap-3 sm:grid-cols-2">
      <div class="space-y-1">
        <Label for={`${props.idPrefix}-limit`}>
          <T>Spending limit (credits, 0 = unlimited)</T>
        </Label>
        <Input
          id={`${props.idPrefix}-limit`}
          type="number"
          min={0}
          value={props.limit}
          onInput={(e) => props.onLimit(Number(e.currentTarget.value) || 0)}
        />
      </div>
      <div class="space-y-1">
        <Label for={`${props.idPrefix}-period`}>
          <T>Limit resets</T>
        </Label>
        <ThemedSelect
          id={`${props.idPrefix}-period`}
          value={props.period}
          options={SPEND_PERIODS.map((p) => ({
            value: p,
            label: t(periodLabel(p)),
          }))}
          onChange={props.onPeriod}
          aria-label={t(msg("Limit resets"))}
        />
      </div>
    </div>
  )
}

const KeyRow: Component<{
  apiKey: InferenceAPIKey
  onRevoke: () => void
}> = (props) => {
  const t = useT()
  const revoked = () => !!props.apiKey.revokedAt
  const expired = () =>
    !!props.apiKey.expiresAt && new Date(props.apiKey.expiresAt) < new Date()
  return (
    <div
      class={cn(
        "flex items-center justify-between gap-2 rounded-md border px-3 py-2",
        revoked() || expired() ? "opacity-50" : "bg-card"
      )}
    >
      <div class="min-w-0 space-y-0.5">
        <div class="flex flex-wrap items-center gap-2 text-sm">
          <KeyRound class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span class="font-medium truncate">
            {props.apiKey.name || t(msg("Unnamed key"))}
          </span>
          <code class="text-xs text-muted-foreground">
            ditto_inf_…{props.apiKey.keyHint}
          </code>
          <Show when={revoked()}>
            <Badge variant="destructive">
              <T>Revoked</T>
            </Badge>
          </Show>
          <Show when={!revoked() && expired()}>
            <Badge variant="destructive">
              <T>Expired</T>
            </Badge>
          </Show>
        </div>
        <div class="flex flex-wrap gap-3 text-xs text-muted-foreground">
          <span>
            {props.apiKey.expiresAt
              ? t(msg("Expires {{date}}"), {
                  date: formatDate(props.apiKey.expiresAt),
                })
              : t(msg("Never expires"))}
          </span>
          <span>
            {props.apiKey.spendLimitTokens
              ? `${props.apiKey.spentTokens.toLocaleString()} / ${props.apiKey.spendLimitTokens.toLocaleString()} · ${t(periodLabel(props.apiKey.spendPeriod))}`
              : t(msg("No spending limit"))}
          </span>
          <Show when={props.apiKey.lastUsedAt}>
            {(d) => (
              <span>
                <T>
                  Last used <Var>{formatDate(d())}</Var>
                </T>
              </span>
            )}
          </Show>
        </div>
      </div>
      <Show when={!revoked()}>
        <Button
          variant="ghost"
          size="sm"
          class="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
          onClick={props.onRevoke}
          aria-label={t(msg("Revoke key {{name}}"), {
            name: props.apiKey.name || props.apiKey.keyHint,
          })}
        >
          <Trash2 class="h-4 w-4" />
        </Button>
      </Show>
    </div>
  )
}

/** Keys for one endpoint: list, mint with expiry + spend policy, revoke. */
const EndpointKeys: Component<{
  endpoint: InferenceEndpoint
  onCreated: (plaintext: string) => void
}> = (props) => {
  const t = useT()
  const endpointId = () => props.endpoint.id
  const keys = useInferenceEndpointKeys(endpointId)
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const createKey = useCreateInferenceKey()
  const revokeKey = useRevokeInferenceKey()
  const { showConfirmationDialog } = useConfirmationDialog()
  const [name, setName] = createSignal("")
  const [expiry, setExpiry] = createSignal<InferenceKeyExpiry>("never")
  const [limit, setLimit] = createSignal(0)
  const [period, setPeriod] = createSignal<InferenceSpendPeriod>("monthly")
  const [newKey, setNewKey] = createSignal<string | null>(null)
  const [keyRecords, setKeyRecords] = createStore<{ items: InferenceAPIKey[] }>(
    {
      items: [],
    }
  )
  const [keysResolved, setKeysResolved] = createSignal(false)
  let keysUID = user()?.uid
  createEffect(() => {
    const uid = user()?.uid
    void keys.dataUpdatedAt
    if (
      !uid ||
      uid !== keysUID ||
      hasErrorStatus(keys.error, 401) ||
      hasErrorStatus(keys.error, 403)
    ) {
      keysUID = uid
      setKeyRecords("items", [])
      setKeysResolved(false)
      if (
        !uid ||
        hasErrorStatus(keys.error, 401) ||
        hasErrorStatus(keys.error, 403)
      )
        return
    }
    const next = queryClient.getQueryData<{ keys: InferenceAPIKey[] }>([
      "inferenceEndpointKeys",
      endpointId(),
      uid,
    ])
    if (next === undefined) return
    setKeyRecords("items", reconcile(next.keys, { key: "id" }))
    setKeysResolved(true)
  })

  const mint = () => {
    createKey.mutate(
      {
        endpointId: endpointId(),
        input: {
          name: name().trim(),
          expiresIn: expiry(),
          spendLimitTokens: limit(),
          spendPeriod: limit() > 0 ? period() : "never",
        },
      },
      {
        onSuccess: (key) => {
          setNewKey(key.key ?? null)
          if (key.key) props.onCreated(key.key)
          setName("")
        },
      }
    )
  }

  const confirmRevoke = (key: InferenceAPIKey) =>
    showConfirmationDialog({
      title: t(msg("Revoke key")),
      content: t(
        msg('Revoke "{{name}}"? Any client using it loses access immediately.'),
        { name: key.name || key.keyHint }
      ),
      confirmLabel: t(msg("Revoke")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: () =>
        revokeKey.mutate({ endpointId: endpointId(), keyId: key.id }),
    })

  return (
    <div class="space-y-3">
      <div class="space-y-2 rounded-md border border-border/60 p-3">
        <p class="text-xs font-medium">
          <T>New key</T>
        </p>
        <div class="grid gap-3 sm:grid-cols-2">
          <div class="space-y-1">
            <Label for={`key-name-${endpointId()}`}>
              <T>Name</T>
            </Label>
            <Input
              id={`key-name-${endpointId()}`}
              value={name()}
              placeholder={t(msg("cursor laptop"))}
              onInput={(e) => setName(e.currentTarget.value)}
            />
          </div>
          <div class="space-y-1">
            <Label>
              <T>Expires in</T>
            </Label>
            <div class="flex flex-wrap gap-1">
              <For each={INFERENCE_KEY_EXPIRIES}>
                {(e) => (
                  <Button
                    type="button"
                    size="sm"
                    variant={expiry() === e ? "secondary" : "ghost"}
                    onClick={() => setExpiry(e)}
                  >
                    {t(expiryLabel(e))}
                  </Button>
                )}
              </For>
            </div>
          </div>
        </div>
        <SpendPolicyFields
          idPrefix={`key-${endpointId()}`}
          limit={limit()}
          period={period()}
          onLimit={setLimit}
          onPeriod={setPeriod}
        />
        <div class="flex justify-end">
          <Button size="sm" disabled={createKey.isPending} onClick={mint}>
            <Plus class="mr-1 h-3.5 w-3.5" />
            {createKey.isPending ? <T>Creating…</T> : <T>Create key</T>}
          </Button>
        </div>
        <Show when={newKey()}>
          {(k) => (
            <NewKeyDisplay apiKey={k()} onDismiss={() => setNewKey(null)} />
          )}
        </Show>
      </div>
      <SolidSwitch>
        <Match when={keys.isPending && !keysResolved()}>
          <p class="text-xs text-muted-foreground">
            <T>Loading keys…</T>
          </p>
        </Match>
        <Match when={keysResolved() && keyRecords.items.length === 0}>
          <p class="text-xs text-muted-foreground">
            <T>No keys yet. Keys are unlimited; create one per client.</T>
          </p>
        </Match>
        <Match when={keyRecords.items.length > 0}>
          <div class="space-y-1.5">
            <For each={keyRecords.items}>
              {(key) => (
                <KeyRow apiKey={key} onRevoke={() => confirmRevoke(key)} />
              )}
            </For>
          </div>
        </Match>
      </SolidSwitch>
    </div>
  )
}

/** Recorded sessions + downloadable traces for one endpoint. */
const EndpointTraces: Component<{ endpoint: InferenceEndpoint }> = (props) => {
  const t = useT()
  const endpointId = () => props.endpoint.id
  const sessions = useInferenceSessions(endpointId)
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [openSession, setOpenSession] = createSignal<string>("")
  const traces = useInferenceTraces(openSession)
  const [sessionRecords, setSessionRecords] = createStore<{
    items: InferenceSession[]
  }>({ items: [] })
  const [sessionsResolved, setSessionsResolved] = createSignal(false)
  let sessionsUID = user()?.uid
  createEffect(() => {
    const uid = user()?.uid
    void sessions.dataUpdatedAt
    if (
      !uid ||
      uid !== sessionsUID ||
      hasErrorStatus(sessions.error, 401) ||
      hasErrorStatus(sessions.error, 403)
    ) {
      sessionsUID = uid
      setSessionRecords("items", [])
      setSessionsResolved(false)
      if (
        !uid ||
        hasErrorStatus(sessions.error, 401) ||
        hasErrorStatus(sessions.error, 403)
      )
        return
    }
    const next = queryClient.getQueryData<{ sessions: InferenceSession[] }>([
      "inferenceSessions",
      endpointId(),
      uid,
    ])
    if (next === undefined) return
    setSessionRecords("items", reconcile(next.sessions, { key: "id" }))
    setSessionsResolved(true)
    if (
      openSession() &&
      !next.sessions.some((session) => session.id === openSession())
    )
      setOpenSession("")
  })
  const [traceRecords, setTraceRecords] = createStore<{
    items: InferenceTrace[]
  }>({ items: [] })
  const [tracesResolved, setTracesResolved] = createSignal(false)
  const [systemPromptUrl, setSystemPromptUrl] = createSignal("")
  let tracesUID = user()?.uid
  let tracesSession = openSession()
  createEffect(() => {
    const uid = user()?.uid
    const sessionId = openSession()
    void traces.dataUpdatedAt
    if (
      uid !== tracesUID ||
      sessionId !== tracesSession ||
      !uid ||
      hasErrorStatus(traces.error, 401) ||
      hasErrorStatus(traces.error, 403)
    ) {
      tracesUID = uid
      tracesSession = sessionId
      setTraceRecords("items", [])
      setTracesResolved(false)
      setSystemPromptUrl("")
      if (
        !uid ||
        !sessionId ||
        hasErrorStatus(traces.error, 401) ||
        hasErrorStatus(traces.error, 403)
      )
        return
    }
    const next = queryClient.getQueryData<{
      traces: InferenceTrace[]
      systemPromptUrl?: string
    }>(["inferenceTraces", sessionId, uid])
    if (next === undefined) return
    setTraceRecords("items", reconcile(next.traces, { key: "id" }))
    setSystemPromptUrl(next.systemPromptUrl ?? "")
    setTracesResolved(true)
  })
  const { setActiveThreadId } = useThreads()
  const modal = useModal()
  const closeSettingsModal = modal.createCloseHandler(ModalId.settings)

  // Jump into the thread that mirrors a session: the same switch the sidebar
  // performs, plus leaving Settings however it was opened (modal or surface).
  const openThread = (threadId: string) => {
    if (modal.getModalState(ModalId.settings)) closeSettingsModal()
    if (mainSurface() === "settings") returnFromSettings()
    setMainSurface("chat")
    setActiveThreadId(threadId)
  }

  const download = async (traceId: string) => {
    const result = await getInferenceTraceContent(traceId)
    if (result.err || !result.ok) {
      toast.error(t(msg("Could not get a download link")))
      return
    }
    const { downloadBlob } = await import("@/lib/artifactDownloads")
    downloadBlob(
      new Blob([JSON.stringify(result.ok, null, 2)], {
        type: "application/json",
      }),
      `inference-trace-${traceId}.json`
    )
  }

  return (
    <div class="space-y-2">
      <Show when={!props.endpoint.recordTrace}>
        <p class="text-xs text-muted-foreground">
          <T>
            Sessions are always listed. Turn on trace recording to also keep
            every request as a JSON object in your storage, grouped by session.
          </T>
        </p>
      </Show>
      <SolidSwitch>
        <Match when={sessions.isPending && !sessionsResolved()}>
          <p class="text-xs text-muted-foreground">
            <T>Loading sessions…</T>
          </p>
        </Match>
        <Match when={sessionsResolved() && sessionRecords.items.length === 0}>
          <p class="text-xs text-muted-foreground">
            <T>No sessions yet.</T>
          </p>
        </Match>
        <Match when={sessionRecords.items.length > 0}>
          <div class="space-y-1.5">
            <For each={sessionRecords.items}>
              {(session) => (
                <div class="rounded-md border px-3 py-2 text-xs">
                  <div class="flex w-full items-center justify-between gap-2">
                    <button
                      type="button"
                      class="flex min-w-0 flex-1 items-center gap-2 text-left"
                      aria-expanded={openSession() === session.id}
                      onClick={() =>
                        setOpenSession(
                          openSession() === session.id ? "" : session.id
                        )
                      }
                    >
                      <Show
                        when={openSession() === session.id}
                        fallback={<ChevronRight class="h-3.5 w-3.5 shrink-0" />}
                      >
                        <ChevronDown class="h-3.5 w-3.5 shrink-0" />
                      </Show>
                      <Show when={inferenceHarnessLabel(session.harness)}>
                        {(label) => (
                          <Badge variant="secondary" class="shrink-0">
                            {label()}
                          </Badge>
                        )}
                      </Show>
                      <code class="truncate">{session.sessionKey}</code>
                      <span class="shrink-0 text-muted-foreground">
                        {session.turnCount} <T>turns</T>
                        <Show when={session.traceBytes > 0}>
                          {" "}
                          · {formatBytes(session.traceBytes)}
                        </Show>
                      </span>
                    </button>
                    <span class="flex shrink-0 items-center gap-1 text-muted-foreground">
                      {formatDate(session.lastSeenAt)}
                      <Show when={session.threadId}>
                        {(threadId) => (
                          <Button
                            size="sm"
                            variant="ghost"
                            class="h-7 px-2"
                            onClick={() => openThread(threadId())}
                            aria-label={t(msg("Open thread"))}
                            title={t(msg("Open thread"))}
                          >
                            <ExternalLink class="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </Show>
                    </span>
                  </div>
                  <Show when={openSession() === session.id && tracesResolved()}>
                    <div class="mt-2 space-y-1 border-t border-border/60 pt-2">
                      <Show when={systemPromptUrl()}>
                        {(url) => (
                          <a
                            class="text-primary underline"
                            href={url()}
                            target="_blank"
                            rel="noopener"
                          >
                            <T>System prompt</T>
                          </a>
                        )}
                      </Show>
                      <Show
                        when={
                          tracesResolved() && traceRecords.items.length === 0
                        }
                      >
                        <p class="text-muted-foreground">
                          <T>
                            No raw traces for this session. Turn on trace
                            recording to keep them.
                          </T>
                        </p>
                      </Show>
                      <For each={traceRecords.items}>
                        {(trace) => (
                          <div class="flex items-center justify-between gap-2">
                            <span class="text-muted-foreground">
                              #{trace.turnIndex} · {trace.model} ·{" "}
                              {trace.promptTokens + trace.completionTokens}{" "}
                              <T>tokens</T> · {trace.toolCalls} <T>tools</T> ·{" "}
                              {formatBytes(trace.bytes)}
                            </span>
                            <Button
                              size="sm"
                              variant="ghost"
                              class="h-7 px-2"
                              onClick={() => download(trace.id)}
                              aria-label={t(msg("Download trace"))}
                            >
                              <Download class="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>
              )}
            </For>
          </div>
        </Match>
      </SolidSwitch>
    </div>
  )
}

/** Editable settings for one endpoint. */
const SAVING_LABELS: Record<string, string> = {
  kind_route: "Rerouted to a cheaper model",
  provider_discount: "Provider discount vs list price",
  tool_compression: "Compressed tool descriptions",
  context_compaction: "Compacted old tool results",
  result_compression: "Compressed tool results",
  precompaction: "Compactions served from snapshots",
  memory_ledger: "Recall skipped on tool rounds",
}

const SavingsCard: Component<{ endpointId: string }> = (props) => {
  const savings = useInferenceSavings(() => props.endpointId)
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [data, setData] = createSignal<InferenceSavings | undefined>()
  let savingsUID = user()?.uid
  createEffect(() => {
    const uid = user()?.uid
    void savings.dataUpdatedAt
    if (
      !uid ||
      uid !== savingsUID ||
      hasErrorStatus(savings.error, 401) ||
      hasErrorStatus(savings.error, 403)
    ) {
      savingsUID = uid
      setData(undefined)
      if (
        !uid ||
        hasErrorStatus(savings.error, 401) ||
        hasErrorStatus(savings.error, 403)
      )
        return
    }
    const next = queryClient.getQueryData<InferenceSavings>([
      "inferenceSavings",
      props.endpointId,
      uid,
    ])
    if (next !== undefined && typeof next.usdSaved === "number") setData(next)
  })
  const usd = (n: number) => (n >= 1 ? `$${n.toFixed(2)}` : `$${n.toFixed(3)}`)
  return (
    <Show when={data()}>
      {(d) => {
        // Provider discount is wholesale arbitrage — a native provider (GM,
        // Chutes, Engy) serving a vendor model below its list price — not a
        // Ditto optimization. Peel it out of the headline so it no longer
        // inflates the product %, and show it on its own line. Everything else
        // (reroute, compaction, compression, recall) is a real optimization.
        const provider = () =>
          d().byStrategy.find((l) => l.strategy === "provider_discount")
        const optSaved = () => d().usdSaved - (provider()?.usdSaved ?? 0)
        const optTokens = () => d().tokensSaved - (provider()?.tokensSaved ?? 0)
        const optDenom = () => optSaved() + d().usdBilled
        const optShare = () => (optDenom() > 0 ? optSaved() / optDenom() : 0)
        const optLines = () =>
          d().byStrategy.filter((l) => l.strategy !== "provider_discount")
        return (
          <div
            class="space-y-1.5 rounded-md border border-border/60 p-3"
            data-testid="inference-savings"
          >
            <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span class="text-sm font-medium">
                <T>
                  Ditto optimizations saved <Var>{usd(optSaved())}</Var> of{" "}
                  <Var>{usd(optDenom())}</Var> (
                  <Var>{Math.round(optShare() * 100)}</Var>%) in the last{" "}
                  <Var>{d().windowDays}</Var> days
                </T>
              </span>
              <span class="text-xs text-muted-foreground">
                <T>
                  <Var>{d().requests}</Var> requests ·{" "}
                  <Var>{Math.round(optTokens() / 1000)}</Var>k tokens removed or
                  repriced
                </T>
              </span>
            </div>
            <Show when={optLines().length > 0}>
              <ul class="space-y-0.5 text-xs">
                <For each={optLines()}>
                  {(line) => (
                    <li class="flex items-center justify-between gap-2">
                      <span class="text-muted-foreground">
                        {SAVING_LABELS[line.strategy] ?? line.strategy}
                      </span>
                      <span class="font-mono">
                        {usd(line.usdSaved)} · {line.requests}×
                      </span>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
            <Show when={provider()}>
              {(pd) => (
                <div
                  class="mt-1 border-t border-border/60 pt-1.5 text-xs"
                  data-testid="inference-provider-discount"
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-muted-foreground">
                      <T>Provider discount vs list price</T>
                    </span>
                    <span class="font-mono">
                      {usd(pd().usdSaved)} · {pd().requests}×
                    </span>
                  </div>
                  <div class="text-[11px] text-muted-foreground/80">
                    <T>Wholesale pricing, shown separately</T>
                  </div>
                </div>
              )}
            </Show>
            <Show
              when={
                // sessionLongevity can be absent on a query result rehydrated
                // from the persist cache under an older schema (the persisted
                // value is restored as-is and never re-runs through Zod's
                // .default()), so guard every read here rather than assuming
                // the field exists.
                (d().sessionLongevity?.estimatedTurnsAdded ?? 0) >= 1 ||
                (d().sessionLongevity?.percentLonger ?? 0) >= 1
              }
            >
              {(() => {
                const sl = () => d().sessionLongevity
                const reclaimedK = () =>
                  Math.round((sl()?.reclaimedContextTokens ?? 0) / 1000)
                const perTurnK = () =>
                  Math.round((sl()?.tokensPerTurn ?? 0) / 1000)
                const moreTurns = () =>
                  Math.round(sl()?.estimatedTurnsAdded ?? 0)
                const pctLonger = () => Math.round(sl()?.percentLonger ?? 0)
                return (
                  <div
                    class="mt-1 border-t border-border/60 pt-1.5 text-xs text-muted-foreground"
                    data-testid="inference-session-longevity"
                    title={
                      sl()?.usingObserved
                        ? `Measured from your own traffic: ${reclaimedK()}k context tokens reclaimed ÷ ~${perTurnK()}k tokens/turn (your average over ${sl()?.tracedTurns ?? 0} recorded turns), across ${sl()?.observedTurns ?? 0} turns in ${sl()?.observedSessions ?? 0} sessions`
                        : `Estimated: ${reclaimedK()}k context tokens reclaimed ÷ ~${perTurnK()}k tokens/turn (heuristic — record traces to measure your own turns)`
                    }
                  >
                    <Show
                      when={(sl()?.percentLonger ?? 0) >= 1}
                      fallback={
                        <T>
                          Reclaimed context kept sessions going about{" "}
                          <Var>{moreTurns()}</Var> more turns
                        </T>
                      }
                    >
                      <span class="font-medium text-foreground">
                        <T>
                          Your sessions run about <Var>{pctLonger()}</Var>%
                          longer
                        </T>
                      </span>{" "}
                      <T>
                        — roughly <Var>{moreTurns()}</Var> more turns of
                        headroom
                      </T>
                    </Show>
                    <Show when={sl()?.usingObserved}>
                      <span class="ml-1 opacity-80">
                        <T>
                          · measured on your own turns (~<Var>{perTurnK()}</Var>
                          k tokens each)
                        </T>
                      </span>
                    </Show>
                  </div>
                )
              })()}
            </Show>
          </div>
        )
      }}
    </Show>
  )
}

const KIND_ORDER = [
  "chat",
  "tool_round",
  "aside",
  "compaction",
  "structured_output",
  "probe",
]

function kindDescription(kind: string, t: ReturnType<typeof useT>): string {
  switch (kind) {
    case "chat":
      return t(msg("your turns"))
    case "tool_round":
      return t(msg("tool results the harness feeds back"))
    case "aside":
      return t(msg("housekeeping prompts under a smaller model"))
    case "compaction":
      return t(msg("context-window summaries the harness asks for"))
    case "structured_output":
      return t(msg("JSON / forced-tool answers"))
    case "probe":
      return t(msg("quota and connectivity checks"))
    default:
      return ""
  }
}

function routingModeLabel(
  mode: InferenceRoutingMode,
  t: ReturnType<typeof useT>
): string {
  switch (mode) {
    case "cheap":
      return t(msg("Cheap"))
    case "fast":
      return t(msg("Fast"))
    default:
      return t(msg("Balanced"))
  }
}

const EndpointEditor: Component<{ endpoint: InferenceEndpoint }> = (props) => {
  const t = useT()
  const update = useUpdateInferenceEndpoint()
  const tools = useInferenceTools()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [toolRecords, setToolRecords] = createStore<{ items: InferenceTool[] }>(
    {
      items: [],
    }
  )
  const [toolsResolved, setToolsResolved] = createSignal(false)
  let toolsUID = user()?.uid
  createEffect(() => {
    const uid = user()?.uid
    void tools.dataUpdatedAt
    if (
      !uid ||
      uid !== toolsUID ||
      hasErrorStatus(tools.error, 401) ||
      hasErrorStatus(tools.error, 403)
    ) {
      toolsUID = uid
      setToolRecords("items", [])
      setToolsResolved(false)
      if (
        !uid ||
        hasErrorStatus(tools.error, 401) ||
        hasErrorStatus(tools.error, 403)
      )
        return
    }
    const next = queryClient.getQueryData<{ tools: InferenceTool[] }>([
      "inferenceTools",
      uid,
    ])
    if (next === undefined) return
    setToolRecords("items", reconcile(next.tools, { key: "name" }))
    setToolsResolved(true)
  })
  const [name, setName] = createSignal(props.endpoint.name)
  const [model, setModel] = createSignal(props.endpoint.model)
  const [showModelPicker, setShowModelPicker] = createSignal(false)
  const [aliases, setAliases] = createSignal<[string, string][]>(
    Object.entries(props.endpoint.aliases)
  )
  const [aliasEditing, setAliasEditing] = createSignal<number | null>(null)
  const [modelMode, setModelMode] = createSignal<"default" | "passthrough">(
    props.endpoint.modelMode
  )
  const [billingMode, setBillingMode] = createSignal<InferenceBillingMode>(
    props.endpoint.billingMode
  )
  const endpointId = () => props.endpoint.id
  const seen = useInferenceModelsSeen(endpointId)
  const [seenRecords, setSeenRecords] = createStore<{
    items: InferenceModelSeen[]
  }>({ items: [] })
  let seenUID = user()?.uid
  createEffect(() => {
    const uid = user()?.uid
    void seen.dataUpdatedAt
    if (
      !uid ||
      uid !== seenUID ||
      hasErrorStatus(seen.error, 401) ||
      hasErrorStatus(seen.error, 403)
    ) {
      seenUID = uid
      setSeenRecords("items", [])
      if (
        !uid ||
        hasErrorStatus(seen.error, 401) ||
        hasErrorStatus(seen.error, 403)
      )
        return
    }
    const next = queryClient.getQueryData<{ models: InferenceModelSeen[] }>([
      "inferenceModelsSeen",
      endpointId(),
      uid,
    ])
    if (next !== undefined)
      setSeenRecords("items", reconcile(next.models, { key: "requested" }))
  })
  const seenModels = () => seenRecords.items
  // (seenModels is declared above kindRoutes: seenKinds reads it eagerly)
  const [precompactAtTokens, setPrecompactAtTokens] = createSignal(
    props.endpoint.precompactAtTokens
  )
  const [traceRetentionDays, setTraceRetentionDays] = createSignal(
    props.endpoint.traceRetentionDays
  )
  const [resultCompression, setResultCompression] = createSignal<
    "off" | "conservative" | "grouped"
  >(props.endpoint.resultCompression)
  const [contextCompaction, setContextCompaction] = createSignal<
    "off" | "light" | "balanced" | "aggressive"
  >(props.endpoint.contextCompaction)
  const [kindRoutes, setKindRoutes] = createSignal<Record<string, string>>({
    ...props.endpoint.kindRoutes,
  })
  const [kindEditing, setKindEditing] = createSignal<string | null>(null)
  const setKindRoute = (kind: string, model: string) =>
    setKindRoutes((r) => {
      const next = { ...r }
      if (model) next[kind] = model
      else delete next[kind]
      return next
    })
  const seenKinds = createMemo<string[]>(() => {
    const kinds = new Set<string>(Object.keys(kindRoutes()))
    for (const m of seenModels())
      for (const k of Object.keys(m.kinds)) kinds.add(k)
    // Only routable archetypes get a selector. Legacy/non-routable kinds
    // (title, auto_review, …) that appear in observed traffic must not be
    // rendered — the backend rejects a kindRoutes map with any non-routable
    // key, so surfacing one here produced a 400 on save.
    return KIND_ORDER.filter((k) => kinds.has(k))
  })
  const [routingMode, setRoutingMode] = createSignal<InferenceRoutingMode>(
    props.endpoint.routingMode
  )
  // The unified picker is a controlled component over a whole policy; the
  // endpoint only persists `model` + `routingMode`, so build the value from
  // those two fields and write both back on every change.
  const modelPolicy = createMemo<ModelPolicy>(() =>
    normalizeModelPolicy({
      ...DEFAULT_MODEL_POLICY,
      model: model() || DEFAULT_MODEL,
      routingMode: routingMode(),
    })
  )
  const applyModelPolicy = (next: ModelPolicy) => {
    setModel(next.model || DEFAULT_MODEL)
    setRoutingMode(next.routingMode)
  }
  const [routes, setRoutes] = createSignal<Record<string, string>>({
    ...props.endpoint.modelRoutes,
  })
  const [routeEditing, setRouteEditing] = createSignal<string | null>(null)
  const setRoute = (requested: string, model: string) =>
    setRoutes((r) => {
      const next = { ...r }
      if (model) next[requested] = model
      else delete next[requested]
      return next
    })
  const [depth, setDepth] = createSignal(props.endpoint.memoryDepth)
  const [rounds, setRounds] = createSignal(props.endpoint.maxToolRounds)
  const [systemPrompt, setSystemPrompt] = createSignal(
    props.endpoint.systemPrompt
  )
  const [granularity, setGranularity] = createSignal<InferenceGranularity>(
    props.endpoint.streamGranularity
  )
  const [limit, setLimit] = createSignal(props.endpoint.spendLimitTokens ?? 0)
  const [period, setPeriod] = createSignal<InferenceSpendPeriod>(
    props.endpoint.spendPeriod
  )
  const [selectedTools, setSelectedTools] = createSignal<string[]>([
    ...props.endpoint.tools,
  ])
  const [showTools, setShowTools] = createSignal(false)

  // Reconcile each field independently. A refetch must refresh fields the
  // editor has not touched, while a local draft remains authoritative only for
  // the fields the user actually changed. This also prevents saving a renamed
  // endpoint from silently restoring an older tools or billing configuration.
  const editorField = <T,>(
    field: string,
    getLocal: Accessor<T>,
    setLocal: Setter<T>,
    getRemote: () => T
  ) => ({
    field,
    getLocal: getLocal as () => unknown,
    setLocal: (value: unknown) => {
      setLocal(value as Exclude<T, Function>)
    },
    getRemote: getRemote as () => unknown,
  })
  const editorFields = () => [
    editorField("name", name, setName, () => props.endpoint.name),
    editorField("model", model, setModel, () => props.endpoint.model),
    editorField("aliases", aliases, setAliases, () =>
      Object.entries(props.endpoint.aliases)
    ),
    editorField(
      "modelMode",
      modelMode,
      setModelMode,
      () => props.endpoint.modelMode
    ),
    editorField(
      "billingMode",
      billingMode,
      setBillingMode,
      () => props.endpoint.billingMode
    ),
    editorField("kindRoutes", kindRoutes, setKindRoutes, () => ({
      ...(props.endpoint.kindRoutes ?? {}),
    })),
    editorField(
      "routingMode",
      routingMode,
      setRoutingMode,
      () => props.endpoint.routingMode
    ),
    editorField(
      "contextCompaction",
      contextCompaction,
      setContextCompaction,
      () => props.endpoint.contextCompaction
    ),
    editorField(
      "precompactAtTokens",
      precompactAtTokens,
      setPrecompactAtTokens,
      () => props.endpoint.precompactAtTokens
    ),
    editorField(
      "traceRetentionDays",
      traceRetentionDays,
      setTraceRetentionDays,
      () => props.endpoint.traceRetentionDays
    ),
    editorField(
      "resultCompression",
      resultCompression,
      setResultCompression,
      () => props.endpoint.resultCompression
    ),
    editorField("modelRoutes", routes, setRoutes, () => ({
      ...(props.endpoint.modelRoutes ?? {}),
    })),
    editorField(
      "memoryDepth",
      depth,
      setDepth,
      () => props.endpoint.memoryDepth
    ),
    editorField(
      "maxToolRounds",
      rounds,
      setRounds,
      () => props.endpoint.maxToolRounds
    ),
    editorField(
      "systemPrompt",
      systemPrompt,
      setSystemPrompt,
      () => props.endpoint.systemPrompt
    ),
    editorField(
      "streamGranularity",
      granularity,
      setGranularity,
      () => props.endpoint.streamGranularity
    ),
    editorField(
      "spendLimitTokens",
      limit,
      setLimit,
      () => props.endpoint.spendLimitTokens ?? 0
    ),
    editorField(
      "spendPeriod",
      period,
      setPeriod,
      () => props.endpoint.spendPeriod
    ),
    editorField("tools", selectedTools, setSelectedTools, () => [
      ...props.endpoint.tools,
    ]),
  ]
  const snapshotField = (value: unknown) => JSON.stringify(value)
  const previousRemoteFields = new Map<string, string>()
  createEffect(() => {
    for (const { field, getLocal, setLocal, getRemote } of editorFields()) {
      const remote = getRemote()
      const remoteSnapshot = snapshotField(remote)
      const previousRemote = previousRemoteFields.get(field)
      // Before a field has been edited, its value agrees with its previous
      // remote value and can safely track a fresh server response.
      if (
        previousRemote === undefined ||
        snapshotField(untrack(getLocal)) === previousRemote
      ) {
        setLocal(remote)
      }
      previousRemoteFields.set(field, remoteSnapshot)
    }
  })

  const toggleTool = (name: string) =>
    setSelectedTools((s) =>
      s.includes(name) ? s.filter((x) => x !== name) : [...s, name]
    )

  const aliasesValid = createMemo(() =>
    aliases().every(
      ([alias, target]) =>
        INFERENCE_SLUG_PATTERN.test(alias) &&
        alias !== props.endpoint.slug &&
        target.trim() !== ""
    )
  )
  const addAlias = () => {
    if (aliases().length >= INFERENCE_MAX_ALIASES) return
    setAliases((a) => [...a, ["", model() || DEFAULT_MODEL]])
    setAliasEditing(aliases().length - 1)
  }
  const setAlias = (i: number, alias: string, target: string) =>
    setAliases((a) => a.map((row, j) => (j === i ? [alias, target] : row)))
  const removeAlias = (i: number) =>
    setAliases((a) => a.filter((_, j) => j !== i))

  const save = () =>
    update.mutate({
      id: props.endpoint.id,
      input: {
        name: name().trim() || props.endpoint.slug,
        model: model().trim() || DEFAULT_MODEL,
        aliases: Object.fromEntries(
          aliases().filter(([alias]) => alias.trim() !== "")
        ),
        modelRoutes: routes(),
        modelMode: modelMode(),
        billingMode: billingMode(),
        // Only send routable archetypes; a stale non-routable key from older
        // stored state would otherwise be rejected by the backend.
        kindRoutes: Object.fromEntries(
          Object.entries(kindRoutes()).filter(([kind]) =>
            KIND_ORDER.includes(kind)
          )
        ),
        routingMode: routingMode(),
        contextCompaction: contextCompaction(),
        precompactAtTokens: precompactAtTokens(),
        traceRetentionDays: traceRetentionDays(),
        resultCompression: resultCompression(),
        memoryDepth: depth(),
        maxToolRounds: rounds(),
        systemPrompt: systemPrompt().trim(),
        streamGranularity: granularity(),
        spendLimitTokens: limit(),
        spendPeriod: period(),
        tools: selectedTools(),
      },
    })

  return (
    <div class="space-y-3">
      <div class="grid gap-3 sm:grid-cols-2">
        <div class="space-y-1">
          <Label for={`name-${props.endpoint.id}`}>
            <T>Name</T>
          </Label>
          <Input
            id={`name-${props.endpoint.id}`}
            value={name()}
            onInput={(e) => setName(e.currentTarget.value)}
          />
        </div>
        <div class="space-y-1">
          <Label for={`granularity-${props.endpoint.id}`}>
            <T>Tool streaming</T>
          </Label>
          <ThemedSelect
            id={`granularity-${props.endpoint.id}`}
            value={granularity()}
            options={GRANULARITIES.map((g) => ({
              value: g,
              label:
                g === "final"
                  ? t(msg("Final answer only"))
                  : g === "tool"
                    ? t(msg("Each tool call and result"))
                    : t(msg("Full: arguments and results")),
            }))}
            onChange={setGranularity}
            aria-label={t(msg("Tool streaming"))}
          />
        </div>
        <div class="space-y-1">
          <Label for={`depth-${props.endpoint.id}`}>
            <T>Memory depth</T>
          </Label>
          <Input
            id={`depth-${props.endpoint.id}`}
            type="number"
            min={0}
            max={INFERENCE_MAX_MEMORY_DEPTH}
            value={depth()}
            onInput={(e) => setDepth(Number(e.currentTarget.value) || 0)}
          />
        </div>
        <div class="space-y-1">
          <Label for={`rounds-${props.endpoint.id}`}>
            <T>Max server tool rounds</T>
          </Label>
          <Input
            id={`rounds-${props.endpoint.id}`}
            type="number"
            min={0}
            max={32}
            value={rounds()}
            onInput={(e) => setRounds(Number(e.currentTarget.value) || 0)}
          />
        </div>
      </div>
      <div class="space-y-1" data-endpoint-model-policy="true">
        <Label>
          <T>Default model & provider preference</T>
        </Label>
        <div class="flex items-center gap-2">
          <code
            data-testid="endpoint-model-summary"
            class="flex-1 truncate rounded border border-input bg-background px-3 py-2 text-xs"
          >
            {model() || DEFAULT_MODEL}
            <span class="ml-2 text-muted-foreground">
              · {routingModeLabel(routingMode(), t)}
            </span>
          </code>
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-expanded={showModelPicker()}
            onClick={() => setShowModelPicker(!showModelPicker())}
          >
            {showModelPicker() ? <T>Done</T> : <T>Change</T>}
          </Button>
        </div>
        <p class="text-xs text-muted-foreground">
          <T>
            Used when a request sends no model, the endpoint slug, or an unknown
            id. Requests may also pass any OpenRouter, gm/, chutes/ or engy/
            model directly. Cheap · Balanced · Fast ranks the providers that can
            serve a model using Ditto's live statistics (time to first token,
            throughput, error rate, price); requests can override it with the
            X-Ditto-Routing header.
          </T>
        </p>
        <Show when={showModelPicker()}>
          <div class="h-[26rem] max-h-[60vh] overflow-hidden rounded-md border border-border">
            <ModelPicker
              variant="compact"
              features={{
                fusion: false,
                keys: false,
                reasoning: false,
                filters: false,
              }}
              value={modelPolicy()}
              onChange={applyModelPolicy}
              idPrefix={`endpoint-${props.endpoint.id}-model`}
              scrollGuard={false}
            />
          </div>
        </Show>
      </div>
      <div class="grid gap-3 sm:grid-cols-2">
        <div class="space-y-1">
          <Label for={`model-mode-${props.endpoint.id}`}>
            <T>Unknown model ids</T>
          </Label>
          <ThemedSelect
            id={`model-mode-${props.endpoint.id}`}
            value={modelMode()}
            options={[
              { value: "default", label: t(msg("Use the default model")) },
              {
                value: "passthrough",
                label: t(msg("Pass through (claude-… → anthropic/…)")),
              },
            ]}
            onChange={setModelMode}
            aria-label={t(msg("Unknown model ids"))}
          />
          <p class="text-xs text-muted-foreground">
            <T>
              How a request model that is not an alias or a provider slug
              (Claude Code sends its own ids) is resolved. Per-model mappings
              below always win.
            </T>
          </p>
        </div>
        <div class="space-y-1">
          <Label for={`compaction-${props.endpoint.id}`}>
            <T>Context compaction</T>
          </Label>
          <ThemedSelect
            id={`compaction-${props.endpoint.id}`}
            value={contextCompaction()}
            options={[
              { value: "off", label: t(msg("Off")) },
              {
                value: "light",
                label: t(msg("Light · results over 6k chars")),
              },
              {
                value: "balanced",
                label: t(msg("Balanced · results over 2k chars")),
              },
              {
                value: "aggressive",
                label: t(msg("Aggressive · results over 800 chars")),
              },
            ]}
            onChange={setContextCompaction}
            aria-label={t(msg("Context compaction"))}
          />
          <p class="text-xs text-muted-foreground">
            <T>
              Once a turn is over, its large tool results are replaced by a
              short head-and-tail digest on every later request of the session.
              Lower cost per round on long sessions; the model can re-run a tool
              if it needs the full output again.
            </T>
          </p>
        </div>
        <div class="space-y-1">
          <Label for={`result-compression-${props.endpoint.id}`}>
            <T>Tool result compression</T>
          </Label>
          <ThemedSelect
            id={`result-compression-${props.endpoint.id}`}
            value={resultCompression()}
            options={[
              { value: "off", label: t(msg("Off")) },
              {
                value: "conservative",
                label: t(msg("Conservative · lossless cleanup")),
              },
              {
                value: "grouped",
                label: t(
                  msg("Grouped · fold repetitive log lines with counts")
                ),
              },
            ]}
            onChange={setResultCompression}
            aria-label={t(msg("Tool result compression"))}
          />
          <p class="text-xs text-muted-foreground">
            <T>
              Tool output is compressed the moment it enters the transcript, the
              same way on every request, so prompt caching keeps working.
              Conservative strips escape codes, trailing spaces, blank-line runs
              and exact repeats. Grouped also folds log lines that differ only
              in numbers, times or ids into one line with an exact count; code,
              diffs and JSON are never grouped.
            </T>
          </p>
        </div>
        <div class="space-y-1">
          <Label for={`precompact-${props.endpoint.id}`}>
            <T>Proactive compaction (tokens)</T>
          </Label>
          <Input
            id={`precompact-${props.endpoint.id}`}
            type="number"
            min={0}
            step={1000}
            value={precompactAtTokens()}
            onInput={(e) =>
              setPrecompactAtTokens(
                Math.max(0, Math.floor(Number(e.currentTarget.value) || 0))
              )
            }
            aria-label={t(msg("Proactive compaction threshold in tokens"))}
          />
          <p class="text-xs text-muted-foreground">
            <T>
              Once a coding session's prompt reaches this many tokens, Ditto
              summarizes the transcript in the background with the harness's own
              compaction instruction. When the harness later asks to compact,
              the stored summary plus a short update for the latest rounds is
              returned in seconds instead of re-reading the whole context on the
              main model. 0 turns it off.
            </T>
          </p>
        </div>
        <div class="space-y-1">
          <Label for={`trace-retention-${props.endpoint.id}`}>
            <T>Trace retention (days)</T>
          </Label>
          <Input
            id={`trace-retention-${props.endpoint.id}`}
            type="number"
            min={0}
            step={1}
            value={traceRetentionDays()}
            onInput={(e) =>
              setTraceRetentionDays(
                Math.max(0, Math.floor(Number(e.currentTarget.value) || 0))
              )
            }
            aria-label={t(msg("Trace retention window in days"))}
          />
          <p class="text-xs text-muted-foreground">
            <T>
              How long recorded traces (and their stored payloads) are kept
              before a scheduled sweep deletes them. 0 keeps them permanently,
              which company-owned endpoints and the Legend plan may choose; a
              personal endpoint is capped at its plan's window, so a larger
              number is reduced to the maximum your plan allows when saved.
            </T>
          </p>
        </div>
        <div class="space-y-1">
          <Label for={`billing-mode-${props.endpoint.id}`}>
            <T>Provider routing</T>
          </Label>
          <ThemedSelect
            id={`billing-mode-${props.endpoint.id}`}
            value={billingMode()}
            options={[
              {
                value: "ditto",
                label: t(msg("Ditto credits · lowest-cost provider")),
              },
              { value: "byok", label: t(msg("My own provider keys")) },
              {
                value: "both",
                label: t(msg("My keys first, Ditto credits as fallback")),
              },
            ]}
            onChange={setBillingMode}
            aria-label={t(msg("Provider routing"))}
          />
          <p class="text-xs text-muted-foreground">
            <T>
              With your own keys (Settings → Usage) Ditto proxies the call on
              your key and still adds memory, tools and traces. An OpenRouter
              key serves every model; a GM key serves Claude (through GM's
              Anthropic-compatible endpoint), GPT and Gemini; Anthropic and
              OpenAI keys serve their own models.
            </T>
          </p>
        </div>
      </div>
      <SavingsCard endpointId={props.endpoint.id} />
      <div class="space-y-2">
        <Label>
          <T>Activity on this endpoint</T>
        </Label>
        <p class="text-xs text-muted-foreground">
          <T>
            Every model id your harness sent in the last 30 days, with what
            Ditto ran and how each request was shaped: a chat turn, a tool
            round, an aside (a short housekeeping prompt the harness sends under
            a smaller model such as titles or classifiers), structured output,
            or a probe. Map a model id, or pin an archetype to a model below.
          </T>
        </p>
        <Show
          when={seenModels().length > 0}
          fallback={
            <p class="text-xs text-muted-foreground">
              <T>No requests yet.</T>
            </p>
          }
        >
          <div class="space-y-1.5">
            <For each={seenModels()}>
              {(m) => (
                <div class="space-y-1 rounded-md border border-border/60 p-2">
                  <div class="flex flex-wrap items-center gap-2 text-xs">
                    <code class="font-mono">{m.requested}</code>
                    <span class="text-muted-foreground">→</span>
                    <button
                      type="button"
                      class="min-w-0 flex-1 truncate rounded border border-input bg-background px-2 py-1 text-left font-mono"
                      onClick={() =>
                        setRouteEditing(
                          routeEditing() === m.requested ? null : m.requested
                        )
                      }
                    >
                      {routes()[m.requested] ?? m.resolvedModel}
                      <Show when={!routes()[m.requested]}>
                        <span class="ml-1 text-muted-foreground">
                          (<T>auto</T>)
                        </span>
                      </Show>
                    </button>
                    <Badge variant="secondary">{m.count}×</Badge>
                    <For each={Object.entries(m.kinds)}>
                      {([kind, n]) => (
                        <Badge variant="outline">
                          {kind} {n}
                        </Badge>
                      )}
                    </For>
                    <Show when={routes()[m.requested]}>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        class="h-7 px-2 text-xs"
                        onClick={() => setRoute(m.requested, "")}
                      >
                        <T>Reset</T>
                      </Button>
                    </Show>
                  </div>
                  <Show when={routeEditing() === m.requested}>
                    <ModelNamePicker
                      value={routes()[m.requested] ?? ""}
                      onSelect={(n) => {
                        setRoute(m.requested, n)
                        setRouteEditing(null)
                      }}
                      defaultLabel={m.resolvedModel || DEFAULT_MODEL}
                      hideSelectedSummary
                    />
                  </Show>
                </div>
              )}
            </For>
          </div>
        </Show>
        <div class="space-y-1.5">
          <p class="text-xs font-medium">
            <T>Route by request archetype</T>
          </p>
          <For each={seenKinds()}>
            {(kind) => (
              <div class="space-y-1 rounded-md border border-border/60 p-2">
                <div class="flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant="outline">{kind}</Badge>
                  <span class="text-muted-foreground">
                    {kindDescription(kind, t)}
                  </span>
                  <span class="text-muted-foreground">→</span>
                  <button
                    type="button"
                    class="min-w-0 flex-1 truncate rounded border border-input bg-background px-2 py-1 text-left font-mono"
                    onClick={() =>
                      setKindEditing(kindEditing() === kind ? null : kind)
                    }
                  >
                    {kindRoutes()[kind] ?? t(msg("requested model"))}
                    <Show when={!kindRoutes()[kind]}>
                      <span class="ml-1 text-muted-foreground">
                        (<T>auto</T>)
                      </span>
                    </Show>
                  </button>
                  <Show when={kindRoutes()[kind]}>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      class="h-7 px-2 text-xs"
                      onClick={() => setKindRoute(kind, "")}
                    >
                      <T>Reset</T>
                    </Button>
                  </Show>
                </div>
                <Show when={kindEditing() === kind}>
                  <ModelNamePicker
                    value={kindRoutes()[kind] ?? ""}
                    onSelect={(n) => {
                      setKindRoute(kind, n)
                      setKindEditing(null)
                    }}
                    defaultLabel={t(msg("requested model"))}
                    hideSelectedSummary
                  />
                </Show>
              </div>
            )}
          </For>
        </div>
      </div>
      <div class="space-y-2">
        <div class="flex items-center justify-between">
          <Label>
            <T>Model aliases</T>
          </Label>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={aliases().length >= INFERENCE_MAX_ALIASES}
            onClick={addAlias}
          >
            <Plus class="mr-1 h-3.5 w-3.5" />
            <T>Add alias</T>
          </Button>
        </div>
        <p class="text-xs text-muted-foreground">
          <T>
            Aliases are extra model names this endpoint answers to, each mapped
            to a provider model. They show up in the model list your client
            fetches.
          </T>
        </p>
        <For each={aliases()}>
          {([alias, target], i) => (
            <div class="space-y-1 rounded-md border border-border/60 p-2">
              <div class="flex items-center gap-2">
                <Input
                  class="max-w-[12rem] font-mono text-xs"
                  value={alias}
                  placeholder="fast"
                  aria-label={t(msg("Alias name"))}
                  aria-invalid={
                    alias !== "" && !INFERENCE_SLUG_PATTERN.test(alias)
                  }
                  onInput={(e) =>
                    setAlias(i(), e.currentTarget.value.toLowerCase(), target)
                  }
                />
                <span class="text-xs text-muted-foreground">→</span>
                <button
                  type="button"
                  class="min-w-0 flex-1 truncate rounded border border-input bg-background px-2 py-1.5 text-left font-mono text-xs"
                  onClick={() =>
                    setAliasEditing(aliasEditing() === i() ? null : i())
                  }
                >
                  {target}
                </button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  class="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                  onClick={() => removeAlias(i())}
                  aria-label={t(msg("Remove alias {{alias}}"), { alias })}
                >
                  <Trash2 class="h-4 w-4" />
                </Button>
              </div>
              <Show when={aliasEditing() === i()}>
                <ModelNamePicker
                  value={target}
                  onSelect={(n) => {
                    setAlias(i(), alias, n || DEFAULT_MODEL)
                    setAliasEditing(null)
                  }}
                  defaultLabel={DEFAULT_MODEL}
                  hideSelectedSummary
                />
              </Show>
            </div>
          )}
        </For>
      </div>
      <div class="space-y-1">
        <Label for={`prompt-${props.endpoint.id}`}>
          <T>System prompt</T>
        </Label>
        <Textarea
          id={`prompt-${props.endpoint.id}`}
          rows={3}
          value={systemPrompt()}
          placeholder={t(
            msg("Encode a skill or persona this endpoint always carries…")
          )}
          onInput={(e) => setSystemPrompt(e.currentTarget.value)}
        />
      </div>
      <SpendPolicyFields
        idPrefix={`ep-${props.endpoint.id}`}
        limit={limit()}
        period={period()}
        onLimit={setLimit}
        onPeriod={setPeriod}
      />
      <div class="space-y-2">
        <button
          type="button"
          class="flex items-center gap-1 text-sm font-medium"
          onClick={() => setShowTools(!showTools())}
        >
          <Show
            when={showTools()}
            fallback={<ChevronRight class="h-3.5 w-3.5" />}
          >
            <ChevronDown class="h-3.5 w-3.5" />
          </Show>
          <T>Server-side tools</T>
          <Badge variant="secondary">{selectedTools().length}</Badge>
        </button>
        <p class="text-xs text-muted-foreground">
          <T>
            Ditto runs these on the server during a request: memory search, web
            search, link reading, settings, Google, and your connected MCP
            servers. Your client never sees them as tool calls.
          </T>
        </p>
        <Show when={showTools()}>
          <Show
            when={toolsResolved()}
            fallback={
              <p class="text-xs text-muted-foreground">
                <T>Loading tools…</T>
              </p>
            }
          >
            <ToolPicker
              tools={toolRecords.items}
              selected={(n) => selectedTools().includes(n)}
              onToggle={toggleTool}
            />
          </Show>
        </Show>
      </div>
      <div class="flex justify-end">
        <Button
          size="sm"
          disabled={update.isPending || !aliasesValid()}
          onClick={save}
        >
          {update.isPending ? <T>Saving…</T> : <T>Save endpoint</T>}
        </Button>
      </div>
    </div>
  )
}

const EndpointCard: Component<{
  endpoint: InferenceEndpoint
  baseUrl: string
  initiallyOpen: boolean
  /** Deep-linked from `?endpoint=<slug>`: expand settings and scroll into view. */
  highlighted?: boolean
  /** The active graph's agents: the endpoint's agent is resolved from them. */
  agents: readonly ChatAgent[]
  /** The active graph ("" = personal main). */
  currentKgID: string
  /** Signed-in uid, to flag endpoints another member owns. */
  currentUid: string
  onDelete: () => void
  onToggle: (
    field:
      | "recallEnabled"
      | "recordEnabled"
      | "recordTrace"
      | "recordAttachments"
      | "toolCompression",
    value: boolean
  ) => void
}> = (props) => {
  const t = useT()
  const endpointId = () => props.endpoint.id
  const keys = useInferenceEndpointKeys(endpointId)
  const queryClient = useQueryClient()
  const [liveKeyRecords, setLiveKeyRecords] = createStore<{
    items: InferenceAPIKey[]
  }>({ items: [] })
  let keyScope = props.currentUid
  createEffect(() => {
    const uid = props.currentUid
    void keys.dataUpdatedAt
    if (
      !uid ||
      uid !== keyScope ||
      hasErrorStatus(keys.error, 401) ||
      hasErrorStatus(keys.error, 403)
    ) {
      keyScope = uid
      setLiveKeyRecords("items", [])
      if (
        !uid ||
        hasErrorStatus(keys.error, 401) ||
        hasErrorStatus(keys.error, 403)
      )
        return
    }
    const next = queryClient.getQueryData<{ keys: InferenceAPIKey[] }>([
      "inferenceEndpointKeys",
      endpointId(),
      uid,
    ])
    if (next !== undefined)
      setLiveKeyRecords("items", reconcile(next.keys, { key: "id" }))
  })
  const liveKeys = () => liveKeyRecords.items.filter((key) => !key.revokedAt)
  const [tab, setTab] = createSignal<"settings" | "keys" | "traces" | null>(
    props.initiallyOpen ? "keys" : props.highlighted ? "settings" : null
  )
  const [freshKey, setFreshKey] = createSignal<string | null>(null)
  const toggleTab = (next: "settings" | "keys" | "traces") =>
    setTab(tab() === next ? null : next)
  const pending = () => !isInferenceEndpointActive(props.endpoint)
  // Org-owned endpoints (backend#2442): only owners/admins of the org edit
  // them here; everyone else gets a read-only view and the console link.
  const companies = useCompanies()
  const orgId = () => props.endpoint.companyId ?? ""
  const [resolvedOrg, setResolvedOrg] = createSignal<
    NonNullable<typeof companies.data>["companies"][number] | undefined
  >()
  let resolvedCompanyUid = props.currentUid
  let resolvedOrgId = orgId()
  createEffect(() => {
    // Read status before a scope-change early return so this effect remains
    // subscribed to the new query's pending -> settled transition.
    const companiesSucceeded = companies.isSuccess
    const successfulCompanies = companiesSucceeded ? companies.data : undefined
    const uid = props.currentUid
    const nextOrgId = orgId()
    if (uid !== resolvedCompanyUid) {
      resolvedCompanyUid = uid
      resolvedOrgId = nextOrgId
      setResolvedOrg(undefined)
    }
    if (nextOrgId !== resolvedOrgId) {
      resolvedOrgId = nextOrgId
      setResolvedOrg(undefined)
    }
    if (!nextOrgId) {
      setResolvedOrg(undefined)
      return
    }
    if (
      companies.isError &&
      (hasErrorStatus(companies.error, 401) ||
        hasErrorStatus(companies.error, 403))
    ) {
      setResolvedOrg(undefined)
      return
    }
    // Keep the last permission result for this account and organization through
    // transient pending and ordinary errors so an expanded editor is not remounted.
    if (!companiesSucceeded) return
    setResolvedOrg(
      (successfulCompanies?.companies ?? []).find((c) => c.id === nextOrgId)
    )
  })
  const org = createMemo(() => resolvedOrg())
  const canManage = createMemo(() => {
    if (!orgId()) return true
    if (
      companies.isError &&
      (hasErrorStatus(companies.error, 401) ||
        hasErrorStatus(companies.error, 403))
    )
      return false
    const role = org()?.role ?? ""
    return role === "owner" || role === "admin"
  })
  const consoleURL = () =>
    serviceURL(
      "platform",
      `/endpoints/${encodeURIComponent(props.endpoint.id)}`
    )
  const requiredTierName = usePlanTierName(
    props.endpoint.activation?.requiredTier ?? UNLIMITED_ENDPOINTS_TIER
  )
  const tierName = () =>
    props.endpoint.activation?.requiredTierName || requiredTierName()
  const openUpgrade = () => {
    setSettingsSurfaceTab("usage")
    requestSettings()
  }
  const scrollIntoViewWhenHighlighted = (el: HTMLDivElement) => {
    onMount(() => {
      if (props.highlighted && typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ block: "center", behavior: "smooth" })
      }
    })
  }
  // Move / merge / transfer act on the endpoint's AGENT, which only exists
  // client-side once the endpoint has recorded a turn into the active graph.
  const agentResolution = createMemo(() =>
    resolveEndpointAgent(props.endpoint, props.agents, props.currentKgID)
  )
  const endpointAgent = () => {
    const r = agentResolution()
    return r.status === "resolved" ? r.agent : undefined
  }
  const agentUnavailableReason = () => {
    switch (agentResolution().status) {
      case "no-turns":
        return t(msg("Send one request through this endpoint first"))
      case "other-graph":
        return t(
          msg("Switch to the Ditto this endpoint records into to manage it")
        )
      default:
        return undefined
    }
  }
  const ownedByOther = () =>
    !!props.endpoint.ownerUid && props.endpoint.ownerUid !== props.currentUid
  return (
    <div
      ref={scrollIntoViewWhenHighlighted}
      data-endpoint-slug={props.endpoint.slug}
      class={cn(
        "rounded-lg border px-4 py-3 space-y-2",
        props.initiallyOpen || props.highlighted
          ? "border-primary/50 bg-primary/5"
          : "bg-card"
      )}
    >
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0 flex-1 text-left">
          <div class="flex flex-wrap items-center gap-2">
            <Server class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <code class="text-sm font-medium">{props.endpoint.slug}</code>
            <span class="truncate text-xs text-muted-foreground">
              {props.endpoint.name}
            </span>
            <Show when={pending()}>
              <Badge variant="destructive">
                <T>
                  Waiting for <Var>{tierName()}</Var>
                </T>
              </Badge>
            </Show>
            <Show when={orgId()}>
              <Badge variant="secondary" data-testid="org-badge">
                <Show when={org()} fallback={<T>Organization</T>}>
                  {(c) => <span>{c().name}</span>}
                </Show>
              </Badge>
            </Show>
            <Show when={props.endpoint.accessPolicy}>
              {(policy) => (
                <span class="text-xs text-muted-foreground">
                  <T>
                    keys: <Var>{policy().mintKeys}</Var> · edit:{" "}
                    <Var>{policy().manage}</Var>
                  </T>
                </span>
              )}
            </Show>
          </div>
          <div class="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <Badge variant="outline">{props.endpoint.model}</Badge>
            <Badge variant="secondary">
              <T>
                memory <Var>{props.endpoint.memoryDepth}</Var>
              </T>
            </Badge>
            <Badge variant="secondary">
              <T>
                tools <Var>{props.endpoint.tools.length}</Var>
              </T>
            </Badge>
            <Badge variant="secondary">
              {props.endpoint.spendLimitTokens
                ? `${props.endpoint.spentTokens.toLocaleString()} / ${props.endpoint.spendLimitTokens.toLocaleString()} · ${t(periodLabel(props.endpoint.spendPeriod))}`
                : t(msg("no spending limit"))}
            </Badge>
            <Show when={Object.keys(props.endpoint.aliases).length > 0}>
              <Badge variant="secondary">
                <T>
                  aliases{" "}
                  <Var>{Object.keys(props.endpoint.aliases).length}</Var>
                </T>
              </Badge>
            </Show>
            <Show when={ownedByOther()}>
              <Badge variant="outline" title={props.endpoint.ownerUid}>
                <Show
                  when={props.endpoint.companyId}
                  fallback={<T>Owner: another account</T>}
                >
                  <T>Owner: company member</T>
                </Show>
              </Badge>
            </Show>
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-0.5">
          <AgentActionsMenu
            agent={endpointAgent()}
            agents={props.agents}
            currentKgID={props.currentKgID}
            disabledReason={agentUnavailableReason()}
            class="h-8 w-8"
          />
          <Button
            variant="ghost"
            size="sm"
            class="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
            onClick={props.onDelete}
            aria-label={t(msg("Delete endpoint {{slug}}"), {
              slug: props.endpoint.slug,
            })}
          >
            <Trash2 class="h-4 w-4" />
          </Button>
        </div>
      </div>
      <Show when={pending()}>
        <div
          role="status"
          class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs"
        >
          <p class="min-w-0 flex-1 text-muted-foreground">
            {props.endpoint.activation?.message || (
              <T>
                This endpoint was created by an agent and stays inactive until
                your plan includes it.
              </T>
            )}
          </p>
          <Button size="sm" variant="outline" onClick={openUpgrade}>
            <Show
              when={props.endpoint.activation?.priceHint}
              fallback={
                <T>
                  Upgrade to <Var>{tierName()}</Var>
                </T>
              }
            >
              <T>
                Upgrade to <Var>{tierName()}</Var> (
                <Var>{props.endpoint.activation?.priceHint}</Var>)
              </T>
            </Show>
          </Button>
        </div>
      </Show>
      <div class="flex flex-wrap gap-4 text-xs">
        <label class="flex items-center gap-2">
          <Switch
            checked={props.endpoint.recallEnabled}
            onChange={(v) => props.onToggle("recallEnabled", v)}
            aria-label={t(msg("Recall memories for {{slug}}"), {
              slug: props.endpoint.slug,
            })}
          />
          <T>Recall memories</T>
        </label>
        <label class="flex items-center gap-2">
          <Switch
            checked={props.endpoint.recordEnabled}
            onChange={(v) => props.onToggle("recordEnabled", v)}
            aria-label={t(msg("Record sessions for {{slug}}"), {
              slug: props.endpoint.slug,
            })}
          />
          <T>Record memories</T>
        </label>
        <label class="flex items-center gap-2">
          <Switch
            checked={props.endpoint.recordTrace}
            onChange={(v) => props.onToggle("recordTrace", v)}
            aria-label={t(msg("Record traces for {{slug}}"), {
              slug: props.endpoint.slug,
            })}
          />
          <T>Record raw traces</T>
        </label>
        <label class="flex items-center gap-2">
          <Switch
            checked={props.endpoint.recordAttachments}
            onChange={(v) => props.onToggle("recordAttachments", v)}
            aria-label={t(msg("Save attachments for {{slug}}"), {
              slug: props.endpoint.slug,
            })}
          />
          <T>Save attachments</T>
        </label>
        <label class="flex items-center gap-2 text-xs">
          <Switch
            checked={props.endpoint.toolCompression}
            onChange={(v) => props.onToggle("toolCompression", v)}
            aria-label={t(msg("Compress tool descriptions for {{slug}}"), {
              slug: props.endpoint.slug,
            })}
          />
          <T>Compress tool descriptions</T>
        </label>
      </div>
      <div class="flex gap-1">
        <Button
          size="sm"
          variant={tab() === "keys" ? "secondary" : "ghost"}
          onClick={() => toggleTab("keys")}
        >
          <KeyRound class="mr-1 h-3.5 w-3.5" />
          <T>Keys</T>
        </Button>
        <Button
          size="sm"
          variant={tab() === "settings" ? "secondary" : "ghost"}
          onClick={() => toggleTab("settings")}
        >
          <T>Settings</T>
        </Button>
        <Button
          size="sm"
          variant={tab() === "traces" ? "secondary" : "ghost"}
          onClick={() => toggleTab("traces")}
        >
          <T>Traces</T>
        </Button>
      </div>
      <Show when={tab() === "keys"}>
        <EndpointKeys endpoint={props.endpoint} onCreated={setFreshKey} />
      </Show>
      <Show when={tab() === "settings"}>
        <Show
          when={canManage()}
          fallback={
            <p class="text-sm text-muted-foreground" data-testid="org-readonly">
              <T>
                This endpoint belongs to an organization; owners and admins
                manage it in the developer console.
              </T>
            </p>
          }
        >
          <p class="text-xs text-muted-foreground">
            <T>
              The Ditto this endpoint records into follows its agent: use the
              agent menu's "Move to another Ditto" to change it.
            </T>
          </p>
          <EndpointEditor endpoint={props.endpoint} />
        </Show>
        <Show when={orgId()}>
          <a
            href={consoleURL()}
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1 text-xs text-primary underline-offset-2 hover:underline"
          >
            <ExternalLink class="h-3 w-3" />
            <T>Manage in the developer console</T>
          </a>
        </Show>
      </Show>
      <Show when={tab() === "traces"}>
        <EndpointTraces endpoint={props.endpoint} />
      </Show>
      <Show when={liveKeys().length > 0 || freshKey()}>
        <InferenceIntegrations
          baseUrl={props.baseUrl}
          model={props.endpoint.slug}
          apiKey={freshKey() ?? undefined}
        />
      </Show>
    </div>
  )
}

/**
 * Settings → Developer → Inference endpoints. Endpoints are the customized,
 * tier-limited entity (model, memory, tools, streaming, spend policy); keys are
 * unlimited per-endpoint credentials with their own expiry and spend policy.
 */
const InferenceEndpointsSection: Component = () => {
  const t = useT()
  const endpoints = useInferenceEndpoints()
  // The active graph's agents, for resolving each endpoint's agent. GUARDED:
  // a pending / failed query reads as "no agents" instead of suspending.
  const agentsQuery = useChatAgents()
  const activeKgID = useSelectedKgID()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [agentRecords, setAgentRecords] = createStore<{ items: ChatAgent[] }>({
    items: [],
  })
  let agentsUID = user()?.uid ?? ""
  let agentsGraph = activeKgID() ?? ""
  createEffect(() => {
    const uid = user()?.uid ?? ""
    const graph = activeKgID() ?? ""
    void agentsQuery.dataUpdatedAt
    if (
      !uid ||
      uid !== agentsUID ||
      graph !== agentsGraph ||
      hasErrorStatus(agentsQuery.error, 401) ||
      hasErrorStatus(agentsQuery.error, 403)
    ) {
      agentsUID = uid
      agentsGraph = graph
      setAgentRecords("items", [])
      if (
        !uid ||
        hasErrorStatus(agentsQuery.error, 401) ||
        hasErrorStatus(agentsQuery.error, 403)
      )
        return
    }
    const next = queryClient.getQueryData<{ agents: ChatAgent[] }>([
      "chatAgents",
      graph,
      uid,
    ])
    if (next !== undefined)
      setAgentRecords("items", reconcile(next.agents, { key: "id" }))
  })
  const agents = () => agentRecords.items
  const createEndpoint = useCreateInferenceEndpoint()
  const updateEndpoint = useUpdateInferenceEndpoint()
  const deleteEndpoint = useDeleteInferenceEndpoint()
  const { showConfirmationDialog } = useConfirmationDialog()
  const unlimitedTierName = usePlanTierName(UNLIMITED_ENDPOINTS_TIER)

  const [justCreated, setJustCreated] = createSignal<string | null>(null)
  // `/settings/developer?endpoint=<slug>` (e.g. from `heyditto endpoints open`)
  // expands that card once it is rendered. Read at mount: the settings surface
  // is path-routed and the query is not otherwise consumed.
  const [highlightSlug, setHighlightSlug] = createSignal(
    typeof window === "undefined"
      ? ""
      : endpointSlugFromSearch(window.location.search)
  )
  createEffect(() => {
    // Drop the highlight once the user creates something new so the two
    // "featured" states never compete.
    if (justCreated()) setHighlightSlug("")
  })

  const [resolvedBaseUrl, setResolvedBaseUrl] = createSignal(
    "https://api.heyditto.ai/v1"
  )
  const [resolvedLimit, setResolvedLimit] = createSignal(INFERENCE_UNLIMITED)
  // Guard every .data read: a cold or re-keyed query suspends the app shell.
  const currentList = createMemo(() =>
    endpoints.isSuccess ? (endpoints.data?.endpoints ?? []) : []
  )
  // Endpoint editors have local drafts. The endpoint query returns fresh object
  // instances on every refetch, and Solid's <For> would remount every card when
  // keyed by those instances. Reconcile by durable endpoint id so unchanged
  // cards retain their editor/menu state while live metadata still updates.
  const [endpointRecords, setEndpointRecords] = createStore<
    Record<string, InferenceEndpoint>
  >({})
  const [endpointIds, setEndpointIds] = createSignal<string[]>([])
  let resolvedEndpointScope = user()?.uid ?? ""
  createEffect(() => {
    // Keep tracking the re-keyed query when an auth change clears old data.
    const endpointsSucceeded = endpoints.isSuccess
    const endpointsFailed = endpoints.isError
    const successfulEndpoints = endpointsSucceeded ? endpoints.data : undefined
    const scope = user()?.uid ?? ""
    if (scope !== resolvedEndpointScope) {
      resolvedEndpointScope = scope
      setEndpointIds([])
      setEndpointRecords(reconcile({}))
      setResolvedBaseUrl("https://api.heyditto.ai/v1")
      setResolvedLimit(INFERENCE_UNLIMITED)
    }
    // Retain the last successful list through transient pending and ordinary
    // background failures. A cold load still renders Loading/Error below.
    if (
      endpointsFailed &&
      (hasErrorStatus(endpoints.error, 401) ||
        hasErrorStatus(endpoints.error, 403))
    ) {
      setEndpointIds([])
      setEndpointRecords(reconcile({}))
      setResolvedBaseUrl("https://api.heyditto.ai/v1")
      setResolvedLimit(INFERENCE_UNLIMITED)
      return
    }
    if (!endpointsSucceeded) return
    const incoming = successfulEndpoints?.endpoints ?? currentList()
    setResolvedBaseUrl(
      successfulEndpoints?.baseUrl ?? "https://api.heyditto.ai/v1"
    )
    setResolvedLimit(successfulEndpoints?.limit ?? INFERENCE_UNLIMITED)
    setEndpointIds(incoming.map((endpoint) => endpoint.id))
    setEndpointRecords(
      reconcile(
        Object.fromEntries(
          incoming.map((endpoint) => [endpoint.id, endpoint] as const)
        )
      )
    )
  })
  const baseUrl = resolvedBaseUrl
  const limit = resolvedLimit
  const atLimit = createMemo(
    () => limit() !== INFERENCE_UNLIMITED && endpointIds().length >= limit()
  )

  // One click: the backend picks a name, a unique slug and the default model
  // (GPT Luna); everything is editable on the card afterwards.
  const createNow = () =>
    createEndpoint.mutate(
      {},
      { onSuccess: (created) => setJustCreated(created.id) }
    )

  const confirmDelete = (endpoint: InferenceEndpoint) => {
    showConfirmationDialog({
      title: t(msg("Delete endpoint")),
      content: t(
        msg(
          'Delete "{{slug}}"? Its keys stop working and clients using it as their model will start getting errors. Recorded memories and traces are kept.'
        ),
        { slug: endpoint.slug }
      ),
      confirmLabel: t(msg("Delete")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: () =>
        deleteEndpoint.mutate({ id: endpoint.id, slug: endpoint.slug }),
    })
  }

  // Account changes must recreate account-local endpoint editors even when
  // both accounts can access an endpoint with the same id.
  return (
    <Show keyed when={user()?.uid}>
      {(_uid) => (
        <section class="space-y-4 rounded-lg border border-border/60 p-4">
          <div>
            <h3 class="flex items-center gap-2 text-sm font-medium">
              <Server class="h-4 w-4" /> <T>Router</T>
            </h3>
            <p class="mt-1 max-w-prose text-sm text-muted-foreground">
              <T>
                Ditto Router makes your Ditto account an OpenAI- and
                Anthropic-compatible endpoint. Point Cursor, Claude Code, Cline,
                or any SDK at it with an endpoint key: Ditto injects your
                memories, runs the endpoint's server-side tools, and records
                each session. Endpoints are what you customize; keys are
                unlimited per endpoint.
              </T>
            </p>
          </div>

          <div class="space-y-2">
            <Label>
              <T>Base URL</T>
            </Label>
            <CopyField value={baseUrl()} label={t(msg("base URL"))} />
          </div>

          <div class="space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <Label>
                  <T>Endpoints</T>
                </Label>
                <Show when={limit() !== INFERENCE_UNLIMITED}>
                  <Badge variant={atLimit() ? "destructive" : "secondary"}>
                    {endpointIds().length} / {limit()}
                  </Badge>
                </Show>
              </div>
              <Button
                size="sm"
                disabled={atLimit() || createEndpoint.isPending}
                onClick={createNow}
              >
                <Plus class="mr-1 h-3.5 w-3.5" />
                {createEndpoint.isPending ? (
                  <T>Creating…</T>
                ) : (
                  <T>New endpoint</T>
                )}
              </Button>
            </div>
            <Show when={atLimit()}>
              <p class="text-xs text-muted-foreground">
                <T>
                  Your plan's endpoint slots are used. Upgrade to{" "}
                  <Var>{unlimitedTierName()}</Var> for unlimited endpoints, or
                  add keys to an existing endpoint.
                </T>
              </p>
            </Show>

            <SolidSwitch>
              <Match when={endpoints.isLoading && endpointIds().length === 0}>
                <p class="text-sm text-muted-foreground">
                  <T>Loading endpoints…</T>
                </p>
              </Match>
              <Match when={endpoints.isError && endpointIds().length === 0}>
                <ErrorState
                  title={t(msg("Inference endpoints"))}
                  message={t(msg("Failed to load endpoints"))}
                  onRetry={() => endpoints.refetch()}
                />
              </Match>
              <Match when={endpointIds().length === 0}>
                <p class="text-sm text-muted-foreground">
                  <T>
                    No endpoints yet. Click New endpoint: it starts on GPT Luna
                    with memory on, then create a key and copy a snippet.
                  </T>
                </p>
              </Match>
              <Match when={endpointIds().length > 0}>
                <div class="space-y-2">
                  <For each={endpointIds()}>
                    {(endpointId) => {
                      const endpoint = endpointRecords[endpointId]
                      if (!endpoint) return null
                      return (
                        <EndpointCard
                          endpoint={endpoint}
                          baseUrl={baseUrl()}
                          initiallyOpen={justCreated() === endpoint.id}
                          highlighted={
                            highlightSlug() !== "" &&
                            highlightSlug() === endpoint.slug
                          }
                          agents={agents()}
                          currentKgID={activeKgID() ?? ""}
                          currentUid={user()?.uid ?? ""}
                          onDelete={() => confirmDelete(endpoint)}
                          onToggle={(field, value) =>
                            updateEndpoint.mutate({
                              id: endpoint.id,
                              input: { [field]: value },
                            })
                          }
                        />
                      )
                    }}
                  </For>
                  <Show when={endpoints.isError}>
                    <div class="flex items-center justify-between gap-2 rounded-md border border-destructive/40 px-3 py-2 text-xs text-muted-foreground">
                      <T>
                        Could not refresh endpoints. Showing the last result.
                      </T>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => endpoints.refetch()}
                      >
                        <T>Retry</T>
                      </Button>
                    </div>
                  </Show>
                </div>
              </Match>
            </SolidSwitch>
          </div>

          <p class="text-xs text-muted-foreground">
            <T>
              Any OpenAI chat-completions argument works, including OpenRouter
              extras like provider routing, and any OpenRouter model id can be
              passed as the model. Claude Code and Codex sessions are detected
              automatically and each one becomes its own thread under the
              endpoint; any other client can send <Var>X-Ditto-Session-Id</Var>{" "}
              to keep a project or agent in its own memory thread and trace
              session.
            </T>
          </p>
        </section>
      )}
    </Show>
  )
}

export default InferenceEndpointsSection
