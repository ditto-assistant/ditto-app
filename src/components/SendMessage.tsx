import { useState, useEffect, useRef, useCallback, useMemo } from "react"
import { toast } from "sonner"
import {
  Paperclip,
  Image,
  Camera,
  SendHorizonal,
  Expand,
  CreditCard,
  Crown,
  X,
  Square,
  FileText,
  AudioLines,
} from "lucide-react"
import {
  prompt,
  cancelPrompt,
  getStreamStatus,
  type PromptV2Content,
} from "@/api/LLM"
import { uploadImage, uploadFile } from "@/api/userContent"
import { PersonalityStorage } from "@/lib/personalityStorage"
import { cn, validateFileSizeCallback } from "@/lib/utils"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { ErrorPaymentRequired } from "@/types/errors"
import { useAuth } from "@/hooks/useAuth"
import { useBalance } from "@/hooks/useBalance"
import { useMemoryStats, stringifyTopSubjects } from "@/hooks/useMemoryStats"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useMediaViewer } from "@/hooks/useImageViewer"
import { useModal } from "@/hooks/useModal"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { usePlatform } from "@/hooks/usePlatform"
import { useUser } from "@/hooks/useUser"
import { useMemorySyncContext } from "@/contexts/MemorySyncContext"
import { useTheme } from "@/components/theme-provider"
import { useCameraAvailability } from "@/hooks/useCameraAvailability"
import { useAutoResizeTextarea } from "@/hooks/useAutoResizeTextarea"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardFooter,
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

interface SendMessageProps {
  onCameraOpen: () => void
  onImageCapture: (handler: (imageDataURL: string) => void) => void
  onStop: () => void
}

