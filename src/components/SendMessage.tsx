import {
  AudioLines,
  Camera,
  Crown,
  Expand,
  FileText,
  Image,
  Loader2,
  Paperclip,
  SendHorizonal,
  Square,
  X,
} from "lucide-solid"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import {
  cancelPrompt,
  getStreamStatus,
  type PromptV2Content,
  prompt,
} from "@/api/LLM"
import { uploadFile, uploadImage } from "@/api/userContent"
import AudioControlsOverlay from "@/components/AudioControlsOverlay"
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
import { createMemorySyncContext } from "@/contexts/MemorySyncContext"
import { useAuth } from "@/hooks/useAuth"
import { useAutoResizeTextarea } from "@/hooks/useAutoResizeTextarea"
import { useCameraAvailability } from "@/hooks/useCameraAvailability"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useMediaViewer } from "@/hooks/useImageViewer"
import { createMemoryStats, stringifyTopSubjects } from "@/hooks/useMemoryStats"
import { useModal } from "@/hooks/useModal"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useReadAloud } from "@/hooks/useReadAloud"
import { useUser } from "@/hooks/useUser"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { dispatchMemoryUpdated } from "@/lib/memoryEvents"
import { PersonalityStorage } from "@/lib/personalityStorage"
import { getPlatformInfo } from "@/lib/platform"
import { cn, validateFileSizeCallback } from "@/lib/utils"
import { ErrorPaymentRequired } from "@/types/errors"

interface SendMessageProps {
  onCameraOpen: () => void
  onImageCapture: (handler: (imageDataURL: string) => void) => void
  onStop: () => void
}

