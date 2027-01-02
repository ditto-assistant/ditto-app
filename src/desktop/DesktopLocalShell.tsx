import { Cloud, Lock } from "lucide-solid"
import ReplyPixel, { createPixelPlace } from "@/components/pixel3d/ReplyPixel"
import { selectableReply } from "@/components/pixel3d/selectedReply"
import {
  createMemo,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import { BLOCKED_ACCOUNT_MESSAGE } from "@/lib/blockedAccount"
import { markStudioShell } from "@/lib/studioShellMark"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import ComposerFrame from "@/components/shell/ComposerFrame"
import {
  AppMark,
  BrandIcon,
  type IconName,
  Wordmark,
} from "@/components/shell/Brand"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useAutoResizeTextarea } from "@/hooks/useAutoResizeTextarea"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { guardSharedButtonPlace } from "@/lib/doubleClick"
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
import type {
  DittoDesktopGammaBalance,
  DittoDesktopGammaKeyStatus,
} from "@/types/desktop"
import type { DesktopChannelBridge } from "@/types/desktopChannels"
import type {
  LocalConversation,
  LocalMessage,
  LocalStatus,
} from "./local-chat-model"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import DesktopGammaPanel from "./DesktopGammaPanel"
import { CloudEnginesPausedNotice } from "./CloudEnginesPausedNotice"
import { LocalChatDataNotice } from "./LocalChatDataNotice"
import {
  GAMMA_ENGINE_ID,
  GAMMA_INSUFFICIENT_BALANCE,
  gammaWallet,
  isGammaFunded,
  withGammaEngine,
} from "./desktopGamma"
import { canReadSignedOutChats } from "./signedOutChats"
import "./DesktopLocalShell.css"

const LOCAL_UID = "local"
/** Chats listed before "Show all". */
const SHORT_CHAT_LIST = 12
const SIDEBAR_COLLAPSED_STORAGE_KEY = "ditto.desktop.localSidebarCollapsed"

function loadSidebarCollapsed(): boolean {
  if (typeof window === "undefined") return false
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "true"
  } catch {
    return false
  }
}

function persistSidebarCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(
      SIDEBAR_COLLAPSED_STORAGE_KEY,
      String(collapsed)
    )
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

type CloudFeatureKey = "connectors" | "workflows" | "computers" | "sync"

const CLOUD_FEATURES: {
  id: CloudFeatureKey
  label: string
  description: string
  icon: IconName | "cloud"
}[] = [
  {
    id: "connectors",
    label: "Cloud connectors",
    description:
      "Connect Gmail, Slack, Discord, Telegram, Calendar, and Google Drive with Ditto Cloud.",
    icon: "plug",
  },
  {
    id: "workflows",
    label: "Cloud workflows",
    description:
      "Run scheduled automations and background agents even when this laptop is asleep.",
    icon: "workflow",
  },
  {
    id: "computers",
    label: "Cathedral cloud computers",
    description:
      "Launch managed cloud sandboxes and full-stack coding agents on Ditto Cloud.",
    icon: "code-mode",
  },
  {
    id: "sync",
    label: "Cloud memory sync",
    description:
      "Sync your local memories across mobile, web, and all your computers.",
    icon: "cloud",
  },
]

function CloudFeatureGlyph(props: { icon: IconName | "cloud"; size?: number }) {
  const size = () => props.size ?? 16
  return (
    <Show
      when={props.icon !== "cloud"}
      fallback={<Cloud size={size()} aria-hidden="true" />}
    >
      <BrandIcon name={props.icon as IconName} size={size()} />
    </Show>
  )
}

/**
 * Zero-sign-in local-first Ditto Desktop workspace.
 * Shares the universal Studio shell chrome, liquid-glass header, markdown
 * message bubbles, and floating composer frame with the web app while keeping
 * desktop-local features (local chats, local Turso memories, T3 Code dispatch,
 * local engine switcher, and inline Ditto Cloud unlock prompts).
 */
