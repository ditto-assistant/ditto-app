import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import {
  AlertTriangle,
  AudioLines,
  Bot,
  Brain,
  Camera,
  Coins,
  CornerDownRight,
  FileText,
  Image,
  KeyRound,
  Layers,
  Loader2,
  Mic,
  Paperclip,
  Pencil,
  PhoneCall,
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
import { AgentArtifactSchema } from "@/api/agentArtifacts"
import { FLAG_DOCX_ARTIFACTS } from "@/api/features"
import {
  type ChatSocketClient,
  type ChatSocketEvent,
  chatSocketRoutesAvailable,
  listChatMessagesREST,
  newClientMessageID,
} from "@/api/chatSocket"
import {
  type ArtifactPresentedEventData,
  cancelPrompt,
  getStreamStatus,
  prompt,
  type PromptV2Content,
} from "@/api/LLM"
import { getSubscriptionTiers } from "@/api/subscriptions"
import { deleteConversation, uploadFile, uploadImage } from "@/api/userContent"
import AudioControlsOverlay from "@/components/AudioControlsOverlay"
import SenderTag, {
  type SenderIdentity,
} from "@/components/chat-message/SenderTag"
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
import { useChatSocket } from "@/contexts/ChatSocketContext"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useLiveMode } from "@/contexts/LiveModeContext"
import { DEFAULT_PREFERENCES } from "@/constants"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { useSelectedKgWritable } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useAuth } from "@/hooks/useAuth"
import { useAudioInputAvailability } from "@/hooks/useAudioInputAvailability"
import { useAutoResizeTextarea } from "@/hooks/useAutoResizeTextarea"
import { useFusionModels } from "@/hooks/useFusionModels"
import { useFeature } from "@/hooks/useFeatures"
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
import { useSenderTagResolver } from "@/hooks/useSenderTagResolver"
import { useUser } from "@/hooks/useUser"
import { agentArtifactKeys } from "@/hooks/useAgentArtifacts"
import { track } from "@/lib/analytics"
import { ANDROID_EXPLICIT_CONTENT_BLOCKED_TOAST } from "@/lib/androidModeration"
import { isArtifactAssistantStreamActive } from "@/lib/artifactAssistantStream"
import {
  activeThreadChatTopicForGraph,
  chatHistoryToQueueState,
  chatQueueKey,
  type ChatQueueState,
  MAIN_SESSION_ID,
  promptStatusComposerIntent,
  promptStatusThreadWaiting,
} from "@/lib/chatSocketBridge"
import { parseDittoLink } from "@/lib/ditto-links"
import { effectivePlanTier } from "@/lib/effective-plan-tier"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { MOBILE_KEYBOARD_DISMISSED_EVENT } from "@/lib/iosKeyboardState"
import { dispatchMemoryUpdated } from "@/lib/memoryEvents"
import { hasActiveModalRoot } from "@/lib/modal-accessibility"
import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
import {
  cn,
  isAudioFile,
  isCsvFile,
  isDocxFile,
  isImageFile,
  isMarkdownFile,
  isPDFFile,
  validateFileSizeCallback,
} from "@/lib/utils"
import {
  DOCX_CONTENT_TYPE,
  validateDocxFileAsync,
  validateDocxFilename,
} from "@/lib/docx"
import { getModelIcon } from "@/lib/vendor-utils"
import { RepoMentionPopover } from "@/components/RepoMentionPopover"
import { useGitHubRepos } from "@/hooks/useGitHub"
import { useSimulatorGate } from "@/simulator/useSimulatorGate"
import type { AudioMimeType } from "@/types/content"
import {
  getErrorMessage,
  getErrorStatus,
  getModerationBlockedCategories,
  getModerationBlockedPairID,
  hasErrorStatus,
  isGeneratedOutputModerationBlock,
  isModerationBlockedError,
  isPaymentRequiredError,
} from "@/types/errors"
import type { Model, Vendor } from "@/types/llm"

declare global {
  interface Window {
    __dittoDesktopInitialComposerAutofocusDone?: boolean
  }
}

/** Format a byte count as a human-readable string (e.g. "1.4 MB"). */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

type UploadedDocument = {
  url: string
  originalFilename: string
  contentType:
    | "application/pdf"
    | "text/markdown"
    | "text/csv"
    | typeof DOCX_CONTENT_TYPE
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

class MessageEditDeletionError extends Error {
  constructor(
    message = "Couldn't update that message. The original is unchanged."
  ) {
    super(message)
    this.name = "MessageEditDeletionError"
  }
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
  const normalizedResponseType =
    responseContentType.trim().toLowerCase().split(";")[0] ?? ""
  if (normalizedResponseType === "text/csv" || isCsvFile(file)) {
    return "text/csv"
  }
  if (isDocxFile(file)) return DOCX_CONTENT_TYPE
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

/** Max time to wait for the server to ack an enqueue before treating it failed. */
const ENQUEUE_ACK_TIMEOUT_MS = 10_000

const MEMORY_RECALL_STORAGE_KEY = "ditto-memory-recall"
const MEMORY_RECALL_ON_MESSAGE = "Automatic memory recall is on"
const MEMORY_RECALL_OFF_MESSAGE =
  "Automatic recall is off — recent chat stays available; ask Ditto to search memory anytime"

function readMemoryRecallPreference(): boolean {
  try {
    return localStorage.getItem(MEMORY_RECALL_STORAGE_KEY) !== "off"
  } catch {
    return true
  }
}

function writeMemoryRecallPreference(enabled: boolean): void {
  try {
    localStorage.setItem(MEMORY_RECALL_STORAGE_KEY, enabled ? "on" : "off")
  } catch {
    // The current page can still honor the preference when storage is blocked.
  }
}

/**
 * Resolve when the server ACKS an enqueue for `clientMessageID` (its `message`
 * echo arrives), reject on a matching `error` frame or after a timeout. The
 * socket's `enqueue` only reports that the frame was written locally — it never
 * reflects a server-side rejection — so the composer waits on this before
 * claiming success. Registered BEFORE the enqueue is sent so a fast echo isn't
 * missed.
 */
function waitForEnqueueAck(
  client: ChatSocketClient,
  clientMessageID: string,
  timeoutMs = ENQUEUE_ACK_TIMEOUT_MS
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false
    let dispose: (() => void) | undefined
    const finish = (run: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      dispose?.()
      run()
    }
    const timer = setTimeout(
      () =>
        finish(() =>
          reject(new Error("Timed out waiting for the server to confirm."))
        ),
      timeoutMs
    )
    dispose = client.onEvent((event) => {
      if (event.clientMessageID !== clientMessageID) return
      if (event.type === "error") {
        finish(() =>
          reject(new Error(event.error || "The server rejected your message."))
        )
        return
      }
      if (event.type === "message") finish(resolve)
    })
  })
}

interface SendMessageProps {
  onCameraOpen: () => void
  onImageCapture: (handler: (imageDataURL: string) => void) => void
}

