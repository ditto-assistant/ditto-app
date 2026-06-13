import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  AlertTriangle,
  AudioLines,
  Bot,
  Camera,
  Coins,
  FileText,
  Image,
  KeyRound,
  Loader2,
  Mic,
  Paperclip,
  Pencil,
  SendHorizonal,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Suspense,
  Switch,
} from "solid-js"
import { createStore } from "solid-js/store"
import { toast } from "sonner-solid"
import { getToken as getAuthToken } from "@/api/auth"
import { AgentArtifactSchema } from "@/api/agentArtifacts"
import {
  type AgentChatEvent,
  type AgentChatHistory,
  type AgentChatQueueSummary,
  type AgentChatQueueSummaryList,
  type AgentChatSocket,
  connectAgentChat,
  enqueueAgentChatMessageOverSocket,
  readAgentChatLastEventID,
  subscribeAgentChat,
  updateAgentChatMessageStatusOverSocket,
  updateQueuedAgentChatMessageOverSocket,
  writeAgentChatLastEventID,
} from "@/api/agentChat"
import {
  type ArtifactPresentedEventData,
  cancelPrompt,
  prompt,
  type PromptV2Content,
  type ToolCallInfo,
} from "@/api/LLM"
import type {
  AgentJob,
  AgentJobEvent,
  AgentJobListResponse,
} from "@/api/agentJobs"
import { startTokenCheckout } from "@/api/buyTokens"
import { getSubscriptionTiers } from "@/api/subscriptions"
import { uploadFile, uploadImage } from "@/api/userContent"
import AudioControlsOverlay from "@/components/AudioControlsOverlay"
import { ModelSwitchModal } from "@/components/modals/ModelSwitchModal"
import InlineVoiceRecorder from "@/components/InlineVoiceRecorder"
import { useTheme } from "@/components/theme-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Textarea } from "@/components/ui/textarea"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useLiveMode } from "@/contexts/LiveModeContext"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { useAuth } from "@/hooks/useAuth"
import { useAutoResizeTextarea } from "@/hooks/useAutoResizeTextarea"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useThreads } from "@/hooks/useThreads"
import { useCameraAvailability } from "@/hooks/useCameraAvailability"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useEnterKeyBehavior } from "@/hooks/useEnterKeyBehavior"
import { useMediaViewer } from "@/hooks/useImageViewer"
import { ModalId, useModal } from "@/hooks/useModal"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { useLLMModelDetails } from "@/hooks/useModelDetails"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useReadAloud } from "@/hooks/useReadAloud"
import { useUser } from "@/hooks/useUser"
import { agentArtifactKeys } from "@/hooks/useAgentArtifacts"
import { track } from "@/lib/analytics"
import { ANDROID_EXPLICIT_CONTENT_BLOCKED_TOAST } from "@/lib/androidModeration"
import { evaluateAndroidSafetyFallback } from "@/lib/androidSafetyFallback"
import { isArtifactAssistantStreamActive } from "@/lib/artifactAssistantStream"
import { parseDittoLink } from "@/lib/ditto-links"
import { effectivePlanTier } from "@/lib/effective-plan-tier"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { dispatchMemoryUpdated } from "@/lib/memoryEvents"
import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
import {
  cn,
  isAudioFile,
  isImageFile,
  isMarkdownFile,
  isPDFFile,
  validateFileSizeCallback,
} from "@/lib/utils"
import { getModelIcon } from "@/lib/vendor-utils"
import { RepoMentionPopover } from "@/components/RepoMentionPopover"
import { useGitHubRepos } from "@/hooks/useGitHub"
import { useSimulatorGate } from "@/simulator/useSimulatorGate"
import type { AudioMimeType } from "@/types/content"
import {
  getErrorStatus,
  getModerationBlockedCategories,
  getModerationBlockedPairID,
  hasErrorStatus,
  isModerationBlockedError,
  isPaymentRequiredError,
  ModerationBlockedError,
} from "@/types/errors"
import type { Model, Vendor } from "@/types/llm"

/** Format a byte count as a human-readable string (e.g. "1.4 MB"). */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

type UploadedDocument = {
  url: string
  originalFilename: string
  contentType: "application/pdf" | "text/markdown"
}

type UploadedAudio = {
  url: string
  originalFilename: string
  contentType: string
}

type UploadProgressState = {
  current: number
  total: number
  currentFile: string
  totalBytes: number
}

type UploadFailure = {
  label: string
  message: string
}

type ModelButtonState = "loading" | "error" | "ready"

const LONG_TEXT_PASTE_MARKDOWN_THRESHOLD_CHARS = 8_000

function isMarkdownContentType(contentType: string): boolean {
  const normalized = contentType.trim().toLowerCase().split(";")[0] ?? ""
  return normalized === "text/markdown" || normalized === "text/x-markdown"
}

function documentContentTypeFor(
  file: File,
  responseContentType: string
): UploadedDocument["contentType"] {
  if (isMarkdownContentType(responseContentType) || isMarkdownFile(file)) {
    return "text/markdown"
  }
  return "application/pdf"
}

function formatMarkdownPasteFilename(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `pasted-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.md`
}

function nextTextareaValueLength(
  currentValue: string,
  pastedText: string,
  target: EventTarget | null
): number {
  if (
    typeof HTMLTextAreaElement === "undefined" ||
    !(target instanceof HTMLTextAreaElement)
  ) {
    return currentValue.length + pastedText.length
  }
  const start = target.selectionStart ?? currentValue.length
  const end = target.selectionEnd ?? currentValue.length
  return currentValue.length - Math.max(end - start, 0) + pastedText.length
}

class UploadFailureError extends Error {
  constructor(public readonly failures: UploadFailure[]) {
    super(buildUploadFailureToast(failures))
    this.name = "UploadFailureError"
  }
}

function getUploadLabel(item: string | File, fallbackLabel: string): string {
  return item instanceof File && item.name ? item.name : fallbackLabel
}

function normalizeUploadFailureReason(reason: unknown): string {
  const rawMessage = reason instanceof Error ? reason.message : String(reason)
  const message = rawMessage.replace(/^Failed to upload file:\s*/i, "").trim()
  const lowerMessage = message.toLowerCase()
  const status = getErrorStatus(reason)

  if (
    lowerMessage.includes("file size exceeds") ||
    status === 413 ||
    (status === 400 && lowerMessage.includes("file size exceeds"))
  ) {
    return "file is too large to upload"
  }
  if (status === 402 || lowerMessage.includes("http 402")) {
    return "payment required"
  }
  if (
    status === 401 ||
    lowerMessage.includes("http 401") ||
    lowerMessage.includes("user not logged in")
  ) {
    return "please sign in again"
  }
  if (
    status === 403 ||
    lowerMessage.includes("http 403") ||
    lowerMessage.includes("permission denied")
  ) {
    return "permission denied"
  }
  if (status === 429 || lowerMessage.includes("http 429")) {
    return "too many requests"
  }
  if (lowerMessage.includes("failed to fetch")) {
    return "network connection lost"
  }
  if (lowerMessage.includes("timed out") || lowerMessage.includes("timeout")) {
    return "upload timed out"
  }
  if (lowerMessage.includes("quota")) {
    return "storage quota exceeded"
  }
  return message
}

function summarizeSettledUploads<T>(
  results: PromiseSettledResult<T>[],
  items: Array<string | File>,
  label: string
): {
  successes: T[]
  failures: UploadFailure[]
} {
  const successes: T[] = []
  const failures: UploadFailure[] = []

  results.forEach((result, index) => {
    if (result.status === "fulfilled") {
      successes.push(result.value)
      return
    }

    failures.push({
      label: getUploadLabel(items[index]!, `${label} ${index + 1}`),
      message: normalizeUploadFailureReason(result.reason),
    })
  })

  return { successes, failures }
}

function buildUploadFailureToast(failures: UploadFailure[]): string {
  if (failures.length === 0) return ""
  if (failures.length === 1) {
    return `1 file failed to upload: ${failures[0]!.label} (${failures[0]!.message})`
  }

  const preview = failures
    .slice(0, 2)
    .map(({ label, message }) => `${label} (${message})`)
    .join(", ")
  const remainingCount = failures.length - 2

  return remainingCount > 0
    ? `${failures.length} files failed to upload: ${preview}, +${remainingCount} more`
    : `${failures.length} files failed to upload: ${preview}`
}

interface SendMessageProps {
  onCameraOpen: () => void
  onImageCapture: (handler: (imageDataURL: string) => void) => void
}