export default function SendMessage(props: SendMessageProps) {
  const [images, setImages] = createSignal<Array<string | File>>([])
  const [documents, setDocuments] = createSignal<File[]>([])
  const [audios, setAudios] = createSignal<File[]>([])
  const [isUploading, setIsUploading] = createSignal(false)
  const [uploadProgress, setUploadProgress] = createSignal<{
    current: number
    total: number
    currentFile: string
  } | null>(null)
  let textAreaRef!: HTMLTextAreaElement
  let blobUrlsRef: Map<File, string> = new Map()
  const preferences = useModelPreferences()
  const { setMediaUrl } = useMediaViewer()
  const { effectiveTheme } = useTheme()
  const { isMobile, isIOS, isPWA, safeAreaBottom } = getPlatformInfo()
  const {
    addOptimisticMessage,
    updateOptimisticResponse,
    finalizeOptimisticMessage,
    setImagePartial,
    setImageCompleted,
    addToolCalls,
    addToolCallProgress,
    addToolCallCompleted,
    addToolResult,
    addReasoningContent,
    setReasoningComplete,
    addSeedMemories,
    refetch,
  } = useConversationHistory()
  const {
    message,
    setMessage,
    openComposeModal,
    isWaitingForResponse,
    setIsWaitingForResponse,
    registerSubmitCallback,
    appendToMessage,
  } = useComposeContext()
  const { triggerSync } = createMemorySyncContext()
  const modal = useModal()
  const openSubscriptionsTab = modal.createOpenHandler("settings", "general")
  const { user: authUser, isLoading: isAuthLoading } = useAuth()
  const user = useUser()
  const memoryStats = createMemoryStats()
  const [paymentError, setPaymentError] = createSignal(false)
  const [autoScroll, setAutoScroll] = createSignal(false)
  const { info: cameraInfo } = useCameraAvailability()
  const hasCamera = () => cameraInfo().hasCamera
  const { isSupported: isReadAloudSupported, currentPairId } = useReadAloud()
  const showAudioControls = () => isReadAloudSupported() && currentPairId()
  const showSalesPitch = createMemo(
    () => paymentError() || (user.data?.balance ?? 1_000_000_000) <= 0
  )

  // Check stream status on mount and poll while streaming
  createEffect(() => {
    if (!authUser()?.uid) return

    let pollingInterval: ReturnType<typeof setInterval> | null = null
    let isCancelled = false
    let isInitialCheck = true

    const checkAndPollStreamStatus = async () => {
      try {
        const status = await getStreamStatus(authUser()!.uid)
        if (isCancelled) return

        if (status.isStreaming) {
          // Stream is active, show stop button and start polling
          if (!isWaitingForResponse) {
            setIsWaitingForResponse(true)
          }

          // Start polling every 2 seconds
          if (!pollingInterval) {
            pollingInterval = setInterval(async () => {
              if (isCancelled) return
              isInitialCheck = false // After first poll, we're no longer in initial check
              try {
                const pollStatus = await getStreamStatus(authUser()!.uid)
                if (isCancelled) return

                if (!pollStatus.isStreaming) {
                  // Stream completed, stop polling and refetch conversations
                  if (pollingInterval) {
                    clearInterval(pollingInterval)
                    pollingInterval = null
                  }
                  setIsWaitingForResponse(false)
                  // Trigger conversation refetch to get finalized message
                  // Note: ChatFeed now handles scroll positioning post-stream completion internally.
                  // This event is kept as a fallback for edge cases (e.g., if ChatFeed ref is missing).
                  refetch().then(() => {
                    // Dispatch fallback scroll event with longer delay to account for DOM rendering
                    // ChatFeed's internal completion detection should handle most cases
                    setTimeout(() => {
                      window.dispatchEvent(
                        new CustomEvent("scrollToBottomAfterStreamComplete")
                      )
                    }, 300) // Increased delay to account for longer renders
                  })
                }
              } catch (error) {
                console.error("Error polling stream status:", error)
                // Continue polling on error
              }
            }, 2000)
          }
        } else {
          // No active stream detected
          // Only reset state if this is NOT the initial check (to avoid race condition
          // where we set isWaitingForResponse=true but backend hasn't registered stream yet)
          // OR if we were already polling and streaming stopped
          if (!isInitialCheck && isWaitingForResponse()) {
            // We were polling and streaming stopped, so reset state
            setIsWaitingForResponse(false)
          }
          // If this is the initial check and isWaitingForResponse is true, don't reset it
          // as the stream might just be starting (race condition with attachment uploads)

          if (pollingInterval) {
            clearInterval(pollingInterval)
            pollingInterval = null
          }
        }
        isInitialCheck = false // Mark initial check as complete
      } catch (error) {
        console.error("Error checking stream status:", error)
        // Don't set waiting state on error
        isInitialCheck = false
      }
    }

    // Initial check
    checkAndPollStreamStatus()

    return () => {
      isCancelled = true
      if (pollingInterval) {
        clearInterval(pollingInterval)
      }
    }
  })

  const handleStopGeneration = () => {
    if (isWaitingForResponse()) {
      console.log("🛑 [SendMessage] Stopping response generation")
      cancelPrompt()
      toast.info("Response generation stopped")
      setIsWaitingForResponse(false)
      props.onStop()
    }
  }

  const uploadFiles = async (
    userID: string,
    fileArrays: {
      images: Array<string | File>
      documents: File[]
      audios: File[]
    }
  ) => {
    const uploadedImageURIs: string[] = []
    const uploadedDocURIs: { url: string; originalFilename: string }[] = []
    const uploadedAudioURIs: {
      url: string
      originalFilename: string
      contentType: string
    }[] = []

    // Track filenames to prevent duplicates within this chat
    const uploadedFilenames = new Set<string>()

    // Calculate total files
    const totalFiles =
      fileArrays.images.length +
      fileArrays.documents.length +
      fileArrays.audios.length

    if (totalFiles === 0) {
      return { uploadedImageURIs, uploadedDocURIs, uploadedAudioURIs }
    }

    // Initialize progress tracking
    let currentFileIndex = 0

    // Create a loading toast with percentage
    const toastId = toast.loading(
      `Uploading ${totalFiles} file${totalFiles > 1 ? "s" : ""}... 0%`,
      {
        description: "Starting upload...",
      }
    )

    // Update visual progress state
    setUploadProgress({ current: 0, total: totalFiles, currentFile: "" })

    const updateToast = (fileName: string, isComplete: boolean = false) => {
      if (isComplete) {
        currentFileIndex++
      }

      const percentage = Math.round((currentFileIndex / totalFiles) * 100)
      const progressText = `Uploading ${totalFiles} file${totalFiles > 1 ? "s" : ""}... ${percentage}%`

      // Update visual progress state
      setUploadProgress({
        current: currentFileIndex,
        total: totalFiles,
        currentFile: isComplete ? "" : fileName,
      })

      toast.loading(progressText, {
        id: toastId,
        description: isComplete
          ? `Completed ${currentFileIndex} of ${totalFiles}`
          : `Uploading: ${fileName}`,
      })
    }

    setIsUploading(true)
    try {
      // Upload images
      for (const img of fileArrays.images) {
        const fileName =
          typeof img === "string" ? "image.jpg" : img.name || "image.jpg"
        updateToast(fileName, false)

        const res = await uploadImage(img)
        if (res instanceof Error) throw res
        uploadedImageURIs.push(res)

        updateToast(fileName, true)
      }

      // Upload documents
      for (const doc of fileArrays.documents) {
        // Check for duplicate filename
        if (uploadedFilenames.has(doc.name)) {
          throw new Error(
            `File "${doc.name}" has already been uploaded in this chat`
          )
        }
        uploadedFilenames.add(doc.name)

        updateToast(doc.name, false)

        const res = await uploadFile(doc, "gallery")
        if (res instanceof Error) throw res
        uploadedDocURIs.push({
          url: res.downloadURL,
          originalFilename: res.filename,
        })

        updateToast(doc.name, true)
      }

      // Upload audio files
      for (const audio of fileArrays.audios) {
        // Check for duplicate filename
        if (uploadedFilenames.has(audio.name)) {
          throw new Error(
            `File "${audio.name}" has already been uploaded in this chat`
          )
        }
        uploadedFilenames.add(audio.name)

        updateToast(audio.name, false)

        const res = await uploadFile(audio, "audio")
        if (res instanceof Error) throw res
        uploadedAudioURIs.push({
          url: res.downloadURL,
          originalFilename: res.filename,
          contentType: res.contentType,
        })

        updateToast(audio.name, true)
      }

      // Success - dismiss the loading toast
      toast.dismiss(toastId)
      toast.success(
        `Successfully uploaded ${totalFiles} file${totalFiles > 1 ? "s" : ""}`
      )
    } catch (error) {
      // Error - dismiss loading toast and show error
      toast.dismiss(toastId)
      throw error
    } finally {
      setIsUploading(false)
      setUploadProgress(null)
    }

    return { uploadedImageURIs, uploadedDocURIs, uploadedAudioURIs }
  }

  const handleSubmit = async (event?: Event) => {
    if (event) event.preventDefault()
    if (isWaitingForResponse()) return

    if (process.env.NODE_ENV === "development") {
      console.log(
        "🚀 [SendMessage] Submit triggered, message length:",
        message().length
      )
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

    // Capture message value before any async operations or state changes
    const messageText = message()

    try {
      const { uploadedImageURIs, uploadedDocURIs, uploadedAudioURIs } =
        await uploadFiles(userID, {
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
      // Add all uploaded content (images, PDFs, audio files, etc.)
      optimisticInput.push(
        ...uploadedImageURIs.map((u) => ({
          type: "image" as const,
          content: u,
        })),
        ...uploadedDocURIs.map(({ url, originalFilename }) => ({
          type: "application/pdf" as const,
          content: url,
          originalFilename,
        })),
        ...uploadedAudioURIs.map(({ url, originalFilename, contentType }) => ({
          type: contentType as
            | "audio/wav"
            | "audio/x-wav"
            | "audio/mp3"
            | "audio/mpeg"
            | "audio/mpga"
            | "audio/mp4"
            | "audio/x-m4a"
            | "audio/m4a"
            | "audio/ogg"
            | "audio/flac"
            | "audio/aac"
            | "audio/x-aac"
            | "audio/pcm"
            | "audio/webm",
          content: url,
          originalFilename,
        }))
      )

      if (process.env.NODE_ENV === "development") {
        console.log("🚀 [SendMessage] Creating optimistic message")
      }
      addOptimisticMessage(optimisticInput)

      // Build input array per backend types.Content
      const input: PromptV2Content[] = []
      if (process.env.NODE_ENV === "development") {
        console.log(
          "📝 [SendMessage] Building input, message length:",
          messageText.trim().length
        )
      }
      if (messageText.trim().length > 0) {
        input.push({ type: "text", content: messageText })
      } else if (hasAttachments) {
        // Add default text when user sends only attachments
        input.push({ type: "text", content: defaultText })
      }
      // Add all uploaded content (images, PDFs, audio files, etc.)
      input.push(
        ...uploadedImageURIs.map((u) => ({
          type: "image" as const,
          content: u,
        })),
        ...uploadedDocURIs.map(({ url, originalFilename }) => ({
          type: "application/pdf" as const,
          content: url,
          originalFilename,
        })),
        ...uploadedAudioURIs.map(({ url, originalFilename, contentType }) => ({
          type: contentType as
            | "audio/wav"
            | "audio/x-wav"
            | "audio/mp3"
            | "audio/mpeg"
            | "audio/mpga"
            | "audio/mp4"
            | "audio/x-m4a"
            | "audio/m4a"
            | "audio/ogg"
            | "audio/flac"
            | "audio/aac"
            | "audio/x-aac"
            | "audio/pcm"
            | "audio/webm",
          content: url,
          originalFilename,
        }))
      )

      await prompt({
        input,
        textCallback: updateOptimisticResponse,
        onPairID: (id) => {
          if (import.meta.env.DEV) {
            console.log("🚀 [SendMessage] Pair ID received")
          }
          finalizeOptimisticMessage(id)
          triggerSync(id)
        },
        onImagePartial: setImagePartial,
        onImageCompleted: (toolCallId, url, title) => {
          if (import.meta.env.DEV) {
            console.log("🖼️ [SendMessage] Image completed", {
              toolCallId,
              url,
              title,
            })
          }
          setImageCompleted(toolCallId, url, title)
        },
        onToolCalls: addToolCalls,
        onToolCallProgress: (toolCallData) => {
          // Handle image previews from tool call progress
          if (toolCallData.type === "image_preview") {
            const index = Number(toolCallData.index ?? 0)
            const b64 = String(toolCallData.b64 || "")
            if (!Number.isNaN(index) && b64) {
              setImagePartial(index, b64)
            }
          } else {
            // Handle regular tool call argument streaming
            addToolCallProgress(toolCallData)
          }
        },
        onToolCallCompleted: (id, name) => {
          if (import.meta.env.DEV) {
            console.log("✅ [SendMessage] Tool call completed", { id, name })
          }
          addToolCallCompleted(id, name)
        },
        onToolResult: (toolResult) => {
          if (import.meta.env.DEV) {
            console.log("📊 [SendMessage] Tool result received", {
              id: toolResult.id,
            })
          }
          addToolResult(toolResult)
        },
        onReasoningContent: (content) => {
          addReasoningContent(content)
        },
        onReasoningComplete: () => {
          if (import.meta.env.DEV) {
            console.log("✅ [SendMessage] Reasoning complete")
          }
          setReasoningComplete()
        },
        onSeedMemories: (seedMemories) => {
          if (import.meta.env.DEV) {
            console.log("🌱 [SendMessage] Seed memories received", {
              count: seedMemories.memories?.length || 0,
            })
          }
          addSeedMemories(seedMemories)
        },
        personalitySummary: PersonalityStorage.getPersonalitySummary(userID),
        memoryStats: stringifyTopSubjects(memoryStats.topSubjects),
      })

      if (process.env.NODE_ENV === "development") {
        console.log("✅ [SendMessage] Prompt completed successfully")
      }

      // Immediately reset waiting state when prompt completes
      setIsWaitingForResponse(false)

      // Invalidate conversation count so frontend stays in sync
      dispatchMemoryUpdated({ action: "created" })
    } catch (error) {
      if (error === ErrorPaymentRequired) {
        toast.error("Please upgrade to a paid plan to continue")
        setPaymentError(true)
        setIsWaitingForResponse(false)
        props.onStop()
      } else if (
        error instanceof Error &&
        error.message === "Request cancelled"
      ) {
        if (process.env.NODE_ENV === "development") {
          console.log("⏹️ [SendMessage] Prompt was cancelled by user")
        }
        // Cancellation is handled by handleStopGeneration, don't reset state here
      } else {
        console.error("❌ [SendMessage] Error in prompt:", error)

        // Provide a more specific error message to the user
        let errorMessage = "An error occurred while sending your message."

        if (error instanceof Error) {
          // Check if it's a file upload error (thrown from uploadFiles)
          if (error.message.includes("already been uploaded")) {
            errorMessage = error.message
          } else if (error.message.includes("File size exceeds")) {
            errorMessage = error.message
          } else if (error.message.includes("HTTP 413")) {
            errorMessage = "Files are too large to upload."
          } else if (error.message.includes("HTTP 402")) {
            errorMessage = "Payment required. Please upgrade your plan."
          } else if (error.message.includes("HTTP 429")) {
            errorMessage = "Too many requests. Please try again later."
          } else if (error.message.includes("HTTP 208")) {
            errorMessage = "Ditto is already processing a request."
          } else if (error.message.includes("HTTP")) {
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

        // Clear attachment state on upload error to prevent corrupted state
        // This allows users to retry without needing to restart the app
        setImages([])
        setDocuments([])
        setAudios([])
        // Clean up blob URLs
        blobUrlsRef.forEach((url) => {
          URL.revokeObjectURL(url)
        })
        blobUrlsRef.clear()
        // Reset waiting state on error (but not on cancellation)
        setIsWaitingForResponse(false)
        props.onStop()
      }
    }
  }

  // Cleanup blob URLs when images are removed or component unmounts
  createEffect(() => {
    const blobUrls = blobUrlsRef
    return () => {
      // Revoke all blob URLs on unmount
      blobUrls.forEach((url) => {
        URL.revokeObjectURL(url)
      })
      blobUrls.clear()
    }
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
      setImages((prev) => [...prev, ...validFiles])
    }
  }

  const handlePDFUpload = (
    event: Event & { currentTarget: HTMLInputElement }
  ) => {
    const files = event.currentTarget.files
    if (!files || files.length === 0) return

    // Validate file sizes before adding
    const validFiles = Array.from(files).filter(validateFileSizeCallback)
    if (validFiles.length > 0) {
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
      setAudios((prev) => [...prev, ...validFiles])
    }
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
  }

  // Memoized handler functions to prevent unnecessary re-renders
  const handleKeyDown = (e: KeyboardEvent) => {
    if (isMobile) {
      if (e.key === "Enter") {
        e.preventDefault()
        appendToMessage("\n")
      }
    } else {
      if (e.key === "Enter") {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault()
          appendToMessage("\n")
        } else if (e.shiftKey) {
          // Allow shift+enter for newlines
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
    if (!items) return
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf("image") !== -1) {
        const blob = items[i].getAsFile()
        if (blob) {
          // Create a File object with a default name for validation
          const file = new File([blob], "pasted-image.png", {
            type: blob.type,
          })
          if (validateFileSizeCallback(file)) {
            setImages((prev) => [...prev, file])
            event.preventDefault()
            break
          }
        }
      }
    }
  }

  const handleGalleryClick = () => {
    document.getElementById("image-upload")?.click()
  }

  const handlePDFClick = () => {
    document.getElementById("pdf-upload")?.click()
  }

  const handleAudioClick = () => {
    document.getElementById("audio-upload")?.click()
  }

  const handleExpandClick = (e: MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    triggerHaptic(HapticPattern.Light)
    openComposeModal()
  }

  const handleImagePreviewClick = (imageUrl: string) => {
    setMediaUrl(imageUrl)
    modal.createOpenHandler("imageViewer")()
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
      autoScroll() ? "overflow-y-auto" : "overflow-y-hidden", // toggle scroll
      "focus-visible:ring-1 focus-visible:ring-primary"
    )
  )

  // Auto-resize when message changes (debounced)
  useAutoResizeTextarea(() => textAreaRef, {
    value: message(),
    maxHeight: 200,
    debounceMs: 100,
    onScrollChange: setAutoScroll,
  })

  const vibrateLight = () => triggerHaptic(HapticPattern.Light)

  return (
    <div
      class="w-full z-200 backdrop-blur-md border-t border-border"
      style={{
        background:
          effectiveTheme() === "light"
            ? "linear-gradient(135deg, rgba(100, 120, 200, 0.08) 0%, rgba(60, 180, 120, 0.08) 50%, rgba(200, 160, 50, 0.08) 100%), rgba(255, 255, 255, 0.95)"
            : "rgba(18, 18, 18, 0.9)",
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

        <div class="px-3 py-2 relative w-full" onPaste={handlePaste}>
          {showSalesPitch() ? (
            <Card class="w-full border-none shadow-none bg-transparent">
              <CardHeader class="p-3 pb-1">
                <CardTitle class="text-base font-semibold">
                  Out of Ditto Tokens
                </CardTitle>
              </CardHeader>
              <CardContent class="p-3 pt-1 pb-2 text-sm">
                {(user?.data?.planTier ?? 0) > 0 ? (
                  <>
                    You&apos;ve run out of tokens. Upgrade your plan to keep
                    using{" "}
                    <Badge variant="outline" class="font-medium ml-1">
                      {preferences.preferences?.mainModel || ""}
                    </Badge>
                  </>
                ) : (
                  <>
                    Subscribe to keep using{" "}
                    <Badge variant="outline" class="font-medium ml-1">
                      {preferences.preferences?.mainModel || ""}
                    </Badge>
                  </>
                )}
              </CardContent>
              <CardFooter class="p-3 pt-0">
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  class="w-full justify-start"
                  onClick={openSubscriptionsTab}
                >
                  <Crown class="mr-2 h-4 w-4" />
                  {(user?.data?.planTier ?? 0) > 0
                    ? "Manage Subscription"
                    : "Subscribe to a Plan"}
                </Button>
              </CardFooter>
            </Card>
          ) : (
            // Regular send message UI
            <>
              {/* Upload progress bar */}
              <Show when={uploadProgress()}>
                {(progress) => (
                  <div class="mb-2 px-1">
                    <div class="flex items-center gap-2 text-xs text-muted-foreground mb-1">
                      <Loader2 class="h-3 w-3 animate-spin" />
                      <span>
                        Uploading {progress().current} of {progress().total}{" "}
                        file
                        {progress().total > 1 ? "s" : ""}
                        {progress().currentFile &&
                          ` - ${progress().currentFile}`}
                      </span>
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

              {/* Thinking indicator */}
              <Show when={isWaitingForResponse() && !isUploading()}>
                <div class="mb-2 px-1 flex items-center gap-2 text-xs text-muted-foreground">
                  <div class="flex gap-1">
                    <span
                      class="h-1.5 w-1.5 bg-primary rounded-full animate-bounce"
                      style={{ "animation-delay": "0ms" }}
                    />
                    <span
                      class="h-1.5 w-1.5 bg-primary rounded-full animate-bounce"
                      style={{ "animation-delay": "150ms" }}
                    />
                    <span
                      class="h-1.5 w-1.5 bg-primary rounded-full animate-bounce"
                      style={{ "animation-delay": "300ms" }}
                    />
                  </div>
                  <span>Ditto is thinking...</span>
                </div>
              </Show>

              <div class="relative w-full mb-2">
                <Textarea
                  ref={textAreaRef}
                  onKeyDown={handleKeyDown}
                  value={message()}
                  onInput={handleTextareaChange}
                  placeholder={
                    isAuthLoading()
                      ? "Signing in..."
                      : isWaitingForResponse()
                        ? "Ditto is responding..."
                        : "Message Ditto"
                  }
                  disabled={isUploading() || isAuthLoading()}
                  class={textareaClass()}
                  style={{
                    "background-color":
                      effectiveTheme() === "light" ? "#ffffff" : undefined,
                    opacity:
                      isUploading() || isAuthLoading()
                        ? 0.6
                        : isWaitingForResponse()
                          ? 0.85
                          : 1,
                    cursor:
                      isUploading() || isAuthLoading() ? "not-allowed" : "text",
                  }}
                />
              </div>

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
                        class="h-10 w-10 rounded-full bg-white dark:bg-background ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50 hover:scale-110 hover:ring-blue-500 hover:shadow-md hover:shadow-blue-500/80 transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                      >
                        <Expand class="h-5 w-5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      {isUploading() ? "Uploading files..." : "Expand editor"}
                    </TooltipContent>
                  </Tooltip>

                  {/* Camera button - only shown if camera is available */}
                  {hasCamera() && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => props.onCameraOpen()}
                          disabled={isUploading()}
                          aria-label="Open camera"
                          class="h-10 w-10 rounded-full bg-white dark:bg-background ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50 hover:scale-110 hover:ring-blue-500 hover:shadow-md hover:shadow-blue-500/80 transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                          onPointerDown={vibrateLight}
                        >
                          <Camera class="h-5 w-5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        {isUploading() ? "Uploading files..." : "Camera"}
                      </TooltipContent>
                    </Tooltip>
                  )}

                  {/* Media dropdown menu */}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        disabled={isUploading()}
                        aria-label="Add media"
                        class="h-10 w-10 rounded-full bg-white dark:bg-background ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50 hover:scale-110 hover:ring-blue-500 hover:shadow-md hover:shadow-blue-500/80 transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                        onPointerDown={vibrateLight}
                      >
                        <Paperclip class="h-5 w-5" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                      <DropdownMenuItem
                        onClick={handleGalleryClick}
                        onPointerDown={vibrateLight}
                        class="h-12"
                      >
                        <Image class="mr-2 h-4 w-4" />
                        <span>Photo</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={handlePDFClick}
                        onPointerDown={vibrateLight}
                        class="h-12"
                      >
                        <FileText class="mr-2 h-4 w-4" />
                        <span>PDF</span>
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
                </div>

                {/* Removed bottom-center Live Mode button */}

                <div class="flex items-center gap-1.5">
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
                              isAuthLoading()
                            }
                            aria-label={
                              isAuthLoading()
                                ? "Signing in..."
                                : isUploading()
                                  ? "Uploading files..."
                                  : "Send message"
                            }
                            class="h-10 w-10 p-0 rounded-full border-none ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50 hover:scale-110 hover:ring-blue-500 hover:shadow-md hover:shadow-blue-500/80 transition-all bg-white dark:bg-transparent hover:bg-white/90 dark:hover:bg-transparent focus:bg-white/90 dark:focus:bg-transparent disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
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
                      {showSalesPitch()
                        ? "You need tokens to use this model"
                        : isAuthLoading()
                          ? "Signing in..."
                          : isUploading()
                            ? "Uploading files..."
                            : isWaitingForResponse()
                              ? "Stop generation"
                              : "Send message"}
                    </TooltipContent>
                  </Tooltip>
                </div>
              </div>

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
                accept="application/pdf"
                style={{ display: "none" }}
                onInput={handlePDFUpload}
                aria-label="Upload PDF"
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
          )}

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
                        class="w-12 h-12 object-cover"
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        type="button"
                        aria-label="Remove image"
                        class="absolute right-0 top-0 h-6 w-6 rounded-full bg-background/50 hover:bg-background/80 text-foreground/80"
                        onClick={createImageClearHandler(idx())}
                      >
                        <X class="h-3 w-3" />
                      </Button>
                    </div>
                  )
                }}
              </For>

              {/* PDF previews */}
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
    </div>
  )
}