export default function SendMessage(props: SendMessageProps) {
  const docxEnabled = useFeature(FLAG_DOCX_ARTIFACTS)
  const queryClient = useQueryClient()
  const activeGraph = useActiveGraphState()
  const activeKgID = () => activeGraph().kgID
  const isGraphWritable = useSelectedKgWritable()
  const resolveSenderTag = useSenderTagResolver()
  // images/documents/audios are provided by ComposeContext (not local signals)
  // so a composer remount — e.g. LayoutSelector swapping Mobile/Desktop layouts
  // on a viewport/scroll change — no longer discards pending attachments.
  const [isUploading, setIsUploading] = createSignal(false)
  // Store for upload progress - wrapped in { value: T | null } since stores can't be null at top level
  const [uploadProgressStore, setUploadProgressStore] = createStore<{
    value: UploadProgressState | null
  }>({ value: null })
  const uploadProgress = () => uploadProgressStore.value
  const [isModelSwitchOpen, setIsModelSwitchOpen] = createSignal(false)
  const [memoryRecallEnabled, setMemoryRecallEnabled] = createSignal(
    readMemoryRecallPreference()
  )
  const toggleMemoryRecall = () => {
    const next = !memoryRecallEnabled()
    setMemoryRecallEnabled(next)
    writeMemoryRecallPreference(next)
    toast.info(next ? MEMORY_RECALL_ON_MESSAGE : MEMORY_RECALL_OFF_MESSAGE)
  }
  const [modelSwitchReturnFocusTo, setModelSwitchReturnFocusTo] =
    createSignal<HTMLElement | null>(null)
  const closeModelSwitch = () => {
    setIsModelSwitchOpen(false)
    const target = modelSwitchReturnFocusTo()
    requestAnimationFrame(() => {
      if (target?.isConnected) target.focus({ preventScroll: true })
      setModelSwitchReturnFocusTo(null)
    })
  }
  const [isDragOver, setIsDragOver] = createSignal(false)
  const [isInternalDragActive, setIsInternalDragActive] = createSignal(false)
  const [isVoiceRecording, setIsVoiceRecording] = createSignal(false)
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let textAreaRef!: HTMLTextAreaElement
  let blobUrlsRef: Map<File, string> = new Map()
  let submitInFlight = false
  let submitCancelled = false
  const liveMode = useLiveMode()
  const preferences = useModelPreferences()
  const fusion = useFusionModels()
  const { enterKeyBehavior } = useEnterKeyBehavior()
  // Reactive model name — keep as primitive for proper SolidJS reactivity
  const currentModelName = () => {
    if (preferences.isLoading || preferences.isError) return undefined
    return preferences.preferences?.mainModel
  }
  const currentModelQuery = useLLMModelDetails(
    () => currentModelName() as Model | undefined
  )
  const isCurrentModelLoading = createMemo(() => currentModelQuery.isPending)
  const currentModelDetails = createMemo(() => {
    if (currentModelQuery.isPending || currentModelQuery.isError)
      return undefined
    return currentModelQuery.data
  })
  let lastMissingModelFallback = ""
  createEffect(() => {
    const modelName = currentModelName()
    if (
      !modelName ||
      !currentModelQuery.isError ||
      preferences.isPending ||
      modelName === DEFAULT_PREFERENCES.mainModel ||
      lastMissingModelFallback === modelName
    ) {
      return
    }
    lastMissingModelFallback = modelName
    preferences.updatePreferences({ mainModel: DEFAULT_PREFERENCES.mainModel })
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
    if (fusion.enabled() && fusion.count() > 0) {
      return `Fusion mode: ${fusion.count()} models. Switch model`
    }
    const state = currentModelButtonState()
    if (state === "loading") return "Loading selected model"
    if (state === "error") return "Selected model failed to load"
    return `Switch model: ${currentModelLabel()}`
  })
  const currentModelTooltip = createMemo(() => {
    if (fusion.enabled() && fusion.count() > 0) {
      return `Fusing ${fusion.count()} models`
    }
    const state = currentModelButtonState()
    if (state === "loading") return "Loading selected model"
    if (state === "error") return "Model failed to load. Click to choose one"
    return "Switch model"
  })
  // Fusion mode takes over the model button label when active with a selection.
  const fusionActive = createMemo(() => fusion.enabled() && fusion.count() > 0)
  const selectedModelIsTEE = createMemo(() => {
    const model = currentModelDetails()
    if (!model) return false
    return (
      model.catalogProvider === "chutes" ||
      (model.catalogProvider === "gm" &&
        model.modelFlavor === "Confidential") ||
      /\bTEE\b/i.test(
        [
          model.name,
          model.displayName,
          model.modelFamilyDisplayName,
          model.modelFlavor,
        ].join(" ")
      )
    )
  })
  const supportsImageInput = createMemo(
    () =>
      !selectedModelIsTEE() &&
      (currentModelDetails()?.attachableImageCount ?? 0) > 0
  )
  // Older model payloads omit this optional count. Only an explicit zero means
  // unsupported; absence preserves the legacy document attachment behavior.
  const supportsFileInput = createMemo(() => {
    const model = currentModelDetails()
    return (
      !!model &&
      !selectedModelIsTEE() &&
      (model.attachableFileCount === undefined || model.attachableFileCount > 0)
    )
  })
  const supportsAudioInput = createMemo(
    () =>
      !selectedModelIsTEE() &&
      (currentModelDetails()?.attachableAudioFiles ?? 0) > 0
  )
  const teeAttachmentDisabledReason = createMemo(() =>
    selectedModelIsTEE()
      ? `${currentModelLabel()} runs in a TEE and only supports text input`
      : ""
  )
  const imageInputDisabledReason = createMemo(() => {
    if (isUploading()) return "Uploading files..."
    if (isCurrentModelLoading()) return "Loading selected model"
    if (teeAttachmentDisabledReason()) return teeAttachmentDisabledReason()
    if (!supportsImageInput()) {
      return `${currentModelLabel()} does not support image input`
    }
    return ""
  })
  const fileInputDisabledReason = createMemo(() => {
    if (isUploading()) return "Uploading files..."
    if (isCurrentModelLoading()) return "Loading selected model"
    if (teeAttachmentDisabledReason()) return teeAttachmentDisabledReason()
    if (!supportsFileInput()) {
      return `${currentModelLabel()} does not support file input`
    }
    return ""
  })
  const audioInputDisabledReason = createMemo(() => {
    if (isUploading()) return "Uploading files..."
    if (isCurrentModelLoading()) return "Loading selected model"
    if (teeAttachmentDisabledReason()) return teeAttachmentDisabledReason()
    if (!supportsAudioInput()) {
      return `${currentModelLabel()} does not support audio input`
    }
    return ""
  })
  const mediaInputDisabledReason = createMemo(() => {
    if (isUploading()) return "Uploading files..."
    if (isCurrentModelLoading()) return "Loading selected model"
    if (teeAttachmentDisabledReason()) return teeAttachmentDisabledReason()
    if (
      !supportsImageInput() &&
      !supportsFileInput() &&
      !supportsAudioInput()
    ) {
      return `${currentModelLabel()} does not support attachments`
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
  const rejectUnsupportedFileInput = () => {
    const reason = fileInputDisabledReason()
    if (!reason) return false
    toast.error(reason)
    return true
  }
  const { setMediaUrl } = useMediaViewer()
  const { effectiveTheme } = useTheme()
  const { isMobile, isTablet, isIOS, isAndroid, isPWA, safeAreaBottom } =
    getPlatformInfo()
  const {
    setRollbackData,
    addOptimisticMessage,
    updateOptimisticResponse,
    addPendingModerationResponse,
    approvePendingModerationResponse,
    revealPendingModerationResponse,
    flagOptimisticInputForAndroidModeration,
    finalizeOptimisticMessage,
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
    setTokenUsage,
    refetch: refetchConversationHistory,
  } = useConversationHistory()
  const { activeThreadId, setActiveThreadId } = useThreads()
  const { viewArtifact } = useArtifactViewer()
  const {
    message,
    setMessage,
    openComposeModal,
    registerReturnFocusCallback,
    isWaitingForResponse,
    setIsWaitingForResponse,
    registerSubmitCallback,
    beforeSubmit,
    appendToMessage,
    images,
    setImages,
    documents,
    setDocuments,
    audios,
    setAudios,
    editingMessage,
    cancelMessageEdit,
    finishMessageEdit,
    setThreadWaiting,
    isThreadWaiting,
  } = useComposeContext()
  const modal = useModal()
  const openUsageTab = () => {
    setSettingsSurfaceTab("usage")
    requestSettings()
  }
  const { user: authUser, isLoading: isAuthLoading } = useAuth()
  const canUseThreadQueue = () =>
    activeGraph().ready && isGraphWritable() && !!authUser()?.uid
  const user = useUser()
  const [paymentError, setPaymentError] = createSignal(false)
  const [paymentErrorDataUpdatedAt, setPaymentErrorDataUpdatedAt] =
    createSignal<number | null>(null)
  const { gate, isSimulator } = useSimulatorGate()
  const { info: cameraInfo } = useCameraAvailability()
  const hasCamera = () => cameraInfo().hasCamera
  const { hasAudioInput } = useAudioInputAvailability()
  const isNativeApp = isNativePlatform()
  const shouldUseCompactMediaControls = isNativeApp || isMobile || isTablet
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
  const currentModelProvider = createMemo(() =>
    (
      currentModelDetails()?.catalogProvider ??
      currentModelDetails()?.provider ??
      ""
    ).toLowerCase()
  )
  const selectedModelBYOKEnabled = createMemo(() => {
    if (user.isPending) return false
    switch (currentModelProvider()) {
      case "openrouter":
        return !!user.data?.openRouterKey?.enabled
      case "gm":
        return !!user.data?.gmKey?.enabled
      case "openai":
        return !!user.data?.openAIKey?.enabled
      case "anthropic":
        return !!user.data?.claudeKey?.enabled
      case "chutes":
        return !!user.data?.chutesKey?.enabled
      case "google-ai":
        return !!user.data?.googleAIKey?.enabled
      default:
        return false
    }
  })
  const userBalance = createMemo(() =>
    user.isPending ? undefined : user.data?.balance
  )
  createEffect(() => {
    if (!paymentError()) return

    const dataUpdatedAt = user.dataUpdatedAt ?? 0
    const paymentErrorAt = paymentErrorDataUpdatedAt()
    if (
      paymentErrorAt !== null &&
      dataUpdatedAt > paymentErrorAt &&
      (userBalance() ?? 0) > 0
    ) {
      setPaymentError(false)
      setPaymentErrorDataUpdatedAt(null)
    }
  })

  const showSalesPitch = createMemo(() => {
    if (selectedModelBYOKEnabled()) return false
    return paymentError() || (userBalance() ?? 1_000_000_000) <= 0
  })

  // Subscription tiers — only needed to know whether plan management is useful.
  // The depleted-balance recovery path should lead with credits, not a forced
  // subscription upgrade. Public endpoint; gate the fetch on the sales pitch
  // actually being visible.
  const tiersQuery = useQuery(() => ({
    queryKey: ["subscriptionTiers"],
    queryFn: getSubscriptionTiers,
    staleTime: 5 * 60 * 1000,
    enabled: showSalesPitch(),
  }))
  // Highest available paid tier. Defaults to Infinity while loading/unknown so
  // the upgrade CTA shows by default rather than being hidden prematurely.
  const maxPlanTier = createMemo(() => {
    // `enabled: showSalesPitch()` keeps this query in status:"pending" /
    // fetchStatus:"idle" whenever the sales pitch is hidden (isLoading is FALSE
    // but .data is undefined). This memo is eager, so it runs during the
    // composer's setup on every New Chat mount; an isLoading-only guard let the
    // idle-pending `.data` read suspend the app-root <Suspense> and remount the
    // whole shell (incl. the composer/textarea). Guard with isPending. (#1845)
    if (tiersQuery.isPending || tiersQuery.status !== "success")
      return Number.POSITIVE_INFINITY
    const tiers = tiersQuery.data?.tiers ?? []
    if (tiers.length === 0) return Number.POSITIVE_INFINITY
    return Math.max(...tiers.map((tier) => tier.planTier))
  })
  const currentPlanTier = createMemo(() =>
    user.isPending ? 0 : effectivePlanTier(user.data)
  )
  // Hide plan changes once the user is already on the highest tier.
  const showUpgradeCta = createMemo(() => currentPlanTier() < maxPlanTier())

  const handleChangeSubscription = () => openUsageTab()
  const handleAddApiKey = () => openUsageTab()
  const handleBuyTokens = () => {
    // Credit purchases route through Usage so web users can choose an amount and
    // native builds can stay on the platform billing surface.
    openUsageTab()
  }

  const pendingFocusTimeouts = new Set<number>()
  let pendingMentionFocusFrame: number | null = null
  const [isTextareaFocused, setIsTextareaFocused] = createSignal(false)

  const scheduleMentionTextareaFocus = (
    options: { force?: boolean; caretPosition?: number } = {}
  ) => {
    const shouldRestoreFocus =
      options.force || document.activeElement === textAreaRef
    if (!shouldRestoreFocus || document.visibilityState === "hidden") return

    if (pendingMentionFocusFrame !== null) {
      cancelAnimationFrame(pendingMentionFocusFrame)
    }

    pendingMentionFocusFrame = requestAnimationFrame(() => {
      pendingMentionFocusFrame = null
      const textarea = textAreaRef
      if (!canFocusTextareaNode(textarea)) return

      if (document.activeElement !== textarea) {
        textarea.focus({ preventScroll: true })
      }

      if (
        typeof options.caretPosition === "number" &&
        document.activeElement === textarea
      ) {
        textarea.setSelectionRange(options.caretPosition, options.caretPosition)
      }
    })
  }

  // @ repo mention popover state
  const [mentionActive, setMentionActive] = createSignal(false)
  const [mentionQuery, setMentionQuery] = createSignal("")
  const [mentionIndex, setMentionIndex] = createSignal(0)
  const [mentionStartPos, setMentionStartPos] = createSignal(0)
  const githubRepos = useGitHubRepos({ enabled: mentionActive })
  // `enabled: mentionActive` keeps this query in status:"pending" /
  // fetchStatus:"idle" until the user types "@" (isLoading FALSE, .data
  // undefined). This memo is eager and runs during the composer's setup on
  // every New Chat mount, so an isLoading-only guard let the idle-pending
  // `.data` read suspend the app-root <Suspense> and remount the shell. Guard
  // with isPending. (#1845)
  const mentionRepos = createMemo(() =>
    githubRepos.isPending || githubRepos.status !== "success"
      ? []
      : (githubRepos.data ?? [])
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
    const nextMessage = before + "@" + repo.fullName + after
    const caretPosition = before.length + repo.fullName.length + 1
    setMessage(nextMessage) // Remove the extra " "
    setMentionActive(false)
    setMentionQuery("")
    scheduleMentionTextareaFocus({ force: true, caretPosition })
  }

  const handleArtifactPresented = (data: ArtifactPresentedEventData) => {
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
        }
      )
    }

    queryClient.invalidateQueries({ queryKey: ["agent-artifacts"] })
    queryClient.invalidateQueries({
      queryKey: agentArtifactKeys.detail(agentId, artifactId),
    })
    viewArtifact(artifactId, agentId)
  }

  // Track if THIS device has an active SSE stream
  // Different from isWaitingForResponse which is UI state (loading indicator)
  // (distinct-boolean-states doctrine: local SSE ownership vs UI busy state)
  // Query polling should continue when !isLocalStreamActive (other device may be streaming)
  const [isLocalStreamActive, setIsLocalStreamActive] = createSignal(false)

  // Realtime channel for cross-device prompt status. While the socket is OPEN
  // the server pushes prompt.status frames and the 4s poll below stays
  // disabled; on degraded/connecting/idle sockets the poll is the fallback.
  const chatSocket = useChatSocket()
  const socketHealthy = () => chatSocket.status() === "open"

  // The active thread == the active "agent" for queue purposes. The chatQueue
  // cache and the thread topic are both keyed by this id ("main" for default).
  const activeAgentId = createMemo(() => activeThreadId() ?? MAIN_SESSION_ID)
  // "Is the active agent busy?" — the composer's Send button becomes Queue and
  // handleSubmit auto-enqueues while this is true. isWaitingForResponse covers
  // the immediate LOCAL send (set synchronously at submit, before the backend
  // echoes a prompt.status frame); isThreadWaiting covers cross-device/background
  // streams for this agent. Either one means the active agent is streaming.
  const isActiveAgentStreaming = createMemo(
    () =>
      canUseThreadQueue() &&
      (isWaitingForResponse() || isThreadWaiting(activeAgentId()))
  )
  const composerHasText = () => message().trim().length > 0

  // Latches true once we know the active agent has a queue, so the fetch gate
  // can keep the panel alive between turns even if the socket briefly degrades.
  // Updated from the query data below (kept as a signal to avoid a TDZ cycle
  // with chatQueueQuery's own enable gate).
  const [hasKnownQueue, setHasKnownQueue] = createSignal(false)

  // Per-agent queued/running messages, seeded from the REST chat-messages GET
  // and then patched in place by the ChatSocketProvider queue reducers (both
  // write chatQueueKey(agentID)). Enable is RELAXED from the streaming-only gate
  // (#1845 starved the cache): a backlog can outlive the running turn, so keep
  // it visible BETWEEN turns. Fetch whenever the socket is healthy, while the
  // agent is streaming, or once a queue is already known — so the panel doesn't
  // vanish the moment a turn finishes.
  const chatQueueQuery = useQuery(() => ({
    queryKey: chatQueueKey(activeAgentId(), activeKgID()),
    queryFn: () =>
      listChatMessagesREST(activeAgentId(), activeKgID()).then((history) =>
        chatHistoryToQueueState(activeAgentId(), history)
      ),
    enabled:
      !!authUser()?.uid &&
      activeGraph().ready &&
      chatSocketRoutesAvailable() &&
      (socketHealthy() || isActiveAgentStreaming() || hasKnownQueue()),
    refetchOnWindowFocus: false,
    retry: false,
  }))
  const activeQueueState = createMemo<ChatQueueState | undefined>(() =>
    chatQueueQuery.isLoading ||
    chatQueueQuery.isPending ||
    chatQueueQuery.status !== "success"
      ? undefined
      : chatQueueQuery.data
  )
  const activeQueuedMessages = createMemo(() =>
    (activeQueueState()?.items ?? []).filter(
      (item) => item.status === "queued" || item.status === "running"
    )
  )
  const activeQueuedCount = createMemo(() => activeQueuedMessages().length)
  // Feed the enable-gate latch: once a queue is known, keep fetching it.
  createEffect(() => setHasKnownQueue(activeQueuedCount() > 0))
  const [editingQueueMessageID, setEditingQueueMessageID] = createSignal("")
  const [editingQueueMessageText, setEditingQueueMessageText] = createSignal("")

  const queueRowID = (row: ChatSocketEvent) =>
    row.id || row.messageID || row.clientMessageID
  const queueSenderIdentity = (row: ChatSocketEvent): SenderIdentity | null => {
    const uid = row.authorUID || authUser()?.uid || ""
    if (!uid) return null
    if (uid === authUser()?.uid) {
      return { uid, label: "You", resolved: true }
    }
    return resolveSenderTag()(uid)
  }
  const activeThreadTopic = () =>
    activeThreadChatTopicForGraph(
      activeGraph(),
      authUser()?.uid ?? "",
      activeThreadId()
    )

  // Drive isWaitingForResponse from pushed prompt.status frames. Scoping is
  // pure logic in chatSocketBridge: only SAME-SESSION SELF-AUTHORED streams
  // block — another member's stream in a shared graph must NOT lock this
  // composer, and neither must the user's own stream in a different thread.
  createEffect(() => {
    const client = chatSocket.client()
    if (!client) return
    const dispose = client.onEvent((event) => {
      // Socket callbacks run outside any reactive scope; these signal reads
      // are point-in-time snapshots, not subscriptions.

      // Per-thread ("agent") waiting: reflect ANY author's stream on the frame's
      // own session so background threads light up their "Streaming" pill even
      // while the user views a different thread. Independent of the local
      // composer lock below (which filters to same-session self-authored).
      const threadWaiting = promptStatusThreadWaiting(event)
      if (threadWaiting) {
        setThreadWaiting(threadWaiting.sessionId, threadWaiting.waiting)
      }

      const intent = promptStatusComposerIntent(event, {
        selfUid: authUser()?.uid ?? "",
        sessionId: activeThreadId() ?? MAIN_SESSION_ID,
      })
      if (intent === null) return
      if (isArtifactAssistantStreamActive()) return
      if (intent) {
        // Same-session self-authored stream running (this or another device).
        if (!isWaitingForResponse()) setIsWaitingForResponse(true)
        return
      }
      // Stream finished. Unlock only when no LOCAL stream owns the state —
      // the local SSE finalize path resets it (and refreshes the feed)
      // itself. The feed refresh for NON-local completions rides the
      // ChatSocketProvider bridge invalidation of this same event, so no
      // explicit refetch here (the poll path below keeps its own refetch
      // because no bridge event accompanies a poll transition).
      if (isWaitingForResponse() && !isLocalStreamActive()) {
        setIsWaitingForResponse(false)
      }
    })
    onCleanup(dispose)
  })

  // FALLBACK poll — check stream status using query with placeholder data
  // (non-blocking). Enabled only when the socket can't deliver prompt.status
  // pushes (degraded/connecting/idle) AND this device isn't streaming (local
  // SSE owns the state then; other devices' streams still need detection).
  const streamStatusQuery = useQuery(() => ({
    queryKey: ["stream-status", authUser()?.uid],
    queryFn: () => getStreamStatus(authUser()!.uid),
    enabled: !!authUser()?.uid && !isLocalStreamActive() && !socketHealthy(),
    placeholderData: { isStreaming: false }, // Non-blocking fallback
    refetchInterval: 4000, // Poll for cross-device stream detection
    refetchIntervalInBackground: false, // Don't poll when tab is hidden
  }))

  // Sync stream status from backend polling
  // - Detects streams started on other devices
  // - Handles completion for streams detected via polling
  createEffect(
    on(
      () => !streamStatusQuery.isPending && streamStatusQuery.data,
      (status) => {
        if (!status) return
        // Skip placeholder data - only react to real backend responses
        if (streamStatusQuery.isPlaceholderData) return
        if (isArtifactAssistantStreamActive()) return
        // Detect active stream (started on this or another device)
        if (status.isStreaming && !isWaitingForResponse()) {
          setIsWaitingForResponse(true)
        }
        // Reset state when stream completes (for streams detected via polling)
        // Local streams handle completion via SSE callback, but this also fires
        // which is fine - idempotent state reset
        if (
          !status.isStreaming &&
          isWaitingForResponse() &&
          !isLocalStreamActive()
        ) {
          setIsWaitingForResponse(false)
          // This branch is a NON-local completion (the stream ran on another
          // device, or a local SSE that never delivered its finalize). The new
          // message is therefore NOT in this device's cache, so we DO need to
          // refresh — otherwise the feed is stale until a reopen/other device
          // (the long-standing "missing my latest message" bug). This is safe
          // for scroll now: ChatFeed keys rows by stable message id, so a
          // refetch reuses existing DOM nodes and only adds the new message
          // rather than recreating the whole list.
          void refetchConversationHistory()
        }
      },
      { defer: true } // Don't run on initial mount before query fetches
    )
  )

  const handleStopGeneration = () => {
    if (isArtifactAssistantStreamActive()) return
    if (isWaitingForResponse()) {
      submitCancelled = true
      cancelPrompt()
      const restoredData = rollbackOptimisticMessage()
      if (restoredData) {
        setMessage(restoredData.messageText)
        setImages(restoredData.images)
        setDocuments(restoredData.documents)
        setAudios(restoredData.audios)
        toast.info("Response stopped. Your message has been restored.")
      } else {
        toast.info("Response generation stopped")
      }
      setIsLocalStreamActive(false)
      setIsWaitingForResponse(false)
      if (!user.isLoading) {
        user.refetch()
      }
    }
  }

  const uploadFiles = async (fileArrays: {
    images: Array<string | File>
    documents: File[]
    audios: File[]
    sessionId?: string | null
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
        runTrackedUpload(img, `Image ${index + 1}`, () =>
          uploadImage(img, { sessionId: fileArrays.sessionId })
        )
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

  // Auto-queue a follow-up while the active agent is streaming. Mirrors the
  // normal send's consent + upload preflight, then hands the message to the
  // socket's enqueue verb instead of the /prompt path. The backend picks it up
  // when the in-flight turn finishes; the queue-snapshot bridge reflects it in
  // the panel. Content rides as text; the full input array (incl. attachments)
  // travels in metadata so the queued turn replays exactly like a direct send.
  const queueFollowupMessage = async () => {
    const userID = authUser()?.uid
    if (!userID) {
      toast.error("Please log in to send a message")
      return
    }
    if (
      message() === "" &&
      images().length === 0 &&
      documents().length === 0 &&
      audios().length === 0
    )
      return
    const client = chatSocket.client()
    if (!client) {
      toast.error("Reconnecting to chat — try again in a moment.")
      return
    }
    const messageText = message()
    try {
      const consentGranted = await ensureAIDataConsent("chat_send")
      if (!consentGranted) {
        toast.info("AI processing permission is required before sending.")
        return
      }
      const { uploadedImageURIs, uploadedDocURIs, uploadedAudioURIs } =
        await uploadFiles({
          images: images(),
          documents: documents(),
          audios: audios(),
          sessionId: activeAgentId(),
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
      const content =
        input.find((item) => item.type === "text")?.content ?? messageText
      // Register the ack listener BEFORE sending so a fast echo isn't missed.
      const clientMessageID = newClientMessageID()
      const ackPromise = waitForEnqueueAck(client, clientMessageID)
      const topic = activeThreadTopic()
      if (!topic) {
        toast.info("Loading your workspace — try again in a moment.")
        return
      }
      const enqueued = client.enqueue(topic, {
        clientMessageID,
        content,
        metadata: {
          input,
          ...(memoryRecallEnabled() ? {} : { skipMemories: true }),
        },
      })
      if (!enqueued) {
        // Nothing was sent — no ack will come, so don't leak the listener.
        ackPromise.catch(() => {})
        toast.error("Couldn't queue your message. Try again.")
        return
      }
      // Optimistically clear the composer; the panel row appears via the
      // queue-snapshot reducer on the server's `message` echo.
      setMessage("")
      blobUrlsRef.forEach((url) => {
        URL.revokeObjectURL(url)
      })
      blobUrlsRef.clear()
      setImages([])
      setDocuments([])
      setAudios([])
      // The SUCCESS toast must wait for a real server ack: a socket write that
      // is never acked (or gets an error frame) must NOT look successful.
      try {
        await ackPromise
        toast.success("Queued for this agent")
        void chatQueueQuery.refetch?.()
      } catch (ackError) {
        console.error("Enqueue was not acknowledged:", ackError)
        toast.error(
          ackError instanceof Error && ackError.message
            ? ackError.message
            : "Failed to queue message"
        )
        // Restore the text so the user can retry (uploads already succeeded).
        if (!message().trim()) setMessage(messageText)
      }
    } catch (error) {
      console.error("Failed to queue follow-up message:", error)
      toast.error("Failed to queue message")
    }
  }

  // Preserve any non-text attachments in a queued message's metadata.input while
  // swapping in the edited text (the inline editor is text-only).
  const queueEditMetadata = (
    row: ChatSocketEvent | undefined,
    content: string
  ): Record<string, unknown> => {
    const base =
      row?.metadata && typeof row.metadata === "object"
        ? { ...(row.metadata as Record<string, unknown>) }
        : {}
    const input = Array.isArray(base.input) ? base.input : []
    let replaced = false
    const nextInput = input.map((item) => {
      if (
        replaced ||
        !item ||
        typeof item !== "object" ||
        (item as { type?: unknown }).type !== "text"
      ) {
        return item
      }
      replaced = true
      return { ...(item as Record<string, unknown>), content }
    })
    base.input = replaced ? nextInput : [{ type: "text", content }, ...input]
    return base
  }

  const startEditQueuedMessage = (row: ChatSocketEvent) => {
    setEditingQueueMessageID(queueRowID(row))
    setEditingQueueMessageText(row.content)
  }

  const cancelQueueEdit = () => {
    setEditingQueueMessageID("")
    setEditingQueueMessageText("")
  }

  const saveQueuedMessageEdit = (row: ChatSocketEvent) => {
    const content = editingQueueMessageText().trim()
    if (!content) {
      toast.error("Queued message can't be empty")
      return
    }
    const client = chatSocket.client()
    if (!client) {
      toast.error("Reconnecting to chat — try again in a moment.")
      return
    }
    const topic = activeThreadTopic()
    if (!topic) return
    client.update(topic, queueRowID(row), {
      content,
      metadata: queueEditMetadata(row, content),
    })
    cancelQueueEdit()
    void chatQueueQuery.refetch?.()
  }

  const cancelQueuedMessage = (row: ChatSocketEvent) => {
    const client = chatSocket.client()
    if (!client) {
      toast.error("Reconnecting to chat — try again in a moment.")
      return
    }
    const topic = activeThreadTopic()
    if (!topic) return
    client.sendStatus(topic, queueRowID(row), "canceled")
    if (editingQueueMessageID() === queueRowID(row)) cancelQueueEdit()
    void chatQueueQuery.refetch?.()
  }

  // Interrupt the running turn and run THIS queued message now (the `steer`
  // verb). Only valid on a queued row; the running turn is preempted server-side.
  const steerQueuedMessage = (row: ChatSocketEvent) => {
    const client = chatSocket.client()
    if (!client) {
      toast.error("Reconnecting to chat — try again in a moment.")
      return
    }
    if (editingQueueMessageID() === queueRowID(row)) cancelQueueEdit()
    const topic = activeThreadTopic()
    if (!topic) return
    client.steer(topic, queueRowID(row))
    void chatQueueQuery.refetch?.()
  }

  const refreshQueue = () => {
    const client = chatSocket.client()
    // Re-subscribe nudges the server to re-emit a fresh queue snapshot; the
    // refetch pulls the authoritative REST state in parallel.
    const topic = activeThreadTopic()
    if (!topic) return
    client?.subscribe(topic)
    void chatQueueQuery.refetch?.()
  }

  const handleSubmit = async (event?: Event) => {
    if (event) event.preventDefault()
    const messageEdit = editingMessage()
    let messageEditDeleted = false
    // While the active agent is streaming, Send becomes Queue: enqueue the
    // follow-up instead of starting a new /prompt turn.
    if (isActiveAgentStreaming()) {
      if (messageEdit) {
        toast.info(
          "Wait for the current response to finish before saving the edit."
        )
        return
      }
      await queueFollowupMessage()
      return
    }
    if (isWaitingForResponse() || submitInFlight) return
    if (
      messageEdit &&
      message().trim() === "" &&
      images().length === 0 &&
      documents().length === 0 &&
      audios().length === 0
    ) {
      toast.error(
        "Edited message cannot be empty. Enter text or cancel the edit."
      )
      return
    }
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
    if (messageEdit && messageEdit.agentID !== activeAgentId()) {
      toast.error(
        "This edit belongs to another thread. Reopen it and try again."
      )
      return
    }
    // Active-graph readiness guard: never send while a non-main graph alias is
    // still resolving (kgID unknown) or unresolvable. "" is the main-KG sentinel,
    // so sending during that window would silently save this turn into the user's
    // MAIN graph instead of the company/dedicated graph they're viewing. Block
    // until the kgID is authoritative. (See useActiveGraph.ts tri-state note.)
    const graph = activeGraph()
    if (!graph.ready) {
      if (graph.status === "loading") {
        toast.info("Loading your workspace — try again in a moment.")
      } else {
        toast.error(
          "That workspace isn't available right now. Switch workspaces and try again."
        )
      }
      return
    }

    submitInFlight = true
    submitCancelled = false
    try {
      const consentGranted = await ensureAIDataConsent("chat_send")
      if (!consentGranted) {
        toast.info("AI processing permission is required before sending.")
        return
      }

      const messageText = message()

      setIsWaitingForResponse(true)
      setIsLocalStreamActive(true)
      blurTextareaOnMobile()
      // Desktop: re-assert focus the instant we send so the composer keeps the
      // caret and the user can immediately type/queue their next message — don't
      // wait for the turn to finish (the completion-time refocus below is only a
      // backstop, which left a whole-stream window with no focus if anything
      // transiently blurred). Mobile is deliberately excluded — it was just
      // blurred above so the soft keyboard drops while the response streams.
      // scheduleTextareaFocusBurst() is desktop-safe (no keyboard flap) and won't
      // steal focus from another element the user intentionally clicked.
      if (!isMobile) {
        scheduleTextareaFocusBurst()
      }
      const pendingThreadId = beforeSubmit()
      const targetThreadId =
        pendingThreadId === undefined ? activeThreadId() : pendingThreadId
      const shouldActivateTargetThread = targetThreadId !== activeThreadId()

      const restoreInputAfterError = (): "full" | "text" | "none" => {
        const restoredData = rollbackOptimisticMessage()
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
      setRollbackData({
        messageText,
        images: [...images()],
        documents: [...documents()],
        audios: [...audios()],
      })

      try {
        const { uploadedImageURIs, uploadedDocURIs, uploadedAudioURIs } =
          await uploadFiles({
            images: images(),
            documents: documents(),
            audios: audios(),
            sessionId: targetThreadId ?? "main",
          })

        if (submitCancelled) {
          setIsLocalStreamActive(false)
          setIsWaitingForResponse(false)
          return
        }

        if (messageEdit) {
          let result
          try {
            result = await deleteConversation(messageEdit.pairID)
          } catch {
            throw new MessageEditDeletionError()
          }
          if (result instanceof Error || !result.success) {
            throw new MessageEditDeletionError(
              result instanceof Error && result.message
                ? `Couldn't update that message: ${result.message}. The original is unchanged.`
                : undefined
            )
          }

          // The destructive half happens only after consent and uploads have
          // succeeded. Finish the edit before clearing the composer so the
          // normal draft is cleared exactly like an ordinary successful send.
          finishMessageEdit()
          dispatchMemoryUpdated({
            memoryId: messageEdit.pairID,
            action: "deleted",
          })
          messageEditDeleted = true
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

        // Per-turn id for this interactive turn: recorded on the optimistic slot
        // AND sent to the backend so THIS turn's WS echo frames carry it and the
        // socket bridge suppresses only them. Without it, a rapidly-queued
        // second send's frames could be suppressed under the old per-session
        // check and its message would stall on an empty skeleton (dropped).
        const interactiveClientMessageID = newClientMessageID()
        addOptimisticMessage(
          optimisticInput,
          targetThreadId,
          interactiveClientMessageID
        )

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

        await prompt({
          input,
          sessionId: targetThreadId,
          kgID: activeKgID(),
          clientMessageID: interactiveClientMessageID,
          skipMemories: memoryRecallEnabled() ? undefined : true,
          textCallback: (chunk) => {
            updateOptimisticResponse(chunk)
          },
          pendingTextCallback: (chunk) => {
            addPendingModerationResponse(chunk)
          },
          approvedTextCallback: (chunk) => {
            approvePendingModerationResponse(chunk)
          },
          revealTextCallback: (text) => {
            revealPendingModerationResponse(text)
          },
          inputModerationCallback: (payload) => {
            flagOptimisticInputForAndroidModeration(payload)
          },
          onPairID: (id) => {
            finalizeOptimisticMessage(id)
          },
          onImagePartial: (toolCallId, index, b64) => {
            setImagePartial(toolCallId, index, b64)
          },
          onImageCompleted: (toolCallId, url, title) => {
            setImageCompleted(toolCallId, url, title)
          },
          onToolCalls: addToolCalls,
          onToolCallProgress: (toolCallData) => {
            // Handle image previews from tool call progress
            if (toolCallData.type === "image_preview") {
              const tcId = String(toolCallData.id || "")
              const index = Number(toolCallData.index ?? 0)
              const b64 = String(toolCallData.b64 || "")
              if (!Number.isNaN(index) && b64) {
                setImagePartial(tcId, index, b64)
              }
            } else {
              // Handle regular tool call argument streaming
              addToolCallProgress(toolCallData)
            }
          },
          onToolCallCompleted: (id, name) => {
            addToolCallCompleted(id, name)
          },
          onToolResult: (toolResult) => {
            addToolResult(toolResult)
          },
          onArtifactPresented: handleArtifactPresented,
          onReasoningContent: (content) => {
            addReasoningContent(content)
          },
          onReasoningComplete: () => {
            setReasoningComplete()
          },
          onSeedMemories: (seedMemories) => {
            addSeedMemories(seedMemories)
          },
          onUsage: (usage) => {
            setTokenUsage(usage)
          },
        })

        // Immediately reset waiting state when prompt completes
        setIsLocalStreamActive(false)
        setIsWaitingForResponse(false)
        blurTextareaOnMobile()
        // Refocus the textarea on desktop so the user can type their next
        // message without re-clicking. On mobile, refocusing pops the soft
        // keyboard back up over the freshly streamed response, which is
        // jarring while the user is still reading it — so skip it there.
        if (!isMobile) {
          scheduleTextareaFocusBurst()
        }
        setRollbackData(null)

        // Refetch user to update balance display after token spend
        if (!user.isLoading) {
          user.refetch()
        }
        // Invalidate conversation count so frontend stays in sync
        dispatchMemoryUpdated({ action: "created" })
      } catch (error) {
        if (submitCancelled) {
          setIsLocalStreamActive(false)
          setIsWaitingForResponse(false)
          return
        }

        if (error instanceof MessageEditDeletionError) {
          toast.error(error.message)
          restoreInputAfterError()
          setIsLocalStreamActive(false)
          setIsWaitingForResponse(false)
        } else if (isModerationBlockedError(error)) {
          const moderationPayload =
            error instanceof Error && "payload" in error
              ? (error as { payload?: unknown }).payload
              : error
          const blockedCategories =
            getModerationBlockedCategories(moderationPayload)
          const blockedPairID = getModerationBlockedPairID(moderationPayload)
          const generatedOutputBlocked =
            isGeneratedOutputModerationBlock(moderationPayload)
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
          if (blockedPairID || generatedOutputBlocked) {
            rollbackOptimisticMessage()
            setRollbackData(null)
            dispatchMemoryUpdated({ action: "created" })
            void refetchConversationHistory()
            if (!blockedPairID) {
              window.setTimeout(() => {
                void refetchConversationHistory()
              }, 2500)
            }
          } else {
            restoreInputAfterError()
          }
          setIsLocalStreamActive(false)
          setIsWaitingForResponse(false)
          if (!user.isLoading) {
            user.refetch()
          }
        } else if (isPaymentRequiredError(error)) {
          track("payment_required", { context: "send_message" })
          toast.error("Buy credits or add an API key to continue", {
            action: {
              label: "Usage",
              onClick: openUsageTab,
            },
            duration: 10_000,
          })
          setPaymentErrorDataUpdatedAt(user.dataUpdatedAt ?? 0)
          setPaymentError(true)
          restoreInputAfterError()
          setIsLocalStreamActive(false)
          setIsWaitingForResponse(false)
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

          if (messageEditDeleted) {
            errorMessage =
              "The original message was removed, but the edit was not sent. Your revised text is back in the composer."
          } else if (error instanceof Error) {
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
              errorMessage = "Buy credits or add an API key to continue."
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
          setIsLocalStreamActive(false)
          setIsWaitingForResponse(false)
          if (!user.isLoading) {
            user.refetch()
          }
        }
      }
    } finally {
      submitInFlight = false
      submitCancelled = false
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

  onMount(() => {
    const unregisterSubmitCallback = registerSubmitCallback(() =>
      handleSubmit()
    )
    onCleanup(unregisterSubmitCallback)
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

  const handleDocumentUpload = async (
    event: Event & { currentTarget: HTMLInputElement }
  ) => {
    const files = event.currentTarget.files
    if (!files || files.length === 0) return

    const validFiles: File[] = []
    for (const file of Array.from(files)) {
      if (!validateFileSizeCallback(file)) continue
      const filenameError = validateDocxFilename(file)
      if (filenameError) {
        toast.error(filenameError)
        continue
      }
      if (isDocxFile(file)) {
        if (!docxEnabled()) {
          toast.error(
            "Word document support is not enabled for this account yet."
          )
          continue
        }
        try {
          await validateDocxFileAsync(file)
        } catch (error) {
          toast.error(getErrorMessage(error))
          continue
        }
      }
      validFiles.push(file)
    }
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

    if (e.key === "Escape" && editingMessage()) {
      e.preventDefault()
      cancelMessageEdit()
      scheduleTextareaFocusBurst()
      return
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
          scheduleMentionTextareaFocus()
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

    if (isUploading() || isWaitingForResponse()) return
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

  const shouldHandleFileDragEvent = (event: DragEvent) =>
    !isInternalDragActive() && isFileDragEvent(event)

  const handleDragStart = () => {
    setIsInternalDragActive(true)
    setIsDragOver(false)
  }

  const resetInternalDragState = () => {
    setIsInternalDragActive(false)
  }

  const showFileDropTarget = (event: DragEvent) => {
    if (!shouldHandleFileDragEvent(event)) return
    event.preventDefault()
    event.stopPropagation()
    if (!isUploading() && !isWaitingForResponse()) {
      setIsDragOver(true)
    }
  }

  const handleDragEnter = (event: DragEvent) => {
    showFileDropTarget(event)
  }

  const handleDragOver = (event: DragEvent) => {
    if (!shouldHandleFileDragEvent(event)) return
    event.preventDefault()
    event.stopPropagation()
    if (!isUploading() && !isWaitingForResponse()) {
      setIsDragOver(true)
    }
  }

  const handleDragLeave = (event: DragEvent) => {
    if (!shouldHandleFileDragEvent(event)) return
    event.preventDefault()
    event.stopPropagation()
    const nextTarget = event.relatedTarget
    if (nextTarget instanceof Node && event.currentTarget instanceof Node) {
      if (event.currentTarget.contains(nextTarget)) return
    }
    setIsDragOver(false)
  }

  const handleDrop = async (event: DragEvent) => {
    if (isInternalDragActive()) {
      event.preventDefault()
      event.stopPropagation()
      setIsDragOver(false)
      resetInternalDragState()
      return
    }

    if (!isFileDragEvent(event)) return
    event.preventDefault()
    event.stopPropagation()
    setIsDragOver(false)
    resetInternalDragState()

    if (isUploading() || isWaitingForResponse()) {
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
    let unsupportedDocumentCount = 0
    let unsupportedAudioCount = 0

    for (const file of Array.from(files)) {
      if (!validateFileSizeCallback(file)) {
        continue // Skip files that are too large
      }

      const wordFormatError = validateDocxFilename(file)
      if (wordFormatError) {
        toast.error(wordFormatError)
        continue
      }

      if (isImageFile(file)) {
        if (supportsImageInput()) {
          imageFiles.push(file)
        } else {
          unsupportedImageCount += 1
        }
      } else if (
        isPDFFile(file) ||
        isMarkdownFile(file) ||
        isCsvFile(file) ||
        isDocxFile(file)
      ) {
        if (!supportsFileInput()) {
          unsupportedDocumentCount += 1
          continue
        }
        if (isDocxFile(file)) {
          try {
            await validateDocxFileAsync(file)
          } catch (error) {
            toast.error(getErrorMessage(error))
            continue
          }
        }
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
    }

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
    if (unsupportedDocumentCount > 0) {
      toast.error(`${currentModelLabel()} does not support file input`)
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
    if (rejectUnsupportedFileInput()) return
    document.getElementById("pdf-upload")?.click()
  }

  const handleAudioClick = () => {
    if (isSimulator) return gate()
    if (rejectUnsupportedAudioInput()) return
    document.getElementById("audio-upload")?.click()
  }

  const startVoiceRecording = () => {
    if (isSimulator) return gate()
    track("media", {
      action: "view",
      context: "audio_message",
    })
    setIsVoiceRecording(true)
  }

  const startLiveMode = () => {
    if (isSimulator) return gate()
    liveMode.startLiveMode()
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

  const shouldAutoFocusTextarea = () =>
    !isMobile || (!isIOS && (isPWA || isNativeApp))
  const shouldUseMobileAutofocus = () =>
    (isMobile || isTablet) && !isIOS && (isPWA || isNativeApp)

  const scrollTextareaIntoView = () => {
    if (!textAreaRef) return
    if (!textAreaRef.isConnected) return
    if (isIOS) return
    if (typeof textAreaRef.scrollIntoView !== "function") return
    textAreaRef.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "auto",
    })
  }

  const isEditableElement = (
    element: Element | null
  ): element is HTMLElement => {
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

  // Any element the user might be intentionally interacting with — not just
  // editable fields. We must never yank focus away from these when the window
  // refocuses or visibility changes.
  const isInteractiveElement = (element: Element | null): boolean => {
    // Check editability first: isEditableElement is an `element is HTMLElement`
    // type guard, so calling it AFTER an `instanceof HTMLElement` narrow would
    // collapse the else-branch to `never` (and break `.closest` below).
    if (isEditableElement(element)) return true
    if (!(element instanceof HTMLElement)) return false
    return !!element.closest(
      "button, a[href], select, [role=button], [role=link], [role=menuitem], [role=tab], [role=switch], [role=checkbox], [contenteditable=true], [contenteditable=''], [tabindex]:not([tabindex='-1'])"
    )
  }

  const canFocusTextareaNode = (
    textarea: HTMLTextAreaElement | undefined
  ): textarea is HTMLTextAreaElement => {
    if (!textarea || !textarea.isConnected || textarea.disabled) return false
    if (document.visibilityState === "hidden") return false
    if (hasActiveModalRoot()) return false
    return true
  }

  const focusTextarea = () => {
    if (!shouldAutoFocusTextarea() || isUploading() || showSalesPitch()) return
    const textarea = textAreaRef
    if (!canFocusTextareaNode(textarea)) return
    const activeElement = document.activeElement
    // Already focused — skip re-calling focus(). It's a harmless no-op on desktop,
    // but on mobile re-focusing an already-focused textarea re-summons the soft
    // keyboard, and the focus is scheduled as a burst (0/120/320/650/1000ms) AND
    // re-armed on focus/pageshow/visibilitychange, so the redundant calls flap the
    // keyboard. We DON'T cancel the pending burst here — if a genuine blur occurs
    // (e.g. a transient remount during a surface transition) a later attempt must
    // still restore focus.
    if (activeElement === textarea) return
    if (activeElement && activeElement !== textarea) {
      if (isInteractiveElement(activeElement)) {
        clearPendingFocusTimeouts()
        return
      }
    }
    textarea.focus({ preventScroll: true })
    if (!isIOS) {
      requestAnimationFrame(scrollTextareaIntoView)
    }
  }

  const clearPendingFocusTimeouts = () => {
    for (const timeoutId of pendingFocusTimeouts) {
      window.clearTimeout(timeoutId)
    }
    pendingFocusTimeouts.clear()
  }

  const scheduleTextareaFocusBurst = () => {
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

  const scheduleMobileTextareaFocusAfterSurfaceReturn = () => {
    if (!shouldAutoFocusTextarea() || !shouldUseMobileAutofocus()) return
    if (textAreaRef && document.activeElement === textAreaRef) return

    scheduleTextareaFocusBurst()
    for (const delay of [650, 1000]) {
      const timeoutId = window.setTimeout(() => {
        pendingFocusTimeouts.delete(timeoutId)
        focusTextarea()
      }, delay)
      pendingFocusTimeouts.add(timeoutId)
    }
  }

  const scheduleTextareaFocusForExplicitRequest = () => {
    if (!shouldAutoFocusTextarea()) return
    if (textAreaRef && document.activeElement === textAreaRef) return

    if (shouldUseMobileAutofocus()) {
      scheduleMobileTextareaFocusAfterSurfaceReturn()
      return
    }

    scheduleTextareaFocusBurst()
  }

  const scheduleInitialDesktopTextareaFocus = () => {
    if (!shouldAutoFocusTextarea() || shouldUseMobileAutofocus()) return
    if (window.__dittoDesktopInitialComposerAutofocusDone) return

    window.__dittoDesktopInitialComposerAutofocusDone = true
    scheduleTextareaFocusBurst()
  }

  // On mobile, dismiss the soft keyboard so the streaming response has room
  // to breathe. Desktop keeps focus on the textarea so the user can type their
  // next message without re-clicking.
  const notifyMobileKeyboardDismissed = () => {
    if (!isIOS) return
    window.dispatchEvent(new CustomEvent(MOBILE_KEYBOARD_DISMISSED_EVENT))
  }

  const blurTextareaOnMobile = () => {
    if (!isMobile) return
    clearPendingFocusTimeouts()
    const activeElement = document.activeElement
    if (isEditableElement(activeElement)) {
      activeElement.blur()
    } else {
      textAreaRef?.blur()
    }
    notifyMobileKeyboardDismissed()
  }

  // Desktop gets one page-load autofocus so a fresh New Chat is ready for
  // typing, but not recurring lifecycle refocus. Settings -> New Chat can
  // remount the composer after the first stable-looking frame, so repeated
  // desktop return focus produces a visible focus -> blur flicker.
  // Installed mobile PWAs still use return focus to restore the soft keyboard.
  onMount(() => {
    if (!shouldAutoFocusTextarea() || !textAreaRef) return

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        scheduleMobileTextareaFocusAfterSurfaceReturn()
      }
    }

    const unregisterReturnFocusCallback = registerReturnFocusCallback(() => {
      scheduleTextareaFocusForExplicitRequest()
    })

    scheduleInitialDesktopTextareaFocus()
    scheduleMobileTextareaFocusAfterSurfaceReturn()
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener(
      "focus",
      scheduleMobileTextareaFocusAfterSurfaceReturn
    )
    window.addEventListener(
      "pageshow",
      scheduleMobileTextareaFocusAfterSurfaceReturn
    )

    onCleanup(() => {
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener(
        "focus",
        scheduleMobileTextareaFocusAfterSurfaceReturn
      )
      window.removeEventListener(
        "pageshow",
        scheduleMobileTextareaFocusAfterSurfaceReturn
      )
      unregisterReturnFocusCallback()
      clearPendingFocusTimeouts()
    })
  })

  createEffect(
    on(
      () => activeThreadId(),
      (_id, prevId) => {
        if (prevId === undefined || _id === prevId) return
        scheduleMobileTextareaFocusAfterSurfaceReturn()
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
    if (pendingMentionFocusFrame !== null) {
      cancelAnimationFrame(pendingMentionFocusFrame)
    }
  })

  onMount(() => {
    window.addEventListener("dragstart", handleDragStart)
    window.addEventListener("dragend", resetInternalDragState)
    window.addEventListener("dragenter", handleDragEnter)
    window.addEventListener("dragover", handleDragOver)
    window.addEventListener("dragleave", handleDragLeave)
    window.addEventListener("drop", handleDrop)

    onCleanup(() => {
      window.removeEventListener("dragstart", handleDragStart)
      window.removeEventListener("dragend", resetInternalDragState)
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

        <div class="composer-form-body px-3 py-2 relative w-full">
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
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    class="w-full justify-start"
                    onClick={handleBuyTokens}
                  >
                    <Coins class="mr-2 h-4 w-4" />
                    Buy credits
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
                  <Show when={showUpgradeCta()}>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      class="w-full justify-start"
                      onClick={handleChangeSubscription}
                    >
                      <Sparkles class="mr-2 h-4 w-4" />
                      Change subscription
                    </Button>
                  </Show>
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

              {/* Queued follow-ups for the active agent (auto-queue UX).
                  Model/queue-dependent chrome — wrapped in its OWN inner
                  <Suspense> so a cold/idle-pending queue-query read can only
                  suspend HERE (contained), never bubbling to the composer's
                  ChatFeed boundary where it would tear down and remount the
                  textarea sibling below (dropping focus + keystrokes mid-type). */}
              <Suspense fallback={null}>
                <Show when={activeQueuedCount() > 0}>
                  <div
                    data-testid="chat-queue-panel"
                    class="mb-2 rounded-md border border-border bg-card/80 px-3 py-2 shadow-sm"
                  >
                    <div class="mb-2 flex items-center justify-between gap-2">
                      <span class="text-xs font-medium text-muted-foreground">
                        {activeQueuedCount()} queued
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        class="h-7 px-2 text-xs"
                        onClick={refreshQueue}
                        aria-label="Refresh queue"
                      >
                        Refresh
                      </Button>
                    </div>
                    <div class="flex max-h-36 flex-col gap-1 overflow-y-auto">
                      <For each={activeQueuedMessages()}>
                        {(row) => (
                          <div class="group flex items-start gap-2 rounded border border-border/70 bg-background/70 px-2 py-1.5">
                            <Show
                              when={
                                editingQueueMessageID() === queueRowID(row) &&
                                row.status === "queued"
                              }
                              fallback={
                                <>
                                  <div class="min-w-0 flex-1">
                                    <div class="line-clamp-2 text-sm">
                                      {row.content}
                                    </div>
                                    <div class="flex items-center gap-1 text-[11px] text-muted-foreground">
                                      <Show when={queueSenderIdentity(row)}>
                                        {(identity) => (
                                          <SenderTag identity={identity()} />
                                        )}
                                      </Show>
                                      <Show when={row.status === "running"}>
                                        <Loader2 class="h-3 w-3 shrink-0 animate-spin" />
                                      </Show>
                                      {row.status}
                                    </div>
                                  </div>
                                  {/* A running row is executing — no actions.
                                    Queued rows expose steer/edit/trash. They must
                                    be discoverable on TOUCH (no hover), so they are
                                    always at least partly visible; desktop dims them
                                    to opacity-60 at rest and reveals full on hover /
                                    keyboard focus, while pointer/hover-less devices
                                    (mobile) keep them fully visible. */}
                                  <Show
                                    when={
                                      row.status === "queued" &&
                                      isGraphWritable()
                                    }
                                  >
                                    <div class="flex items-center gap-0.5 opacity-60 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        class="h-7 w-7"
                                        disabled={row.status !== "queued"}
                                        onClick={() => steerQueuedMessage(row)}
                                        aria-label="Run this message now"
                                        title="Run now (interrupt current turn)"
                                      >
                                        <CornerDownRight class="h-3.5 w-3.5" />
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        class="h-7 w-7"
                                        disabled={row.status !== "queued"}
                                        onClick={() =>
                                          startEditQueuedMessage(row)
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
                                        disabled={row.status !== "queued"}
                                        onClick={() => cancelQueuedMessage(row)}
                                        aria-label="Cancel queued message"
                                      >
                                        <Trash2 class="h-3.5 w-3.5" />
                                      </Button>
                                    </div>
                                  </Show>
                                </>
                              }
                            >
                              <input
                                class="min-w-0 flex-1 rounded border border-border bg-background px-2 py-1 text-sm outline-none focus:ring-2 focus:ring-primary/40"
                                value={editingQueueMessageText()}
                                aria-label="Edit queued message text"
                                // eslint-disable-next-line jsx-a11y/no-autofocus
                                autofocus
                                onInput={(event) =>
                                  setEditingQueueMessageText(
                                    event.currentTarget.value
                                  )
                                }
                                onKeyDown={(event) => {
                                  if (event.key === "Enter") {
                                    event.preventDefault()
                                    saveQueuedMessageEdit(row)
                                  } else if (event.key === "Escape") {
                                    event.preventDefault()
                                    cancelQueueEdit()
                                  }
                                }}
                              />
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                class="h-7 px-2"
                                onClick={() => saveQueuedMessageEdit(row)}
                              >
                                Save
                              </Button>
                            </Show>
                          </div>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>
              </Suspense>

              <Show when={editingMessage()}>
                <div
                  id="message-edit-status"
                  role="status"
                  class="mb-2 flex min-h-11 items-center justify-between gap-3 rounded-md border border-primary/30 bg-primary/5 px-3 py-2"
                >
                  <div class="flex min-w-0 items-center gap-2 text-sm">
                    <Pencil class="h-4 w-4 shrink-0 text-primary" />
                    <span class="truncate">Editing your latest message</span>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    class="min-h-9 shrink-0 px-3"
                    onClick={() => {
                      cancelMessageEdit()
                      scheduleTextareaFocusBurst()
                    }}
                    aria-label="Cancel message edit"
                  >
                    Cancel
                  </Button>
                </div>
              </Show>

              {/* The raw textarea row lives OUTSIDE every composer-chrome
                  <Suspense> boundary. It reads only non-suspendable signals
                  (message text, upload/streaming flags), so it stays mounted —
                  and keeps focus + in-flight keystrokes — across ANY transient
                  suspend in the surrounding model/queue chrome. */}
              <div class="composer-message-box-row relative w-full mb-2">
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
                  aria-describedby={
                    editingMessage() ? "message-edit-status" : undefined
                  }
                  onInput={handleTextareaChange}
                  onFocus={() => {
                    setIsTextareaFocused(true)
                    requestAnimationFrame(scrollTextareaIntoView)
                  }}
                  onBlur={() => setIsTextareaFocused(false)}
                  placeholder={
                    isActiveAgentStreaming()
                      ? composerHasText()
                        ? "Queue a follow-up..."
                        : activeQueuedCount() > 0
                          ? `${activeQueuedCount()} queued`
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
                      : isActiveAgentStreaming() && !composerHasText()
                        ? 0.85
                        : 1,
                    cursor: isUploading() ? "not-allowed" : "text",
                  }}
                />
              </div>

              {/* Model-dependent chrome (attach buttons, model button, send).
                  Wrapped in its OWN inner <Suspense> so a cold/idle-pending
                  model-details read here suspends CONTAINED — it can never reach
                  the composer's ChatFeed boundary and unmount the textarea
                  sibling above (the focus-loss / caret-jump bug). */}
              <Suspense
                fallback={<div class="h-10 w-full" aria-hidden="true" />}
              >
                <Show
                  when={!isVoiceRecording()}
                  fallback={
                    <InlineVoiceRecorder
                      audioAttachmentDisabledReason={audioInputDisabledReason()}
                      onAttachAudio={handleVoiceAttachAudio}
                      onTranscribe={handleVoiceTranscribe}
                      onCancel={() => setIsVoiceRecording(false)}
                    />
                  }
                >
                  <div
                    data-testid="composer-action-row"
                    class="composer-action-row flex items-center justify-between gap-2 w-full relative"
                  >
                    <div
                      data-testid="composer-leading-actions"
                      class="flex min-w-0 flex-1 items-center gap-1.5"
                    >
                      <Show
                        when={!shouldUseCompactMediaControls && hasCamera()}
                      >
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
                            disabled={!!mediaInputDisabledReason()}
                            aria-label="Add media"
                            class="h-10 w-10 rounded-full bg-card ring-1 ring-border shadow-sm shadow-paper hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                            onPointerDown={vibrateLight}
                          >
                            <Paperclip class="h-5 w-5" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start">
                          <Show
                            when={shouldUseCompactMediaControls && hasCamera()}
                          >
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
                            disabled={!!fileInputDisabledReason()}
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
                              shouldAdaptPhoneModelButton()
                                ? "w-auto"
                                : "w-full"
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
                              <Show
                                when={fusionActive()}
                                fallback={
                                  <>
                                    <Switch>
                                      <Match
                                        when={
                                          currentModelButtonState() ===
                                          "loading"
                                        }
                                      >
                                        <Loader2
                                          class="h-5 w-5 shrink-0 animate-spin"
                                          aria-hidden="true"
                                        />
                                      </Match>
                                      <Match
                                        when={
                                          currentModelButtonState() === "error"
                                        }
                                      >
                                        <AlertTriangle
                                          class="h-5 w-5 shrink-0"
                                          aria-hidden="true"
                                        />
                                      </Match>
                                      <Match
                                        when={
                                          currentModelButtonState() === "ready"
                                        }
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
                                  </>
                                }
                              >
                                <Layers
                                  class="h-5 w-5 shrink-0 text-primary"
                                  aria-hidden="true"
                                />
                                <span class="min-w-0 truncate font-medium">
                                  Fusion · {fusion.count()}
                                </span>
                              </Show>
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
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={toggleMemoryRecall}
                            aria-label={
                              memoryRecallEnabled()
                                ? "Memory recall on"
                                : "Memory recall off"
                            }
                            aria-pressed={memoryRecallEnabled()}
                            class={cn(
                              "h-11 w-11 sm:h-10 sm:w-10 rounded-full bg-card ring-1 ring-border shadow-sm shadow-paper hover:scale-110 hover:ring-primary hover:shadow-md transition-all",
                              !memoryRecallEnabled() &&
                                "text-muted-foreground/60 ring-dashed"
                            )}
                            onPointerDown={vibrateLight}
                          >
                            <Brain
                              class={cn(
                                "h-5 w-5",
                                !memoryRecallEnabled() && "opacity-50"
                              )}
                              aria-hidden="true"
                            />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent class="max-w-[calc(100vw-1rem)] whitespace-normal">
                          {memoryRecallEnabled()
                            ? MEMORY_RECALL_ON_MESSAGE
                            : MEMORY_RECALL_OFF_MESSAGE}
                        </TooltipContent>
                      </Tooltip>

                      <Show when={hasAudioInput()}>
                        <Show
                          when={shouldUseCompactMediaControls}
                          fallback={
                            <>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    onClick={startLiveMode}
                                    disabled={
                                      isUploading() || isWaitingForResponse()
                                    }
                                    aria-label="Live mode"
                                    class="h-10 w-10 rounded-full bg-card ring-1 ring-border shadow-sm shadow-paper hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                                    onPointerDown={vibrateLight}
                                  >
                                    <PhoneCall class="h-5 w-5" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>
                                  {isUploading()
                                    ? "Uploading files..."
                                    : isWaitingForResponse()
                                      ? "Waiting for response..."
                                      : "Live mode"}
                                </TooltipContent>
                              </Tooltip>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    onClick={startVoiceRecording}
                                    disabled={isUploading()}
                                    aria-label="Audio message"
                                    class="h-10 w-10 rounded-full bg-card ring-1 ring-border shadow-sm shadow-paper hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                                    onPointerDown={vibrateLight}
                                  >
                                    <Mic class="h-5 w-5" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>
                                  {isUploading()
                                    ? "Uploading files..."
                                    : "Audio message"}
                                </TooltipContent>
                              </Tooltip>
                            </>
                          }
                        >
                          <DropdownMenu>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <DropdownMenuTrigger
                                  disabled={isUploading()}
                                  aria-label="Voice options"
                                  class="inline-flex h-10 w-10 items-center justify-center rounded-full bg-card ring-1 ring-border shadow-sm shadow-paper hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                                  onPointerDown={vibrateLight}
                                >
                                  <Mic class="h-5 w-5" />
                                </DropdownMenuTrigger>
                              </TooltipTrigger>
                              <TooltipContent>
                                {isUploading()
                                  ? "Uploading files..."
                                  : "Voice options"}
                              </TooltipContent>
                            </Tooltip>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                onClick={startLiveMode}
                                disabled={
                                  isUploading() || isWaitingForResponse()
                                }
                                onPointerDown={vibrateLight}
                                class="h-12"
                              >
                                <PhoneCall class="mr-2 h-4 w-4" />
                                <span>Live Mode</span>
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onClick={startVoiceRecording}
                                disabled={isUploading()}
                                onPointerDown={vibrateLight}
                                class="h-12"
                              >
                                <Mic class="mr-2 h-4 w-4" />
                                <span>Audio message</span>
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </Show>
                      </Show>

                      {/* Send / Stop / Queue button. Stop only shows while the
                        active agent streams AND the composer is empty; a typed
                        follow-up during a stream turns Send into Queue (same
                        icon, handleSubmit auto-enqueues). */}
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Show
                            when={
                              isActiveAgentStreaming() && !composerHasText()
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
                                      : isActiveAgentStreaming()
                                        ? "Queue message"
                                        : editingMessage()
                                          ? "Save message edit"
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
                              Buy credits or add an API key
                            </Match>
                            <Match when={isAuthLoading()}>Signing in...</Match>
                            <Match when={isUploading()}>
                              Uploading files...
                            </Match>
                            <Match
                              when={
                                isActiveAgentStreaming() && !composerHasText()
                              }
                            >
                              Stop generation
                            </Match>
                            <Match when={isActiveAgentStreaming()}>
                              Queue message
                            </Match>
                            <Match when={editingMessage()}>
                              Save message edit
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
                  accept={
                    docxEnabled()
                      ? "application/pdf,text/markdown,text/x-markdown,text/csv,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.pdf,.md,.markdown,.mdown,.csv,.docx"
                      : "application/pdf,text/markdown,text/x-markdown,text/csv,.pdf,.md,.markdown,.mdown,.csv"
                  }
                  style={{ display: "none" }}
                  disabled={!!fileInputDisabledReason()}
                  onInput={(event) => void handleDocumentUpload(event)}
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
              </Suspense>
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

      {/* Lazily mount the model catalog modal only while open. When mounted
          while closed, its catalog queries can suspend during New Chat surface
          restoration and tear down the app-wide shell. */}
      <Show when={isModelSwitchOpen()}>
        <Suspense fallback={null}>
          <ModelSwitchModal
            isOpen
            onClose={closeModelSwitch}
            returnFocusTo={modelSwitchReturnFocusTo()}
          />
        </Suspense>
      </Show>
    </div>
  )
}