export default function SendMessage(props: SendMessageProps) {
  const queryClient = useQueryClient()
  const [images, setImages] = createSignal<Array<string | File>>([])
  const [documents, setDocuments] = createSignal<File[]>([])
  const [audios, setAudios] = createSignal<File[]>([])
  const [isUploading, setIsUploading] = createSignal(false)
  // Store for upload progress - wrapped in { value: T | null } since stores can't be null at top level
  const [uploadProgressStore, setUploadProgressStore] = createStore<{
    value: UploadProgressState | null
  }>({ value: null })
  const uploadProgress = () => uploadProgressStore.value
  const [isModelSwitchOpen, setIsModelSwitchOpen] = createSignal(false)
  const [modelSwitchReturnFocusTo, setModelSwitchReturnFocusTo] =
    createSignal<HTMLElement | null>(null)
  const [isDragOver, setIsDragOver] = createSignal(false)
  const [isVoiceRecording, setIsVoiceRecording] = createSignal(false)
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let textAreaRef!: HTMLTextAreaElement
  let blobUrlsRef: Map<File, string> = new Map()
  const submitInFlightAgentIds = new Set<string>()
  const cancelledAgentIds = new Set<string>()
  const liveMode = useLiveMode()
  const preferences = useModelPreferences()
  const { enterKeyBehavior } = useEnterKeyBehavior()
  // Reactive model name — keep as primitive for proper SolidJS reactivity
  const currentModelName = () => {
    if (preferences.isLoading || preferences.isError) return undefined
    return preferences.preferences?.mainModel
  }
  const currentModelQuery = useLLMModelDetails(
    () => currentModelName() as Model | undefined
  )
  const isCurrentModelLoading = createMemo(
    () => currentModelQuery.isLoading || currentModelQuery.isPending
  )
  const currentModelDetails = createMemo(() => {
    if (isCurrentModelLoading() || currentModelQuery.isError) return undefined
    return currentModelQuery.data
  })
  const currentModelButtonState = createMemo<ModelButtonState>(() => {
    if (preferences.isLoading) return "loading"
    if (preferences.isError || !currentModelName()) return "error"
    if (currentModelQuery.isError) return "error"
    if (isCurrentModelLoading()) return "loading"
    if (!currentModelDetails()) return "loading"
    return "ready"
  })
  const currentModelLabel = createMemo(() => {
    const state = currentModelButtonState()
    if (state === "loading") return "Loading model"
    if (state === "error") return "Model failed to load"
    return currentModelDetails()?.displayName ?? "Model"
  })
  const currentModelAriaLabel = createMemo(() => {
    const state = currentModelButtonState()
    if (state === "loading") return "Loading selected model"
    if (state === "error") return "Selected model failed to load"
    return `Switch model: ${currentModelLabel()}`
  })
  const currentModelTooltip = createMemo(() => {
    const state = currentModelButtonState()
    if (state === "loading") return "Loading selected model"
    if (state === "error") return "Model failed to load. Click to choose one"
    return "Switch model"
  })
  const supportsImageInput = createMemo(
    () => (currentModelDetails()?.attachableImageCount ?? 0) > 0
  )
  const supportsAudioInput = createMemo(
    () => (currentModelDetails()?.attachableAudioFiles ?? 0) > 0
  )
  const imageInputDisabledReason = createMemo(() => {
    if (isUploading()) return "Uploading files..."
    if (isCurrentModelLoading()) return "Loading selected model"
    if (!supportsImageInput()) {
      return `${currentModelLabel()} does not support image input`
    }
    return ""
  })
  const audioInputDisabledReason = createMemo(() => {
    if (isUploading()) return "Uploading files..."
    if (isCurrentModelLoading()) return "Loading selected model"
    if (!supportsAudioInput()) {
      return `${currentModelLabel()} does not support audio input`
    }
    return ""
  })
  const rejectUnsupportedImageInput = () => {
    const reason = imageInputDisabledReason()
    if (!reason) return false
    toast.error(reason)
    return true
  }
  const rejectUnsupportedAudioInput = () => {
    const reason = audioInputDisabledReason()
    if (!reason) return false
    toast.error(reason)
    return true
  }
  const { setMediaUrl } = useMediaViewer()
  const { effectiveTheme } = useTheme()
  const { isMobile, isTablet, isIOS, isAndroid, isPWA, safeAreaBottom } =
    getPlatformInfo()
  const shouldUseAndroidSafetyFallback = () => isNativePlatform() && isAndroid
  const {
    setRollbackData,
    addOptimisticMessage,
    updateOptimisticResponse,
    finalizeOptimisticMessage,
    completeOptimisticMessageWithoutPair,
    invalidateConversation,
    invalidateAllConversations,
    rollbackOptimisticMessage,
    setImagePartial,
    setImageCompleted,
    addToolCalls,
    addToolCallProgress,
    addToolCallCompleted,
    addToolResult,
    addReasoningContent,
    setReasoningComplete,
    addSeedMemories,
    isSessionStreaming,
    refetch: refetchConversationHistory,
  } = useConversationHistory()
  const { activeThreadId, setActiveThreadId } = useThreads()
  const { viewArtifact } = useArtifactViewer()
  const {
    message,
    setMessage,
    openComposeModal,
    registerReturnFocusCallback,
    isThreadWaitingForResponse,
    setThreadWaitingForResponse,
    registerSubmitCallback,
    beforeSubmit,
    appendToMessage,
  } = useComposeContext()
  const modal = useModal()
  const openUsageTab = () => {
    setSettingsSurfaceTab("usage")
    requestSettings()
  }
  const { user: authUser, isLoading: isAuthLoading } = useAuth()
  const user = useUser()
  const [paymentError, setPaymentError] = createSignal(false)
  const { gate, isSimulator } = useSimulatorGate()
  const { info: cameraInfo } = useCameraAvailability()
  const hasCamera = () => cameraInfo().hasCamera
  const isNativeApp = isNativePlatform()
  const isPhoneComposer = createMemo(() => isMobile && !isTablet)
  const shouldAdaptPhoneModelButton = createMemo(
    () => isPhoneComposer() && (isIOS || isAndroid)
  )
  const modelButtonMaxWidth = createMemo(() => {
    if (!isPhoneComposer()) return "14rem"
    return undefined
  })
  const { isSupported: isReadAloudSupported, currentPairId } = useReadAloud()
  const { ensureAIDataConsent } = useAIDataConsent()
  const showAudioControls = () => isReadAloudSupported() && currentPairId()
  const hasOpenRouterBYOK = () =>
    user.isLoading ? false : !!user.data?.openRouterKey?.enabled
  const showSalesPitch = createMemo(() => {
    if (hasOpenRouterBYOK()) return false
    return (
      paymentError() ||
      (user.isLoading ? false : (user.data?.balance ?? 1_000_000_000) <= 0)
    )
  })

  // Subscription tiers — only needed to know whether the user is already on the
  // highest tier (so we can hide the "Upgrade subscription" CTA). Public
  // endpoint; gate the fetch on the sales pitch actually being visible.
  const tiersQuery = useQuery(() => ({
    queryKey: ["subscriptionTiers"],
    queryFn: getSubscriptionTiers,
    staleTime: 5 * 60 * 1000,
    enabled: showSalesPitch(),
  }))
  // Highest available paid tier. Defaults to Infinity while loading/unknown so
  // the upgrade CTA shows by default rather than being hidden prematurely.
  const maxPlanTier = createMemo(() => {
    if (tiersQuery.isLoading) return Number.POSITIVE_INFINITY
    const tiers = tiersQuery.data?.tiers ?? []
    if (tiers.length === 0) return Number.POSITIVE_INFINITY
    return Math.max(...tiers.map((tier) => tier.planTier))
  })
  const currentPlanTier = createMemo(() =>
    user.isLoading ? 0 : effectivePlanTier(user.data)
  )
  // Hide "Upgrade subscription" once the user is already on the highest tier.
  const showUpgradeCta = createMemo(() => currentPlanTier() < maxPlanTier())

  const handleUpgradeSubscription = () => openUsageTab()
  const handleAddApiKey = () => openUsageTab()
  const handleBuyTokens = async () => {
    // Native builds must keep billing in the external browser — hand off to the
    // Usage surface (which links out to heyditto.ai) instead of in-app Stripe.
    if (isNativeApp) {
      openUsageTab()
      return
    }
    try {
      await startTokenCheckout()
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Unable to start token checkout"
      )
    }
  }

  const pendingFocusTimeouts = new Set<number>()
  const [isTextareaFocused, setIsTextareaFocused] = createSignal(false)

  // @ repo mention popover state
  const [mentionActive, setMentionActive] = createSignal(false)
  const [mentionQuery, setMentionQuery] = createSignal("")
  const [mentionIndex, setMentionIndex] = createSignal(0)
  const [mentionStartPos, setMentionStartPos] = createSignal(0)
  const githubRepos = useGitHubRepos({ enabled: mentionActive })
  const mentionRepos = createMemo(() =>
    githubRepos.isLoading ? [] : (githubRepos.data ?? [])
  )

  const mentionFiltered = createMemo(() => {
    const allRepos = mentionRepos()
    const q = mentionQuery().toLowerCase()
    if (!q) return allRepos.slice(0, 8)
    return allRepos
      .filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          r.fullName.toLowerCase().includes(q)
      )
      .slice(0, 8)
  })

  const handleMentionSelect = (repo: { fullName: string; htmlUrl: string }) => {
    const msg = message()
    const start = mentionStartPos()
    const before = msg.slice(0, start)
    const after = msg.slice(start + mentionQuery().length + 1) // +1 for @
    setMessage(before + "@" + repo.fullName + after) // Remove the extra " "
    setMentionActive(false)
    setMentionQuery("")
  }

  const handleArtifactPresented = (
    data: ArtifactPresentedEventData,
    sessionId?: string | null
  ) => {
    const rawArtifact =
      data.artifact && typeof data.artifact === "object"
        ? (data.artifact as Record<string, unknown>)
        : null
    const parsedArtifact = AgentArtifactSchema.safeParse(data.artifact)
    const artifact = parsedArtifact.success ? parsedArtifact.data : null
    const parsedUri = parseDittoLink(
      typeof data.uri === "string" ? data.uri : ""
    )
    const artifactId =
      artifact?.id ||
      (typeof rawArtifact?.id === "string" ? rawArtifact.id : "") ||
      (parsedUri?.kind === "artifact" ? parsedUri.id : "")

    if (!artifactId) return

    const agentId =
      artifact?.agentId ||
      (typeof rawArtifact?.agentId === "string" ? rawArtifact.agentId : "") ||
      (parsedUri?.kind === "artifact" ? parsedUri.agentId : undefined) ||
      sessionId ||
      activeThreadId() ||
      "main"

    const toolCallId =
      typeof data.toolCallID === "string"
        ? data.toolCallID
        : typeof data.toolCallId === "string"
          ? data.toolCallId
          : ""
    const imagePreviewURL =
      (typeof data.previewURL === "string" ? data.previewURL : "") ||
      artifact?.previewURL ||
      (typeof rawArtifact?.previewURL === "string"
        ? rawArtifact.previewURL
        : "")
    const stableFileURL =
      (typeof data.fileURL === "string" ? data.fileURL : "") ||
      artifact?.fileURL ||
      (typeof rawArtifact?.fileURL === "string" ? rawArtifact.fileURL : "")
    const isImageArtifact =
      artifact?.artifactType === "image_generation" ||
      artifact?.contentType.startsWith("image/") ||
      (typeof rawArtifact?.artifactType === "string" &&
        rawArtifact.artifactType === "image_generation") ||
      (typeof rawArtifact?.contentType === "string" &&
        rawArtifact.contentType.startsWith("image/"))

    if (toolCallId && imagePreviewURL && isImageArtifact) {
      setImageCompleted(
        toolCallId,
        imagePreviewURL,
        artifact?.title ||
          (typeof rawArtifact?.title === "string" ? rawArtifact.title : ""),
        {
          displayed: true,
          presented: data.presented ?? true,
          artifactId,
          agentId,
          fileURL: stableFileURL || undefined,
          artifactURI: typeof data.uri === "string" ? data.uri : undefined,
          markdownLink:
            typeof data.markdownLink === "string"
              ? data.markdownLink
              : undefined,
          instruction:
            typeof data.message === "string" ? data.message : undefined,
        },
        sessionId
      )
    }

    queryClient.invalidateQueries({ queryKey: ["agent-artifacts"] })
    queryClient.invalidateQueries({
      queryKey: agentArtifactKeys.detail(agentId, artifactId),
    })
    viewArtifact(artifactId, agentId)
  }

  // Track if THIS device has an active SSE stream.
  // Cross-device prompt status is pushed over the agent chat WebSocket.
  const activeAgentId = () => activeThreadId() || "main"
  const [, setLocalStreamAgentIds] = createSignal<Record<string, boolean>>({})
  const setAgentLocalStreamActive = (agentId: string, isActive: boolean) => {
    setLocalStreamAgentIds((prev) => {
      if (isActive) return { ...prev, [agentId]: true }
      const next = { ...prev }
      delete next[agentId]
      return next
    })
  }
  const isActiveAgentWaiting = createMemo(() =>
    isThreadWaitingForResponse(activeAgentId())
  )
  const [agentChatSocket, setAgentChatSocket] =
    createSignal<AgentChatSocket | null>(null)
  let agentChatSocketGeneration = 0
  let agentChatSocketOpenPromise: Promise<AgentChatSocket | null> | undefined
  let agentChatReconnectTimer: ReturnType<typeof setTimeout> | undefined
  let agentChatReconnectStopped = false
  let agentChatReconnectAttempts = 0
  const AGENT_CHAT_RECONNECT_MAX_DELAY_MS = 30_000
  const processedAgentChatEventIDs = new Set<string>()
  const processedAgentChatEventIDOrder: string[] = []
  const activeQueuedStreamMessageIDs = new Map<string, string>()
  const finalizedAgentChatMessageIDs = new Set<string>()
  const finalizedAgentChatMessageIDOrder: string[] = []
  const agentQueueSummaryQuery = useQuery(() => ({
    queryKey: ["agent-chat-queue-summary"],
    queryFn: async (): Promise<AgentChatQueueSummaryList> => ({ items: [] }),
    enabled: false,
    initialData: { items: [] } satisfies AgentChatQueueSummaryList,
    refetchOnWindowFocus: false,
    retry: false,
  }))
  const activeAgentQueueSummary = createMemo(() =>
    agentQueueSummaryQuery.data?.items?.find(
      (item) => item.agentID === activeAgentId()
    )
  )
  const activeAgentQueueCount = createMemo(() => {
    const summary = activeAgentQueueSummary()
    return (summary?.queuedCount ?? 0) + (summary?.runningCount ?? 0)
  })
  const agentQueueMessagesQuery = useQuery(() => ({
    queryKey: ["agent-chat-messages", activeAgentId()],
    queryFn: async (): Promise<AgentChatHistory> => ({ items: [] }),
    enabled: false,
    initialData: { items: [] } satisfies AgentChatHistory,
    refetchOnWindowFocus: false,
    retry: false,
  }))
  const activeAgentQueuedMessages = createMemo(() =>
    (agentQueueMessagesQuery.data?.items ?? []).filter(
      (item) => item.status === "queued" || item.status === "running"
    )
  )
  const [editingQueueMessageID, setEditingQueueMessageID] = createSignal("")
  const [editingQueueMessageText, setEditingQueueMessageText] = createSignal("")

  const setAgentQueueSummarySnapshot = (
    snapshot: AgentChatQueueSummaryList
  ) => {
    queryClient.setQueryData(["agent-chat-queue-summary"], snapshot)
  }

  const updateAgentQueueSummaryForMessages = (
    agentId: string,
    messages: AgentChatEvent[],
    agentTitle = ""
  ) => {
    const queuedCount = messages.filter(
      (item) => item.status === "queued"
    ).length
    const runningCount = messages.filter(
      (item) => item.status === "running"
    ).length
    const lastActivityAt =
      messages.reduce((latest, item) => {
        const value = item.updatedAt || item.createdAt
        if (!value) return latest
        if (!latest || value > latest) return value
        return latest
      }, "") || new Date().toISOString()

    queryClient.setQueryData(
      ["agent-chat-queue-summary"],
      (oldData: AgentChatQueueSummaryList | undefined) => {
        const existing = oldData?.items ?? []
        const remaining = existing.filter((item) => item.agentID !== agentId)
        if (queuedCount + runningCount === 0) {
          return { items: remaining }
        }
        const previous = existing.find((item) => item.agentID === agentId)
        const nextSummary: AgentChatQueueSummary = {
          agentID: agentId,
          agentTitle: agentTitle || previous?.agentTitle || "",
          queuedCount,
          runningCount,
          lastActivityAt,
        }
        return {
          items: [nextSummary, ...remaining].sort((a, b) =>
            b.lastActivityAt.localeCompare(a.lastActivityAt)
          ),
        }
      }
    )
  }

  const setAgentQueueMessagesSnapshot = (
    agentId: string,
    snapshot: AgentChatHistory
  ) => {
    queryClient.setQueryData(["agent-chat-messages", agentId], snapshot)
    updateAgentQueueSummaryForMessages(agentId, snapshot.items)
  }

  function upsertAgentQueueMessage(agentId: string, event: AgentChatEvent) {
    const current = queryClient.getQueryData<AgentChatHistory>([
      "agent-chat-messages",
      agentId,
    ])
    const items = current?.items ?? []
    const messageID = event.messageID || event.id
    const nextItems = items
      .filter((item) => {
        const itemID = item.messageID || item.id
        if (messageID && itemID === messageID) return false
        return item.clientMessageID !== event.clientMessageID
      })
      .concat(event)
      .sort((a, b) => a.sequence - b.sequence)
    queryClient.setQueryData(["agent-chat-messages", agentId], {
      items: nextItems,
    } satisfies AgentChatHistory)
    updateAgentQueueSummaryForMessages(agentId, nextItems, event.agentTitle)
  }

  const upsertAgentJob = (job: AgentJob) => {
    queryClient.setQueryData(["agent-job", job.id], job)
    queryClient.setQueryData(
      ["agent-jobs", "all"],
      (oldData: AgentJobListResponse | undefined) => {
        const jobs = (oldData?.jobs ?? [])
          .filter((item) => item.id !== job.id)
          .concat(job)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        return { jobs, total: jobs.length }
      }
    )
    queryClient.setQueryData(
      ["agent-jobs", "running"],
      (oldData: AgentJobListResponse | undefined) => {
        const withoutJob = (oldData?.jobs ?? []).filter(
          (item) => item.id !== job.id
        )
        const jobs =
          job.status === "running"
            ? [job, ...withoutJob].sort((a, b) =>
                b.updatedAt.localeCompare(a.updatedAt)
              )
            : withoutJob
        return { jobs, total: jobs.length }
      }
    )
  }

  const removeAgentJob = (jobID: string) => {
    queryClient.removeQueries({ queryKey: ["agent-job", jobID] })
    for (const status of ["all", "running"] as const) {
      queryClient.setQueryData(
        ["agent-jobs", status],
        (oldData: AgentJobListResponse | undefined) => {
          if (!oldData) return oldData
          const jobs = oldData.jobs.filter((item) => item.id !== jobID)
          return { jobs, total: jobs.length }
        }
      )
    }
  }

  const appendAgentJobEvent = (event: AgentJobEvent) => {
    queryClient.setQueryData(
      ["agent-job-events", event.jobId],
      (oldData: { events: AgentJobEvent[] } | undefined) => {
        const events = oldData?.events ?? []
        if (events.some((item) => item.id === event.id)) return oldData
        return { events: [...events, event] }
      }
    )
  }

  const getAgentQueueMessage = (messageID: string) =>
    (agentQueueMessagesQuery.data?.items ?? []).find(
      (item) => item.id === messageID || item.messageID === messageID
    )

  const createOptimisticAgentChatMessage = (
    agentId: string,
    input: {
      clientMessageID: string
      content: string
      metadata?: Record<string, unknown>
    },
    existing?: AgentChatEvent
  ): AgentChatEvent => {
    const timestamp = new Date().toISOString()
    return {
      type: "message",
      eventID: existing?.eventID || "",
      id: existing?.id || input.clientMessageID,
      messageID: existing?.messageID || existing?.id || input.clientMessageID,
      clientMessageID: existing?.clientMessageID || input.clientMessageID,
      status: existing?.status || "queued",
      sequence: existing?.sequence || Date.now(),
      agentID: existing?.agentID || agentId,
      agentTitle: existing?.agentTitle || "",
      role: existing?.role || "user",
      content: input.content,
      metadata: input.metadata ?? existing?.metadata ?? null,
      error: existing?.error || "",
      createdAt: existing?.createdAt || timestamp,
      updatedAt: timestamp,
    }
  }

  const createCanceledAgentChatMessage = (
    agentId: string,
    messageID: string,
    existing?: AgentChatEvent
  ): AgentChatEvent => {
    const timestamp = new Date().toISOString()
    return {
      type: "message",
      eventID: existing?.eventID || "",
      id: existing?.id || messageID,
      messageID: existing?.messageID || messageID,
      clientMessageID: existing?.clientMessageID || "",
      status: "canceled",
      sequence: existing?.sequence || Date.now(),
      agentID: existing?.agentID || agentId,
      agentTitle: existing?.agentTitle || "",
      role: existing?.role || "user",
      content: existing?.content || "",
      metadata: existing?.metadata ?? null,
      error: existing?.error || "",
      createdAt: existing?.createdAt || timestamp,
      updatedAt: timestamp,
    }
  }

  const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value)

  const agentChatHistoryFromData = (
    value: unknown
  ): AgentChatHistory | null => {
    if (!isRecord(value) || !Array.isArray(value.items)) return null
    return { items: value.items as AgentChatEvent[] }
  }

  const agentChatQueueSummaryFromData = (
    value: unknown
  ): AgentChatQueueSummaryList | null => {
    if (!isRecord(value) || !Array.isArray(value.items)) return null
    return { items: value.items as AgentChatQueueSummary[] }
  }

  const isStreamingFromData = (value: unknown) =>
    isRecord(value) && value.isStreaming === true

  const agentJobFromData = (value: unknown): AgentJob | null => {
    if (!isRecord(value) || typeof value.id !== "string") return null
    return value as AgentJob
  }

  const agentJobEventFromData = (value: unknown): AgentJobEvent | null => {
    if (!isRecord(value) || typeof value.jobId !== "string") return null
    return {
      id: typeof value.id === "number" ? value.id : Date.now(),
      jobId: value.jobId,
      eventType:
        typeof value.eventType === "string" ? value.eventType : "message",
      payload: isRecord(value.payload) ? value.payload : {},
      createdAt:
        typeof value.createdAt === "string"
          ? value.createdAt
          : new Date().toISOString(),
    }
  }

  const queueEditMetadata = (
    queuedMessage: AgentChatEvent | undefined,
    content: string
  ) => {
    const metadata = isRecord(queuedMessage?.metadata)
      ? { ...queuedMessage.metadata }
      : {}
    const input = Array.isArray(metadata.input) ? metadata.input : []
    let replacedText = false
    const nextInput = input.map((item) => {
      if (replacedText || !isRecord(item) || item.type !== "text") return item
      replacedText = true
      return { ...item, content }
    })
    metadata.input = replacedText
      ? nextInput
      : [{ type: "text", content }, ...input]
    return metadata
  }

  const streamPayload = (event: AgentChatEvent) =>
    isRecord(event.data) ? event.data : {}

  const streamPayloadData = (event: AgentChatEvent) => streamPayload(event).data

  const firstString = (...values: unknown[]) => {
    for (const value of values) {
      if (typeof value === "string" && value.length > 0) return value
    }
    return ""
  }

  const agentChatEventMessageID = (event: AgentChatEvent) =>
    firstString(event.messageID, event.id, event.clientMessageID)

  const rememberAgentChatEvent = (event: AgentChatEvent) => {
    if (!event.eventID) return true
    if (processedAgentChatEventIDs.has(event.eventID)) return false
    processedAgentChatEventIDs.add(event.eventID)
    processedAgentChatEventIDOrder.push(event.eventID)
    while (processedAgentChatEventIDOrder.length > 1000) {
      const oldest = processedAgentChatEventIDOrder.shift()
      if (oldest) processedAgentChatEventIDs.delete(oldest)
    }
    const uid = authUser()?.uid
    if (uid) writeAgentChatLastEventID(uid, event.eventID)
    return true
  }

  const rememberFinalizedAgentChatMessage = (messageID: string) => {
    if (!messageID) return
    finalizedAgentChatMessageIDs.add(messageID)
    finalizedAgentChatMessageIDOrder.push(messageID)
    while (finalizedAgentChatMessageIDOrder.length > 200) {
      const oldest = finalizedAgentChatMessageIDOrder.shift()
      if (oldest) finalizedAgentChatMessageIDs.delete(oldest)
    }
  }

  const invalidateAgentChatRealtimeState = (agentId?: string) => {
    queryClient.invalidateQueries({ queryKey: ["agent-chat-queue-summary"] })
    queryClient.invalidateQueries({ queryKey: ["agent-chat-messages"] })
    // Agent job queries no longer poll (the websocket is their only update
    // source), so a missed-events gap must refetch them too.
    queryClient.invalidateQueries({ queryKey: ["agent-jobs"] })
    queryClient.invalidateQueries({ queryKey: ["agent-job"] })
    queryClient.invalidateQueries({ queryKey: ["agent-job-events"] })
    if (agentId) {
      invalidateConversation(agentId)
      return
    }
    invalidateAllConversations()
  }

  const stringifyStreamValue = (value: unknown) => {
    if (typeof value === "string") return value
    if (value == null) return ""
    try {
      return JSON.stringify(value)
    } catch {
      return String(value)
    }
  }

  const queuedInputForStreamEvent = (event: AgentChatEvent) => {
    const payload = streamPayload(event)
    const metadata = isRecord(payload.metadata)
      ? payload.metadata
      : isRecord(event.metadata)
        ? event.metadata
        : {}
    const input = metadata.input
    if (Array.isArray(input) && input.length > 0) {
      return input as PromptV2Content[]
    }
    const content = firstString(payload.content, event.content)
    return content ? [{ type: "text", content } as PromptV2Content] : []
  }

  const routeAgentChatToolProgress = (
    value: unknown,
    targetAgentId: string
  ) => {
    if (!isRecord(value)) return
    if (value.type === "image_preview") {
      const tcId = firstString(value.id)
      const index = Number(value.index ?? 0)
      const b64 = firstString(value.b64)
      if (!Number.isNaN(index) && b64) {
        setImagePartial(tcId, index, b64, targetAgentId)
      }
      return
    }
    addToolCallProgress(value, targetAgentId)
  }

  const handleAgentChatStreamEvent = (event: AgentChatEvent) => {
    if (!event.type.startsWith("stream.")) return false
    const targetAgentId = event.agentID || activeAgentId()
    const messageID = agentChatEventMessageID(event)
    const streamEventType = event.type.slice("stream.".length)
    const payload = streamPayload(event)
    const data = streamPayloadData(event)

    const completeQueuedStream = () => {
      if (messageID) activeQueuedStreamMessageIDs.delete(targetAgentId)
      setAgentLocalStreamActive(targetAgentId, false)
      setThreadWaitingForResponse(targetAgentId, false)
      setRollbackData(null, targetAgentId)
      if (!user.isLoading) {
        user.refetch()
      }
    }

    switch (streamEventType) {
      case "start": {
        const input = queuedInputForStreamEvent(event)
        const activeMessageID = activeQueuedStreamMessageIDs.get(targetAgentId)
        if (
          (!activeMessageID || !messageID || activeMessageID !== messageID) &&
          isSessionStreaming(targetAgentId)
        ) {
          completeOptimisticMessageWithoutPair(targetAgentId)
        }
        if (messageID)
          activeQueuedStreamMessageIDs.set(targetAgentId, messageID)
        if (input.length > 0 && !isSessionStreaming(targetAgentId)) {
          setRollbackData(null, targetAgentId)
          addOptimisticMessage(input, targetAgentId)
        }
        setThreadWaitingForResponse(targetAgentId, true)
        setAgentLocalStreamActive(targetAgentId, true)
        return true
      }
      case "chat.content": {
        const content = firstString(data, event.content)
        if (content) updateOptimisticResponse(content, targetAgentId)
        return true
      }
      case "reasoning.content": {
        const content = firstString(data)
        if (content) addReasoningContent(content, targetAgentId)
        return true
      }
      case "reasoning.complete":
        setReasoningComplete(targetAgentId)
        return true
      case "tool.calls":
        if (Array.isArray(data) && data.length > 0) {
          addToolCalls(data as ToolCallInfo[], targetAgentId)
        }
        return true
      case "tool.call.progress":
        routeAgentChatToolProgress(data, targetAgentId)
        return true
      case "tool.call.completed":
        if (isRecord(data)) {
          const id = firstString(data.id)
          if (id)
            addToolCallCompleted(id, firstString(data.name), targetAgentId)
        }
        return true
      case "tool.result":
        if (isRecord(data)) {
          const id = firstString(data.id, data.ID)
          const output = stringifyStreamValue(data.output ?? data.Output)
          if (id && output) addToolResult({ id, output }, targetAgentId)
        }
        return true
      case "artifact.present":
        if (isRecord(data)) {
          handleArtifactPresented(
            data as ArtifactPresentedEventData,
            targetAgentId
          )
        }
        return true
      case "image.partial":
        if (isRecord(data)) {
          const index = Number(data.index ?? 0)
          const b64 = firstString(data.b64)
          if (!Number.isNaN(index) && b64) {
            setImagePartial(firstString(data.id), index, b64, targetAgentId)
          }
        }
        return true
      case "image.completed":
        if (isRecord(data)) {
          const toolCallId = firstString(data.id, data.toolCallId)
          const url = firstString(data.url, data.downloadURL, data.fileURL)
          if (toolCallId && url) {
            setImageCompleted(
              toolCallId,
              url,
              firstString(data.alt, data.title),
              {},
              targetAgentId
            )
          }
        }
        return true
      case "seed.memories":
        if (isRecord(data)) {
          addSeedMemories(
            data as Parameters<typeof addSeedMemories>[0],
            targetAgentId
          )
        }
        return true
      case "pair.created": {
        const pairID = firstString(payload.id)
        if (pairID) {
          finalizeOptimisticMessage(pairID, targetAgentId)
          rememberFinalizedAgentChatMessage(messageID)
        }
        if (messageID) activeQueuedStreamMessageIDs.delete(targetAgentId)
        return true
      }
      case "done":
      case "chat.done":
        completeOptimisticMessageWithoutPair(targetAgentId)
        completeQueuedStream()
        dispatchMemoryUpdated({ action: "created" })
        return true
      case "error": {
        completeQueuedStream()
        if (messageID) activeQueuedStreamMessageIDs.delete(targetAgentId)
        rollbackOptimisticMessage(targetAgentId)
        toast.error(
          firstString(payload.message, event.error) || "Queued message failed"
        )
        return true
      }
      default:
        return true
    }
  }

  const getWritableAgentChatSocket = async () => {
    const socket = await openAgentChatSocket()
    if (!socket) throw new Error("Agent chat WebSocket unavailable")
    return socket
  }

  const sendAgentChatSocketCommand = async (
    send: (socket: AgentChatSocket) => boolean
  ) => {
    const socket = await getWritableAgentChatSocket()
    if (send(socket)) return

    if (agentChatSocket() === socket) {
      setAgentChatSocket(null)
    }
    socket.close()

    const retrySocket = await openAgentChatSocket({ force: true })
    if (retrySocket && send(retrySocket)) return

    throw new Error("Agent chat WebSocket is closed")
  }

  const clearAgentChatReconnectTimer = () => {
    if (!agentChatReconnectTimer) return
    clearTimeout(agentChatReconnectTimer)
    agentChatReconnectTimer = undefined
  }

  const scheduleAgentChatReconnect = () => {
    if (agentChatReconnectStopped || !authUser()?.uid) return
    clearAgentChatReconnectTimer()
    // Exponential backoff so an unreachable backend is not hammered with
    // ws-session requests every second; reset on successful connect.
    const delay = Math.min(
      1000 * 2 ** agentChatReconnectAttempts,
      AGENT_CHAT_RECONNECT_MAX_DELAY_MS
    )
    agentChatReconnectAttempts++
    agentChatReconnectTimer = setTimeout(() => {
      agentChatReconnectTimer = undefined
      if (agentChatReconnectStopped || agentChatSocket() || !authUser()?.uid) {
        return
      }
      void openAgentChatSocket()
    }, delay)
  }

  const openAgentChatSocket = async (options?: { force?: boolean }) => {
    if (!options?.force) {
      const existingSocket = agentChatSocket()
      if (existingSocket) return existingSocket
      if (agentChatSocketOpenPromise) return agentChatSocketOpenPromise
    } else {
      agentChatSocketGeneration++
      agentChatSocketOpenPromise = undefined
      const existingSocket = agentChatSocket()
      setAgentChatSocket(null)
      existingSocket?.close()
    }

    const uid = authUser()?.uid
    if (!uid) return null
    const tokenResult = await getAuthToken()
    if (tokenResult.err) throw tokenResult.err
    const token = tokenResult.ok?.token
    if (!token) return null
    const generation = agentChatSocketGeneration
    const openPromise = (async () => {
      let socket: AgentChatSocket | null = null
      try {
        socket = await connectAgentChat(
          activeAgentId(),
          token,
          (event) => {
            if (!rememberAgentChatEvent(event)) return
            if (event.type === "keepalive" || event.type === "ready") {
              return
            }
            if (event.type === "sync.required") {
              invalidateAgentChatRealtimeState()
              return
            }
            if (event.type === "queue.summary.snapshot") {
              const snapshot = agentChatQueueSummaryFromData(event.data)
              if (snapshot) setAgentQueueSummarySnapshot(snapshot)
              return
            }
            if (event.type === "queue.messages.snapshot") {
              const snapshot = agentChatHistoryFromData(event.data)
              if (snapshot) {
                setAgentQueueMessagesSnapshot(
                  event.agentID || activeAgentId(),
                  snapshot
                )
              }
              return
            }
            if (event.type === "prompt.status") {
              const targetAgentId = event.agentID || activeAgentId()
              const isStreaming = isStreamingFromData(event.data)
              if (!isArtifactAssistantStreamActive()) {
                setThreadWaitingForResponse(targetAgentId, isStreaming)
              }
              if (!isStreaming) setAgentLocalStreamActive(targetAgentId, false)
              return
            }
            if (event.type === "agent.job") {
              const job = agentJobFromData(event.data)
              if (job) upsertAgentJob(job)
              return
            }
            if (event.type === "agent.job.event") {
              const jobEvent = agentJobEventFromData(event.data)
              if (jobEvent?.eventType === "deleted") {
                removeAgentJob(jobEvent.jobId)
                return
              }
              if (jobEvent) appendAgentJobEvent(jobEvent)
              return
            }
            if (handleAgentChatStreamEvent(event)) {
              return
            }
            if (event.type === "message") {
              upsertAgentQueueMessage(event.agentID || activeAgentId(), event)
            }
            if (event.type === "message" || event.type === "subscribed") {
              if (event.status === "running") {
                const targetAgentId = event.agentID || activeAgentId()
                setThreadWaitingForResponse(targetAgentId, true)
              }
              if (event.status === "completed") {
                const targetAgentId = event.agentID || activeAgentId()
                const messageID = agentChatEventMessageID(event)
                setAgentLocalStreamActive(targetAgentId, false)
                setThreadWaitingForResponse(targetAgentId, false)
                if (
                  !messageID ||
                  !finalizedAgentChatMessageIDs.has(messageID)
                ) {
                  const completedLocal =
                    completeOptimisticMessageWithoutPair(targetAgentId)
                  if (!completedLocal) invalidateConversation(targetAgentId)
                }
                dispatchMemoryUpdated({ action: "created" })
              }
              if (event.status === "failed" || event.status === "canceled") {
                const targetAgentId = event.agentID || activeAgentId()
                setAgentLocalStreamActive(targetAgentId, false)
                setThreadWaitingForResponse(targetAgentId, false)
                rollbackOptimisticMessage(targetAgentId)
              }
            }
          },
          () => {
            if (agentChatSocket() === socket) {
              setAgentChatSocket(null)
              scheduleAgentChatReconnect()
            }
          },
          {
            sinceEventID: readAgentChatLastEventID(uid),
            replayActiveStreams: true,
          }
        )
      } catch (error) {
        if (import.meta.env.DEV) {
          console.warn("[SendMessage] Agent chat socket unavailable:", error)
        }
        if (generation === agentChatSocketGeneration) {
          scheduleAgentChatReconnect()
        }
        return null
      }
      if (generation !== agentChatSocketGeneration) {
        socket.close()
        return null
      }
      agentChatReconnectAttempts = 0
      setAgentChatSocket(socket)
      subscribeAgentChat(socket, activeAgentId())
      return socket
    })()
    agentChatSocketOpenPromise = openPromise
    try {
      return await openPromise
    } finally {
      if (agentChatSocketOpenPromise === openPromise) {
        agentChatSocketOpenPromise = undefined
      }
    }
  }

  createEffect(
    on(
      () => authUser()?.uid,
      async (uid) => {
        agentChatSocketGeneration++
        agentChatSocketOpenPromise = undefined
        clearAgentChatReconnectTimer()
        agentChatSocket()?.close()
        setAgentChatSocket(null)
        if (!uid) return
        agentChatReconnectStopped = false
        await openAgentChatSocket()
      }
    )
  )

  createEffect(() => {
    const socket = agentChatSocket()
    if (!socket) return
    subscribeAgentChat(socket, activeAgentId())
  })

  onCleanup(() => {
    agentChatReconnectStopped = true
    clearAgentChatReconnectTimer()
    agentChatSocket()?.close()
  })

  const handleStopGeneration = () => {
    if (isArtifactAssistantStreamActive()) return
    const agentId = activeAgentId()
    if (isThreadWaitingForResponse(agentId)) {
      cancelledAgentIds.add(agentId)
      cancelPrompt(agentId)
      const restoredData = rollbackOptimisticMessage(agentId)
      if (restoredData) {
        setMessage(restoredData.messageText)
        setImages(restoredData.images)
        setDocuments(restoredData.documents)
        setAudios(restoredData.audios)
        toast.info("Response stopped. Your message has been restored.")
      } else {
        toast.info("Response generation stopped")
      }
      setAgentLocalStreamActive(agentId, false)
      setThreadWaitingForResponse(agentId, false)
      if (!user.isLoading) {
        user.refetch()
      }
    }
  }

  const uploadFiles = async (fileArrays: {
    images: Array<string | File>
    documents: File[]
    audios: File[]
  }) => {
    const totalFiles =
      fileArrays.images.length +
      fileArrays.documents.length +
      fileArrays.audios.length
    if (totalFiles === 0) {
      return {
        uploadedImageURIs: [] as string[],
        uploadedDocURIs: [] as UploadedDocument[],
        uploadedAudioURIs: [] as {
          url: string
          originalFilename: string
          contentType: string
        }[],
      }
    }

    // Check for duplicate filenames upfront (before any uploads)
    const seen = new Set<string>()
    for (const doc of fileArrays.documents) {
      if (seen.has(doc.name)) {
        throw new Error(
          `File "${doc.name}" appears multiple times in this upload`
        )
      }
      seen.add(doc.name)
    }
    for (const audio of fileArrays.audios) {
      if (seen.has(audio.name)) {
        throw new Error(
          `File "${audio.name}" appears multiple times in this upload`
        )
      }
      seen.add(audio.name)
    }

    // Compute total bytes for all File entries (images stored as data-URL strings have no .size)
    const totalBytes =
      fileArrays.images.reduce(
        (sum, img) => sum + (img instanceof File ? img.size : 0),
        0
      ) +
      fileArrays.documents.reduce((sum, doc) => sum + doc.size, 0) +
      fileArrays.audios.reduce((sum, audio) => sum + audio.size, 0)

    let settledCount = 0
    setUploadProgressStore("value", {
      current: 0,
      total: totalFiles,
      currentFile: "",
      totalBytes,
    })

    setIsUploading(true)
    try {
      const updateUploadProgress = (currentFile: string) => {
        setUploadProgressStore("value", {
          current: settledCount,
          total: totalFiles,
          currentFile,
          totalBytes,
        })
      }

      const runTrackedUpload = async <T,>(
        item: string | File,
        label: string,
        upload: () => Promise<T | Error>
      ): Promise<T> => {
        const currentFile = getUploadLabel(item, label)
        updateUploadProgress(currentFile)
        try {
          const result = await upload()
          if (result instanceof Error) throw result
          return result
        } finally {
          settledCount += 1
          updateUploadProgress(currentFile)
        }
      }

      // Create all upload promises for concurrent execution
      const imagePromises = fileArrays.images.map((img, index) =>
        runTrackedUpload(img, `Image ${index + 1}`, () => uploadImage(img))
      )

      const docPromises = fileArrays.documents.map((doc, index) =>
        runTrackedUpload(doc, `Document ${index + 1}`, async () => {
          const res = await uploadFile(doc, "gallery")
          if (res instanceof Error) return res
          return {
            url: res.downloadURL,
            originalFilename: res.filename,
            contentType: documentContentTypeFor(doc, res.contentType),
          }
        })
      )

      const audioPromises = fileArrays.audios.map((audio, index) =>
        runTrackedUpload(audio, `Audio ${index + 1}`, async () => {
          const res = await uploadFile(audio, "audio")
          if (res instanceof Error) return res
          return {
            url: res.downloadURL,
            originalFilename: res.filename,
            contentType: res.contentType,
          }
        })
      )

      // Use Promise.allSettled so partial failures don't discard
      // successfully uploaded files (#869)
      const [imageResults, docResults, audioResults] = await Promise.all([
        Promise.allSettled(imagePromises),
        Promise.allSettled(docPromises),
        Promise.allSettled(audioPromises),
      ])

      const imageSummary = summarizeSettledUploads(
        imageResults,
        fileArrays.images,
        "Image"
      )
      const docSummary = summarizeSettledUploads<UploadedDocument>(
        docResults,
        fileArrays.documents,
        "Document"
      )
      const audioSummary = summarizeSettledUploads<UploadedAudio>(
        audioResults,
        fileArrays.audios,
        "Audio"
      )

      const failures = [
        ...imageSummary.failures,
        ...docSummary.failures,
        ...audioSummary.failures,
      ]

      const uploadedImageURIs = imageSummary.successes
      const uploadedDocURIs = docSummary.successes
      const uploadedAudioURIs = audioSummary.successes

      // If ALL uploads failed, throw so handleSubmit can rollback
      const totalSucceeded =
        uploadedImageURIs.length +
        uploadedDocURIs.length +
        uploadedAudioURIs.length
      if (totalSucceeded === 0 && failures.length > 0) {
        throw new UploadFailureError(failures)
      }

      // If some uploads failed, warn the user but continue with successes
      if (failures.length > 0) {
        toast.warning(buildUploadFailureToast(failures))
        console.warn("[SendMessage] Partial upload failures:", failures)
      }

      return { uploadedImageURIs, uploadedDocURIs, uploadedAudioURIs }
    } finally {
      setIsUploading(false)
      setUploadProgressStore("value", null)
    }
  }

  const queueFollowupMessage = async () => {
    const userID = authUser()?.uid
    if (!userID) {
      toast.error("Please log in to send a message")
      return
    }
    const targetAgentId = activeAgentId()
    const messageText = message()
    if (
      messageText === "" &&
      images().length === 0 &&
      documents().length === 0 &&
      audios().length === 0
    )
      return
    // Same Android moderation preflight as the direct-send path; queued
    // follow-ups must not bypass it.
    if (shouldUseAndroidSafetyFallback()) {
      const requestSafety = evaluateAndroidSafetyFallback(messageText)
      if (requestSafety.blocked) {
        track("moderation_blocked", {
          context: "queue_followup_preflight",
          platform: "android",
          categories: requestSafety.categories.join(","),
        })
        toast.error(ANDROID_EXPLICIT_CONTENT_BLOCKED_TOAST)
        return
      }
    }
    try {
      const { uploadedImageURIs, uploadedDocURIs, uploadedAudioURIs } =
        await uploadFiles({
          images: images(),
          documents: documents(),
          audios: audios(),
        })
      const hasAttachments =
        uploadedImageURIs.length > 0 ||
        uploadedDocURIs.length > 0 ||
        uploadedAudioURIs.length > 0
      const defaultText = "Please see the attached files in this message"
      const input: PromptV2Content[] = []
      if (messageText.trim().length > 0) {
        input.push({ type: "text", content: messageText })
      } else if (hasAttachments) {
        input.push({ type: "text", content: defaultText })
      }
      input.push(
        ...uploadedImageURIs.map((u) => ({
          type: "image" as const,
          content: u,
        })),
        ...uploadedDocURIs.map(({ url, originalFilename, contentType }) => ({
          type: contentType,
          content: url,
          originalFilename,
        })),
        ...uploadedAudioURIs.map(({ url, originalFilename, contentType }) => ({
          type: contentType as AudioMimeType,
          content: url,
          originalFilename,
        }))
      )
      const queuedInput = {
        clientMessageID: crypto.randomUUID(),
        content: input.find((item) => item.type === "text")?.content ?? "",
        metadata: { input },
      }
      await sendAgentChatSocketCommand((socket) =>
        enqueueAgentChatMessageOverSocket(socket, targetAgentId, queuedInput)
      )
      const queuedMessage = createOptimisticAgentChatMessage(
        targetAgentId,
        queuedInput
      )
      setMessage("")
      blobUrlsRef.forEach((url) => {
        URL.revokeObjectURL(url)
      })
      blobUrlsRef.clear()
      setImages([])
      setDocuments([])
      setAudios([])
      upsertAgentQueueMessage(targetAgentId, queuedMessage)
      toast.success("Queued for this agent")
    } catch (error) {
      console.error("Failed to queue follow-up message:", error)
      toast.error("Failed to queue message")
    }
  }

  const startEditQueuedMessage = (messageID: string, content: string) => {
    setEditingQueueMessageID(messageID)
    setEditingQueueMessageText(content)
  }

  const saveQueuedMessageEdit = async (messageID: string) => {
    const content = editingQueueMessageText().trim()
    if (!content) {
      toast.error("Queued message cannot be empty")
      return
    }
    try {
      const targetAgentId = activeAgentId()
      const queuedMessage = getAgentQueueMessage(messageID)
      const metadata = queueEditMetadata(queuedMessage, content)
      await sendAgentChatSocketCommand((socket) =>
        updateQueuedAgentChatMessageOverSocket(
          socket,
          targetAgentId,
          messageID,
          { content, metadata }
        )
      )
      const updatedMessage = createOptimisticAgentChatMessage(
        targetAgentId,
        {
          clientMessageID: queuedMessage?.clientMessageID || messageID,
          content,
          metadata,
        },
        queuedMessage
      )
      setEditingQueueMessageID("")
      setEditingQueueMessageText("")
      upsertAgentQueueMessage(targetAgentId, updatedMessage)
      toast.success("Queued message updated")
    } catch (error) {
      console.error("Failed to update queued message:", error)
      toast.error("Failed to update queued message")
    }
  }

  const cancelQueuedMessage = async (messageID: string) => {
    try {
      const targetAgentId = activeAgentId()
      const queuedMessage = getAgentQueueMessage(messageID)
      await sendAgentChatSocketCommand((socket) =>
        updateAgentChatMessageStatusOverSocket(
          socket,
          targetAgentId,
          messageID,
          "canceled"
        )
      )
      const updatedMessage = createCanceledAgentChatMessage(
        targetAgentId,
        messageID,
        queuedMessage
      )
      upsertAgentQueueMessage(targetAgentId, updatedMessage)
      toast.success("Queued message canceled")
    } catch (error) {
      console.error("Failed to cancel queued message:", error)
      toast.error("Failed to cancel queued message")
    }
  }

  const handleSubmit = async (event?: Event) => {
    if (event) event.preventDefault()
    const sourceAgentId = activeAgentId()
    if (isThreadWaitingForResponse(sourceAgentId)) {
      await queueFollowupMessage()
      return
    }
    if (submitInFlightAgentIds.has(sourceAgentId)) return
    if (
      message() === "" &&
      images().length === 0 &&
      documents().length === 0 &&
      audios().length === 0
    )
      return
    const userID = authUser()?.uid
    if (!userID) {
      toast.error("Please log in to send a message")
      return
    }
    if (!preferences.preferences) {
      toast.error("Please set your model preferences")
      return
    }

    const reservedSubmitAgentIds = new Set<string>()
    const reserveSubmitAgent = (agentId: string) => {
      if (submitInFlightAgentIds.has(agentId)) return false
      submitInFlightAgentIds.add(agentId)
      reservedSubmitAgentIds.add(agentId)
      return true
    }

    if (!reserveSubmitAgent(sourceAgentId)) return
    let targetAgentId = sourceAgentId
    let targetThreadId: string | null | undefined = activeThreadId()
    cancelledAgentIds.delete(sourceAgentId)
    try {
      const consentGranted = await ensureAIDataConsent("chat_send")
      if (!consentGranted) {
        toast.info("AI processing permission is required before sending.")
        return
      }

      const messageText = message()
      if (shouldUseAndroidSafetyFallback()) {
        const requestSafety = evaluateAndroidSafetyFallback(messageText)
        if (requestSafety.blocked) {
          track("moderation_blocked", {
            context: "send_message_preflight",
            platform: "android",
            categories: requestSafety.categories.join(","),
          })
          toast.error(ANDROID_EXPLICIT_CONTENT_BLOCKED_TOAST)
          return
        }
      }

      const pendingThreadId = beforeSubmit()
      targetThreadId =
        pendingThreadId === undefined ? activeThreadId() : pendingThreadId
      targetAgentId = targetThreadId || "main"
      const shouldActivateTargetThread = targetThreadId !== activeThreadId()

      if (targetAgentId !== sourceAgentId) {
        if (!reserveSubmitAgent(targetAgentId)) return
        submitInFlightAgentIds.delete(sourceAgentId)
        reservedSubmitAgentIds.delete(sourceAgentId)
      }

      cancelledAgentIds.delete(targetAgentId)
      setThreadWaitingForResponse(targetAgentId, true)
      setAgentLocalStreamActive(targetAgentId, true)
      blurTextareaOnMobile()

      const restoreInputAfterError = (): "full" | "text" | "none" => {
        const restoredData = rollbackOptimisticMessage(targetThreadId)
        if (restoredData) {
          setMessage(restoredData.messageText)
          setImages(restoredData.images)
          setDocuments(restoredData.documents)
          setAudios(restoredData.audios)
          return "full"
        }

        if (messageText.trim().length > 0) {
          setMessage(messageText)
          return "text"
        }

        return "none"
      }

      // Store rollback data IMMEDIATELY (before any async ops like upload)
      // This enables rollback even if user stops during upload phase
      setRollbackData(
        {
          messageText,
          images: [...images()],
          documents: [...documents()],
          audios: [...audios()],
        },
        targetThreadId
      )

      try {
        const { uploadedImageURIs, uploadedDocURIs, uploadedAudioURIs } =
          await uploadFiles({
            images: images(),
            documents: documents(),
            audios: audios(),
          })

        if (cancelledAgentIds.has(targetAgentId)) {
          setAgentLocalStreamActive(targetAgentId, false)
          setThreadWaitingForResponse(targetAgentId, false)
          return
        }

        // Clear local message state (backend will clear draft automatically after prompt send)
        setMessage("")
        // Clean up blob URLs before clearing images
        blobUrlsRef.forEach((url) => {
          URL.revokeObjectURL(url)
        })
        blobUrlsRef.clear()
        setImages([])
        setDocuments([])
        setAudios([])

        // Construct complete input array for optimistic display
        const optimisticInput: PromptV2Content[] = []
        const hasAttachments =
          uploadedImageURIs.length > 0 ||
          uploadedDocURIs.length > 0 ||
          uploadedAudioURIs.length > 0
        const defaultText = "Please see the attached files in this message"

        if (messageText.trim().length > 0) {
          optimisticInput.push({ type: "text", content: messageText })
        } else if (hasAttachments) {
          // Add default text when user sends only attachments
          optimisticInput.push({ type: "text", content: defaultText })
        }
        // Add all uploaded content (images, documents, audio files, etc.)
        optimisticInput.push(
          ...uploadedImageURIs.map((u) => ({
            type: "image" as const,
            content: u,
          })),
          ...uploadedDocURIs.map(({ url, originalFilename, contentType }) => ({
            type: contentType,
            content: url,
            originalFilename,
          })),
          ...uploadedAudioURIs.map(
            ({ url, originalFilename, contentType }) => ({
              type: contentType as AudioMimeType,
              content: url,
              originalFilename,
            })
          )
        )

        addOptimisticMessage(optimisticInput, targetThreadId)

        if (shouldActivateTargetThread) {
          setActiveThreadId(targetThreadId, {
            invalidateConversations: false,
          })
        }

        // Build input array per backend types.Content
        const input: PromptV2Content[] = []
        if (messageText.trim().length > 0) {
          input.push({ type: "text", content: messageText })
        } else if (hasAttachments) {
          // Add default text when user sends only attachments
          input.push({ type: "text", content: defaultText })
        }
        // Add all uploaded content (images, documents, audio files, etc.)
        input.push(
          ...uploadedImageURIs.map((u) => ({
            type: "image" as const,
            content: u,
          })),
          ...uploadedDocURIs.map(({ url, originalFilename, contentType }) => ({
            type: contentType,
            content: url,
            originalFilename,
          })),
          ...uploadedAudioURIs.map(
            ({ url, originalFilename, contentType }) => ({
              type: contentType as AudioMimeType,
              content: url,
              originalFilename,
            })
          )
        )

        const useAndroidSafetyFallback = shouldUseAndroidSafetyFallback()
        let androidBufferedResponse = ""
        let androidPendingPairId: string | null = null
        let androidBlockedOutput: ModerationBlockedError | null = null
        const markAndroidOutputBlocked = (categories: readonly string[]) => {
          if (androidBlockedOutput) return
          androidBlockedOutput = new ModerationBlockedError({
            blockedCategories: [...categories],
          })
        }

        await prompt({
          input,
          sessionId: targetThreadId,
          textCallback: (chunk) => {
            if (!useAndroidSafetyFallback) {
              updateOptimisticResponse(chunk, targetThreadId)
              return
            }

            androidBufferedResponse += chunk
            const responseSafety = evaluateAndroidSafetyFallback(
              androidBufferedResponse
            )
            if (responseSafety.blocked) {
              markAndroidOutputBlocked(responseSafety.categories)
            }
          },
          onPairID: (id) => {
            if (useAndroidSafetyFallback) {
              androidPendingPairId = id
              return
            }
            finalizeOptimisticMessage(id, targetThreadId)
          },
          onImagePartial: (toolCallId, index, b64) => {
            if (useAndroidSafetyFallback) return
            setImagePartial(toolCallId, index, b64, targetThreadId)
          },
          onImageCompleted: (toolCallId, url, title) => {
            if (useAndroidSafetyFallback && androidBlockedOutput) return
            setImageCompleted(toolCallId, url, title, {}, targetThreadId)
          },
          onToolCalls: (toolCalls) => addToolCalls(toolCalls, targetThreadId),
          onToolCallProgress: (toolCallData) => {
            // Handle image previews from tool call progress
            if (toolCallData.type === "image_preview") {
              if (useAndroidSafetyFallback) return
              const tcId = String(toolCallData.id || "")
              const index = Number(toolCallData.index ?? 0)
              const b64 = String(toolCallData.b64 || "")
              if (!Number.isNaN(index) && b64) {
                setImagePartial(tcId, index, b64, targetThreadId)
              }
            } else {
              // Handle regular tool call argument streaming
              addToolCallProgress(toolCallData, targetThreadId)
            }
          },
          onToolCallCompleted: (id, name) => {
            addToolCallCompleted(id, name, targetThreadId)
          },
          onToolResult: (toolResult) => {
            addToolResult(toolResult, targetThreadId)
          },
          onArtifactPresented: (data) =>
            handleArtifactPresented(data, targetThreadId),
          onReasoningContent: (content) => {
            addReasoningContent(content, targetThreadId)
          },
          onReasoningComplete: () => {
            setReasoningComplete(targetThreadId)
          },
          onSeedMemories: (seedMemories) => {
            addSeedMemories(seedMemories, targetThreadId)
          },
        })

        if (androidBlockedOutput) {
          throw androidBlockedOutput
        }
        if (useAndroidSafetyFallback && androidBufferedResponse) {
          updateOptimisticResponse(androidBufferedResponse, targetThreadId)
        }
        if (useAndroidSafetyFallback && androidPendingPairId) {
          finalizeOptimisticMessage(androidPendingPairId, targetThreadId)
        }

        // Immediately reset waiting state when prompt completes
        setAgentLocalStreamActive(targetAgentId, false)
        setThreadWaitingForResponse(targetAgentId, false)
        // Refocus the textarea on desktop so the user can type their next
        // message without re-clicking. On mobile, refocusing pops the soft
        // keyboard back up over the freshly streamed response, which is
        // jarring while the user is still reading it — so skip it there.
        if (!isMobile) {
          scheduleTextareaFocus()
        }
        setRollbackData(null, targetThreadId)

        // Refetch user to update balance display after token spend
        if (!user.isLoading) {
          user.refetch()
        }
        // Invalidate conversation count so frontend stays in sync
        dispatchMemoryUpdated({ action: "created" })
      } catch (error) {
        if (cancelledAgentIds.has(targetAgentId)) {
          setAgentLocalStreamActive(targetAgentId, false)
          setThreadWaitingForResponse(targetAgentId, false)
          return
        }

        if (isModerationBlockedError(error)) {
          const moderationPayload =
            error instanceof Error && "payload" in error
              ? (error as { payload?: unknown }).payload
              : error
          const blockedCategories =
            getModerationBlockedCategories(moderationPayload)
          const blockedPairID = getModerationBlockedPairID(moderationPayload)
          track("moderation_blocked", {
            context: "send_message",
            platform: getPlatformInfo().isAndroid
              ? isNativePlatform()
                ? "android"
                : "android_web"
              : "other",
            categories: blockedCategories.join(","),
          })
          toast.error(ANDROID_EXPLICIT_CONTENT_BLOCKED_TOAST)
          if (blockedPairID) {
            rollbackOptimisticMessage(targetThreadId)
            setRollbackData(null, targetThreadId)
            dispatchMemoryUpdated({ action: "created" })
            void refetchConversationHistory()
          } else {
            restoreInputAfterError()
          }
          setAgentLocalStreamActive(targetAgentId, false)
          setThreadWaitingForResponse(targetAgentId, false)
          if (!user.isLoading) {
            user.refetch()
          }
        } else if (isPaymentRequiredError(error)) {
          track("payment_required", { context: "send_message" })
          toast.error("Add an OpenRouter key to continue", {
            action: {
              label: "API Keys",
              onClick: openUsageTab,
            },
            duration: 10_000,
          })
          setPaymentError(true)
          restoreInputAfterError()
          setAgentLocalStreamActive(targetAgentId, false)
          setThreadWaitingForResponse(targetAgentId, false)
          if (!user.isLoading) {
            user.refetch()
          }
        } else if (
          error instanceof Error &&
          (error.message === "Request cancelled" ||
            error.message.includes("context canceled"))
        ) {
          // Cancellation is handled by handleStopGeneration, don't reset state here
        } else {
          console.error("❌ [SendMessage] Error in prompt:", error)

          // Provide a more specific error message to the user
          let errorMessage = "An error occurred while sending your message."

          if (error instanceof Error) {
            const status = getErrorStatus(error)

            // Check if it's a file upload error (thrown from uploadFiles)
            if (error instanceof UploadFailureError) {
              errorMessage = error.message
            } else if (error.message.includes("already been uploaded")) {
              errorMessage = error.message
            } else if (error.message.includes("File size exceeds")) {
              errorMessage = error.message
            } else if (
              status === 413 ||
              (status === 400 &&
                error.message.toLowerCase().includes("file size exceeds"))
            ) {
              errorMessage = "Files are too large to upload."
            } else if (status === 402) {
              errorMessage = "Add an OpenRouter key to continue."
            } else if (status === 429) {
              errorMessage = "Too many requests. Please try again later."
            } else if (status === 208) {
              errorMessage = "Ditto is already processing a request."
            } else if (status !== undefined || hasErrorStatus(error, 451)) {
              // For generic HTTP errors, try to give some context
              errorMessage = `Network error: ${error.message}`
            } else if (error.message.includes("Failed to fetch")) {
              errorMessage =
                "Network connection lost. Please check your internet."
            } else {
              // Fallback for other errors, but include the message
              errorMessage = `Error: ${error.message}`
            }
          }

          toast.error(errorMessage)

          // Rollback optimistic message and restore the user's input
          restoreInputAfterError()
          setAgentLocalStreamActive(targetAgentId, false)
          setThreadWaitingForResponse(targetAgentId, false)
          if (!user.isLoading) {
            user.refetch()
          }
        }
      }
    } finally {
      for (const agentId of reservedSubmitAgentIds) {
        submitInFlightAgentIds.delete(agentId)
      }
      cancelledAgentIds.delete(targetAgentId)
    }
  }

  // Cleanup blob URLs when component unmounts
  onCleanup(() => {
    blobUrlsRef.forEach((url) => {
      URL.revokeObjectURL(url)
    })
    blobUrlsRef.clear()
  })

  // Manage blob URLs for File objects
  const imageUrls = createMemo(() => {
    // Revoke URLs for files that are no longer in the images array
    const currentFiles = new Set(
      images().filter((img): img is File => img instanceof File)
    )
    blobUrlsRef.forEach((url, file) => {
      if (!currentFiles.has(file)) {
        URL.revokeObjectURL(url)
        blobUrlsRef.delete(file)
      }
    })

    // Create URLs for new File objects
    return images().map((img) => {
      if (typeof img === "string") {
        // Base64 data URL from camera capture - return as-is
        return img
      }
      // Type guard: ensure img is a File or Blob
      const file = img as File | Blob
      if (!(file instanceof File) && !(file instanceof Blob)) {
        console.warn("Unexpected image type:", typeof img, img)
        return ""
      }
      // Check if we already have a URL for this file
      if (blobUrlsRef.has(file as File)) {
        return blobUrlsRef.get(file as File)!
      }
      // Create new URL and store it
      const url = URL.createObjectURL(file)
      blobUrlsRef.set(file as File, url)
      return url
    })
  })

  // Register image capture handler with parent
  createEffect(() => {
    const handleImageCapture = (imageDataURL: string) => {
      if (rejectUnsupportedImageInput()) return
      setImages((prev) => {
        // Check if this image is already in the array to prevent duplicates
        const isAlreadyAdded = prev.some(
          (img) => typeof img === "string" && img === imageDataURL
        )
        if (isAlreadyAdded) {
          return prev
        }
        // Append the new captured image to existing attachments
        return [...prev, imageDataURL]
      })
    }
    // Register handler - safe to call synchronously since it sets a ref, not state
    props.onImageCapture(handleImageCapture)
    // Cleanup: unregister handler when component unmounts
    return () => {
      props.onImageCapture(() => {})
    }
  })

  createEffect(() => {
    registerSubmitCallback(() => handleSubmit())
  })

  const handleImageUpload = (
    event: Event & { currentTarget: HTMLInputElement }
  ) => {
    if (rejectUnsupportedImageInput()) {
      event.currentTarget.value = ""
      return
    }
    const files = event.currentTarget.files
    if (!files || files.length === 0) return

    // Validate file sizes before adding
    const validFiles = Array.from(files).filter(validateFileSizeCallback)
    if (validFiles.length > 0) {
      track("compose", { action: "attach", context: "image" })
      setImages((prev) => [...prev, ...validFiles])
    }
  }

  const handleDocumentUpload = (
    event: Event & { currentTarget: HTMLInputElement }
  ) => {
    const files = event.currentTarget.files
    if (!files || files.length === 0) return

    // Validate file sizes before adding
    const validFiles = Array.from(files).filter(validateFileSizeCallback)
    if (validFiles.length > 0) {
      track("compose", { action: "attach", context: "document" })
      setDocuments((prev) => [...prev, ...validFiles])
    }
  }

  const handleAudioUpload = (
    event: Event & { currentTarget: HTMLInputElement }
  ) => {
    if (rejectUnsupportedAudioInput()) {
      event.currentTarget.value = ""
      return
    }
    const files = event.currentTarget.files
    if (!files || files.length === 0) return

    // Validate file sizes before adding
    const validFiles = Array.from(files).filter(validateFileSizeCallback)
    if (validFiles.length > 0) {
      track("compose", { action: "attach", context: "audio" })
      setAudios((prev) => [...prev, ...validFiles])
    }
  }

  // Helper to reset file input value (enables re-attaching the same file)
  const resetFileInput = (inputId: string) => {
    const input = document.getElementById(inputId) as HTMLInputElement
    if (input) input.value = ""
  }

  const handleClearImage = (idx: number) => {
    setImages((prev) => {
      const removed = prev[idx]
      // Revoke blob URL if it's a File object
      if (removed instanceof File && blobUrlsRef.has(removed)) {
        const url = blobUrlsRef.get(removed)!
        URL.revokeObjectURL(url)
        blobUrlsRef.delete(removed)
      }
      return prev.filter((_, i) => i !== idx)
    })
    // Reset input to allow re-attaching the same file
    resetFileInput("image-upload")
  }

  const handleKeyDown = (e: KeyboardEvent) => {
    // Intercept keys when @ mention popover is active
    if (mentionActive() && mentionFiltered().length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault()
        setMentionIndex((i) => Math.min(i + 1, mentionFiltered().length - 1))
        return
      }
      if (e.key === "ArrowUp") {
        e.preventDefault()
        setMentionIndex((i) => Math.max(i - 1, 0))
        return
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault()
        const repo = mentionFiltered()[mentionIndex()]
        if (repo) handleMentionSelect(repo)
        return
      }
      if (e.key === "Escape") {
        e.preventDefault()
        setMentionActive(false)
        return
      }
    }

    if (isMobile && !isTablet) {
      if (e.key === "Enter") {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault()
          handleSubmit()
        } else {
          e.preventDefault()
          appendToMessage("\n")
        }
      }
    } else {
      if (
        e.key === "ArrowUp" &&
        e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        e.preventDefault()
        track("compose", { action: "view", entry: "keyboard_shortcut" })
        openComposeModal()
        return
      }

      if (e.key === "Enter") {
        const wantsNewLine = enterKeyBehavior() === "newline"

        if (wantsNewLine && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          handleSubmit()
        } else if (!wantsNewLine && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          appendToMessage("\n")
        } else if (e.shiftKey) {
          // Allow shift+enter for newlines
        } else if (wantsNewLine) {
          // Allow plain Enter for newlines when newline mode is enabled
        } else {
          e.preventDefault()
          handleSubmit()
        }
      }
    }
  }

  const handleTextareaChange = (
    e: Event & { currentTarget: HTMLTextAreaElement }
  ) => {
    const val = e.currentTarget.value
    setMessage(val)

    // Detect @ mention
    const cursorPos = e.currentTarget.selectionStart ?? val.length
    const textBeforeCursor = val.slice(0, cursorPos)
    const lastAtIndex = textBeforeCursor.lastIndexOf("@")
    if (lastAtIndex >= 0) {
      const charBefore =
        lastAtIndex > 0 ? textBeforeCursor[lastAtIndex - 1] : " "
      if (charBefore === " " || charBefore === "\n" || lastAtIndex === 0) {
        const query = textBeforeCursor.slice(lastAtIndex + 1)
        if (!query.includes(" ") && !query.includes("\n")) {
          setMentionActive(true)
          setMentionQuery(query)
          setMentionStartPos(lastAtIndex)
          setMentionIndex(0)
          return
        }
      }
    }
    setMentionActive(false)
  }

  const handlePaste = (event: ClipboardEvent) => {
    const items = event.clipboardData?.items
    if (items) {
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.indexOf("image") === -1) continue
        const blob = items[i].getAsFile()
        if (blob) {
          event.preventDefault()
          if (rejectUnsupportedImageInput()) return
          // Create a File object with a default name for validation
          const file = new File([blob], "pasted-image.png", {
            type: blob.type,
          })
          if (validateFileSizeCallback(file)) {
            setImages((prev) => [...prev, file])
          }
          return
        }
      }
    }

    if (isUploading() || isActiveAgentWaiting()) return
    const pastedText = event.clipboardData?.getData("text/plain") ?? ""
    if (!pastedText.trim()) return
    const nextLength = nextTextareaValueLength(
      message(),
      pastedText,
      event.target
    )
    if (
      pastedText.length < LONG_TEXT_PASTE_MARKDOWN_THRESHOLD_CHARS &&
      nextLength < LONG_TEXT_PASTE_MARKDOWN_THRESHOLD_CHARS
    ) {
      return
    }

    event.preventDefault()
    const file = new File([pastedText], formatMarkdownPasteFilename(), {
      type: "text/markdown",
      lastModified: Date.now(),
    })
    if (!validateFileSizeCallback(file)) return

    track("compose", { action: "attach", context: "markdown_paste" })
    setDocuments((prev) => [...prev, file])
    toast.success(`Attached ${file.name} as Markdown`)
  }

  const isFileDragEvent = (event: DragEvent) =>
    Array.from(event.dataTransfer?.types ?? []).includes("Files")

  const showFileDropTarget = (event: DragEvent) => {
    if (!isFileDragEvent(event)) return
    event.preventDefault()
    event.stopPropagation()
    if (!isUploading() && !isActiveAgentWaiting()) {
      setIsDragOver(true)
    }
  }

  const handleDragEnter = (event: DragEvent) => {
    showFileDropTarget(event)
  }

  const handleDragOver = (event: DragEvent) => {
    if (!isFileDragEvent(event)) return
    event.preventDefault()
    event.stopPropagation()
    if (!isUploading() && !isActiveAgentWaiting()) {
      setIsDragOver(true)
    }
  }

  const handleDragLeave = (event: DragEvent) => {
    if (!isFileDragEvent(event)) return
    event.preventDefault()
    event.stopPropagation()
    const nextTarget = event.relatedTarget
    if (nextTarget instanceof Node && event.currentTarget instanceof Node) {
      if (event.currentTarget.contains(nextTarget)) return
    }
    setIsDragOver(false)
  }

  const handleDrop = (event: DragEvent) => {
    if (!isFileDragEvent(event)) return
    event.preventDefault()
    event.stopPropagation()
    setIsDragOver(false)

    if (isUploading() || isActiveAgentWaiting()) {
      toast.error("Please wait for the current operation to complete")
      return
    }

    const files = event.dataTransfer?.files
    if (!files || files.length === 0) return

    // Categorize files by type
    const imageFiles: File[] = []
    const documentFiles: File[] = []
    const audioFiles: File[] = []
    const unsupportedFiles: File[] = []
    let unsupportedImageCount = 0
    let unsupportedAudioCount = 0

    Array.from(files).forEach((file) => {
      if (!validateFileSizeCallback(file)) {
        return // Skip files that are too large
      }

      if (isImageFile(file)) {
        if (supportsImageInput()) {
          imageFiles.push(file)
        } else {
          unsupportedImageCount += 1
        }
      } else if (isPDFFile(file) || isMarkdownFile(file)) {
        documentFiles.push(file)
      } else if (isAudioFile(file)) {
        if (supportsAudioInput()) {
          audioFiles.push(file)
        } else {
          unsupportedAudioCount += 1
        }
      } else {
        unsupportedFiles.push(file)
      }
    })

    // Add valid files to their respective lists
    if (imageFiles.length > 0) {
      track("compose", { action: "attach", context: "image_drop" })
      setImages((prev) => [...prev, ...imageFiles])
    }
    if (documentFiles.length > 0) {
      track("compose", { action: "attach", context: "document_drop" })
      setDocuments((prev) => [...prev, ...documentFiles])
    }
    if (audioFiles.length > 0) {
      track("compose", { action: "attach", context: "audio_drop" })
      setAudios((prev) => [...prev, ...audioFiles])
    }

    if (unsupportedImageCount > 0) {
      toast.error(`${currentModelLabel()} does not support image input`)
    }
    if (unsupportedAudioCount > 0) {
      toast.error(`${currentModelLabel()} does not support audio input`)
    }

    // Show toast for unsupported files
    if (unsupportedFiles.length > 0) {
      toast.error(
        `${unsupportedFiles.length} file(s) not supported. Supported types: images, PDFs, Markdown files, and audio files.`
      )
    }
  }

  const handleGalleryClick = () => {
    if (isSimulator) return gate()
    if (rejectUnsupportedImageInput()) return
    document.getElementById("image-upload")?.click()
  }

  const handleDocumentClick = () => {
    if (isSimulator) return gate()
    document.getElementById("pdf-upload")?.click()
  }

  const handleAudioClick = () => {
    if (isSimulator) return gate()
    if (rejectUnsupportedAudioInput()) return
    document.getElementById("audio-upload")?.click()
  }

  const handleVoiceAttachAudio = (audioFile: File) => {
    setIsVoiceRecording(false)
    if (rejectUnsupportedAudioInput()) return
    if (!validateFileSizeCallback(audioFile)) return
    track("compose", { action: "attach", context: "voice_recording" })
    setAudios((prev) => [...prev, audioFile])
    toast.success("Voice recording added")
  }

  const handleVoiceTranscribe = (text: string) => {
    setIsVoiceRecording(false)
    track("compose", { action: "transcribe", context: "voice_recording" })
    appendToMessage(text)
  }

  const handleImagePreviewClick = (imageUrl: string) => {
    setMediaUrl(imageUrl)
    track("media", { action: "view", context: "image" })
    modal.createOpenHandler(ModalId.imageViewer)()
  }

  const createImageClearHandler = (idx: number) => (e: MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    handleClearImage(idx)
  }

  const handleSendPointerDown = (event: PointerEvent) => {
    event.preventDefault()
    vibrateLight()
  }

  // Memoize expensive class computation
  const textareaClass = createMemo(() =>
    cn(
      "resize-none w-full px-3 py-2.5 pr-12 rounded-lg transition-all", // Added pr-12 for button space
      "min-h-[64px] max-h-[200px]", // grow from ~4 lines up to 200px
      "overflow-y-auto", // Always allow scrolling - simpler than toggling
      "focus-visible:ring-1 focus-visible:ring-primary"
    )
  )

  // Auto-resize when message changes (debounced)
  useAutoResizeTextarea(() => textAreaRef, {
    value: message(),
    maxHeight: 200,
    debounceMs: 100,
  })

  const shouldAutoFocusTextarea = () => !isMobile || isPWA || isNativeApp
  const shouldUseMobileAutofocus = () =>
    (isMobile || isTablet) && (isPWA || isNativeApp)

  const scrollTextareaIntoView = () => {
    if (!textAreaRef) return
    if (typeof textAreaRef.scrollIntoView !== "function") return
    textAreaRef.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "auto",
    })
  }

  const isEditableElement = (element: Element | null) => {
    if (!(element instanceof HTMLElement)) return false
    if (element.isContentEditable) return true
    if (element instanceof HTMLTextAreaElement) return true
    if (element instanceof HTMLSelectElement) return true
    if (!(element instanceof HTMLInputElement)) return false
    if (element.disabled || element.readOnly) return false

    const type = element.type.toLowerCase()
    return (
      !type ||
      [
        "date",
        "datetime-local",
        "email",
        "month",
        "number",
        "password",
        "search",
        "tel",
        "text",
        "time",
        "url",
        "week",
      ].includes(type)
    )
  }

  const focusTextarea = () => {
    if (
      !shouldAutoFocusTextarea() ||
      !textAreaRef ||
      isUploading() ||
      showSalesPitch()
    )
      return
    if (document.visibilityState === "hidden") return
    const activeElement = document.activeElement
    if (activeElement && activeElement !== textAreaRef) {
      if (isEditableElement(activeElement)) {
        clearPendingFocusTimeouts()
        return
      }
    }
    textAreaRef.focus({ preventScroll: true })
    requestAnimationFrame(scrollTextareaIntoView)
  }

  const clearPendingFocusTimeouts = () => {
    for (const timeoutId of pendingFocusTimeouts) {
      window.clearTimeout(timeoutId)
    }
    pendingFocusTimeouts.clear()
  }

  const scheduleTextareaFocus = () => {
    if (!shouldAutoFocusTextarea() || !textAreaRef) return

    requestAnimationFrame(focusTextarea)
    for (const delay of [0, 120, 320]) {
      const timeoutId = window.setTimeout(() => {
        pendingFocusTimeouts.delete(timeoutId)
        focusTextarea()
      }, delay)
      pendingFocusTimeouts.add(timeoutId)
    }
  }

  const scheduleTextareaFocusForMobileKeyboard = () => {
    scheduleTextareaFocus()
    for (const delay of [650, 1000]) {
      const timeoutId = window.setTimeout(() => {
        pendingFocusTimeouts.delete(timeoutId)
        focusTextarea()
      }, delay)
      pendingFocusTimeouts.add(timeoutId)
    }
  }

  // On mobile, dismiss the soft keyboard so the streaming response has room
  // to breathe. Desktop keeps focus on the textarea so the user can type their
  // next message without re-clicking.
  const blurTextareaOnMobile = () => {
    if (!isMobile || !textAreaRef) return
    textAreaRef.blur()
  }

  // Auto-focus textarea on desktop and installed mobile PWAs for mount,
  // reload, BFCache restore, and tab/app foregrounding.
  onMount(() => {
    if (!shouldAutoFocusTextarea() || !textAreaRef) return

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        scheduleTextareaFocusForMobileKeyboard()
      }
    }

    registerReturnFocusCallback(() => {
      scheduleTextareaFocusForMobileKeyboard()
    })

    scheduleTextareaFocusForMobileKeyboard()
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("focus", scheduleTextareaFocusForMobileKeyboard)
    window.addEventListener("pageshow", scheduleTextareaFocusForMobileKeyboard)

    onCleanup(() => {
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener(
        "focus",
        scheduleTextareaFocusForMobileKeyboard
      )
      window.removeEventListener(
        "pageshow",
        scheduleTextareaFocusForMobileKeyboard
      )
      clearPendingFocusTimeouts()
    })
  })

  createEffect(
    on(
      () => activeThreadId(),
      (_id, prevId) => {
        if (prevId === undefined || _id === prevId) return
        scheduleTextareaFocusForMobileKeyboard()
      },
      { defer: true }
    )
  )

  onMount(() => {
    const viewport = window.visualViewport
    if (!viewport) return

    const handleViewportChange = () => {
      if (isTextareaFocused()) {
        requestAnimationFrame(scrollTextareaIntoView)
      }
    }

    viewport.addEventListener("resize", handleViewportChange)
    viewport.addEventListener("scroll", handleViewportChange)

    onCleanup(() => {
      viewport.removeEventListener("resize", handleViewportChange)
      viewport.removeEventListener("scroll", handleViewportChange)
    })
  })

  onCleanup(() => {
    clearPendingFocusTimeouts()
  })

  onMount(() => {
    window.addEventListener("dragenter", handleDragEnter)
    window.addEventListener("dragover", handleDragOver)
    window.addEventListener("dragleave", handleDragLeave)
    window.addEventListener("drop", handleDrop)

    onCleanup(() => {
      window.removeEventListener("dragenter", handleDragEnter)
      window.removeEventListener("dragover", handleDragOver)
      window.removeEventListener("dragleave", handleDragLeave)
      window.removeEventListener("drop", handleDrop)
    })
  })

  const vibrateLight = () => triggerHaptic(HapticPattern.Light)

  return (
    <div
      class="relative w-full z-200 border-t border-border"
      style={{
        background: "var(--footer-background)",
      }}
      onPaste={handlePaste}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Inner wrapper with safe area padding - gradient extends behind this */}
      <div
        style={{
          "padding-bottom":
            isPWA || isIOS
              ? `${safeAreaBottom}px`
              : "env(safe-area-inset-bottom)",
        }}
      >
        {/* Audio controls - attached above SendMessage form */}
        <Show when={showAudioControls()}>
          <AudioControlsOverlay />
        </Show>

        <div class="px-3 py-2 relative w-full">
          <Show when={isDragOver()}>
            <div class="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-primary/10">
              <div class="flex flex-col items-center gap-2 text-primary">
                <Paperclip class="h-8 w-8" />
                <span class="text-sm font-medium">Drop files to upload</span>
              </div>
            </div>
          </Show>
          <Show
            when={!showSalesPitch()}
            fallback={
              <Card class="w-full border-none shadow-none bg-transparent">
                <CardHeader class="p-3 pb-1">
                  <CardTitle class="text-base font-semibold">
                    You're out of tokens
                  </CardTitle>
                </CardHeader>
                <CardContent class="p-3 pt-1 pb-2 text-sm">
                  Keep using{" "}
                  <Badge variant="outline" class="font-medium ml-1">
                    {preferences.preferences?.mainModel || ""}
                  </Badge>{" "}
                  with one of the options below.
                </CardContent>
                <CardFooter class="flex-col items-stretch gap-2 p-3 pt-0">
                  <Show when={showUpgradeCta()}>
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      class="w-full justify-start"
                      onClick={handleUpgradeSubscription}
                    >
                      <Sparkles class="mr-2 h-4 w-4" />
                      Upgrade subscription
                    </Button>
                  </Show>
                  <Button
                    type="button"
                    variant={showUpgradeCta() ? "outline" : "default"}
                    size="sm"
                    class="w-full justify-start"
                    onClick={handleBuyTokens}
                  >
                    <Coins class="mr-2 h-4 w-4" />
                    Buy tokens
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    class="w-full justify-start"
                    onClick={handleAddApiKey}
                  >
                    <KeyRound class="mr-2 h-4 w-4" />
                    Add your own API key
                  </Button>
                </CardFooter>
              </Card>
            }
          >
            <>
              {/* Upload progress bar */}
              <Show when={uploadProgress()}>
                {(progress) => (
                  <div class="mb-2 px-1" role="status" aria-live="polite">
                    <div class="flex items-center justify-between gap-2 text-xs text-muted-foreground mb-1">
                      <div class="flex items-center gap-2 min-w-0">
                        <Loader2
                          class="h-3 w-3 animate-spin shrink-0"
                          aria-hidden="true"
                        />
                        <span class="truncate">
                          Uploading {progress().current} of {progress().total}{" "}
                          file
                          {progress().total > 1 ? "s" : ""}
                          {progress().currentFile &&
                            ` — ${progress().currentFile}`}
                        </span>
                      </div>
                      <Show when={progress().totalBytes > 0}>
                        <span class="shrink-0 tabular-nums">
                          {formatBytes(progress().totalBytes)}
                        </span>
                      </Show>
                    </div>
                    <div class="h-1 w-full bg-muted rounded-full overflow-hidden">
                      <div
                        class="h-full bg-primary transition-all duration-300 ease-out"
                        style={{
                          width: `${Math.round((progress().current / progress().total) * 100)}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </Show>

              <Show
                when={
                  activeAgentQueueCount() > 0 ||
                  activeAgentQueuedMessages().length > 0
                }
              >
                <div class="mb-2 rounded-md border border-border bg-card/80 px-3 py-2 shadow-sm">
                  <div class="mb-2 flex items-center justify-between gap-2">
                    <span class="text-xs font-medium text-muted-foreground">
                      {activeAgentQueueCount() ||
                        activeAgentQueuedMessages().length}{" "}
                      queued for this agent
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      class="h-7 px-2 text-xs"
                      onClick={() => {
                        void sendAgentChatSocketCommand((socket) =>
                          subscribeAgentChat(socket, activeAgentId())
                        ).catch(() => toast.error("Queue refresh unavailable"))
                      }}
                    >
                      Refresh
                    </Button>
                  </div>
                  <Show
                    when={activeAgentQueuedMessages().length > 0}
                    fallback={
                      <div class="rounded border border-border/70 bg-background/70 px-2 py-1.5 text-sm text-muted-foreground">
                        Loading queue
                      </div>
                    }
                  >
                    <div class="flex max-h-36 flex-col gap-1 overflow-y-auto">
                      <For each={activeAgentQueuedMessages()}>
                        {(queuedMessage) => (
                          <div class="flex items-start gap-2 rounded border border-border/70 bg-background/70 px-2 py-1.5">
                            <Show
                              when={
                                editingQueueMessageID() === queuedMessage.id &&
                                queuedMessage.status === "queued"
                              }
                              fallback={
                                <>
                                  <div class="min-w-0 flex-1">
                                    <div class="line-clamp-2 text-sm">
                                      {queuedMessage.content}
                                    </div>
                                    <div class="text-[11px] text-muted-foreground">
                                      {queuedMessage.status}
                                    </div>
                                  </div>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    class="h-7 w-7"
                                    disabled={queuedMessage.status !== "queued"}
                                    onClick={() =>
                                      startEditQueuedMessage(
                                        queuedMessage.id,
                                        queuedMessage.content
                                      )
                                    }
                                    aria-label="Edit queued message"
                                  >
                                    <Pencil class="h-3.5 w-3.5" />
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    class="h-7 w-7 text-destructive hover:text-destructive"
                                    disabled={queuedMessage.status !== "queued"}
                                    onClick={() =>
                                      cancelQueuedMessage(queuedMessage.id)
                                    }
                                    aria-label="Cancel queued message"
                                  >
                                    <Trash2 class="h-3.5 w-3.5" />
                                  </Button>
                                </>
                              }
                            >
                              <input
                                class="min-w-0 flex-1 rounded border border-border bg-background px-2 py-1 text-sm outline-none focus:ring-2 focus:ring-primary/40"
                                value={editingQueueMessageText()}
                                onInput={(event) =>
                                  setEditingQueueMessageText(
                                    event.currentTarget.value
                                  )
                                }
                                onKeyDown={(event) => {
                                  if (event.key === "Enter") {
                                    event.preventDefault()
                                    saveQueuedMessageEdit(queuedMessage.id)
                                  }
                                  if (event.key === "Escape") {
                                    setEditingQueueMessageID("")
                                    setEditingQueueMessageText("")
                                  }
                                }}
                              />
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                class="h-7 px-2"
                                onClick={() =>
                                  saveQueuedMessageEdit(queuedMessage.id)
                                }
                              >
                                Save
                              </Button>
                            </Show>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>
              </Show>

              <div class="relative w-full mb-2">
                <RepoMentionPopover
                  query={mentionQuery()}
                  repos={mentionRepos()}
                  isLoading={githubRepos.isLoading}
                  visible={mentionActive()}
                  selectedIndex={mentionIndex()}
                  onSelect={handleMentionSelect}
                  onDismiss={() => setMentionActive(false)}
                />
                <Textarea
                  ref={textAreaRef}
                  autofocus={shouldUseMobileAutofocus()}
                  onKeyDown={handleKeyDown}
                  value={message()}
                  onInput={handleTextareaChange}
                  onFocus={() => {
                    setIsTextareaFocused(true)
                    requestAnimationFrame(scrollTextareaIntoView)
                  }}
                  onBlur={() => setIsTextareaFocused(false)}
                  placeholder={
                    isActiveAgentWaiting()
                      ? message().trim().length > 0
                        ? "Queue a follow-up..."
                        : activeAgentQueueCount() > 0
                          ? `${activeAgentQueueCount()} queued for this agent`
                          : "Ditto is typing..."
                      : "Message Ditto"
                  }
                  disabled={isUploading()}
                  class={textareaClass()}
                  style={{
                    "background-color":
                      effectiveTheme() === "light" ? "var(--card)" : undefined,
                    opacity: isUploading()
                      ? 0.6
                      : isActiveAgentWaiting()
                        ? 0.85
                        : 1,
                    cursor: isUploading() ? "not-allowed" : "text",
                  }}
                />
              </div>

              <Show
                when={!isVoiceRecording()}
                fallback={
                  <InlineVoiceRecorder
                    onAttachAudio={handleVoiceAttachAudio}
                    onTranscribe={handleVoiceTranscribe}
                    onCancel={() => setIsVoiceRecording(false)}
                  />
                }
              >
                <div
                  data-testid="composer-action-row"
                  class="flex items-center justify-between gap-2 w-full relative"
                >
                  <div
                    data-testid="composer-leading-actions"
                    class="flex min-w-0 flex-1 items-center gap-1.5"
                  >
                    {/* Dedicated camera button on mobile */}
                    <Show when={isMobile && hasCamera()}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => {
                              if (isSimulator) return gate()
                              if (rejectUnsupportedImageInput()) return
                              track("media", {
                                action: "view",
                                context: "camera",
                              })
                              props.onCameraOpen()
                            }}
                            disabled={!!imageInputDisabledReason()}
                            aria-label="Open camera"
                            class="h-10 w-10 rounded-full bg-card ring-1 ring-border shadow-sm shadow-paper hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                            onPointerDown={vibrateLight}
                          >
                            <Camera class="h-5 w-5" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>
                          {imageInputDisabledReason() || "Camera"}
                        </TooltipContent>
                      </Tooltip>
                    </Show>

                    {/* Media dropdown menu */}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={isUploading()}
                          aria-label="Add media"
                          class="h-10 w-10 rounded-full bg-card ring-1 ring-border shadow-sm shadow-paper hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                          onPointerDown={vibrateLight}
                        >
                          <Paperclip class="h-5 w-5" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start">
                        {/* Camera stays in dropdown on desktop only */}
                        <Show when={!isMobile && hasCamera()}>
                          <DropdownMenuItem
                            onClick={() => {
                              if (isSimulator) return gate()
                              if (rejectUnsupportedImageInput()) return
                              track("media", {
                                action: "view",
                                context: "camera",
                              })
                              props.onCameraOpen()
                            }}
                            disabled={!!imageInputDisabledReason()}
                            onPointerDown={vibrateLight}
                            class="h-12"
                          >
                            <Camera class="mr-2 h-4 w-4" />
                            <span>Camera</span>
                          </DropdownMenuItem>
                        </Show>
                        <DropdownMenuItem
                          onClick={handleGalleryClick}
                          disabled={!!imageInputDisabledReason()}
                          onPointerDown={vibrateLight}
                          class="h-12"
                        >
                          <Image class="mr-2 h-4 w-4" />
                          <span>Photo</span>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={handleDocumentClick}
                          onPointerDown={vibrateLight}
                          class="h-12"
                        >
                          <FileText class="mr-2 h-4 w-4" />
                          <span>Document</span>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={handleAudioClick}
                          disabled={!!audioInputDisabledReason()}
                          onPointerDown={vibrateLight}
                          class="h-12"
                        >
                          <AudioLines class="mr-2 h-4 w-4" />
                          <span>Audio</span>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>

                    {/* Model switch button */}
                    <div
                      data-testid="model-button-slot"
                      class={cn(
                        "min-w-0",
                        shouldAdaptPhoneModelButton()
                          ? "flex-[0_1_auto]"
                          : isPhoneComposer()
                            ? "flex-1"
                            : "flex-none"
                      )}
                      style={{ "max-width": modelButtonMaxWidth() }}
                    >
                      <Tooltip>
                        <TooltipTrigger
                          as="div"
                          class={cn(
                            "block max-w-full",
                            shouldAdaptPhoneModelButton() ? "w-auto" : "w-full"
                          )}
                        >
                          <Button
                            variant="ghost"
                            onClick={(event) => {
                              track("settings", {
                                action: "view",
                                context: "model",
                                entry: "inline",
                              })
                              setModelSwitchReturnFocusTo(event.currentTarget)
                              setIsModelSwitchOpen(true)
                            }}
                            disabled={isUploading()}
                            aria-label={currentModelAriaLabel()}
                            class={cn(
                              "h-10 min-w-0 justify-start gap-2 overflow-hidden rounded-full bg-card ring-1 ring-border shadow-sm shadow-paper hover:scale-105 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100",
                              shouldAdaptPhoneModelButton()
                                ? "w-auto max-w-full px-2.5"
                                : "w-full px-3",
                              currentModelButtonState() === "loading" &&
                                "text-muted-foreground",
                              currentModelButtonState() === "error" &&
                                "text-destructive ring-destructive/40 hover:ring-destructive/70"
                            )}
                            onPointerDown={vibrateLight}
                          >
                            <Switch>
                              <Match
                                when={currentModelButtonState() === "loading"}
                              >
                                <Loader2
                                  class="h-5 w-5 shrink-0 animate-spin"
                                  aria-hidden="true"
                                />
                              </Match>
                              <Match
                                when={currentModelButtonState() === "error"}
                              >
                                <AlertTriangle
                                  class="h-5 w-5 shrink-0"
                                  aria-hidden="true"
                                />
                              </Match>
                              <Match
                                when={currentModelButtonState() === "ready"}
                              >
                                {getModelIcon(
                                  currentModelLabel(),
                                  currentModelDetails()?.provider as
                                    | Vendor
                                    | undefined,
                                  "h-5 w-5 shrink-0"
                                ) ?? <Bot class="h-5 w-5 shrink-0" />}
                              </Match>
                            </Switch>
                            <span class="min-w-0 truncate">
                              {currentModelLabel()}
                            </span>
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>
                          {isUploading()
                            ? "Uploading files..."
                            : currentModelTooltip()}
                        </TooltipContent>
                      </Tooltip>
                    </div>
                  </div>

                  <div
                    data-testid="composer-trailing-actions"
                    class="flex shrink-0 items-center justify-end gap-1.5"
                  >
                    {/* Live mode button */}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => {
                            if (isSimulator) return gate()
                            liveMode.startLiveMode()
                          }}
                          disabled={isUploading() || isActiveAgentWaiting()}
                          aria-label="Live mode"
                          class="h-10 w-10 rounded-full bg-card ring-1 ring-border shadow-sm shadow-paper hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                          onPointerDown={vibrateLight}
                        >
                          <AudioLines class="h-5 w-5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        {isUploading()
                          ? "Uploading files..."
                          : isActiveAgentWaiting()
                            ? "Waiting for response..."
                            : "Live mode"}
                      </TooltipContent>
                    </Tooltip>

                    {/* Voice input button */}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => {
                            if (isSimulator) return gate()
                            track("media", {
                              action: "view",
                              context: "voice",
                            })
                            setIsVoiceRecording(true)
                          }}
                          disabled={isUploading()}
                          aria-label="Voice input"
                          class="h-10 w-10 rounded-full bg-card ring-1 ring-border shadow-sm shadow-paper hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                          onPointerDown={vibrateLight}
                        >
                          <Mic class="h-5 w-5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        {isUploading() ? "Uploading files..." : "Voice input"}
                      </TooltipContent>
                    </Tooltip>

                    {/* Send/Stop button */}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Show
                          when={
                            isActiveAgentWaiting() && message().trim() === ""
                          }
                          fallback={
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleSubmit()}
                              disabled={
                                showSalesPitch() ||
                                isUploading() ||
                                isAuthLoading()
                              }
                              aria-label={
                                isAuthLoading()
                                  ? "Signing in..."
                                  : isUploading()
                                    ? "Uploading files..."
                                    : isActiveAgentWaiting()
                                      ? "Queue message"
                                      : "Send message"
                              }
                              class="h-10 w-10 p-0 rounded-full border-none ring-1 ring-border shadow-sm shadow-paper hover:scale-110 hover:ring-primary hover:shadow-md transition-all bg-card hover:bg-card/90 focus:bg-card/90 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                              onPointerDown={handleSendPointerDown}
                            >
                              <SendHorizonal class="h-5 w-5" />
                            </Button>
                          }
                        >
                          <Button
                            variant="destructive"
                            size="icon"
                            onClick={handleStopGeneration}
                            aria-label="Stop generation"
                            class="h-10 w-10 rounded-full ring-2 ring-primary/50 shadow-lg shadow-primary/50"
                            onPointerDown={vibrateLight}
                          >
                            <Square class="h-5 w-5" />
                          </Button>
                        </Show>
                      </TooltipTrigger>
                      <TooltipContent>
                        <Switch fallback={<>Send message</>}>
                          <Match when={showSalesPitch()}>
                            Add an API key to use this model
                          </Match>
                          <Match when={isAuthLoading()}>Signing in...</Match>
                          <Match when={isUploading()}>Uploading files...</Match>
                          <Match
                            when={
                              isActiveAgentWaiting() && message().trim() === ""
                            }
                          >
                            Stop generation
                          </Match>
                          <Match when={isActiveAgentWaiting()}>
                            Queue message
                          </Match>
                        </Switch>
                      </TooltipContent>
                    </Tooltip>
                  </div>
                </div>
              </Show>

              <input
                id="image-upload"
                type="file"
                multiple
                accept="image/*"
                style={{ display: "none" }}
                disabled={!!imageInputDisabledReason()}
                onInput={handleImageUpload}
                aria-label="Upload image"
              />
              <input
                id="pdf-upload"
                type="file"
                multiple
                accept="application/pdf,text/markdown,text/x-markdown,.pdf,.md,.markdown,.mdown"
                style={{ display: "none" }}
                onInput={handleDocumentUpload}
                aria-label="Upload document"
              />
              <input
                id="audio-upload"
                type="file"
                multiple
                accept="audio/wav, audio/x-wav, audio/mp3, audio/mpeg, audio/mpga, audio/mp4, audio/x-m4a, audio/m4a, audio/ogg, audio/flac, audio/aac, audio/x-aac, audio/pcm, audio/webm"
                style={{ display: "none" }}
                disabled={!!audioInputDisabledReason()}
                onInput={handleAudioUpload}
                aria-label="Upload audio"
              />
            </>
          </Show>

          {/* Media previews */}
          <Show
            when={
              images().length > 0 ||
              documents().length > 0 ||
              audios().length > 0
            }
          >
            <div class="absolute bottom-full left-3 mb-3 flex gap-2 flex-wrap max-w-[calc(100vw-2rem)]">
              {/* Image previews */}
              <For each={images()}>
                {(img, idx) => {
                  const imageUrl = () => imageUrls()[idx()]
                  return (
                    <div
                      class="bg-background/85 backdrop-blur-md rounded-md flex items-center shadow-md border border-border overflow-hidden cursor-pointer relative"
                      onClick={() => handleImagePreviewClick(imageUrl())}
                    >
                      <img
                        src={imageUrl()}
                        alt="Preview"
                        class="w-24 h-24 object-cover"
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        type="button"
                        aria-label="Remove image"
                        class="absolute right-0 top-0 h-7 w-7 rounded-full bg-background/50 hover:bg-background/80 text-foreground/80"
                        onClick={createImageClearHandler(idx())}
                      >
                        <X class="h-4 w-4" />
                      </Button>
                    </div>
                  )
                }}
              </For>

              {/* Document previews */}
              <For each={documents()}>
                {(doc, idx) => (
                  <div class="bg-background/85 backdrop-blur-md rounded-md flex items-center justify-center shadow-md border border-border overflow-hidden relative w-12 h-12">
                    <FileText class="w-6 h-6 text-muted-foreground" />
                    <Button
                      variant="ghost"
                      size="icon"
                      type="button"
                      aria-label="Remove document"
                      class="absolute right-0 top-0 h-6 w-6 rounded-full bg-background/50 hover:bg-background/80 text-foreground/80"
                      onClick={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        setDocuments((prev) =>
                          prev.filter((_, i) => i !== idx())
                        )
                        // Reset input to allow re-attaching the same file
                        resetFileInput("pdf-upload")
                      }}
                    >
                      <X class="h-3 w-3" />
                    </Button>
                  </div>
                )}
              </For>

              {/* Audio previews */}
              <For each={audios()}>
                {(audio, idx) => (
                  <div class="bg-background/85 backdrop-blur-md rounded-md flex items-center justify-center shadow-md border border-border overflow-hidden relative w-12 h-12">
                    <AudioLines class="w-6 h-6 text-muted-foreground" />
                    <Button
                      variant="ghost"
                      size="icon"
                      type="button"
                      aria-label="Remove audio"
                      class="absolute right-0 top-0 h-6 w-6 rounded-full bg-background/50 hover:bg-background/80 text-foreground/80"
                      onClick={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        setAudios((prev) => prev.filter((_, i) => i !== idx()))
                        // Reset input to allow re-attaching the same file
                        resetFileInput("audio-upload")
                      }}
                    >
                      <X class="h-3 w-3" />
                    </Button>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </div>
      </div>

      {/* Model switch modal */}
      <Suspense>
        <ModelSwitchModal
          isOpen={isModelSwitchOpen()}
          onClose={() => setIsModelSwitchOpen(false)}
          returnFocusTo={modelSwitchReturnFocusTo()}
        />
      </Suspense>
    </div>
  )
}
