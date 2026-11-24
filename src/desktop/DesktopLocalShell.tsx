import {
  Cloud,
  Cpu,
  Database,
  FolderPlus,
  Lock,
  MessageSquarePlus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Square,
  Terminal,
  Workflow,
  Zap,
} from "lucide-solid"
import { createMemo, createSignal, For, onCleanup, onSettled, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { Wordmark } from "@/components/shell/Brand"
import { msg, T, useT } from "@/i18n"
import { toast } from "@/lib/toast"
import {
  cancelDesktopDittoSignIn,
  generateDesktopPairingCode,
  runDesktopDittoSignIn,
} from "@/lib/desktopDittoSignIn"
import {
  DesktopWalletError,
  provisionDesktopFreeTrialSession,
} from "@/lib/bittensorSignIn"
import type { DesktopFreeInferenceSession } from "@/api/bittensorAuth"
import type {
  DesktopCapabilityEvent,
  DesktopLocalChatMessage,
  DesktopLocalChatSessionSummary,
  DesktopLocalEngine,
  DesktopLocalEnvironment,
  DesktopMemoryStatus,
  DesktopT3ThreadSummary,
} from "@/types/desktopCapabilities"

const LOCAL_UID = "local"

type CloudFeatureKey =
  | "connectors"
  | "workflows"
  | "computers"
  | "sync"

const CLOUD_FEATURES: {
  id: CloudFeatureKey
  label: string
  description: string
}[] = [
  {
    id: "connectors",
    label: "Cloud Connectors",
    description:
      "Connect Gmail, Slack, Discord, Telegram, Calendar, and Google Drive with Ditto Cloud.",
  },
  {
    id: "workflows",
    label: "Cloud Workflows",
    description:
      "Run scheduled automations and background agents even when this laptop is asleep.",
  },
  {
    id: "computers",
    label: "Cathedral Cloud Computers",
    description:
      "Launch managed cloud sandboxes and full-stack coding agents on Ditto Cloud.",
  },
  {
    id: "sync",
    label: "Cloud Memory Sync",
    description:
      "Sync your local memories across mobile, web, and all your computers.",
  },
]

/**
 * Zero-sign-in local-first Ditto Desktop workspace.
 * Boots directly into local chat + local Turso memories with zero login screen.
 * Auto-detects Claude Code CLI, Codex CLI, env API keys (presence-only), Ollama,
 * or falls back silently to the $1 Ditto Router trial via the local ed25519 wallet.
 * Ditto Cloud features prompt inline with a single "Sign in with Ditto" button
 * opening auth.heyditto.ai in the user's default browser.
 */
export default function DesktopLocalShell() {
  const t = useT()
  const [env, setEnv] = createSignal<DesktopLocalEnvironment | null>(null)
  const [selectedEngineId, setSelectedEngineId] = createSignal<string>("")
  const [enginePickerOpen, setEnginePickerOpen] = createSignal(false)
  const [sessions, setSessions] = createSignal<DesktopLocalChatSessionSummary[]>([])
  const [activeSessionId, setActiveSessionId] = createSignal<string | null>(null)
  const [messages, setMessages] = createSignal<DesktopLocalChatMessage[]>([])
  const [streamingText, setStreamingText] = createSignal("")
  const [isSending, setIsSending] = createSignal(false)
  const [prompt, setPrompt] = createSignal("")
  const [memoryStatus, setMemoryStatus] = createSignal<DesktopMemoryStatus | null>(
    null
  )
  const [memoryQuery, setMemoryQuery] = createSignal("")
  const [memoryResults, setMemoryResults] = createSignal<
    { title: string; excerpt: string }[]
  >([])
  const [activeCloudPrompt, setActiveCloudPrompt] =
    createSignal<CloudFeatureKey | null>(null)
  const [signInCode, setSignInCode] = createSignal<string | null>(null)
  const [signingIn, setSigningIn] = createSignal(false)
  const [envLoadFailed, setEnvLoadFailed] = createSignal(false)
  const [errorText, setErrorText] = createSignal<string | null>(null)
  const [t3Threads, setT3Threads] = createSignal<DesktopT3ThreadSummary[]>([])
  const [t3TaskPrompt, setT3TaskPrompt] = createSignal("")
  const [t3Dispatching, setT3Dispatching] = createSignal(false)

  let cachedTrialSession: DesktopFreeInferenceSession | null = null
  let unsubscribeCapabilities: (() => void) | undefined
  let signInRunId = 0

  onCleanup(() => {
    unsubscribeCapabilities?.()
    unsubscribeCapabilities = undefined
    if (signingIn()) cancelDesktopDittoSignIn()
  })

  const activeEngine = createMemo<DesktopLocalEngine | null>(() => {
    const currentEnv = env()
    if (!currentEnv) return null
    return (
      currentEnv.engines.find((item) => item.id === selectedEngineId()) ??
      currentEnv.engines.find(
        (item) => item.id === currentEnv.recommendedEngineId
      ) ??
      currentEnv.engines[0] ??
      null
    )
  })

  const refreshEnvironment = async () => {
    const bridge = window.dittoDesktop?.capabilities
    if (!bridge?.localChatEnv) {
      setEnvLoadFailed(true)
      return
    }
    setEnvLoadFailed(false)
    try {
      const result = await bridge.localChatEnv(LOCAL_UID)
      if (result.ok) {
        setEnv(result.value)
        setErrorText(null)
        if (!selectedEngineId()) {
          setSelectedEngineId(result.value.recommendedEngineId)
        }
        if (result.value.t3Detected) {
          void refreshT3Threads()
        }
        return
      }
      setEnvLoadFailed(true)
      setErrorText(
        t(msg("Could not detect local inference engines. Retry to scan again."))
      )
    } catch {
      setEnvLoadFailed(true)
      setErrorText(
        t(msg("Could not detect local inference engines. Retry to scan again."))
      )
    }
  }

  let historyReqId = 0
  const refreshHistory = async (sessionId?: string) => {
    const bridge = window.dittoDesktop?.capabilities
    if (!bridge?.localChatHistory) return
    const req = ++historyReqId
    const requested = sessionId ?? null
    const result = await bridge.localChatHistory(LOCAL_UID, sessionId)
    if (!result.ok || req !== historyReqId) return
    if (requested && activeSessionId() !== requested) return
    setSessions(result.value.sessions)
    setActiveSessionId(result.value.activeSession)
    setMessages(result.value.messages)
  }

  const refreshMemories = async () => {
    const bridge = window.dittoDesktop?.capabilities
    if (!bridge?.memoryStatus) return
    const result = await bridge.memoryStatus(LOCAL_UID)
    if (result.ok) {
      setMemoryStatus(result.value)
    }
  }

  let t3ThreadsReqSeq = 0

  const refreshT3Threads = async (showError = false) => {
    const bridge = window.dittoDesktop?.capabilities
    if (!bridge?.t3ListThreads) return
    const req = ++t3ThreadsReqSeq
    const result = await bridge.t3ListThreads(LOCAL_UID).catch(() => null)
    if (req !== t3ThreadsReqSeq) return
    if (!result?.ok) {
      if (showError) {
        toast.error(t(msg("Could not refresh T3 Code threads.")))
      }
      return
    }
    setT3Threads(result.value.threads.slice(0, 6))
  }

  const handleDispatchT3Task = async (e?: Event) => {
    e?.preventDefault()
    const message = t3TaskPrompt().trim()
    const bridge = window.dittoDesktop?.capabilities
    if (!message || !bridge?.t3StartThread || t3Dispatching()) return
    setT3Dispatching(true)
    try {
      const result = await bridge.t3StartThread(LOCAL_UID, { message })
      if (!result.ok) {
        toast.error(t(msg("Could not start a T3 Code thread.")))
        return
      }
      setT3TaskPrompt("")
      toast.success(t(msg("Dispatched task to T3 Code.")))
      void refreshT3Threads()
    } catch {
      toast.error(t(msg("Could not start a T3 Code thread.")))
    } finally {
      setT3Dispatching(false)
    }
  }

  let activeSendSeq = 0
  let activeSendRunId: string | null = null
  let activeSendSessionId: string | null = null
  let activeSendAccumulated = ""

  onSettled(() => {
    void refreshEnvironment()
    void refreshHistory()
    void refreshMemories()

    unsubscribeCapabilities?.()
    unsubscribeCapabilities = window.dittoDesktop?.capabilities?.onEvent?.(
      (event: DesktopCapabilityEvent) => {
        if (event.scope === "local-chat") {
          const eventRunId =
            typeof event.runId === "string" ? event.runId : null
          const isRunningSession =
            activeSendSessionId !== null &&
            event.sessionId === activeSendSessionId
          if (event.type === "delta" && typeof event.delta === "string") {
            if (!isSending()) return
            if (!isRunningSession && event.sessionId !== activeSessionId())
              return
            if (activeSendRunId && eventRunId && eventRunId !== activeSendRunId)
              return
            if (!activeSendRunId && eventRunId) activeSendRunId = eventRunId
            activeSendAccumulated += event.delta
            if (event.sessionId === activeSessionId()) {
              setStreamingText(activeSendAccumulated)
            }
          } else if (
            event.type === "done" ||
            event.type === "cancelled" ||
            event.type === "error"
          ) {
            if (!isRunningSession && event.sessionId !== activeSessionId())
              return
            if (activeSendRunId && eventRunId && eventRunId !== activeSendRunId)
              return
            if (!isSending() && !activeSendRunId && !activeSendSessionId) return
            activeSendRunId = null
            activeSendSessionId = null
            activeSendAccumulated = ""
            setStreamingText("")
            setIsSending(false)
            if (event.type === "done") {
              if (event.sessionId === activeSessionId()) {
                void refreshHistory(event.sessionId)
              }
              void refreshMemories()
            } else if (event.type === "error") {
              if (event.sessionId === activeSessionId()) {
                setErrorText(
                  typeof event.message === "string"
                    ? event.message
                    : t(msg("Local chat failed. Try again or switch engines."))
                )
              }
            }
          }
        } else if (event.scope === "memory" && event.type === "done") {
          void refreshMemories()
        }
      }
    )
  })

  const handleSignInWithDitto = async () => {
    if (signingIn()) return
    const run = ++signInRunId
    const code = generateDesktopPairingCode()
    setSignInCode(code)
    setSigningIn(true)
    try {
      const outcome = await runDesktopDittoSignIn(code)
      if (run !== signInRunId) return
      if (!outcome.ok) {
        if (outcome.code !== "cancelled") {
          toast.error(
            outcome.code === "timeout"
              ? t(msg("Sign-in timed out. Try again."))
              : t(msg("Could not complete Ditto sign-in. Try again."))
          )
        }
      } else {
        setActiveCloudPrompt(null)
      }
    } catch {
      if (run !== signInRunId) return
      toast.error(t(msg("Could not complete Ditto sign-in. Try again.")))
    } finally {
      if (run === signInRunId) {
        setSigningIn(false)
        setSignInCode(null)
      }
    }
  }

  const handleCancelSignIn = () => {
    signInRunId += 1
    cancelDesktopDittoSignIn()
    setSigningIn(false)
    setSignInCode(null)
  }

  const getTrialSession = async (): Promise<DesktopFreeInferenceSession> => {
    if (
      cachedTrialSession &&
      Date.parse(cachedTrialSession.expiresAt) - Date.now() > 60_000
    ) {
      return cachedTrialSession
    }
    const fresh = await provisionDesktopFreeTrialSession()
    cachedTrialSession = fresh
    return fresh
  }

  const handleSend = async (e?: Event) => {
    e?.preventDefault()
    const text = prompt().trim()
    const engine = activeEngine()
    const bridge = window.dittoDesktop?.capabilities
    if (!text || !engine || !bridge?.localChatSend || isSending()) return

    setErrorText(null)
    setPrompt("")
    const sendSeq = ++activeSendSeq
    activeSendRunId = null
    activeSendAccumulated = ""
    setIsSending(true)
    setStreamingText("")
    const optimisticSessionId = activeSessionId() ?? crypto.randomUUID()
    activeSendSessionId = optimisticSessionId
    const optimisticMessageId = `optimistic-${Date.now()}`
    setActiveSessionId(optimisticSessionId)
    setMessages((prev) => [
      ...prev,
      {
        id: optimisticMessageId,
        session_id: optimisticSessionId,
        role: "user",
        content: text,
        engine_id: engine.id,
        created_at: new Date().toISOString(),
      },
    ])

    const rollbackOptimistic = () => {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticMessageId))
      setPrompt((prev) => (prev.trim() ? `${text}\n${prev}` : text))
    }

    try {
      let trialSession:
        | { baseUrl: string; apiKey: string; model: string }
        | undefined
      if (engine.id === "free-trial") {
        const provisioned = await getTrialSession().catch((err) => {
          setErrorText(
            err instanceof DesktopWalletError && err.reason === "unavailable"
              ? t(
                  msg(
                    "This computer cannot seal a local trial key. Install a local engine or sign in with Ditto."
                  )
                )
              : err instanceof Error && err.message
                ? err.message
                : t(
                    msg(
                      "Could not start the free trial session. Switch engines or sign in with Ditto."
                    )
                  )
          )
          return null
        })
        if (!provisioned) {
          if (sendSeq === activeSendSeq) {
            activeSendRunId = null
            activeSendSessionId = null
            rollbackOptimistic()
            setIsSending(false)
          }
          return
        }
        trialSession = {
          baseUrl: provisioned.baseUrl,
          apiKey: provisioned.apiKey,
          model: provisioned.model,
        }
      }
      const result = await bridge.localChatSend(LOCAL_UID, {
        sessionId: optimisticSessionId,
        prompt: text,
        engineId: engine.id,
        ...(trialSession ? { trialSession } : {}),
      })
      if (!result.ok) {
        if (sendSeq === activeSendSeq) {
          activeSendRunId = null
          activeSendSessionId = null
          rollbackOptimistic()
          if (!errorText()) {
            setErrorText(
              t(msg("Could not run local reply. Check your engine or try again."))
            )
          }
          setIsSending(false)
          setStreamingText("")
        }
        void refreshHistory(optimisticSessionId)
        return
      }
      if (sendSeq === activeSendSeq) {
        activeSendRunId = null
        activeSendSessionId = null
        if (activeSessionId() === optimisticSessionId) {
          setActiveSessionId(result.value.sessionId)
          setStreamingText("")
          void refreshHistory(result.value.sessionId)
        }
        setIsSending(false)
      }
      void refreshMemories()
    } catch (err) {
      if (sendSeq === activeSendSeq) {
        activeSendRunId = null
        activeSendSessionId = null
        rollbackOptimistic()
        setIsSending(false)
        setStreamingText("")
        if (!errorText()) {
          setErrorText(
            err instanceof Error && err.message
              ? err.message
              : t(msg("Local chat failed. Try again or switch engines."))
          )
        }
      }
      void refreshHistory(optimisticSessionId)
    }
  }

  const handleStop = () => {
    const cancelSessionId =
      activeSendSessionId ?? activeSessionId() ?? undefined
    activeSendSeq += 1
    activeSendRunId = null
    activeSendSessionId = null
    activeSendAccumulated = ""
    void window.dittoDesktop?.capabilities?.localChatCancel?.(
      LOCAL_UID,
      cancelSessionId
    )
    setIsSending(false)
    setStreamingText("")
  }

  const handleSearchMemories = async (query: string) => {
    setMemoryQuery(query)
    const trimmed = query.trim()
    const bridge = window.dittoDesktop?.capabilities
    if (!trimmed || !bridge?.memorySearch) {
      setMemoryResults([])
      return
    }
    const result = await bridge
      .memorySearch(LOCAL_UID, trimmed)
      .catch(() => null)
    if (memoryQuery().trim() !== trimmed) return
    if (!result?.ok) {
      setMemoryResults([])
      return
    }
    if (result.ok) {
      const fromMatches = result.value.matches.map((m) => ({
        title: m.title || m.source,
        excerpt: m.excerpt,
      }))
      const fromHarness = (result.value.memories || [])
        .filter((item): item is Record<string, unknown> =>
          Boolean(item && typeof item === "object")
        )
        .map((item) => ({
          title: String(item.title || "Local memory"),
          excerpt: String(item.summary || item.prompt || item.response || "").slice(
            0,
            240
          ),
        }))
      setMemoryResults([...fromHarness, ...fromMatches].slice(0, 8))
    }
  }

  const handleAddMemoryFolder = async () => {
    const bridge = window.dittoDesktop?.capabilities
    if (!bridge?.memoryChooseRoot) return
    const result = await bridge.memoryChooseRoot(LOCAL_UID)
    if (result.ok && result.value) {
      void bridge.memoryScan?.(LOCAL_UID)
      void refreshMemories()
    }
  }

  const startNewChat = () => {
    setActiveSessionId(null)
    setMessages([])
    setStreamingText("")
    setErrorText(null)
    setActiveCloudPrompt(null)
  }

  const activeCloudFeature = createMemo(() =>
    CLOUD_FEATURES.find((f) => f.id === activeCloudPrompt()) ?? null
  )

  return (
    <div
      class="flex h-screen w-screen overflow-hidden bg-background text-foreground"
      data-testid="desktop-local-shell"
    >
      {/* Left sidebar: Local Chats, Local Turso Memories, Ditto Cloud funnel */}
      <aside class="flex w-72 shrink-0 flex-col border-r border-border bg-card/40">
        <div class="flex items-center justify-between border-b border-border px-4 py-3">
          <div class="flex items-center gap-2">
            <Wordmark class="h-5" />
            <span class="rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              {env()?.harnessAvailable ? "Local · Turso" : "Local"}
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={startNewChat}
            aria-label={t(msg("New local chat"))}
          >
            <MessageSquarePlus class="h-4 w-4" />
          </Button>
        </div>

        <div class="flex-1 space-y-5 overflow-y-auto px-3 py-3">
          {/* Local chats */}
          <section class="space-y-1.5">
            <div class="flex items-center justify-between px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <span>
                <T>Local Chats</T>
              </span>
            </div>
            <Show
              when={sessions().length > 0}
              fallback={
                <p class="px-2 py-1 text-xs text-muted-foreground">
                  <T>Stored privately on this computer.</T>
                </p>
              }
            >
              <div class="space-y-1">
                <For each={sessions()}>
                  {(session) => (
                    <button
                      type="button"
                      class={`w-full truncate rounded-md px-2.5 py-1.5 text-left text-sm transition-colors ${
                        activeSessionId() === session.session_id
                          ? "bg-muted font-medium text-foreground"
                          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                      }`}
                      onClick={() => {
                        setActiveCloudPrompt(null)
                        setStreamingText(
                          isSending() && session.session_id === activeSendSessionId
                            ? activeSendAccumulated
                            : ""
                        )
                        setErrorText(null)
                        setActiveSessionId(session.session_id)
                        void refreshHistory(session.session_id)
                      }}
                    >
                      {session.title || t(msg("Local conversation"))}
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </section>

          {/* Local memories (Turso ditto-harness + folder index) */}
          <section class="space-y-2 border-t border-border/60 pt-3">
            <div class="flex items-center justify-between px-1">
              <span class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <Database class="h-3.5 w-3.5" />
                <T>Local Memories</T>
              </span>
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  class="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  title={t(msg("Index a folder"))}
                  onClick={() => void handleAddMemoryFolder()}
                >
                  <FolderPlus class="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  class="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  title={t(msg("Rescan local index"))}
                  onClick={() =>
                    void window.dittoDesktop?.capabilities?.memoryScan?.(
                      LOCAL_UID
                    )
                  }
                >
                  <RefreshCw class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div class="relative">
              <Search class="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <input
                type="search"
                value={memoryQuery()}
                onInput={(e) => void handleSearchMemories(e.currentTarget.value)}
                placeholder={t(msg("Search local memories…"))}
                class="w-full rounded-md border border-border bg-input py-1.5 pl-8 pr-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
            <Show when={memoryStatus()?.roots?.length}>
              <p class="px-1 text-[11px] text-muted-foreground">
                {memoryStatus()!.roots.length}{" "}
                {memoryStatus()!.roots.length === 1
                  ? t(msg("folder indexed"))
                  : t(msg("folders indexed"))}
              </p>
            </Show>
            <Show when={memoryResults().length > 0}>
              <div class="space-y-1.5">
                <For each={memoryResults()}>
                  {(item) => (
                    <div class="rounded-md border border-border/60 bg-background/60 p-2 text-xs">
                      <div class="font-medium text-foreground">{item.title}</div>
                      <div class="mt-0.5 line-clamp-2 text-muted-foreground">
                        {item.excerpt}
                      </div>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </section>

          {/* Native T3 Code CLI dispatch (when t3 is detected locally) */}
          <Show when={env()?.t3Detected}>
            <section
              class="space-y-2 border-t border-border/60 pt-3"
              data-testid="desktop-t3-panel"
            >
              <div class="flex items-center justify-between px-1">
                <span class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <Terminal class="h-3.5 w-3.5" />
                  <T>T3 Code</T>
                </span>
                <button
                  type="button"
                  class="inline-flex h-11 w-11 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                  title={t(msg("Refresh T3 threads"))}
                  aria-label={t(msg("Refresh T3 threads"))}
                  onClick={() => void refreshT3Threads(true)}
                >
                  <RefreshCw class="h-3.5 w-3.5" />
                </button>
              </div>
              <form
                onSubmit={(e) => void handleDispatchT3Task(e)}
                class="flex items-center gap-1.5"
              >
                <input
                  type="text"
                  data-testid="t3-dispatch-input"
                  aria-label={t(msg("Task prompt for T3 Code"))}
                  value={t3TaskPrompt()}
                  onInput={(e) => setT3TaskPrompt(e.currentTarget.value)}
                  placeholder={t(msg("Dispatch task to T3…"))}
                  class="min-w-0 flex-1 rounded-md border border-border bg-input px-2 py-1 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
                <Button
                  type="submit"
                  size="sm"
                  data-testid="t3-dispatch-submit"
                  aria-label={t(msg("Dispatch task to T3 Code"))}
                  disabled={!t3TaskPrompt().trim() || t3Dispatching()}
                >
                  <Send class="h-3 w-3" />
                </Button>
              </form>
              <Show when={t3Threads().length > 0}>
                <div class="space-y-1">
                  <For each={t3Threads()}>
                    {(thread) => (
                      <div
                        class="truncate rounded-md border border-border/50 bg-background/50 px-2 py-1 text-xs text-muted-foreground"
                        title={thread.title || thread.id}
                      >
                        <span class="font-medium text-foreground">
                          {thread.title || thread.id}
                        </span>
                        <Show when={thread.state}>
                          <span class="ml-1.5 text-[10px] uppercase text-muted-foreground">
                            {thread.state}
                          </span>
                        </Show>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </section>
          </Show>

          {/* Ditto Cloud features — inline sign-in prompts */}
          <section class="space-y-1.5 border-t border-border/60 pt-3">
            <div class="flex items-center gap-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <Cloud class="h-3.5 w-3.5" />
              <span>
                <T>Ditto Cloud</T>
              </span>
            </div>
            <For each={CLOUD_FEATURES}>
              {(feature) => (
                <button
                  type="button"
                  data-testid={`cloud-gate-${feature.id}`}
                  class={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-sm transition-colors ${
                    activeCloudPrompt() === feature.id
                      ? "bg-primary/15 text-foreground"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  }`}
                  onClick={() => setActiveCloudPrompt(feature.id)}
                >
                  <span class="flex items-center gap-2">
                    <Show when={feature.id === "workflows"}>
                      <Workflow class="h-3.5 w-3.5" />
                    </Show>
                    <Show when={feature.id === "computers"}>
                      <Cpu class="h-3.5 w-3.5" />
                    </Show>
                    <Show when={feature.id === "connectors"}>
                      <Zap class="h-3.5 w-3.5" />
                    </Show>
                    <Show when={feature.id === "sync"}>
                      <Cloud class="h-3.5 w-3.5" />
                    </Show>
                    <span>{feature.label}</span>
                  </span>
                  <Lock class="h-3 w-3 opacity-60" />
                </button>
              )}
            </For>
          </section>
        </div>

        {/* Single deduplicated Sign in with Ditto CTA via auth.heyditto.ai */}
        <div class="border-t border-border p-3">
          <Show
            when={signingIn() && signInCode()}
            fallback={
              <Button
                type="button"
                class="w-full font-semibold"
                data-testid="desktop-sign-in-with-ditto"
                onClick={() => void handleSignInWithDitto()}
              >
                <T>Sign in with Ditto</T>
              </Button>
            }
          >
            <div class="space-y-2 rounded-md border border-border bg-muted/40 p-2.5 text-center">
              <p class="text-xs text-muted-foreground">
                <T>Match this code on auth.heyditto.ai:</T>
              </p>
              <p
                class="font-mono text-xl font-semibold tracking-[0.25em]"
                data-testid="desktop-local-pairing-code"
              >
                {signInCode()}
              </p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                class="w-full text-xs"
                onClick={handleCancelSignIn}
              >
                <T>Cancel</T>
              </Button>
            </div>
          </Show>
        </div>
      </aside>

      {/* Main local chat surface or inline Ditto Cloud sign-in prompt */}
      <main class="flex min-w-0 flex-1 flex-col">
        <Show
          when={!activeCloudFeature()}
          fallback={
            <div class="flex flex-1 items-center justify-center p-8">
              <div
                class="w-full max-w-md space-y-4 rounded-xl border border-border bg-card p-6 text-center shadow-sm"
                data-testid="cloud-feature-inline-prompt"
              >
                <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/15 text-primary">
                  <Cloud class="h-6 w-6" />
                </div>
                <h2 class="text-lg font-semibold">
                  {activeCloudFeature()!.label}
                </h2>
                <p class="text-sm text-muted-foreground">
                  {activeCloudFeature()!.description}
                </p>
                <p class="text-xs text-muted-foreground">
                  <T>
                    Sign in once on auth.heyditto.ai in your browser to unlock
                    Ditto Cloud features. Your local chats and memories stay on
                    this computer.
                  </T>
                </p>
                <div class="flex flex-col gap-2 pt-2">
                  <Button
                    type="button"
                    class="w-full font-semibold"
                    disabled={signingIn()}
                    onClick={() => void handleSignInWithDitto()}
                  >
                    <T>Sign in with Ditto</T>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    class="w-full"
                    onClick={() => setActiveCloudPrompt(null)}
                  >
                    <T>Back to local chat</T>
                  </Button>
                </div>
              </div>
            </div>
          }
        >
          {/* Message feed */}
          <div class="flex-1 overflow-y-auto px-6 py-6">
            <div class="mx-auto max-w-3xl space-y-4">
              <Show
                when={messages().length > 0 || streamingText()}
                fallback={
                  <div class="py-16 text-center">
                    <div class="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                      <Sparkles class="h-6 w-6" />
                    </div>
                    <h1 class="text-xl font-semibold">
                      <T>Local-first Ditto</T>
                    </h1>
                    <p class="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
                      <T>
                        Chat immediately with your local CLIs, environment API
                        keys, or $1 free Bittensor inference. Memories stay
                        privately on your computer in Turso.
                      </T>
                    </p>
                    <Show when={env()?.btcliDetected}>
                      <p class="mt-3 inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/50 px-3 py-1 text-xs text-muted-foreground">
                        <span>
                          <T>Bittensor CLI (btcli) detected on this Mac</T>
                        </span>
                      </p>
                    </Show>
                  </div>
                }
              >
                <For each={messages()}>
                  {(message) => (
                    <div
                      class={`flex ${
                        message.role === "user" ? "justify-end" : "justify-start"
                      }`}
                    >
                      <div
                        class={`max-w-[85%] whitespace-pre-wrap rounded-xl px-4 py-3 text-sm leading-relaxed ${
                          message.role === "user"
                            ? "bg-primary text-primary-foreground"
                            : "border border-border bg-card text-foreground"
                        }`}
                      >
                        {message.content}
                      </div>
                    </div>
                  )}
                </For>
                <Show when={streamingText()}>
                  <div class="flex justify-start">
                    <div class="max-w-[85%] whitespace-pre-wrap rounded-xl border border-border bg-card px-4 py-3 text-sm leading-relaxed text-foreground">
                      {streamingText()}
                    </div>
                  </div>
                </Show>
              </Show>

              <Show when={errorText()}>
                {(err) => (
                  <div
                    role="alert"
                    class="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
                  >
                    {err()}
                  </div>
                )}
              </Show>
            </div>
          </div>

          {/* Composer with transparent source badge + engine switcher */}
          <div class="border-t border-border bg-card/30 px-6 py-4">
            <div class="mx-auto max-w-3xl space-y-2">
              <div class="relative flex items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  data-testid="local-engine-badge"
                  class="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/60 px-3 py-1 font-medium text-foreground hover:bg-muted"
                  onClick={() => {
                    if (envLoadFailed() && !env()) {
                      void refreshEnvironment()
                      return
                    }
                    setEnginePickerOpen((open) => !open)
                  }}
                >
                  <span>
                    {activeEngine()
                      ? `Using ${activeEngine()!.badge} · Switch`
                      : envLoadFailed()
                        ? t(msg("Engine detection failed · Retry"))
                        : t(msg("Detecting local engines…"))}
                  </span>
                </button>
                <Show when={env()?.t3Detected}>
                  <span class="rounded-full border border-border/70 px-2.5 py-0.5 text-[11px] text-muted-foreground">
                    t3 CLI ready
                  </span>
                </Show>

                <Show when={enginePickerOpen() && env()}>
                  <div
                    class="absolute bottom-9 left-0 z-20 w-80 rounded-lg border border-border bg-popover p-1.5 shadow-lg"
                    data-testid="local-engine-picker"
                  >
                    <For each={env()!.engines}>
                      {(engine) => (
                        <button
                          type="button"
                          class={`flex w-full flex-col rounded-md px-2.5 py-2 text-left text-xs transition-colors ${
                            activeEngine()?.id === engine.id
                              ? "bg-primary/15 text-foreground"
                              : "text-foreground hover:bg-muted"
                          }`}
                          onClick={() => {
                            setSelectedEngineId(engine.id)
                            setEnginePickerOpen(false)
                          }}
                        >
                          <span class="font-medium">{engine.label}</span>
                          <span class="text-[11px] text-muted-foreground">
                            {engine.detail}
                          </span>
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              </div>

              <form onSubmit={handleSend} class="flex items-end gap-2">
                <textarea
                  rows={2}
                  value={prompt()}
                  onInput={(e) => setPrompt(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault()
                      void handleSend()
                    }
                  }}
                  placeholder={t(msg("Ask Ditto anything locally…"))}
                  disabled={isSending()}
                  class="min-h-[44px] flex-1 resize-none rounded-lg border border-border bg-input px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
                <Show
                  when={isSending()}
                  fallback={
                    <Button
                      type="submit"
                      disabled={!prompt().trim() || !activeEngine()}
                      aria-label={t(msg("Send message"))}
                    >
                      <Send class="h-4 w-4" />
                    </Button>
                  }
                >
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleStop}
                    aria-label={t(msg("Stop generating"))}
                  >
                    <Square class="h-4 w-4" />
                  </Button>
                </Show>
              </form>
            </div>
          </div>
        </Show>
      </main>
    </div>
  )
}
