import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  deep,
  For,
  lazy,
  Loading,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import { getAPIBaseURL } from "@/firebaseConfig"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Loader2,
  Pencil,
  WandSparkles,
} from "lucide-solid"
import type {
  AgentArtifact,
  AgentArtifactAttachment,
  AgentArtifactReadResult,
} from "@/api/agentArtifacts"
import {
  fetchAgentArtifactContent,
  readAgentArtifact,
} from "@/api/agentArtifacts"
import { useArtifactFileDownload } from "@/hooks/useArtifactFileDownload"
import { downloadBlob } from "@/lib/artifactDownloads"
import type { ShareVisibility } from "@/api/artifactShares"
import { FLAG_DOCX_ARTIFACTS } from "@/api/features"
import { friendDisplayName, friendshipCounterpart } from "@/api/friends"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import {
  type ArtifactDetailsData,
  ArtifactDetailsDialog,
} from "@/components/artifacts/ArtifactDetailsDialog"
import ArtifactAudioPlayer from "@/components/artifacts/ArtifactAudioPlayer"
import {
  type ArtifactImageURLLoader,
  type ArtifactImageURLResolver,
  isValidArtifactID,
  uniqueStrings,
} from "@/components/artifacts/MarkdownWysiwygEditor"
import DocumentEditor from "@/components/artifacts/DocumentEditor"
import DocumentAssistantSheet, {
  type DocumentAssistantReviewVariant,
} from "@/components/artifacts/DocumentAssistantSheet"
import type {
  DocumentAssistantEditorBridge,
  PreparedDocumentAssistantProposal,
} from "@/components/artifacts/documentAssistantEditor"
import { useDocumentAssistant } from "@/hooks/useDocumentAssistant"
import {
  canAutoApplyDocumentProposal,
  type DocumentAssistantSubmission,
  documentInstructionAllowsFormatting,
} from "@/lib/documentAssistant"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Popover, PopoverContent, PopoverPortal } from "@/components/ui/popover"
import { DittoHandleForm } from "@/components/DittoHandleForm"
import { requiresPersonalShareHandle } from "@/components/artifacts/artifactShareScope"
import { BrandIcon, type IconName } from "@/components/shell/Brand"
import DocumentWorkspace from "@/components/files/DocumentWorkspace"
import { fileKind } from "@/components/files/FileDirectoryControls"
import type { FilePreviewTarget } from "@/components/files/FilesDirectory"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import {
  useAgentArtifactRead,
  useAgentArtifactShare,
  useDeleteAgentArtifact,
  useGrantShareAccess,
  usePublishAgentArtifactShare,
  useRenameAgentArtifact,
  useRevokeShareAccess,
  useShareAccessList,
  useUnpublishAgentArtifactShare,
  useUpdateAgentArtifactContent,
} from "@/hooks/useAgentArtifacts"
import { useActiveGraphKgID, useActiveGraphState } from "@/hooks/useActiveGraph"
import { useUser } from "@/hooks/useUser"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { useAuth } from "@/hooks/useAuth"
import {
  registerSurfaceLeaveGuard,
  runAfterSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
import {
  clearFileDraft,
  fileDraftKey,
  type FileDraftScope,
  readFileDraft,
  writeFileDraft,
} from "@/lib/fileDrafts"
import { useFeature } from "@/hooks/useFeatures"
import { useFriends } from "@/hooks/useFriends"
import { useImageViewerHandler } from "@/hooks/useImageViewerHandler"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { isDesktopApp } from "@/lib/platform"
import {
  artifactDisplayKind,
  artifactOpenURL,
  getArtifactKindLabel,
  htmlFrameSandbox,
  OPAQUE_HTML_FRAME_SANDBOX,
  safeBrowserURL,
} from "@/lib/artifactTypes"
import { track } from "@/lib/analytics"
import { copyTextToClipboard } from "@/lib/clipboard"
import { parseCsv } from "@/lib/csvUtils"
import { parseDittoLink } from "@/lib/ditto-links"
import { formatTimestamp } from "@/lib/time"
import { containFocusedDocument } from "@/lib/focusedDocument"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { useDialogOverlayMount } from "@/lib/overlayMount"
import { notifyError, sendErrorFeedback, toUserFacingError } from "@/lib/errors"
import { getErrorCode, hasErrorStatus } from "@/types/errors"
import {
  previewDownloadName,
  previewStatusLabel,
  previewTitle,
} from "@/components/files/filePreviewChrome"
import type { JSX } from "@solidjs/web"

const PdfPreview = lazy(() => import("@/components/PdfPreview"))
const DocxArtifactViewer = lazy(() => import("@/components/DocxArtifactViewer"))
export const DOCUMENT_AUTOSAVE_DELAY_MS = 800
const artifactImageURLCacheKey = (
  kgID: string,
  agentId: string,
  artifactId: string
) => JSON.stringify([kgID, agentId, artifactId])

/**
 * The single V2 file previewer. Every "open this file" affordance in the app
 * lands here — Folders rows, search hits, chat-feed artifact cards, markdown
 * `ditto://artifact` links, agent-task outputs and share notifications.
 *
 * File identity and save state share one bar. Markdown owns a document
 * workspace with a live outline and the same guarded editor used elsewhere.
 */
const WorkbookEditor = lazy(() => import("../workbook/WorkbookEditor"))
const WorkbookLoading = () => (
  <div class="directory-state" role="status">
    Opening workbook…
  </div>
)

export default function FilePreview(props: {
  target: FilePreviewTarget
  onBack: () => void
  backLabel?: string
  backText?: string
  /** Standalone Files documents open focused; embedded inspectors stay inline. */
  focusDocument?: boolean
  onArtifactResolved?: (artifact: AgentArtifact) => void
}) {
  if (
    import.meta.env.DEV &&
    new URLSearchParams(window.location.search).get("workbook-preview") === "1"
  ) {
    return (
      <Loading fallback={<WorkbookLoading />}>
        <WorkbookEditor
          onBack={() => {
            const url = new URL(window.location.href)
            url.searchParams.delete("workbook-preview")
            window.location.assign(url.href)
          }}
        />
      </Loading>
    )
  }
  const t = useT()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const documentReturnFocus =
    document.activeElement instanceof HTMLElement &&
    document.activeElement !== document.body
      ? document.activeElement
      : null
  const [draft, setDraft] = createSignal(props.target.artifact?.content || "")
  const [viewMode, setViewMode] = createSignal<"preview" | "source">("preview")
  const [isEditing, setIsEditing] = createSignal(true)
  const [shareOpen, setShareOpen] = createSignal(false)
  const [assistantOpen, setAssistantOpen] = createSignal(false)
  const [assistantPrompt, setAssistantPrompt] = createSignal("")
  const [assistantReviewNotice, setAssistantReviewNotice] = createSignal("")
  const [assistantBridge, setAssistantBridge] =
    createSignal<DocumentAssistantEditorBridge>()
  const [assistantSelection, setAssistantSelection] = createSignal("")
  const [assistantVariants, setAssistantVariants] = createSignal<
    DocumentAssistantReviewVariant[]
  >([])
  const [assistantVariantId, setAssistantVariantId] = createSignal("")
  const [assistantReviewError, setAssistantReviewError] = createSignal("")
  const [assistantApplied, setAssistantApplied] =
    createSignal<PreparedDocumentAssistantProposal | null>(null)
  const [fullscreen, setFullscreen] = createSignal(false)
  const [renaming, setRenaming] = createSignal(false)
  const [confirmingDelete, setConfirmingDelete] = createSignal(false)
  const [documentOutlineHost, setDocumentOutlineHost] =
    createSignal<HTMLElement>()
  const [details, setDetails] = createSignal<ArtifactDetailsData | null>(null)
  const [draftBaseRevision, setDraftBaseRevision] = createSignal<number | null>(
    props.target.artifact?.revision ?? null
  )
  const [draftSourceContent, setDraftSourceContent] = createSignal(draft())
  const [saveConflict, setSaveConflict] = createSignal(false)
  const [savePending, setSavePending] = createSignal(false)
  const [saveError, setSaveError] = createSignal("")
  const [saved, setSaved] = createSignal(false)
  const [restoredDraft, setRestoredDraft] = createSignal(false)
  const [localDraftAvailable, setLocalDraftAvailable] = createSignal(true)
  const [initializedDraftKey, setInitializedDraftKey] = createSignal<
    string | null
  >(null)
  const [leaveOpen, setLeaveOpen] = createSignal(false)
  let resolveLeave: ((allowed: boolean) => void) | undefined
  let disposed = false
  const [conflictResolutionPending, setConflictResolutionPending] =
    createSignal(false)
  const [editorRestoreToken, setEditorRestoreToken] = createSignal(0)
  const [artifactImageURLs, setArtifactImageURLs] = createSignal<
    Record<string, string>
  >({})
  const [artifactImageHydrationToken, setArtifactImageHydrationToken] =
    createSignal(0)

  const { sessions } = useThreads()
  const activeGraph = useActiveGraphState()
  const activeKgID = useActiveGraphKgID()
  const [serverAudioCanDownload, setServerAudioCanDownload] = createSignal<
    boolean | null
  >(null)
  createEffect(
    () => [props.target.agentId, props.target.artifactId, activeKgID()],
    () => {
      setServerAudioCanDownload(null)
    }
  )
  const canDownloadAudio = createMemo(() => {
    const serverVerdict = serverAudioCanDownload()
    if (serverVerdict !== null) return serverVerdict
    return activeGraph().canAdminister === true
  })
  const { user: authUser } = useAuth()
  const initialPrincipalScope = JSON.stringify([authUser()?.uid, activeKgID()])
  const { viewMemory } = useMemoryViewer()
  const { handleImageClick } = useImageViewerHandler()
  const docxEnabled = useFeature(FLAG_DOCX_ARTIFACTS)
  const allAgentIds = () => sessions().map((session) => session.id)

  const readQuery = useAgentArtifactRead(
    () => props.target.agentId,
    () => props.target.artifactId,
    () => true,
    { allAgentIds }
  )
  const updateArtifact = useUpdateAgentArtifactContent()
  const renameArtifact = useRenameAgentArtifact()
  const deleteArtifact = useDeleteAgentArtifact()
  const shareQuery = useAgentArtifactShare(
    () => props.target.agentId,
    () => props.target.artifactId
  )

  const detail = createMemo(() => {
    const result = queryData(readQuery)
    return result ? deep(result) : undefined
  })
  const artifact = createMemo<AgentArtifact | undefined>(() =>
    activeKgID() === undefined
      ? undefined
      : (detail()?.artifact ??
        (JSON.stringify([authUser()?.uid, activeKgID()]) ===
        initialPrincipalScope
          ? (props.target.artifact ?? undefined)
          : undefined))
  )
  const attachment = createMemo<AgentArtifactAttachment | undefined>(
    () => detail()?.attachment
  )
  const shareURL = createMemo(() => queryData(shareQuery)?.publicUrl || "")

  const displayKind = createMemo(() => {
    const current = artifact()
    if (!current) return "unknown" as const
    const detected = artifactDisplayKind(current, {
      content: draft(),
      attachment: attachment(),
    })
    if (
      (detected === "unknown" || detected === "external") &&
      ["md", "markdown"].includes(current.fileType.toLowerCase())
    ) {
      return "markdown" as const
    }
    return detected
  })
  const isPlainText = createMemo(() => {
    const current = artifact()
    if (!current) return false
    return (
      displayKind() === "unknown" &&
      (current.contentType.startsWith("text/") ||
        ["css", "js", "json", "jsonl", "ts", "txt"].includes(
          current.fileType.toLowerCase()
        ))
    )
  })
  const loadPdfFallback = createMemo(() => {
    if (!isDesktopApp() || displayKind() !== "pdf") return
    const file = artifact()
    const kg = activeKgID()
    const uid = authUser()?.uid
    if (!file || kg === undefined || !uid) return

    return async (signal: AbortSignal) => {
      if (authUser()?.uid !== uid || activeKgID() !== kg)
        throw new DOMException("The file workspace changed", "AbortError")
      const response = await fetchAgentArtifactContent(
        file.agentId || "main",
        file.id,
        { kg, signal }
      )
      return response.blob()
    }
  })
  const canShowSource = createMemo(
    () => ["html", "markdown", "csv"].includes(displayKind()) || isPlainText()
  )
  const sourceMessageID = createMemo(() => {
    const metadata = artifact()?.metadata
    return metadata?.origin === "chat-response" &&
      metadata.sourceKgID === activeKgID() &&
      typeof metadata.originPairID === "string" &&
      metadata.originPairID.trim()
      ? metadata.originPairID
      : null
  })
  const canCopyContent = createMemo(() => canShowSource() && !!draft())
  const editable = () => !!artifact()?.editable
  // A bounded read is a preview, never a complete replacement document, and
  // a file whose body did not load has nothing to edit: saving the empty
  // editor would overwrite the stored file (DITTO-955).
  const canEditContent = () => {
    const current = detail()
    return editable() && !!current && !current.truncated
  }
  const title = createMemo(() => previewTitle(artifact()))
  const openURL = createMemo(() => artifactOpenURL(artifact(), attachment()))
  const draftScope = (): FileDraftScope | null => {
    const uid = authUser()?.uid
    const kgID = activeKgID()
    const file = artifact()
    return uid && kgID !== undefined && file?.id === props.target.artifactId
      ? { uid, kgID, agentId: file.agentId, artifactId: file.id }
      : null
  }
  const draftKey = () => {
    const scope = draftScope()
    return scope ? fileDraftKey(scope) : null
  }
  const dirty = () => draft() !== draftSourceContent()
  const updateDraft = (content: string): void => {
    if (content === draft()) return

    setDraft(content)
    // Opening recovered work alone must not publish it. A new edit resumes
    // autosave; otherwise the recovery banner offers an explicit Save.
    setRestoredDraft(false)
  }
  const status = createMemo(() => {
    if (savePending()) return t(msg("Saving…"))
    if (saveConflict()) return t(msg("Save conflict"))
    if (saveError()) return t(msg("Save failed"))
    if (detail()?.truncated) return t(msg("Partial preview"))
    if (dirty())
      return localDraftAvailable()
        ? t(msg("Unsaved changes"))
        : t(msg("Unsaved · local backup unavailable"))
    if (
      saved() ||
      (displayKind() === "markdown" && initializedDraftKey() !== null)
    )
      return t(msg("Saved"))
    return previewStatusLabel({
      saving: false,
      renaming: renameArtifact.isPending,
      deleting: deleteArtifact.isPending,
      sourceMode: viewMode() === "source",
      editable: editable(),
    })
  })

  const replaceDraftWithRemote = (
    current: AgentArtifactReadResult,
    restoreEditor: boolean
  ): void => {
    setDraft(current.content)
    setDraftSourceContent(current.content)
    setDraftBaseRevision(current.revision)
    setSaveConflict(false)
    setSaveError("")
    setRestoredDraft(false)
    if (restoreEditor) setEditorRestoreToken((token) => token + 1)
  }

  let draftIdentityRevision = 0
  let requestedDraftIdentity = ""
  let previousDraftContent = ""
  let previousArtifactId = props.target.artifactId
  let hasInitializedDraft = false
  createEffect(
    () => ({
      identity: JSON.stringify([
        authUser()?.uid,
        activeKgID(),
        props.target.agentId,
        props.target.artifactId,
      ]),
      result: detail(),
      scope: draftScope(),
      initialized: initializedDraftKey(),
      pending: savePending(),
      content: draft(),
      sourceContent: draftSourceContent(),
      baseRevision: draftBaseRevision(),
    }),
    ({ identity, result, scope }) => {
      const identityChanged = identity !== requestedDraftIdentity
      if (identityChanged) {
        draftIdentityRevision += 1
        previousDraftContent = draft()
        const artifactChanged = previousArtifactId !== props.target.artifactId
        previousArtifactId = props.target.artifactId
        requestedDraftIdentity = identity

        setInitializedDraftKey(null)
        setDraft("")
        setDraftSourceContent("")
        setDraftBaseRevision(null)
        setViewMode("preview")
        // Cache acknowledgements and refetches must preserve the chosen mode.
        setIsEditing(true)
        setRenaming(false)
        setSaveConflict(false)
        setSaveError("")
        setSavePending(false)
        setConflictResolutionPending(false)
        setSaved(false)
        setRestoredDraft(false)
        if (artifactChanged) {
          setArtifactImageURLs({})
          setArtifactImageHydrationToken((token) => token + 1)
        }
        resolveLeave?.(false)
        resolveLeave = undefined
        setLeaveOpen(false)
      }
      const current = result
      if (!current || !scope || current.artifact.id !== props.target.artifactId)
        return
      const key = fileDraftKey(scope)
      if (identityChanged || initializedDraftKey() !== key) {
        const local = current.artifact.editable ? readFileDraft(scope) : null

        if (local && local.content !== current.content) {
          setDraft(local.content)
          setDraftSourceContent(local.sourceContent)
          setDraftBaseRevision(
            current.content === local.sourceContent
              ? current.revision
              : local.baseRevision
          )
          setSaveConflict(current.content !== local.sourceContent)
          setRestoredDraft(true)
          if (hasInitializedDraft) setEditorRestoreToken((token) => token + 1)
        } else {
          replaceDraftWithRemote(
            current,
            hasInitializedDraft && previousDraftContent !== current.content
          )
        }
        hasInitializedDraft = true
        setInitializedDraftKey(key)

        return
      }

      // The mutation updates the query cache before its promise resolves. Wait
      // for its acknowledgement before comparing that content with newer typing.
      if (savePending()) return
      const baseRevision = draftBaseRevision()
      if (baseRevision !== null && current.revision < baseRevision) return
      if (
        current.revision === baseRevision &&
        current.content === draftSourceContent()
      )
        return
      if (current.content !== draftSourceContent()) {
        if (current.content === draft()) {
          setDraftSourceContent(current.content)
          setDraftBaseRevision(current.revision)
          setSaveConflict(false)
        } else if (!dirty()) {
          replaceDraftWithRemote(current, true)
        } else {
          setSaveConflict(true)
        }
        return
      }
      // Only metadata changed: preserve the draft, advance its actual CAS base.
      setDraftBaseRevision(current.revision)
    }
  )

  createEffect(
    () => ({
      scope: draftScope(),
      baseRevision: draftBaseRevision(),
      initialized: initializedDraftKey(),
      content: draft(),
      sourceContent: draftSourceContent(),
    }),
    ({ scope, baseRevision, initialized, content, sourceContent }) => {
      if (
        !scope ||
        initialized !== fileDraftKey(scope) ||
        baseRevision === null
      )
        return
      const ok =
        content === sourceContent
          ? clearFileDraft(scope)
          : writeFileDraft(scope, { content, sourceContent, baseRevision })
      setLocalDraftAvailable(ok)
    }
  )

  const draftOwnershipKey = (): string | null => {
    const key = draftKey()
    return key ? JSON.stringify([key, draftIdentityRevision]) : null
  }
  const stillOwnsDraft = (ownershipKey: string): boolean =>
    !disposed &&
    draftOwnershipKey() === ownershipKey &&
    initializedDraftKey() === draftKey()

  const finishLeave = (allowed: boolean): void => {
    setLeaveOpen(false)
    const resolve = resolveLeave
    resolveLeave = undefined
    resolve?.(allowed)
  }
  const unregisterLeaveGuard = registerSurfaceLeaveGuard({
    shouldBlock: () => dirty() || savePending(),
    beforeLeave: () =>
      new Promise<boolean>((resolve) => {
        resolveLeave = resolve
        setLeaveOpen(true)
      }),
  })
  onCleanup(() => {
    disposed = true
    unregisterLeaveGuard()
    resolveLeave?.(false)
    resolveLeave = undefined
  })
  onSettled(() => {
    const warnBeforeUnload = (event: BeforeUnloadEvent): void => {
      if (!dirty() && !savePending()) return
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", warnBeforeUnload)
    return () => window.removeEventListener("beforeunload", warnBeforeUnload)
  })
  // A by-id open (chat card, deep link, notification) has no artifact in hand,
  // so Recents can only learn about it once the detail read lands.
  createEffect(
    () => detail()?.artifact,
    (resolved) => {
      if (resolved) props.onArtifactResolved?.(resolved)
    }
  )

  let rootRef: HTMLDivElement | undefined
  let fullscreenRef: HTMLButtonElement | undefined
  let renameInputRef: HTMLInputElement | undefined

  createEffect(
    () =>
      [draftKey(), displayKind(), props.focusDocument, isDesktop()] as const,
    ([key, kind, focusDocument, desktop]) => {
      if (!key || kind === "unknown") return
      // Focused Files documents use the whole app shell on desktop. Mobile
      // opens them as a full-screen surface to preserve the narrow viewport.
      setFullscreen(kind === "markdown" && !!focusDocument && !desktop)
    }
  )

  const toggleFullscreen = (): void => {
    const next = !fullscreen()
    setFullscreen(next)
    track("files", { action: next ? "fullscreen_on" : "fullscreen_off" })
  }

  // File actions drawer: opens under the header from the "…" button.
  const [actionsOpen, setActionsOpen] = createSignal(false)
  let actionsTrigger: HTMLButtonElement | undefined
  let actionsDrawer: HTMLDivElement | undefined
  let shareTrigger: HTMLButtonElement | undefined
  let sharePointerWasOpen: boolean | undefined
  const [shareAnchor, setShareAnchor] = createSignal<HTMLElement>()
  const resolveShareAnchor = (): HTMLElement | undefined => {
    if (
      shareTrigger &&
      shareTrigger.isConnected &&
      shareTrigger.getBoundingClientRect().width > 0
    ) {
      return shareTrigger
    }
    if (actionsTrigger && actionsTrigger.isConnected) return actionsTrigger
    return undefined
  }
  const openShare = (preferredAnchor?: HTMLElement): void => {
    setShareAnchor(
      preferredAnchor &&
        preferredAnchor.isConnected &&
        preferredAnchor.getBoundingClientRect().width > 0
        ? preferredAnchor
        : resolveShareAnchor()
    )
    setShareOpen(true)
  }
  const actionsDrawerId = `preview-actions-${createUniqueId()}`
  let actionsPointerWasOpen: boolean | undefined
  const closeActions = (returnFocus = false): void => {
    setActionsOpen(false)
    if (returnFocus) actionsTrigger?.focus({ preventScroll: true })
  }
  createEffect(actionsOpen, (open) => {
    if (!open) return
    const dismiss = (event: PointerEvent): void => {
      const target = event.target as Node
      if (actionsDrawer?.contains(target) || actionsTrigger?.contains(target))
        return
      // Only text-entry targets reliably take focus from a pointer (Safari and
      // Firefox on macOS skip buttons and links). Otherwise removing the
      // focused menu item strands focus on the body.
      const acceptsFocus =
        target instanceof Element &&
        (!!target.closest(
          "input:not(:disabled), select:not(:disabled), textarea:not(:disabled)"
        ) ||
          isEditableContent(target))
      closeActions(!acceptsFocus)
    }
    document.addEventListener("pointerdown", dismiss)
    return () => document.removeEventListener("pointerdown", dismiss)
  })
  /** Menu keyboard model: arrows move, Home/End jump, Escape closes. */
  const onActionsKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.preventDefault()
      closeActions(true)
      return
    }
    const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"]
    if (![...keys, "Home", "End"].includes(event.key)) return
    const items = Array.from(
      actionsDrawer?.querySelectorAll<HTMLElement>(
        "[role=menuitem]:not(:disabled)"
      ) ?? []
    )
    if (!items.length) return
    const current = items.indexOf(document.activeElement as HTMLElement)
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? items.length - 1
          : (current + step + items.length) % items.length
    event.preventDefault()
    items[next].focus({ preventScroll: true })
  }
  const DrawerAction = (action: {
    /** A product icon, or a Lucide element where the product set has none. */
    icon: IconName | JSX.Element
    label: string
    onSelect: () => void
    danger?: boolean
    disabled?: boolean
  }) => (
    <button
      type="button"
      role="menuitem"
      disabled={action.disabled}
      tabindex="-1"
      class={["preview-drawer-item", { "menu-danger": !!action.danger }]}
      onClick={() => {
        // Return focus to "…" before the action runs; an action that opens
        // a dialog then takes focus from there as usual.
        closeActions(true)
        action.onSelect()
      }}
    >
      {typeof action.icon === "string" ? (
        <BrandIcon name={action.icon as IconName} />
      ) : (
        action.icon
      )}
      <span>{action.label}</span>
    </button>
  )

  createEffect(
    () => !!props.focusDocument && displayKind() === "markdown" && fullscreen(),
    (contain) => {
      if (!contain || !rootRef) return
      return containFocusedDocument(
        rootRef,
        documentReturnFocus,
        rootRef.closest<HTMLElement>(".files-surface")
      )
    }
  )

  // Focus follows the mode change so a keyboard user is not stranded on a
  // button that just moved out from under them.
  createEffect(fullscreen, (isFullscreen, previous) => {
    if (previous === undefined) return
    if (isFullscreen || isDesktop()) rootRef?.focus()
    else fullscreenRef?.focus()
  })

  onSettled(() => {
    if (fullscreen()) rootRef?.focus({ preventScroll: true })
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing || event.key !== "Escape")
        return
      // A dialog or share sheet on top owns Escape first.
      if (
        shareOpen() ||
        assistantOpen() ||
        confirmingDelete() ||
        details() !== null ||
        leaveOpen() ||
        renaming() ||
        (event.target instanceof Element &&
          event.target.closest(
            '[role="dialog"], [role="menu"], [role="listbox"]'
          ))
      )
        return
      if (displayKind() === "markdown" && props.focusDocument) {
        event.preventDefault()
        runAfterSurfaceLeave(props.onBack)
        return
      }
      if (!fullscreen()) return
      event.preventDefault()
      setFullscreen(false)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  })

  createEffect(renaming, (isRenaming, previous) => {
    if (previous === undefined) return
    if (!isRenaming) return
    renameInputRef?.focus()
    renameInputRef?.select()
  })

  // The stored body is missing or unreadable (a 404 from object storage is
  // the known case): nothing the user can do fixes it, so the way out is a
  // report that carries the request's reference.
  const readFailure = createMemo(() =>
    readQuery.isError
      ? toUserFacingError(readQuery.error, t, {
          operation: t(msg("Couldn't open this file")),
        })
      : null
  )
  const sendReadFeedback = () => {
    const failure = readFailure()
    if (failure) sendErrorFeedback(failure, t, "Files")
  }

  const save = async (options?: {
    baseRevision?: number
    allowConflict?: boolean
    content?: string
  }): Promise<boolean> => {
    const file = artifact()
    const scope = draftScope()
    const baseRevision = options?.baseRevision ?? draftBaseRevision()
    if (
      !file ||
      !scope ||
      !canEditContent() ||
      baseRevision === null ||
      savePending() ||
      (saveConflict() && !options?.allowConflict)
    )
      return false
    const scopeKey = draftOwnershipKey()
    if (!scopeKey || !stillOwnsDraft(scopeKey)) return false
    const content = options?.content ?? draft()
    setSavePending(true)
    setSaveError("")
    try {
      const updated = await updateArtifact.mutate({
        agentId: scope.agentId,
        artifactId: scope.artifactId,
        kg: scope.kgID,
        content,
        baseRevision,
        silent: true,
      })
      if (!stillOwnsDraft(scopeKey)) return false

      setDraftSourceContent(content)
      setDraftBaseRevision(updated.revision)
      setSaveConflict(false)
      setRestoredDraft(false)
      setSaved(true)

      return draft() === content
    } catch (error) {
      if (!stillOwnsDraft(scopeKey)) return false
      if (hasErrorStatus(error, 409)) setSaveConflict(true)
      else
        setSaveError(
          t(msg("The file could not be saved. Your edits are still here."))
        )
      return false
    } finally {
      if (stillOwnsDraft(scopeKey)) setSavePending(false)
    }
  }

  createEffect(
    () => ({
      ownershipKey: draftOwnershipKey(),
      content: draft(),
      initialized: initializedDraftKey(),
      key: draftKey(),
      kind: displayKind(),
      writable: canEditContent(),
      dirty: dirty(),
      restored: restoredDraft(),
      pending: savePending(),
      conflict: saveConflict(),
      error: saveError(),
      resolving: conflictResolutionPending(),
      leaving: leaveOpen(),
      deleting: confirmingDelete(),
    }),
    ({ ownershipKey, content }) => {
      if (
        !ownershipKey ||
        !stillOwnsDraft(ownershipKey) ||
        displayKind() !== "markdown" ||
        !canEditContent() ||
        !dirty() ||
        restoredDraft() ||
        savePending() ||
        saveConflict() ||
        saveError() ||
        conflictResolutionPending() ||
        leaveOpen() ||
        confirmingDelete()
      )
        return
      const timer = window.setTimeout(() => {
        // Scope checks also cover leaving and returning to the same document.
        if (stillOwnsDraft(ownershipKey) && draft() === content) void save()
      }, DOCUMENT_AUTOSAVE_DELAY_MS)
      return () => window.clearTimeout(timer)
    }
  )

  // Metadata/refetch updates keep the same editing session and its Undo state.
  const assistantScopeKey = createMemo(() =>
    JSON.stringify([
      draftScope(),
      getAPIBaseURL(),
      viewMode(),
      isEditing(),
      canEditContent(),
    ])
  )
  const assistantRequestDisabled = () =>
    !assistantBridge() ||
    !canEditContent() ||
    !isEditing() ||
    viewMode() !== "preview" ||
    savePending() ||
    saveConflict() ||
    !!saveError()
  const documentAssistant = useDocumentAssistant({
    scopeKey: assistantScopeKey,
    captureContext: () => {
      const user = authUser()
      const scope = draftScope()
      const bridge = assistantBridge()
      const revision = draftBaseRevision()
      if (!user || !scope || !bridge || !revision || assistantRequestDisabled())
        return null
      const snapshot = bridge.getSnapshot()
      setAssistantSelection(snapshot.selection.text)
      return {
        user,
        scopeKey: assistantScopeKey(),
        artifactId: scope.artifactId,
        agentId: scope.agentId,
        kgID: scope.kgID,
        revision,
        title: title(),
        snapshot,
      }
    },
  })
  const clearAssistantReview = () => {
    setAssistantVariants([])
    setAssistantVariantId("")
    setAssistantReviewError("")
    setAssistantReviewNotice("")
  }
  createEffect(assistantScopeKey, (_value, previous) => {
    if (previous === undefined) return
    setAssistantOpen(false)
    clearAssistantReview()
    setAssistantApplied(null)
    setAssistantSelection("")
    setAssistantPrompt("")
  })
  const openAssistant = () => {
    const bridge = assistantBridge()
    if (!bridge || !canEditContent() || !isEditing()) return
    try {
      setAssistantSelection(bridge.getSnapshot().selection.text)
      setAssistantOpen(true)
    } catch {
      toast.error(
        t(msg("The document is still opening. Try again in a moment."))
      )
    }
  }
  const closeAssistant = () => {
    documentAssistant.stop()
    setAssistantOpen(false)
  }
  const canApplyAssistant = (submission: DocumentAssistantSubmission) => {
    if (
      assistantRequestDisabled() ||
      submission.context.scopeKey !== assistantScopeKey()
    )
      return false
    if (submission.context.revision !== draftBaseRevision()) return false
    return (
      assistantBridge()?.getSnapshot().fingerprint ===
      submission.context.snapshot.fingerprint
    )
  }
  const applyAssistantVariant = (id: string) => {
    const submission = documentAssistant.result()
    const variant = assistantVariants().find((candidate) => candidate.id === id)
    if (!submission || !variant) return
    try {
      if (!canApplyAssistant(submission)) {
        setAssistantReviewError(
          t(
            msg(
              "The document changed after this proposal. Ask again using the latest version."
            )
          )
        )
        return
      }
      assistantBridge()!.applyPreparedProposal(variant.prepared)
      setAssistantApplied(variant.prepared)
      clearAssistantReview()
      documentAssistant.recordOutcome("applied")
      documentAssistant.dismissResult()
      // The editor's onUpdate feeds the existing revision-checked autosave.
    } catch {
      setAssistantReviewError(
        t(
          msg(
            "This edit could not preserve the document's formatting. Ask for a smaller change."
          )
        )
      )
    }
  }
  const submitAssistant = async (instruction: string): Promise<boolean> => {
    if (assistantRequestDisabled() || documentAssistant.busy()) return false
    const selectedVariantId = assistantVariantId()
    // Finish saving this exact draft before capturing the proposal's revision.
    // An ordinary autosave must not make a new proposal stale on arrival.
    if (dirty() && !(await save())) {
      setAssistantReviewError(
        t(msg("Save this document before asking for an edit."))
      )
      return false
    }
    if (!assistantOpen() || assistantRequestDisabled()) return false
    const submission = await documentAssistant.submit(instruction, {
      selectedVariantId,
    })
    if (!submission || !assistantOpen()) return false
    clearAssistantReview()
    setAssistantApplied(null)
    if (submission.response.type !== "proposals") return true
    try {
      const bridge = assistantBridge()
      if (!bridge || !canApplyAssistant(submission)) {
        setAssistantReviewError(
          t(
            msg(
              "The document changed while Ditto was working. Ask again using the latest version."
            )
          )
        )
        return false
      }
      const variants: DocumentAssistantReviewVariant[] = []
      for (const variant of submission.response.variants) {
        try {
          variants.push({
            ...variant,
            prepared: bridge.prepareProposal(
              submission.context.snapshot,
              variant.operations,
              {
                allowFormattingChanges:
                  documentInstructionAllowsFormatting(instruction),
              }
            ),
          })
        } catch {
          // One unsafe candidate must not hide the other usable alternatives.
        }
      }
      if (!variants.length) throw new Error("No compatible document proposal")
      if (variants.length !== submission.response.variants.length) {
        setAssistantReviewNotice(
          t(
            msg(
              "Some options could not preserve this document's formatting. The remaining options are shown below."
            )
          )
        )
      }
      setAssistantVariants(variants)
      setAssistantVariantId(variants[0]!.id)
      if (
        variants.length === 1 &&
        canAutoApplyDocumentProposal(submission, variants[0]!.prepared)
      ) {
        applyAssistantVariant(variants[0]!.id)
      }
      return true
    } catch {
      setAssistantReviewError(
        t(
          msg(
            "Ditto couldn't make this change without affecting protected formatting or content. Try a smaller selection or a more specific request."
          )
        )
      )
      return false
    }
  }
  const assistantCanUndo = () => {
    draft() // Recheck after ordinary typing or an editor Undo.
    const proposal = assistantApplied()
    return !!proposal && !!assistantBridge()?.canUndoPreparedProposal(proposal)
  }
  const undoAssistant = () => {
    const proposal = assistantApplied()
    if (!proposal || !canEditContent() || !isEditing() || saveConflict()) return
    if (assistantBridge()?.undoPreparedProposal(proposal)) {
      setAssistantApplied(null)
      documentAssistant.recordOutcome("undone")
    }
  }
  const assistantClarification = () => {
    const response = documentAssistant.result()?.response
    return response?.type === "clarification" ? response : undefined
  }

  const refetchConflictVersion = async (
    scopeKey: string,
    artifactId: string
  ): Promise<AgentArtifactReadResult | undefined> => {
    const refreshed = await readQuery.refetch()
    if (!stillOwnsDraft(scopeKey) || !refreshed.isSuccess) return undefined
    const current = refreshed.data
    return current?.artifact.id === artifactId ? current : undefined
  }

  const reloadLatest = async (): Promise<void> => {
    const key = draftOwnershipKey()
    if (!key || conflictResolutionPending()) return
    const artifactId = props.target.artifactId
    const requestedDraft = draft()
    setConflictResolutionPending(true)
    try {
      const current = await refetchConflictVersion(key, artifactId)
      // Reload replaces the draft the user agreed to discard at click time.
      // Typing while the read is pending creates newer work, which stays local.
      if (current && draft() === requestedDraft)
        replaceDraftWithRemote(current, true)
    } finally {
      if (stillOwnsDraft(key)) setConflictResolutionPending(false)
    }
  }

  const keepMyEdits = async (): Promise<void> => {
    const key = draftOwnershipKey()
    if (!key || conflictResolutionPending()) return
    const artifactId = props.target.artifactId
    const content = draft()
    setConflictResolutionPending(true)
    try {
      const current = await refetchConflictVersion(key, artifactId)
      if (!current) return
      await save({
        baseRevision: current.revision,
        allowConflict: true,
        content,
      })
    } finally {
      if (stillOwnsDraft(key)) setConflictResolutionPending(false)
    }
  }

  const saveBeforeLeave = async (): Promise<void> => {
    const key = draftOwnershipKey()
    if (!key || savePending()) return
    if (await save()) {
      if (stillOwnsDraft(key)) finishLeave(true)
    }
  }

  const discardBeforeLeave = (): void => {
    const scope = draftScope()
    if (!scope || savePending()) return
    if (!clearFileDraft(scope)) {
      setSaveError(
        t(
          msg(
            "The local draft could not be discarded. Stay here and try again."
          )
        )
      )
      return
    }

    setDraft(draftSourceContent())
    setRestoredDraft(false)
    setSaveError("")

    finishLeave(true)
  }

  const resolveArtifactImageURL: ArtifactImageURLResolver = (href) => {
    const parsed = parseDittoLink(href)
    const kgID = activeKgID()
    if (
      kgID === undefined ||
      !parsed ||
      parsed.kind !== "artifact" ||
      !isValidArtifactID(parsed.id)
    ) {
      return undefined
    }
    const candidates = uniqueStrings([
      parsed.agentId,
      props.target.agentId,
      artifact()?.agentId,
      "main",
    ])
    for (const candidateAgentId of candidates) {
      const resolved =
        artifactImageURLs()[
          artifactImageURLCacheKey(kgID, candidateAgentId, parsed.id)
        ]
      if (resolved) return resolved
    }
    return undefined
  }

  const loadArtifactImageURL: ArtifactImageURLLoader = async (href) => {
    const resolved = resolveArtifactImageURL(href)
    if (resolved) return resolved
    const parsed = parseDittoLink(href)
    const kgID = activeKgID()
    if (
      kgID === undefined ||
      !parsed ||
      parsed.kind !== "artifact" ||
      !isValidArtifactID(parsed.id)
    ) {
      return undefined
    }

    const candidates = uniqueStrings([
      parsed.agentId,
      props.target.agentId,
      artifact()?.agentId,
      "main",
    ])
    for (const candidateAgentId of candidates) {
      try {
        const result = await readAgentArtifact(
          candidateAgentId,
          parsed.id,
          kgID
        )
        const url = artifactOpenURL(result.artifact, result.attachment)
        if (!url) continue
        setArtifactImageURLs((current) => ({
          ...current,
          [artifactImageURLCacheKey(kgID, candidateAgentId, parsed.id)]: url,
        }))
        setArtifactImageHydrationToken((token) => token + 1)
        return url
      } catch {
        // Artifact links can omit or outlive their owner agent. Continue
        // through the same candidate fallback sequence as the legacy editor.
      }
    }
    return undefined
  }

  const commitRename = (nextPath: string): void => {
    const file = artifact()
    const trimmed = nextPath.trim()
    setRenaming(false)
    if (!file || !trimmed || trimmed === file.path) return
    renameArtifact.mutate({
      agentId: file.agentId,
      artifactId: file.id,
      path: trimmed,
      title: trimmed.split("/").pop() || trimmed,
      baseRevision: detail()?.revision,
    })
    track("files", { action: "rename", entry: "v2_preview" })
  }

  const copy = async (value: string, label: string): Promise<void> => {
    if (!value) return
    const copied = await copyTextToClipboard(value)
    toast[copied ? "success" : "error"](
      copied ? `${label} copied` : `Could not copy the ${label.toLowerCase()}`
    )
  }

  // Saves the stored bytes through the authenticated content route. The
  // presigned storage URL on the row is for display only: opening it renders
  // the file inline and fails outright once it expires (backend#2703).
  const fileDownload = useArtifactFileDownload({ entry: "v2_preview" })
  const download = async (): Promise<void> => {
    const file = artifact()
    if (!file) return
    // Unsaved text edits export what the user sees rather than the last
    // saved revision.
    if (draft() && draft() !== draftSourceContent()) {
      downloadBlob(
        new Blob([draft()], { type: file.contentType || "text/plain" }),
        previewDownloadName(file)
      )
      track("files", {
        action: "download",
        entry: "v2_preview",
        source: "draft",
      })
      return
    }
    await fileDownload.download(file)
  }

  const openDetails = (): void => {
    const file = artifact()
    if (!file) return
    const fields: ArtifactDetailsData["fields"] = [
      {
        label: "Type",
        value: getArtifactKindLabel(file, attachment()) || "File",
      },
      { label: "Path", value: file.path, mono: true },
    ]
    if (file.totalLines)
      fields.push({ label: "Lines", value: String(file.totalLines) })
    if (file.sizeBytes)
      fields.push({ label: "Size", value: `${file.sizeBytes} bytes` })
    if (file.updatedAt)
      fields.push({ label: "Updated", value: formatTimestamp(file.updatedAt) })
    if (file.createdAt)
      fields.push({ label: "Created", value: formatTimestamp(file.createdAt) })
    setDetails({
      kind: "file",
      title: title(),
      fields,
      agentId: file.agentId,
      artifactId: file.id,
    })
    track("files", { action: "details", entry: "v2_preview" })
  }

  const remove = async (): Promise<void> => {
    const file = artifact()
    if (!file) return
    const scope = draftScope()
    if (!scope) return
    const key = draftOwnershipKey()
    if (!key) return
    await deleteArtifact.mutate({
      agentId: file.agentId,
      artifactId: file.id,
    })
    clearFileDraft(scope)
    if (!stillOwnsDraft(key)) return

    setDraft(draftSourceContent())
    setConfirmingDelete(false)

    props.onBack()
  }

  return (
    <div
      class={[
        "file-preview",
        {
          "is-fullscreen": fullscreen(),
          "is-document": displayKind() === "markdown",
          "has-workbook":
            artifact()?.metadata?.workbookFormat === "xlsx" ||
            (/\.xlsx$/i.test(
              artifact()?.originalFilename ||
                artifact()?.path ||
                artifact()?.title ||
                ""
            ) &&
              !!artifactOpenURL(artifact(), attachment())),
        },
      ]}
      ref={(element) => {
        rootRef = element
      }}
      tabindex="-1"
    >
      <header class="preview-bar">
        <button
          type="button"
          class={["preview-back", { "has-label": !!props.backText }]}
          aria-label={props.backLabel ?? t(msg("Back to files"))}
          title={props.backLabel ?? t(msg("Back to files"))}
          onClick={() => runAfterSurfaceLeave(props.onBack)}
        >
          <ArrowLeft size={20} aria-hidden="true" />
          <Show when={props.backText}>
            <span>{props.backText}</span>
          </Show>
        </button>

        <Show when={displayKind() === "markdown"}>
          <FileText
            class="preview-document-icon"
            size={26}
            aria-hidden="true"
          />
        </Show>
        <div class="preview-identity">
          <Show
            when={renaming()}
            fallback={
              <button
                type="button"
                class="preview-title"
                disabled={!editable()}
                title={artifact()?.path || title()}
                aria-label={
                  editable() ? `Rename ${title()}` : `File: ${title()}`
                }
                onClick={() => {
                  if (editable()) setRenaming(true)
                }}
              >
                <span class="preview-title-text">{title()}</span>
                <Show when={editable()}>
                  <Pencil
                    class="preview-title-pencil"
                    size={16}
                    aria-hidden="true"
                  />
                </Show>
              </button>
            }
          >
            <input
              ref={(element) => {
                renameInputRef = element
              }}
              class="preview-rename"
              value={artifact()?.path ?? ""}
              aria-label="File path"
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault()
                  commitRename(event.currentTarget.value)
                }
                if (event.key === "Escape") {
                  event.preventDefault()
                  setRenaming(false)
                }
              }}
              onBlur={(event) => {
                if (renaming()) commitRename(event.currentTarget.value)
              }}
            />
          </Show>
          <Show when={displayKind() !== "markdown" && status()}>
            {(label) => (
              <span class="preview-status" role="status" aria-live="polite">
                {label()}
              </span>
            )}
          </Show>
        </div>

        <div class="preview-actions">
          <Show when={displayKind() === "markdown" && canEditContent()}>
            <Show when={isEditing() && status()}>
              {(label) => (
                <span
                  class="preview-status is-edit-status"
                  role="status"
                  aria-live="polite"
                  title={label()}
                >
                  {label()}
                </span>
              )}
            </Show>
            <button
              type="button"
              class="preview-edit-mode"
              aria-label={
                isEditing()
                  ? t(msg("Switch to reading mode"))
                  : t(msg("Switch to editing mode"))
              }
              aria-pressed={isEditing() ? "true" : "false"}
              onClick={() => setIsEditing(!isEditing())}
            >
              <Show
                when={isEditing()}
                fallback={<Eye size={17} aria-hidden="true" />}
              >
                <Pencil size={17} aria-hidden="true" />
              </Show>
              <span class="preview-edit-mode__label">
                {isEditing() ? t(msg("Editing")) : t(msg("Reading"))}
              </span>
            </button>
          </Show>
          <Show when={displayKind() === "markdown" && !canEditContent()}>
            <span class="preview-edit-mode is-readonly">
              <Eye size={17} aria-hidden="true" />
              <span class="preview-edit-mode__label">
                {t(msg("Read-only"))}
              </span>
            </span>
          </Show>
          <Show
            when={
              displayKind() === "markdown" &&
              canEditContent() &&
              isEditing() &&
              viewMode() === "preview"
            }
          >
            <button
              type="button"
              class="preview-action document-assistant-trigger"
              aria-label={t(msg("Edit with Ditto"))}
              title={t(msg("Edit with Ditto"))}
              aria-haspopup="dialog"
              aria-expanded={assistantOpen() ? "true" : "false"}
              disabled={!assistantBridge()}
              onClick={openAssistant}
            >
              <WandSparkles size={18} aria-hidden="true" />
            </button>
          </Show>
          <Show when={canShowSource()}>
            <button
              type="button"
              class={[
                "preview-action preview-source-action",
                {
                  "is-active": viewMode() === "source",
                  "preview-document-secondary": displayKind() === "markdown",
                },
              ]}
              aria-pressed={viewMode() === "source" ? "true" : "false"}
              aria-label={
                viewMode() === "source"
                  ? displayKind() === "markdown" && editable()
                    ? t(msg("Show visual editor"))
                    : t(msg("Show file preview"))
                  : t(msg("Show file source"))
              }
              onClick={() =>
                setViewMode(viewMode() === "source" ? "preview" : "source")
              }
            >
              <BrandIcon name="code-mode" />
            </button>
          </Show>
          <Show
            when={
              editable() &&
              canShowSource() &&
              (viewMode() === "source" || displayKind() === "markdown") &&
              (displayKind() !== "markdown" ||
                (dirty() && !savePending() && !saveError()))
            }
          >
            <button
              type="button"
              class="preview-save"
              disabled={
                savePending() || saveConflict() || !canEditContent() || !dirty()
              }
              onClick={() => void save()}
            >
              Save
            </button>
          </Show>
          <div
            class="preview-ribbon"
            role="group"
            aria-label={t(msg("File actions"))}
          >
            <button
              type="button"
              class="preview-ribbon-action preview-share"
              ref={(element) => {
                shareTrigger = element
              }}
              aria-haspopup="dialog"
              aria-expanded={shareOpen() ? "true" : "false"}
              onPointerDown={(event) => {
                sharePointerWasOpen =
                  event.button === 0 ? shareOpen() : undefined
              }}
              onPointerCancel={() => {
                sharePointerWasOpen = undefined
              }}
              onClick={() => {
                const wasOpen = sharePointerWasOpen ?? shareOpen()
                sharePointerWasOpen = undefined
                if (wasOpen) {
                  setShareOpen(false)
                  return
                }
                setActionsOpen(false)
                openShare(shareTrigger)
              }}
            >
              <BrandIcon name="share" />
              <span>
                <T>Share</T>
              </span>
            </button>
            <Show when={displayKind() !== "markdown"}>
              <button
                type="button"
                class="preview-ribbon-action preview-secondary"
                onClick={openDetails}
              >
                <BrandIcon name="info" />
                <span>
                  <T>Details</T>
                </span>
              </button>
              <Show when={canCopyContent()}>
                <button
                  type="button"
                  class="preview-ribbon-action preview-secondary"
                  onClick={() => void copy(draft(), "Contents")}
                >
                  <BrandIcon name="copy" />
                  <span>
                    <T>Copy contents</T>
                  </span>
                </button>
              </Show>
              <Show when={displayKind() !== "audio" || canDownloadAudio()}>
                <button
                  type="button"
                  class="preview-ribbon-action preview-download"
                  aria-label={t(msg("Download"))}
                  title={t(msg("Download"))}
                  onClick={() => void download()}
                  disabled={fileDownload.downloading(artifact()?.id ?? "")}
                >
                  <BrandIcon name="down" />
                  <span>
                    <T>Download</T>
                  </span>
                </button>
              </Show>
            </Show>
          </div>
          <Show when={!isDesktop()}>
            <button
              type="button"
              class={[
                "preview-action",
                {
                  "preview-document-secondary": displayKind() === "markdown",
                },
              ]}
              ref={(element) => {
                fullscreenRef = element
              }}
              aria-pressed={fullscreen() ? "true" : "false"}
              aria-label={
                fullscreen() ? "Exit full screen" : "View full screen"
              }
              onClick={toggleFullscreen}
            >
              <BrandIcon name={fullscreen() ? "collapse" : "expand"} />
            </button>
          </Show>
          <button
            type="button"
            class="preview-action"
            ref={(element) => {
              actionsTrigger = element
            }}
            aria-label={t(msg("More file actions for {{title}}"), {
              title: title(),
            })}
            aria-haspopup="menu"
            aria-expanded={actionsOpen() ? "true" : "false"}
            aria-controls={actionsOpen() ? actionsDrawerId : undefined}
            // Touch may focus the trigger before click, dismissing the drawer.
            // Preserve the pointer's toggle intent across that focus-out.
            onPointerDown={(event) => {
              actionsPointerWasOpen =
                event.button === 0 ? actionsOpen() : undefined
            }}
            onPointerCancel={() => {
              actionsPointerWasOpen = undefined
            }}
            onMouseDown={(event) => event.preventDefault()}
            onKeyDown={(event) => {
              actionsPointerWasOpen = undefined
              if (actionsOpen() && event.key === "Escape") {
                event.preventDefault()
                closeActions(true)
              }
            }}
            onClick={() => {
              const wasOpen = actionsPointerWasOpen ?? actionsOpen()
              actionsPointerWasOpen = undefined
              // Closing removes the focused item, so hand focus back here.
              if (wasOpen) closeActions(true)
              else setActionsOpen(true)
            }}
          >
            <BrandIcon name="more" />
          </button>
          <Show when={displayKind() === "markdown"}>
            <span
              class="document-header-control"
              ref={setDocumentOutlineHost}
            />
          </Show>
        </div>
      </header>
      <Show when={actionsOpen()}>
        {/* File actions open as a drawer under the header (like the editor's
            More tools drawer) rather than a floating menu, grouped by what
            they do: view and file, copy and export, then delete. */}
        <div
          id={actionsDrawerId}
          class="preview-actions-drawer"
          role="menu"
          aria-label={t(msg("File actions"))}
          ref={(element) => {
            actionsDrawer = element
            queueMicrotask(() =>
              element
                .querySelector<HTMLElement>("[role=menuitem]:not(:disabled)")
                ?.focus({ preventScroll: true })
            )
          }}
          onKeyDown={onActionsKeyDown}
          onFocusOut={(event) => {
            const next = event.relatedTarget as Node | null
            if (next) {
              if (!actionsDrawer?.contains(next)) closeActions()
              return
            }
            // Browsers omit relatedTarget when focus leaves the document.
            // Defer until focus settles so Safari clicks inside the drawer
            // can still activate their action.
            queueMicrotask(() => {
              if (!actionsOpen()) return
              const activeElement = document.activeElement
              const documentFocused = document.hasFocus()
              if (!documentFocused || !actionsDrawer?.contains(activeElement))
                closeActions(
                  documentFocused &&
                    (activeElement === document.body ||
                      activeElement === document.documentElement)
                )
            })
          }}
        >
          <div class="preview-drawer-group" role="none">
            <Show when={displayKind() === "markdown"}>
              <Show when={canShowSource()}>
                <DrawerAction
                  icon="code-mode"
                  label={
                    viewMode() === "source"
                      ? t(msg("Show visual editor"))
                      : t(msg("Show file source"))
                  }
                  onSelect={() =>
                    setViewMode(viewMode() === "source" ? "preview" : "source")
                  }
                />
              </Show>
              <Show when={!isDesktop()}>
                <DrawerAction
                  icon={fullscreen() ? "collapse" : "expand"}
                  label={
                    fullscreen()
                      ? t(msg("Exit full screen"))
                      : t(msg("View full screen"))
                  }
                  onSelect={toggleFullscreen}
                />
              </Show>
            </Show>
            <DrawerAction
              icon="share"
              label="Share"
              onSelect={() => openShare()}
            />
            <Show when={sourceMessageID()}>
              {(pairID) => (
                <DrawerAction
                  icon="chat"
                  label={t(msg("View source message"))}
                  onSelect={() =>
                    runAfterSurfaceLeave(() => viewMemory(pairID()))
                  }
                />
              )}
            </Show>
            <DrawerAction icon="info" label="Details" onSelect={openDetails} />
            <Show when={editable()}>
              <DrawerAction
                icon="edit"
                label="Rename"
                onSelect={() => setRenaming(true)}
              />
            </Show>
          </div>
          <div class="preview-drawer-group" role="none">
            <Show when={canCopyContent()}>
              <DrawerAction
                icon="copy"
                label="Copy contents"
                onSelect={() => void copy(draft(), "Contents")}
              />
            </Show>
            <DrawerAction
              icon="copy"
              label="Copy path"
              onSelect={() => void copy(artifact()?.path || title(), "Path")}
            />
            <Show when={shareURL()}>
              {(url) => (
                <DrawerAction
                  icon="link"
                  label="Copy share link"
                  onSelect={() => void copy(url(), "Share link")}
                />
              )}
            </Show>
            <Show when={displayKind() !== "audio" || canDownloadAudio()}>
              <DrawerAction
                icon={<Download size={16} aria-hidden="true" />}
                label="Download"
                disabled={fileDownload.downloading(artifact()?.id ?? "")}
                onSelect={() => void download()}
              />
            </Show>
            <Show
              when={
                !isDesktopApp() &&
                (displayKind() !== "audio" || canDownloadAudio()) &&
                openURL()
              }
            >
              {(url) => (
                <DrawerAction
                  icon={<ExternalLink size={16} aria-hidden="true" />}
                  label="Open in new tab"
                  onSelect={() =>
                    window.open(url(), "_blank", "noopener,noreferrer")
                  }
                />
              )}
            </Show>
          </div>
          <Show when={editable()}>
            <div class="preview-drawer-group" role="none">
              <DrawerAction
                icon="trash"
                label="Delete"
                danger
                onSelect={() => setConfirmingDelete(true)}
              />
            </div>
          </Show>
        </div>
      </Show>

      <Show when={detail()?.truncated}>
        <div class="preview-conflict" role="status">
          <span>
            {t(
              msg(
                "This is a partial preview. Download the full file to view it. Editing is unavailable for this preview."
              )
            )}
          </span>
          <button
            type="button"
            class="preview-ribbon-action"
            onClick={() => void download()}
          >
            {t(msg("Download full file"))}
          </button>
        </div>
      </Show>
      <Show when={restoredDraft() && !saveConflict()}>
        <div class="preview-conflict" role="status">
          <span>
            {t(
              msg(
                "Restored unsaved edits from this device. Save to update the file."
              )
            )}
          </span>
        </div>
      </Show>
      <Show when={saveError()}>
        <div class="preview-conflict" role="alert">
          <span>{saveError()}</span>
          <Button
            variant="outline"
            disabled={savePending()}
            onClick={() => void save()}
          >
            {t(msg("Retry save"))}
          </Button>
        </div>
      </Show>
      <Show when={leaveOpen()}>
        <Dialog
          open={leaveOpen()}
          onOpenChange={(open) => {
            if (!open) finishLeave(false)
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {t(msg("Save changes before leaving?"))}
              </DialogTitle>
              <DialogDescription>
                {t(
                  msg(
                    "Save updates this file. Discard removes your unsaved edits from this device."
                  )
                )}
              </DialogDescription>
            </DialogHeader>
            <Show when={saveConflict()}>
              <p role="alert">
                {t(
                  msg(
                    "This file changed elsewhere. Stay here to resolve the conflict before saving."
                  )
                )}
              </p>
            </Show>
            <Show when={saveError()}>
              <p role="alert">{saveError()}</p>
            </Show>
            <DialogFooter class="gap-2">
              <Button variant="outline" onClick={() => finishLeave(false)}>
                {t(msg("Stay"))}
              </Button>
              <Button
                variant="outline"
                disabled={savePending()}
                onClick={discardBeforeLeave}
              >
                {t(msg("Discard"))}
              </Button>
              <Button
                disabled={savePending() || saveConflict()}
                onClick={() => void saveBeforeLeave()}
              >
                {savePending() ? t(msg("Saving…")) : t(msg("Save and leave"))}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </Show>

      <Show when={saveConflict()}>
        <div class="preview-conflict" role="alert">
          <span>
            <T>This file changed elsewhere. Choose which version to keep.</T>
          </span>
          <div class="preview-conflict-actions">
            <button
              type="button"
              disabled={conflictResolutionPending()}
              onClick={() => void reloadLatest()}
            >
              <T>Load latest</T>
            </button>
            <button
              type="button"
              disabled={updateArtifact.isPending || conflictResolutionPending()}
              onClick={() => void keepMyEdits()}
            >
              <T>Keep my edits</T>
            </button>
          </div>
        </div>
      </Show>

      <div class="preview-canvas">
        <Switch>
          <Match when={readQuery.isPending}>
            <div class="directory-state" role="status">
              Opening file…
            </div>
          </Match>
          <Match when={readQuery.isError && !detail()}>
            <div class="directory-state is-error" role="alert">
              <p>
                <Show
                  when={artifact()}
                  fallback={<T>This file could not be opened.</T>}
                >
                  <T>This file's content isn't available</T>
                </Show>
              </p>
              {/* The reason comes from the classifier (code/status), never
                  from error text: a missing or broken-link file says so
                  instead of a bare "could not be opened" (backend#4607).
                  A reason whose fix is a user action (sign in, request
                  access) points at a button this pane does not have, so it
                  is left out; one with no action, or one offered for
                  feedback, is shown. */}
              <Show
                when={
                  !artifact() &&
                  (readFailure()?.reportable || !readFailure()?.action) &&
                  readFailure()?.message
                }
              >
                {(reason) => <p>{reason()}</p>}
              </Show>
              <Show when={readFailure()?.reportable}>
                <button
                  type="button"
                  class="directory-primary-action"
                  onClick={sendReadFeedback}
                >
                  <T>Send feedback</T>
                </button>
              </Show>
            </div>
          </Match>
          <Match when={viewMode() === "source" && canShowSource()}>
            <textarea
              value={draft()}
              onInput={(event) => updateDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === "s") {
                  event.preventDefault()
                  if (canEditContent()) void save()
                }
              }}
              readonly={
                !canEditContent() ||
                (displayKind() === "markdown" && !isEditing())
              }
              aria-label={`${canEditContent() && isEditing() ? "Edit" : "Read"} ${title()}`}
            />
          </Match>
          <Match when={artifact()?.metadata?.workbookFormat === "xlsx"}>
            <Loading fallback={<WorkbookLoading />}>
              <WorkbookEditor
                initialContent={artifact()?.content}
                artifactId={artifact()?.id}
                artifactAgentId={artifact()?.agentId}
                artifactRevision={artifact()?.revision}
                canSave={canEditContent()}
                initialURL={
                  safeBrowserURL(
                    artifact()?.content?.match(
                      /^\[workbook-source\]: (https?:\/\/\S+)$/m
                    )?.[1]
                  ) ||
                  (typeof artifact()?.metadata?.workbookFileURL === "string"
                    ? safeBrowserURL(
                        artifact()!.metadata!.workbookFileURL as string
                      )
                    : undefined)
                }
                initialFilename={String(
                  artifact()?.metadata?.workbookFilename ||
                    artifact()?.title ||
                    "Untitled.xlsx"
                )}
                onBack={props.onBack}
              />
            </Loading>
          </Match>
          <Match when={displayKind() === "markdown"}>
            <DocumentWorkspace controlsHost={documentOutlineHost()}>
              <div class="preview-wysiwyg">
                <DocumentEditor
                  content={draft()}
                  onAssistantBridge={setAssistantBridge}
                  setContent={updateDraft}
                  onSave={async () => {
                    await save()
                  }}
                  restoreToken={editorRestoreToken()}
                  imageHydrationToken={artifactImageHydrationToken()}
                  canEdit={canEditContent() && isEditing()}
                  showToolbar={canEditContent() && isEditing()}
                  resolveArtifactImageURL={resolveArtifactImageURL}
                  loadArtifactImageURL={loadArtifactImageURL}
                />
              </div>
            </DocumentWorkspace>
          </Match>
          <Match when={artifact()}>
            {(file) => (
              <ArtifactPreview
                artifact={file()}
                attachment={attachment()}
                content={draft()}
                displayKind={displayKind()}
                loadPdfFallback={loadPdfFallback()}
                plainText={isPlainText()}
                docxEnabled={docxEnabled()}
                kg={activeKgID()}
                kgReady={activeKgID() !== undefined}
                canDownloadAudio={canDownloadAudio()}
                onAudioCanDownloadChange={setServerAudioCanDownload}
                downloadingAudio={fileDownload.downloading(file().id)}
                onDownloadAudio={() => void download()}
                onDownload={download}
                downloading={fileDownload.downloading(file().id)}
                onBack={props.onBack}
                onOpenImage={(src) =>
                  handleImageClick(src, {
                    contentType: file().contentType,
                    filename: previewDownloadName(file()),
                    artifact: { ...file(), kg: activeKgID() },
                  })
                }
              />
            )}
          </Match>
        </Switch>
      </div>

      <Show when={assistantOpen()}>
        <DocumentAssistantSheet
          title={title()}
          instruction={assistantPrompt()}
          onInstructionChange={setAssistantPrompt}
          selectionText={assistantSelection()}
          imageHydrationToken={artifactImageHydrationToken()}
          resolveArtifactImageURL={resolveArtifactImageURL}
          loadArtifactImageURL={loadArtifactImageURL}
          busy={documentAssistant.busy()}
          error={documentAssistant.error() ?? ""}
          failedInstructions={documentAssistant.failedInstructions()}
          failedRequestLimitReached={documentAssistant.failedRequestLimitReached()}
          onDiscardFailedInstruction={
            documentAssistant.discardFailedInstruction
          }
          messages={documentAssistant
            .messages()
            .filter((message) => !message.outcome)}
          clarification={assistantClarification()}
          variants={assistantVariants()}
          selectedVariantId={assistantVariantId()}
          reviewError={assistantReviewError()}
          reviewNotice={assistantReviewNotice()}
          applied={!!assistantApplied()}
          canUndo={assistantCanUndo()}
          requestDisabled={assistantRequestDisabled()}
          onSelectVariant={setAssistantVariantId}
          onSubmit={submitAssistant}
          onApply={applyAssistantVariant}
          onDiscard={() => {
            clearAssistantReview()
            documentAssistant.recordOutcome("discarded")
            documentAssistant.dismissResult()
          }}
          onUndo={undoAssistant}
          onStop={documentAssistant.stop}
          onClose={closeAssistant}
        />
      </Show>

      <Show when={shareOpen() && artifact()}>
        {(file) => (
          <FileShare
            artifact={file()}
            anchor={shareAnchor}
            triggerRef={() => shareTrigger}
            onUpdateAnchor={() => setShareAnchor(resolveShareAnchor())}
            onClose={() => setShareOpen(false)}
          />
        )}
      </Show>

      <ArtifactDetailsDialog
        data={details()}
        onClose={() => setDetails(null)}
      />

      <Show when={confirmingDelete()}>
        <Dialog
          open={confirmingDelete()}
          onOpenChange={(open) => {
            if (!deleteArtifact.isPending) setConfirmingDelete(open)
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete this file?</DialogTitle>
              <DialogDescription>
                “{title()}” is removed from your files. This cannot be undone.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter class="flex-row gap-2 sm:flex-row">
              <Button
                variant="outline"
                disabled={deleteArtifact.isPending}
                onClick={() => setConfirmingDelete(false)}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={deleteArtifact.isPending}
                onClick={() => void remove()}
              >
                {deleteArtifact.isPending ? "Deleting…" : "Delete"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </Show>
    </div>
  )
}

/**
 * Resolved contenteditable state: the nearest valid value wins, and an invalid
 * value inherits from its ancestors (as browsers do for `isContentEditable`).
 */
function isEditableContent(element: Element): boolean {
  let node = element.closest("[contenteditable]")
  while (node) {
    const value = node.getAttribute("contenteditable")?.toLowerCase()
    if (value === "" || value === "true" || value === "plaintext-only")
      return true
    if (value === "false") return false
    node = node.parentElement?.closest("[contenteditable]") ?? null
  }
  return false
}

function extractHtmlDocument(content: string): string {
  const match = /^```html?\s*\r?\n([\s\S]*?)\r?\n?```$/i.exec(content.trim())
  return match?.[1] ?? content
}

function ArtifactPreview(props: {
  artifact: AgentArtifact
  attachment?: AgentArtifactAttachment
  content: string
  displayKind: ReturnType<typeof artifactDisplayKind> | "markdown"
  loadPdfFallback?: (signal: AbortSignal) => Promise<Blob>
  plainText: boolean
  docxEnabled: boolean
  kg?: string
  kgReady?: boolean
  canDownloadAudio?: boolean
  onAudioCanDownloadChange?: (canDownload: boolean | null) => void
  downloadingAudio?: boolean
  onDownloadAudio?: () => void
  onDownload: () => Promise<void>
  downloading: boolean
  onBack?: () => void
  onOpenImage: (src: string) => void
}) {
  const openURL = () => artifactOpenURL(props.artifact, props.attachment)
  const FallbackFileAction = () => (
    <Show
      when={isDesktopApp()}
      fallback={
        <Show when={openURL()}>
          {(url) => (
            <a href={url()} target="_blank" rel="noreferrer">
              Open file
            </a>
          )}
        </Show>
      }
    >
      <Button
        type="button"
        variant="outline"
        disabled={props.downloading}
        onClick={() => void props.onDownload()}
      >
        <T>Download file</T>
      </Button>
    </Show>
  )
  const storedHtml = () =>
    props.displayKind === "html" && props.content.trim()
      ? extractHtmlDocument(props.content)
      : ""
  const serviceURL = () => {
    const raw = props.artifact.metadata?.serviceUrl
    const legacy = props.artifact.metadata?.serviceURL
    return safeBrowserURL(
      typeof raw === "string"
        ? raw
        : typeof legacy === "string"
          ? legacy
          : undefined
    )
  }
  const csvRows = createMemo(() =>
    props.displayKind === "csv" ? parseCsv(props.content) : []
  )

  return (
    <Switch
      fallback={
        <div class="binary-file">
          <span class="file-kind">{fileKind(props.artifact)}</span>
          <strong>
            {props.artifact.title || props.artifact.originalFilename}
          </strong>
          <small>
            {openURL()
              ? props.artifact.contentType || "File"
              : "No browser preview is available for this file."}
          </small>
          <FallbackFileAction />
        </div>
      }
    >
      <Match
        when={
          /\.xlsx$/i.test(
            props.artifact.originalFilename ||
              props.artifact.path ||
              props.artifact.title
          ) && !!openURL()
        }
      >
        <Loading fallback={<WorkbookLoading />}>
          <WorkbookEditor
            sourceId={JSON.stringify([
              props.artifact.agentId,
              props.artifact.id,
            ])}
            initialURL={safeBrowserURL(
              props.artifact.fileURL ||
                props.attachment?.fileURL ||
                props.artifact.downloadURL ||
                props.attachment?.url ||
                openURL()
            )}
            initialFilename={
              props.artifact.originalFilename || props.artifact.title
            }
            onBack={() => {
              if (props.onBack) props.onBack()
              else window.history.back()
            }}
          />
        </Loading>
      </Match>
      <Match when={props.displayKind === "html" && !!storedHtml()}>
        <iframe
          class="html-preview"
          title={props.artifact.title || "HTML preview"}
          sandbox={OPAQUE_HTML_FRAME_SANDBOX}
          srcdoc={storedHtml()}
        />
      </Match>
      <Match
        when={
          props.displayKind === "html" &&
          !storedHtml() &&
          (serviceURL() || openURL())
        }
      >
        {(url) => (
          // Generic URLs stay opaque, including across redirects or frame
          // self-navigation. Only recognized full-stack deployment URLs keep
          // their origin. Keyed: changed sandbox flags apply on navigation.
          <Show when={url()} keyed>
            {(src) => (
              <iframe
                class="html-preview"
                title={props.artifact.title || "HTML preview"}
                sandbox={htmlFrameSandbox(src)}
                src={src}
              />
            )}
          </Show>
        )}
      </Match>
      <Match when={props.displayKind === "markdown"}>
        <article class="document-preview">
          <MarkdownRenderer>{props.content}</MarkdownRenderer>
        </article>
      </Match>
      <Match when={props.displayKind === "csv"}>
        <div class="csv-preview">
          <table>
            <tbody>
              <For each={csvRows()}>
                {(row) => (
                  <tr>
                    <For each={row}>{(cell) => <td>{cell}</td>}</For>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </Match>
      <Match when={props.displayKind === "image" && !!openURL()}>
        {/* Click-to-zoom matches the legacy viewer: the image lightbox owns
            zoom, pan and pinch, which no inline preview provides. */}
        <div class="media-preview">
          <button
            type="button"
            aria-label="Open image viewer"
            onClick={() => props.onOpenImage(openURL())}
          >
            <img src={openURL()} alt={props.artifact.title || "File preview"} />
          </button>
        </div>
      </Match>
      <Match when={props.displayKind === "video" && !!openURL()}>
        <div class="media-preview">
          <video
            class="max-h-full max-w-full rounded-xl"
            controls
            playsinline
            preload="metadata"
            aria-label={props.artifact.title || props.artifact.originalFilename}
            src={openURL()}
          />
        </div>
      </Match>
      <Match when={props.displayKind === "audio"}>
        <ArtifactAudioPlayer
          agentId={props.artifact.agentId}
          artifactId={props.artifact.id}
          kg={props.kg}
          kgReady={props.kgReady}
          filename={
            props.attachment?.filename ||
            props.artifact.originalFilename ||
            props.artifact.title ||
            props.artifact.path ||
            "Audio"
          }
          contentType={
            props.attachment?.contentType || props.artifact.contentType
          }
          canDownload={props.canDownloadAudio}
          onCanDownloadChange={props.onAudioCanDownloadChange}
          downloading={props.downloadingAudio}
          onDownload={props.onDownloadAudio}
        />
      </Match>
      <Match when={props.displayKind === "document" && props.docxEnabled}>
        <Loading
          fallback={
            <div class="directory-state" role="status">
              Opening document…
            </div>
          }
        >
          <DocxArtifactViewer artifact={props.artifact} />
        </Loading>
      </Match>
      <Match when={props.displayKind === "document"}>
        <div class="binary-file">
          <span class="file-kind">{fileKind(props.artifact)}</span>
          <strong>Word preview is in early access</strong>
          <small>DOCX preview is not enabled for this account yet.</small>
          <FallbackFileAction />
        </div>
      </Match>
      <Match
        when={
          props.displayKind === "pdf" && (openURL() || props.loadPdfFallback)
        }
      >
        {/* pdf.js rasterisation rather than an <iframe>: mobile Safari and
            Android WebView refuse to render PDFs inline in a frame. */}
        <Loading
          fallback={
            <div class="directory-state" role="status">
              Rendering PDF…
            </div>
          }
        >
          <PdfPreview
            url={openURL()}
            filename={props.artifact.title || props.artifact.path}
            loadFallback={props.loadPdfFallback}
            onDownload={props.onDownload}
            downloading={props.downloading}
            class="pdf-preview"
          />
        </Loading>
      </Match>
      <Match when={props.plainText}>
        <pre class="plain-text-preview">{props.content}</pre>
      </Match>
    </Switch>
  )
}

function FileShare(props: {
  artifact: AgentArtifact
  anchor: Accessor<HTMLElement | undefined>
  triggerRef?: () => HTMLElement | undefined
  onUpdateAnchor: () => void
  onClose: () => void
}) {
  const t = useT()
  const dialogMount = useDialogOverlayMount()
  const activeGraph = useActiveGraphState()
  const userQuery = useUser()
  const [specificOpen, setSpecificOpen] = createSignal(false)
  const [specificShareId, setSpecificShareId] = createSignal("")
  const [pendingHandleVisibility, setPendingHandleVisibility] =
    createSignal<ShareVisibility | null>(null)
  const [pendingVisibility, setPendingVisibility] = createSignal<
    "private" | ShareVisibility | null
  >(null)
  const [shareError, setShareError] = createSignal("")
  const [copiedLink, setCopiedLink] = createSignal(false)
  let copiedTimer: number | undefined
  let disposed = false

  onCleanup(() => {
    disposed = true
    if (copiedTimer !== undefined) window.clearTimeout(copiedTimer)
  })

  // Switching the preview to another artifact must never reuse the previous
  // artifact's specific-share state, pending handle prompt, or errors.
  createEffect(
    () => [props.artifact.agentId, props.artifact.id] as const,
    () => {
      setSpecificOpen(false)
      setSpecificShareId("")
      setPendingHandleVisibility(null)
      setPendingVisibility(null)
      setShareError("")
      setCopiedLink(false)
    }
  )

  onSettled(() => {
    const handleResize = () => props.onUpdateAnchor()
    window.addEventListener("resize", handleResize)
    return () => window.removeEventListener("resize", handleResize)
  })

  const shareQuery = useAgentArtifactShare(
    () => props.artifact.agentId,
    () => props.artifact.id
  )
  const publish = usePublishAgentArtifactShare()
  const unpublish = useUnpublishAgentArtifactShare()
  const share = createMemo(() => queryData(shareQuery))
  const currentVisibility = createMemo<"private" | ShareVisibility>(() => {
    if (!share()?.published) return "private"
    const vis = share()?.visibility
    if (vis === "friends" || vis === "shared" || vis === "public") return vis
    return "public"
  })
  const currentHandle = createMemo(() => {
    const profile = queryData(userQuery)
    return (
      profile?.handle?.trim() ||
      profile?.username?.trim() ||
      share()?.username?.trim() ||
      share()?.handle?.trim() ||
      ""
    )
  })
  const isCompanyOrDittoShare = createMemo(() => {
    const ownerType = share()?.ownerType
    if (ownerType === "company" || ownerType === "ditto") return true
    return Boolean(activeGraph().companyID)
  })
  const shareOptions = createMemo(() => {
    const options: Array<{
      id: "private" | ShareVisibility
      label: string
      detail: string
    }> = [
      {
        id: "private",
        label: t(msg("Private")),
        detail: t(msg("Only you")),
      },
      {
        id: "shared",
        label: t(msg("Specific people")),
        detail: t(msg("Choose Ditto friends")),
      },
    ]
    if (!isCompanyOrDittoShare()) {
      options.push({
        id: "friends",
        label: t(msg("Friends")),
        detail: t(msg("Your Ditto friends")),
      })
    }
    options.push({
      id: "public",
      label: t(msg("Public")),
      detail: t(msg("Anyone with the link")),
    })
    return options
  })
  const busy = () =>
    pendingVisibility() !== null || publish.isPending || unpublish.isPending
  const popoverMount = () => dialogMount ?? getInteractiveOverlayRoot()
  const popoverLabel = () => {
    if (pendingHandleVisibility() !== null) {
      return t(msg("Claim your Ditto handle"))
    }
    if (specificOpen()) return t(msg("Share with specific friends"))
    return t(msg("Share file"))
  }

  const isHandleRequiredError = (error: unknown): boolean =>
    getErrorCode(error) === "handle_required"

  const copyShareLink = async (url: string): Promise<void> => {
    if (await copyTextToClipboard(url)) {
      setCopiedLink(true)
      if (copiedTimer !== undefined) window.clearTimeout(copiedTimer)
      copiedTimer = window.setTimeout(() => setCopiedLink(false), 2000)
      toast.success(t(msg("Share link copied")))
      return
    }
    toast.error(t(msg("Could not copy share link")))
  }

  const setVisibility = async (
    visibility: "private" | ShareVisibility,
    options?: { skipHandleCheck?: boolean }
  ): Promise<void> => {
    if (pendingVisibility() !== null) return
    setShareError("")
    const input = {
      agentId: props.artifact.agentId,
      artifactId: props.artifact.id,
    }
    const stillCurrent = () =>
      !disposed &&
      props.artifact.agentId === input.agentId &&
      props.artifact.id === input.artifactId
    if (visibility === "private") {
      if (!share()?.published) return
      setPendingVisibility("private")
      try {
        await unpublish.mutate(input)
        if (!stillCurrent()) return
        setSpecificOpen(false)
      } catch (error) {
        if (!stillCurrent()) return
        const userError = toUserFacingError(error, t)
        setShareError(userError.message || userError.title)
        notifyError(error, t, {
          operation: t(msg("Couldn't update sharing")),
          where: "Files › Share",
        })
      } finally {
        if (stillCurrent()) setPendingVisibility(null)
      }
      return
    }

    if (
      visibility === "shared" &&
      currentVisibility() === "shared" &&
      share()?.shareId
    ) {
      setSpecificShareId(share()?.shareId || "")
      setSpecificOpen(true)
      return
    }

    if (
      !options?.skipHandleCheck &&
      !isCompanyOrDittoShare() &&
      queryData(userQuery) !== undefined &&
      requiresPersonalShareHandle(activeGraph(), currentHandle())
    ) {
      setPendingHandleVisibility(visibility)
      return
    }

    setPendingVisibility(visibility)
    try {
      const result = await publish.mutate({ ...input, visibility })
      if (!stillCurrent()) return
      setPendingHandleVisibility(null)
      if (visibility === "shared" && result.shareId) {
        setSpecificShareId(result.shareId)
        setSpecificOpen(true)
      }
    } catch (error) {
      if (!stillCurrent()) return
      if (isHandleRequiredError(error)) {
        setPendingHandleVisibility(visibility)
        return
      }
      const userError = toUserFacingError(error, t)
      setShareError(userError.message || userError.title)
      notifyError(error, t, {
        operation: t(msg("Couldn't update sharing")),
        where: "Files › Share",
      })
    } finally {
      if (stillCurrent()) setPendingVisibility(null)
    }
  }

  return (
    <Popover
      modal={false}
      open
      fitViewport
      gutter={8}
      placement="bottom-end"
      anchorRef={props.anchor}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <PopoverPortal mount={popoverMount()}>
        <PopoverContent
          class="share-popover floating-menu portal-scope"
          aria-label={popoverLabel()}
          onPointerDownOutside={(event) => {
            const target = event.target as Node | null
            if (target && props.triggerRef?.()?.contains(target)) {
              event.preventDefault()
            }
          }}
        >
          <Switch
            fallback={
              <>
                <header>
                  <strong>
                    <T>Share</T>
                  </strong>
                  <button type="button" onClick={props.onClose}>
                    <T>Done</T>
                  </button>
                </header>
                <p class="share-popover-label">
                  <T>General access</T>
                </p>
                <Show when={shareQuery.isError}>
                  <div class="share-popover-error" role="alert">
                    <span>
                      <T>Couldn't load sharing status.</T>
                    </span>
                    <button
                      type="button"
                      onClick={() => void shareQuery.refetch()}
                    >
                      <T>Retry</T>
                    </button>
                  </div>
                </Show>
                <Show when={shareError()}>
                  {(message) => (
                    <div class="share-popover-error" role="alert">
                      <span>{message()}</span>
                    </div>
                  )}
                </Show>
                <div class="share-options">
                  <For each={shareOptions()}>
                    {(option) => {
                      const isActive = () => currentVisibility() === option.id
                      const isPending = () => pendingVisibility() === option.id
                      return (
                        <button
                          type="button"
                          aria-pressed={isActive() ? "true" : "false"}
                          class={{
                            "is-active": isActive(),
                            "is-pending": isPending(),
                          }}
                          disabled={shareQuery.isPending || busy()}
                          onClick={() => void setVisibility(option.id)}
                        >
                          <span class="person-copy">
                            <strong>{option.label}</strong>
                            <small>{option.detail}</small>
                          </span>
                          <Show
                            when={isPending()}
                            fallback={
                              <Show when={isActive()}>
                                <BrandIcon name="check" />
                              </Show>
                            }
                          >
                            <Loader2
                              size={16}
                              class="animate-spin"
                              aria-hidden="true"
                            />
                          </Show>
                        </button>
                      )
                    }}
                  </For>
                </div>
                <Show when={share()?.publicCopyNotice}>
                  {(notice) => <p class="share-popover-note">{notice()}</p>}
                </Show>
                <Show when={share()?.publicUrl}>
                  {(url) => (
                    <ShareLinkBar
                      url={url()}
                      copied={copiedLink()}
                      onCopy={(nextUrl) => void copyShareLink(nextUrl)}
                    />
                  )}
                </Show>
              </>
            }
          >
            <Match when={pendingHandleVisibility() !== null}>
              <header>
                <button
                  type="button"
                  onClick={() => setPendingHandleVisibility(null)}
                >
                  <T>Back</T>
                </button>
                <strong>
                  <T>Claim your Ditto handle</T>
                </strong>
                <button type="button" onClick={props.onClose}>
                  <T>Done</T>
                </button>
              </header>
              <p class="share-popover-note">
                <T>
                  Pick a handle to share this file. Your share links use it.
                </T>
              </p>
              <DittoHandleForm
                initialHandle={currentHandle()}
                submitLabel={t(msg("Claim and share"))}
                onSaved={async () => {
                  const next = pendingHandleVisibility()
                  setPendingHandleVisibility(null)
                  if (next) {
                    await setVisibility(next, { skipHandleCheck: true })
                  }
                }}
              />
            </Match>
            <Match
              when={
                specificOpen() &&
                !!share()?.shareId &&
                specificShareId() === share()?.shareId
              }
            >
              <SpecificFriendsShare
                shareId={share()?.shareId || ""}
                publicUrl={share()?.publicUrl || ""}
                onCopyLink={(url) => void copyShareLink(url)}
                copiedLink={copiedLink()}
                onBack={() => setSpecificOpen(false)}
                onClose={props.onClose}
              />
            </Match>
          </Switch>
        </PopoverContent>
      </PopoverPortal>
    </Popover>
  )
}

function ShareLinkBar(props: {
  url: string
  copied?: boolean
  onCopy: (url: string) => void
}) {
  const t = useT()
  return (
    <div class="share-link-bar">
      <button
        type="button"
        class="share-link-copy"
        onClick={() => props.onCopy(props.url)}
      >
        <Show
          when={props.copied}
          fallback={<Copy size={14} aria-hidden="true" />}
        >
          <Check size={14} aria-hidden="true" />
        </Show>
        <span>{props.copied ? t(msg("Copied")) : t(msg("Copy link"))}</span>
      </button>
      <a class="share-link" href={props.url} target="_blank" rel="noreferrer">
        <ExternalLink size={14} aria-hidden="true" />
        <span>
          <T>Open</T>
        </span>
      </a>
    </div>
  )
}

function SpecificFriendsShare(props: {
  shareId: string
  publicUrl?: string
  copiedLink?: boolean
  onCopyLink?: (url: string) => void
  onBack: () => void
  onClose: () => void
}) {
  const t = useT()
  const friendsQuery = useFriends()
  const grantsQuery = useShareAccessList(
    () => props.shareId,
    () => !!props.shareId
  )
  const grantAccess = useGrantShareAccess()
  const revokeAccess = useRevokeShareAccess()

  const friends = createMemo(() => queryData(friendsQuery) ?? [])
  const grants = createMemo(() => queryData(grantsQuery) ?? [])
  const grantForUid = (uid: string) =>
    grants().find((grant) => grant.granted_to_user_id === uid)
  const busy = () => grantAccess.isPending || revokeAccess.isPending

  const toggleFriend = (uid: string, username: string): void => {
    if (!props.shareId) return
    const grant = grantForUid(uid)
    if (grant) {
      revokeAccess.mutate({ shareId: props.shareId, accessId: grant.id })
      return
    }
    grantAccess.mutate({ shareId: props.shareId, username })
  }

  return (
    <>
      <header>
        <button type="button" onClick={props.onBack}>
          <T>Back</T>
        </button>
        <strong>
          <T>Specific people</T>
        </strong>
        <button type="button" onClick={props.onClose}>
          <T>Done</T>
        </button>
      </header>
      <p class="share-popover-note">
        <T>Only the friends you select can open this file.</T>
      </p>
      <Show when={friendsQuery.isError || grantsQuery.isError}>
        <div class="share-popover-error" role="alert">
          <span>
            <T>Couldn't load friends.</T>
          </span>
          <button
            type="button"
            onClick={() => {
              void friendsQuery.refetch?.()
              void grantsQuery.refetch?.()
            }}
          >
            <T>Retry</T>
          </button>
        </div>
      </Show>
      <div class="share-options" aria-label={t(msg("Ditto friends"))}>
        <Switch>
          <Match when={friendsQuery.isPending || grantsQuery.isPending}>
            <div class="directory-state" role="status">
              <T>Loading friends…</T>
            </div>
          </Match>
          <Match when={friends().length === 0}>
            <div class="directory-state">
              <T>Add friends in Ditto before sharing with specific people.</T>
            </div>
          </Match>
          <Match when={friends().length > 0}>
            <For each={friends()}>
              {(friendship) => {
                const counterpart = () => friendshipCounterpart(friendship)
                return (
                  <Show when={counterpart()}>
                    {(friend) => (
                      <label class="share-person">
                        <span class="person-copy">
                          <strong>{friendDisplayName(friend())}</strong>
                          <small>
                            {friend().username
                              ? `@${friend().username}`
                              : t(msg("Username required to share"))}
                          </small>
                        </span>
                        <input
                          type="checkbox"
                          checked={!!grantForUid(friend().uid)}
                          disabled={busy() || !friend().username}
                          onChange={() =>
                            toggleFriend(friend().uid, friend().username ?? "")
                          }
                        />
                      </label>
                    )}
                  </Show>
                )
              }}
            </For>
          </Match>
        </Switch>
      </div>
      <Show when={props.publicUrl}>
        {(url) => (
          <ShareLinkBar
            url={url()}
            copied={props.copiedLink}
            onCopy={(nextUrl) => props.onCopyLink?.(nextUrl)}
          />
        )}
      </Show>
    </>
  )
}
