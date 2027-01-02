import { formatFileSize } from "@/components/files/fileSize"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  deep,
  flush,
  For,
  lazy,
  Loading,
  Match,
  onCleanup,
  onSettled,
  Show,
  snapshot,
  Switch,
  untrack,
} from "solid-js"
import { getAPIBaseURL } from "@/firebaseConfig"
import LiveAppBar from "@/components/files/LiveAppBar"
import { useDeployedAppSrc } from "@/hooks/useDeployedAppSrc"
import { queryData } from "@/lib/queryData"
import {
  holdFocusWhileDropped,
  isFocusDropped,
} from "@/lib/restoreFocusIfDropped"
import { toast } from "@/lib/toast"
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Flag,
  FolderOpen,
  Globe,
  Loader2,
  MessagesSquare,
  Pencil,
  WandSparkles,
  X,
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
import {
  artifactFileDownloadName,
  isImportedCodeFile,
} from "@/lib/artifactFileDownload"
import { APP_CUSTOM_DOMAINS_FLAG, type AppDomainTarget } from "@/api/appDomains"
import type { ShareVisibility } from "@/api/artifactShares"
import {
  FLAG_ARTIFACT_LINK_REFRESH,
  FLAG_DOCX_ARTIFACTS,
  FLAG_UNIFIED_SITE_PUBLISHING,
} from "@/api/features"
import { friendDisplayName, friendshipCounterpart } from "@/api/friends"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import {
  type ArtifactDetailsData,
  ArtifactDetailsDialog,
} from "@/components/artifacts/ArtifactDetailsDialog"
import ArtifactAudioPlayer from "@/components/artifacts/ArtifactAudioPlayer"
import { SpaceAudioIngestBar } from "@/components/artifacts/SpaceAudioIngestBar"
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
import { yieldFloatingChat } from "@/components/shell/floatingChatYield"
import {
  canAutoApplyDocumentProposal,
  type DocumentAssistantSubmission,
  documentInstructionAllowsFormatting,
} from "@/lib/documentAssistant"
import {
  cancelFilePreviewFocusReturn,
  captureFilePreviewReturnFocusOrigin,
  consumeFilePreviewReturnFocusOrigin,
  scheduleFilePreviewFocusReturn,
} from "@/components/files/filePreviewFocusReturn"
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
import GeneratedImageReportDialog from "@/components/files/GeneratedImageReportDialog"
import { fileKind } from "@/components/files/FileDirectoryControls"
import type { FilePreviewTarget } from "@/components/files/FilesDirectory"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import {
  useAgentArtifactRead,
  useAgentArtifactShare,
  useCreateAgentArtifact,
  useDeleteAgentArtifact,
  useGrantShareAccess,
  usePublishAgentArtifactShare,
  useRenameAgentArtifact,
  useRevokeShareAccess,
  useShareAccessList,
  useUnpublishAgentArtifactShare,
  useUpdateAgentArtifactContent,
} from "@/hooks/useAgentArtifacts"
import {
  useActiveGraphKgID,
  useActiveGraphState,
  writableActiveGraphTarget,
} from "@/hooks/useActiveGraph"
import { useUser } from "@/hooks/useUser"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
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
import {
  discardDraft,
  type DraftScope,
  draftStorageKey,
  readLocalDraft,
  saveDraft,
} from "@/lib/composerDrafts"
import { useFeature } from "@/hooks/useFeatures"
import { useAndroidRenderingStability } from "@/lib/androidRenderingStability"
import { RecoverableArtifactImagePreview } from "@/components/files/RecoverableArtifactImagePreview"
import { useFriends } from "@/hooks/useFriends"
import type { ReportableImage } from "@/hooks/useGeneratedImageReport"
import { useImageViewerHandler } from "@/hooks/useImageViewerHandler"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import {
  artifactDisplayKind,
  artifactOpenURL,
  deployedAppFrameURL,
  getArtifactKindLabel,
  htmlFrameSandbox,
  isGeneratedImageArtifact,
  isTsvArtifact,
  OPAQUE_HTML_FRAME_SANDBOX,
  safeBrowserURL,
} from "@/lib/artifactTypes"
import { htmlFrameDocument } from "@/lib/artifactHtmlFrame"
import { isWorkbookRecord, workbookSourceURL } from "@/lib/workbookArtifact"
import { track } from "@/lib/analytics"
import { copyTextToClipboard } from "@/lib/clipboard"
import { parseCsv } from "@/lib/csvUtils"
import { parseDittoLink } from "@/lib/ditto-links"
import { formatTimestamp } from "@/lib/time"
import { containFocusedDocument } from "@/lib/focusedDocument"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { useDialogOverlayMount } from "@/lib/overlayMount"
import {
  isConnectionError,
  notifyError,
  sendErrorFeedback,
  toUserFacingError,
} from "@/lib/errors"
import { useOnline } from "@/hooks/useOnline"
import { getErrorCode, hasErrorStatus } from "@/types/errors"
import {
  previewDownloadName,
  previewStatusLabel,
  previewTitle,
} from "@/components/files/filePreviewChrome"
import {
  canDeleteFile,
  canMoveFile,
  canRenameFile,
} from "@/components/files/fileAccess"
import FileDeleteDialog from "@/components/files/FileDeleteDialog"
import {
  renamedFile,
  renameSelection,
  renameValue,
} from "@/components/files/fileRename"
import type { ComponentProps, JSX } from "@solidjs/web"
import { isComposingKey } from "@/lib/isComposingKey"

// A held Enter can reverse a toggle or activate a newly focused menu item.
function preventRepeatedEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat && !isComposingKey(event))
    event.preventDefault()
}