export default function DesktopLocalShell() {
  onCleanup(markStudioShell())
  const t = useT()
  const [sidebarCollapsed, setSidebarCollapsed] = createSignal(
    loadSidebarCollapsed()
  )
  const [env, setEnv] = createSignal<DesktopLocalEnvironment | null>(null)
  const [selectedEngineId, setSelectedEngineId] = createSignal<string>("")
  const [enginePickerOpen, setEnginePickerOpen] = createSignal(false)
  const [sessions, setSessions] = createSignal<
    DesktopLocalChatSessionSummary[]
  >([])
  const [activeSessionId, setActiveSessionId] = createSignal<string | null>(
    null
  )
  const [messages, setMessages] = createSignal<DesktopLocalChatMessage[]>([])
  const [streamingText, setStreamingText] = createSignal("")
  const [isSending, setIsSending] = createSignal(false)
  const [sendingSessionId, setSendingSessionId] = createSignal<string | null>(
    null
  )
  const [prompt, setPrompt] = createSignal("")
  const [textareaEl, setTextareaEl] = createSignal<HTMLTextAreaElement | null>(
    null
  )
  const [copiedMessageId, setCopiedMessageId] = createSignal<string | null>(
    null
  )
  const [memoryStatus, setMemoryStatus] =
    createSignal<DesktopMemoryStatus | null>(null)
  const [memoryQuery, setMemoryQuery] = createSignal("")
  const [memoryResults, setMemoryResults] = createSignal<
    { title: string; excerpt: string }[]
  >([])
  const [activeCloudPrompt, setActiveCloudPrompt] =
    createSignal<CloudFeatureKey | null>(null)
  const [signInCode, setSignInCode] = createSignal<string | null>(null)
  const [signingIn, setSigningIn] = createSignal(false)
  // The sign-in step fills the stage until the person goes back to a chat.
  const [signInOnStage, setSignInOnStage] = createSignal(false)
  const [showAllChats, setShowAllChats] = createSignal(false)
  const [envLoadFailed, setEnvLoadFailed] = createSignal(false)
  const [errorText, setErrorText] = createSignal<string | null>(null)
  const [t3Threads, setT3Threads] = createSignal<DesktopT3ThreadSummary[]>([])
  const [t3TaskPrompt, setT3TaskPrompt] = createSignal("")
  const [t3Dispatching, setT3Dispatching] = createSignal(false)
  // Ditto Router (gamma): the no-sign-in hotkey path (desktopGamma.ts).
  const [gammaStatus, setGammaStatus] =
    createSignal<DittoDesktopGammaKeyStatus | null>(null)
  const [gammaBalance, setGammaBalance] =
    createSignal<DittoDesktopGammaBalance | null>(null)
  const [gammaBalanceError, setGammaBalanceError] = createSignal(false)
  const [gammaPublisher, setGammaPublisher] = createSignal<string | null>(null)
  const [gammaNeedsFunding, setGammaNeedsFunding] = createSignal(false)
  const [gammaBusy, setGammaBusy] = createSignal(false)
  // Direct macOS local Slack Desktop cache (read-only, zero Ditto sign-in).
  const [slackStatus, setSlackStatus] = createSignal<LocalStatus | null>(null)
  const [slackLoadError, setSlackLoadError] = createSignal<string | null>(null)
  const [slackChannels, setSlackChannels] = createSignal<LocalConversation[]>(
    []
  )
  const [activeSlackChannel, setActiveSlackChannel] =
    createSignal<LocalConversation | null>(null)
  const [slackMessages, setSlackMessages] = createSignal<LocalMessage[]>([])
  const [slackLoadingMessages, setSlackLoadingMessages] = createSignal(false)
  const [slackQuery, setSlackQuery] = createSignal("")
  const [slackSearchHits, setSlackSearchHits] = createSignal<
    (LocalMessage & {
      channelTitle?: string
      channelKind?: string
      workspaceName?: string
    })[]
  >([])

  useAutoResizeTextarea(textareaEl, { value: prompt })

  let cachedTrialSession: DesktopFreeInferenceSession | null = null
  let unsubscribeCapabilities: (() => void) | undefined
  let copiedResetTimer: ReturnType<typeof setTimeout> | undefined
  let slackSearchTimer: ReturnType<typeof setTimeout> | undefined
  let signInRunId = 0
  let disposed = false

  onCleanup(() => {
    disposed = true
    unsubscribeCapabilities?.()
    unsubscribeCapabilities = undefined
    if (copiedResetTimer !== undefined) clearTimeout(copiedResetTimer)
    if (slackSearchTimer !== undefined) clearTimeout(slackSearchTimer)
    if (signingIn()) cancelDesktopDittoSignIn()
  })

  const toggleSidebar = () => {
    const next = !sidebarCollapsed()
    setSidebarCollapsed(next)
    persistSidebarCollapsed(next)
  }

  // The runtime's engines plus Ditto Router (gamma) when this shell has the
  // gamma bridge. Until the person picks one, the recommendation follows the
  // hotkey's balance (withGammaEngine).
  const engineChoices = createMemo(() => {
    const currentEnv = env()
    if (!currentEnv) return null
    if (!gammaWallet())
      return {
        engines: currentEnv.engines,
        recommendedEngineId: currentEnv.recommendedEngineId,
      }
    return withGammaEngine(currentEnv, isGammaFunded(gammaBalance()))
  })

  const activeEngine = createMemo<DesktopLocalEngine | null>(() => {
    const choices = engineChoices()
    if (!choices) return null
    return (
      choices.engines.find((item) => item.id === selectedEngineId()) ??
      choices.engines.find((item) => item.id === choices.recommendedEngineId) ??
      choices.engines[0] ??
      null
    )
  })

  // The main process keeps this choice and applies it. This only shows it.
  const [excerptChange, setExcerptChange] = createSignal<string[] | null>(null)
  const excerptEngines = () => excerptChange() ?? env()?.excerptEngines ?? []
  const handleExcerptsChange = async (engineId: string, allowed: boolean) => {
    const result = await window.dittoDesktop?.capabilities
      ?.localChatSetExcerpts?.(LOCAL_UID, { engineId, allowed })
      .catch(() => null)
    if (!result?.ok) toast.error(t(msg("Couldn't change that. Try again.")))
    else if (result.value) setExcerptChange(result.value)
  }
  // Ditto Router (gamma) never receives local excerpts, and an engine on this
  // computer sends them nowhere, so neither has anything to ask.
  const excerptChoiceEngine = () => {
    const engine = activeEngine()
    return engine && !engine.onDevice && engine.id !== GAMMA_ENGINE_ID
      ? engine
      : null
  }
  const sharesExcerpts = (engineId: string) =>
    excerptEngines().includes(engineId)
  // The main process refuses these sends itself. This only says why.
  const cloudPaused = () =>
    env()?.pausedFeatures?.includes("local-chat-cloud-engines") ?? false
  const engineIsPaused = () => cloudPaused() && !activeEngine()?.onDevice
  const gammaActive = () => activeEngine()?.id === GAMMA_ENGINE_ID
  const showGammaPanel = () =>
    Boolean(gammaWallet()) &&
    (gammaActive() ||
      isGammaFunded(gammaBalance()) ||
      gammaStatus()?.hasKey === true)

  let gammaReqSeq = 0
  /** Reads the key status, the service and the public balance. No key is made here. */
  const refreshGamma = async () => {
    const wallet = gammaWallet()
    if (!wallet) return
    const req = ++gammaReqSeq
    const status = await wallet.status().catch(() => null)
    if (req !== gammaReqSeq) return
    if (status?.ok) setGammaStatus(status.value)
    const services = await wallet.services().catch(() => null)
    if (req !== gammaReqSeq) return
    if (services?.ok) setGammaPublisher(services.value.publisher)
    if (!status?.ok || !status.value.hasKey) return
    const balance = await wallet.balance().catch(() => null)
    if (req !== gammaReqSeq) return
    if (balance?.ok) {
      setGammaBalance(balance.value)
      setGammaBalanceError(false)
      if (isGammaFunded(balance.value)) setGammaNeedsFunding(false)
      else setGammaNeedsFunding(true)
    } else {
      // A failed read must not leave an old amount on screen as current.
      setGammaBalance(null)
      setGammaBalanceError(true)
    }
  }

  /**
   * Picking the gamma engine creates the dedicated payment hotkey once.
   * Answers whether a key now exists; a failure has already been shown.
   */
  const ensureGammaKey = async (): Promise<boolean> => {
    const wallet = gammaWallet()
    if (!wallet) return false
    if (gammaStatus()?.hasKey) return true
    const created = await wallet.address().catch(() => null)
    if (!created?.ok) {
      toast.error(
        created?.code === "unavailable"
          ? t(
              msg(
                "This computer cannot seal a payment hotkey. Use another engine."
              )
            )
          : t(msg("Could not create a payment hotkey. Try again."))
      )
      return false
    }
    await refreshGamma()
    return true
  }

  const handleImportBtcli = async () => {
    const wallet = gammaWallet()
    if (!wallet || gammaBusy()) return
    setGammaBusy(true)
    try {
      const result = await wallet.importBtcliHotkey().catch(() => null)
      if (result?.ok) {
        setGammaStatus(result.value)
        setGammaBalance(null)
        toast.success(t(msg("Using your btcli hotkey for Ditto Router.")))
        await refreshGamma()
      } else if (result?.code === "unsupported") {
        toast.error(
          t(
            msg(
              "That file is not an unencrypted btcli hotkey. Choose a file under ~/.bittensor/wallets/<wallet>/hotkeys."
            )
          )
        )
      } else if (result?.code !== "cancelled") {
        toast.error(t(msg("Could not use that hotkey. Try again.")))
      }
    } finally {
      setGammaBusy(false)
    }
  }

  const handleRefreshGamma = async () => {
    if (gammaBusy()) return
    setGammaBusy(true)
    try {
      await refreshGamma()
    } finally {
      setGammaBusy(false)
    }
  }

  const activeSession = createMemo(
    () => sessions().find((s) => s.session_id === activeSessionId()) ?? null
  )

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
  let activeSendAccumulated = ""

  let slackReqSeq = 0
  let slackMsgReqSeq = 0
  let slackSearchReqSeq = 0
  const channelBridge = (): DesktopChannelBridge | undefined =>
    window.dittoDesktop?.channels as DesktopChannelBridge | undefined

  const clearLocalSlackViewer = () => {
    slackMsgReqSeq += 1
    slackSearchReqSeq += 1
    if (slackSearchTimer !== undefined) {
      clearTimeout(slackSearchTimer)
      slackSearchTimer = undefined
    }
    setActiveSlackChannel(null)
    setSlackMessages([])
    setSlackLoadingMessages(false)
    setSlackQuery("")
    setSlackSearchHits([])
  }

  const refreshLocalSlack = async () => {
    const channels = channelBridge()
    if (!channels?.channelStatus) return
    const req = ++slackReqSeq
    try {
      const status = await channels.channelStatus("slack")
      if (req !== slackReqSeq) return
      setSlackLoadError(null)
      setSlackStatus(status)
      if (!status?.connected) {
        setSlackChannels([])
        clearLocalSlackViewer()
        return
      }
      const connectedAccts = (status.accounts ?? []).filter(
        (a) => a && a.connected && a.accountId
      )
      let rows: LocalConversation[] = []
      let failedAccounts = 0
      let totalAttempts = 0
      let firstError = ""
      if (connectedAccts.length > 1) {
        totalAttempts = connectedAccts.length
        const lists = await Promise.all(
          connectedAccts.map((acct) =>
            channels
              .channelConversations("slack", acct.accountId)
              .then((items) =>
                (Array.isArray(items) ? items : []).map((row) =>
                  row.accountId ? row : { ...row, accountId: acct.accountId }
                )
              )
              .catch((err) => {
                failedAccounts += 1
                if (!firstError) {
                  firstError =
                    err instanceof Error ? err.message : String(err ?? "")
                }
                return [] as LocalConversation[]
              })
          )
        )
        rows = lists.flat()
      } else {
        totalAttempts = 1
        const singleAcctId = connectedAccts[0]?.accountId
        try {
          const items = await channels.channelConversations("slack")
          rows = (Array.isArray(items) ? items : []).map((row) =>
            row.accountId || !singleAcctId
              ? row
              : { ...row, accountId: singleAcctId }
          )
        } catch (err) {
          failedAccounts = 1
          firstError = err instanceof Error ? err.message : String(err ?? "")
        }
      }
      if (req !== slackReqSeq) return
      // Invalidate stale search results whenever the channel snapshot refreshes.
      slackSearchReqSeq += 1
      if (slackSearchTimer !== undefined) {
        clearTimeout(slackSearchTimer)
        slackSearchTimer = undefined
      }
      setSlackSearchHits([])
      if (failedAccounts > 0 && failedAccounts === totalAttempts) {
        setSlackChannels([])
        clearLocalSlackViewer()
        setSlackLoadError(
          firstError || t(msg("Could not load cached Slack channels."))
        )
        return
      }
      if (failedAccounts > 0) {
        toast.error(
          firstError ||
            t(msg("Some local Slack workspaces could not be loaded."))
        )
      }
      setSlackChannels(rows)
      const activeQuery = slackQuery().trim()
      if (activeQuery) {
        const searchReq = ++slackSearchReqSeq
        void runLocalSlackSearch(activeQuery, searchReq)
      }
    } catch (err) {
      if (req !== slackReqSeq) return
      const message = err instanceof Error ? err.message : String(err ?? "")
      // Non-macOS runtimes reject unsupported services with "Choose a local chat service."
      if (/Choose a local chat service/i.test(message)) {
        setSlackLoadError(null)
        return
      }
      setSlackChannels([])
      clearLocalSlackViewer()
      setSlackLoadError(
        message || t(msg("Could not check local Slack Desktop cache."))
      )
    }
  }

  const openLocalSlackChannel = async (conv: LocalConversation) => {
    const channels = channelBridge()
    if (!channels?.channelMessages) return
    setSignInOnStage(false)
    setActiveCloudPrompt(null)
    setActiveSlackChannel(conv)
    setSlackLoadingMessages(true)
    const req = ++slackMsgReqSeq
    try {
      const list = await channels.channelMessages(
        "slack",
        conv.id,
        80,
        undefined,
        conv.accountId
      )
      if (req !== slackMsgReqSeq) return
      setSlackMessages(Array.isArray(list) ? list : [])
    } catch {
      if (req !== slackMsgReqSeq) return
      setSlackMessages([])
      toast.error(t(msg("Could not read cached Slack messages.")))
    } finally {
      if (req === slackMsgReqSeq) setSlackLoadingMessages(false)
    }
  }

  const runLocalSlackSearch = async (query: string, req: number) => {
    const channels = channelBridge()
    if (!channels?.channelSearch) return
    try {
      const hits = await channels.channelSearch("slack", query, { limit: 15 })
      if (req !== slackSearchReqSeq) return
      setSlackSearchHits(Array.isArray(hits) ? hits : [])
    } catch {
      if (req !== slackSearchReqSeq) return
      setSlackSearchHits([])
      toast.error(t(msg("Could not search local Slack messages.")))
    }
  }

  const handleSearchLocalSlack = (value: string) => {
    setSlackQuery(value)
    if (slackSearchTimer !== undefined) {
      clearTimeout(slackSearchTimer)
      slackSearchTimer = undefined
    }
    const q = value.trim()
    const req = ++slackSearchReqSeq
    if (!q) {
      setSlackSearchHits([])
      return
    }
    slackSearchTimer = setTimeout(() => {
      slackSearchTimer = undefined
      void runLocalSlackSearch(q, req)
    }, 220)
  }

  const handleOpenSlackPrivacySettings = async () => {
    const channels = channelBridge()
    const openSettings = channels?.slackSettings
    if (!openSettings) {
      toast.error(
        t(
          msg(
            "Open macOS System Settings → Privacy & Security → Full Disk Access."
          )
        )
      )
      return
    }
    try {
      await openSettings()
    } catch {
      toast.error(t(msg("Could not open macOS Privacy & Security settings.")))
    }
  }

  const showLocalSlackPanel = () => {
    const st = slackStatus()
    return Boolean(
      (st && (st.connected || st.permissionDenied)) || slackLoadError()
    )
  }

  onSettled(() => {
    void refreshEnvironment()
    void refreshHistory()
    void refreshMemories()
    void refreshGamma()
    void refreshLocalSlack()

    unsubscribeCapabilities?.()
    unsubscribeCapabilities = window.dittoDesktop?.capabilities?.onEvent?.(
      (event: DesktopCapabilityEvent) => {
        if (event.scope === "local-chat") {
          const eventRunId =
            typeof event.runId === "string" ? event.runId : null
          const isRunningSession =
            sendingSessionId() !== null &&
            event.sessionId === sendingSessionId()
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
            if (!isSending() && !activeSendRunId && !sendingSessionId()) return
            activeSendRunId = null
            setSendingSessionId(null)
            activeSendAccumulated = ""
            setStreamingText("")
            setIsSending(false)
            if (event.type === "done") {
              if (event.sessionId === activeSessionId()) {
                void refreshHistory(event.sessionId)
              }
              void refreshMemories()
              if (gammaActive()) void refreshGamma()
            } else if (event.type === "error") {
              if (event.code === GAMMA_INSUFFICIENT_BALANCE) {
                setGammaNeedsFunding(true)
                void refreshGamma()
              }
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

  const visibleSessions = () =>
    showAllChats() ? sessions() : sessions().slice(0, SHORT_CHAT_LIST)

  /** `again` opens the browser anew; the main process ends the first try. */
  const handleSignInWithDitto = async (again = false) => {
    if (signingIn() && !again) {
      setSignInOnStage(true)
      return
    }
    const run = ++signInRunId
    const code = generateDesktopPairingCode()
    setSignInCode(code)
    setSigningIn(true)
    setSignInOnStage(true)
    try {
      const outcome = await runDesktopDittoSignIn(code)
      if (run !== signInRunId) return
      if (!outcome.ok) {
        if (outcome.code !== "cancelled") {
          toast.error(
            outcome.code === "blocked"
              ? t(BLOCKED_ACCOUNT_MESSAGE)
              : outcome.code === "timeout"
                ? t(msg("Sign-in timed out. Try again."))
                : t(msg("Could not complete Ditto sign-in. Try again."))
          )
        }
      } else {
        setActiveCloudPrompt(null)
        if (sessions().length > 0 && canReadSignedOutChats())
          toast.success(
            t(
              msg("You're signed in. Your local chats are in the account menu.")
            )
          )
      }
    } catch {
      if (run !== signInRunId) return
      toast.error(t(msg("Could not complete Ditto sign-in. Try again.")))
    } finally {
      if (run === signInRunId) {
        setSigningIn(false)
        setSignInCode(null)
        setSignInOnStage(false)
      }
    }
  }

  const handleCancelSignIn = () => {
    signInRunId += 1
    cancelDesktopDittoSignIn()
    setSigningIn(false)
    setSignInCode(null)
    setSignInOnStage(false)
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

  let recheckingPause = false
  const handleSend = async (e?: Event) => {
    e?.preventDefault()
    const text = prompt().trim()
    const engine = activeEngine()
    const bridge = window.dittoDesktop?.capabilities
    if (!text || !engine || !bridge?.localChatSend || isSending()) return
    if (engineIsPaused()) {
      // The pause may have ended since.
      if (recheckingPause) return
      recheckingPause = true
      const session = activeSessionId()
      let latest: DesktopLocalEnvironment | null = null
      try {
        const result = await bridge.localChatEnv?.(LOCAL_UID)
        if (result?.ok) latest = result.value
      } catch {
        // Unknown, so the message goes on to the main process, which decides.
      } finally {
        recheckingPause = false
      }
      // Whatever the person changed while waiting wins over this click.
      const unchanged =
        !disposed &&
        !isSending() &&
        prompt().trim() === text &&
        activeSessionId() === session &&
        activeEngine()?.id === engine.id
      const offered =
        !latest ||
        engine.id === GAMMA_ENGINE_ID ||
        latest.engines.some((item) => item.id === engine.id)
      if (latest && !disposed) setEnv(latest)
      if (
        !unchanged ||
        !offered ||
        latest?.pausedFeatures?.includes("local-chat-cloud-engines")
      )
        return
    }

    setErrorText(null)
    setPrompt("")
    // The engine a turn ran on stays chosen, so a balance change (a funded
    // hotkey running out) never silently moves the chat to another engine.
    if (!selectedEngineId()) setSelectedEngineId(engine.id)
    const sendSeq = ++activeSendSeq
    activeSendRunId = null
    activeSendAccumulated = ""
    setIsSending(true)
    setStreamingText("")
    const optimisticSessionId = activeSessionId() ?? crypto.randomUUID()
    setSendingSessionId(optimisticSessionId)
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
      if (engine.id === GAMMA_ENGINE_ID && !(await ensureGammaKey())) {
        // No payment hotkey, so the runtime would refuse the turn: stop here
        // instead of sending a request that cannot succeed.
        if (sendSeq === activeSendSeq) {
          activeSendRunId = null
          setSendingSessionId(null)
          rollbackOptimistic()
          setIsSending(false)
        }
        return
      }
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
            setSendingSessionId(null)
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
      if (result.ok && result.value.memorySaved === false)
        toast.info(t(msg("This chat was saved, but not added to memory.")))
      if (!result.ok) {
        const paused = result.code === "feature-paused"
        if (paused) void refreshEnvironment()
        if (sendSeq === activeSendSeq) {
          activeSendRunId = null
          setSendingSessionId(null)
          rollbackOptimistic()
          if (!paused && !errorText()) {
            setErrorText(
              t(
                msg(
                  "Could not run local reply. Check your engine or try again."
                )
              )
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
        setSendingSessionId(null)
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
        setSendingSessionId(null)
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
    const cancelSessionId = sendingSessionId() ?? activeSessionId() ?? undefined
    activeSendSeq += 1
    activeSendRunId = null
    setSendingSessionId(null)
    activeSendAccumulated = ""
    void window.dittoDesktop?.capabilities?.localChatCancel?.(
      LOCAL_UID,
      cancelSessionId
    )
    setIsSending(false)
    setStreamingText("")
  }

  const handleCopyMessage = async (id: string, text: string) => {
    const ok = await copyTextToClipboard(text)
    if (!ok) {
      toast.error(t(msg("Failed to copy to clipboard")))
      return
    }
    setCopiedMessageId(id)
    if (copiedResetTimer !== undefined) clearTimeout(copiedResetTimer)
    copiedResetTimer = setTimeout(() => {
      copiedResetTimer = undefined
      if (copiedMessageId() === id) setCopiedMessageId(null)
    }, 2000)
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
        excerpt: String(
          item.summary || item.prompt || item.response || ""
        ).slice(0, 240),
      }))
    setMemoryResults([...fromHarness, ...fromMatches].slice(0, 8))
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

  const handleRescanMemories = () => {
    void window.dittoDesktop?.capabilities?.memoryScan?.(LOCAL_UID)
  }

  const handleAddCodingChats = async () => {
    const result = await window.dittoDesktop?.capabilities
      ?.memoryAddCodingChats?.(LOCAL_UID)
      .catch(() => null)
    if (!result?.ok) toast.error(t(msg("The scan stopped. Try again.")))
    void refreshMemories()
  }

  const handleRemoveCodingChats = async () => {
    const result = await window.dittoDesktop?.capabilities
      ?.memoryRemoveCodingChats?.(LOCAL_UID)
      .catch(() => null)
    if (result?.ok) toast.success(t(msg("Removed Codex and Cursor chats.")))
    else toast.error(t(msg("Couldn't finish removing those chats. Try again.")))
    void refreshMemories()
    void handleSearchMemories(memoryQuery())
  }

  const startNewChat = () => {
    setSignInOnStage(false)
    setActiveSessionId(null)
    setMessages([])
    setStreamingText("")
    setErrorText(null)
    setActiveCloudPrompt(null)
    setActiveSlackChannel(null)
    textareaEl()?.focus({ preventScroll: true })
  }

  const activeCloudFeature = createMemo(
    () => CLOUD_FEATURES.find((f) => f.id === activeCloudPrompt()) ?? null
  )

  const headerTitle = createMemo(() => {
    if (signInOnStage()) return t(msg("Sign in with Ditto"))
    const slackConv = activeSlackChannel()
    if (slackConv) {
      return slackConv.kind === "direct"
        ? slackConv.title
        : `#${slackConv.title}`
    }
    const cloud = activeCloudFeature()
    if (cloud) return cloud.label
    const session = activeSession()
    if (session?.title) return session.title
    return t(msg("Ditto"))
  })

  const localBadgeText = () => "Local"

  const hasConversationContent = () =>
    messages().length > 0 || Boolean(streamingText()) || isSending()

  const composerMode = () =>
    isSending() ? "stop" : prompt().trim() && activeEngine() ? "ready" : "idle"

  return (
    <div
      class={[
        "product-shell studio-shell desktop-local-shell",
        {
          "is-desktop-rail-only is-desktop-icon-rail": sidebarCollapsed(),
        },
      ]}
      data-app-shell="v2"
      data-testid="desktop-local-shell"
    >
      {/* aria-current="false": see the skip links in Shell.tsx (DITTO-4081). */}
      <a href="#main-content" class="skip-link" aria-current="false">
        <T>Skip to main content</T>
      </a>

      {/* Fixed top-left sidebar toggle matching Shell.tsx, before the
          sidebar so that Tab reaches it first (DITTO-4084) */}
      <div class="shell-sidebar-controls">
        <button
          type="button"
          class="studio-icon-button shell-sidebar-toggle"
          aria-label={
            sidebarCollapsed()
              ? t(msg("Expand sidebar"))
              : t(msg("Collapse sidebar"))
          }
          title={
            sidebarCollapsed()
              ? t(msg("Expand sidebar"))
              : t(msg("Collapse sidebar"))
          }
          aria-expanded={!sidebarCollapsed() ? "true" : "false"}
          aria-controls="desktop-local-context-pane"
          onClick={toggleSidebar}
        >
          <BrandIcon name="sidebar" />
        </button>
      </div>

      {/* Left sidebar using the universal Studio paned sidebar + collapsed icon rail */}
      <aside
        class="desktop-sidebar"
        aria-label={t(msg("Ditto local navigation"))}
        data-sidebar-state={sidebarCollapsed() ? "collapsed" : "expanded"}
      >
        <div
          class={[
            "studio-sidebar is-paned",
            { "is-collapsed": sidebarCollapsed() },
          ]}
        >
          <section
            id="desktop-local-context-pane"
            class="studio-panel"
            aria-label={t(msg("Local workspace"))}
            hidden={sidebarCollapsed()}
            inert={sidebarCollapsed()}
          >
            <header class="studio-panel-head">
              <div class="desktop-local-brand">
                <Wordmark label="Ditto" />
                <span class="desktop-local-badge">{localBadgeText()}</span>
              </div>
              <button
                type="button"
                class="studio-icon-button studio-panel-search"
                onClick={startNewChat}
                aria-label={t(msg("New local chat"))}
                title={t(msg("New local chat"))}
              >
                <BrandIcon name="chat-plus" />
              </button>
            </header>

            <div class="studio-sidebar-scroll desktop-local-sidebar-sections">
              {/* Local chats */}
              <section
                class="studio-section"
                aria-label={t(msg("Local chats"))}
              >
                <div class="studio-section-head">
                  <span class="studio-section-toggle">
                    <span>
                      <T>Local chats</T>
                    </span>
                  </span>
                </div>
                <Show
                  when={sessions().length > 0}
                  fallback={
                    <p class="studio-section-empty">
                      <T>Stored privately on this computer.</T>
                    </p>
                  }
                >
                  <div class="studio-section-body">
                    <For each={visibleSessions()}>
                      {(session) => {
                        const selected = () =>
                          !activeCloudPrompt() &&
                          !activeSlackChannel() &&
                          activeSessionId() === session.session_id
                        return (
                          <div
                            class={[
                              "studio-recent-row",
                              { "is-selected": selected() },
                            ]}
                          >
                            <button
                              type="button"
                              class="studio-recent"
                              aria-current={selected() ? "page" : undefined}
                              onClick={() => {
                                setSignInOnStage(false)
                                setActiveCloudPrompt(null)
                                setActiveSlackChannel(null)
                                setStreamingText(
                                  isSending() &&
                                    session.session_id === sendingSessionId()
                                    ? activeSendAccumulated
                                    : ""
                                )
                                setErrorText(null)
                                setActiveSessionId(session.session_id)
                                void refreshHistory(session.session_id)
                              }}
                            >
                              <BrandIcon name="chats" size={15} />
                              <span>
                                {session.title || t(msg("Local conversation"))}
                              </span>
                            </button>
                          </div>
                        )
                      }}
                    </For>
                    <Show when={sessions().length > SHORT_CHAT_LIST}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        class="w-full text-xs"
                        aria-expanded={showAllChats() ? "true" : "false"}
                        onClick={() => setShowAllChats(!showAllChats())}
                      >
                        {showAllChats()
                          ? t(msg("Show less"))
                          : t(msg("Show all"))}
                      </Button>
                    </Show>
                  </div>
                </Show>
              </section>

              {/* Local memories (Turso ditto-harness + folder index) */}
              <section
                class="studio-section desktop-local-section-divider"
                aria-label={t(msg("Local memories"))}
              >
                <div class="studio-section-head">
                  <span class="studio-section-toggle">
                    <span>
                      <T>Local memories</T>
                    </span>
                  </span>
                  <div class="studio-section-actions">
                    <button
                      type="button"
                      class="studio-icon-button studio-section-action"
                      title={t(msg("Index a folder"))}
                      aria-label={t(msg("Index a folder"))}
                      onClick={() => void handleAddMemoryFolder()}
                    >
                      <BrandIcon name="folder" size={16} />
                    </button>
                    <button
                      type="button"
                      class="studio-icon-button studio-section-action"
                      title={t(msg("Rescan local index"))}
                      aria-label={t(msg("Rescan local index"))}
                      onClick={handleRescanMemories}
                    >
                      <BrandIcon name="reset" size={16} />
                    </button>
                  </div>
                </div>
                <label class="directory-search desktop-local-search">
                  <BrandIcon name="search" size={15} />
                  <input
                    type="search"
                    class="directory-search-input"
                    value={memoryQuery()}
                    onInput={(e) =>
                      void handleSearchMemories(e.currentTarget.value)
                    }
                    placeholder={t(msg("Search local memories…"))}
                    aria-label={t(msg("Search local memories"))}
                  />
                </label>
                <Show when={memoryStatus()?.roots?.length}>
                  <p class="desktop-local-meta-note">
                    {memoryStatus()!.roots.length}{" "}
                    {memoryStatus()!.roots.length === 1
                      ? t(msg("folder indexed"))
                      : t(msg("folders indexed"))}
                  </p>
                </Show>
                <Show when={memoryResults().length > 0}>
                  <div class="desktop-local-memory-results">
                    <For each={memoryResults()}>
                      {(item) => (
                        <div class="desktop-local-memory-card">
                          <div class="desktop-local-memory-title">
                            {item.title}
                          </div>
                          <div class="desktop-local-memory-excerpt">
                            {item.excerpt}
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </section>

              {/* Local Slack Desktop cache (macOS, zero Ditto sign-in) */}
              <Show when={showLocalSlackPanel()}>
                <section
                  class="studio-section desktop-local-section-divider"
                  data-testid="desktop-local-slack-panel"
                  aria-label={t(msg("Local Slack"))}
                >
                  <div class="studio-section-head">
                    <span class="studio-section-toggle">
                      <span>
                        <T>Local Slack</T>
                      </span>
                    </span>
                    <div class="studio-section-actions">
                      <button
                        type="button"
                        class="studio-icon-button studio-section-action"
                        title={t(msg("Refresh local Slack cache"))}
                        aria-label={t(msg("Refresh local Slack cache"))}
                        onClick={() => void refreshLocalSlack()}
                      >
                        <BrandIcon name="reset" size={16} />
                      </button>
                    </div>
                  </div>
                  <Show
                    when={
                      Boolean(slackStatus()?.connected) && !slackLoadError()
                    }
                    fallback={
                      <div
                        class="desktop-local-slack-permission"
                        data-testid="local-slack-permission-prompt"
                      >
                        <p class="desktop-local-meta-note">
                          {slackLoadError() ||
                            slackStatus()?.detail ||
                            t(
                              msg(
                                "Allow Ditto Desktop to access Slack data in macOS Privacy & Security settings."
                              )
                            )}
                        </p>
                        <Show
                          when={Boolean(slackLoadError())}
                          fallback={
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              data-testid="local-slack-open-privacy"
                              class="w-full text-xs"
                              onClick={() =>
                                void handleOpenSlackPrivacySettings()
                              }
                            >
                              <T>Open Privacy Settings</T>
                            </Button>
                          }
                        >
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            data-testid="local-slack-retry"
                            class="w-full text-xs"
                            onClick={() => void refreshLocalSlack()}
                          >
                            <T>Retry local Slack</T>
                          </Button>
                        </Show>
                      </div>
                    }
                  >
                    <label class="directory-search desktop-local-search">
                      <BrandIcon name="search" size={15} />
                      <input
                        type="search"
                        data-testid="local-slack-search-input"
                        class="directory-search-input"
                        value={slackQuery()}
                        onInput={(e) =>
                          handleSearchLocalSlack(e.currentTarget.value)
                        }
                        placeholder={t(msg("Search local Slack…"))}
                        aria-label={t(msg("Search local Slack"))}
                      />
                    </label>
                    <Show when={slackSearchHits().length > 0}>
                      <div
                        class="desktop-local-memory-results"
                        data-testid="local-slack-search-results"
                      >
                        <For each={slackSearchHits().slice(0, 6)}>
                          {(hit) => (
                            <button
                              type="button"
                              class="desktop-local-memory-card desktop-local-slack-hit"
                              onClick={() => {
                                const conv = slackChannels().find(
                                  (c) =>
                                    c.id === hit.channelId &&
                                    (!hit.accountId ||
                                      !c.accountId ||
                                      c.accountId === hit.accountId)
                                ) ?? {
                                  id: hit.channelId || "",
                                  accountId: hit.accountId,
                                  title:
                                    hit.channelTitle ||
                                    hit.channelId ||
                                    "Slack",
                                  kind: hit.channelKind || "channel",
                                  guildName: hit.workspaceName,
                                }
                                if (conv.id) void openLocalSlackChannel(conv)
                              }}
                            >
                              <div class="desktop-local-memory-title">
                                {hit.channelKind === "direct" ? "@" : "#"}
                                {hit.channelTitle || hit.channelId} ·{" "}
                                {hit.author?.displayName || "Unknown"}
                              </div>
                              <div class="desktop-local-memory-excerpt">
                                {(hit.content || "").slice(0, 140)}
                              </div>
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>
                    <div class="studio-section-body">
                      <For each={slackChannels().slice(0, 14)}>
                        {(conv) => {
                          const selected = () =>
                            activeSlackChannel()?.id === conv.id &&
                            activeSlackChannel()?.accountId === conv.accountId
                          return (
                            <div
                              class={[
                                "studio-recent-row",
                                { "is-selected": selected() },
                              ]}
                            >
                              <button
                                type="button"
                                data-testid={`local-slack-channel-${conv.id}`}
                                class="studio-recent desktop-local-slack-row"
                                aria-current={selected() ? "page" : undefined}
                                onClick={() => void openLocalSlackChannel(conv)}
                              >
                                <ConnectorLogo provider="slack" size={14} />
                                <span class="desktop-local-slack-title">
                                  {conv.kind === "direct" ? "" : "#"}
                                  {conv.title}
                                </span>
                                <Show when={(conv.cachedMessageCount ?? 0) > 0}>
                                  <span class="desktop-local-slack-count">
                                    {conv.cachedMessageCount}
                                  </span>
                                </Show>
                              </button>
                            </div>
                          )
                        }}
                      </For>
                    </div>
                  </Show>
                </section>
              </Show>

              {/* Native T3 Code CLI dispatch (when t3 is detected locally) */}
              <Show when={env()?.t3Detected}>
                <section
                  class="studio-section desktop-local-section-divider"
                  data-testid="desktop-t3-panel"
                  aria-label={t(msg("T3 Code"))}
                >
                  <div class="studio-section-head">
                    <span class="studio-section-toggle">
                      <span>
                        <T>T3 Code</T>
                      </span>
                    </span>
                    <div class="studio-section-actions">
                      <button
                        type="button"
                        class="studio-icon-button studio-section-action"
                        title={t(msg("Refresh T3 threads"))}
                        aria-label={t(msg("Refresh T3 threads"))}
                        onClick={() => void refreshT3Threads(true)}
                      >
                        <BrandIcon name="reset" size={16} />
                      </button>
                    </div>
                  </div>
                  <form
                    onSubmit={(e) => void handleDispatchT3Task(e)}
                    class="desktop-local-t3-form"
                  >
                    <Input
                      type="text"
                      data-testid="t3-dispatch-input"
                      aria-label={t(msg("Task prompt for T3 Code"))}
                      value={t3TaskPrompt()}
                      onInput={(e) => setT3TaskPrompt(e.currentTarget.value)}
                      placeholder={t(msg("Dispatch task to T3…"))}
                      class="desktop-local-t3-input min-w-0 flex-1"
                    />
                    <Button
                      type="submit"
                      size="icon"
                      data-testid="t3-dispatch-submit"
                      aria-label={t(msg("Dispatch task to T3 Code"))}
                      disabled={!t3TaskPrompt().trim() || t3Dispatching()}
                      class="h-[34px] w-[34px] shrink-0"
                    >
                      <BrandIcon name="send" size={14} />
                    </Button>
                  </form>
                  <Show when={t3Threads().length > 0}>
                    <div class="desktop-local-t3-threads">
                      <For each={t3Threads()}>
                        {(thread) => (
                          <div
                            class="desktop-local-t3-row"
                            title={thread.title || thread.id}
                          >
                            <span class="desktop-local-t3-row-title">
                              {thread.title || thread.id}
                            </span>
                            <Show when={thread.state}>
                              <span class="desktop-local-t3-row-state">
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

              {/* Ditto Router (gamma): hotkey, balance and funding */}
              <Show when={showGammaPanel()}>
                <section
                  class="studio-section desktop-local-section-divider"
                  aria-label={t(msg("Ditto Router (gamma)"))}
                >
                  <div class="studio-section-head">
                    <span class="studio-section-toggle">
                      <span>
                        <T>Ditto Router (gamma)</T>
                      </span>
                    </span>
                  </div>
                  <DesktopGammaPanel
                    status={gammaStatus()}
                    balance={gammaBalance()}
                    publisher={gammaPublisher()}
                    showFunding={false}
                    busy={gammaBusy()}
                    balanceError={gammaBalanceError()}
                    onRefresh={() => void handleRefreshGamma()}
                    onImportBtcli={() => void handleImportBtcli()}
                  />
                </section>
              </Show>

              {/* Ditto Cloud features — inline sign-in prompts */}
              <section
                class="studio-section desktop-local-section-divider"
                aria-label={t(msg("Ditto Cloud"))}
              >
                <div class="studio-section-head">
                  <span class="studio-section-toggle">
                    <span>
                      <T>Ditto Cloud</T>
                    </span>
                  </span>
                </div>
                <div class="studio-section-body">
                  <For each={CLOUD_FEATURES}>
                    {(feature) => {
                      const selected = () => activeCloudPrompt() === feature.id
                      return (
                        <div
                          class={[
                            "studio-recent-row",
                            { "is-selected": selected() },
                          ]}
                        >
                          <button
                            type="button"
                            data-testid={`cloud-gate-${feature.id}`}
                            class="studio-recent desktop-local-cloud-row"
                            aria-current={selected() ? "page" : undefined}
                            onClick={() => {
                              setSignInOnStage(false)
                              setActiveSlackChannel(null)
                              setActiveCloudPrompt(feature.id)
                            }}
                          >
                            <CloudFeatureGlyph icon={feature.icon} size={15} />
                            <span>{feature.label}</span>
                            <Lock
                              size={14}
                              class="desktop-local-cloud-lock"
                              aria-hidden="true"
                            />
                          </button>
                        </div>
                      )
                    }}
                  </For>
                </div>
              </section>
            </div>

            {/* Single deduplicated Sign in with Ditto CTA via auth.heyditto.ai */}
            <footer class="studio-panel-foot studio-pane-foot">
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
                <div class="desktop-local-pairing-card">
                  <Show
                    when={!signInOnStage()}
                    fallback={
                      <p class="desktop-local-pairing-hint">
                        <T>Waiting for sign-in…</T>
                      </p>
                    }
                  >
                    <p class="desktop-local-pairing-hint">
                      <T>Match this code on auth.heyditto.ai:</T>
                    </p>
                    <p class="desktop-local-pairing-code">{signInCode()}</p>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      class="w-full text-xs"
                      onClick={handleCancelSignIn}
                    >
                      <T>Cancel</T>
                    </Button>
                  </Show>
                </div>
              </Show>
            </footer>
          </section>

          {/* Folded icon rail matching StudioRail */}
          <Show when={sidebarCollapsed()}>
            <nav
              class="studio-rail"
              aria-label={t(msg("Collapsed local sidebar"))}
            >
              <div class="studio-rail__tools">
                <Tooltip placement="right" gutter={10}>
                  <TooltipTrigger
                    type="button"
                    class="studio-rail__item"
                    aria-label={t(msg("New local chat"))}
                    onClick={startNewChat}
                  >
                    <BrandIcon name="chat-plus" />
                  </TooltipTrigger>
                  <TooltipContent class="studio-rail__tooltip">
                    <T>New local chat</T>
                  </TooltipContent>
                </Tooltip>
                <Tooltip placement="right" gutter={10}>
                  <TooltipTrigger
                    type="button"
                    class="studio-rail__item"
                    aria-label={t(msg("Index a folder"))}
                    onClick={() => void handleAddMemoryFolder()}
                  >
                    <BrandIcon name="folder" />
                  </TooltipTrigger>
                  <TooltipContent class="studio-rail__tooltip">
                    <T>Index a folder</T>
                  </TooltipContent>
                </Tooltip>
              </div>
              <div class="studio-rail__scroll" />
              <div class="studio-rail__foot">
                <Tooltip placement="right" gutter={10}>
                  <TooltipTrigger
                    type="button"
                    class="studio-rail__item"
                    aria-label={t(msg("Sign in with Ditto"))}
                    onClick={() => void handleSignInWithDitto()}
                  >
                    <Cloud size={18} aria-hidden="true" />
                  </TooltipTrigger>
                  <TooltipContent class="studio-rail__tooltip">
                    <T>Sign in with Ditto</T>
                  </TooltipContent>
                </Tooltip>
              </div>
            </nav>
          </Show>
        </div>
      </aside>

      {/* Main stage with universal liquid-glass header + chat feed + ComposerFrame */}
      <div class="shell-stage">
        <header
          class="shell-header"
          data-device="desktop"
          data-header-drawer-layout="idle"
        >
          <div class="studio-header-leading">
            <Show
              when={
                signInOnStage() || activeCloudFeature() || activeSlackChannel()
              }
            >
              <button
                type="button"
                class="studio-icon-button studio-back"
                aria-label={t(msg("Back to local chat"))}
                title={t(msg("Back to local chat"))}
                onClick={() => {
                  setSignInOnStage(false)
                  setActiveCloudPrompt(null)
                  setActiveSlackChannel(null)
                }}
              >
                <BrandIcon name="back" />
              </button>
            </Show>
            <div class="studio-breadcrumbs">
              <h1 data-header-page-title>
                <span class="studio-chat-logo" aria-hidden="true">
                  <Show
                    when={activeSlackChannel()}
                    fallback={
                      <Show
                        when={activeCloudFeature()}
                        fallback={<AppMark size={24} />}
                      >
                        {(feature) => (
                          <CloudFeatureGlyph icon={feature().icon} size={18} />
                        )}
                      </Show>
                    }
                  >
                    <ConnectorLogo provider="slack" size={20} />
                  </Show>
                </span>
                <span class="studio-header-title">{headerTitle()}</span>
                <Show when={!activeCloudFeature() && !activeSlackChannel()}>
                  <span class="desktop-local-badge desktop-local-header-badge">
                    {localBadgeText()}
                  </span>
                </Show>
                <Show when={activeSlackChannel()}>
                  {(conv) => (
                    <span class="desktop-local-badge desktop-local-header-badge">
                      {conv().guildName || "Local Slack"} · Read-only
                    </span>
                  )}
                </Show>
              </h1>
            </div>
          </div>

          <div class="header-actions">
            <button
              type="button"
              class="studio-icon-button"
              aria-label={t(msg("New local chat"))}
              title={t(msg("New local chat"))}
              onClick={startNewChat}
            >
              <BrandIcon name="chat-plus" />
            </button>
            <button
              type="button"
              class="studio-icon-button"
              aria-label={t(msg("Index a folder"))}
              title={t(msg("Index a folder"))}
              onClick={() => void handleAddMemoryFolder()}
            >
              <BrandIcon name="folder" />
            </button>
          </div>
        </header>

        <main id="main-content" class="main-content" tabindex="-1">
          <div class="shell-main-layer">
            <Show when={signInOnStage()}>
              <div class="desktop-local-cloud-stage">
                <Card
                  class="desktop-local-cloud-card py-0"
                  data-testid="desktop-sign-in-step"
                >
                  <CardContent class="desktop-local-cloud-card-body">
                    <h2>
                      <T>Finish in your browser</T>
                    </h2>
                    <p class="desktop-local-cloud-desc">
                      <T>
                        We opened auth.heyditto.ai. Sign in there, check that it
                        shows this code, and approve.
                      </T>
                    </p>
                    <p
                      class="desktop-local-pairing-code is-large"
                      data-testid="desktop-local-pairing-code"
                    >
                      {signInCode()}
                    </p>
                    <p class="desktop-local-cloud-note">
                      {canReadSignedOutChats()
                        ? t(
                            msg(
                              "Your local chats stay on this computer. After you sign in, open them from the account menu."
                            )
                          )
                        : t(msg("Your local chats stay on this computer."))}
                    </p>
                    <div class="desktop-local-cloud-actions">
                      <Button
                        type="button"
                        variant="outline"
                        class="w-full"
                        onClick={() => void handleSignInWithDitto(true)}
                      >
                        <T>Open the browser again</T>
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        class="w-full"
                        onClick={handleCancelSignIn}
                      >
                        <T>Cancel</T>
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </Show>
            {/* Hidden, not unmounted, so a draft and its height survive. */}
            <div class="contents" hidden={signInOnStage()}>
              <Show
                when={!activeSlackChannel()}
                fallback={
                  <div
                    class="chat-feed-container desktop-local-feed desktop-local-slack-stage"
                    data-testid="desktop-local-slack-viewer"
                  >
                    <div class="messages-container">
                      <div class="messages-scroll-view">
                        <div class="chat-scroll-content">
                          <div class="messages-list">
                            <Show
                              when={!slackLoadingMessages()}
                              fallback={
                                <p class="desktop-local-meta-note">
                                  <T>Loading cached Slack messages…</T>
                                </p>
                              }
                            >
                              <Show
                                when={slackMessages().length > 0}
                                fallback={
                                  <div class="desktop-local-welcome">
                                    <h2>
                                      {activeSlackChannel()?.kind === "direct"
                                        ? activeSlackChannel()?.title
                                        : `#${activeSlackChannel()?.title}`}
                                    </h2>
                                    <p>
                                      <T>
                                        No cached messages found locally for
                                        this conversation. Open it in Slack
                                        Desktop to populate local cache.
                                      </T>
                                    </p>
                                  </div>
                                }
                              >
                                <For each={slackMessages()}>
                                  {(msgItem) => (
                                    <div class="chat-message-row is-assistant flex flex-col w-full items-start">
                                      <div class="chat-message-bubble max-w-[95%] pt-2 overflow-visible relative">
                                        <Card class="chat-message-card py-0">
                                          <CardContent class="p-3 sm:p-4 relative">
                                            <div class="desktop-local-slack-msg-head">
                                              <strong>
                                                {msgItem.author?.displayName ||
                                                  "Unknown"}
                                              </strong>
                                              <span class="desktop-local-slack-msg-time">
                                                {msgItem.timestamp}
                                              </span>
                                            </div>
                                            <div class="prose dark:prose-invert max-w-none text-base whitespace-pre-wrap break-words">
                                              {msgItem.content}
                                            </div>
                                            <Show
                                              when={
                                                (msgItem.attachments?.length ??
                                                  0) > 0
                                              }
                                            >
                                              <div class="desktop-local-slack-files">
                                                <For each={msgItem.attachments}>
                                                  {(att) => (
                                                    <span class="desktop-local-badge">
                                                      {att.filename || "File"}
                                                      {att.downloadedOnDisk
                                                        ? " (on disk)"
                                                        : ""}
                                                    </span>
                                                  )}
                                                </For>
                                              </div>
                                            </Show>
                                          </CardContent>
                                        </Card>
                                      </div>
                                    </div>
                                  )}
                                </For>
                              </Show>
                            </Show>
                          </div>
                        </div>
                      </div>
                    </div>
                    <div class="desktop-local-slack-readonly-bar">
                      <T>
                        Read-only local Slack Desktop cache on this Mac — no
                        Ditto sign-in required.
                      </T>
                    </div>
                  </div>
                }
              >
                <Show
                  when={!activeCloudFeature()}
                  fallback={
                    <div class="desktop-local-cloud-stage">
                      <Card
                        class="desktop-local-cloud-card py-0"
                        data-testid="cloud-feature-inline-prompt"
                      >
                        <CardContent class="desktop-local-cloud-card-body">
                          <div class="desktop-local-cloud-icon">
                            <CloudFeatureGlyph
                              icon={activeCloudFeature()!.icon}
                              size={22}
                            />
                          </div>
                          <h2>{activeCloudFeature()!.label}</h2>
                          <p class="desktop-local-cloud-desc">
                            {activeCloudFeature()!.description}
                          </p>
                          <p class="desktop-local-cloud-note">
                            <T>
                              Sign in once on auth.heyditto.ai in your browser
                              to unlock Ditto Cloud features. Your local chats
                              and memories stay on this computer.
                            </T>
                          </p>
                          <div class="desktop-local-cloud-actions">
                            <Button
                              type="button"
                              class="w-full font-semibold"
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
                        </CardContent>
                      </Card>
                    </div>
                  }
                >
                  <div class="chat-feed-container desktop-local-feed">
                    <div class="messages-container">
                      <div class="messages-scroll-view">
                        <div
                          class={[
                            "chat-scroll-content",
                            { "is-empty": !hasConversationContent() },
                          ]}
                        >
                          <div class="messages-list">
                            <Show
                              when={hasConversationContent()}
                              fallback={
                                <div class="desktop-local-welcome">
                                  <div class="desktop-local-welcome-mark">
                                    <AppMark size={34} />
                                  </div>
                                  <h2>
                                    <T>Local-first Ditto</T>
                                  </h2>
                                  <p>
                                    <T>
                                      Chat immediately with your local CLIs,
                                      environment API keys, or $1 free Bittensor
                                      inference. Chats are saved on this
                                      computer.
                                    </T>{" "}
                                    <Show
                                      when={env()?.harnessAvailable === false}
                                    >
                                      <T>
                                        This version doesn't turn them into
                                        memories yet.
                                      </T>
                                    </Show>
                                  </p>
                                  <Show when={env()?.btcliDetected}>
                                    <span class="desktop-local-badge desktop-local-btcli-pill">
                                      <T>
                                        Bittensor CLI (btcli) detected on this
                                        Mac
                                      </T>
                                    </span>
                                  </Show>
                                </div>
                              }
                            >
                              <For each={messages()}>
                                {(message) => {
                                  const isUser = () => message.role === "user"
                                  const pixelPlace = createPixelPlace()
                                  const Pixel = (pixel: {
                                    underReply?: boolean
                                  }) => (
                                    <ReplyPixel
                                      onSlot={
                                        pixel.underReply
                                          ? undefined
                                          : pixelPlace.onSlot
                                      }
                                      away={
                                        pixelPlace.nameInView() ===
                                        !!pixel.underReply
                                      }
                                      replyId={message.id}
                                      latest={
                                        message.id === messages().at(-1)?.id
                                      }
                                    />
                                  )
                                  return (
                                    <div
                                      class={[
                                        "chat-message-row flex flex-col w-full",
                                        isUser()
                                          ? "is-user items-end"
                                          : "is-assistant is-assistant-bubble has-response-layout items-start",
                                      ]}
                                    >
                                      <div
                                        class="chat-message-bubble max-w-[95%] pt-2 overflow-visible relative"
                                        ref={(element) => {
                                          if (!isUser())
                                            selectableReply(
                                              element,
                                              () => message.id
                                            )
                                        }}
                                      >
                                        <Card class="chat-message-card py-0">
                                          <CardContent class="p-3 sm:p-4 relative">
                                            <Show
                                              when={isUser()}
                                              fallback={
                                                <div class="prose dark:prose-invert max-w-none text-base chat-text-agent">
                                                  <div class="chat-assistant-who not-prose">
                                                    <Pixel />
                                                    <T>Ditto</T>
                                                  </div>
                                                  <MarkdownRenderer
                                                    math
                                                    disableDittoLinks
                                                    class="chat-answer-bubble"
                                                  >
                                                    {message.content}
                                                  </MarkdownRenderer>
                                                </div>
                                              }
                                            >
                                              <div class="prose dark:prose-invert max-w-none text-base chat-text-user whitespace-pre-wrap break-words">
                                                {message.content}
                                              </div>
                                            </Show>
                                          </CardContent>
                                        </Card>
                                      </div>
                                      <Show
                                        when={
                                          !isUser() && message.content.trim()
                                        }
                                      >
                                        <div class="chat-message-meta desktop-local-message-actions">
                                          <Pixel underReply />
                                          <button
                                            type="button"
                                            class="desktop-local-copy-btn"
                                            aria-label={
                                              copiedMessageId() === message.id
                                                ? t(msg("Copied"))
                                                : t(msg("Copy message"))
                                            }
                                            title={
                                              copiedMessageId() === message.id
                                                ? t(msg("Copied"))
                                                : t(msg("Copy message"))
                                            }
                                            onClick={() =>
                                              void handleCopyMessage(
                                                message.id,
                                                message.content
                                              )
                                            }
                                          >
                                            <BrandIcon
                                              name={
                                                copiedMessageId() === message.id
                                                  ? "check"
                                                  : "copy"
                                              }
                                              size={15}
                                            />
                                          </button>
                                        </div>
                                      </Show>
                                    </div>
                                  )
                                }}
                              </For>

                              <Show when={streamingText()}>
                                <div class="chat-message-row is-assistant is-assistant-bubble has-response-layout flex flex-col w-full items-start">
                                  <div class="chat-message-bubble max-w-[95%] pt-2 overflow-visible relative">
                                    <Card class="chat-message-card py-0">
                                      <CardContent class="p-3 sm:p-4 relative">
                                        <div class="prose dark:prose-invert max-w-none text-base chat-text-agent">
                                          <div class="chat-assistant-who not-prose">
                                            <ReplyPixel streaming written />
                                            <T>Ditto</T>
                                          </div>
                                          <MarkdownRenderer
                                            math
                                            streaming
                                            disableDittoLinks
                                            class="chat-answer-bubble"
                                          >
                                            {streamingText()}
                                          </MarkdownRenderer>
                                        </div>
                                      </CardContent>
                                    </Card>
                                  </div>
                                </div>
                              </Show>

                              <Show
                                when={
                                  isSending() &&
                                  !streamingText() &&
                                  sendingSessionId() === activeSessionId()
                                }
                              >
                                <div class="chat-message-row is-assistant is-assistant-bubble has-response-layout flex flex-col w-full items-start">
                                  <div class="chat-message-bubble max-w-[95%] pt-2 overflow-visible relative">
                                    <Card class="chat-message-card py-0">
                                      <CardContent class="p-3 sm:p-4 relative">
                                        <div class="prose dark:prose-invert max-w-none text-base chat-text-agent">
                                          <div class="chat-assistant-who not-prose">
                                            <ReplyPixel streaming />
                                            <T>Ditto</T>
                                          </div>
                                          <div
                                            class="chat-typing-label"
                                            role="status"
                                            aria-label={t(
                                              msg("Ditto is thinking")
                                            )}
                                          >
                                            {t(msg("Thinking..."))}
                                          </div>
                                        </div>
                                      </CardContent>
                                    </Card>
                                  </div>
                                </div>
                              </Show>
                            </Show>

                            <Show when={errorText()}>
                              {(err) => (
                                <div role="alert" class="desktop-local-error">
                                  {err()}
                                </div>
                              )}
                            </Show>

                            <Show when={gammaActive() && gammaNeedsFunding()}>
                              <Card
                                class="desktop-local-cloud-card desktop-gamma-funding-card py-0"
                                data-testid="desktop-gamma-funding-card"
                              >
                                <CardContent class="p-3 sm:p-4">
                                  <DesktopGammaPanel
                                    status={gammaStatus()}
                                    balance={gammaBalance()}
                                    publisher={gammaPublisher()}
                                    showFunding
                                    busy={gammaBusy()}
                                    balanceError={gammaBalanceError()}
                                    onRefresh={() => void handleRefreshGamma()}
                                    onImportBtcli={() =>
                                      void handleImportBtcli()
                                    }
                                  />
                                </CardContent>
                              </Card>
                            </Show>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Universal floating ComposerFrame + attached context deck */}
                    <div class="primary-compose-shell">
                      <div class="composer-shell-root relative w-full">
                        <form
                          onSubmit={handleSend}
                          class="desktop-local-composer-form"
                        >
                          <Show when={cloudPaused()}>
                            <CloudEnginesPausedNotice />
                          </Show>
                          <Show when={!engineIsPaused() && activeEngine()}>
                            {(engine) => (
                              <LocalChatDataNotice
                                engine={engine()}
                                allowed={sharesExcerpts(engine().id)}
                              />
                            )}
                          </Show>
                          <ComposerFrame
                            class="composer-form-body desktop-local-composer px-3 py-2 relative w-full"
                            data-composer-mode={composerMode()}
                            data-v2-composer-layout="context"
                          >
                            <div
                              class="composer-context-deck"
                              data-layout="context"
                            >
                              <div
                                class="composer-deck-panel composer-context-panel"
                                data-active="true"
                              >
                                <Show
                                  when={env()}
                                  fallback={
                                    <button
                                      type="button"
                                      data-testid="local-engine-badge"
                                      class="composer-context-chip desktop-local-engine-chip"
                                      onClick={() => {
                                        if (envLoadFailed()) {
                                          void refreshEnvironment()
                                        }
                                      }}
                                    >
                                      <BrandIcon name="bot" size={16} />
                                      <span>
                                        {envLoadFailed()
                                          ? t(
                                              msg(
                                                "Engine detection failed · Retry"
                                              )
                                            )
                                          : t(msg("Detecting local engines…"))}
                                      </span>
                                    </button>
                                  }
                                >
                                  {(loadedEnv) => (
                                    <DropdownMenu
                                      open={enginePickerOpen()}
                                      onOpenChange={setEnginePickerOpen}
                                      placement="top-start"
                                    >
                                      <DropdownMenuTrigger
                                        type="button"
                                        data-testid="local-engine-badge"
                                        class="composer-context-chip desktop-local-engine-chip"
                                      >
                                        <BrandIcon name="bot" size={16} />
                                        <span>
                                          {activeEngine()
                                            ? `Using ${activeEngine()!.badge} · Switch`
                                            : t(msg("Select local engine"))}
                                        </span>
                                        <BrandIcon name="down" size={14} />
                                      </DropdownMenuTrigger>
                                      <DropdownMenuContent
                                        data-testid="local-engine-picker"
                                        class="composer-context-menu floating-menu portal-scope desktop-local-engine-menu"
                                      >
                                        <DropdownMenuGroup>
                                          <DropdownMenuLabel class="composer-context-menu-label">
                                            <T>Local inference engine</T>
                                          </DropdownMenuLabel>
                                          <For
                                            each={
                                              engineChoices()?.engines ??
                                              loadedEnv().engines
                                            }
                                          >
                                            {(engine) => (
                                              <DropdownMenuItem
                                                data-testid={`local-engine-option-${engine.id}`}
                                                class="composer-context-menu-item desktop-local-engine-option"
                                                onSelect={() => {
                                                  setSelectedEngineId(engine.id)
                                                  setEnginePickerOpen(false)
                                                  if (
                                                    engine.id ===
                                                    GAMMA_ENGINE_ID
                                                  )
                                                    void ensureGammaKey()
                                                }}
                                              >
                                                <div class="desktop-local-engine-option-copy">
                                                  <span class="desktop-local-engine-option-label">
                                                    {engine.label}
                                                  </span>
                                                  <span class="desktop-local-engine-option-detail">
                                                    {engine.detail}
                                                  </span>
                                                </div>
                                                <Show
                                                  when={
                                                    activeEngine()?.id ===
                                                    engine.id
                                                  }
                                                >
                                                  <BrandIcon
                                                    name="check"
                                                    size={16}
                                                  />
                                                </Show>
                                              </DropdownMenuItem>
                                            )}
                                          </For>
                                        </DropdownMenuGroup>
                                      </DropdownMenuContent>
                                    </DropdownMenu>
                                  )}
                                </Show>

                                <Show when={excerptChoiceEngine()}>
                                  {(engine) => (
                                    <button
                                      type="button"
                                      data-testid="local-excerpts-toggle"
                                      class="composer-context-chip"
                                      role="switch"
                                      aria-label={t(msg("Local excerpts"))}
                                      aria-describedby="local-chat-data-notice"
                                      aria-checked={
                                        sharesExcerpts(engine().id)
                                          ? "true"
                                          : "false"
                                      }
                                      onClick={() =>
                                        void handleExcerptsChange(
                                          engine().id,
                                          !sharesExcerpts(engine().id)
                                        )
                                      }
                                    >
                                      <BrandIcon name="folder" size={16} />
                                      <span>
                                        {sharesExcerpts(engine().id)
                                          ? t(msg("Local excerpts: on"))
                                          : t(msg("Local excerpts: off"))}
                                      </span>
                                    </button>
                                  )}
                                </Show>

                                <Show when={env()?.t3Detected}>
                                  <span class="desktop-local-badge desktop-local-t3-ready">
                                    t3 CLI ready
                                  </span>
                                </Show>
                              </div>
                            </div>

                            {/* Leading + action menu matching web composer silhouette */}
                            <div class="composer-plus-slot">
                              <DropdownMenu placement="top-start">
                                <DropdownMenuTrigger
                                  type="button"
                                  aria-label={t(msg("Local actions"))}
                                  title={t(msg("Local actions"))}
                                  class="inline-flex h-10 w-10 items-center justify-center rounded-full"
                                >
                                  <BrandIcon name="chat-plus" />
                                </DropdownMenuTrigger>
                                <DropdownMenuContent class="composer-action-menu floating-menu portal-scope">
                                  <DropdownMenuItem
                                    class="composer-context-menu-item"
                                    onSelect={startNewChat}
                                  >
                                    <BrandIcon name="chat-plus" size={16} />
                                    <span>
                                      <T>New local chat</T>
                                    </span>
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    class="composer-context-menu-item"
                                    onSelect={() =>
                                      void handleAddMemoryFolder()
                                    }
                                  >
                                    <BrandIcon name="folder" size={16} />
                                    <span>
                                      <T>Index a folder for memories</T>
                                    </span>
                                  </DropdownMenuItem>
                                  <Show
                                    when={memoryStatus()?.codingChats === false}
                                  >
                                    <DropdownMenuItem
                                      class="composer-context-menu-item"
                                      onSelect={handleAddCodingChats}
                                    >
                                      <BrandIcon name="search" size={16} />
                                      <span>
                                        <T>Index Codex and Cursor chats</T>
                                      </span>
                                    </DropdownMenuItem>
                                  </Show>
                                  <Show
                                    when={
                                      memoryStatus()?.codingChats ||
                                      memoryStatus()?.hasCodingChats
                                    }
                                  >
                                    <DropdownMenuItem
                                      class="composer-context-menu-item"
                                      onSelect={() =>
                                        void handleRemoveCodingChats()
                                      }
                                    >
                                      <BrandIcon name="reset" size={16} />
                                      <span>
                                        <T>Remove Codex and Cursor chats</T>
                                      </span>
                                    </DropdownMenuItem>
                                  </Show>
                                  <DropdownMenuItem
                                    class="composer-context-menu-item"
                                    onSelect={handleRescanMemories}
                                  >
                                    <BrandIcon name="reset" size={16} />
                                    <span>
                                      <T>Rescan local index</T>
                                    </span>
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </div>

                            {/* Universal Textarea inside composer-message-box-row */}
                            <div class="composer-message-box-row relative w-full">
                              <Textarea
                                ref={setTextareaEl}
                                data-testid="chat-composer-textarea"
                                rows={1}
                                value={prompt()}
                                onInput={(e) =>
                                  setPrompt(e.currentTarget.value)
                                }
                                onKeyDown={(e) => {
                                  if (
                                    e.key === "Enter" &&
                                    !e.shiftKey &&
                                    !e.isComposing
                                  ) {
                                    e.preventDefault()
                                    void handleSend()
                                  }
                                }}
                                placeholder={t(
                                  msg("Ask Ditto anything locally…")
                                )}
                                aria-label={t(msg("Message Ditto"))}
                                disabled={isSending()}
                                class="w-full resize-none"
                              />
                            </div>

                            {/* Trailing Send / Stop circular action matching web composer */}
                            <div
                              ref={(el) =>
                                guardSharedButtonPlace(el, () =>
                                  isSending() ? "stop" : "send"
                                )
                              }
                              class="composer-send-slot"
                              data-composer-mode={composerMode()}
                            >
                              <div class="composer-submit-actions">
                                <Show
                                  when={isSending()}
                                  fallback={
                                    <button
                                      type="submit"
                                      class="composer-submit-button inline-flex items-center justify-center"
                                      disabled={
                                        !prompt().trim() || !activeEngine()
                                      }
                                      aria-label={t(msg("Send message"))}
                                      title={t(msg("Send message"))}
                                    >
                                      <BrandIcon name="send" />
                                    </button>
                                  }
                                >
                                  <button
                                    type="button"
                                    class="composer-stop-button composer-submit-button inline-flex items-center justify-center"
                                    onClick={handleStop}
                                    aria-label={t(msg("Stop generating"))}
                                    title={t(msg("Stop generating"))}
                                  >
                                    <BrandIcon name="stop" />
                                  </button>
                                </Show>
                              </div>
                            </div>
                          </ComposerFrame>
                        </form>
                      </div>
                    </div>
                  </div>
                </Show>
              </Show>
            </div>
          </div>
        </main>
      </div>
    </div>
  )
}
