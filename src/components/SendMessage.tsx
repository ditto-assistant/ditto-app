import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  AudioLines,
  Bot,
  Camera,
  CreditCard,
  Expand,
  FileText,
  Image,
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
import { useAuth } from "@/hooks/useAuth"
import { useAutoResizeTextarea } from "@/hooks/useAutoResizeTextarea"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useThreads } from "@/hooks/useThreads"
import { useCameraAvailability } from "@/hooks/useCameraAvailability"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useEnterKeyBehavior } from "@/hooks/useEnterKeyBehavior"
import { useMediaViewer } from "@/hooks/useImageViewer"
import { ModalId, useModal } from "@/hooks/useModal"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useReadAloud } from "@/hooks/useReadAloud"
import { useUser } from "@/hooks/useUser"
import { agentArtifactKeys } from "@/hooks/useAgentArtifacts"
import { track } from "@/lib/analytics"
import { hasLiveModeAccess } from "@/lib/billing-state"
import { parseDittoLink } from "@/lib/ditto-links"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { dispatchMemoryUpdated } from "@/lib/memoryEvents"
import { formatCentsAsUsd } from "@/lib/money"
import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
import { DITTO_SUBSCRIBE_URL } from "@/lib/urls"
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
  const liveMode = useLiveMode()
  const preferences = useModelPreferences()
  const { enterKeyBehavior } = useEnterKeyBehavior()
  // Reactive model name; keep as primitive for proper SolidJS reactivity.
  const currentModelName = () => preferences.preferences?.mainModel
  const { setMediaUrl } = useMediaViewer()
  const { effectiveTheme } = useTheme()
  const { isMobile, isTablet, isIOS, isPWA, safeAreaBottom } = getPlatformInfo()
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
  } = useComposeContext()
  const modal = useModal()
  const openTopUpModal = modal.createOpenHandler(ModalId.tokenCheckout)
  const { user: authUser, isLoading: isAuthLoading } = useAuth()
  const user = useUser()
  const [paymentError, setPaymentError] = createSignal(false)
  const { gate, isSimulator } = useSimulatorGate()
  const { info: cameraInfo } = useCameraAvailability()
  const hasCamera = () => cameraInfo().hasCamera
  const { isSupported: isReadAloudSupported, currentPairId } = useReadAloud()
  const showAudioControls = () => isReadAloudSupported() && currentPairId()
  const billing = createMemo(() => user.data?.billing)
  const liveModeAvailable = createMemo(() => hasLiveModeAccess(billing()))
  const topupPending = createMemo(() => !!billing()?.autoTopupPending)
  const pendingTopupAmount = createMemo(() =>
    formatCentsAsUsd(billing()?.autoTopupPendingAmountCents ?? 0)
  )
  const showSalesPitch = createMemo(() => {
    const balance = user.data?.balance ?? 1_000_000_000
    if (paymentError() || user.isLoading) return paymentError() && balance <= 0
    const freeRemaining = billing()?.freeMessagesRemaining ?? 0
    if (freeRemaining > 0) return false
    return balance <= 0
  })

  createEffect(() => {
    const b = billing()
    if (!paymentError() || !b) return
    if (b.autoTopupPending || b.creditBalanceUsd > 0) {
      setPaymentError(false)
    }
  })

  // Free-tier composer character limit. Only applies when billing mode is
  // "free"; paid users and legacy subscribers are unrestricted.
  const FREE_TIER_CHAR_LIMIT = 4000
  const FREE_TIER_CHAR_WARN_THRESHOLD = 3500

  const isFreeMode = createMemo(() => {
    if (user.isLoading) return false
    return user.data?.billing?.mode === "free"
  })
  const messageLength = createMemo(() => message().length)
  const freeTierCharsRemaining = createMemo(
    () => FREE_TIER_CHAR_LIMIT - messageLength()
  )
  const showCharCounter = createMemo(
    () => isFreeMode() && messageLength() > FREE_TIER_CHAR_WARN_THRESHOLD
  )
  const isOverCharLimit = createMemo(
    () => isFreeMode() && messageLength() > FREE_TIER_CHAR_LIMIT
  )

  const freeMessagesRemaining = createMemo(() => {
    if (user.isLoading) return null
    const billing = user.data?.billing
    if (!billing) return null
    const limit = billing.freeMessageLimit ?? 0
    if (limit <= 0) return null
    return Math.max(0, billing.freeMessagesRemaining ?? 0)
  })
  const freeMessagesExhausted = createMemo(() => {
    if (user.isLoading) return false
    const billing = user.data?.billing
    if (!billing || billing.mode !== "free") return false
    const limit = billing.freeMessageLimit ?? 0
    return limit > 0 && (billing.freeMessagesRemaining ?? 0) <= 0
  })

  // Transient floating credit burn animation shown above the composer when a
  // message response includes usage data. Cleared automatically after 1s.
  const [burnUsd, setBurnUsd] = createSignal<number | null>(null)
  const showCreditBurn = (usd: number) => {
    setBurnUsd(usd)
    window.setTimeout(() => {
      setBurnUsd((prev) => (prev === usd ? null : prev))
    }, 1100)
  }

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

  // Track if THIS device has an active SSE stream
  // Different from isWaitingForResponse which is UI state (loading indicator)
  // Query polling should continue when !isLocalStreamActive (other device may be streaming)
  const [isLocalStreamActive, setIsLocalStreamActive] = createSignal(false)
  // Check stream status using query with placeholder data (non-blocking)
  // Only disabled when THIS device is streaming (has SSE connection)
  // Other devices need to keep polling to detect stream completion
  const streamStatusQuery = useQuery(() => ({
    queryKey: ["stream-status", authUser()?.uid],
    queryFn: () => getStreamStatus(authUser()!.uid),
    enabled: !!authUser()?.uid && !isLocalStreamActive(),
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
          // No invalidateQueries here; the message is already in cache via
          // finalizeOptimisticMessage. A full refetch replaces all Memory
          // object references, causing SolidJS For to recreate the entire
          // DOM list and reset scrollTop to 0.
        }
      },
      { defer: true } // Don't run on initial mount before query fetches
    )
  )

  const handleStopGeneration = () => {
    if (isWaitingForResponse()) {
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

  const handleSubmit = async (event?: Event) => {
    if (event) event.preventDefault()
    if (isWaitingForResponse()) return
    if (isOverCharLimit()) {
      toast.error(
        `Shorten your message by ${
          messageLength() - FREE_TIER_CHAR_LIMIT
        } characters.`
      )
      return
    }
    if (freeMessagesExhausted()) {
      toast.error("Free messages used. Add credits to keep chatting.", {
        action: !isNativePlatform()
          ? {
              label: "Add credits",
              onClick: () => openTopUpModal(),
            }
          : undefined,
      })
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
    setIsLocalStreamActive(true)
    const messageText = message()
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

      if (shouldActivateTargetThread) {
        setActiveThreadId(targetThreadId, {
          invalidateConversations: false,
        })
      }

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

      await prompt({
        input,
        sessionId: targetThreadId,
        textCallback: updateOptimisticResponse,
        onPairID: (id) => {
          finalizeOptimisticMessage(id)
        },
        onImagePartial: setImagePartial,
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
          // Credits are token units; 1e9 credits = $1. Convert to dollars for
          // the floating burn indicator.
          const usd = usage.deltaCreditsUsed / 1_000_000_000
          if (usd > 0) showCreditBurn(usd)
        },
      })

      // Immediately reset waiting state when prompt completes
      setIsLocalStreamActive(false)
      setIsWaitingForResponse(false)
      setRollbackData(null)

      // Refetch user to update balance display after token spend
      if (!user.isLoading) {
        user.refetch()
      }
      // Invalidate conversation count so frontend stays in sync
      dispatchMemoryUpdated({ action: "created" })
    } catch (error) {
      if (isPaymentRequiredError(error)) {
        track("payment_required", { context: "send_message" })
        if (isNativePlatform()) {
          toast.error(
            "Add credits to keep chatting. Open the web app to continue.",
            {
              action: {
                label: "Open Web",
                onClick: () => {
                  window.open(
                    DITTO_SUBSCRIBE_URL,
                    "_blank",
                    "noopener,noreferrer"
                  )
                },
              },
              duration: 10_000,
            }
          )
        } else {
          toast.error(
            freeMessagesExhausted()
              ? "Free messages used. Add credits to keep chatting."
              : "Add credits to keep chatting.",
            {
              action: {
                label: "Add credits",
                onClick: openTopUpModal,
              },
              duration: 10_000,
            }
          )
        }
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
        let billingErrorHandled = false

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
            const payload = (error as { payload?: unknown }).payload as
              | { error?: string }
              | undefined
            errorMessage =
              payload?.error === "free_messages_exhausted"
                ? "Free messages used. Add credits to keep chatting."
                : "Payment required. Add credits to keep chatting."
            toast.error(errorMessage, {
              duration: 10_000,
              action: !isNativePlatform()
                ? {
                    label: "Add credits",
                    onClick: () => {
                      track("subscription", {
                        action: "view",
                        context: "topup_modal",
                        entry: "payment_required_toast",
                      })
                      openTopUpModal()
                    },
                  }
                : undefined,
            })
            billingErrorHandled = true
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

        if (!billingErrorHandled) {
          toast.error(errorMessage)
        }

        // Rollback optimistic message and restore the user's input
        restoreInputAfterError()
        setIsLocalStreamActive(false)
        setIsWaitingForResponse(false)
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

  const handleDragOver = (event: DragEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (!isUploading() && !isWaitingForResponse()) {
      setIsDragOver(true)
    }
  }

  const handleDragLeave = (event: DragEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setIsDragOver(false)
  }

  const handleDrop = (event: DragEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setIsDragOver(false)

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

    Array.from(files).forEach((file) => {
      if (!validateFileSizeCallback(file)) {
        return // Skip files that are too large
      }

      if (isImageFile(file)) {
        imageFiles.push(file)
      } else if (isPDFFile(file) || isMarkdownFile(file)) {
        documentFiles.push(file)
      } else if (isAudioFile(file)) {
        audioFiles.push(file)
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

    // Show toast for unsupported files
    if (unsupportedFiles.length > 0) {
      toast.error(
        `${unsupportedFiles.length} file(s) not supported. Supported types: images, PDFs, Markdown files, and audio files.`
      )
    }
  }

  const handleGalleryClick = () => {
    if (isSimulator) return gate()
    document.getElementById("image-upload")?.click()
  }

  const handleDocumentClick = () => {
    if (isSimulator) return gate()
    document.getElementById("pdf-upload")?.click()
  }

  const handleAudioClick = () => {
    if (isSimulator) return gate()
    document.getElementById("audio-upload")?.click()
  }

  const handleVoiceAttachAudio = (audioFile: File) => {
    setIsVoiceRecording(false)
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

  const handleExpandClick = (e: MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    triggerHaptic(HapticPattern.Light)
    track("compose", { action: "view" })
    openComposeModal()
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

  const focusTextarea = () => {
    if (isMobile || !textAreaRef || isUploading() || showSalesPitch()) return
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
    if (isMobile || !textAreaRef) return

    requestAnimationFrame(focusTextarea)
    for (const delay of [0, 120, 320]) {
      const timeoutId = window.setTimeout(() => {
        pendingFocusTimeouts.delete(timeoutId)
        focusTextarea()
      }, delay)
      pendingFocusTimeouts.add(timeoutId)
    }
  }

  // Auto-focus textarea on desktop for mount, reload, BFCache restore, and tab/app foregrounding.
  onMount(() => {
    if (isMobile || !textAreaRef) return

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

  const vibrateLight = () => triggerHaptic(HapticPattern.Light)

  return (
    <div
      class="w-full z-200 border-t border-border"
      style={{
        background: "var(--footer-background)",
      }}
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

        <div
          class="px-3 py-2 relative w-full"
          onPaste={handlePaste}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <Show
            when={!showSalesPitch()}
            fallback={
              <Card class="w-full border-none shadow-none bg-transparent">
                <CardHeader class="p-3 pb-1">
                  <CardTitle class="text-base font-semibold">
                    <Show
                      when={topupPending()}
                      fallback="Add credits to keep chatting"
                    >
                      Topping up credits
                    </Show>
                  </CardTitle>
                </CardHeader>
                <CardContent class="p-3 pt-1 pb-2 text-sm">
                  <Show
                    when={topupPending()}
                    fallback={
                      <Show
                        when={!isNativePlatform()}
                        fallback={
                          <>
                            Visit{" "}
                            <a
                              href={DITTO_SUBSCRIBE_URL}
                              target="_blank"
                              rel="noopener noreferrer"
                              class="text-primary underline"
                            >
                              heyditto.ai
                            </a>{" "}
                            in your browser to add credits.
                          </>
                        }
                      >
                        <>
                          Free messages or prepaid credits are used up. Add
                          credits to keep using{" "}
                          <Badge variant="outline" class="font-medium ml-1">
                            {preferences.preferences?.mainModel || ""}
                          </Badge>
                        </>
                      </Show>
                    }
                  >
                    Adding {pendingTopupAmount()} in credits. Chat will unlock
                    when the payment finishes.
                  </Show>
                </CardContent>
                <Show when={!isNativePlatform()}>
                  <CardFooter class="p-3 pt-0">
                    <Show
                      when={topupPending()}
                      fallback={
                        <Button
                          type="button"
                          variant="default"
                          size="sm"
                          class="w-full justify-start"
                          onClick={openTopUpModal}
                        >
                          <CreditCard class="mr-2 h-4 w-4" />
                          Add credits
                        </Button>
                      }
                    >
                      <Button
                        type="button"
                        variant="default"
                        size="sm"
                        class="w-full justify-start"
                        disabled
                      >
                        <Loader2 class="mr-2 h-4 w-4 animate-spin" />
                        Topping up credits
                      </Button>
                    </Show>
                  </CardFooter>
                </Show>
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
                            `: ${progress().currentFile}`}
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

              {/* Floating credit burn animation. Appears briefly when a
                  message response emits usage data. */}
              <Show when={burnUsd() !== null}>
                <div
                  aria-hidden="true"
                  class="pointer-events-none absolute right-4 -top-6 text-xs font-mono text-muted-foreground/80 animate-in fade-in slide-in-from-bottom-2 duration-300"
                  style={{ animation: "dittoCreditBurn 1s ease-out forwards" }}
                >
                  -${burnUsd()!.toFixed(3)}
                </div>
              </Show>
              <div class="relative w-full mb-2">
                <Textarea
                  ref={textAreaRef}
                  onKeyDown={handleKeyDown}
                  value={message()}
                  onInput={handleTextareaChange}
                  placeholder={
                    isWaitingForResponse()
                      ? "Ditto is typing..."
                      : isAuthLoading()
                        ? "Signing in..."
                        : "Message Ditto"
                  }
                  disabled={isUploading()}
                  class={textareaClass()}
                  style={{
                    "background-color":
                      effectiveTheme() === "light" ? "var(--card)" : undefined,
                    opacity: isUploading()
                      ? 0.6
                      : isWaitingForResponse()
                        ? 0.85
                        : 1,
                    cursor: isUploading() ? "not-allowed" : "text",
                  }}
                />
                {/* Drag and drop overlay */}
                <Show when={isDragOver()}>
                  <div class="absolute inset-0 rounded-lg border-2 border-dashed border-primary bg-primary/10 flex items-center justify-center pointer-events-none z-10">
                    <div class="flex flex-col items-center gap-2 text-primary">
                      <Paperclip class="h-8 w-8" />
                      <span class="text-sm font-medium">
                        Drop files to upload
                      </span>
                    </div>
                  </div>
                </Show>
                {/* Free-tier character counter */}
                <Show when={showCharCounter()}>
                  <div
                    aria-live="polite"
                    class={cn(
                      "absolute right-2 bottom-1.5 text-[11px] font-mono tabular-nums pointer-events-none",
                      isOverCharLimit()
                        ? "text-destructive"
                        : "text-muted-foreground"
                    )}
                  >
                    <Show
                      when={isOverCharLimit()}
                      fallback={<>{freeTierCharsRemaining()}</>}
                    >
                      {freeTierCharsRemaining()}
                    </Show>
                  </div>
                </Show>
              </div>
              {/* Free-message hints and warnings */}
              <Show
                when={
                  isFreeMode() &&
                  !freeMessagesExhausted() &&
                  freeMessagesRemaining() !== null &&
                  (freeMessagesRemaining() as number) <= 5 &&
                  (freeMessagesRemaining() as number) > 0
                }
              >
                <div class="mb-2 px-1 text-xs text-muted-foreground">
                  {freeMessagesRemaining()} free messages remaining. Add credits
                  to keep chatting.
                </div>
              </Show>
              <Show when={freeMessagesExhausted()}>
                <div class="mb-2 px-1 text-xs text-destructive">
                  Free messages used. Add credits to keep chatting.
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
                <div class="flex items-center justify-between w-full relative">
                  <div class="flex items-center gap-1.5">
                    {/* Expand button */}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={handleExpandClick}
                          disabled={isUploading()}
                          aria-label="Expand message"
                          class="h-10 w-10 rounded-full bg-card ring-1 ring-border shadow-sm shadow-paper hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                        >
                          <Expand class="h-5 w-5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        {isUploading() ? "Uploading files..." : "Expand editor"}
                      </TooltipContent>
                    </Tooltip>

                    {/* Dedicated camera button on mobile */}
                    <Show when={isMobile && hasCamera()}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => {
                              if (isSimulator) return gate()
                              track("media", {
                                action: "view",
                                context: "camera",
                              })
                              props.onCameraOpen()
                            }}
                            disabled={isUploading()}
                            aria-label="Open camera"
                            class="h-10 w-10 rounded-full bg-card ring-1 ring-border shadow-sm shadow-paper hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                            onPointerDown={vibrateLight}
                          >
                            <Camera class="h-5 w-5" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>
                          {isUploading() ? "Uploading files..." : "Camera"}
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
                              track("media", {
                                action: "view",
                                context: "camera",
                              })
                              props.onCameraOpen()
                            }}
                            onPointerDown={vibrateLight}
                            class="h-12"
                          >
                            <Camera class="mr-2 h-4 w-4" />
                            <span>Camera</span>
                          </DropdownMenuItem>
                        </Show>
                        <DropdownMenuItem
                          onClick={handleGalleryClick}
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
                          onPointerDown={vibrateLight}
                          class="h-12"
                        >
                          <AudioLines class="mr-2 h-4 w-4" />
                          <span>Audio</span>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>

                    {/* Model switch button */}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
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
                          aria-label="Switch model"
                          class="h-10 w-10 rounded-full bg-card ring-1 ring-border shadow-sm shadow-paper hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                          onPointerDown={vibrateLight}
                        >
                          {getModelIcon(
                            currentModelName() ?? "",
                            undefined,
                            "h-5 w-5"
                          ) ?? <Bot class="h-5 w-5" />}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        {isUploading() ? "Uploading files..." : "Switch model"}
                      </TooltipContent>
                    </Tooltip>
                  </div>

                  <div class="flex items-center gap-1.5">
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
                          disabled={
                            isUploading() ||
                            isWaitingForResponse() ||
                            !liveModeAvailable()
                          }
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
                          : isWaitingForResponse()
                            ? "Waiting for response..."
                            : liveModeAvailable()
                              ? "Live mode"
                              : "Add credits or set up pay as you go to use live mode"}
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
                          when={isWaitingForResponse()}
                          fallback={
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleSubmit()}
                              disabled={
                                showSalesPitch() ||
                                isUploading() ||
                                isAuthLoading() ||
                                isOverCharLimit() ||
                                freeMessagesExhausted()
                              }
                              aria-label={
                                isAuthLoading()
                                  ? "Signing in..."
                                  : isUploading()
                                    ? "Uploading files..."
                                    : isOverCharLimit()
                                      ? "Message is over the character limit"
                                      : freeMessagesExhausted()
                                        ? "Free messages used"
                                        : "Send message"
                              }
                              class="h-10 w-10 p-0 rounded-full border-none ring-1 ring-border shadow-sm shadow-paper hover:scale-110 hover:ring-primary hover:shadow-md transition-all bg-card hover:bg-card/90 focus:bg-card/90 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                              onPointerDown={vibrateLight}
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
                          <Match when={isOverCharLimit()}>
                            Shorten your message by{" "}
                            {messageLength() - FREE_TIER_CHAR_LIMIT} characters.
                          </Match>
                          <Match when={freeMessagesExhausted()}>
                            Free messages used. Add credits to keep chatting.
                          </Match>
                          <Match when={showSalesPitch()}>
                            You need credits to use this model
                          </Match>
                          <Match when={isAuthLoading()}>Signing in...</Match>
                          <Match when={isUploading()}>Uploading files...</Match>
                          <Match when={isWaitingForResponse()}>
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