const FileDiscussion = lazy(() => import("./FileDiscussion"))
const SpaceFileDialog = lazy(() => import("./SpaceFileDialog"))
const PdfPreview = lazy(() => import("@/components/PdfPreview"))
const DocxArtifactViewer = lazy(() => import("@/components/DocxArtifactViewer"))
const AppDomainsDialog = lazy(() => import("@/components/AppDomainsDialog"))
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
  /** "close" renders a dismiss X for previews opened directly from chat. */
  dismissStyle?: "back" | "close"
  /** Standalone Files documents open focused; embedded inspectors stay inline. */
  focusDocument?: boolean
  onFullscreenChange?: (fullscreen: boolean) => void
  onOpenInLibrary?: () => void
  onArtifactResolved?: (artifact: AgentArtifact) => void
  /** Folders "Move to folder…" offers. */
  folders?: () => readonly string[]
  projectActions?: JSX.Element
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
  const previewReturnOrigin = untrack(() => props.focusDocument)
    ? (consumeFilePreviewReturnFocusOrigin() ??
      captureFilePreviewReturnFocusOrigin())
    : captureFilePreviewReturnFocusOrigin()
  const documentReturnFocus = previewReturnOrigin?.element ?? null
  const [draft, setDraft] = createSignal(props.target.artifact?.content || "")
  const [viewMode, setViewMode] = createSignal<"preview" | "source">("preview")
  const [isEditing, setIsEditing] = createSignal(true)
  // The page can show this document but not edit it; its source still can be.
  const [sourceOnly, setSourceOnly] = createSignal(false)
  const [shareOpen, setShareOpen] = createSignal(false)
  const [domainsOpen, setDomainsOpen] = createSignal(false)
  const [discussionKey, setDiscussionKey] = createSignal<string | null>(null)
  const [assistantOpen, setAssistantOpen] = createSignal(false)
  const [assistantPrompt, setAssistantPromptValue] = createSignal("")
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
  let savedVisualScroll:
    | {
        ratio: number
        anchorIndex: number
        anchorText: string
        anchorOffset: number
        anchorFraction: number
        sourceCandidates: {
          text: string
          offset: number
          fraction: number
          isHeading: boolean
        }[]
        sourceAppliedScrollTop?: number
      }
    | undefined
  const [renaming, setRenaming] = createSignal(false)
  /** An open workbook is showing the file's title and actions in its header. */
  const [workbookHeader, setWorkbookHeader] = createSignal(false)
  const [confirmingDelete, setConfirmingDelete] = createSignal(false)
  /** The ID of the file whose "Move to folder…" window is open. */
  const [movingId, setMovingId] = createSignal("")
  const [deleteError, setDeleteError] = createSignal("")
  const [documentOutlineHost, setDocumentOutlineHost] =
    createSignal<HTMLElement>()
  const [details, setDetails] = createSignal<ArtifactDetailsData | null>(null)
  const [reporting, setReporting] = createSignal<ReportableImage | null>(null)
  const [draftBaseRevision, setDraftBaseRevision] = createSignal<number | null>(
    props.target.artifact?.revision ?? null
  )
  const [draftSourceContent, setDraftSourceContent] = createSignal(draft())
  const [saveConflict, setSaveConflict] = createSignal(false)
  const [savePending, setSavePending] = createSignal(false)
  // The last save failed for want of a connection.
  let saveNeedsConnection = false
  const [saveError, setSaveError] = createSignal("")
  // The save failed because there is no file to save to any more.
  const [fileMissing, setFileMissing] = createSignal(false)
  // The text that "Load latest" replaced, or that restoring it replaced.
  const [setAside, setSetAside] = createSignal<{
    content: string
    isLatest: boolean
  } | null>(null)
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
  createEffect(activeKgID, () => {
    setConfirmingDelete(false)
  })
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
  const { user: authUser, accountScopedStateVersion } = useAuth()
  const initialPrincipalScope = JSON.stringify([authUser()?.uid, activeKgID()])
  const { viewMemory } = useMemoryViewer()
  const { viewArtifact } = useArtifactViewer()
  const { handleImageClick } = useImageViewerHandler()
  const docxEnabled = useFeature(FLAG_DOCX_ARTIFACTS)
  const appCustomDomainsEnabled = useFeature(APP_CUSTOM_DOMAINS_FLAG)
  const unifiedSitePublishingEnabled = useFeature(FLAG_UNIFIED_SITE_PUBLISHING)
  const linkRefreshEnabled = useFeature(FLAG_ARTIFACT_LINK_REFRESH)
  const allAgentIds = () => sessions().map((session) => session.id)

  const readQuery = useAgentArtifactRead(
    () => props.target.agentId,
    () => props.target.artifactId,
    () => true,
    { allAgentIds }
  )
  const updateArtifact = useUpdateAgentArtifactContent({ failOffline: true })
  const createArtifact = useCreateAgentArtifact()
  const renameArtifact = useRenameAgentArtifact({ failOffline: true })
  // The open dialog hides toasts, so it shows its own failures.
  const reportDeleteError = (message: string): void => {
    if (!disposed && confirmingDelete()) setDeleteError(message)
    else toast.error(message)
  }
  const deleteArtifact = useDeleteAgentArtifact({
    onFailure: reportDeleteError,
  })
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
  const loadPdfFallback = createMemo<
    ((signal: AbortSignal) => Promise<Blob>) | undefined
  >(() => {
    if (!linkRefreshEnabled()) return undefined
    const file = artifact()
    const kg = activeKgID()
    const uid = authUser()?.uid
    if (!file || kg === undefined || !uid) return undefined
    const agentId = file.agentId || "main"
    const artifactId = file.id

    return async (signal: AbortSignal): Promise<Blob> => {
      if (authUser()?.uid !== uid || activeKgID() !== kg) {
        throw new DOMException("The file workspace changed", "AbortError")
      }
      const response = await fetchAgentArtifactContent(agentId, artifactId, {
        kg,
        signal,
      })
      return response.blob()
    }
  })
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
    // Judged by the saved text, so typing never swaps the editor.
    if (
      detected === "markdown" &&
      isImportedCodeFile(current.path, draftSourceContent())
    ) {
      return "unknown" as const
    }
    return detected
  })
  const canManageArtifactDomains = createMemo(() => {
    const file = artifact()
    const uid = authUser()?.uid
    const kg = activeKgID()
    if (!file || !uid || kg === undefined) return false
    if (!writableActiveGraphTarget(activeGraph())) return false
    if (!appCustomDomainsEnabled() || !unifiedSitePublishingEnabled()) {
      return false
    }
    const kind = displayKind()
    return kind === "html" || kind === "markdown"
  })
  // Derive the domains dialog target from live scope state so switching graphs
  // or losing write access immediately closes the dialog instead of keeping a
  // stale captured target.
  const activeDomainsTarget = createMemo<AppDomainTarget | null>(() => {
    if (!domainsOpen() || !canManageArtifactDomains()) return null
    const file = artifact()
    const uid = authUser()?.uid
    const kg = activeKgID()
    if (!file || !uid || kg === undefined) return null
    // The v2 domains routes enforce path user_id == caller uid and resolve
    // shared-graph storage ownership from kg server-side (matching
    // FilesDirectory.appProjectTarget).
    return {
      kind: "artifact",
      userId: uid,
      artifactId: file.id,
      agentId: file.agentId,
      kgID: kg,
    }
  })
  createEffect(
    () => [authUser()?.uid, activeKgID(), props.target.artifactId],
    () => {
      if (!untrack(domainsOpen)) return
      setDomainsOpen(false)
      restoreDialogFocus()
    }
  )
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
  const discussionScope = createMemo(() => {
    const graph = activeGraph()
    const file = detail()?.artifact
    const uid = authUser()?.uid
    if (
      !uid ||
      !file ||
      !graph.ready ||
      !graph.kgID ||
      graph.kgID !== activeKgID() ||
      file.kgId !== graph.kgID ||
      (graph.mode !== "company" && graph.mode !== "shared") ||
      file.id !== props.target.artifactId ||
      file.metadata?.origin === "space-file-discussion" ||
      !["markdown", "html", "csv"].includes(file.artifactType)
    )
      return null
    return JSON.stringify([uid, graph.kgID, file.agentId, file.id])
  })
  const openDiscussion = () => {
    setActionsOpen(false)
    setShareOpen(false)
    setDomainsOpen(false)
    setDiscussionKey(discussionScope())
  }
  createEffect(discussionScope, (key) => {
    if (key !== untrack(discussionKey)) setDiscussionKey(null)
  })
  const canCopyContent = createMemo(() => canShowSource() && !!draft())
  const editable = () => !!artifact()?.editable
  // A PDF, recording or video can't be edited here, but it can still be
  // renamed, moved and deleted, as in its row.
  const canRename = () => {
    const file = artifact()
    return !!file && (editable() || canRenameFile(file, activeGraph()))
  }
  // Not for a file that is edited here: a move saves a new revision under the
  // open editor, and its unsaved text would then count as a conflict.
  const canMove = () => {
    const file = artifact()
    return !!file && !editable() && canMoveFile(file, activeGraph())
  }
  // A bounded read is a preview, never a complete replacement document, and
  // a file whose body did not load has nothing to edit: saving the empty
  // editor would overwrite the stored file (DITTO-955).
  const canEditContent = () => {
    const current = detail()
    return editable() && !!current && !current.truncated
  }
  const title = createMemo(() => previewTitle(artifact()))
  // A rename's response has no body, so the text comes from the read itself.
  const workbookContent = () => detail()?.content ?? artifact()?.content
  // The file that proved to be a spreadsheet. It stays one while it is open, so
  // a refetch can't swap the editor out from under someone's edits.
  const workbookId = createMemo<string | undefined>((known) => {
    const file = artifact()
    if (!file || file.id === known) return known
    // Only the file's own read counts: a list row's text can be missing.
    return isWorkbookRecord(file, detail()?.content, detail()?.truncated)
      ? file.id
      : undefined
  })
  const isWorkbook = () => !!artifact() && workbookId() === artifact()?.id
  const openURL = createMemo(() => artifactOpenURL(artifact(), attachment()))
  // A file of a deployed Ditto Code project: the bar above it opens the live
  // app and sets who may open it (DITTO-818). A string, so a refetch that
  // returns the same project does not remount the bar.
  const liveAppURL = createMemo(() => {
    const metadata = artifact()?.metadata
    return typeof metadata?.projectDir === "string" &&
      metadata.projectDir.trim() &&
      typeof metadata.serviceUrl === "string"
      ? deployedAppFrameURL(metadata.serviceUrl)
      : ""
  })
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
  // The draft is safe in its own new file, so leaving needs no question.
  let savedAsNewFile = false
  const updateDraft = (content: string): void => {
    if (content === draft()) return

    savedAsNewFile = false
    setDraft(content)
    // Opening recovered work alone must not publish it. A new edit resumes
    // autosave; otherwise the recovery banner offers an explicit Save.
    setRestoredDraft(false)
  }
  const status = createMemo(() => {
    if (savePending()) return t(msg("Saving…"))
    if (saveConflict()) return t(msg("Save conflict"))
    if (saveError())
      return fileMissing() ? t(msg("Not saved")) : t(msg("Save failed"))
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
        savedVisualScroll = undefined
        setViewMode("preview")
        // Cache acknowledgements and refetches must preserve the chosen mode.
        setIsEditing(true)
        setSourceOnly(false)
        setRenaming(false)
        setSaveConflict(false)
        setSaveError("")
        setFileMissing(false)
        setSetAside(null)
        savedAsNewFile = false
        saveNeedsConnection = false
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
    shouldBlock: () => !savedAsNewFile && (dirty() || savePending()),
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
  let titleButtonRef: HTMLButtonElement | undefined
  let returnFocusAfterRename = false
  let renameFocusFrame = 0
  const focusTitleButton = (): void => {
    const focus = () => {
      if (disposed || renaming()) return
      if (titleButtonRef?.isConnected) {
        titleButtonRef.focus({ preventScroll: true })
      } else if (rootRef?.isConnected) {
        rootRef.focus({ preventScroll: true })
      }
    }
    focus()
    queueMicrotask(focus)
    if (typeof requestAnimationFrame === "function") {
      if (renameFocusFrame) cancelAnimationFrame(renameFocusFrame)
      renameFocusFrame = requestAnimationFrame(() => {
        renameFocusFrame = 0
        if (!disposed && !renaming() && isFocusDropped()) {
          focus()
        }
      })
    }
  }

  const canFullscreen = () => !props.focusDocument || !isDesktop()

  const fullscreenDefaultSignature = createMemo(() => {
    const key = draftKey()
    const kind = displayKind()
    if (!key || kind === "unknown") return null
    // Primitive memo so metadata updates (e.g. rename or save) on the same
    // artifact never reset the user's fullscreen state.
    const defaultFullscreen =
      kind === "markdown" && !!props.focusDocument && !isDesktop()
    return `${key}|${kind}|${props.focusDocument ? 1 : 0}|${isDesktop() ? 1 : 0}|${defaultFullscreen ? 1 : 0}`
  })

  createEffect(fullscreenDefaultSignature, (signature, previous) => {
    if (!signature || signature === previous) return
    // Focused Files documents use the whole app shell on desktop. Mobile
    // opens them as a full-screen surface to preserve the narrow viewport.
    setFullscreen(signature.endsWith("|1"))
  })

  let scrollRestoreCleanup: (() => void) | undefined
  let focusRestoreFrame = 0
  const cancelScrollRestore = () => {
    scrollRestoreCleanup?.()
    scrollRestoreCleanup = undefined
  }
  const SCROLL_ANCHOR_BLOCKS =
    ".doc-page :is(h1,h2,h3,h4,h5,h6,p,li,tr,blockquote,pre), .artifact-markdown-preview :is(h1,h2,h3,h4,h5,h6,p,li,tr,blockquote,pre)"
  const setFullscreenPreservingScroll = (next: boolean): void => {
    cancelScrollRestore()
    const scroller = rootRef?.querySelector<HTMLElement>(
      ".doc-canvas, .document-content-scroll, .document-read-scroll, .preview-canvas textarea, .csv-preview, .pdf-preview"
    )
    let anchor: HTMLElement | null = null
    let anchorIndex = -1
    let anchorOffset = 0
    let ratio: number | null = null
    if (scroller && scroller.scrollTop > 0) {
      const scrollerRect = scroller.getBoundingClientRect()
      const max = scroller.scrollHeight - scroller.clientHeight
      if (max > 0) ratio = scroller.scrollTop / max
      const blocks = Array.from(
        scroller.querySelectorAll<HTMLElement>(SCROLL_ANCHOR_BLOCKS)
      )
      for (let i = 0; i < blocks.length; i++) {
        const block = blocks[i]!
        const rect = block.getBoundingClientRect()
        if (rect.height > 0 && rect.bottom > scrollerRect.top + 8) {
          anchor = block
          anchorIndex = i
          anchorOffset = rect.top - scrollerRect.top
          break
        }
      }
    }
    setFullscreen(next)
    if (!scroller || (!anchor && ratio === null)) return
    let frame = 0
    let followup = 0
    let active = true
    const startedAt = Date.now()
    const restore = () => {
      if (!active || disposed || !scroller.isConnected) return
      const target = anchor?.isConnected
        ? anchor
        : anchorIndex >= 0
          ? (scroller.querySelectorAll<HTMLElement>(SCROLL_ANCHOR_BLOCKS)[
              anchorIndex
            ] ?? null)
          : null
      if (target) {
        anchor = target
        const scrollerRect = scroller.getBoundingClientRect()
        const delta =
          target.getBoundingClientRect().top - scrollerRect.top - anchorOffset
        if (Math.abs(delta) > 1) {
          scroller.scrollTop = Math.max(0, scroller.scrollTop + delta)
        }
      } else if (ratio !== null) {
        const max = scroller.scrollHeight - scroller.clientHeight
        if (max > 0) scroller.scrollTop = Math.round(ratio * max)
      }
    }
    const scheduleRestore = () => {
      if (!active || disposed) return
      restore()
      if (typeof requestAnimationFrame === "function") {
        if (frame) cancelAnimationFrame(frame)
        if (followup) cancelAnimationFrame(followup)
        frame = requestAnimationFrame(() => {
          frame = 0
          restore()
          // Pagination recalculates page-break spacers on the frame after width change.
          followup = requestAnimationFrame(() => {
            followup = 0
            restore()
          })
        })
      }
    }
    // Keep the reading anchor pinned across layout resizes and async
    // pagination decoration updates, yielding once the user scrolls again.
    const resizeObserver =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(scheduleRestore)
        : undefined
    resizeObserver?.observe(scroller)
    const content = scroller.querySelector<HTMLElement>(
      ".doc-page, .artifact-markdown-preview"
    )
    if (content) resizeObserver?.observe(content)
    const mutationObserver =
      content && typeof MutationObserver === "function"
        ? new MutationObserver(scheduleRestore)
        : undefined
    if (content) mutationObserver?.observe(content, { childList: true })
    const stopOnUserInput = () => {
      // Ignore trailing wheel inertia immediately following the mode toggle.
      if (Date.now() - startedAt < 80) return
      cancelScrollRestore()
    }
    scroller.addEventListener("wheel", stopOnUserInput, { passive: true })
    scroller.addEventListener("touchstart", stopOnUserInput, { passive: true })
    scroller.addEventListener("pointerdown", stopOnUserInput, { passive: true })
    const timer = window.setTimeout(() => cancelScrollRestore(), 450)
    scrollRestoreCleanup = () => {
      active = false
      window.clearTimeout(timer)
      if (frame) cancelAnimationFrame(frame)
      if (followup) cancelAnimationFrame(followup)
      frame = 0
      followup = 0
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
      scroller.removeEventListener("wheel", stopOnUserInput)
      scroller.removeEventListener("touchstart", stopOnUserInput)
      scroller.removeEventListener("pointerdown", stopOnUserInput)
    }
    scheduleRestore()
  }
  const restoreDialogFocus = (): void => {
    const restore = () => {
      if (disposed || !rootRef?.isConnected) return
      if (
        document.activeElement instanceof Node &&
        document.activeElement !== document.body &&
        document.activeElement !== document.documentElement &&
        rootRef.contains(document.activeElement)
      )
        return
      if (actionsTrigger?.isConnected && !actionsTrigger.closest("[inert]")) {
        actionsTrigger.focus({ preventScroll: true })
      } else if (!rootRef.closest("[inert]")) {
        rootRef.focus({ preventScroll: true })
      }
    }
    queueMicrotask(restore)
    if (typeof requestAnimationFrame === "function") {
      if (focusRestoreFrame) cancelAnimationFrame(focusRestoreFrame)
      focusRestoreFrame = requestAnimationFrame(() => {
        focusRestoreFrame = 0
        restore()
      })
    }
  }
  createEffect(
    () => domainsOpen() && !canManageArtifactDomains(),
    (shouldClose) => {
      if (!shouldClose) return
      setDomainsOpen(false)
      restoreDialogFocus()
    }
  )

  createEffect(fullscreen, (isFullscreen) => {
    props.onFullscreenChange?.(isFullscreen)
  })
  onCleanup(() => {
    cancelScrollRestore()
    if (focusRestoreFrame) cancelAnimationFrame(focusRestoreFrame)
    focusRestoreFrame = 0
    if (renameFocusFrame) cancelAnimationFrame(renameFocusFrame)
    renameFocusFrame = 0
    props.onFullscreenChange?.(false)
  })

  const toggleFullscreen = (): void => {
    const next = !fullscreen()
    setFullscreenPreservingScroll(next)
    track("files", { action: next ? "fullscreen_on" : "fullscreen_off" })
  }

  const toggleViewModePreservingScroll = (): void => {
    cancelScrollRestore()
    const currentMode = viewMode()
    const nextMode = currentMode === "source" ? "preview" : "source"
    const currentScroller = rootRef?.querySelector<HTMLElement>(
      ".doc-canvas, .document-content-scroll, .document-read-scroll, .preview-canvas textarea, .preview-source"
    )
    let ratio: number | null = null
    if (currentScroller) {
      const max = currentScroller.scrollHeight - currentScroller.clientHeight
      ratio = max > 0 ? currentScroller.scrollTop / max : 0
      if (currentMode === "preview") {
        const sr = currentScroller.getBoundingClientRect()
        let anchorIndex = -1
        let anchorText = ""
        let anchorOffset = 0
        let anchorFraction = ratio
        const sourceCandidates: {
          text: string
          offset: number
          fraction: number
          isHeading: boolean
        }[] = []
        const blocks = Array.from(
          currentScroller.querySelectorAll<HTMLElement>(SCROLL_ANCHOR_BLOCKS)
        )
        const totalSpan = Math.max(1, blocks.length - 1)
        for (let i = 0; i < blocks.length; i++) {
          const block = blocks[i]!
          const rect = block.getBoundingClientRect()
          if (rect.height <= 0 || rect.bottom <= sr.top + 8) continue
          if (anchorIndex < 0) {
            anchorIndex = i
            anchorText = block.textContent?.trim() ?? ""
            anchorOffset = rect.top - sr.top
            anchorFraction = i / totalSpan
          }
          if (rect.top >= sr.bottom - 8) break
          const text = block.textContent?.trim() ?? ""
          if (text && sourceCandidates.length < 10) {
            sourceCandidates.push({
              text,
              offset: rect.top - sr.top,
              fraction: i / totalSpan,
              isHeading: /^H[1-6]$/.test(block.tagName),
            })
          }
        }
        savedVisualScroll = {
          ratio,
          anchorIndex,
          anchorText,
          anchorOffset,
          anchorFraction,
          sourceCandidates,
        }
      }
    }
    const currentScrollTop = currentScroller?.scrollTop ?? 0
    const sourceMoved =
      currentMode === "source" &&
      !!currentScroller &&
      savedVisualScroll?.sourceAppliedScrollTop !== undefined &&
      Math.abs(currentScrollTop - savedVisualScroll.sourceAppliedScrollTop) > 16
    setViewMode(nextMode)
    if (sourceMoved) {
      savedVisualScroll = undefined
    }
    const restoreSpec =
      nextMode === "preview" && savedVisualScroll && !sourceMoved
        ? savedVisualScroll
        : nextMode === "source" && savedVisualScroll
          ? savedVisualScroll
          : ratio !== null
            ? {
                ratio,
                anchorIndex: -1,
                anchorText: "",
                anchorOffset: 0,
                anchorFraction: ratio,
                sourceCandidates: [],
              }
            : undefined
    if (!restoreSpec || restoreSpec.ratio <= 0) {
      if (nextMode === "source" && savedVisualScroll) {
        savedVisualScroll.sourceAppliedScrollTop = 0
      }
      return
    }
    let active = true
    let frame = 0
    let followup = 0
    let resizeObserver: ResizeObserver | undefined
    let mutationObserver: MutationObserver | undefined
    let observedScroller: HTMLElement | undefined
    const startedAt = Date.now()
    const stopOnUserInput = () => {
      if (Date.now() - startedAt < 80) return
      cancelScrollRestore()
    }
    const restoreViewScroll = () => {
      if (!active || disposed || !rootRef?.isConnected) return
      const nextScroller = rootRef.querySelector<HTMLElement>(
        nextMode === "source"
          ? ".preview-canvas textarea, .preview-source"
          : ".doc-canvas, .document-content-scroll, .document-read-scroll"
      )
      if (!nextScroller) return
      if (observedScroller !== nextScroller) {
        if (observedScroller) {
          observedScroller.removeEventListener("wheel", stopOnUserInput)
          observedScroller.removeEventListener("touchstart", stopOnUserInput)
          observedScroller.removeEventListener("pointerdown", stopOnUserInput)
        }
        observedScroller = nextScroller
        nextScroller.addEventListener("wheel", stopOnUserInput, {
          passive: true,
        })
        nextScroller.addEventListener("touchstart", stopOnUserInput, {
          passive: true,
        })
        nextScroller.addEventListener("pointerdown", stopOnUserInput, {
          passive: true,
        })
        resizeObserver?.disconnect()
        mutationObserver?.disconnect()
        const content = nextScroller.querySelector<HTMLElement>(
          ".doc-page, .artifact-markdown-preview"
        )
        resizeObserver =
          typeof ResizeObserver === "function"
            ? new ResizeObserver(scheduleViewRestore)
            : undefined
        resizeObserver?.observe(nextScroller)
        if (content) resizeObserver?.observe(content)
        mutationObserver =
          content && typeof MutationObserver === "function"
            ? new MutationObserver(scheduleViewRestore)
            : undefined
        if (content) mutationObserver?.observe(content, { childList: true })
      }
      if (nextMode === "preview") {
        const blocks = Array.from(
          nextScroller.querySelectorAll<HTMLElement>(SCROLL_ANCHOR_BLOCKS)
        )
        const indexed =
          restoreSpec.anchorIndex >= 0
            ? blocks[restoreSpec.anchorIndex]
            : undefined
        const target =
          indexed &&
          (!restoreSpec.anchorText ||
            indexed.textContent?.trim() === restoreSpec.anchorText)
            ? indexed
            : restoreSpec.anchorText
              ? blocks.find(
                  (block) =>
                    block.textContent?.trim() === restoreSpec.anchorText
                )
              : undefined
        if (target) {
          const sr = nextScroller.getBoundingClientRect()
          const delta =
            target.getBoundingClientRect().top -
            sr.top -
            restoreSpec.anchorOffset
          if (Math.abs(delta) > 1) {
            nextScroller.scrollTop = Math.max(0, nextScroller.scrollTop + delta)
          }
          return
        }
      }
      if (
        nextMode === "source" &&
        (restoreSpec.sourceCandidates.length > 0 || restoreSpec.anchorText)
      ) {
        const textarea =
          nextScroller instanceof HTMLTextAreaElement
            ? nextScroller
            : nextScroller.querySelector<HTMLTextAreaElement>("textarea")
        if (textarea && textarea.value) {
          const raw = textarea.value
          const denom = Math.max(1, raw.length)
          const findClosestMatch = (
            needle: string,
            targetFraction: number
          ): {
            index: number
            occurrences: number
            distance: number
          } | null => {
            if (!needle) return null
            let bestIndex = -1
            let bestDistance = Number.POSITIVE_INFINITY
            let occurrences = 0
            let from = 0
            while (from <= raw.length) {
              const found = raw.indexOf(needle, from)
              if (found < 0) break
              occurrences += 1
              const dist = Math.abs(found / denom - targetFraction)
              if (dist < bestDistance) {
                bestDistance = dist
                bestIndex = found
              }
              from = found + Math.max(1, needle.length)
            }
            return bestIndex >= 0
              ? { index: bestIndex, occurrences, distance: bestDistance }
              : null
          }
          const candidates =
            restoreSpec.sourceCandidates.length > 0
              ? restoreSpec.sourceCandidates
              : [
                  {
                    text: restoreSpec.anchorText,
                    offset: restoreSpec.anchorOffset,
                    fraction: restoreSpec.anchorFraction,
                    isHeading: false,
                  },
                ]
          // Prefer visible headings first (usually unique section anchors),
          // then other visible blocks, disambiguating repeated text by
          // proximity to the block's fractional position in the document.
          const ordered = [
            ...candidates.filter((candidate) => candidate.isHeading),
            ...candidates.filter((candidate) => !candidate.isHeading),
          ]
          let chosen:
            | {
                index: number
                offset: number
                unique: boolean
                distance: number
              }
            | undefined
          for (const candidate of ordered) {
            const fullNeedle = candidate.text.trim()
            const shortNeedle = fullNeedle.slice(0, 48).trim()
            const match =
              findClosestMatch(fullNeedle, candidate.fraction) ??
              (shortNeedle.length >= 6
                ? findClosestMatch(shortNeedle, candidate.fraction)
                : null)
            if (!match) continue
            const unique = match.occurrences === 1
            if (unique && match.distance <= 0.35) {
              chosen = {
                index: match.index,
                offset: candidate.offset,
                unique: true,
                distance: match.distance,
              }
              break
            }
            if (
              !chosen ||
              (unique && !chosen.unique) ||
              (unique === chosen.unique && match.distance < chosen.distance)
            ) {
              chosen = {
                index: match.index,
                offset: candidate.offset,
                unique,
                distance: match.distance,
              }
            }
          }
          if (chosen) {
            const lineStart = raw.lastIndexOf("\n", chosen.index) + 1
            const prefix = raw.slice(0, lineStart)
            const style = window.getComputedStyle(textarea)
            const mirror = document.createElement("div")
            mirror.style.position = "fixed"
            mirror.style.top = "-99999px"
            mirror.style.left = "-99999px"
            mirror.style.visibility = "hidden"
            mirror.style.pointerEvents = "none"
            mirror.style.whiteSpace = "pre-wrap"
            mirror.style.overflowWrap = "break-word"
            mirror.style.wordBreak = style.wordBreak
            mirror.style.boxSizing = "border-box"
            mirror.style.width = `${textarea.clientWidth}px`
            mirror.style.paddingLeft = style.paddingLeft
            mirror.style.paddingRight = style.paddingRight
            mirror.style.paddingTop = style.paddingTop
            mirror.style.paddingBottom = "0px"
            mirror.style.font = style.font
            mirror.style.fontFamily = style.fontFamily
            mirror.style.fontSize = style.fontSize
            mirror.style.lineHeight = style.lineHeight
            mirror.style.letterSpacing = style.letterSpacing
            mirror.style.tabSize = style.tabSize
            mirror.textContent = prefix || "\u200b"
            document.body.appendChild(mirror)
            const measuredTop = prefix ? mirror.scrollHeight : 0
            mirror.remove()
            const padTop = Number.parseFloat(style.paddingTop) || 0
            const viewportOffset = Math.max(
              0,
              Math.min(chosen.offset, Math.max(0, textarea.clientHeight - 48))
            )
            textarea.scrollTop = Math.max(
              0,
              measuredTop - padTop - viewportOffset
            )
            if (savedVisualScroll) {
              savedVisualScroll.sourceAppliedScrollTop = textarea.scrollTop
            }
            return
          }
        }
      }
      const max = nextScroller.scrollHeight - nextScroller.clientHeight
      if (max > 0) {
        nextScroller.scrollTop = Math.round(restoreSpec.ratio * max)
        if (nextMode === "source" && savedVisualScroll) {
          savedVisualScroll.sourceAppliedScrollTop = nextScroller.scrollTop
        }
      }
    }
    const scheduleViewRestore = () => {
      if (!active || disposed) return
      restoreViewScroll()
      if (typeof requestAnimationFrame === "function") {
        if (frame) cancelAnimationFrame(frame)
        if (followup) cancelAnimationFrame(followup)
        frame = requestAnimationFrame(() => {
          frame = 0
          restoreViewScroll()
          followup = requestAnimationFrame(() => {
            followup = 0
            restoreViewScroll()
          })
        })
      }
    }
    const timer = window.setTimeout(() => cancelScrollRestore(), 450)
    scrollRestoreCleanup = () => {
      active = false
      window.clearTimeout(timer)
      if (frame) cancelAnimationFrame(frame)
      if (followup) cancelAnimationFrame(followup)
      frame = 0
      followup = 0
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
      if (observedScroller) {
        observedScroller.removeEventListener("wheel", stopOnUserInput)
        observedScroller.removeEventListener("touchstart", stopOnUserInput)
        observedScroller.removeEventListener("pointerdown", stopOnUserInput)
      }
    }
    scheduleViewRestore()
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
    preventRepeatedEnter(event)
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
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
      onMouseDown={(event) => event.preventDefault()}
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

  let lastFocusDocument = Boolean(untrack(() => props.focusDocument))
  let lastTargetIdentity = untrack(() => ({
    agentId: props.target.agentId,
    artifactId: props.target.artifactId,
  }))
  let lastResolvedIdentity: { agentId?: string; artifactId?: string } | null =
    untrack(() =>
      props.target.artifact
        ? {
            agentId: props.target.artifact.agentId,
            artifactId: props.target.artifact.id,
          }
        : null
    )
  let lastProjectKey: string | null = untrack(() =>
    props.target.project
      ? `project:${props.target.project.agentId}:${props.target.project.projectDir}`
      : null
  )
  createEffect(
    () =>
      [
        Boolean(props.focusDocument),
        props.target.agentId,
        props.target.artifactId,
        props.target.project?.agentId ?? null,
        props.target.project?.projectDir ?? null,
        artifact()?.agentId ?? null,
        artifact()?.id ?? null,
      ] as const,
    ([
      focusDoc,
      targetAgentId,
      targetArtifactId,
      projectAgentId,
      projectDir,
      resolvedAgentId,
      resolvedArtifactId,
    ]) => {
      lastFocusDocument = focusDoc
      lastTargetIdentity = {
        agentId: targetAgentId,
        artifactId: targetArtifactId,
      }
      lastResolvedIdentity =
        resolvedArtifactId || resolvedAgentId
          ? {
              agentId: resolvedAgentId ?? undefined,
              artifactId: resolvedArtifactId ?? undefined,
            }
          : null
      lastProjectKey =
        projectAgentId && projectDir
          ? `project:${projectAgentId}:${projectDir}`
          : null
    }
  )

  createEffect(fullscreen, (contain) => {
    if (!contain || !rootRef) return
    return containFocusedDocument(
      rootRef,
      documentReturnFocus,
      rootRef.closest<HTMLElement>(".files-surface"),
      { restoreFocusOnClose: !props.focusDocument }
    )
  })

  // Focus follows the mode change so a keyboard user is not stranded on a
  // button that just moved out from under them.
  createEffect(fullscreen, (isFullscreen, previous) => {
    if (previous === undefined) return
    if (isFullscreen) rootRef?.focus({ preventScroll: true })
    else if (fullscreenRef?.isConnected)
      fullscreenRef.focus({ preventScroll: true })
    else rootRef?.focus({ preventScroll: true })
  })

  // A file the person just created opens ready to type in: the cursor goes to
  // the page, or to the first cell of a spreadsheet, once the editor loads.
  createEffect(
    () => (props.target.startTyping ? props.target.artifactId : null),
    (artifactId) => {
      if (!artifactId) return
      return holdFocusWhileDropped(
        () =>
          rootRef?.querySelector<HTMLElement>(
            '.document-editor .ProseMirror[contenteditable="true"], .workbook-grid .is-selected'
          ),
        {
          preventScroll: true,
          windowMs: 15_000,
          waitThroughTyping: true,
          extraDropped: (active) => active === rootRef,
        }
      )
    }
  )

  onSettled(() => {
    if (lastFocusDocument) {
      cancelFilePreviewFocusReturn()
    }
    let mountFocusFrame = 0
    const ensureInitialFocus = () => {
      if (disposed || !rootRef?.isConnected) return
      const active = document.activeElement
      if (
        active instanceof Node &&
        active !== document.body &&
        active !== document.documentElement &&
        rootRef.contains(active)
      )
        return
      if (fullscreen() || isFocusDropped()) {
        rootRef.focus({ preventScroll: true })
      }
    }
    ensureInitialFocus()
    queueMicrotask(ensureInitialFocus)
    if (typeof requestAnimationFrame === "function") {
      mountFocusFrame = requestAnimationFrame(() => {
        mountFocusFrame = 0
        ensureInitialFocus()
      })
    }
    const previewNode = rootRef
    const returnScope =
      previewNode?.closest<HTMLElement>(".files-surface") ??
      previewReturnOrigin?.scope ??
      null
    const isSaveShortcut = (event: KeyboardEvent): boolean =>
      event.key.toLowerCase() === "s" &&
      event.metaKey !== event.ctrlKey &&
      !event.altKey &&
      !event.shiftKey
    // The source, the document editor and spreadsheets handle the shortcut
    // themselves; a preview has no field of its own to hear it.
    const saveFromPreview = (event: KeyboardEvent): void => {
      const target = event.target
      if (
        viewMode() !== "preview" ||
        displayKind() === "markdown" ||
        !canShowSource() ||
        !canEditContent() ||
        layerOwnsKeys(event) ||
        !(target instanceof Node) ||
        (target !== document.body && !rootRef?.contains(target))
      )
        return
      event.preventDefault()
      if (event.repeat || !dirty()) return
      const active = document.activeElement
      const pressed = active instanceof HTMLButtonElement ? active : undefined
      void save().then(() => focusAfterPress(pressed))
    }
    // A dialog, modal lightbox, or share sheet on top owns the keys first.
    const layerOwnsKeys = (event: KeyboardEvent): boolean =>
      shareOpen() ||
      assistantOpen() ||
      discussionKey() !== null ||
      confirmingDelete() ||
      details() !== null ||
      reporting() !== null ||
      leaveOpen() ||
      !!document.querySelector(
        '[data-modal-root]:not([aria-hidden="true"]):not([inert]), [role="dialog"]:not([aria-hidden="true"]):not([inert]), [role="alertdialog"]:not([aria-hidden="true"]):not([inert])'
      ) ||
      (event.target instanceof Element &&
        !!event.target.closest(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-modal-root]'
        ))
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || isComposingKey(event)) return
      if (isSaveShortcut(event)) {
        saveFromPreview(event)
        return
      }
      if (event.key !== "Escape" || layerOwnsKeys(event)) return
      if (actionsOpen()) {
        event.preventDefault()
        event.stopPropagation()
        closeActions(true)
        return
      }
      if (renaming()) {
        event.preventDefault()
        event.stopPropagation()
        returnFocusAfterRename = true
        setRenaming(false)
        return
      }
      if (
        rootRef?.querySelector(
          ".doc-search-panel, .document-workspace.is-outline-narrow.is-outline-open"
        )
      )
        return
      if (props.focusDocument) {
        event.preventDefault()
        event.stopPropagation()
        runAfterSurfaceLeave(props.onBack)
        return
      }
      if (!fullscreen()) return
      event.preventDefault()
      event.stopPropagation()
      setFullscreenPreservingScroll(false)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => {
      if (mountFocusFrame) cancelAnimationFrame(mountFocusFrame)
      window.removeEventListener("keydown", onKeyDown)
      if (!lastFocusDocument) return
      scheduleFilePreviewFocusReturn({
        source: "preview",
        origin: previewReturnOrigin,
        scope: returnScope,
        closingRoot: previewNode ?? rootRef ?? null,
        layoutKeys: [lastProjectKey],
        identities: [
          ...(lastResolvedIdentity ? [lastResolvedIdentity] : []),
          lastTargetIdentity,
        ],
      })
    }
  })

  createEffect(renaming, (isRenaming, previous) => {
    if (previous === undefined) return
    if (isRenaming) {
      renameInputRef?.focus()
      if (renameInputRef) {
        const [start, end] = renameSelection(renameInputRef.value)
        if (typeof renameInputRef.setSelectionRange === "function") {
          renameInputRef.setSelectionRange(start, end)
        } else {
          renameInputRef.select()
        }
      }
      return
    }
    if (!returnFocusAfterRename) return
    returnFocusAfterRename = false
    focusTitleButton()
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
  // No answer came, so the file itself may be fine.
  const readNeedsConnection = () =>
    readQuery.isError && isConnectionError(readQuery.error)
  const online = useOnline()
  /** The read hasn't started: it waits for the browser to be online again. */
  const readWaitsForConnection = () =>
    readQuery.isPending && readQuery.fetchStatus === "paused" && !online()
  const readAgain = async (pressed: HTMLButtonElement): Promise<void> => {
    focusAfterPress(pressed)
    await readQuery.refetch()
    // Opening took the button away; what came instead gets its focus.
    const active = document.activeElement
    if (active === rootRef || active === document.body) focusAfterPress(pressed)
  }
  const sendReadFeedback = () => {
    const failure = readFailure()
    if (failure) sendErrorFeedback(failure, t, "Files")
  }

  let stopFocusHold: (() => void) | undefined
  onCleanup(() => stopFocusHold?.())
  /**
   * For a banner button that its press disables or removes: focus goes back to
   * the button if it is still there to press, or else to the file's text.
   */
  const focusAfterPress = (pressed?: HTMLButtonElement): void => {
    stopFocusHold?.()
    if (disposed) return
    stopFocusHold = holdFocusWhileDropped(
      () => {
        if (pressed?.isConnected && !pressed.disabled) return pressed
        const retry = saveError()
          ? rootRef?.querySelector<HTMLElement>(".preview-save-error button")
          : rootRef?.querySelector<HTMLElement>(".preview-read-again")
        if (retry) return retry
        // On a phone, focus in the text would open the keyboard.
        const text = isDesktop()
          ? rootRef?.querySelector<HTMLElement>(
              ".document-editor .ProseMirror, .preview-canvas > textarea"
            )
          : null
        return text ?? rootRef
      },
      {
        preventScroll: true,
        windowMs: 2000,
        extraDropped: (active) => active === rootRef,
      }
    )
  }

  const isMissingFile = (error: unknown): boolean =>
    hasErrorStatus(error, 404) && getErrorCode(error) === "artifact_not_found"
  const showSaveError = (error: unknown): void => {
    const missing = isMissingFile(error)
    setFileMissing(missing)
    // The server gives the same answer when access to the file was taken away.
    setSaveError(
      missing
        ? t(
            msg(
              "This file was deleted, or you no longer have access to it. Save your text as a new file to keep it."
            )
          )
        : t(msg("The file could not be saved. Your edits are still here."))
    )
  }

  // One write at a time. A second one would carry the same base revision and come back as
  // a conflict with the person's own change.
  let saveInFlight: { key: string; done: Promise<boolean> } | null = null
  const save = async (options?: {
    baseRevision?: number
    allowConflict?: boolean
    content?: string
  }): Promise<boolean> => {
    const running = saveInFlight
    if (running && running.key === draftOwnershipKey()) {
      await running.done
      flush()
      if (draftOwnershipKey() !== running.key) return false
      if (options) return save(options)
      if (saveError() || saveConflict()) return false
      // What was typed meanwhile is not in the write that just ended.
      return dirty() ? save() : true
    }
    const file = artifact()
    const scope = draftScope()
    const baseRevision = options?.baseRevision ?? draftBaseRevision()
    if (
      !file ||
      !scope ||
      !canEditContent() ||
      baseRevision === null ||
      (saveConflict() && !options?.allowConflict)
    )
      return false
    const scopeKey = draftOwnershipKey()
    if (!scopeKey || !stillOwnsDraft(scopeKey)) return false
    const write = {
      agentId: scope.agentId,
      artifactId: scope.artifactId,
      kg: scope.kgID,
      content: options?.content ?? draft(),
      baseRevision,
      silent: true,
    }
    const current = { key: scopeKey, done: Promise.resolve(false) }
    saveInFlight = current
    current.done = writeDraft(scopeKey, write).finally(() => {
      if (saveInFlight === current) saveInFlight = null
    })
    return current.done
  }
  const writeDraft = async (
    scopeKey: string,
    write: Parameters<typeof updateArtifact.mutate>[0]
  ): Promise<boolean> => {
    const { content } = write
    saveNeedsConnection = false
    setSavePending(true)
    setSaveError("")
    // Written along with the start of the request, these would only show at its end.
    flush()
    try {
      const updated = await updateArtifact.mutate(write)
      if (!stillOwnsDraft(scopeKey)) return false

      setDraftSourceContent(content)
      setDraftBaseRevision(updated.revision)
      setSaveConflict(false)
      setRestoredDraft(false)
      setSaved(true)

      return draft() === content
    } catch (error) {
      if (!stillOwnsDraft(scopeKey)) return false
      saveNeedsConnection = isConnectionError(error)
      if (hasErrorStatus(error, 409)) setSaveConflict(true)
      else showSaveError(error)
      return false
    } finally {
      if (stillOwnsDraft(scopeKey)) setSavePending(false)
    }
  }
  // A save that failed for want of a connection is repeated when it returns.
  const saveAgainOnline = async (): Promise<void> => {
    await saveInFlight?.done
    flush()
    if (!disposed && saveError() && saveNeedsConnection) await save()
  }
  createEffect(online, (isOnline, before) => {
    if (isOnline && before === false) void saveAgainOnline()
  })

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
  // The "Edit with Ditto" instruction is a draft like any composer's: it lives
  // in the local draft mirror for this artifact, so leaving for Settings (which
  // unmounts this preview) and coming back keeps what was typed (#1626).
  const assistantDraftScope = (): DraftScope | null => {
    const scope = draftScope()
    return scope
      ? {
          accountVersion: accountScopedStateVersion(),
          uid: scope.uid,
          agentID: `file-assistant:${scope.artifactId}`,
          kgID: scope.kgID,
          localOnly: true,
        }
      : null
  }
  const assistantPromptWriter =
    (scope: DraftScope | null) =>
    (value: string): void => {
      if (scope) {
        if (value) saveDraft(scope, { prompt: value, updatedAt: Date.now() })
        else discardDraft(scope)
      }
      const current = assistantDraftScope()
      const onScreen =
        scope && current
          ? draftStorageKey(scope) === draftStorageKey(current)
          : scope === current
      if (onScreen) setAssistantPromptValue(value)
    }
  const restoreAssistantPrompt = () => {
    if (assistantPrompt()) return
    const scope = assistantDraftScope()
    const saved = scope ? readLocalDraft(scope)?.prompt : undefined
    if (saved) setAssistantPromptValue(saved)
  }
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
    // A scope change only empties the field. The stored draft stays with the
    // artifact it was typed for and comes back when the assistant reopens.
    setAssistantPromptValue("")
  })
  const pageReadOnly = () =>
    !canEditContent() || (sourceOnly() && viewMode() === "preview")
  const editSource = () => {
    setIsEditing(true)
    toggleViewModePreservingScroll()
    // The note that was pressed goes away with the page. Its counterpart in
    // the header stays, and leads back.
    requestAnimationFrame(() =>
      rootRef
        ?.querySelector<HTMLElement>(".preview-source-action")
        ?.focus({ preventScroll: true })
    )
  }
  const openAssistant = () => {
    const bridge = assistantBridge()
    if (!bridge || !canEditContent() || !isEditing()) return
    try {
      setAssistantSelection(bridge.getSnapshot().selection.text)
      restoreAssistantPrompt()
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
  // The artifact's own chat replaces the floating mini chat while it is open.
  createEffect(assistantOpen, (open) => {
    if (open) return yieldFloatingChat()
  })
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
    if (!stillOwnsDraft(scopeKey)) return undefined
    if (!refreshed.isSuccess) {
      // Deleted since the conflict: there is no other version to choose.
      if (isMissingFile(refreshed.error)) {
        setSaveConflict(false)
        showSaveError(refreshed.error)
      }
      return undefined
    }
    const current = refreshed.data
    return current?.artifact.id === artifactId ? current : undefined
  }

  const reloadLatest = async (pressed: HTMLButtonElement): Promise<void> => {
    const key = draftOwnershipKey()
    if (!key || conflictResolutionPending()) return
    const artifactId = props.target.artifactId
    const requestedDraft = draft()
    setConflictResolutionPending(true)
    try {
      const current = await refetchConflictVersion(key, artifactId)
      // Reload replaces the draft as it was at click time, and sets it aside.
      // Typing while the read is pending creates newer work, which stays local.
      if (current && draft() === requestedDraft) {
        setSetAside(
          requestedDraft === current.content
            ? null
            : { content: requestedDraft, isLatest: false }
        )
        replaceDraftWithRemote(current, true)
      }
    } finally {
      if (stillOwnsDraft(key)) {
        setConflictResolutionPending(false)
        focusAfterPress(pressed)
      }
    }
  }

  /** Swaps the text with the one set aside, so neither press loses anything. */
  const swapSetAside = (): void => {
    const other = setAside()
    if (!other || !canEditContent()) return
    setSetAside({ content: draft(), isLatest: !other.isLatest })
    setDraft(other.content)
    setRestoredDraft(false)
    setEditorRestoreToken((token) => token + 1)
  }

  const keepMyEdits = async (pressed: HTMLButtonElement): Promise<void> => {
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
      if (stillOwnsDraft(key)) {
        setConflictResolutionPending(false)
        focusAfterPress(pressed)
      }
    }
  }

  /** The way out when the file is gone: the text becomes a file of its own. */
  const saveAsNewFile = async (): Promise<AgentArtifact | undefined> => {
    const key = draftOwnershipKey()
    const scope = draftScope()
    const file = artifact()
    if (!key || !scope || !file || savePending()) return undefined
    const content = draft()
    setSavePending(true)
    try {
      const created = await createArtifact.mutate({
        agentId: scope.agentId,
        kg: scope.kgID,
        path: file.path,
        title: file.title,
        artifactType: ["html", "csv"].includes(file.artifactType)
          ? file.artifactType
          : "markdown",
        fileType: file.fileType,
        contentType: file.contentType,
        originalFilename: file.originalFilename,
        content,
        keepBoth: true,
        suppressErrorToast: true,
      })
      if (!stillOwnsDraft(key)) return undefined
      // Typed while the file was being created: the new file opens with it.
      if (draft() !== content)
        writeFileDraft(
          { ...scope, agentId: created.agentId, artifactId: created.id },
          {
            content: draft(),
            sourceContent: content,
            baseRevision: created.revision,
          }
        )
      clearFileDraft(scope)
      savedAsNewFile = true
      toast.success(
        t(msg("Saved as a new file: {{name}}"), { name: previewTitle(created) })
      )
      return created
    } catch {
      if (stillOwnsDraft(key))
        setSaveError(
          t(msg("The new file could not be saved. Your edits are still here."))
        )
      return undefined
    } finally {
      if (stillOwnsDraft(key)) setSavePending(false)
    }
  }
  const saveAsNewFileAndOpen = async (): Promise<void> => {
    const created = await saveAsNewFile()
    if (created) viewArtifact(created.id, created.agentId)
    focusAfterPress()
  }

  const saveBeforeLeave = async (): Promise<void> => {
    const key = draftOwnershipKey()
    if (!key || savePending()) return
    if (fileMissing() && saveError()) {
      if (await saveAsNewFile()) finishLeave(true)
      return
    }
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
    saveNeedsConnection = false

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

  const commitRename = (nextName: string): void => {
    const file = artifact()
    setRenaming(false)
    const renamed = file && renamedFile(file, nextName)
    if (!file || !renamed) return
    renameArtifact.mutate({
      agentId: file.agentId,
      artifactId: file.id,
      ...renamed,
      baseRevision: detail()?.revision ?? file.revision,
    })
    track("files", { action: "rename", entry: "v2_preview" })
  }

  const copy = async (value: string, label: string): Promise<void> => {
    if (!value) return
    const copied = await copyTextToClipboard(value)
    toast[copied ? "success" : "error"](
      copied ? `${label} copied` : `Could not copy the ${label.toLowerCase()}`,
      { id: "file-preview-copy" }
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
    if (dirty()) {
      downloadBlob(
        new Blob([draft()], { type: file.contentType || "text/plain" }),
        artifactFileDownloadName(file) || previewDownloadName(file)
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
      fields.push({ label: "Size", value: formatFileSize(file.sizeBytes) })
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

  const canReport = () => {
    const file = artifact()
    return !!file && isGeneratedImageArtifact(file)
  }
  const openReport = (): void => {
    const file = artifact()
    // Detached, so a refetch or a new target can't redirect an open report.
    if (file) setReporting({ ...snapshot(file), kg: activeKgID() })
  }

  const canRemove = () => {
    const file = artifact()
    const kg = activeKgID()
    if (!file || kg === undefined || (file.kgId ?? "") !== kg) return false
    return editable() || canDeleteFile(file, activeGraph())
  }

  const remove = async (): Promise<void> => {
    setDeleteError("")
    const file = artifact()
    if (!file) return
    const scope = draftScope()
    if (!scope) return
    const key = draftOwnershipKey()
    if (!key) return
    const kg = activeKgID()
    const uid = authUser()?.uid
    if (
      !canRemove() ||
      kg === undefined ||
      (file.kgId ?? "") !== kg ||
      (kg && (!uid || !activeGraph().canWrite || !file.revision))
    ) {
      reportDeleteError(
        t(
          msg(
            "Check your Space access and reopen this file before deleting it."
          )
        )
      )
      return
    }
    try {
      await deleteArtifact.mutate({
        agentId: file.agentId,
        artifactId: file.id,
        ...(kg && uid
          ? { kg, retention: { uid, revision: file.revision } }
          : {}),
      })
    } catch {
      // The mutation reports failure and rolls back. Keep the draft intact.
      return
    }
    clearFileDraft(scope)
    if (!stillOwnsDraft(key)) return

    setDraft(draftSourceContent())
    setConfirmingDelete(false)

    props.onBack()
  }

  // A workbook brings its own header, which covers this one. It shows the
  // title, the actions button and the menu below in that header instead, and
  // only one copy of them exists at a time. Its menu leaves out what acts on
  // the stored text behind the cells (source, copy contents, download).
  const fileTitle = () => (
    <Show
      when={renaming()}
      fallback={
        <button
          ref={(element) => {
            titleButtonRef = element
          }}
          type="button"
          class="preview-title"
          disabled={!canRename()}
          title={artifact()?.path || title()}
          aria-label={canRename() ? `Rename ${title()}` : `File: ${title()}`}
          onClick={() => {
            if (canRename()) setRenaming(true)
          }}
        >
          <span class="preview-title-text">{title()}</span>
          <Show when={canRename()}>
            <Pencil class="preview-title-pencil" size={16} aria-hidden="true" />
          </Show>
        </button>
      }
    >
      <input
        ref={(element) => {
          renameInputRef = element
        }}
        class="preview-rename"
        value={renameValue(artifact())}
        aria-label={t(msg("File name"))}
        onKeyDown={(event) => {
          if (isComposingKey(event)) return
          if (event.key === "Enter") {
            event.preventDefault()
            returnFocusAfterRename = true
            commitRename(event.currentTarget.value)
          }
          if (event.key === "Escape") {
            event.preventDefault()
            event.stopPropagation()
            returnFocusAfterRename = true
            setRenaming(false)
          }
        }}
        onBlur={(event) => {
          if (renaming()) commitRename(event.currentTarget.value)
        }}
      />
    </Show>
  )

  const fileActionsButton = () => (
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
        actionsPointerWasOpen = event.button === 0 ? actionsOpen() : undefined
      }}
      onPointerCancel={() => {
        actionsPointerWasOpen = undefined
      }}
      onMouseDown={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        actionsPointerWasOpen = undefined
        preventRepeatedEnter(event)
        if (actionsOpen() && event.key === "Escape") {
          event.preventDefault()
          event.stopPropagation()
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
  )

  const fileActionsMenu = () => (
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
          <Show when={!workbookHeader() && discussionScope()}>
            <DrawerAction
              icon={<MessagesSquare size={16} aria-hidden="true" />}
              label={t(msg("Discuss and ask Ditto"))}
              onSelect={openDiscussion}
            />
          </Show>
          <Show
            when={
              !workbookHeader() &&
              displayKind() === "markdown" &&
              canEditContent() &&
              isEditing() &&
              !pageReadOnly() &&
              viewMode() === "preview"
            }
          >
            <DrawerAction
              icon={<WandSparkles size={16} aria-hidden="true" />}
              label={t(msg("Edit with Ditto"))}
              disabled={!assistantBridge()}
              onSelect={openAssistant}
            />
          </Show>
          <Show
            when={
              !workbookHeader() &&
              displayKind() === "markdown" &&
              canShowSource()
            }
          >
            <DrawerAction
              icon="code-mode"
              label={
                viewMode() === "source"
                  ? t(msg("Show visual editor"))
                  : t(msg("Show file source"))
              }
              onSelect={toggleViewModePreservingScroll}
            />
          </Show>
          <Show when={!workbookHeader() && canFullscreen()}>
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
          <Show when={props.onOpenInLibrary}>
            {(openInLibrary) => (
              <DrawerAction
                icon={<FolderOpen size={16} aria-hidden="true" />}
                label={t(msg("Open in Library"))}
                onSelect={() => openInLibrary()()}
              />
            )}
          </Show>
          <Show when={!workbookHeader()}>
            <DrawerAction
              icon="share"
              label="Share"
              onSelect={() => openShare()}
            />
          </Show>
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
          <Show when={canRename()}>
            <DrawerAction
              icon="edit"
              label="Rename"
              onSelect={() => setRenaming(true)}
            />
          </Show>
          <Show when={canMove()}>
            <DrawerAction
              icon="folder"
              label={t(msg("Move to folder…"))}
              onSelect={() => setMovingId(artifact()?.id ?? "")}
            />
          </Show>
        </div>
        <div class="preview-drawer-group" role="none">
          <Show when={!workbookHeader() && canCopyContent()}>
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
          <Show when={!workbookHeader() && shareURL()}>
            {(url) => (
              <DrawerAction
                icon="link"
                label="Copy share link"
                onSelect={() => void copy(url(), "Share link")}
              />
            )}
          </Show>
          <Show
            when={
              !workbookHeader() &&
              (displayKind() !== "audio" || canDownloadAudio())
            }
          >
            <DrawerAction
              icon={<Download size={16} aria-hidden="true" />}
              label="Download"
              disabled={fileDownload.downloading(artifact()?.id ?? "")}
              onSelect={() => void download()}
            />
          </Show>
          <Show
            when={
              !workbookHeader() &&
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
          <Show when={canReport()}>
            <DrawerAction
              icon={<Flag size={16} aria-hidden="true" />}
              label={t(msg("Report image"))}
              onSelect={openReport}
            />
          </Show>
        </div>
        <Show when={canRemove()}>
          <div class="preview-drawer-group" role="none">
            <DrawerAction
              icon="trash"
              label="Delete"
              danger
              onSelect={() => {
                setDeleteError("")
                setConfirmingDelete(true)
              }}
            />
          </div>
        </Show>
      </div>
    </Show>
  )

  const WorkbookFileActions = () => {
    onSettled(() => {
      setWorkbookHeader(true)
      return () => {
        if (!disposed) setWorkbookHeader(false)
      }
    })
    return <>{fileActionsButton()}</>
  }
  const workbookHeaderSlots = {
    fileTitle,
    fileActions: () => <WorkbookFileActions />,
    fileMenu: () => <Show when={workbookHeader()}>{fileActionsMenu()}</Show>,
  }

  return (
    <div
      class={[
        "file-preview",
        {
          "is-fullscreen": fullscreen(),
          "is-document": displayKind() === "markdown",
          "has-workbook":
            isWorkbook() ||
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
          <Show
            when={props.dismissStyle === "close"}
            fallback={<ArrowLeft size={20} aria-hidden="true" />}
          >
            <X size={20} aria-hidden="true" />
          </Show>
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
          <Show when={!workbookHeader()}>{fileTitle()}</Show>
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
            <Show when={(isEditing() || pageReadOnly()) && status()}>
              {(label) => (
                <span
                  class="preview-status is-edit-status"
                  data-dirty={
                    dirty() || savePending() || !!saveError()
                      ? "true"
                      : undefined
                  }
                  role="status"
                  aria-live="polite"
                  title={label()}
                >
                  {label()}
                </span>
              )}
            </Show>
          </Show>
          <Show when={displayKind() === "markdown" && !pageReadOnly()}>
            <button
              type="button"
              class="preview-edit-mode"
              aria-label={
                isEditing()
                  ? t(msg("Switch to reading mode"))
                  : t(msg("Switch to editing mode"))
              }
              aria-pressed={isEditing() ? "true" : "false"}
              onKeyDown={preventRepeatedEnter}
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
          <Show when={displayKind() === "markdown" && pageReadOnly()}>
            <span
              class="preview-edit-mode is-readonly"
              title={t(msg("Read-only"))}
            >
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
              !pageReadOnly() &&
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
                  "preview-document-secondary":
                    displayKind() === "markdown" && !sourceOnly(),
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
              onKeyDown={preventRepeatedEnter}
              onClick={toggleViewModePreservingScroll}
            >
              <BrandIcon name="code-mode" />
            </button>
          </Show>
          <Show
            when={
              editable() &&
              canShowSource() &&
              (displayKind() === "markdown"
                ? dirty() && !savePending() && !saveError()
                : viewMode() === "source" || dirty())
            }
          >
            <button
              type="button"
              class="preview-save"
              disabled={
                savePending() || saveConflict() || !canEditContent() || !dirty()
              }
              onClick={(event) => {
                const pressed = event.currentTarget
                const saving = save()
                // Outside the source, Save goes away once the file is saved.
                if (displayKind() !== "markdown" && viewMode() === "preview")
                  void saving.then(() => focusAfterPress(pressed))
                else restoreDialogFocus()
              }}
            >
              Save
            </button>
          </Show>
          {props.projectActions}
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
            <Show when={discussionScope()}>
              <button
                type="button"
                class="preview-ribbon-action preview-secondary"
                aria-haspopup="dialog"
                onClick={openDiscussion}
              >
                <MessagesSquare size={16} aria-hidden="true" />
                <span>
                  <T>Discuss</T>
                </span>
              </button>
            </Show>
            <Show when={canManageArtifactDomains()}>
              <button
                type="button"
                class="preview-ribbon-action preview-secondary"
                data-testid="artifact-domains-button"
                aria-haspopup="dialog"
                aria-expanded={
                  activeDomainsTarget() !== null ? "true" : "false"
                }
                onClick={() => {
                  setActionsOpen(false)
                  setShareOpen(false)
                  setDomainsOpen(true)
                }}
              >
                <Globe class="h-3.5 w-3.5" />
                <span>
                  <T>Domains</T>
                </span>
              </button>
            </Show>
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
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && event.repeat)
                      event.preventDefault()
                  }}
                  onClick={() => void download()}
                  disabled={fileDownload.downloading(artifact()?.id ?? "")}
                >
                  <Download size={18} aria-hidden="true" />
                  <span>
                    <T>Download</T>
                  </span>
                </button>
              </Show>
            </Show>
          </div>
          <Show when={canFullscreen()}>
            <button
              type="button"
              class="preview-action preview-fullscreen-toggle"
              ref={(element) => {
                fullscreenRef = element
              }}
              aria-pressed={fullscreen() ? "true" : "false"}
              aria-label={
                fullscreen()
                  ? t(msg("Exit full screen"))
                  : t(msg("View full screen"))
              }
              title={
                fullscreen()
                  ? t(msg("Exit full screen"))
                  : t(msg("View full screen"))
              }
              onKeyDown={preventRepeatedEnter}
              onClick={toggleFullscreen}
            >
              <BrandIcon name={fullscreen() ? "collapse" : "expand"} />
            </button>
          </Show>
          <Show when={!workbookHeader()}>{fileActionsButton()}</Show>
          <Show when={displayKind() === "markdown"}>
            <span
              class="document-header-control"
              ref={setDocumentOutlineHost}
            />
          </Show>
        </div>
      </header>
      <Show when={!workbookHeader()}>{fileActionsMenu()}</Show>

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
        <div class="preview-conflict preview-save-error" role="alert">
          <span>{saveError()}</span>
          <Show
            when={fileMissing()}
            fallback={
              <Button
                variant="outline"
                disabled={savePending()}
                onClick={() => void save().then(() => focusAfterPress())}
              >
                {t(msg("Retry save"))}
              </Button>
            }
          >
            <Button
              variant="outline"
              disabled={savePending()}
              onClick={() => void saveAsNewFileAndOpen()}
            >
              {t(msg("Save as a new file"))}
            </Button>
          </Show>
        </div>
      </Show>
      <Show when={!saveConflict() && !saveError() && setAside()}>
        {(other) => (
          <div class="preview-conflict" role="status">
            <span>
              {other().isLatest
                ? t(
                    msg(
                      "Your edits are back. The version they replaced is kept here until you leave this file."
                    )
                  )
                : t(
                    msg(
                      "Latest version loaded. Your edits are kept here until you leave this file."
                    )
                  )}
            </span>
            <div class="preview-conflict-actions">
              <button type="button" onClick={swapSetAside}>
                {other().isLatest
                  ? t(msg("Switch back"))
                  : t(msg("Restore my edits"))}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSetAside(null)
                  focusAfterPress()
                }}
              >
                {t(msg("Dismiss"))}
              </button>
            </div>
          </div>
        )}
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
                {fileMissing() && saveError()
                  ? t(
                      msg(
                        "Discard removes your unsaved edits from this device."
                      )
                    )
                  : t(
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
                {savePending()
                  ? t(msg("Saving…"))
                  : fileMissing() && saveError()
                    ? t(msg("Save as a new file"))
                    : t(msg("Save and leave"))}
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
              onClick={(event) => void reloadLatest(event.currentTarget)}
            >
              <T>Load latest</T>
            </button>
            <button
              type="button"
              disabled={updateArtifact.isPending || conflictResolutionPending()}
              onClick={(event) => void keepMyEdits(event.currentTarget)}
            >
              <T>Keep my edits</T>
            </button>
          </div>
        </div>
      </Show>

      <Show when={liveAppURL()}>
        {(url) => <LiveAppBar serviceUrl={url()} />}
      </Show>

      <div class="preview-canvas">
        <Switch>
          <Match when={readWaitsForConnection()}>
            <div class="directory-state" role="status">
              <T>
                You're offline. This file opens when your connection is back.
              </T>
            </div>
          </Match>
          <Match when={readQuery.isPending}>
            <div class="directory-state" role="status">
              Opening file…
            </div>
          </Match>
          <Match when={readNeedsConnection() && !detail()}>
            <div class="directory-state is-error" role="alert">
              <p>
                <T>
                  Couldn't open this file. Check your connection and try again.
                </T>
              </p>
              <button
                type="button"
                class="directory-primary-action preview-read-again"
                onClick={(event) => void readAgain(event.currentTarget)}
              >
                <T>Try again</T>
              </button>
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
                  if (!event.repeat && dirty() && canEditContent()) void save()
                }
              }}
              readonly={
                !canEditContent() ||
                (displayKind() === "markdown" && !isEditing())
              }
              aria-label={`${canEditContent() && isEditing() ? "Edit" : "Read"} ${title()}`}
            />
          </Match>
          <Match when={isWorkbook()}>
            <Loading fallback={<WorkbookLoading />}>
              <WorkbookEditor
                initialContent={workbookContent()}
                artifactId={artifact()?.id}
                artifactAgentId={artifact()?.agentId}
                artifactRevision={artifact()?.revision}
                canSave={canEditContent()}
                initialURL={
                  workbookSourceURL(workbookContent(), artifact()?.metadata) ||
                  undefined
                }
                initialFilename={String(
                  artifact()?.title ||
                    artifact()?.metadata?.workbookFilename ||
                    "Untitled.xlsx"
                )}
                onBack={props.onBack}
                renamingFile={renaming()}
                {...workbookHeaderSlots}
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
                  onSourceOnlyChange={setSourceOnly}
                  onEditSource={canEditContent() ? editSource : undefined}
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
                plainText={isPlainText()}
                docxEnabled={docxEnabled()}
                kg={activeKgID()}
                kgReady={activeKgID() !== undefined}
                canDownloadAudio={canDownloadAudio()}
                canManageSpaceIngest={activeGraph().canAdminister === true}
                onAudioCanDownloadChange={setServerAudioCanDownload}
                downloadingAudio={fileDownload.downloading(file().id)}
                onDownloadAudio={() => void download()}
                linkRefreshEnabled={linkRefreshEnabled()}
                loadPdfFallback={loadPdfFallback()}
                downloading={fileDownload.downloading(file().id)}
                onDownload={() => void download()}
                onBack={props.onBack}
                workbookHeader={workbookHeaderSlots}
                renamingFile={renaming()}
                onOpenImage={(src) =>
                  handleImageClick(src, {
                    contentType: file().contentType,
                    filename: previewTitle(file()),
                    artifact: { ...file(), kg: activeKgID() },
                  })
                }
              />
            )}
          </Match>
        </Switch>
      </div>

      <Show when={discussionKey() && discussionKey() === discussionScope()}>
        <Loading>
          <FileDiscussion
            file={detail()!.artifact}
            spaceName={activeGraph().label}
            canWrite={!!writableActiveGraphTarget(activeGraph())}
            onClose={() => {
              setDiscussionKey(null)
              restoreDialogFocus()
            }}
          />
        </Loading>
      </Show>
      <Show when={assistantOpen()}>
        {(_open) => {
          // Bound to the file this sheet opened for: a send that fails after
          // the person moved to another file puts its text back here, not
          // under the file now on screen.
          const scope = untrack(assistantDraftScope)
          const openedFor = untrack(assistantScopeKey)
          const writeInstruction = assistantPromptWriter(scope)
          return (
            <DocumentAssistantSheet
              title={title()}
              instruction={assistantPrompt()}
              onInstructionChange={writeInstruction}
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
              onReturnInstruction={(instruction) => {
                const here = assistantScopeKey() === openedFor
                const words = here
                  ? assistantPrompt()
                  : ((scope && readLocalDraft(scope)?.prompt) ?? "")
                if (!words.trim()) writeInstruction(instruction)
                else if (here)
                  documentAssistant.keepFailedInstruction(instruction.trim())
                // The failed requests on screen are the open file's. For another
                // file there is only its box, so it gets both.
                else writeInstruction(`${words}\n\n${instruction}`)
              }}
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
          )
        }}
      </Show>

      <Show when={shareOpen() && artifact()}>
        {(file) => (
          <FileShare
            artifact={file()}
            anchor={shareAnchor}
            triggerRef={() => shareTrigger}
            onUpdateAnchor={() => setShareAnchor(resolveShareAnchor())}
            onClose={() => {
              setShareOpen(false)
              const anchor = shareAnchor()
              if (anchor?.isConnected) anchor.focus({ preventScroll: true })
              else restoreDialogFocus()
            }}
          />
        )}
      </Show>

      <Show when={activeDomainsTarget()}>
        {(target) => (
          <Loading>
            <AppDomainsDialog
              open={activeDomainsTarget() !== null}
              target={target()}
              projectName={title()}
              onClose={() => {
                setDomainsOpen(false)
                restoreDialogFocus()
              }}
            />
          </Loading>
        )}
      </Show>

      <ArtifactDetailsDialog
        data={details()}
        onClose={() => {
          setDetails(null)
          restoreDialogFocus()
        }}
      />

      <Show when={reporting()}>
        {(image) => (
          <GeneratedImageReportDialog
            image={image()}
            onClose={() => {
              setReporting(null)
              restoreDialogFocus()
            }}
            returnFocus={() => actionsTrigger}
          />
        )}
      </Show>

      <Show when={canMove() && movingId() === artifact()?.id && artifact()}>
        {(file) => (
          <Loading>
            <SpaceFileDialog
              file={file()}
              action="move"
              folders={props.folders?.()}
              trigger={() => actionsTrigger}
              onClose={() => setMovingId("")}
            />
          </Loading>
        )}
      </Show>

      <Show when={confirmingDelete() && canRemove()}>
        <FileDeleteDialog
          name={title()}
          inSpace={!!activeKgID()}
          pending={deleteArtifact.isPending}
          error={deleteError()}
          onConfirm={() => void remove()}
          onClose={() => {
            setConfirmingDelete(false)
            restoreDialogFocus()
          }}
        />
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
  plainText: boolean
  docxEnabled: boolean
  kg?: string
  kgReady?: boolean
  canDownloadAudio?: boolean
  canManageSpaceIngest?: boolean
  onAudioCanDownloadChange?: (canDownload: boolean | null) => void
  downloadingAudio?: boolean
  onDownloadAudio?: () => void
  linkRefreshEnabled?: boolean
  loadPdfFallback?: (signal: AbortSignal) => Promise<Blob>
  downloading?: boolean
  onDownload?: () => void
  onBack?: () => void
  workbookHeader?: Pick<
    ComponentProps<typeof WorkbookEditor>,
    "fileTitle" | "fileActions" | "fileMenu"
  >
  renamingFile?: boolean
  onOpenImage: (src: string) => void
}) {
  const androidRenderingStability = useAndroidRenderingStability()
  const openURL = () => artifactOpenURL(props.artifact, props.attachment)
  const pdfOpenURL = () =>
    artifactOpenURL(props.artifact, props.attachment, {
      preferSigned: props.linkRefreshEnabled,
    })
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
  // Only when the live frame is what renders: stored HTML and other kinds
  // never load it, and resolving can open a Space session (DITTO-818).
  const liveSrc = useDeployedAppSrc(() =>
    props.displayKind === "html" && !storedHtml() ? serviceURL() : ""
  )
  const csvRows = createMemo(() =>
    props.displayKind === "csv"
      ? parseCsv(
          props.content,
          isTsvArtifact(props.artifact) ? "\t" : undefined
        )
      : []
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
          <Show when={openURL()}>
            {(url) => (
              <a href={url()} target="_blank" rel="noreferrer">
                Open file
              </a>
            )}
          </Show>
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
              props.artifact.title || props.artifact.originalFilename
            }
            renamingFile={props.renamingFile}
            {...props.workbookHeader}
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
          srcdoc={htmlFrameDocument(storedHtml())}
        />
      </Match>
      {/* Pending until resolved: loading the stored URL first would flash the
          platform's refusal page for a Space-only app. */}
      <Match when={liveSrc() === undefined}>
        <div class="directory-state" role="status">
          <T>Opening the live app…</T>
        </div>
      </Match>
      <Match when={liveSrc() === null}>
        <div class="binary-file">
          <strong>
            <T>This app is private to its Space.</T>
          </strong>
        </div>
      </Match>
      <Match
        when={
          props.displayKind === "html" &&
          !storedHtml() &&
          (liveSrc() || openURL())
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
        <Show
          when={androidRenderingStability()}
          fallback={
            /* Click-to-zoom matches the legacy viewer: the image lightbox owns
                zoom, pan and pinch, which no inline preview provides. */
            <div class="media-preview">
              <button
                type="button"
                aria-label="Open image viewer"
                onClick={() => props.onOpenImage(openURL())}
              >
                <img
                  src={openURL()}
                  alt={props.artifact.title || "File preview"}
                />
              </button>
            </div>
          }
        >
          <RecoverableArtifactImagePreview
            artifact={props.artifact}
            attachment={props.attachment}
            kg={props.kg}
            onOpenImage={props.onOpenImage}
          />
        </Show>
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
        <div class="flex w-full flex-col items-center">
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
          <SpaceAudioIngestBar
            artifactId={props.artifact.id}
            kg={props.kg}
            title={
              props.artifact.title ||
              props.artifact.originalFilename ||
              props.artifact.path
            }
            canManage={props.canManageSpaceIngest === true}
          />
        </div>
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
          <Show when={openURL()}>
            {(url) => (
              <a href={url()} target="_blank" rel="noreferrer">
                Open file
              </a>
            )}
          </Show>
        </div>
      </Match>
      <Match
        when={
          props.displayKind === "pdf" &&
          (!!pdfOpenURL() ||
            (props.linkRefreshEnabled && !!props.loadPdfFallback))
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
          <Show
            when={`${props.artifact.agentId || "main"}:${props.artifact.id}:${props.kg ?? ""}`}
            keyed
          >
            {(previewKey) => (
              <PdfPreview
                sourceKey={previewKey}
                url={pdfOpenURL()}
                filename={props.artifact.title || props.artifact.path}
                loadFallback={props.loadPdfFallback}
                downloading={props.downloading}
                onDownload={props.onDownload}
                preferDownloadRecovery={props.linkRefreshEnabled}
                class="pdf-preview"
              />
            )}
          </Show>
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
  const currentVisibility = createMemo<
    "private" | "unlisted" | ShareVisibility
  >(() => {
    if (!share()?.published) return "private"
    const vis = share()?.visibility
    if (
      vis === "friends" ||
      vis === "shared" ||
      vis === "public" ||
      vis === "unlisted"
    )
      return vis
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
      id: "private" | "unlisted" | ShareVisibility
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
    if (currentVisibility() === "unlisted") {
      options.push({
        id: "unlisted",
        label: t(msg("Unlisted")),
        detail: t(msg("Anyone with the link can view the approved copy")),
      })
    }
    options.push({
      id: "public",
      label: t(msg("Public")),
      detail:
        currentVisibility() === "unlisted"
          ? t(msg("List this file on your public profile"))
          : t(msg("Anyone with the link")),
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

  let contentRef: HTMLElement | undefined
  onSettled(() => {
    let focusFrame = 0
    const focusPopover = () => {
      const container = contentRef?.isConnected
        ? contentRef
        : document.querySelector<HTMLElement>(".share-popover")
      if (!container) return
      if (
        document.activeElement instanceof Node &&
        container.contains(document.activeElement)
      )
        return
      const target =
        container.querySelector<HTMLElement>(
          "button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex='-1'])"
        ) ?? container
      target.focus({ preventScroll: true })
    }
    queueMicrotask(focusPopover)
    if (typeof requestAnimationFrame === "function") {
      focusFrame = requestAnimationFrame(() => {
        focusFrame = 0
        focusPopover()
      })
    }
    // Capture Escape and Tab while Share is open so one Escape never dismisses
    // Share plus the enclosing fullscreen/viewer, and Tab cycles cleanly inside
    // the popover instead of escaping to document.body and closing the pane.
    const onKeyDownCapture = (event: KeyboardEvent) => {
      if (event.isComposing) return
      if (event.key === "Escape") {
        event.preventDefault()
        event.stopPropagation()
        props.onClose()
        return
      }
      if (event.key !== "Tab") return
      const container = contentRef?.isConnected
        ? contentRef
        : document.querySelector<HTMLElement>(".share-popover")
      if (!container) return
      const focusables = Array.from(
        container.querySelectorAll<HTMLElement>(
          "button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])"
        )
      )
      if (!focusables.length) return
      const currentIndex = focusables.indexOf(
        document.activeElement as HTMLElement
      )
      if (event.shiftKey) {
        if (currentIndex <= 0) {
          event.preventDefault()
          focusables[focusables.length - 1]!.focus({ preventScroll: true })
        }
      } else if (currentIndex === -1 || currentIndex >= focusables.length - 1) {
        event.preventDefault()
        focusables[0]!.focus({ preventScroll: true })
      }
    }
    window.addEventListener("keydown", onKeyDownCapture, true)
    return () => {
      if (focusFrame) cancelAnimationFrame(focusFrame)
      window.removeEventListener("keydown", onKeyDownCapture, true)
    }
  })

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
          ref={(element: HTMLElement) => {
            contentRef = element
          }}
          class="share-popover floating-menu portal-scope"
          aria-label={popoverLabel()}
          onEscapeKeyDown={(event) => {
            // Consume Escape so the enclosing chat artifact drawer does not
            // also dismiss on the same keystroke after the popover unmounts.
            event.preventDefault()
            event.stopPropagation()
            props.onClose()
          }}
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
                <Show when={currentVisibility() === "unlisted"}>
                  <p class="mb-2 px-2 text-sm">
                    <T>Choose Private to turn off the link.</T>
                  </p>
                </Show>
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
                          disabled={
                            option.id === "unlisted" ||
                            shareQuery.isPending ||
                            busy()
                          }
                          onClick={() => {
                            if (option.id !== "unlisted")
                              void setVisibility(option.id)
                          }}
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