export default function SendMessage({
  onCameraOpen,
  onImageCapture,
  onStop,
}: SendMessageProps) {
  const [images, setImages] = useState<Array<string | File>>([])
  const [documents, setDocuments] = useState<File[]>([])
  const [audios, setAudios] = useState<File[]>([])
  const [isUploading, setIsUploading] = useState(false)
  const textAreaRef = useRef<HTMLTextAreaElement>(null)
  const blobUrlsRef = useRef<Map<File, string>>(new Map())
  const preferences = useModelPreferences()
  const { setMediaUrl } = useMediaViewer()
  const { theme } = useTheme()
  const balance = useBalance()
  const { isMobile, isIOS, isPWA, safeAreaBottom } = usePlatform()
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
  const { triggerSync } = useMemorySyncContext()
  const modal = useModal()
  const openTokenModal = modal.createOpenHandler("tokenCheckout")
  const openSubscriptionsTab = modal.createOpenHandler("settings", "general")
  const { user: authUser } = useAuth()
  const user = useUser()
  const memoryStats = useMemoryStats()
  const [showSalesPitch, setShowSalesPitch] = useState(false)
  const [autoScroll, setAutoScroll] = useState(false)
  const { hasCamera } = useCameraAvailability()
  const shouldShowSalesPitch = useMemo(() => {
    if (!balance.data) return false
    const balanceRaw = balance.data.balanceRaw || 0
    const hasZeroBalance = balanceRaw <= 0
    return hasZeroBalance
  }, [balance.data])

  useEffect(() => {
    setShowSalesPitch(shouldShowSalesPitch)
  }, [shouldShowSalesPitch])

  // Check stream status on mount and poll while streaming
  useEffect(() => {
    if (!authUser?.uid) return

    let pollingInterval: ReturnType<typeof setInterval> | null = null
    let isCancelled = false
    let isInitialCheck = true

    const checkAndPollStreamStatus = async () => {
      try {
        const status = await getStreamStatus(authUser.uid)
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
                const pollStatus = await getStreamStatus(authUser.uid)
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
          if (!isInitialCheck && isWaitingForResponse) {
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
  }, [authUser?.uid, isWaitingForResponse, setIsWaitingForResponse, refetch])

  const handleStopGeneration = useCallback(() => {
    if (isWaitingForResponse) {
      console.log("🛑 [SendMessage] Stopping response generation")
      cancelPrompt()
      toast.info("Response generation stopped")
      setIsWaitingForResponse(false)
      onStop()
    }
  }, [isWaitingForResponse, onStop, setIsWaitingForResponse])

  const uploadFiles = useCallback(
    async (
      userID: string,
      fileArrays: {
        images: Array<string | File>
        documents: File[]
        audios: File[]
      }
    ) => {
      const uploadedImageURIs: string[] = []
      const uploadedDocURIs: { url: string; originalFilename: string }[] = []
      const uploadedAudioURIs: { url: string; originalFilename: string }[] = []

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
      const completedFiles: string[] = []

      // Create a loading toast
      const toastId = toast.loading("Uploading files...", {
        description: `Uploading 0 of ${totalFiles} files`,
      })

      const updateToast = (fileName: string, isComplete: boolean = false) => {
        if (isComplete) {
          currentFileIndex++
          completedFiles.push(fileName)
        }

        const progressText = `${currentFileIndex} of ${totalFiles} files`
        const fileList = completedFiles
          .map((f) => `✓ ${f}`)
          .concat(isComplete ? [] : [`⏳ ${fileName}`])
          .join(", ")

        toast.loading(`Uploading ${progressText}`, {
          id: toastId,
          description: fileList.length > 100 ? `${progressText}` : fileList,
        })
      }

      setIsUploading(true)
      try {
        // Upload images
        for (const img of fileArrays.images) {
          const fileName =
            typeof img === "string" ? "image.jpg" : img.name || "image.jpg"
          updateToast(fileName, false)

          const res = await uploadImage(userID, img)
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

          const res = await uploadFile(userID, doc, "gallery")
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

          const res = await uploadFile(userID, audio, "audio")
          if (res instanceof Error) throw res
          uploadedAudioURIs.push({
            url: res.downloadURL,
            originalFilename: res.filename,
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
      }

      return { uploadedImageURIs, uploadedDocURIs, uploadedAudioURIs }
    },
    []
  )

  const handleSubmit = useCallback(
    async (event?: React.FormEvent) => {
      if (event) event.preventDefault()
      if (isWaitingForResponse) return

      if (process.env.NODE_ENV === "development") {
        console.log(
          "🚀 [SendMessage] Submit triggered, message length:",
          message.length
        )
      }

      if (
        message === "" &&
        images.length === 0 &&
        documents.length === 0 &&
        audios.length === 0
      )
        return

      const userID = authUser?.uid
      if (!userID) {
        toast.error("Please log in to send a message")
        return
      }
      if (!preferences.preferences) {
        toast.error("Please set your model preferences")
        return
      }

      setIsWaitingForResponse(true)

      try {
        const { uploadedImageURIs, uploadedDocURIs, uploadedAudioURIs } =
          await uploadFiles(userID, {
            images,
            documents,
            audios,
          })

        // Clear local message state (backend will clear draft automatically after prompt send)
        setMessage("")
        // Clean up blob URLs before clearing images
        blobUrlsRef.current.forEach((url) => {
          URL.revokeObjectURL(url)
        })
        blobUrlsRef.current.clear()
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

        if (message.trim().length > 0) {
          optimisticInput.push({ type: "text", content: message })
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
          ...uploadedAudioURIs.map(({ url, originalFilename }) => ({
            type: "audio/mp3" as const,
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
            message.trim().length
          )
        }
        if (message.trim().length > 0) {
          input.push({ type: "text", content: message })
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
          ...uploadedAudioURIs.map(({ url, originalFilename }) => ({
            type: "audio/mp3" as const,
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
      } catch (error) {
        if (error === ErrorPaymentRequired) {
          toast.error("Please upgrade to a paid plan to continue")
          setShowSalesPitch(true)
          setIsWaitingForResponse(false)
          onStop()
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
          blobUrlsRef.current.forEach((url) => {
            URL.revokeObjectURL(url)
          })
          blobUrlsRef.current.clear()
          // Reset waiting state on error (but not on cancellation)
          setIsWaitingForResponse(false)
          onStop()
        }
      }
    },
    [
      isWaitingForResponse,
      message,
      images,
      documents,
      audios,
      authUser?.uid,
      preferences.preferences,
      setIsWaitingForResponse,
      uploadFiles,
      setMessage,
      addOptimisticMessage,
      updateOptimisticResponse,
      setImagePartial,
      addToolCalls,
      memoryStats.topSubjects,
      finalizeOptimisticMessage,
      triggerSync,
      setImageCompleted,
      addToolCallProgress,
      addToolCallCompleted,
      addToolResult,
      addReasoningContent,
      setReasoningComplete,
      addSeedMemories,
      onStop,
    ]
  )

  // Cleanup blob URLs when images are removed or component unmounts
  useEffect(() => {
    const blobUrls = blobUrlsRef.current
    return () => {
      // Revoke all blob URLs on unmount
      blobUrls.forEach((url) => {
        URL.revokeObjectURL(url)
      })
      blobUrls.clear()
    }
  }, [])

  // Manage blob URLs for File objects
  const imageUrls = useMemo(() => {
    // Revoke URLs for files that are no longer in the images array
    const currentFiles = new Set(
      images.filter((img): img is File => img instanceof File)
    )
    blobUrlsRef.current.forEach((url, file) => {
      if (!currentFiles.has(file)) {
        URL.revokeObjectURL(url)
        blobUrlsRef.current.delete(file)
      }
    })

    // Create URLs for new File objects
    return images.map((img) => {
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
      if (blobUrlsRef.current.has(file as File)) {
        return blobUrlsRef.current.get(file as File)!
      }
      // Create new URL and store it
      const url = URL.createObjectURL(file)
      blobUrlsRef.current.set(file as File, url)
      return url
    })
  }, [images])

  // Register image capture handler with parent
  useEffect(() => {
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
    onImageCapture(handleImageCapture)
    // Cleanup: unregister handler when component unmounts
    return () => {
      onImageCapture(() => {})
    }
  }, [onImageCapture])

  useEffect(() => {
    registerSubmitCallback(() => handleSubmit())
  }, [registerSubmitCallback, handleSubmit])

  const handleImageUpload = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const files = event.target.files
      if (!files || files.length === 0) return

      // Validate file sizes before adding
      const validFiles = Array.from(files).filter(validateFileSizeCallback)
      if (validFiles.length > 0) {
        setImages((prev) => [...prev, ...validFiles])
      }
    },
    []
  )

  const handlePDFUpload = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const files = event.target.files
      if (!files || files.length === 0) return

      // Validate file sizes before adding
      const validFiles = Array.from(files).filter(validateFileSizeCallback)
      if (validFiles.length > 0) {
        setDocuments((prev) => [...prev, ...validFiles])
      }
    },
    []
  )

  const handleAudioUpload = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const files = event.target.files
      if (!files || files.length === 0) return

      // Validate file sizes before adding
      const validFiles = Array.from(files).filter(validateFileSizeCallback)
      if (validFiles.length > 0) {
        setAudios((prev) => [...prev, ...validFiles])
      }
    },
    []
  )

  const handleClearImage = useCallback((idx: number) => {
    setImages((prev) => {
      const removed = prev[idx]
      // Revoke blob URL if it's a File object
      if (removed instanceof File && blobUrlsRef.current.has(removed)) {
        const url = blobUrlsRef.current.get(removed)!
        URL.revokeObjectURL(url)
        blobUrlsRef.current.delete(removed)
      }
      return prev.filter((_, i) => i !== idx)
    })
  }, [])

  // Memoized handler functions to prevent unnecessary re-renders
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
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
    },
    [isMobile, appendToMessage, handleSubmit]
  )

  const handleTextareaChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => setMessage(e.target.value),
    [setMessage]
  )

  const handlePaste = useCallback((event: React.ClipboardEvent) => {
    const items = event.clipboardData.items
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf("image") !== -1) {
        const blob = items[i].getAsFile()
        if (blob) {
          // Create a File object with a default name for validation
          const file = new File([blob], "pasted-image.png", { type: blob.type })
          if (validateFileSizeCallback(file)) {
            setImages((prev) => [...prev, file])
            event.preventDefault()
            break
          }
        }
      }
    }
  }, [])

  const handleGalleryClick = useCallback(() => {
    document.getElementById("image-upload")?.click()
  }, [])

  const handlePDFClick = useCallback(() => {
    document.getElementById("pdf-upload")?.click()
  }, [])

  const handleAudioClick = useCallback(() => {
    document.getElementById("audio-upload")?.click()
  }, [])

  const handleExpandClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation()
      triggerHaptic(HapticPattern.Light)
      openComposeModal()
    },
    [openComposeModal]
  )

  const handleImagePreviewClick = useCallback(
    (imageUrl: string) => {
      setMediaUrl(imageUrl)
      modal.createOpenHandler("imageViewer")()
    },
    [setMediaUrl, modal]
  )

  const createImageClearHandler = useCallback(
    (idx: number) => (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      handleClearImage(idx)
    },
    [handleClearImage]
  )

  // Memoize expensive className computation
  const textareaClassName = useMemo(
    () =>
      cn(
        "resize-none w-full px-3 py-2.5 pr-12 rounded-lg transition-all", // Added pr-12 for button space
        "min-h-[64px] max-h-[200px]", // grow from ~4 lines up to 200px
        autoScroll ? "overflow-y-auto" : "overflow-y-hidden", // toggle scroll
        "focus-visible:ring-1 focus-visible:ring-primary"
      ),
    [autoScroll]
  )

  // Auto-resize when message changes (debounced)
  useAutoResizeTextarea(textAreaRef, {
    value: message,
    maxHeight: 200,
    debounceMs: 100,
    onScrollChange: setAutoScroll,
  })

  const vibrateLight = () => triggerHaptic(HapticPattern.Light)

  return (
    <div
      className="w-full z-200 backdrop-blur-md border-t border-border"
      style={{
        background:
          theme === "light"
            ? "linear-gradient(135deg, rgba(100, 120, 200, 0.08) 0%, rgba(60, 180, 120, 0.08) 50%, rgba(200, 160, 50, 0.08) 100%), rgba(255, 255, 255, 0.95)"
            : "rgba(18, 18, 18, 0.9)",
        paddingBottom:
          isIOS && isPWA
            ? `0px`
            : isPWA && !isIOS
              ? "env(safe-area-inset-bottom)"
              : isIOS
                ? `${safeAreaBottom}px`
                : "env(safe-area-inset-bottom)",
      }}
    >
      <form
        className="px-3 py-2 relative w-full"
        onSubmit={handleSubmit}
        onPaste={handlePaste}
      >
        {showSalesPitch ? (
          <Card className="w-full border-none shadow-none bg-transparent">
            <CardHeader className="p-3 pb-1">
              <CardTitle className="text-base font-semibold">
                Out of Ditto Tokens
              </CardTitle>
            </CardHeader>
            <CardContent className="p-3 pt-1 pb-2 text-sm">
              {(user?.data?.planTier ?? 0) > 0 ? (
                <>
                  You&apos;ve run out of tokens. Upgrade your plan or buy extra
                  tokens to keep using{" "}
                  <Badge variant="outline" className="font-medium ml-1">
                    {preferences.preferences?.mainModel || ""}
                  </Badge>
                </>
              ) : (
                <>
                  Subscribe or buy tokens to keep using{" "}
                  <Badge variant="outline" className="font-medium ml-1">
                    {preferences.preferences?.mainModel || ""}
                  </Badge>
                </>
              )}
            </CardContent>
            <CardFooter className="flex flex-col gap-2 p-3 pt-0">
              {!user?.data?.planTier && (
                <Button
                  variant="default"
                  size="sm"
                  className="w-full justify-start"
                  onClick={openSubscriptionsTab}
                >
                  <Crown className="mr-2 h-4 w-4" /> Subscribe to a Plan
                </Button>
              )}

              {(user?.data?.planTier ?? 0) > 0 &&
                (user?.data?.planTier ?? 0) < 3 && (
                  <Button
                    variant="default"
                    size="sm"
                    className="w-full justify-start"
                    onClick={openSubscriptionsTab}
                  >
                    <Crown className="mr-2 h-4 w-4" /> Manage Subscription
                  </Button>
                )}

              <Button
                variant="outline"
                size="sm"
                className="w-full justify-start"
                onClick={openTokenModal}
              >
                <CreditCard className="mr-2 h-4 w-4" />
                Buy Tokens
              </Button>
            </CardFooter>
          </Card>
        ) : (
          // Regular send message UI
          <>
            <div className="relative w-full mb-2">
              <Textarea
                ref={textAreaRef}
                onKeyDown={handleKeyDown}
                value={message}
                onChange={handleTextareaChange}
                placeholder={
                  isWaitingForResponse
                    ? "Ditto is responding..."
                    : "Message Ditto"
                }
                disabled={isUploading}
                className={textareaClassName}
                style={{
                  backgroundColor: theme === "light" ? "#ffffff" : undefined,
                  opacity: isUploading ? 0.6 : isWaitingForResponse ? 0.85 : 1,
                  cursor: isUploading ? "not-allowed" : "text",
                }}
              />
            </div>

            <div className="flex items-center justify-between w-full relative">
              <div className="flex items-center gap-1.5">
                {/* Expand button */}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={handleExpandClick}
                      disabled={isUploading}
                      aria-label="Expand message"
                      className="h-10 w-10 rounded-full bg-white dark:bg-background ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50 hover:scale-110 hover:ring-blue-500 hover:shadow-md hover:shadow-blue-500/80 transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                    >
                      <Expand className="h-5 w-5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    {isUploading ? "Uploading files..." : "Expand editor"}
                  </TooltipContent>
                </Tooltip>

                {/* Camera button - only shown if camera is available */}
                {hasCamera && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={onCameraOpen}
                        disabled={isUploading}
                        aria-label="Open camera"
                        className="h-10 w-10 rounded-full bg-white dark:bg-background ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50 hover:scale-110 hover:ring-blue-500 hover:shadow-md hover:shadow-blue-500/80 transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                        onPointerDown={vibrateLight}
                      >
                        <Camera className="h-5 w-5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      {isUploading ? "Uploading files..." : "Camera"}
                    </TooltipContent>
                  </Tooltip>
                )}

                {/* Media dropdown menu */}
                <DropdownMenu>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={isUploading}
                          aria-label="Add media"
                          className="h-10 w-10 rounded-full bg-white dark:bg-background ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50 hover:scale-110 hover:ring-blue-500 hover:shadow-md hover:shadow-blue-500/80 transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                          onPointerDown={vibrateLight}
                        >
                          <Paperclip className="h-5 w-5" />
                        </Button>
                      </DropdownMenuTrigger>
                    </TooltipTrigger>
                    <TooltipContent>
                      {isUploading ? "Uploading files..." : "Add media"}
                    </TooltipContent>
                  </Tooltip>
                  <DropdownMenuContent align="start">
                    <DropdownMenuItem
                      onClick={handleGalleryClick}
                      onPointerDown={vibrateLight}
                      className="h-12"
                    >
                      <Image className="mr-2 h-4 w-4" />
                      <span>Photo</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={handlePDFClick}
                      onPointerDown={vibrateLight}
                      className="h-12"
                    >
                      <FileText className="mr-2 h-4 w-4" />
                      <span>PDF</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={handleAudioClick}
                      onPointerDown={vibrateLight}
                      className="h-12"
                    >
                      <AudioLines className="mr-2 h-4 w-4" />
                      <span>Audio</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>

              {/* Removed bottom-center Live Mode button */}

              <div className="flex items-center gap-1.5">
                {/* Send/Stop button */}
                <Tooltip>
                  <TooltipTrigger asChild>
                    {isWaitingForResponse ? (
                      <Button
                        variant="destructive"
                        size="icon"
                        type="button"
                        onClick={handleStopGeneration}
                        aria-label="Stop generation"
                        className="h-10 w-10 rounded-full ring-2 ring-primary/50 shadow-lg shadow-primary/50"
                        onPointerDown={vibrateLight}
                      >
                        <Square className="h-5 w-5" />
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="icon"
                        type="submit"
                        disabled={showSalesPitch || isUploading}
                        aria-label={
                          isUploading ? "Uploading files..." : "Send message"
                        }
                        className="h-10 w-10 p-0 rounded-full border-none ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50 hover:scale-110 hover:ring-blue-500 hover:shadow-md hover:shadow-blue-500/80 transition-all bg-white dark:bg-transparent hover:bg-white/90 dark:hover:bg-transparent focus:bg-white/90 dark:focus:bg-transparent disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                        onPointerDown={vibrateLight}
                      >
                        <SendHorizonal className="h-5 w-5" />
                      </Button>
                    )}
                  </TooltipTrigger>
                  <TooltipContent>
                    {showSalesPitch
                      ? "You need tokens to use this model"
                      : isUploading
                        ? "Uploading files..."
                        : isWaitingForResponse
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
              onChange={handleImageUpload}
            />
            <input
              id="pdf-upload"
              type="file"
              multiple
              accept="application/pdf"
              style={{ display: "none" }}
              onChange={handlePDFUpload}
            />
            <input
              id="audio-upload"
              type="file"
              multiple
              accept="audio/wav, audio/x-wav, audio/mp3, audio/mpeg, audio/mp4, audio/x-m4a"
              style={{ display: "none" }}
              onChange={handleAudioUpload}
            />
          </>
        )}

        {/* Media previews */}
        {(images.length > 0 || documents.length > 0 || audios.length > 0) && (
          <div className="absolute bottom-full left-3 mb-3 flex gap-2 flex-wrap max-w-[calc(100vw-2rem)]">
            {/* Image previews */}
            {images.map((img, idx) => {
              const imageUrl = imageUrls[idx]
              return (
                <div
                  key={`img-${idx}`}
                  className="bg-background/85 backdrop-blur-md rounded-md flex items-center shadow-md border border-border overflow-hidden cursor-pointer relative"
                  onClick={() => handleImagePreviewClick(imageUrl)}
                >
                  <img
                    src={imageUrl}
                    alt="Preview"
                    className="w-12 h-12 object-cover"
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    type="button"
                    className="absolute right-0 top-0 h-6 w-6 rounded-full bg-background/50 hover:bg-background/80 text-foreground/80"
                    onClick={createImageClearHandler(idx)}
                  >
                    <X className="h-3 w-3" />
                  </Button>
                </div>
              )
            })}

            {/* PDF previews */}
            {documents.map((doc, idx) => (
              <div
                key={`doc-${idx}`}
                className="bg-background/85 backdrop-blur-md rounded-md flex items-center justify-center shadow-md border border-border overflow-hidden relative w-12 h-12"
              >
                <FileText className="w-6 h-6 text-muted-foreground" />
                <Button
                  variant="ghost"
                  size="icon"
                  type="button"
                  className="absolute right-0 top-0 h-6 w-6 rounded-full bg-background/50 hover:bg-background/80 text-foreground/80"
                  onClick={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    setDocuments((prev) => prev.filter((_, i) => i !== idx))
                  }}
                >
                  <X className="h-3 w-3" />
                </Button>
              </div>
            ))}

            {/* Audio previews */}
            {audios.map((audio, idx) => (
              <div
                key={`audio-${idx}`}
                className="bg-background/85 backdrop-blur-md rounded-md flex items-center justify-center shadow-md border border-border overflow-hidden relative w-12 h-12"
              >
                <AudioLines className="w-6 h-6 text-muted-foreground" />
                <Button
                  variant="ghost"
                  size="icon"
                  type="button"
                  className="absolute right-0 top-0 h-6 w-6 rounded-full bg-background/50 hover:bg-background/80 text-foreground/80"
                  onClick={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    setAudios((prev) => prev.filter((_, i) => i !== idx))
                  }}
                >
                  <X className="h-3 w-3" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </form>
    </div>
  )
}
