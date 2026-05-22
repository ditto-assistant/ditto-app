import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  AlertTriangle,
  AudioLines,
  Bot,
  Camera,
  FileText,
  Image,
  KeyRound,
  ListPlus,
  Loader2,
  Mic,
  Paperclip,
  SendHorizonal,
  Square,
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
import {
  type AgentChatEvent,
  type AgentChatHistory,
  type AgentChatQueueSummary,
  type AgentChatQueueSummaryList,
  claimAgentChatMessages,
  enqueueAgentChatMessage,
  listAgentChatMessages,
  updateAgentChatMessageStatus,
} from "@/api/agentChat"
import { AgentArtifactSchema } from "@/api/agentArtifacts"
import {
  type ArtifactPresentedEventData,
  cancelPrompt,
  getStreamStatus,
  prompt,
  type PromptV2Content,
} from "@/api/LLM"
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
import { Textarea } from "@/components/ui/textarea"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useLiveMode } from "@/contexts/LiveModeContext"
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
import { isArtifactAssistantStreamActive } from "@/lib/artifactAssistantStream"
import { parseDittoLink } from "@/lib/ditto-links"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { dispatchMemoryUpdated } from "@/lib/memoryEvents"
import { getPlatformInfo } from "@/lib/platform"
import {
  cn,
  isAudioFile,
  isImageFile,
  isMarkdownFile,
  isPDFFile,
  validateFileSizeCallback,
} from "@/lib/utils"
import { getModelIcon } from "@/lib/vendor-utils"
import { useSimulatorGate } from "@/simulator/useSimulatorGate"
import type { AudioMimeType } from "@/types/content"
import {
  getErrorStatus,
  hasErrorStatus,
  isPaymentRequiredError,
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
  const [isQueueingMessage, setIsQueueingMessage] = createSignal(false)
  const [drainingQueuedFollowups, setDrainingQueuedFollowups] = createStore<
    Record<string, boolean | undefined>
  >({})
  const [autoDrainQueuedCounts, setAutoDrainQueuedCounts] = createStore<
    Record<string, number | undefined>
  >({})
  const [queuedFollowupCounts, setQueuedFollowupCounts] = createStore<
    Record<string, number>
  >({})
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
  const {
    setRollbackData,
    addOptimisticMessage,
    updateOptimisticResponse,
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
    streamingAssistant,
  } = useConversationHistory()
  const { activeAgentId, activeThreadId, setActiveThreadId } = useThreads()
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
  } = useComposeContext()
  const { user: authUser, isLoading: isAuthLoading } = useAuth()
  const [localStreamSessions, setLocalStreamSessions] = createStore<
    Record<string, boolean | undefined>
  >({})
  const sessionKey = (threadId?: string | null) => threadId ?? "main"
  const activeSessionKey = createMemo(() => sessionKey(activeThreadId()))
  const isLocalThreadStreamActive = () =>
    localStreamSessions[activeSessionKey()] === true
  const isAnyLocalThreadStreamActive = () =>
    Object.values(localStreamSessions).some(Boolean)
  const setLocalThreadStreamActive = (
    threadId: string | null | undefined,
    active: boolean
  ) => setLocalStreamSessions(sessionKey(threadId), active ? true : undefined)
  const isCurrentThreadStreaming = () => {
    if (typeof streamingAssistant === "function" && streamingAssistant()) {
      return true
    }
    if (isLocalThreadStreamActive()) return true
    if (activeThreadId() !== null) return false
    if (isAnyLocalThreadStreamActive()) return false
    return isWaitingForResponse()
  }
  const activeQueueKey = createMemo(() => {
    const threadId = activeThreadId() ?? "main"
    const agentId = activeAgentId() ?? activeThreadId() ?? "main"
    return `${agentId}:${threadId}`
  })
  const activeQueueIdentity = createMemo(() => {
    const threadId = activeThreadId() ?? "main"
    const agentId = activeAgentId() ?? activeThreadId() ?? "main"
    return { agentId, threadId }
  })
  const clearOptimisticQueuedFollowups = (agentId: string, threadId: string) =>
    setQueuedFollowupCounts(`${agentId}:${threadId}`, 0)
  const queueDrainKey = (agentId: string, threadId: string) =>
    `${agentId}:${threadId}`
  const invalidateAgentChatQueueState = (agentId: string, threadId: string) => {
    void queryClient.invalidateQueries({
      queryKey: ["agent-chat-messages", agentId, threadId],
    })
    void queryClient.invalidateQueries({
      queryKey: ["agent-chat-queue-summary"],
    })
  }
  const updateAgentChatMessageStatusCache = (
    agentId: string,
    threadId: string,
    messageID: string,
    status: AgentChatEvent["status"]
  ) => {
    if (!messageID) return
    queryClient.setQueryData<AgentChatHistory>(
      ["agent-chat-messages", agentId, threadId],
      (history) => {
        if (!history) return history
        return {
          ...history,
          items: history.items.map((item) =>
            item.type === "message" && item.messageID === messageID
              ? {
                  ...item,
                  status,
                  updatedAt: new Date().toISOString(),
                }
              : item
          ),
        }
      }
    )
  }
  const updateAgentChatQueueSummaryCache = (
    agentId: string,
    threadId: string,
    delta: {
      queued?: number
      running?: number
      waiting?: number
      approvals?: number
    }
  ) => {
    const updateList = (list: AgentChatQueueSummaryList | undefined) => {
      const now = new Date().toISOString()
      const currentItems = list?.items ?? []
      const existing = currentItems.find(
        (item) => item.agentID === agentId && item.threadID === threadId
      )
      const next = {
        agentID: agentId,
        agentTitle: existing?.agentTitle || agentId,
        threadID: threadId,
        queuedCount: Math.max(
          0,
          (existing?.queuedCount ?? 0) + (delta.queued ?? 0)
        ),
        runningCount: Math.max(
          0,
          (existing?.runningCount ?? 0) + (delta.running ?? 0)
        ),
        waitingCount: Math.max(
          0,
          (existing?.waitingCount ?? 0) + (delta.waiting ?? 0)
        ),
        pendingPermissionCount: Math.max(
          0,
          (existing?.pendingPermissionCount ?? 0) + (delta.approvals ?? 0)
        ),
        lastActivityAt: now,
      }
      const activeTotal =
        next.queuedCount +
        next.runningCount +
        next.waitingCount +
        next.pendingPermissionCount
      const items = existing
        ? currentItems.map((item) =>
            item.agentID === agentId && item.threadID === threadId ? next : item
          )
        : [...currentItems, next]
      return {
        items: items
          .filter(
            (item) =>
              item.agentID !== agentId ||
              item.threadID !== threadId ||
              activeTotal > 0
          )
          .sort((left, right) =>
            right.lastActivityAt.localeCompare(left.lastActivityAt)
          ),
      }
    }
    queryClient.setQueryData<AgentChatQueueSummaryList>(
      ["agent-chat-queue-summary"],
      updateList
    )
    queryClient.setQueryData<AgentChatQueueSummaryList>(
      ["agent-chat-queue-summary", agentId],
      updateList
    )
  }
  const setAgentChatQueueSummaryCache = (
    agentId: string,
    threadId: string,
    counts: Partial<
      Pick<
        AgentChatQueueSummary,
        | "queuedCount"
        | "runningCount"
        | "waitingCount"
        | "pendingPermissionCount"
      >
    >
  ) => {
    const updateList = (list: AgentChatQueueSummaryList | undefined) => {
      const currentItems = list?.items ?? []
      const existing = currentItems.find(
        (item) => item.agentID === agentId && item.threadID === threadId
      )
      if (!existing) return list
      const next = {
        ...existing,
        ...counts,
        lastActivityAt: new Date().toISOString(),
      }
      const activeTotal =
        next.queuedCount +
        next.runningCount +
        next.waitingCount +
        next.pendingPermissionCount
      return {
        items: currentItems
          .map((item) =>
            item.agentID === agentId && item.threadID === threadId ? next : item
          )
          .filter(
            (item) =>
              item.agentID !== agentId ||
              item.threadID !== threadId ||
              activeTotal > 0
          )
          .sort((left, right) =>
            right.lastActivityAt.localeCompare(left.lastActivityAt)
          ),
      }
    }
    queryClient.setQueryData<AgentChatQueueSummaryList>(
      ["agent-chat-queue-summary"],
      updateList
    )
    queryClient.setQueryData<AgentChatQueueSummaryList>(
      ["agent-chat-queue-summary", agentId],
      updateList
    )
  }
  const agentChatMessagesQuery = useQuery(() => {
    const identity = activeQueueIdentity()
    return {
      queryKey: ["agent-chat-messages", identity.agentId, identity.threadId],
      queryFn: () => listAgentChatMessages(identity.agentId, identity.threadId),
      enabled: !!authUser()?.uid,
      staleTime: 5000,
      refetchInterval: isCurrentThreadStreaming() ? 4000 : false,
    }
  })
  const durableQueuedFollowupCount = () =>
    agentChatMessagesQuery.data?.items.filter(
      (item) => item.status === "queued"
    ).length ?? 0
  const durableRunningFollowupCount = () =>
    agentChatMessagesQuery.data?.items.filter(
      (item) => item.status === "running"
    ).length ?? 0
  const durableWaitingFollowupCount = () =>
    agentChatMessagesQuery.data?.items.filter(
      (item) => item.status === "waiting_permission"
    ).length ?? 0
  const queuedFollowupCount = () =>
    Math.max(
      durableQueuedFollowupCount(),
      queuedFollowupCounts[activeQueueKey()] ?? 0
    )
  const activeAgentQueueStatusText = () => {
    const parts = [
      queuedFollowupCount() > 0 && `${queuedFollowupCount()} queued`,
      durableRunningFollowupCount() > 0 &&
        `${durableRunningFollowupCount()} running`,
      durableWaitingFollowupCount() > 0 &&
        `${durableWaitingFollowupCount()} waiting for approval`,
    ].filter(Boolean)
    if (parts.length === 0) return ""
    return `${parts.join(" · ")} for this agent`
  }

  createEffect(() => {
    const identity = activeQueueIdentity()
    if (isCurrentThreadStreaming()) return
    clearOptimisticQueuedFollowups(identity.agentId, identity.threadId)
  })

  const modal = useModal()
  const openUsageTab = () => {
    setSettingsSurfaceTab("usage")
    requestSettings()
  }
  const user = useUser()
  const [paymentError, setPaymentError] = createSignal(false)
  const { gate, isSimulator } = useSimulatorGate()
  const { info: cameraInfo } = useCameraAvailability()
  const hasCamera = () => cameraInfo().hasCamera
  const isPhoneComposer = createMemo(() => isMobile && !isTablet)
  const shouldAdaptPhoneModelButton = createMemo(
    () => isPhoneComposer() && (isIOS || isAndroid)
  )
  const modelButtonMaxWidth = createMemo(() => {
    if (!isPhoneComposer()) return "14rem"
    return undefined
  })
  const { isSupported: isReadAloudSupported, currentPairId } = useReadAloud()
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
  const pendingFocusTimeouts = new Set<number>()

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

    const listKey = agentArtifactKeys.list(agentId)
    queryClient.invalidateQueries({ queryKey: listKey })
    queryClient.invalidateQueries({
      queryKey: agentArtifactKeys.detail(agentId, artifactId),
    })
    viewArtifact(artifactId)
  }

  // Track local SSE streams by thread so one active response does not lock the
  // composer or polling state for every other agent thread.
  // Check stream status using query with placeholder data (non-blocking)
  // Only disabled when THIS device is streaming (has SSE connection)
  // Other devices need to keep polling to detect stream completion
  const streamStatusQuery = useQuery(() => ({
    queryKey: ["stream-status", authUser()?.uid, activeThreadId() ?? "main"],
    queryFn: () => getStreamStatus(authUser()!.uid, activeThreadId()),
    enabled: !!authUser()?.uid && !isLocalThreadStreamActive(),
    placeholderData: { isStreaming: false }, // Non-blocking fallback
    refetchInterval: 4000, // Poll for cross-device stream detection
    refetchIntervalInBackground: false, // Don't poll when tab is hidden
  }))

  // Sync stream status from backend polling
  // - Detects streams started on other devices
  // - Handles completion for streams detected via polling
  createEffect(
    on(
      () => !streamStatusQuery.isLoading && streamStatusQuery.data,
      (status) => {
        if (!status) return
        // Skip placeholder data - only react to real backend responses
        if (streamStatusQuery.isPlaceholderData) return
        if (isArtifactAssistantStreamActive()) return
        // Detect active stream (started on this or another device)
        if (status.isStreaming && !isCurrentThreadStreaming()) {
          setIsWaitingForResponse(true)
        }
        // Reset state when stream completes (for streams detected via polling)
        // Local streams handle completion via SSE callback, but this also fires
        // which is fine - idempotent state reset
        if (
          !status.isStreaming &&
          isCurrentThreadStreaming() &&
          !isLocalThreadStreamActive()
        ) {
          const identity = activeQueueIdentity()
          setIsWaitingForResponse(false)
          clearOptimisticQueuedFollowups(identity.agentId, identity.threadId)
          invalidateAgentChatQueueState(identity.agentId, identity.threadId)
          // Keep the durable queue badges live without refetching the
          // conversation message list, which would reset scrollTop.
        }
      },
      { defer: true } // Don't run on initial mount before query fetches
    )
  )

  const handleStopGeneration = () => {
    if (isArtifactAssistantStreamActive()) return
    if (isCurrentThreadStreaming()) {
      const threadId = activeThreadId()
      cancelPrompt(threadId)
      setLocalThreadStreamActive(threadId, false)
      const targetAgentId = activeAgentId() ?? threadId ?? "main"
      const targetThreadId = threadId ?? "main"
      clearOptimisticQueuedFollowups(targetAgentId, targetThreadId)
      invalidateAgentChatQueueState(targetAgentId, targetThreadId)
      const restoredData = rollbackOptimisticMessage(threadId)
      if (restoredData) {
        setMessage(restoredData.messageText)
        setImages(restoredData.images)
        setDocuments(restoredData.documents)
        setAudios(restoredData.audios)
        toast.info("Response stopped. Your message has been restored.")
      } else {
        toast.info("Response generation stopped")
      }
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
    if (isQueueingMessage()) return
    const text = message().trim()
    if (!text) return
    if (images().length > 0 || documents().length > 0 || audios().length > 0) {
      toast.error("Send attachments after the current response finishes")
      return
    }
    const userID = authUser()?.uid
    if (!userID) {
      toast.error("Please log in to send a message")
      return
    }
    const targetThreadId = activeThreadId() ?? "main"
    const targetAgentId = activeAgentId() ?? activeThreadId() ?? "main"
    setIsQueueingMessage(true)
    try {
      await enqueueAgentChatMessage(targetAgentId, targetThreadId, {
        clientMessageID: `composer-${Date.now()}-${Math.random()
          .toString(36)
          .slice(2)}`,
        content: text,
        metadata: {
          source: "chat-composer-followup",
          queuedWhileStreaming: true,
          threadId: targetThreadId,
          agentId: targetAgentId,
        },
      })
      setMessage("")
      setQueuedFollowupCounts(
        `${targetAgentId}:${targetThreadId}`,
        (count = 0) => count + 1
      )
      updateAgentChatQueueSummaryCache(targetAgentId, targetThreadId, {
        queued: 1,
      })
      invalidateAgentChatQueueState(targetAgentId, targetThreadId)
      toast.success("Queued for this agent")
    } catch (error) {
      console.error("Failed to queue follow-up message:", error)
      toast.error("Failed to queue message")
    } finally {
      setIsQueueingMessage(false)
    }
  }

  const runPromptInput = (
    input: PromptV2Content[],
    targetThreadId: string | null,
    targetAgentId: string | null | undefined
  ) =>
    prompt({
      input,
      sessionId: targetThreadId,
      agentId: targetAgentId,
      textCallback:
        targetThreadId === null
          ? updateOptimisticResponse
          : (chunk) => updateOptimisticResponse(chunk, targetThreadId),
      onPairID: (id) => {
        if (targetThreadId === null) finalizeOptimisticMessage(id)
        else finalizeOptimisticMessage(id, targetThreadId)
      },
      onImagePartial: (toolCallId, index, b64) => {
        if (targetThreadId === null) setImagePartial(toolCallId, index, b64)
        else setImagePartial(toolCallId, index, b64, targetThreadId)
      },
      onImageCompleted: (toolCallId, url, title) => {
        if (targetThreadId === null) setImageCompleted(toolCallId, url, title)
        else setImageCompleted(toolCallId, url, title, {}, targetThreadId)
      },
      onToolCalls:
        targetThreadId === null
          ? addToolCalls
          : (toolCalls) => addToolCalls(toolCalls, targetThreadId),
      onToolCallProgress: (toolCallData) => {
        if (toolCallData.type === "image_preview") {
          const tcId = String(toolCallData.id || "")
          const index = Number(toolCallData.index ?? 0)
          const b64 = String(toolCallData.b64 || "")
          if (!Number.isNaN(index) && b64) {
            if (targetThreadId === null) setImagePartial(tcId, index, b64)
            else setImagePartial(tcId, index, b64, targetThreadId)
          }
          return
        }
        if (targetThreadId === null) addToolCallProgress(toolCallData)
        else addToolCallProgress(toolCallData, targetThreadId)
      },
      onToolCallCompleted: (id, name) => {
        if (targetThreadId === null) addToolCallCompleted(id, name)
        else addToolCallCompleted(id, name, targetThreadId)
      },
      onToolResult: (toolResult) => {
        if (targetThreadId === null) addToolResult(toolResult)
        else addToolResult(toolResult, targetThreadId)
      },
      onArtifactPresented: handleArtifactPresented,
      onReasoningContent: (content) => {
        if (targetThreadId === null) addReasoningContent(content)
        else addReasoningContent(content, targetThreadId)
      },
      onReasoningComplete: () => {
        if (targetThreadId === null) setReasoningComplete()
        else setReasoningComplete(targetThreadId)
      },
      onSeedMemories: (seedMemories) => {
        if (targetThreadId === null) addSeedMemories(seedMemories)
        else addSeedMemories(seedMemories, targetThreadId)
      },
    })

  const drainQueuedFollowups = async (
    targetAgentId: string,
    targetThreadId: string
  ) => {
    const drainKey = queueDrainKey(targetAgentId, targetThreadId)
    if (drainingQueuedFollowups[drainKey]) return
    setDrainingQueuedFollowups(drainKey, true)
    try {
      for (;;) {
        const claimed = await claimAgentChatMessages({
          agentId: targetAgentId,
          threadId: targetThreadId,
          limit: 1,
        })
        const next = claimed.items.find(
          (item) => item.type === "message" && item.status === "running"
        )
        if (!next?.messageID || !next.content.trim()) {
          setAgentChatQueueSummaryCache(targetAgentId, targetThreadId, {
            queuedCount: 0,
          })
          invalidateAgentChatQueueState(targetAgentId, targetThreadId)
          return
        }
        updateAgentChatMessageStatusCache(
          targetAgentId,
          targetThreadId,
          next.messageID,
          "running"
        )
        updateAgentChatQueueSummaryCache(targetAgentId, targetThreadId, {
          queued: -1,
          running: 1,
        })
        const promptInput: PromptV2Content[] = [
          { type: "text", content: next.content },
        ]
        addOptimisticMessage(promptInput, targetThreadId)
        setLocalThreadStreamActive(targetThreadId, true)
        setIsWaitingForResponse(true)
        try {
          await runPromptInput(promptInput, targetThreadId, targetAgentId)
          await updateAgentChatMessageStatus({
            agentId: targetAgentId,
            threadId: targetThreadId,
            messageID: next.messageID,
            status: "completed",
          })
          updateAgentChatMessageStatusCache(
            targetAgentId,
            targetThreadId,
            next.messageID,
            "completed"
          )
          updateAgentChatQueueSummaryCache(targetAgentId, targetThreadId, {
            running: -1,
          })
        } catch (error) {
          await updateAgentChatMessageStatus({
            agentId: targetAgentId,
            threadId: targetThreadId,
            messageID: next.messageID,
            status: "failed",
          })
          updateAgentChatMessageStatusCache(
            targetAgentId,
            targetThreadId,
            next.messageID,
            "failed"
          )
          updateAgentChatQueueSummaryCache(targetAgentId, targetThreadId, {
            running: -1,
          })
          console.error("Failed to process queued follow-up:", error)
          toast.error("Failed to process queued follow-up")
          return
        } finally {
          setLocalThreadStreamActive(targetThreadId, false)
          setIsWaitingForResponse(false)
          clearOptimisticQueuedFollowups(targetAgentId, targetThreadId)
          invalidateAgentChatQueueState(targetAgentId, targetThreadId)
        }
      }
    } finally {
      setAutoDrainQueuedCounts(drainKey, undefined)
      setDrainingQueuedFollowups(drainKey, undefined)
    }
  }

  createEffect(() => {
    const identity = activeQueueIdentity()
    const drainKey = queueDrainKey(identity.agentId, identity.threadId)
    const queuedCount = durableQueuedFollowupCount()
    if (queuedCount === 0) {
      setAutoDrainQueuedCounts(drainKey, undefined)
      return
    }
    if (
      showSalesPitch() ||
      isCurrentThreadStreaming() ||
      autoDrainQueuedCounts[drainKey] === queuedCount ||
      durableRunningFollowupCount() > 0 ||
      durableWaitingFollowupCount() > 0
    ) {
      return
    }
    setAutoDrainQueuedCounts(drainKey, queuedCount)
    void drainQueuedFollowups(identity.agentId, identity.threadId)
  })

  const handleSubmit = async (event?: Event) => {
    if (event) event.preventDefault()
    if (isCurrentThreadStreaming()) {
      await queueFollowupMessage()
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
    setIsWaitingForResponse(true)
    blurTextareaOnMobile()
    const messageText = message()
    const pendingThreadId = beforeSubmit()
    const targetThreadId =
      pendingThreadId === undefined ? activeThreadId() : pendingThreadId
    const targetAgentId = activeAgentId() ?? targetThreadId ?? "main"
    const shouldActivateTargetThread = targetThreadId !== activeThreadId()
    setLocalThreadStreamActive(targetThreadId, true)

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
    const rollbackData = {
      messageText,
      images: [...images()],
      documents: [...documents()],
      audios: [...audios()],
    }
    if (targetThreadId === null) setRollbackData(rollbackData)
    else setRollbackData(rollbackData, targetThreadId)

    try {
      const { uploadedImageURIs, uploadedDocURIs, uploadedAudioURIs } =
        await uploadFiles({
          images: images(),
          documents: documents(),
          audios: audios(),
        })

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
        ...uploadedAudioURIs.map(({ url, originalFilename, contentType }) => ({
          type: contentType as AudioMimeType,
          content: url,
          originalFilename,
        }))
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
        ...uploadedAudioURIs.map(({ url, originalFilename, contentType }) => ({
          type: contentType as AudioMimeType,
          content: url,
          originalFilename,
        }))
      )

      await runPromptInput(input, targetThreadId, targetAgentId)

      // Immediately reset waiting state when prompt completes
      setLocalThreadStreamActive(targetThreadId, false)
      setIsWaitingForResponse(false)
      clearOptimisticQueuedFollowups(targetAgentId, targetThreadId ?? "main")
      invalidateAgentChatQueueState(targetAgentId, targetThreadId ?? "main")
      scheduleTextareaFocus()
      if (targetThreadId === null) setRollbackData(null)
      else setRollbackData(null, targetThreadId)

      // Refetch user to update balance display after token spend
      if (!user.isLoading) {
        user.refetch()
      }
      // Invalidate conversation count so frontend stays in sync
      dispatchMemoryUpdated({ action: "created" })
      await drainQueuedFollowups(targetAgentId, targetThreadId ?? "main")
    } catch (error) {
      if (isPaymentRequiredError(error)) {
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
        setLocalThreadStreamActive(targetThreadId, false)
        setIsWaitingForResponse(false)
        clearOptimisticQueuedFollowups(targetAgentId, targetThreadId ?? "main")
        invalidateAgentChatQueueState(targetAgentId, targetThreadId ?? "main")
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
        setLocalThreadStreamActive(targetThreadId, false)
        setIsWaitingForResponse(false)
        clearOptimisticQueuedFollowups(targetAgentId, targetThreadId ?? "main")
        invalidateAgentChatQueueState(targetAgentId, targetThreadId ?? "main")
        if (!user.isLoading) {
          user.refetch()
        }
      }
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
    setMessage(e.currentTarget.value)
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

    if (isUploading() || isCurrentThreadStreaming()) return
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
    if (!isUploading() && !isCurrentThreadStreaming()) {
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
    if (!isUploading() && !isCurrentThreadStreaming()) {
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

    if (isUploading() || isCurrentThreadStreaming()) {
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

  const shouldAutoFocusTextarea = () => !isMobile || isPWA
  const shouldUseMobilePwaAutofocus = () => (isMobile || isTablet) && isPWA

  const focusTextarea = () => {
    if (
      !shouldAutoFocusTextarea() ||
      !textAreaRef ||
      isUploading() ||
      showSalesPitch()
    )
      return
    if (document.visibilityState === "hidden") return
    textAreaRef.focus({ preventScroll: true })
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
        scheduleTextareaFocus()
      }
    }

    registerReturnFocusCallback(() => {
      scheduleTextareaFocus()
    })

    scheduleTextareaFocus()
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("focus", scheduleTextareaFocus)
    window.addEventListener("pageshow", scheduleTextareaFocus)

    onCleanup(() => {
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener("focus", scheduleTextareaFocus)
      window.removeEventListener("pageshow", scheduleTextareaFocus)
      clearPendingFocusTimeouts()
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
                    Add an API Key
                  </CardTitle>
                </CardHeader>
                <CardContent class="p-3 pt-1 pb-2 text-sm">
                  Connect OpenRouter to keep using{" "}
                  <Badge variant="outline" class="font-medium ml-1">
                    {preferences.preferences?.mainModel || ""}
                  </Badge>
                </CardContent>
                <CardFooter class="p-3 pt-0">
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    class="w-full justify-start"
                    onClick={openUsageTab}
                  >
                    <KeyRound class="mr-2 h-4 w-4" />
                    API Keys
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

              <div class="relative w-full mb-2">
                <Textarea
                  ref={textAreaRef}
                  autofocus={shouldUseMobilePwaAutofocus()}
                  onKeyDown={handleKeyDown}
                  value={message()}
                  onInput={handleTextareaChange}
                  placeholder={
                    isCurrentThreadStreaming()
                      ? "Queue a follow-up for this agent..."
                      : "Message Ditto"
                  }
                  disabled={isUploading()}
                  class={textareaClass()}
                  style={{
                    "background-color":
                      effectiveTheme() === "light" ? "var(--card)" : undefined,
                    opacity: isUploading()
                      ? 0.6
                      : isCurrentThreadStreaming()
                        ? 0.85
                        : 1,
                    cursor: isUploading() ? "not-allowed" : "text",
                  }}
                />
              </div>

              <Show when={activeAgentQueueStatusText()}>
                <div
                  class="mb-2 flex items-center gap-1.5 px-1 text-xs text-muted-foreground"
                  role="status"
                  aria-live="polite"
                >
                  <ListPlus class="h-3.5 w-3.5 text-primary" />
                  <span>{activeAgentQueueStatusText()}</span>
                </div>
              </Show>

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
                    <Show when={hasCamera()}>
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

                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={handleGalleryClick}
                          disabled={!!imageInputDisabledReason()}
                          aria-label="Attach photo"
                          class="h-10 w-10 rounded-full bg-card ring-1 ring-border shadow-sm shadow-paper hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                          onPointerDown={vibrateLight}
                        >
                          <Image class="h-5 w-5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        {imageInputDisabledReason() || "Photo"}
                      </TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={handleDocumentClick}
                          disabled={isUploading()}
                          aria-label="Attach document"
                          class="h-10 w-10 rounded-full bg-card ring-1 ring-border shadow-sm shadow-paper hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                          onPointerDown={vibrateLight}
                        >
                          <FileText class="h-5 w-5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Document</TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={handleAudioClick}
                          disabled={!!audioInputDisabledReason()}
                          aria-label="Attach audio"
                          class="h-10 w-10 rounded-full bg-card ring-1 ring-border shadow-sm shadow-paper hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                          onPointerDown={vibrateLight}
                        >
                          <AudioLines class="h-5 w-5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        {audioInputDisabledReason() || "Audio"}
                      </TooltipContent>
                    </Tooltip>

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
                          disabled={isUploading() || isCurrentThreadStreaming()}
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
                          : isCurrentThreadStreaming()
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
                          when={isCurrentThreadStreaming()}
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
                                    : "Send message"
                              }
                              class="h-10 w-10 p-0 rounded-full border-none ring-1 ring-border shadow-sm shadow-paper hover:scale-110 hover:ring-primary hover:shadow-md transition-all bg-card hover:bg-card/90 focus:bg-card/90 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                              onPointerDown={handleSendPointerDown}
                            >
                              <SendHorizonal class="h-5 w-5" />
                            </Button>
                          }
                        >
                          <div class="flex items-center gap-1.5">
                            <Show when={message().trim().length > 0}>
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => queueFollowupMessage()}
                                disabled={
                                  showSalesPitch() ||
                                  isUploading() ||
                                  isAuthLoading() ||
                                  isQueueingMessage()
                                }
                                aria-label={
                                  isQueueingMessage()
                                    ? "Queueing message..."
                                    : "Queue message"
                                }
                                class="h-10 w-10 rounded-full bg-card ring-1 ring-primary/40 shadow-sm shadow-paper hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                                onPointerDown={handleSendPointerDown}
                              >
                                <Show
                                  when={isQueueingMessage()}
                                  fallback={<ListPlus class="h-5 w-5" />}
                                >
                                  <Loader2 class="h-5 w-5 animate-spin" />
                                </Show>
                              </Button>
                            </Show>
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
                          </div>
                        </Show>
                      </TooltipTrigger>
                      <TooltipContent>
                        <Switch fallback={<>Send message</>}>
                          <Match when={showSalesPitch()}>
                            Add an API key to use this model
                          </Match>
                          <Match when={isAuthLoading()}>Signing in...</Match>
                          <Match when={isUploading()}>Uploading files...</Match>
                          <Match when={isQueueingMessage()}>
                            Queueing message...
                          </Match>
                          <Match when={isCurrentThreadStreaming() && message()}>
                            Queue message
                          </Match>
                          <Match when={isCurrentThreadStreaming()}>
                            Stop generation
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
