import { onAccountStorageForgotten } from "@/lib/accountStorage"
import { removesListItem } from "@/lib/doubleClick"
import { isMainAgentID, mainAgentVisibleName } from "@/lib/mainAgentIdentity"
import { queryData } from "@/lib/queryData"
import { EditorState } from "@codemirror/state"
import { EditorView, keymap } from "@codemirror/view"
import type { User } from "firebase/auth"
import { html } from "@codemirror/lang-html"
import { basicSetup } from "codemirror"
import {
  AlertCircle,
  ArrowLeft,
  AudioLines,
  BookmarkCheck,
  Bot,
  Briefcase,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  File,
  FileImage,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  Github,
  Globe,
  Info,
  Link2,
  ListFilter,
  Loader2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Paperclip,
  PencilLine,
  Plus,
  Redo2,
  RefreshCw,
  Search,
  SendHorizonal,
  SplitSquareHorizontal,
  Trash2,
  Undo2,
  UploadCloud,
  Volume2,
  Wand2,
  X,
} from "lucide-solid"
import {
  type Accessor,
  type Component,
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  Match,
  onCleanup,
  onSettled,
  Show,
  snapshot,
  Switch,
  untrack,
} from "solid-js"
import { Dynamic } from "@solidjs/web"
import { forgetStoredWorkbook } from "@/components/workbook/workbookDrafts"
import { forgetRecentFile } from "@/lib/recentFiles"
import { toast, type ToastId } from "@/lib/toast"
import {
  getNotificationScopeRevision,
  onNotificationScopeReset,
} from "@/components/notifications/notificationList"
import {
  type AgentArtifact,
  type AgentArtifactAttachment,
  type AgentArtifactListResult,
  type AgentArtifactReadResult,
  AgentArtifactSchema,
  deleteAgentArtifact,
  deleteAgentProject,
  fetchAgentArtifactContent,
  listAgentArtifactsPage,
  readAgentArtifact,
} from "@/api/agentArtifacts"
import { FLAG_ARTIFACT_LINK_REFRESH, FLAG_DOCX_ARTIFACTS } from "@/api/features"
import type {
  HippiusStorageBucket,
  HippiusStorageObject,
  HippiusStorageObjectList,
  HippiusStorageObjectRead,
} from "@/api/hippiusStorage"
import {
  type AgentJobEvent,
  approveAgentJob,
  createDocxEditProposal,
  deleteAgentApp,
  deleteAgentSnapshot,
  redeployAgentApp,
} from "@/api/agentJobs"
import type { ContentV2 } from "@/api/getMemories"
import { fetchMemoryBySourcePairID } from "@/api/getSingleMemory"
import {
  type ArtifactPresentedEventData,
  prompt,
  type PromptV2Content,
  type ToolCallInfo,
} from "@/api/LLM"
import MessagePartsRenderer from "@/components/chat-message/MessagePartsRenderer"
import { uploadFile, uploadImage } from "@/api/userContent"
import type {
  AgentArtifactShareState,
  ShareVisibility,
} from "@/api/artifactShares"
import ShareVisibilityControl from "@/components/artifacts/ShareVisibilityControl"
import { DittoHandleForm } from "@/components/DittoHandleForm"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import Modal from "@/components/modals/Modal"
import PdfPreview from "@/components/PdfPreview"
import DocxArtifactViewer from "@/components/DocxArtifactViewer"
import { JobTranscript } from "@/components/agent-tasks/JobTranscript"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { RowActionsMenu } from "@/components/artifacts/RowActionsMenu"
import {
  type ArtifactDetailsData,
  ArtifactDetailsDialog,
} from "@/components/artifacts/ArtifactDetailsDialog"
import ArtifactAudioPlayer from "@/components/artifacts/ArtifactAudioPlayer"
import {
  isAudioUploadFile,
  MAX_AUDIO_ARTIFACT_UPLOAD_BYTES,
  parseSpaceAppIdFromKg,
} from "@/api/spaceMediaIngest"
import { SpaceAudioIngestBar } from "@/components/artifacts/SpaceAudioIngestBar"
import {
  artifactImageLinksFromMarkdown,
  type ArtifactImageURLLoader,
  type ArtifactImageURLResolver,
  isValidArtifactID,
  MarkdownWysiwygEditor,
  parseMarkdownImageLine,
  rewriteArtifactImageMarkdown,
  uniqueStrings,
} from "@/components/artifacts/MarkdownWysiwygEditor"
import { SmartNameArtifactButton } from "@/components/artifacts/SmartNameArtifactButton"
import { RenameArtifactDialog } from "@/components/artifacts/RenameArtifactDialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { DITTO_AVATAR } from "@/constants"
import { msg, Plural, T, useT, Var } from "@/i18n"
import {
  type AgentArtifactListFilters,
  ALL_AGENT_ARTIFACTS_ID,
  useAgentArtifactRead,
  useAgentArtifactShare,
  useAgentArtifactsInfinite,
  useAgentProjects,
  useCreateAgentArtifact,
  useDeleteAgentArtifact,
  usePublishAgentArtifactShare,
  useRenameAgentArtifact,
  useUnpublishAgentArtifactShare,
  useUpdateAgentArtifactContent,
  useUploadSpaceAudioArtifact,
} from "@/hooks/useAgentArtifacts"
import {
  useAdoptHippiusStorageObject,
  useDeleteHippiusStorageObject,
  useHippiusStorage,
  useHippiusStorageObjects,
  useReadHippiusStorageObject,
} from "@/hooks/useHippiusStorage"
import {
  clearArtifactViewerRequest,
  requestArtifactWorkspaceMode,
  requestedEditWithDitto,
  selectedArtifactViewerAgentId,
  selectedArtifactViewerId,
  selectedArtifactWorkspaceMode,
  setRequestedEditWithDitto,
} from "@/hooks/useArtifactViewer"
import {
  type ActiveGraphState,
  type ActiveGraphTarget,
  activeGraphTargetMatches,
  useActiveGraphKgID,
  useActiveGraphState,
  writableActiveGraphTarget,
} from "@/hooks/useActiveGraph"
import {
  activeShareOwnerHandle,
  requiresPersonalShareHandle,
} from "@/components/artifacts/artifactShareScope"
import {
  ARTIFACT_MOVE_MIME,
  artifactMoveDestinationPath,
  type ArtifactMovePayload,
  artifactPathAfterFolderMove,
  decodeArtifactMovePayload,
  encodeArtifactMovePayload,
  invalidFolderMoveReason,
} from "@/lib/artifactMove"

export function artifactProjectActionAvailability(
  graph: Pick<ActiveGraphState, "ready" | "canWrite">
) {
  const enabled = graph.ready && graph.canWrite
  return {
    newDocument: enabled,
    rename: enabled,
    delete: enabled,
    publish: enabled,
    takeOffline: enabled,
    localEditor: enabled,
    fileAssistant: enabled,
  }
}

export function artifactRenameControlVisible(
  actions: ReturnType<typeof artifactProjectActionAvailability>
) {
  return actions.rename
}

export function artifactAssistantComposerDisabled(
  actions: ReturnType<typeof artifactProjectActionAvailability>,
  busy: boolean
) {
  return !actions.fileAssistant || busy
}

export function resolvedArtifactReadKG(kgID: string | undefined): string {
  if (kgID === undefined) {
    throw new Error(
      "Wait for the active workspace to load before opening files."
    )
  }
  return kgID
}

export function selectedDocxTaskID(
  selectedArtifactID: string | null,
  artifact: AgentArtifact | null
): string | undefined {
  if (
    !selectedArtifactID ||
    !artifact ||
    artifact.id !== selectedArtifactID ||
    !isDocxArtifact(artifact)
  ) {
    return undefined
  }
  return artifact.jobID?.trim() || undefined
}
import { useAuth } from "@/hooks/useAuth"
import {
  invalidateAgentJobScope,
  useAgentJobDetail,
  useAgentJobEvents,
} from "@/hooks/useAgentJobs"
import { useFeature } from "@/hooks/useFeatures"
import { APP_CUSTOM_DOMAINS_FLAG, type AppDomainTarget } from "@/api/appDomains"
import AppDomainsDialog from "@/components/AppDomainsDialog"
import { useSelectedKgWritable } from "@/hooks/useAccessibleKnowledgeGraphs"
import { setFilesSurfaceSelection } from "@/hooks/useFilesSurfaceSelection"
import { useImageViewerHandler } from "@/hooks/useImageViewerHandler"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { ModalId, useModal } from "@/hooks/useModal"
import { FolderMergeSuggestionsBanner } from "@/components/FolderMergeSuggestions"
import { previewTitle } from "@/components/files/filePreviewChrome"
import { useThreads } from "@/hooks/useThreads"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { suppressNextAgentTaskAutoOpen } from "@/lib/agentTaskAutoOpen"
import { copyTextToClipboard } from "@/lib/clipboard"
import { countLines } from "@/lib/countLines"
import {
  copyDeployedAppLink,
  openDeployedAppInNewTab,
} from "@/lib/deployedAppUrl"
import { useDeployedAppSrc } from "@/hooks/useDeployedAppSrc"
import type { InfiniteData } from "@tanstack/solid-query"
import { queryClient } from "@/lib/queryClient"
import { setArtifactAssistantStreamActive } from "@/lib/artifactAssistantStream"
import {
  downloadBlob,
  filenameWithExtension,
  markdownToPdfBlob,
} from "@/lib/artifactDownloads"
import { useArtifactFileDownload } from "@/hooks/useArtifactFileDownload"
import { useExternalImageConsent } from "@/hooks/useExternalImageConsent"
import { downloadProjectAsZip } from "@/lib/projectZip"
import {
  artifactActionCapabilities,
  artifactDisplayKind,
  artifactViewerCapabilities,
  deployedAppFrameURL,
  getArtifactKindLabel,
  isAudioArtifact,
  isBookmarkArtifact,
  isCsvArtifact,
  isDocxArtifact,
  isGeneratedPdfArtifact,
  isHtmlArtifact,
  isHtmlWrappedArtifact,
  isImageArtifact,
  isMarkdownArtifact,
  isPdfArtifact,
  isTsvArtifact,
  legacyHtmlFrameSandbox,
  safeBrowserURL,
  safeExternalURL,
} from "@/lib/artifactTypes"
import { htmlFrameDocument } from "@/lib/artifactHtmlFrame"
import {
  csvColumnCount,
  detectCsvDelimiter,
  extractCsvBody,
  parseCsv,
  stringifyCsv,
} from "@/lib/csvUtils"
import {
  type ArtifactEditHistory,
  type ArtifactEditSnapshot,
  canRedoArtifactEdit,
  canUndoArtifactEdit,
  clearArtifactEditRedo,
  createArtifactConflictReloadHistory,
  createArtifactEditHistory,
  pushArtifactEditSnapshot,
  redoArtifactEdit,
  undoArtifactEdit,
} from "@/lib/artifactEditHistory"
import {
  applyArtifactEditPlan,
  artifactDocumentForPrompt,
  type ArtifactEditPlan,
  artifactEditPromptMarker,
  parseArtifactEditPlan,
  parseArtifactMarkdown,
  serializeArtifactMarkdown,
} from "@/lib/artifactStructuredEdit"
import {
  type ArtifactWorkspaceFilter as ArtifactFilter,
  artifactWorkspaceGraphScope,
  type ArtifactWorkspaceState,
  artifactWorkspaceStateEquals,
  artifactWorkspaceStateKey,
  canPersistArtifactWorkspaceState,
  defaultArtifactWorkspaceState,
  normalizeArtifactWorkspaceState,
  readArtifactWorkspaceStates,
  type ArtifactWorkspaceViewMode as ViewMode,
  type ArtifactWorkspaceScreen as WorkspaceScreen,
  writeArtifactWorkspaceStates,
} from "@/lib/artifactWorkspaceState"
import { parseDittoLink } from "@/lib/ditto-links"
import {
  artifactFileType,
  collectDroppedArtifactFiles,
  fileToBase64,
} from "@/lib/artifactDrop"
import { fileNamesForNotice } from "@/lib/attachmentNames"
import { encodeValidatedDocxFileInWorker } from "@/lib/docxImport"
import { getPlatformInfo } from "@/lib/platform"
import {
  cn,
  isAudioFile,
  isDocxFile,
  isImageFile,
  isMarkdownFile,
  isPDFFile,
  validateFileSizeCallback,
} from "@/lib/utils"
import {
  DOCX_CONTENT_TYPE,
  getDocxSession,
  validateDocxFileAsync,
  validateDocxFilename,
} from "@/lib/docx"
import { getErrorMessage, hasErrorStatus } from "@/types/errors"
import {
  handleRefusalMessage,
  isConnectionError,
  notifyError,
} from "@/lib/errors"
import { useOnline } from "@/hooks/useOnline"
import type { JSX } from "@solidjs/web"

export type SavedItem = {
  id: string
  artifact: AgentArtifact
  timestamp: number
}
type ArtifactSourceFilter = "all" | "generated" | "uploaded"
type ArtifactFolderTarget = {
  path: string
  agentId?: string | null
}
const dataTransferHasArtifactMoveType = (transfer: DataTransfer | null) =>
  Array.from(transfer?.types ?? []).includes(ARTIFACT_MOVE_MIME)
type NewDocumentPathSuggestion = {
  path: string
  label: string
}
type PendingArtifactAssistantEdit = {
  plan: ArtifactEditPlan
  submittedContent: string
  submittedArtifactId: string
  submittedRevision: number
  nextContent: string
  changes: string[]
  recoveredConflict: boolean
}

export type ArtifactSaveOutcome =
  | {
      status: "saved"
      artifactId: string
      kgID: string
      previousRevision: number
      revision: number
    }
  | { status: "conflict"; artifactId: string; kgID: string; revision: number }
  | { status: "skipped"; reason: string }

export type ArtifactAssistantApplyOutcome =
  | ({ status: "applied" } & Omit<
      Extract<ArtifactSaveOutcome, { status: "saved" }>,
      "status"
    >)
  | Exclude<ArtifactSaveOutcome, { status: "saved" }>

export const classifyArtifactEditPlanRecovery = (
  toolOutputs: string[],
  submittedRevision: number,
  planBaseRevision: number
): "clean" | "recovered" | "unsafe-stale" => {
  const sawRevisionConflict = toolOutputs.some((output) =>
    /(?:"code"\s*:\s*"revision_conflict"|\brevision_conflict\b)/.test(output)
  )
  if (planBaseRevision !== submittedRevision) return "unsafe-stale"
  return sawRevisionConflict ? "recovered" : "clean"
}

export const artifactAssistantApplyMessage = (
  outcome: ArtifactAssistantApplyOutcome,
  recoveredConflict: boolean
) => {
  if (outcome.status === "applied") {
    return recoveredConflict
      ? `Applied after refreshing revision ${outcome.previousRevision}; saved as revision ${outcome.revision}.`
      : `Applied those changes (revision ${outcome.previousRevision} → ${outcome.revision}).`
  }
  if (outcome.status === "conflict") {
    return "The file changed before the edit could be saved. Your draft is preserved; review the conflict before trying again."
  }
  return "Those changes were not applied because the file changed. Refresh and review a new proposal."
}

export const artifactAssistantApplyResolution = (
  outcome: ArtifactAssistantApplyOutcome,
  recoveredConflict: boolean
) => ({
  clearPending: outcome.status === "applied",
  message: artifactAssistantApplyMessage(outcome, recoveredConflict),
})
type GeneratedPdfSourceRewrite = {
  artifactId: string
  baseRevision: number
  content: string
  summary?: string
}
type ArtifactAssistantMessage = {
  id: string
  role: "user" | "assistant"
  content: string
}
type UploadedArtifactAssistantDocument = {
  url: string
  originalFilename: string
  contentType: "application/pdf" | "text/markdown" | typeof DOCX_CONTENT_TYPE
}

const isMarkdownContentType = (contentType: string) => {
  const normalized = contentType.trim().toLowerCase().split(";")[0] ?? ""
  return normalized === "text/markdown" || normalized === "text/x-markdown"
}

const artifactAssistantDocumentContentTypeFor = (
  file: File,
  responseContentType: string
): UploadedArtifactAssistantDocument["contentType"] => {
  if (isDocxFile(file)) return DOCX_CONTENT_TYPE
  return isMarkdownContentType(responseContentType) || isMarkdownFile(file)
    ? "text/markdown"
    : "application/pdf"
}

const formatArtifactAssistantPasteFilename = (date = new Date()) => {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `pasted-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.md`
}

export type ArtifactTreeNode =
  | {
      type: "folder"
      id: string
      name: string
      path: string
      canonicalPath: string
      /** Set when exactly one agent contributed to this folder. */
      agentId?: string
      /** Every agent that contributed at least one file under this folder. */
      agentIds?: string[]
      count: number
      children: ArtifactTreeNode[]
    }
  | { type: "file"; id: string; item: SavedItem }

const filterOptions: Array<{ id: ArtifactFilter; label: string }> = [
  { id: "markdown", label: msg("Docs") },
  { id: "projects", label: msg("Projects") },
  { id: "image_generation", label: msg("Images") },
  { id: "audio", label: msg("Audio") },
  { id: "bookmark", label: msg("Bookmarks") },
]

const sourceFilterOptions: Array<{
  id: ArtifactSourceFilter
  label: string
  description: string
}> = [
  {
    id: "all",
    label: msg("All files"),
    description: msg("Show generated and uploaded files."),
  },
  {
    id: "generated",
    label: msg("Generated"),
    description: msg("Show files created by Ditto."),
  },
  {
    id: "uploaded",
    label: msg("Uploaded"),
    description: msg("Show files you added."),
  },
]

const flatArtifactFilters = new Set<ArtifactFilter>([
  "image_generation",
  "audio",
  "projects",
])

export const shouldUseFlatArtifactList = (filter: ArtifactFilter) =>
  flatArtifactFilters.has(filter)

export const artifactForStableViewerMount = (
  mountArtifact: AgentArtifact,
  liveArtifact: AgentArtifact | null
) =>
  isDocxArtifact(mountArtifact) && liveArtifact?.id === mountArtifact.id
    ? liveArtifact
    : mountArtifact

const artifactAutosaveDelayMs = 900
const artifactAutosaveIdleTimeoutMs = 500

const shortcutLabels = () => {
  const { isMac } = getPlatformInfo()
  return {
    newDoc: isMac ? msg("New doc ⌘N") : msg("New doc Ctrl+N"),
    undo: isMac ? msg("Undo ⌘Z") : msg("Undo Ctrl+Z"),
    redo: isMac ? msg("Redo ⇧⌘Z") : msg("Redo Ctrl+Y"),
  }
}

const formatTimestamp = (value: string | Date) => {
  if (!value) return "Unknown"
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return "Unknown"
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date)
}

const timestampValue = (value: string | Date) => {
  const date = value instanceof Date ? value : new Date(value)
  const timestamp = date.getTime()
  return Number.isNaN(timestamp) ? 0 : timestamp
}

const hippiusBucketLabel = (bucket: HippiusStorageBucket) =>
  bucket.name?.trim() || bucket.bucket || "Hippius bucket"

const scheduleIdleTask = (callback: () => void) => {
  if (typeof window === "undefined") return () => {}

  const idleWindow = window as typeof window & {
    requestIdleCallback?: (
      callback: () => void,
      options?: { timeout: number }
    ) => number
    cancelIdleCallback?: (handle: number) => void
  }

  if (idleWindow.requestIdleCallback) {
    const handle = idleWindow.requestIdleCallback(() => callback(), {
      timeout: artifactAutosaveIdleTimeoutMs,
    })
    return () => idleWindow.cancelIdleCallback?.(handle)
  }

  const handle = window.setTimeout(callback, 0)
  return () => window.clearTimeout(handle)
}

const draftSignatureFor = (
  id: string,
  title: string,
  path: string,
  content: string
) =>
  JSON.stringify({
    id,
    title: title.trim(),
    path: path.trim(),
    content,
  })

export const reconcileArtifactEditorRead = (input: {
  artifactChanged: boolean
  draftSourceSignature: string
  currentDraftSignature: string
  nextSourceSignature: string
  currentBaseRevision: number
  nextRevision: number
}) => {
  const hasLocalDraftChanges =
    !input.artifactChanged &&
    !!input.draftSourceSignature &&
    input.currentDraftSignature !== input.draftSourceSignature
  const preserveLocalDraft =
    hasLocalDraftChanges &&
    input.currentDraftSignature !== input.nextSourceSignature
  return {
    hasLocalDraftChanges,
    preserveLocalDraft,
    baseRevision: preserveLocalDraft
      ? input.currentBaseRevision
      : input.nextRevision,
  }
}

/** A plain page for an app the viewer may not open (DITTO-818). */
function privateAppNotice(text: string): string {
  const escaped = text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
  return `<!doctype html><body style="font:14px system-ui;display:grid;place-items:center;height:100vh;margin:0;color:#555">${escaped}</body>`
}

function extractHtmlFromCodeBlock(content: string): string {
  const match = content.match(/^```html?\s*\n([\s\S]*?)\n```\s*$/m)
  return match ? match[1] : content
}

const canOpenSourceMemory = (artifact: AgentArtifact) =>
  !!artifact.sourcePairID &&
  (artifact.artifactType === "attachment" || isImageArtifact(artifact))

// --- Project grouping ---
interface ProjectGroup {
  key: string
  name: string
  description: string
  entrypoint: string
  projectType: string // "app" or "code"
  repos: string[] // GitHub repos for code projects
  projectDir: string
  agentId?: string
  folderKey: string
  fileCount: number
  created: string
  serviceUrl: string
  hasBackend: boolean
  entrypointArtifact: AgentArtifact | undefined
}

const normalizeArtifactAgentId = (agentId?: string | null) =>
  agentId?.trim() || "main"

const artifactBelongsToAgent = (
  artifact: AgentArtifact,
  targetAgentId: string
) => normalizeArtifactAgentId(artifact.agentId) === targetAgentId

export const artifactPathExistsForAgent = (
  artifacts: AgentArtifact[],
  path: string,
  targetAgentId: string
) =>
  artifacts.some(
    (artifact) =>
      artifactBelongsToAgent(artifact, targetAgentId) &&
      artifact.path.toLowerCase() === path.toLowerCase()
  )

const scopedArtifactGroupKey = (agentId: string | undefined, value: string) =>
  `${normalizeArtifactAgentId(agentId)}::${value}`

const artifactFolderId = (path: string, agentId?: string) =>
  `folder:${agentId ? scopedArtifactGroupKey(agentId, path) : path}`

export function groupArtifactsByProject(
  artifacts: AgentArtifact[],
  options: { namespaceByAgent?: boolean } = {}
): ProjectGroup[] {
  const groups = new Map<string, ProjectGroup>()
  const managedRepositories = new Set<string>()
  for (const artifact of artifacts) {
    const meta = artifact.metadata as Record<string, unknown> | undefined

    // Detect project dir from metadata OR from path hierarchy
    let dir: string | undefined
    let projectName: string | undefined
    let projectDesc = ""
    let entrypointFile = "index.html"
    let projectCreated = ""

    let projectType = "app"
    let projectRepos: string[] = []

    // Only treat folders as projects when the artifact has explicit project
    // metadata set by the agent runner. Bare folders (e.g. "research/",
    // "apps/") with no projectDir metadata are just artifact directories
    // and should NOT appear in the Projects tab.
    if (meta?.projectDir) {
      dir = meta.projectDir as string
      projectName = (meta.project as string) || dir
      projectDesc = (meta.projectDescription as string) || ""
      entrypointFile = (meta.entrypoint as string) || "index.html"
      projectCreated = (meta.projectCreated as string) || ""
      projectType = (meta.projectType as string) || "app"
      if (Array.isArray(meta.repos)) {
        projectRepos = meta.repos as string[]
      }
    }

    if (!dir) continue

    const groupAgentId = options.namespaceByAgent
      ? normalizeArtifactAgentId(artifact.agentId)
      : undefined
    const groupKey = groupAgentId
      ? scopedArtifactGroupKey(groupAgentId, dir)
      : dir
    if (meta?.isRepoArchive === true || meta?.isRepoPlaceholder === true)
      managedRepositories.add(groupKey)
    let group = groups.get(groupKey)
    if (!group) {
      group = {
        key: groupKey,
        name: projectName || dir,
        description: projectDesc,
        entrypoint: entrypointFile,
        projectType,
        repos: projectRepos,
        projectDir: dir,
        agentId: groupAgentId,
        // Docs-tree folder ids are unscoped (folders merge across agents).
        folderKey: artifactFolderId(dir),
        fileCount: 0,
        created: projectCreated || artifact.createdAt || "",
        serviceUrl: "",
        hasBackend: false,
        entrypointArtifact: undefined,
      }
      groups.set(groupKey, group)
    }
    group.fileCount++
    if (!group.serviceUrl && meta?.serviceUrl) {
      group.serviceUrl = meta.serviceUrl as string
    }
    const fname = artifact.path.split("/").pop()?.toLowerCase() || ""
    if (fname === "server.py" || fname === "server.py.md") {
      group.hasBackend = true
    }

    // Match entrypoint artifact
    const entrypointPath = `${dir}/${group.entrypoint}`
    if (
      artifact.path === entrypointPath ||
      artifact.path === `${entrypointPath}.md`
    ) {
      group.entrypointArtifact = artifact
    }
    // Fallback entrypoint: README.md or first .md file
    if (!group.entrypointArtifact) {
      const fname = artifact.path.split("/").pop() || ""
      if (
        fname.toLowerCase() === "readme.md" ||
        fname.toLowerCase() === "index.html.md"
      ) {
        group.entrypointArtifact = artifact
      }
    }
  }

  // A managed repository intentionally has one resource. Keep ordinary
  // single-file folders out of Projects while retaining those repositories.
  const result = Array.from(groups.values()).filter(
    (g) => g.fileCount >= 2 || managedRepositories.has(g.key)
  )
  return result.sort((a, b) => b.created.localeCompare(a.created))
}

const getArtifactPreviewURL = (
  artifact: AgentArtifact,
  attachment?: AgentArtifactAttachment | null
) =>
  artifact.previewURL ||
  attachment?.previewURL ||
  artifact.downloadURL ||
  artifact.fileURL ||
  attachment?.url ||
  attachment?.fileURL ||
  ""

const getArtifactOpenURL = (
  artifact: AgentArtifact,
  attachment?: AgentArtifactAttachment | null
) =>
  artifact.downloadURL ||
  artifact.fileURL ||
  attachment?.url ||
  attachment?.fileURL ||
  artifact.previewURL ||
  attachment?.previewURL ||
  ""

const safeExternalOpenURL = (value: string) => {
  try {
    const url = new URL(value, window.location.origin)
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : ""
  } catch {
    return ""
  }
}

const getAttachmentOpenURL = (attachment?: AgentArtifactAttachment | null) =>
  attachment?.url || attachment?.fileURL || attachment?.previewURL || ""

const shouldShowLineCount = (artifact: AgentArtifact, content?: string) =>
  artifactViewerCapabilities(artifact, { content }).shouldShowLineCount

const canReadArtifactContent = (artifact: AgentArtifact, content?: string) =>
  artifactViewerCapabilities(artifact, { content }).canReadContent

const shouldShowViewerPath = (artifact: AgentArtifact, content?: string) =>
  artifactViewerCapabilities(artifact, { content }).shouldShowViewerPath

const shouldShowDocumentChrome = (artifact: AgentArtifact, content?: string) =>
  artifactViewerCapabilities(artifact, { content }).shouldShowDocumentChrome

const canCopyArtifactValue = (artifact: AgentArtifact, content?: string) =>
  artifactActionCapabilities(artifact, { content }).canCopy

const canDownloadMarkdownArtifact = (
  artifact: AgentArtifact,
  content?: string
) => artifactActionCapabilities(artifact, { content }).canDownloadMarkdown

const saveCsvFile = (artifact: AgentArtifact, content: string, name: string) =>
  isTsvArtifact(artifact)
    ? downloadBlob(
        new Blob([content], {
          type: "text/tab-separated-values;charset=utf-8",
        }),
        filenameWithExtension(name, "tsv")
      )
    : downloadBlob(
        new Blob([content], { type: "text/csv;charset=utf-8" }),
        filenameWithExtension(name, "csv")
      )

const canDownloadCsvArtifact = (artifact: AgentArtifact, content?: string) =>
  artifactActionCapabilities(artifact, { content }).canDownloadCsv

const canDownloadArtifactFile = (artifact: AgentArtifact, content?: string) =>
  artifactActionCapabilities(artifact, { content }).canDownloadFile

const canPublishArtifact = (artifact: AgentArtifact) =>
  artifactActionCapabilities(artifact).canPublish

const isAppProjectArtifact = (artifact: AgentArtifact) => {
  const meta = artifact.metadata as Record<string, unknown> | undefined
  return meta?.projectType === "app"
}

const canSmartNameArtifact = (artifact: AgentArtifact) =>
  artifactActionCapabilities(artifact).canSmartName &&
  !isAppProjectArtifact(artifact)

const projectDirForArtifact = (artifact: AgentArtifact) => {
  const meta = artifact.metadata as Record<string, unknown> | undefined
  return typeof meta?.projectDir === "string" ? meta.projectDir.trim() : ""
}

export const isProjectArtifactFile = (artifact: AgentArtifact) =>
  projectDirForArtifact(artifact).length > 0

export const shouldShowArtifactInDocsTab = (artifact: AgentArtifact) =>
  !isProjectArtifactFile(artifact) &&
  (isMarkdownArtifact(artifact) ||
    isHtmlArtifact(artifact) ||
    isPdfArtifact(artifact) ||
    isDocxArtifact(artifact) ||
    (artifact.artifactType === "attachment" &&
      !isImageArtifact(artifact) &&
      !isAudioArtifact(artifact)))

const appProjectName = (artifact: AgentArtifact) => {
  const meta = artifact.metadata as Record<string, unknown> | undefined
  return (meta?.project as string) || (meta?.projectDir as string) || ""
}

type DeployableArtifactProjectTarget = {
  projectDir: string
  serviceUrl: string
}

export const deployableArtifactProjectTarget = (
  artifact: AgentArtifact
): DeployableArtifactProjectTarget | null => {
  const meta = artifact.metadata as Record<string, unknown> | undefined
  const fromMeta =
    typeof meta?.projectDir === "string" ? meta.projectDir.trim() : ""

  if (!fromMeta || meta?.projectType === "code") {
    return null
  }

  return {
    projectDir: fromMeta,
    serviceUrl: typeof meta?.serviceUrl === "string" ? meta.serviceUrl : "",
  }
}

const getArtifactIcon = (artifact: AgentArtifact) => {
  if (artifact.artifactType === "bookmark" || artifact.fileType === "bookmark")
    return BookmarkCheck
  if (isAudioArtifact(artifact)) return Volume2
  if (isImageArtifact(artifact)) return FileImage
  if (isDocxArtifact(artifact)) return FileText
  if (artifact.fileType === "markdown") return FileText
  return File
}

const truncateText = (value: string | undefined, maxLength = 180) => {
  if (!value) return ""
  if (value.length <= maxLength) return value
  return `${value.slice(0, maxLength).trim()}...`
}

const metadataString = (
  artifact: AgentArtifact,
  key: string
): string | undefined => {
  const value = artifact.metadata?.[key]
  return typeof value === "string" ? value.trim() : undefined
}

const imageEditSourceArtifactID = (artifact: AgentArtifact) =>
  metadataString(artifact, "sourceArtifactID") ||
  metadataString(artifact, "sourceArtifactId")

const isImageEditVersionArtifact = (artifact: AgentArtifact) =>
  isImageArtifact(artifact) &&
  metadataString(artifact, "operation") === "edit_image" &&
  !!imageEditSourceArtifactID(artifact)

export const shouldIncludeArtifactInSavedList = (
  artifact: AgentArtifact,
  selectedArtifactID: string | null
) => !isImageEditVersionArtifact(artifact) || artifact.id === selectedArtifactID

export const nextImageEditVersionsForSelection = (
  versions: AgentArtifact[],
  selectedArtifactID: string | null,
  artifact: AgentArtifact | null
) => {
  if (!selectedArtifactID) return []
  if (!artifact) return versions
  if (!isImageArtifact(artifact)) return []
  return versions.some((version) => version.id === artifact.id)
    ? versions
    : [artifact]
}

/**
 * The bookmark's own title comes first: it starts as the message and a rename
 * changes only it. The server falls back to the conversation id for an untitled
 * bookmark, which says nothing, so the message is shown then.
 */
export const getBookmarkTitle = (artifact: AgentArtifact) => {
  const title = artifact.title.trim()
  const named = title !== metadataString(artifact, "conversationId")
  return (
    truncateText(
      (named && title) ||
        metadataString(artifact, "userMessage") ||
        metadataString(artifact, "assistantMessage") ||
        title,
      64
    ) || "Saved conversation"
  )
}

const getBookmarkPreview = (artifact: AgentArtifact) =>
  truncateText(
    metadataString(artifact, "assistantMessage") ||
      metadataString(artifact, "userMessage") ||
      artifact.title ||
      artifact.path,
    180
  )

const joinArtifactPath = (...parts: string[]) =>
  parts
    .flatMap((part) => part.split("/"))
    .map((part) => part.trim())
    .filter(Boolean)
    .join("/")

const titleFromPath = (path: string, fallback = "") => {
  const trimmed = path.trim()
  if (!trimmed) return fallback.trim()
  return trimmed.split("/").filter(Boolean).pop() ?? trimmed
}

const artifactDisplayPath = (artifact: AgentArtifact) =>
  stripMdWrapper(
    artifact.path || artifact.originalFilename || artifact.title || "Untitled"
  )

/** Strip trailing .md from double-extension paths like foo.py.md → foo.py */
const stripMdWrapper = (name: string): string =>
  /\.\w+\.md$/i.test(name) ? name.replace(/\.md$/i, "") : name

const artifactBasename = (path: string): string =>
  stripMdWrapper(path.slice(path.lastIndexOf("/") + 1))

export const selectProjectEntrypoint = (
  files: AgentArtifact[],
  entrypoint: string
): AgentArtifact | null => {
  const entrypointBasename = artifactBasename(entrypoint || "index.html")
  return (
    files.find((file) => artifactBasename(file.path) === entrypointBasename) ??
    files.find((file) => artifactBasename(file.path) === "index.html") ??
    null
  )
}

export const buildArtifactTree = (
  items: SavedItem[],
  hiddenRootSegment = "",
  options: { namespaceByAgent?: boolean } = {}
): ArtifactTreeNode[] => {
  const normalizedHiddenRootSegment = hiddenRootSegment.toLowerCase()
  const root: ArtifactTreeNode & { type: "folder" } = {
    type: "folder",
    id: "root",
    name: "",
    path: "",
    canonicalPath: "",
    count: 0,
    children: [],
  }

  const folders = new Map<string, ArtifactTreeNode & { type: "folder" }>([
    ["", root],
  ])
  const folderAgents = new Map<string, Set<string>>()

  // Same-named folders from different agents merge into a single node; each
  // contributing agent is recorded so the row can show provenance and expanded
  // children render the merged contents (files keep their own agent badge).
  const ensureFolder = (
    parent: ArtifactTreeNode & { type: "folder" },
    name: string,
    canonicalPath: string,
    agentId?: string
  ) => {
    const path = parent.path ? `${parent.path}/${name}` : name
    let folder = folders.get(path)
    if (!folder) {
      folder = {
        type: "folder",
        id: artifactFolderId(path),
        name,
        path,
        canonicalPath,
        count: 0,
        children: [],
      }
      folders.set(path, folder)
      parent.children.push(folder)
    }
    if (agentId) {
      let agents = folderAgents.get(path)
      if (!agents) {
        agents = new Set()
        folderAgents.set(path, agents)
      }
      agents.add(agentId)
      folder.agentIds = [...agents]
      folder.agentId = agents.size === 1 ? agentId : undefined
    }
    return folder
  }

  for (const item of items) {
    const ownerAgentId = options.namespaceByAgent
      ? normalizeArtifactAgentId(item.artifact.agentId)
      : undefined
    const rawParts = artifactDisplayPath(item.artifact)
      .split("/")
      .map((part) => part.trim())
      .filter(Boolean)
    const hiddenRootOffset =
      normalizedHiddenRootSegment &&
      rawParts[0]?.toLowerCase() === normalizedHiddenRootSegment
        ? 1
        : 0
    const parts = rawParts.slice(hiddenRootOffset)
    let parent = root
    for (const [index, folderName] of parts.slice(0, -1).entries()) {
      const canonicalPath = rawParts
        .slice(0, hiddenRootOffset + index + 1)
        .join("/")
      parent = ensureFolder(parent, folderName, canonicalPath, ownerAgentId)
      parent.count += 1
    }
    root.count += 1
    parent.children.push({ type: "file", id: item.id, item })
  }

  // Deeply nested single-child chains (e.g. messages/<id>/input-1/<file>)
  // collapse bottom-up: a NESTED folder whose only content is one file
  // resolves to the file itself, so the file surfaces at the highest useful
  // level. Top-level folders (depth 0) are kept so the root stays organized.
  const resolveSoloFiles = (
    nodes: ArtifactTreeNode[],
    depth: number
  ): ArtifactTreeNode[] =>
    nodes.map((node) => {
      if (node.type !== "folder") return node
      node.children = resolveSoloFiles(node.children, depth + 1)
      if (
        depth >= 1 &&
        node.children.length === 1 &&
        node.children[0].type === "file"
      ) {
        return node.children[0]
      }
      return node
    })

  const sortChildren = (nodes: ArtifactTreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.type !== b.type) return a.type === "folder" ? -1 : 1
      if (a.type === "folder" && b.type === "folder") {
        return a.name.localeCompare(b.name)
      }
      if (a.type === "file" && b.type === "file") {
        return b.item.timestamp - a.item.timestamp
      }
      return 0
    })

    for (const node of nodes) {
      if (node.type === "folder") sortChildren(node.children)
    }
  }

  root.children = resolveSoloFiles(root.children, 0)
  sortChildren(root.children)
  return root.children
}

const ArtifactHeaderAction: Component<{
  label: string
  children: JSX.Element
  onClick?: JSX.EventHandlerUnion<HTMLButtonElement, MouseEvent>
  disabled?: boolean
  variant?: "ghost" | "destructive"
  class?: string
}> = (props) => {
  const button = (
    <Button
      size="icon"
      variant={props.variant ?? "ghost"}
      class={cn("h-8 w-8", props.class)}
      onClick={props.onClick}
      disabled={props.disabled}
      aria-label={props.label}
    >
      {props.children}
    </Button>
  )

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Show when={props.disabled} fallback={button}>
          <span class="inline-flex cursor-not-allowed">{button}</span>
        </Show>
      </TooltipTrigger>
      <TooltipContent side="bottom">{props.label}</TooltipContent>
    </Tooltip>
  )
}

type ArtifactAssistantSubmissionContext = {
  artifact: AgentArtifact
  attachment?: AgentArtifactAttachment
  target: ActiveGraphTarget
  accountVersion: number
  user: User
}

type ArtifactAssistantAttachmentFiles = {
  images: File[]
  documents: File[]
  audios: File[]
}

export async function runArtifactAssistantSubmission<TContext, TAttachments>({
  captureContext,
  upload,
  contextStillActive,
  submit,
}: {
  captureContext: () => TContext | null
  upload: (context: TContext) => Promise<TAttachments>
  contextStillActive: (context: TContext) => boolean
  submit: (
    context: TContext,
    attachments: TAttachments
  ) => Promise<boolean | void>
}): Promise<"submitted" | "unavailable" | "stale" | "failed"> {
  const context = captureContext()
  if (!context) return "unavailable"
  const attachments = await upload(context)
  if (!contextStillActive(context)) return "stale"
  const result = await submit(context, attachments)
  if (result === false) return "failed"
  return "submitted"
}

const ArtifactChatBox: Component<{
  disabled: boolean
  isBusy: boolean
  writeScopeKey: string
  compact?: boolean
  hasUnread?: boolean
  onOpenHistory?: () => void
  onToggleComposer?: () => void
  toggleComposerIcon?: JSX.Element
  toggleComposerLabel?: string
  toggleComposerTooltip?: string
  selectedText?: string
  onClearSelectedText?: () => void
  captureSubmissionContext: () => ArtifactAssistantSubmissionContext | null
  submissionContextStillActive: (
    context: ArtifactAssistantSubmissionContext
  ) => boolean
  onSubmit: (
    instruction: string,
    attachments: PromptV2Content[],
    context: ArtifactAssistantSubmissionContext
  ) => Promise<boolean | void>
}> = (props) => {
  const t = useT()
  const docxEnabled = useFeature(FLAG_DOCX_ARTIFACTS)
  const [instruction, setInstruction] = createSignal("")
  const [images, setImages] = createSignal<File[]>([])
  const [documents, setDocuments] = createSignal<File[]>([])
  const [audios, setAudios] = createSignal<File[]>([])
  const [isUploading, setIsUploading] = createSignal(false)
  const [uploadLabel, setUploadLabel] = createSignal("")
  let activeUploadController: AbortController | null = null
  const inputIdPrefix = `artifact-assistant-${Math.random()
    .toString(36)
    .slice(2)}`
  const imageInputId = `${inputIdPrefix}-image`
  const documentInputId = `${inputIdPrefix}-document`
  const audioInputId = `${inputIdPrefix}-audio`
  const imagePreviewUrls = createMemo(() =>
    images().map((file) => URL.createObjectURL(file))
  )
  onCleanup(() => {
    activeUploadController?.abort(
      new DOMException("Artifact assistant closed", "AbortError")
    )
  })

  const canSubmit = () =>
    !props.disabled &&
    !props.isBusy &&
    !isUploading() &&
    (instruction().trim().length > 0 ||
      images().length > 0 ||
      documents().length > 0 ||
      audios().length > 0)

  const attachmentCount = () =>
    images().length + documents().length + audios().length

  const resetFileInput = (id: string) => {
    const input = document.getElementById(id) as HTMLInputElement | null
    if (input) input.value = ""
  }

  const addFiles = async (files: FileList | File[]) => {
    const nextImages: File[] = []
    const nextDocuments: File[] = []
    const nextAudios: File[] = []
    const unsupported: File[] = []

    for (const file of Array.from(files)) {
      if (!validateFileSizeCallback(file)) continue
      const wordFormatError = validateDocxFilename(file)
      if (wordFormatError) {
        toast.error(wordFormatError)
        continue
      }
      if (isImageFile(file)) nextImages.push(file)
      else if (isPDFFile(file) || isMarkdownFile(file) || isDocxFile(file)) {
        if (isDocxFile(file)) {
          if (!docxEnabled()) {
            toast.error(
              t(
                msg(
                  "Word document support is not enabled for this account yet."
                )
              )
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
        nextDocuments.push(file)
      } else if (isAudioFile(file)) nextAudios.push(file)
      else unsupported.push(file)
    }

    if (nextImages.length > 0)
      setImages((current) => [...current, ...nextImages])
    if (nextDocuments.length > 0)
      setDocuments((current) => [...current, ...nextDocuments])
    if (nextAudios.length > 0)
      setAudios((current) => [...current, ...nextAudios])
    if (unsupported.length > 0) {
      toast.error(
        t(
          msg(
            "Not supported: {{files}}. Supported types: images, audio, {{formats}}."
          ),
          {
            files: fileNamesForNotice(unsupported, t),
            formats: [
              "PDF",
              "Markdown",
              ...(docxEnabled() ? ["DOCX"] : []),
            ].join(", "),
          }
        )
      )
    }
  }

  const uploadAttachments = async (
    files: ArtifactAssistantAttachmentFiles,
    context: ArtifactAssistantSubmissionContext,
    signal: AbortSignal
  ): Promise<PromptV2Content[]> => {
    const attachmentInputs: PromptV2Content[] = []
    if (
      files.images.length + files.documents.length + files.audios.length ===
      0
    )
      return attachmentInputs

    setIsUploading(true)
    try {
      for (const [index, file] of files.images.entries()) {
        setUploadLabel(file.name || t(msg("Image {{n}}"), { n: index + 1 }))
        const url = await uploadImage(file, { user: context.user, signal })
        if (url instanceof Error) throw url
        attachmentInputs.push({ type: "image", content: url })
      }

      for (const [index, file] of files.documents.entries()) {
        setUploadLabel(file.name || t(msg("Document {{n}}"), { n: index + 1 }))
        const result = await uploadFile(file, "gallery", {
          user: context.user,
          signal,
        })
        if (result instanceof Error) throw result
        attachmentInputs.push({
          type: artifactAssistantDocumentContentTypeFor(
            file,
            result.contentType
          ),
          content: result.downloadURL,
          originalFilename: result.filename,
        })
      }

      for (const [index, file] of files.audios.entries()) {
        setUploadLabel(file.name || t(msg("Audio {{n}}"), { n: index + 1 }))
        const result = await uploadFile(file, "audio", {
          user: context.user,
          signal,
        })
        if (result instanceof Error) throw result
        attachmentInputs.push({
          type: result.contentType as PromptV2Content["type"],
          content: result.downloadURL,
          originalFilename: result.filename,
        } as PromptV2Content)
      }

      return attachmentInputs
    } finally {
      setUploadLabel("")
      setIsUploading(false)
    }
  }

  const submitInstruction = async () => {
    const value = instruction().trim()
    if (!canSubmit()) return
    const files = {
      images: [...images()],
      documents: [...documents()],
      audios: [...audios()],
    }
    const controller = new AbortController()
    activeUploadController?.abort(
      new DOMException("A newer upload started", "AbortError")
    )
    activeUploadController = controller
    try {
      const outcome = await runArtifactAssistantSubmission({
        captureContext: props.captureSubmissionContext,
        upload: (context) =>
          uploadAttachments(files, context, controller.signal),
        contextStillActive: props.submissionContextStillActive,
        submit: (context, attachments) =>
          props.onSubmit(
            value ||
              "Please use the attached files to help edit this document.",
            attachments,
            context
          ),
      })
      if (outcome !== "submitted") return
      setInstruction("")
      setImages([])
      setDocuments([])
      setAudios([])
    } catch (error) {
      if (controller.signal.aborted) return
      console.error("Failed to upload artifact assistant attachments:", error)
      toast.error(getErrorMessage(error))
    } finally {
      if (activeUploadController === controller) activeUploadController = null
    }
  }

  const handlePaste = (event: ClipboardEvent) => {
    const items = event.clipboardData?.items
    if (items) {
      for (let i = 0; i < items.length; i++) {
        if (items[i]?.type.indexOf("image") === -1) continue
        const blob = items[i]?.getAsFile()
        if (!blob) continue
        event.preventDefault()
        void addFiles([
          new globalThis.File([blob], "pasted-image.png", {
            type: blob.type,
          }),
        ])
        return
      }
    }

    const pastedText = event.clipboardData?.getData("text/plain") ?? ""
    if (pastedText.trim().length < 8000) return
    event.preventDefault()
    void addFiles([
      new globalThis.File(
        [pastedText],
        formatArtifactAssistantPasteFilename(),
        {
          type: "text/markdown",
        }
      ),
    ])
    toast.success(t(msg("Attached pasted text as Markdown")))
  }

  const handleDrop = (event: DragEvent) => {
    if (!Array.from(event.dataTransfer?.types ?? []).includes("Files")) return
    event.preventDefault()
    event.stopPropagation()
    if (props.disabled || props.isBusy || isUploading()) return
    const files = event.dataTransfer?.files
    if (files?.length) void addFiles(files)
  }

  createEffect(
    () => imagePreviewUrls(),
    () => {
      const urls = imagePreviewUrls()
      return () => urls.forEach((url) => URL.revokeObjectURL(url))
    }
  )

  createEffect(
    () => props.writeScopeKey,
    () => {
      activeUploadController?.abort(
        new DOMException("Ditto changed during upload", "AbortError")
      )
      activeUploadController = null
    },
    { defer: true }
  )

  return (
    <form
      class="w-full"
      onPaste={handlePaste}
      onDragOver={(event) => {
        if (Array.from(event.dataTransfer?.types ?? []).includes("Files")) {
          event.preventDefault()
        }
      }}
      onDrop={handleDrop}
      onSubmit={(event) => {
        event.preventDefault()
        void submitInstruction()
      }}
    >
      <Show when={props.selectedText?.trim()}>
        {(selectedText) => (
          <div class="mb-2 flex items-start gap-2 rounded-lg border border-primary/25 bg-primary/10 px-3 py-2 text-xs text-foreground shadow-sm">
            <span class="min-w-0 flex-1">
              <span class="font-medium text-primary">Using selection:</span>{" "}
              <span class="line-clamp-2 whitespace-pre-wrap">
                {selectedText()}
              </span>
            </span>
            <button
              type="button"
              class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
              aria-label="Remove selected document text"
              onClick={() => props.onClearSelectedText?.()}
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </Show>
      <div
        class={cn(
          "flex w-full items-center gap-1 rounded-lg border border-border bg-card px-2 py-1.5 shadow-surface backdrop-blur",
          props.compact && "rounded-full px-2 py-1.5 shadow-xl"
        )}
      >
        <Show
          when={props.onToggleComposer}
          fallback={
            <span
              class={cn(
                "hidden h-8 w-8 shrink-0 items-center justify-center rounded-full text-primary transition-colors sm:flex",
                !props.compact && "rounded-md"
              )}
            >
              <PencilLine class="h-4 w-4" />
            </span>
          }
        >
          {(onToggleComposer) => (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-primary transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={onToggleComposer()}
                  aria-label={
                    props.toggleComposerLabel ??
                    t(msg("Collapse Ditto file assistant"))
                  }
                >
                  {props.toggleComposerIcon ?? <PencilLine class="h-4 w-4" />}
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">
                {props.toggleComposerTooltip ?? <T>Hide editor prompt</T>}
              </TooltipContent>
            </Tooltip>
          )}
        </Show>
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger
                class="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                disabled={props.disabled || props.isBusy || isUploading()}
                aria-label={t(msg("Attach files"))}
              >
                <Paperclip class="h-4 w-4" />
                <Show when={attachmentCount() > 0}>
                  <span class="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-none text-primary-foreground">
                    {attachmentCount()}
                  </span>
                </Show>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent side="top">
              <T>Attach files</T>
            </TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="start">
            <DropdownMenuItem
              onSelect={() => {
                document.getElementById(imageInputId)?.click()
              }}
            >
              <FileImage class="mr-2 h-4 w-4" />
              <T>Image</T>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                document.getElementById(documentInputId)?.click()
              }}
            >
              <FileText class="mr-2 h-4 w-4" />
              {docxEnabled() ? (
                <T>PDF, Markdown, or Word</T>
              ) : (
                <T>PDF or Markdown</T>
              )}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                document.getElementById(audioInputId)?.click()
              }}
            >
              <AudioLines class="mr-2 h-4 w-4" />
              <T>Audio</T>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Textarea
          value={instruction()}
          onInput={(event) => setInstruction(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey) return
            event.preventDefault()
            void submitInstruction()
          }}
          disabled={props.disabled || props.isBusy || isUploading()}
          rows={1}
          placeholder={
            props.isBusy
              ? t(msg("Ditto is thinking..."))
              : t(msg("Message Ditto about this file"))
          }
          aria-label={t(msg("Message Ditto about this file"))}
          class={cn(
            "max-h-28 min-h-9 resize-none border-0 bg-transparent px-3 py-2 text-sm leading-5 shadow-none focus-visible:ring-0",
            props.compact && "min-h-9"
          )}
        />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="submit"
              size="icon"
              variant="ghost"
              class="h-8 w-8 shrink-0 rounded-full text-primary hover:bg-primary/10 hover:text-primary disabled:text-primary disabled:opacity-70"
              disabled={!canSubmit()}
              aria-label={t(msg("Send file chat message"))}
            >
              <Show
                when={props.isBusy}
                fallback={<SendHorizonal class="h-4 w-4" />}
              >
                <Loader2 class="h-4 w-4 animate-spin" />
              </Show>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">
            <T>Send message</T>
          </TooltipContent>
        </Tooltip>
        <Show when={props.onOpenHistory}>
          {(onOpenHistory) => (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  class="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={onOpenHistory()}
                  aria-label={t(msg("Open Ditto file chat history"))}
                >
                  <SplitSquareHorizontal class="h-4 w-4" />
                  <Show when={props.hasUnread}>
                    <span
                      class="absolute right-1 top-1 h-2 w-2 rounded-full bg-primary ring-2 ring-card"
                      aria-hidden="true"
                    />
                  </Show>
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">
                <T>Open history</T>
              </TooltipContent>
            </Tooltip>
          )}
        </Show>
      </div>
      <input
        id={imageInputId}
        type="file"
        multiple
        accept="image/*"
        class="hidden"
        onInput={(event) => {
          const files = event.currentTarget.files
          if (files?.length) void addFiles(files)
          resetFileInput(imageInputId)
        }}
        aria-label="Upload image"
      />
      <input
        id={documentInputId}
        type="file"
        multiple
        accept={
          docxEnabled()
            ? "application/pdf,text/markdown,text/x-markdown,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.pdf,.md,.markdown,.mdown,.docx"
            : "application/pdf,text/markdown,text/x-markdown,.pdf,.md,.markdown,.mdown"
        }
        class="hidden"
        onInput={(event) => {
          const files = event.currentTarget.files
          if (files?.length) void addFiles(files)
          resetFileInput(documentInputId)
        }}
        aria-label="Upload document"
      />
      <input
        id={audioInputId}
        type="file"
        multiple
        accept="audio/wav, audio/x-wav, audio/mp3, audio/mpeg, audio/mpga, audio/mp4, audio/x-m4a, audio/m4a, audio/ogg, audio/flac, audio/aac, audio/x-aac, audio/pcm, audio/webm"
        class="hidden"
        onInput={(event) => {
          const files = event.currentTarget.files
          if (files?.length) void addFiles(files)
          resetFileInput(audioInputId)
        }}
        aria-label="Upload audio"
      />
      <Show when={attachmentCount() > 0 || isUploading()}>
        <div class="mt-2 flex max-h-20 flex-wrap gap-1.5 overflow-auto px-1">
          <For each={images()}>
            {(file, index) => (
              <button
                ref={removesListItem}
                type="button"
                class="group relative flex h-10 w-10 shrink-0 overflow-hidden rounded-md border border-border bg-card"
                onClick={() =>
                  setImages((current) =>
                    current.filter((_, fileIndex) => fileIndex !== index())
                  )
                }
                aria-label={t(msg("Remove {{name}}"), {
                  name: file.name || t(msg("image")),
                })}
              >
                <img
                  src={imagePreviewUrls()[index()]}
                  alt=""
                  class="h-full w-full object-cover"
                />
                <span class="absolute inset-0 hidden items-center justify-center bg-background/70 text-foreground group-hover:flex">
                  <X class="h-3.5 w-3.5" />
                </span>
              </button>
            )}
          </For>
          <For each={documents()}>
            {(file, index) => (
              <button
                ref={removesListItem}
                type="button"
                class="flex h-10 max-w-40 items-center gap-1.5 rounded-md border border-border bg-card px-2 text-xs text-foreground"
                onClick={() =>
                  setDocuments((current) =>
                    current.filter((_, fileIndex) => fileIndex !== index())
                  )
                }
                aria-label={t(msg("Remove {{name}}"), {
                  name: file.name || t(msg("document")),
                })}
              >
                <FileText class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span class="truncate">{file.name || t(msg("Document"))}</span>
                <X class="h-3 w-3 shrink-0 text-muted-foreground" />
              </button>
            )}
          </For>
          <For each={audios()}>
            {(file, index) => (
              <button
                ref={removesListItem}
                type="button"
                class="flex h-10 max-w-40 items-center gap-1.5 rounded-md border border-border bg-card px-2 text-xs text-foreground"
                onClick={() =>
                  setAudios((current) =>
                    current.filter((_, fileIndex) => fileIndex !== index())
                  )
                }
                aria-label={t(msg("Remove {{name}}"), {
                  name: file.name || t(msg("audio")),
                })}
              >
                <AudioLines class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span class="truncate">{file.name || t(msg("Audio"))}</span>
                <X class="h-3 w-3 shrink-0 text-muted-foreground" />
              </button>
            )}
          </For>
          <Show when={isUploading()}>
            <div class="flex h-10 items-center gap-2 rounded-md border border-border bg-card px-3 text-xs text-muted-foreground">
              <Loader2 class="h-3.5 w-3.5 animate-spin text-primary" />
              <span class="truncate">
                <T>Uploading</T>
                {uploadLabel() ? ` ${uploadLabel()}` : ""}
              </span>
            </div>
          </Show>
        </div>
      </Show>
    </form>
  )
}

const ArtifactAssistantPendingEditCard: Component<{
  pending: PendingArtifactAssistantEdit
  isApplying: boolean
  compact?: boolean
  onApply: () => Promise<void>
  onDiscard: () => void
}> = (props) => {
  const t = useT()
  return (
    <div
      class={cn(
        "rounded-md border border-border/70 bg-background p-3",
        props.compact && "shadow-surface"
      )}
    >
      <div class="mb-2 flex items-start justify-between gap-3">
        <div class="min-w-0">
          <div class="flex items-center gap-2 text-sm font-medium text-foreground">
            <PencilLine class="h-4 w-4 text-primary" />
            <span>
              {props.pending.plan.summary || t(msg("Review Ditto's edit"))}
            </span>
          </div>
          <p class="mt-1 text-xs text-muted-foreground">
            <Plural
              n={props.pending.plan.operations.length}
              one="Ditto prepared {n} structured change."
              other="Ditto prepared {n} structured changes."
            />
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          class="h-8 w-8 shrink-0"
          disabled={props.isApplying}
          onClick={props.onDiscard}
          aria-label={t(msg("Discard Ditto edit"))}
        >
          <X class="h-4 w-4" />
        </Button>
      </div>
      <div class="max-h-32 space-y-1 overflow-auto rounded-md border border-border/70 bg-card/70 p-2">
        <For each={props.pending.changes}>
          {(change) => (
            <div class="flex gap-2 text-xs text-foreground">
              <Check class="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
              <span class="min-w-0 break-words">{change}</span>
            </div>
          )}
        </For>
      </div>
      <div class="mt-3 flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={props.isApplying}
          onClick={props.onDiscard}
        >
          <T>Discard</T>
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={props.isApplying}
          onClick={() => void props.onApply()}
        >
          <Show when={props.isApplying}>
            <Loader2 class="mr-2 h-3.5 w-3.5 animate-spin" />
          </Show>
          <T>Apply</T>
        </Button>
      </div>
    </div>
  )
}

const ArtifactAssistantPanel: Component<{
  messages: ArtifactAssistantMessage[]
  pending: PendingArtifactAssistantEdit | null
  isBusy: boolean
  streamingParts: ContentV2[]
  streamingArgs: Accessor<Map<string, string>>
  isApplying: boolean
  docxEvents: AgentJobEvent[]
  docxJobId?: string
  docxJobCreatedAt?: string
  docxJobRunning: boolean
  onApply: () => Promise<void>
  onDiscard: () => void
}> = (props) => (
  <div class="w-full overflow-auto p-1">
    <Show when={props.docxJobId}>
      <div class="mb-3">
        <JobTranscript
          jobId={props.docxJobId!}
          prompt=""
          createdAt={props.docxJobCreatedAt ?? ""}
          events={props.docxEvents}
          isRunning={props.docxJobRunning}
          executionKind="docx"
        />
      </div>
    </Show>
    <div class="space-y-3">
      <For each={props.messages}>
        {(message) => (
          <div
            class={cn(
              "flex",
              message.role === "user" ? "justify-end" : "justify-start"
            )}
          >
            <div
              class={cn(
                "max-w-[85%] rounded-lg px-3 py-2 text-sm",
                message.role === "user"
                  ? "rounded-br-sm border border-border/60 bg-muted/30 text-foreground"
                  : "bg-card text-foreground border border-border/50 rounded-bl-sm"
              )}
            >
              <MarkdownRenderer>{message.content}</MarkdownRenderer>
            </div>
          </div>
        )}
      </For>
    </div>
    <Show when={props.isBusy && !props.pending}>
      <div class="mt-3">
        <MessagePartsRenderer
          parts={props.streamingParts}
          keyPrefix="artifact-assistant-panel-working"
          streamingArgs={props.streamingArgs}
          isMessageStreaming
        />
      </div>
    </Show>
    <Show when={props.pending}>
      {(pending) => (
        <div class="mt-3">
          <ArtifactAssistantPendingEditCard
            pending={pending()}
            isApplying={props.isApplying}
            onApply={props.onApply}
            onDiscard={props.onDiscard}
          />
        </div>
      )}
    </Show>
  </div>
)

export const ArtifactFloatingAssistant: Component<{
  open: boolean
  disabled: boolean
  isBusy: boolean
  writeScopeKey: string
  pending: PendingArtifactAssistantEdit | null
  streamingParts: ContentV2[]
  streamingArgs: Accessor<Map<string, string>>
  isApplying: boolean
  selectedText?: string
  hasUnread: boolean
  lastAssistantMessage: string
  onOpenChange: (open: boolean) => void
  onOpenHistory: () => void
  onDismissUnread: () => void
  onApply: () => Promise<void>
  onDiscard: () => void
  onClearSelectedText: () => void
  captureSubmissionContext: () => ArtifactAssistantSubmissionContext | null
  submissionContextStillActive: (
    context: ArtifactAssistantSubmissionContext
  ) => boolean
  onSubmit: (
    instruction: string,
    attachments: PromptV2Content[],
    context: ArtifactAssistantSubmissionContext
  ) => Promise<boolean | void>
}> = (props) => {
  const t = useT()
  let receiptId: ToastId | undefined
  let deliveredKey = ""
  let disposed = false
  const clearReceipt = () => {
    if (receiptId !== undefined) toast.dismiss(receiptId)
    receiptId = undefined
  }
  const stopScopeReset = onNotificationScopeReset(() => {
    clearReceipt()
    // A parent can rerender before its old account data is cleared. Keep the
    // delivered key suppressed until a new reply or cleared unread state.
  })
  onCleanup(() => {
    disposed = true
    stopScopeReset()
    clearReceipt()
  })

  createEffect(
    () =>
      [
        props.writeScopeKey,
        props.hasUnread,
        props.lastAssistantMessage,
        Boolean(props.pending),
      ] as const,
    ([scope, unread, message, pending]) => {
      if (!unread || !message || pending) {
        clearReceipt()
        if (!unread) deliveredKey = ""
        return
      }
      const key = JSON.stringify([scope, message])
      if (key === deliveredKey) return
      clearReceipt()
      deliveredKey = key
      const accountRevision = getNotificationScopeRevision()
      const stillCurrent = () =>
        !disposed &&
        accountRevision === getNotificationScopeRevision() &&
        props.writeScopeKey === scope &&
        props.lastAssistantMessage === message &&
        props.hasUnread &&
        !props.pending
      receiptId = toast.info("Ditto", {
        id: `artifact-assistant:${scope}`,
        description: message,
        retention: "transient",
        action: {
          label: t(msg("Show more")),
          onClick: () => {
            if (!stillCurrent()) return
            props.onDismissUnread()
            props.onOpenHistory()
          },
        },
        cancel: {
          label: t(msg("Dismiss")),
          onClick: () => {
            if (stillCurrent()) props.onDismissUnread()
          },
        },
        // Expiry only retracts the drawer. The unread indicator remains
        // until the person explicitly dismisses or opens the reply.
      })
    }
  )

  return (
    <div class="pointer-events-none absolute inset-x-0 bottom-4 z-[70] flex justify-center px-4">
      <Show
        when={props.open || props.pending || props.isBusy}
        fallback={
          <button
            type="button"
            class="pointer-events-auto inline-flex h-11 items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground shadow-xl backdrop-blur transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => props.onOpenChange(true)}
            aria-label={
              props.hasUnread
                ? t(msg("Edit this file. Unread assistant reply."))
                : t(msg("Edit this file"))
            }
          >
            <PencilLine class="h-4 w-4 text-primary" />
            <span>
              <T>Edit</T>
            </span>
            <Show when={props.hasUnread}>
              <span
                class="h-1.5 w-1.5 rounded-full bg-current"
                aria-hidden="true"
              />
            </Show>
          </button>
        }
      >
        <div class="pointer-events-auto w-full max-w-2xl">
          <Show when={props.pending}>
            {(pending) => (
              <div class="mb-2">
                <ArtifactAssistantPendingEditCard
                  pending={pending()}
                  isApplying={props.isApplying}
                  compact
                  onApply={props.onApply}
                  onDiscard={props.onDiscard}
                />
              </div>
            )}
          </Show>
          <Show when={props.isBusy && !props.pending}>
            <div class="mx-auto mb-2 w-full max-w-md">
              <MessagePartsRenderer
                parts={props.streamingParts}
                keyPrefix="artifact-assistant-working"
                streamingArgs={props.streamingArgs}
                isMessageStreaming
              />
            </div>
          </Show>
          <div class="flex items-center gap-2">
            <div class="min-w-0 flex-1">
              <ArtifactChatBox
                compact
                disabled={props.disabled}
                isBusy={props.isBusy}
                writeScopeKey={props.writeScopeKey}
                hasUnread={props.hasUnread}
                selectedText={props.selectedText}
                onClearSelectedText={props.onClearSelectedText}
                onOpenHistory={props.onOpenHistory}
                onToggleComposer={() => props.onOpenChange(false)}
                captureSubmissionContext={props.captureSubmissionContext}
                submissionContextStillActive={
                  props.submissionContextStillActive
                }
                onSubmit={props.onSubmit}
              />
            </div>
          </div>
        </div>
      </Show>
    </div>
  )
}

type HippiusBucketPreviewKind =
  | "folder"
  | "image"
  | "pdf"
  | "audio"
  | "html"
  | "text"
  | "file"

const hippiusTextFileExtensions = new Set([
  ".bash",
  ".c",
  ".cpp",
  ".cs",
  ".css",
  ".csv",
  ".env",
  ".go",
  ".h",
  ".hpp",
  ".ini",
  ".java",
  ".js",
  ".json",
  ".jsonl",
  ".jsx",
  ".kt",
  ".log",
  ".md",
  ".markdown",
  ".php",
  ".py",
  ".rb",
  ".rs",
  ".sh",
  ".sql",
  ".swift",
  ".toml",
  ".ts",
  ".tsx",
  ".tsv",
  ".txt",
  ".xml",
  ".yaml",
  ".yml",
  ".zsh",
])

const hippiusObjectPath = (item: HippiusStorageObject) =>
  item.kind === "folder" ? item.prefix : item.key

const hippiusObjectExtension = (item: HippiusStorageObject) => {
  const value = hippiusObjectPath(item).toLowerCase()
  const lastSlash = value.lastIndexOf("/")
  const filename = lastSlash >= 0 ? value.slice(lastSlash + 1) : value
  const lastDot = filename.lastIndexOf(".")
  return lastDot > 0 ? filename.slice(lastDot) : ""
}

const isHippiusObjectHtmlFile = (item: HippiusStorageObject) => {
  const ext = hippiusObjectExtension(item)
  return ext === ".html" || ext === ".htm"
}

const hippiusObjectPreviewKind = (
  item: HippiusStorageObject
): HippiusBucketPreviewKind => {
  if (item.kind === "folder") return "folder"
  const ext = hippiusObjectExtension(item)
  switch (ext) {
    case ".apng":
    case ".avif":
    case ".gif":
    case ".jpg":
    case ".jpeg":
    case ".png":
    case ".svg":
    case ".webp":
      return "image"
    case ".pdf":
      return "pdf"
    case ".aac":
    case ".flac":
    case ".m4a":
    case ".mp3":
    case ".oga":
    case ".ogg":
    case ".wav":
    case ".webm":
      return "audio"
    case ".htm":
    case ".html":
      return "text"
    default:
      return hippiusTextFileExtensions.has(ext) ? "text" : "file"
  }
}

const hippiusObjectArtifactID = (
  bucket: HippiusStorageBucket,
  item: HippiusStorageObject
) => `hippius:${bucket.id}:${item.key}`

export const isLooseHippiusBucketObject = (item: HippiusStorageObject | null) =>
  !!item?.key && !item.key.startsWith("ditto/")

export const shouldShowHippiusObjectOpenAction = (
  item: HippiusStorageObject | null
) => !!item && !isLooseHippiusBucketObject(item)

export const shouldWaitForHippiusNativeRead = (options: {
  hasNativeArtifact: boolean
  hasNativeRead: boolean
  hasBucketRead: boolean
  nativeReadLoading: boolean
}) =>
  options.hasNativeArtifact &&
  !options.hasNativeRead &&
  !options.hasBucketRead &&
  options.nativeReadLoading

export const canBeginHippiusPublish = (options: {
  loading: boolean
  hasNativeArtifact: boolean
}) => !options.loading || options.hasNativeArtifact

/** Room for Smart name, a readable path and the document tools side by side. */
const VIEWER_HEADER_ONE_LINE_WIDTH = 760

/** A 404 with nothing loaded. Content already on screen may hold unsaved edits. */
export const artifactSelectionIsGone = (options: {
  error: unknown
  isFetching: boolean
  hasContent: boolean
}) =>
  !options.isFetching &&
  !options.hasContent &&
  hasErrorStatus(options.error, 404)

export type LoadableQueryData<T> = {
  isLoading: boolean
  isPending: boolean
  isError?: boolean
  isRefetchError?: boolean
  data?: T
}

export const loadedQueryDataOrNull = <T,>(
  query: LoadableQueryData<T>
): T | null =>
  query.isLoading || query.isPending || (query.isError && !query.isRefetchError)
    ? null
    : (query.data ?? null)

const normalizeHippiusFolderPrefix = (prefix: string) => {
  const trimmed = prefix.trim().replace(/^\/+/, "").replace(/\/+$/, "")
  return trimmed ? `${trimmed}/` : ""
}

const hippiusFolderItem = (
  prefix: string,
  source?: HippiusStorageObject
): HippiusStorageObject => {
  const normalizedPrefix = normalizeHippiusFolderPrefix(prefix)
  const folderName = normalizedPrefix
    .slice(0, -1)
    .split("/")
    .filter(Boolean)
    .at(-1)
  return {
    kind: "folder",
    name: source?.name || folderName || normalizedPrefix,
    key: "",
    prefix: normalizedPrefix,
    size: 0,
    etag: "",
    contentType: "",
    contentBytes: 0,
    totalLines: 0,
    artifact: null,
  }
}

const hippiusObjectKeyForGrouping = (key: string) =>
  key.trim().replace(/^\/+/, "")

export const organizeHippiusBucketItemsByPrefix = (
  items: HippiusStorageObject[],
  prefix = ""
): HippiusStorageObject[] => {
  const normalizedPrefix = normalizeHippiusFolderPrefix(prefix)
  const folders = new Map<string, HippiusStorageObject>()
  const files: HippiusStorageObject[] = []
  const seenFiles = new Set<string>()

  const addFolder = (folderPrefix: string, source?: HippiusStorageObject) => {
    const normalizedFolderPrefix = normalizeHippiusFolderPrefix(folderPrefix)
    if (!normalizedFolderPrefix || normalizedFolderPrefix === normalizedPrefix)
      return
    if (!folders.has(normalizedFolderPrefix)) {
      folders.set(
        normalizedFolderPrefix,
        hippiusFolderItem(normalizedFolderPrefix, source)
      )
    }
  }

  for (const item of items) {
    if (item.kind === "folder") {
      const folderPrefix = normalizeHippiusFolderPrefix(item.prefix)
      const remainder = folderPrefix.startsWith(normalizedPrefix)
        ? folderPrefix.slice(normalizedPrefix.length)
        : folderPrefix
      const nextSegment = remainder.split("/").filter(Boolean)[0]
      if (nextSegment) addFolder(`${normalizedPrefix}${nextSegment}/`, item)
      continue
    }

    const key = hippiusObjectKeyForGrouping(item.key)
    if (!key || seenFiles.has(key)) continue
    const remainder = key.startsWith(normalizedPrefix)
      ? key.slice(normalizedPrefix.length)
      : key
    const nextSlash = remainder.indexOf("/")
    if (nextSlash >= 0) {
      const nextSegment = remainder.slice(0, nextSlash)
      if (nextSegment) addFolder(`${normalizedPrefix}${nextSegment}/`)
      continue
    }
    seenFiles.add(key)
    files.push(item)
  }

  return [
    ...[...folders.values()].sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
    ),
    ...files,
  ]
}

export const hippiusBucketItemsForRender = (
  list: HippiusStorageObjectList | null,
  prefix: string,
  queryState: {
    isLoading: boolean
    isPending: boolean
    isFetching?: boolean
  },
  previous: HippiusStorageObject[] | null
): HippiusStorageObject[] | null => {
  if (list) {
    const items = organizeHippiusBucketItemsByPrefix(list.items, prefix)
    if (items.length > 0 || !queryState.isFetching) return items
    return previous ?? null
  }
  if (queryState.isLoading || queryState.isPending) {
    return previous ?? null
  }
  return []
}

const hippiusObjectUpdatedAt = (item: HippiusStorageObject) =>
  item.lastModified instanceof Date &&
  !Number.isNaN(item.lastModified.getTime())
    ? item.lastModified.toISOString()
    : ""

const hippiusObjectFileType = (item: HippiusStorageObject) => {
  if (isHippiusObjectHtmlFile(item)) return "text"
  const ext = hippiusObjectExtension(item).replace(/^\./, "").toLowerCase()
  switch (hippiusObjectPreviewKind(item)) {
    case "html":
      return "html"
    case "pdf":
      return "pdf"
    case "audio":
      return ext || "audio"
    case "image":
      return ext || "image"
    case "text":
      return "markdown"
    case "file":
      return ext || "file"
    case "folder":
      return "folder"
  }
}

const hippiusObjectContentType = (
  item: HippiusStorageObject,
  read?: HippiusStorageObjectRead | null
) => {
  if (isHippiusObjectHtmlFile(item)) return "text/plain"
  if (read?.contentType) return read.contentType
  if (item.contentType) return item.contentType
  const ext = hippiusObjectExtension(item)
  switch (ext) {
    case ".html":
    case ".htm":
      return "text/html"
    case ".md":
    case ".markdown":
      return "text/markdown"
    case ".pdf":
      return "application/pdf"
    case ".json":
    case ".jsonl":
      return "application/json"
    case ".svg":
      return "image/svg+xml"
    case ".png":
      return "image/png"
    case ".jpg":
    case ".jpeg":
      return "image/jpeg"
    case ".gif":
      return "image/gif"
    case ".webp":
      return "image/webp"
    case ".mp3":
      return "audio/mpeg"
    case ".wav":
      return "audio/wav"
    case ".ogg":
    case ".oga":
      return "audio/ogg"
    case ".m4a":
      return "audio/mp4"
    default:
      return hippiusObjectPreviewKind(item) === "text"
        ? "text/plain"
        : "application/octet-stream"
  }
}

const hippiusObjectArtifactType = (item: HippiusStorageObject) => {
  switch (hippiusObjectPreviewKind(item)) {
    case "html":
      return "html"
    case "text":
      return "markdown"
    default:
      return "attachment"
  }
}

type HippiusObjectArtifactOptions = {
  downloadURL?: string
  content?: string
  read?: HippiusStorageObjectRead | null
  artifact?: AgentArtifact | null
  ignoreItemArtifact?: boolean
  totalLines?: number
  totalBytes?: number
  contentType?: string
}

const hippiusObjectDisplayOptions = (
  options: HippiusObjectArtifactOptions = {}
): HippiusObjectArtifactOptions => {
  const {
    artifact: _artifact,
    ignoreItemArtifact: _ignore,
    ...displayOptions
  } = options
  return { ...displayOptions, ignoreItemArtifact: true }
}

const hippiusObjectToArtifact = (
  bucket: HippiusStorageBucket,
  item: HippiusStorageObject,
  options: HippiusObjectArtifactOptions = {}
): AgentArtifact => {
  const updatedAt = hippiusObjectUpdatedAt(item)
  const baseArtifact =
    options.artifact ??
    (options.ignoreItemArtifact ? null : item.artifact) ??
    null
  const content =
    options.content ?? options.read?.content ?? baseArtifact?.content ?? ""
  const downloadURL =
    options.downloadURL ??
    options.read?.downloadURL ??
    baseArtifact?.downloadURL ??
    baseArtifact?.fileURL ??
    ""
  const contentType =
    options.contentType ??
    options.read?.contentType ??
    baseArtifact?.contentType ??
    hippiusObjectContentType(item, options.read)
  const totalLines =
    options.read?.totalLines ??
    options.totalLines ??
    baseArtifact?.totalLines ??
    (item.totalLines || countLines(content))
  const sizeBytes =
    options.read?.totalBytes ??
    options.totalBytes ??
    baseArtifact?.sizeBytes ??
    (item.contentBytes || item.size)
  const metadata = (baseArtifact?.metadata ?? {}) as Record<string, unknown>
  return {
    id: baseArtifact?.id ?? hippiusObjectArtifactID(bucket, item),
    userId: baseArtifact?.userId ?? "",
    agentId: baseArtifact?.agentId ?? `hippius:${bucket.id}`,
    path: baseArtifact?.path || item.key,
    title: baseArtifact?.title || item.name || titleFromPath(item.key),
    artifactType: baseArtifact?.artifactType || hippiusObjectArtifactType(item),
    fileType: baseArtifact?.fileType || hippiusObjectFileType(item),
    contentType,
    content,
    downloadURL,
    fileURL: downloadURL || baseArtifact?.fileURL || "",
    previewURL:
      hippiusObjectPreviewKind(item) === "image"
        ? downloadURL || baseArtifact?.previewURL || ""
        : baseArtifact?.previewURL || "",
    storageKey: baseArtifact?.storageKey || item.key,
    fileID: baseArtifact?.fileID ?? "",
    originalFilename: baseArtifact?.originalFilename || item.name,
    sourcePairID: baseArtifact?.sourcePairID ?? "",
    sourceUserContentID: baseArtifact?.sourceUserContentID ?? null,
    messageRole: baseArtifact?.messageRole ?? "",
    contentIndex: baseArtifact?.contentIndex ?? null,
    metadata: {
      ...metadata,
      source: "hippius",
      external: true,
      hippiusBucketID: bucket.id,
      hippiusBucket: bucket.bucket,
      hippiusBucketName: hippiusBucketLabel(bucket),
      hippiusObjectKey: item.key,
      hippiusObjectETag: item.etag,
      htmlPreviewDisabled: isHippiusObjectHtmlFile(item) || undefined,
    },
    revision: baseArtifact?.revision ?? 0,
    editable: baseArtifact?.editable ?? false,
    sizeBytes,
    totalLines,
    createdAt: baseArtifact?.createdAt || updatedAt,
    updatedAt: baseArtifact?.updatedAt || updatedAt,
  }
}

const HippiusBucketObjectRow: Component<{
  item: HippiusStorageObject
  depth?: number
  expanded: boolean
  onToggle: (prefix: string) => void
}> = (props) => {
  const objectPath = () => hippiusObjectPath(props.item)
  const depth = () => props.depth ?? 0

  return (
    <button
      type="button"
      class="group/folder flex w-full select-none items-center gap-1 rounded-md text-sm font-medium text-foreground transition-colors hover:bg-muted/50"
      style={{
        "padding-left": `${0.5 + depth() * 0.75}rem`,
      }}
      aria-expanded={props.expanded ? "true" : "false"}
      onClick={() => props.onToggle(props.item.prefix)}
      title={objectPath()}
    >
      <span class="flex min-w-0 flex-1 items-center gap-2 rounded-md py-2 pr-2 text-left">
        <Show
          when={props.expanded}
          fallback={
            <ChevronRight class="h-4 w-4 shrink-0 text-muted-foreground" />
          }
        >
          <ChevronDown class="h-4 w-4 shrink-0 text-muted-foreground" />
        </Show>
        <Show
          when={props.expanded}
          fallback={
            <Folder class="h-4 w-4 shrink-0 text-[var(--construction-blue-text)]" />
          }
        >
          <FolderOpen class="h-4 w-4 shrink-0 text-[var(--construction-blue-text)]" />
        </Show>
        <span class="min-w-0 flex-1 truncate">{props.item.name}</span>
      </span>
    </button>
  )
}

type HippiusBucketObjectTreeProps = {
  bucket: HippiusStorageBucket
  items: HippiusStorageObject[]
  selectedObjectKey: string
  selectedObjectURL: string
  selectedObjectContent: string
  selectedObjectRead: HippiusStorageObjectRead | null
  objectArtifactOptions: Record<string, HippiusObjectArtifactOptions>
  expandedFolders: Record<string, boolean>
  bucketBrowserEnabled: boolean
  depth?: number
  onToggleFolder: (prefix: string) => void
  onSelectFile: (item: HippiusStorageObject) => void
}

const hippiusObjectSavedItem = (
  bucket: HippiusStorageBucket,
  item: HippiusStorageObject,
  options?: HippiusObjectArtifactOptions
): SavedItem => ({
  id: hippiusObjectArtifactID(bucket, item),
  artifact: hippiusObjectToArtifact(bucket, item, options),
  timestamp: timestampValue(item.lastModified ?? ""),
})

const HippiusBucketFolderChildren: Component<
  Omit<HippiusBucketObjectTreeProps, "items"> & {
    prefix: string
    searchQuery: string
  }
> = (props) => {
  const childObjectsQuery = useHippiusStorageObjects(
    () => props.prefix,
    () => props.bucket.id,
    () => props.bucketBrowserEnabled
  )
  const [showChildLoading, setShowChildLoading] = createSignal(false)
  const childItems = createMemo<HippiusStorageObject[] | null>(
    (previous = null) => {
      const list = loadedQueryDataOrNull(childObjectsQuery)
      return hippiusBucketItemsForRender(
        list,
        props.prefix,
        {
          isLoading: childObjectsQuery.isLoading,
          isPending: childObjectsQuery.isPending,
          isFetching: childObjectsQuery.isFetching,
        },
        previous
      )
    }
  )
  const visibleChildItems = createMemo(() => {
    const query = props.searchQuery.trim().toLowerCase()
    const items = childItems() ?? []
    if (!query) return items
    return items.filter((item) => {
      const path = item.kind === "folder" ? item.prefix : item.key
      return (
        item.name.toLowerCase().includes(query) ||
        path.toLowerCase().includes(query)
      )
    })
  })
  const depth = () => props.depth ?? 0

  createEffect(
    () => [
      childItems(),
      childObjectsQuery.isLoading,
      childObjectsQuery.isPending,
    ],
    () => {
      if (
        childItems() ||
        (!childObjectsQuery.isLoading && !childObjectsQuery.isPending)
      ) {
        setShowChildLoading(false)
        return
      }

      const timeout = window.setTimeout(() => {
        setShowChildLoading(true)
      }, 180)

      return () => window.clearTimeout(timeout)
    }
  )

  return (
    <Switch>
      <Match
        when={
          !childItems() &&
          showChildLoading() &&
          (childObjectsQuery.isLoading || childObjectsQuery.isPending)
        }
      >
        <div
          class="flex items-center gap-2 py-2 text-xs text-muted-foreground"
          style={{ "padding-left": `${1.5 + depth() * 0.75}rem` }}
        >
          <Loader2 class="h-3.5 w-3.5 animate-spin" />
          <T>Loading folder</T>
        </div>
      </Match>
      <Match when={!childItems() && childObjectsQuery.isError}>
        <button
          type="button"
          class="flex items-center gap-2 rounded-md py-2 text-left text-xs text-destructive hover:bg-muted/50"
          style={{ "padding-left": `${1.5 + depth() * 0.75}rem` }}
          onClick={() => childObjectsQuery.refetch()}
        >
          <AlertCircle class="h-3.5 w-3.5" />
          <T>Folder did not load</T>
        </button>
      </Match>
      <Match when={!!childItems() && visibleChildItems().length === 0}>
        <div
          class="py-2 text-xs text-muted-foreground"
          style={{ "padding-left": `${1.5 + depth() * 0.75}rem` }}
        >
          <T>Empty folder</T>
        </div>
      </Match>
      <Match when={true}>
        <HippiusBucketObjectTree
          bucket={props.bucket}
          items={visibleChildItems()}
          selectedObjectKey={props.selectedObjectKey}
          selectedObjectURL={props.selectedObjectURL}
          selectedObjectContent={props.selectedObjectContent}
          selectedObjectRead={props.selectedObjectRead}
          objectArtifactOptions={props.objectArtifactOptions}
          expandedFolders={props.expandedFolders}
          bucketBrowserEnabled={props.bucketBrowserEnabled}
          depth={depth()}
          onToggleFolder={props.onToggleFolder}
          onSelectFile={props.onSelectFile}
          searchQuery={props.searchQuery}
        />
      </Match>
    </Switch>
  )
}

const HippiusBucketObjectTree: Component<
  HippiusBucketObjectTreeProps & { searchQuery: string }
> = (props) => {
  const depth = () => props.depth ?? 0
  const artifactOptionsForItem = (
    item: HippiusStorageObject
  ): HippiusObjectArtifactOptions => {
    const cached = hippiusObjectDisplayOptions(
      props.objectArtifactOptions[item.key] ?? {}
    )
    if (item.key !== props.selectedObjectKey) return cached
    return {
      ...cached,
      downloadURL: props.selectedObjectURL || cached.downloadURL,
      content:
        props.selectedObjectContent !== ""
          ? props.selectedObjectContent
          : cached.content,
      read: props.selectedObjectRead ?? cached.read,
    }
  }

  return (
    <div class="space-y-1">
      <For each={props.items}>
        {(item) => (
          <Show
            when={item.kind === "folder"}
            fallback={
              <SavedItemListItem
                item={hippiusObjectSavedItem(
                  props.bucket,
                  item,
                  artifactOptionsForItem(item)
                )}
                selected={item.key === props.selectedObjectKey}
                indent={depth()}
                onSelect={() => props.onSelectFile(item)}
              />
            }
          >
            <div>
              <HippiusBucketObjectRow
                item={item}
                depth={depth()}
                expanded={props.expandedFolders[item.prefix] === true}
                onToggle={props.onToggleFolder}
              />
              <Show when={props.expandedFolders[item.prefix] === true}>
                <HippiusBucketFolderChildren
                  bucket={props.bucket}
                  prefix={item.prefix}
                  selectedObjectKey={props.selectedObjectKey}
                  selectedObjectURL={props.selectedObjectURL}
                  selectedObjectContent={props.selectedObjectContent}
                  selectedObjectRead={props.selectedObjectRead}
                  objectArtifactOptions={props.objectArtifactOptions}
                  expandedFolders={props.expandedFolders}
                  bucketBrowserEnabled={props.bucketBrowserEnabled}
                  depth={depth() + 1}
                  onToggleFolder={props.onToggleFolder}
                  onSelectFile={props.onSelectFile}
                  searchQuery={props.searchQuery}
                />
              </Show>
            </div>
          </Show>
        )}
      </For>
    </div>
  )
}

export type HippiusBucketViewerRead = Pick<
  AgentArtifactReadResult,
  "content" | "revision" | "truncated" | "attachment"
>

export const hippiusBucketViewerRead = (
  nativeRead: AgentArtifactReadResult | null | undefined,
  bucketRead: HippiusStorageObjectRead | null | undefined
): Partial<HippiusBucketViewerRead> | null => {
  if (nativeRead) return nativeRead
  if (!bucketRead) return null
  return {
    content: bucketRead.content,
    truncated: bucketRead.truncated,
  }
}

export const HippiusBucketArtifactViewer: Component<{
  bucket: HippiusStorageBucket
  artifact: AgentArtifact | null
  nativeArtifact: AgentArtifact | null
  read: Partial<HippiusBucketViewerRead> | null
  content: string
  loading: boolean
  error: Error | null
  ensuringArtifact: boolean
  showOpenAction: boolean
  deleting: boolean
  confirmDelete: boolean
  onOpen: () => void
  onDelete: () => void
  onCancelDelete: () => void
  onRetry: () => void
  onEnsureArtifact: () => Promise<AgentArtifact | null>
  onSaved: (artifact: AgentArtifact, content: string) => void
  canDownloadAudio?: boolean
}> = (props) => {
  const t = useT()
  const updateContent = useUpdateAgentArtifactContent()
  const publishShare = usePublishAgentArtifactShare()
  const unpublishShare = useUnpublishAgentArtifactShare()
  const actionArtifact = () => props.nativeArtifact
  const shareQuery = useAgentArtifactShare(
    () => actionArtifact()?.agentId ?? "",
    () => actionArtifact()?.id ?? null,
    () =>
      !!actionArtifact() &&
      !props.loading &&
      !props.error &&
      canPublishArtifact(actionArtifact()!)
  )
  const [draftContent, setDraftContent] = createSignal("")
  const [loadedSignature, setLoadedSignature] = createSignal("")
  const [showBodyLoading, setShowBodyLoading] = createSignal(false)
  const [viewMode, setViewMode] = createSignal<ViewMode>("preview")
  const audioKgID = useActiveGraphKgID()
  const [serverAudioCanDownload, setServerAudioCanDownload] = createSignal<
    boolean | null
  >(null)
  createEffect(
    () => [props.artifact?.id, props.artifact?.agentId, audioKgID()],
    () => {
      setServerAudioCanDownload(null)
    }
  )
  const effectiveCanDownloadAudio = () =>
    serverAudioCanDownload() ?? props.canDownloadAudio === true
  const savedContent = () => props.read?.content ?? props.content
  const currentRevision = () =>
    props.read?.revision ??
    actionArtifact()?.revision ??
    props.artifact?.revision ??
    0
  let viewedArtifactId = ""

  const shouldAutoEditArtifact = (artifact: AgentArtifact) =>
    artifact.editable &&
    !isGeneratedPdfArtifact(artifact) &&
    !isHtmlArtifact(artifact) &&
    !isCsvArtifact(artifact) &&
    !isHtmlWrappedArtifact(artifact, draftContent())
  const activeViewMode = (artifact: AgentArtifact): ViewMode =>
    shouldAutoEditArtifact(artifact) ? "edit" : viewMode()
  // The draft is filled by an effect whose writes can be held while a fetch
  // runs. Until then it is empty or still holds the previous file.
  const draftIsLoaded = () =>
    !!props.artifact && loadedSignature().startsWith(`${props.artifact.id}:`)
  const isDirty = () =>
    !!actionArtifact()?.editable &&
    draftIsLoaded() &&
    draftContent() !== savedContent()
  const isSaving = () => updateContent.isPending
  const canStartEdit = () =>
    !!props.artifact &&
    !props.read?.truncated &&
    canReadArtifactContent(props.artifact, draftContent())
  const canEdit = () => canStartEdit() && !!actionArtifact()?.editable
  const openURL = () =>
    props.artifact
      ? getArtifactOpenURL(props.artifact, props.read?.attachment)
      : ""
  const share = () => {
    const state = loadedQueryDataOrNull(shareQuery)
    if (!state || state.artifactId !== actionArtifact()?.id) return null
    return state
  }
  const shareBusy = () =>
    publishShare.isPending || unpublishShare.isPending || props.ensuringArtifact
  const bodyLoading = () => props.loading && showBodyLoading()

  const artifactDownloadName = (artifact: AgentArtifact) =>
    artifact.originalFilename || artifact.path || artifact.title || "artifact"

  const save = async (options?: { auto?: boolean }) => {
    const artifact = actionArtifact() ?? (await props.onEnsureArtifact())
    if (!artifact || !artifact.editable || !isDirty() || isSaving()) return
    if (props.read?.truncated) {
      toast.error(t(msg("Cannot save a truncated file")))
      return
    }
    const viewedId = props.artifact?.id ?? artifact.id
    try {
      const updated = await updateContent.mutate({
        agentId: artifact.agentId,
        artifactId: artifact.id,
        content: draftContent(),
        baseRevision: currentRevision(),
        silent: options?.auto,
      })
      props.onSaved(updated, draftContent())
      setLoadedSignature(
        `${viewedId}:${updated.revision}:${draftContent().length}`
      )
    } catch (error) {
      console.error("Failed to save Hippius artifact:", error)
    }
  }

  const toggleEditMode = async () => {
    if (viewMode() === "edit") {
      setViewMode("preview")
      return
    }
    if (!canStartEdit() || props.loading || props.ensuringArtifact) return
    const artifact = await props.onEnsureArtifact()
    if (!artifact) return
    if (!artifact.editable) {
      toast.error(t(msg("This file type is not editable")))
      return
    }
    setViewMode("edit")
  }

  const flushAutosave = () => {
    if (!isDirty() || isSaving() || props.loading || props.read?.truncated)
      return
    void save({ auto: true })
  }

  onSettled(() => {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return
    }

    const handleBeforeUnload = () => flushAutosave()
    const handlePageHide = () => flushAutosave()
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushAutosave()
      }
    }

    window.addEventListener("beforeunload", handleBeforeUnload)
    window.addEventListener("pagehide", handlePageHide)
    document.addEventListener("visibilitychange", handleVisibilityChange)

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload)
      window.removeEventListener("pagehide", handlePageHide)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
    }
  })

  const downloadMarkdown = (artifact: AgentArtifact) => {
    downloadBlob(
      new Blob([draftContent()], { type: "text/markdown;charset=utf-8" }),
      filenameWithExtension(artifactDownloadName(artifact), "md")
    )
    track("artifacts", {
      action: "download_hippius_markdown",
      type: artifact.artifactType,
    })
  }

  const downloadCsv = (artifact: AgentArtifact) => {
    saveCsvFile(
      artifact,
      extractCsvBody(draftContent()),
      artifactDownloadName(artifact)
    )
    track("artifacts", {
      action: "download_hippius_csv",
      type: artifact.artifactType,
    })
  }

  const askForExternalImages = useExternalImageConsent()
  const downloadPdf = async (artifact: AgentArtifact) => {
    try {
      const content = draftContent()
      const blob = await markdownToPdfBlob(
        content,
        artifact.title || artifact.path,
        { includeExternalImages: await askForExternalImages(content) }
      )
      downloadBlob(
        blob,
        filenameWithExtension(artifactDownloadName(artifact), "pdf")
      )
      track("artifacts", {
        action: "download_hippius_pdf",
        type: artifact.artifactType,
      })
    } catch (error) {
      console.error("Failed to download Hippius artifact PDF:", error)
      toast.error(t(msg("Failed to download PDF")))
    }
  }

  const fileDownload = useArtifactFileDownload({ entry: "hippius_viewer" })

  const copyLink = async (url: string) => {
    if (!url) return
    if (await copyTextToClipboard(url)) {
      toast.success(t(msg("Link copied")))
    } else {
      toast.error(t(msg("Failed to copy link")))
    }
  }

  const publishAs = async (visibility: ShareVisibility, handle?: string) => {
    const existingArtifact = actionArtifact()
    if (
      !canBeginHippiusPublish({
        loading: props.loading,
        hasNativeArtifact: !!existingArtifact,
      })
    ) {
      return null
    }
    const artifact = existingArtifact ?? (await props.onEnsureArtifact())
    if (!artifact) return null
    try {
      const state = await publishShare.mutate({
        agentId: artifact.agentId,
        artifactId: artifact.id,
        visibility,
        handle,
      })
      if (visibility === "public" && state.publicUrl) {
        await copyLink(state.publicUrl)
      } else if (visibility === "friends") {
        toast.success(t(msg("Shared with all friends")))
      } else {
        toast.success(t(msg("Published")))
      }
      return state
    } catch (error) {
      // A refused handle goes back to the identity dialog to show inline.
      if (handle && handleRefusalMessage(error)) throw error
      notifyError(error, t, {
        operation: t(msg("Couldn't publish")),
        where: "Artifacts › Publish",
      })
      return null
    }
  }

  const unpublish = async () => {
    const artifact = actionArtifact()
    if (!artifact) return
    try {
      await unpublishShare.mutate({
        agentId: artifact.agentId,
        artifactId: artifact.id,
      })
      toast.success(t(msg("Share link turned off")))
    } catch (error) {
      console.error("Failed to unpublish Hippius artifact:", error)
      toast.error(getErrorMessage(error))
    }
  }

  createEffect(
    () => [
      props.artifact,
      props.loading,
      savedContent(),
      draftContent(),
      loadedSignature(),
      currentRevision(),
      updateContent.isPending,
    ],
    () => {
      const artifact = props.artifact
      if (!artifact) {
        setDraftContent("")
        setLoadedSignature("")
        setViewMode("preview")
        viewedArtifactId = ""
        return
      }
      if (artifact.id !== viewedArtifactId) {
        viewedArtifactId = artifact.id
        setViewMode("preview")
        if (props.loading && savedContent() === "" && draftContent() !== "") {
          setLoadedSignature(`${artifact.id}:${currentRevision()}:pending`)
          return
        }
      }
      const signature = `${artifact.id}:${currentRevision()}:${savedContent().length}`
      if (signature !== loadedSignature() && !updateContent.isPending) {
        setDraftContent(savedContent())
        setLoadedSignature(signature)
      }
    }
  )

  createEffect(
    () => props.loading,
    () => {
      if (!props.loading) {
        setShowBodyLoading(false)
        return
      }

      const timeout = window.setTimeout(() => {
        setShowBodyLoading(true)
      }, 180)

      return () => window.clearTimeout(timeout)
    }
  )

  createEffect(
    () => [
      isDirty(),
      isSaving(),
      props.loading,
      props.read?.truncated,
      actionArtifact()?.editable,
    ],
    () => {
      if (
        !isDirty() ||
        isSaving() ||
        props.loading ||
        props.read?.truncated ||
        !actionArtifact()?.editable
      ) {
        return
      }

      let cancelIdleSave = () => {}
      const timeout = window.setTimeout(() => {
        cancelIdleSave = scheduleIdleTask(() => {
          void save({ auto: true })
        })
      }, artifactAutosaveDelayMs)

      return () => {
        window.clearTimeout(timeout)
        cancelIdleSave()
      }
    }
  )

  return (
    <section class="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <Show
        when={props.artifact}
        fallback={
          <Show
            when={props.loading}
            fallback={
              <div class="flex h-full flex-col items-center justify-start gap-3 p-10 pt-32 text-center">
                <div class="flex h-14 w-14 items-center justify-center rounded-lg border border-border bg-muted/20 text-muted-foreground">
                  <SplitSquareHorizontal class="h-7 w-7" />
                </div>
                <p class="text-sm font-semibold">
                  <T>Pick a file to preview</T>
                </p>
                <p class="max-w-xs text-xs leading-5 text-muted-foreground">
                  <T>
                    Select a file from{" "}
                    <Var>{hippiusBucketLabel(props.bucket)}</Var>.
                  </T>
                </p>
              </div>
            }
          >
            <div class="flex h-full min-h-[360px] items-center justify-center gap-3 text-sm text-muted-foreground">
              <Loader2 class="h-5 w-5 animate-spin" />
              <T>Loading file…</T>
            </div>
          </Show>
        }
      >
        {(artifact) => {
          return (
            <>
              <div class="flex shrink-0 border-b border-border/70 px-3 py-0 md:h-[52px] md:items-center md:px-4">
                <div class="flex min-w-0 flex-1 items-center gap-2 text-[11px] leading-4 text-muted-foreground">
                  <Dynamic
                    component={getArtifactIcon(artifact())}
                    class="hidden h-4 w-4 text-primary md:block"
                  />
                  <div class="hidden min-w-0 flex-1 md:block">
                    <h3 class="max-w-[48rem] truncate font-mono text-sm font-semibold leading-5 text-foreground">
                      {artifact().title || artifact().path}
                    </h3>
                    <p class="truncate font-mono text-[11px] leading-4 text-muted-foreground">
                      {artifact().path}
                    </p>
                  </div>
                  <span class="hidden shrink-0 rounded border border-border bg-muted/30 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:inline">
                    {getArtifactKindLabel(artifact(), props.read?.attachment)}
                  </span>
                </div>
                <Show when={canEdit() && isDirty()}>
                  <Button
                    size="sm"
                    variant={isDirty() ? "default" : "ghost"}
                    class="hidden h-8 min-w-0 px-2 text-xs md:inline-flex md:h-7"
                    onClick={() => void save({ auto: false })}
                    disabled={!isDirty() || isSaving() || props.loading}
                  >
                    <Show
                      when={!isSaving()}
                      fallback={<Loader2 class="h-4 w-4 animate-spin" />}
                    >
                      <Check class="h-4 w-4" />
                    </Show>
                    <span class="hidden md:inline">
                      {isDirty() ? <T>Save</T> : <T>Saved</T>}
                    </span>
                  </Button>
                </Show>
                <Show
                  when={
                    canStartEdit() &&
                    artifact() &&
                    !shouldAutoEditArtifact(artifact())
                  }
                >
                  <ArtifactHeaderAction
                    label={
                      viewMode() === "edit" ? t(msg("Preview")) : t(msg("Edit"))
                    }
                    onClick={() => void toggleEditMode()}
                    disabled={
                      (props.loading && !draftContent()) ||
                      props.ensuringArtifact
                    }
                  >
                    <Show
                      when={!props.ensuringArtifact}
                      fallback={<Loader2 class="h-4 w-4 animate-spin" />}
                    >
                      <PencilLine class="h-4 w-4" />
                    </Show>
                  </ArtifactHeaderAction>
                </Show>
                <Show
                  when={canDownloadMarkdownArtifact(artifact(), draftContent())}
                >
                  <ArtifactHeaderAction
                    label={t(msg("Download markdown"))}
                    onClick={() => downloadMarkdown(artifact())}
                  >
                    <Download class="h-4 w-4" />
                  </ArtifactHeaderAction>
                  <ArtifactHeaderAction
                    label={t(msg("Download PDF"))}
                    onClick={() => void downloadPdf(artifact())}
                  >
                    <FileText class="h-4 w-4" />
                  </ArtifactHeaderAction>
                </Show>
                <Show when={canDownloadCsvArtifact(artifact(), draftContent())}>
                  <ArtifactHeaderAction
                    label={t(msg("Download CSV"))}
                    onClick={() => downloadCsv(artifact())}
                  >
                    <Download class="h-4 w-4" />
                  </ArtifactHeaderAction>
                </Show>
                {/* The displayed row keeps a synthetic `hippius:` id the content
                    route cannot serve; only its saved artifact downloads. */}
                <Show when={actionArtifact()}>
                  {(source) => (
                    <Show
                      when={
                        canDownloadArtifactFile(source(), draftContent()) &&
                        (!isAudioArtifact(artifact()) ||
                          effectiveCanDownloadAudio())
                      }
                    >
                      <ArtifactHeaderAction
                        label={t(msg("Download file"))}
                        onClick={() => void fileDownload.download(source())}
                        disabled={
                          props.loading || fileDownload.downloading(source().id)
                        }
                      >
                        <Download class="h-4 w-4" />
                      </ArtifactHeaderAction>
                    </Show>
                  )}
                </Show>
                <Show
                  when={
                    !props.loading &&
                    !props.error &&
                    canPublishArtifact(artifact())
                  }
                >
                  <div class="relative hidden md:block">
                    <ShareVisibilityControl
                      canPublish={
                        !props.loading &&
                        !props.error &&
                        canPublishArtifact(artifact())
                      }
                      busy={shareBusy() || props.loading}
                      published={share()?.published ?? false}
                      visibility={share()?.visibility ?? ""}
                      publicUrl={share()?.publicUrl ?? ""}
                      shareId={share()?.shareId ?? ""}
                      ownerType={share()?.ownerType}
                      ownerName={share()?.ownerName}
                      canonicalHandle={share()?.canonicalHandle}
                      customHandle={share()?.customHandle}
                      canManagePublicHandle={
                        share()?.canManagePublicHandle ?? false
                      }
                      onPublish={publishAs}
                      onUnpublish={unpublish}
                      onCopyLink={(url) => void copyLink(url)}
                    />
                  </div>
                </Show>
                <Show
                  when={
                    props.showOpenAction &&
                    openURL() &&
                    (!isAudioArtifact(artifact()) ||
                      effectiveCanDownloadAudio())
                  }
                >
                  <Button
                    size="sm"
                    variant="ghost"
                    class="hidden h-8 min-w-0 px-1 text-xs md:inline-flex md:h-7 md:shrink-0 md:px-2"
                    onClick={props.onOpen}
                    aria-label={t(msg("Open"))}
                  >
                    <ExternalLink class="h-4 w-4 text-primary" />
                    <span class="hidden md:inline">
                      <T>Open</T>
                    </span>
                  </Button>
                </Show>
                <ArtifactHeaderAction
                  label={
                    props.confirmDelete
                      ? t(msg("Confirm delete"))
                      : t(msg("Delete file"))
                  }
                  variant={props.confirmDelete ? "destructive" : "ghost"}
                  onClick={props.onDelete}
                  disabled={props.deleting}
                >
                  <Show
                    when={props.deleting}
                    fallback={
                      <Trash2
                        class={cn(
                          "h-4 w-4",
                          !props.confirmDelete && "text-destructive"
                        )}
                      />
                    }
                  >
                    <Loader2 class="h-4 w-4 animate-spin" />
                  </Show>
                </ArtifactHeaderAction>
                <Show when={props.confirmDelete && !props.deleting}>
                  <ArtifactHeaderAction
                    label={t(msg("Cancel delete"))}
                    onClick={props.onCancelDelete}
                  >
                    <X class="h-4 w-4" />
                  </ArtifactHeaderAction>
                </Show>
                <Show when={props.loading}>
                  <span class="ml-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground">
                    <Loader2 class="h-4 w-4 animate-spin" />
                  </span>
                </Show>
              </div>
              <div class="min-h-0 flex-1 overflow-hidden">
                <Switch>
                  <Match when={props.error}>
                    <div class="flex h-full min-h-[360px] flex-col items-center justify-center gap-3 p-8 text-center">
                      <AlertCircle class="h-8 w-8 text-destructive" />
                      <div>
                        <p class="text-sm font-medium">
                          <T>Content did not load</T>
                        </p>
                        <p class="mt-1 max-w-sm text-xs text-muted-foreground">
                          <T>Ditto could not read this Hippius bucket file.</T>
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={props.onRetry}
                      >
                        <RefreshCw class="h-4 w-4" />
                        <T>Try again</T>
                      </Button>
                    </div>
                  </Match>
                  <Match
                    when={
                      bodyLoading() &&
                      (!openURL() ||
                        isHtmlArtifact(artifact()) ||
                        (canReadArtifactContent(artifact(), draftContent()) &&
                          !draftContent()))
                    }
                  >
                    <div class="flex h-full min-h-[360px] items-center justify-center gap-3 text-sm text-muted-foreground">
                      <Loader2 class="h-5 w-5 animate-spin" />
                      <T>Loading file…</T>
                    </div>
                  </Match>
                  <Match when={true}>
                    <ArtifactBody
                      artifact={artifact()}
                      contentArtifact={actionArtifact()}
                      readLoading={
                        (bodyLoading() && !draftContent()) ||
                        (!props.loading && !draftIsLoaded())
                      }
                      readError={props.error}
                      viewMode={activeViewMode(artifact())}
                      content={draftContent()}
                      attachment={props.read?.attachment}
                      setContent={setDraftContent}
                      onSave={() => save({ auto: false })}
                      editorRestoreToken={0}
                      imageHydrationToken={0}
                      editorFocusToken={0}
                      canEdit={
                        canEdit() && activeViewMode(artifact()) === "edit"
                      }
                      canDownloadAudio={effectiveCanDownloadAudio()}
                      canManageSpaceIngest={props.canDownloadAudio === true}
                      onAudioCanDownloadChange={(canDownload) =>
                        setServerAudioCanDownload(
                          actionArtifact() ? canDownload : null
                        )
                      }
                      twoPane
                      readerMode={false}
                    />
                  </Match>
                </Switch>
              </div>
            </>
          )
        }}
      </Show>
    </section>
  )
}

const HippiusBucketWorkspace: Component<{
  bucket: HippiusStorageBucket
  searchQuery: string
  onSearchQueryChange: (value: string) => void
  hideSearchInput?: boolean
  browserPaneWidth?: string
  canDownloadAudio?: boolean
}> = (props) => {
  const t = useT()
  const [bucketPrefix, setBucketPrefix] = createSignal("")
  const [selectedObjectKey, setSelectedObjectKey] = createSignal("")
  const [selectedObjectItem, setSelectedObjectItem] =
    createSignal<HippiusStorageObject | null>(null)
  const [selectedObjectURL, setSelectedObjectURL] = createSignal("")
  const [selectedObjectContent, setSelectedObjectContent] = createSignal("")
  const [selectedObjectRead, setSelectedObjectRead] =
    createSignal<HippiusStorageObjectRead | null>(null)
  const [selectedAdoptedArtifact, setSelectedAdoptedArtifact] =
    createSignal<AgentArtifact | null>(null)
  const [objectArtifactOptions, setObjectArtifactOptions] = createSignal<
    Record<string, HippiusObjectArtifactOptions>
  >({})
  const [selectedObjectLoading, setSelectedObjectLoading] = createSignal(false)
  const [selectedObjectError, setSelectedObjectError] =
    createSignal<Error | null>(null)
  const [expandedBucketFolders, setExpandedBucketFolders] = createSignal<
    Record<string, boolean>
  >({})
  const [confirmDeleteObjectKey, setConfirmDeleteObjectKey] = createSignal("")
  const adoptObjectMutation = useAdoptHippiusStorageObject()
  const readObjectMutation = useReadHippiusStorageObject()
  const deleteObjectMutation = useDeleteHippiusStorageObject()
  const deleteArtifactMutation = useDeleteAgentArtifact()
  const adoptedArtifactAgentId = () => selectedAdoptedArtifact()?.agentId ?? ""
  const adoptedArtifactId = () => selectedAdoptedArtifact()?.id ?? null
  const adoptedReadQuery = useAgentArtifactRead(
    adoptedArtifactAgentId,
    adoptedArtifactId,
    () => {
      const artifact = selectedAdoptedArtifact()
      if (!artifact) return false
      return (
        canReadArtifactContent(artifact, artifact.content) ||
        isImageArtifact(artifact) ||
        artifact.artifactType === "attachment" ||
        isAudioArtifact(artifact)
      )
    }
  )
  const bucketBrowserEnabled = () => !!props.bucket.enabled
  const bucketObjectsQuery = useHippiusStorageObjects(
    bucketPrefix,
    () => props.bucket.id,
    bucketBrowserEnabled
  )
  const bucketObjectList = createMemo(() =>
    loadedQueryDataOrNull(bucketObjectsQuery)
  )
  const bucketObjectItems = createMemo<HippiusStorageObject[] | null>(
    (previous = null) => {
      const list = bucketObjectList()
      return hippiusBucketItemsForRender(
        list,
        bucketPrefix(),
        {
          isLoading: bucketObjectsQuery.isLoading,
          isPending: bucketObjectsQuery.isPending,
          isFetching: bucketObjectsQuery.isFetching,
        },
        previous
      )
    }
  )
  const bucketBreadcrumbs = createMemo(() => {
    const normalized = bucketPrefix().replace(/\/+$/, "")
    if (!normalized) return []
    const parts = normalized.split("/").filter(Boolean)
    return parts.map((name, index) => ({
      name,
      prefix: `${parts.slice(0, index + 1).join("/")}/`,
    }))
  })
  const visibleObjects = createMemo(() => {
    const query = props.searchQuery.trim().toLowerCase()
    const items = bucketObjectItems() ?? []
    if (!query) return items
    return items.filter((item) => {
      const path = item.kind === "folder" ? item.prefix : item.key
      return (
        item.name.toLowerCase().includes(query) ||
        path.toLowerCase().includes(query)
      )
    })
  })
  const selectedObject = createMemo(() => {
    const key = selectedObjectKey()
    if (!key) return null
    const selectedItem = selectedObjectItem()
    const listedItem = (bucketObjectItems() ?? []).find(
      (item) => item.kind === "file" && item.key === key
    )
    if (selectedItem?.kind === "file" && selectedItem.key === key) {
      return listedItem
        ? {
            ...selectedItem,
            ...listedItem,
            artifact: selectedItem.artifact ?? listedItem.artifact ?? null,
          }
        : selectedItem
    }
    return listedItem ?? null
  })
  const mergeObjectArtifactOptions = (
    key: string,
    next: HippiusObjectArtifactOptions
  ) => {
    if (!key) return
    setObjectArtifactOptions((current) => ({
      ...current,
      [key]: {
        ...(current[key] ?? {}),
        ...Object.fromEntries(
          Object.entries(next).filter(([, value]) => value !== undefined)
        ),
      },
    }))
  }
  const selectedListingArtifact = createMemo(() => {
    const item = selectedObject()
    if (!item) return null
    // Keep the visible bucket document identity stable. Lazy adoption attaches a
    // native artifact for actions/read/write, but swapping the rendered artifact
    // from the synthetic bucket item to the adopted UUID resets the viewer.
    return hippiusObjectToArtifact(
      props.bucket,
      item,
      hippiusObjectDisplayOptions(objectArtifactOptions()[item.key] ?? {})
    )
  })
  const selectedNativeArtifact = createMemo(() => {
    const key = selectedObjectKey()
    return (
      selectedAdoptedArtifact() ??
      (key ? objectArtifactOptions()[key]?.artifact : null) ??
      selectedObject()?.artifact ??
      null
    )
  })
  const selectedArtifact = createMemo(() => {
    return selectedListingArtifact()
  })
  const selectedRead = createMemo(() => {
    const read = loadedQueryDataOrNull(adoptedReadQuery)
    if (read && read.artifact.id === selectedNativeArtifact()?.id) return read
    return null
  })
  const selectedViewerRead =
    createMemo<Partial<HippiusBucketViewerRead> | null>(() =>
      hippiusBucketViewerRead(selectedRead(), selectedObjectRead())
    )
  const selectedContent = createMemo(
    () => selectedRead()?.content ?? selectedObjectContent()
  )
  const selectedLoading = createMemo(
    () =>
      selectedObjectLoading() ||
      shouldWaitForHippiusNativeRead({
        hasNativeArtifact: !!selectedNativeArtifact(),
        hasNativeRead: !!selectedRead(),
        hasBucketRead: !!selectedObjectRead(),
        nativeReadLoading:
          adoptedReadQuery.isLoading || adoptedReadQuery.isPending,
      })
  )
  const selectedError = createMemo(() => {
    const readError =
      adoptedReadQuery.error instanceof Error ? adoptedReadQuery.error : null
    return selectedObjectError() ?? readError
  })

  let loadSequence = 0
  const resetSelectedObject = () => {
    loadSequence += 1
    setSelectedObjectKey("")
    setSelectedObjectItem(null)
    setSelectedObjectURL("")
    setSelectedObjectContent("")
    setSelectedObjectRead(null)
    setSelectedAdoptedArtifact(null)
    setSelectedObjectLoading(false)
    setSelectedObjectError(null)
    setConfirmDeleteObjectKey("")
  }
  const navigateToPrefix = (prefix: string) => {
    setBucketPrefix(prefix)
    setExpandedBucketFolders({})
    resetSelectedObject()
  }
  const toggleBucketFolder = (prefix: string) => {
    setExpandedBucketFolders((current) => ({
      ...current,
      [prefix]: !current[prefix],
    }))
  }

  const loadSelectedObject = async (item = selectedObject()) => {
    if (!item?.key) return ""
    const requestID = ++loadSequence
    setSelectedObjectLoading(true)
    setSelectedObjectError(null)
    let readFailed: Error | null = null
    try {
      const read = await readObjectMutation.mutate({
        key: item.key,
        bucketID: props.bucket.id,
        startLine: 1,
        endLine: 1_000_000,
      })
      if (requestID !== loadSequence) return ""
      mergeObjectArtifactOptions(item.key, {
        read,
        downloadURL: read.downloadURL,
        content: read.content,
        totalLines: read.totalLines,
        totalBytes: read.totalBytes,
        contentType: read.contentType,
      })

      setSelectedObjectRead(read)
      setSelectedObjectURL(read.downloadURL)
      setSelectedObjectContent(read.content ?? "")

      return read.downloadURL || ""
    } catch (error) {
      readFailed =
        error instanceof Error ? error : new Error("Failed to read file")
      console.error("Failed to read Hippius file:", readFailed)
      if (requestID === loadSequence) {
        setSelectedObjectError(readFailed)
        setSelectedObjectURL("")
        setSelectedObjectContent("")
        setSelectedObjectRead(null)
      }
      return ""
    } finally {
      if (requestID === loadSequence) {
        setSelectedObjectLoading(false)
      }
    }
  }

  let adoptPromise: Promise<AgentArtifact | null> | null = null
  const ensureSelectedAdoptedArtifact =
    async (): Promise<AgentArtifact | null> => {
      const existing = selectedAdoptedArtifact()
      if (existing) return existing
      if (adoptPromise) return adoptPromise
      const item = selectedObject()
      if (!item?.key) return null
      const itemKey = item.key
      const requestID = loadSequence
      adoptPromise = adoptObjectMutation
        .mutate({
          key: itemKey,
          bucketID: props.bucket.id,
        })
        .then((artifact) => {
          if (requestID !== loadSequence || selectedObjectKey() !== itemKey) {
            return null
          }
          const openURL = getArtifactOpenURL(artifact)
          const cached = objectArtifactOptions()[itemKey] ?? {}
          mergeObjectArtifactOptions(itemKey, {
            artifact,
            downloadURL: openURL || cached.downloadURL,
            content: artifact.content || cached.content,
            totalLines: artifact.totalLines || cached.totalLines,
            totalBytes: artifact.sizeBytes || cached.totalBytes,
            contentType: artifact.contentType || cached.contentType,
          })

          setSelectedAdoptedArtifact(artifact)
          if (!selectedObjectURL()) {
            setSelectedObjectURL(openURL || cached.downloadURL || "")
          }
          if (!selectedObjectContent()) {
            setSelectedObjectContent(artifact.content || cached.content || "")
          }

          return artifact
        })
        .catch((error) => {
          const adoptError =
            error instanceof Error ? error : new Error("Failed to adopt file")
          console.error("Failed to adopt Hippius file:", adoptError)
          toast.error(getErrorMessage(adoptError))
          return null
        })
        .finally(() => {
          adoptPromise = null
        })
      return adoptPromise
    }

  const selectBucketObject = (item: HippiusStorageObject) => {
    if (item.kind === "folder") {
      toggleBucketFolder(item.prefix)
      return
    }
    if (!item.key) return
    const detachedItem = snapshot(item)
    const sameObject = detachedItem.key === selectedObjectKey()
    let nativeArtifact: AgentArtifact | null =
      objectArtifactOptions()[detachedItem.key]?.artifact ??
      detachedItem.artifact ??
      (sameObject ? selectedAdoptedArtifact() : null)

    setConfirmDeleteObjectKey("")
    setSelectedObjectItem(detachedItem)
    if (!sameObject) {
      const cached = objectArtifactOptions()[detachedItem.key] ?? {}
      setSelectedObjectKey(detachedItem.key)
      nativeArtifact =
        cached.artifact ?? detachedItem.artifact ?? nativeArtifact
      if (nativeArtifact) {
        nativeArtifact = snapshot(nativeArtifact)
        mergeObjectArtifactOptions(detachedItem.key, {
          artifact: nativeArtifact,
          content: nativeArtifact.content || cached.content,
          totalLines: nativeArtifact.totalLines || cached.totalLines,
          totalBytes: nativeArtifact.sizeBytes || cached.totalBytes,
          contentType: nativeArtifact.contentType || cached.contentType,
          downloadURL: getArtifactOpenURL(nativeArtifact) || cached.downloadURL,
        })
      }
      setSelectedObjectURL(
        cached.downloadURL ||
          (nativeArtifact ? getArtifactOpenURL(nativeArtifact) : "")
      )
      setSelectedObjectContent(cached.content ?? nativeArtifact?.content ?? "")
      setSelectedObjectRead(cached.read ?? null)
      setSelectedAdoptedArtifact(nativeArtifact)
      setSelectedObjectError(null)
    }

    if (!nativeArtifact) {
      void loadSelectedObject(detachedItem)
    }
  }

  const openSelectedObject = async () => {
    const item = selectedObject()
    if (!item?.key) return
    const artifact = selectedArtifact()
    const downloadURL =
      (artifact ? getArtifactOpenURL(artifact) : "") ||
      getAttachmentOpenURL(selectedRead()?.attachment) ||
      selectedObjectURL() ||
      (await loadSelectedObject(item))
    if (!downloadURL) {
      toast.error(t(msg("Failed to open Hippius file")))
      return
    }
    const safeURL = safeExternalOpenURL(downloadURL)
    if (!safeURL) {
      toast.error(t(msg("Blocked unsafe Hippius file URL")))
      return
    }
    window.open(safeURL, "_blank", "noopener,noreferrer")
    track("artifacts", { action: "open_hippius_file" })
  }

  const deleteSelectedObject = async () => {
    const item = selectedObject()
    if (
      !item?.key ||
      deleteObjectMutation.isPending ||
      deleteArtifactMutation.isPending
    )
      return
    if (confirmDeleteObjectKey() !== item.key) {
      setConfirmDeleteObjectKey(item.key)
      return
    }
    try {
      const artifact = selectedAdoptedArtifact()
      if (artifact) {
        await deleteArtifactMutation.mutate({
          agentId: artifact.agentId,
          artifactId: artifact.id,
        })
      } else {
        await deleteObjectMutation.mutate({
          key: item.key,
          bucketID: props.bucket.id,
        })
      }
      toast.success(t(msg("Deleted file from Hippius bucket")))
      track("artifacts", { action: "delete_hippius_file" })
      setObjectArtifactOptions((current) => {
        const { [item.key]: _deleted, ...rest } = current
        return rest
      })
      resetSelectedObject()
      await bucketObjectsQuery.refetch()
    } catch (error) {
      console.error("Failed to delete Hippius file:", error)
      toast.error(getErrorMessage(error))
    }
  }

  const handleObjectSaved = (artifact: AgentArtifact, content: string) => {
    const key = selectedObjectKey()
    if (!key) return
    const totalLines = countLines(content)
    mergeObjectArtifactOptions(key, {
      artifact,
      content,
      totalLines,
      totalBytes: new TextEncoder().encode(content).length,
      contentType: artifact.contentType,
      downloadURL: getArtifactOpenURL(artifact) || selectedObjectURL(),
    })

    setSelectedAdoptedArtifact(artifact)
    setSelectedObjectContent(content)
    setSelectedObjectRead((current) =>
      current
        ? {
            ...current,
            content,
            totalLines,
            totalBytes: new TextEncoder().encode(content).length,
            truncated: false,
          }
        : current
    )
  }

  let lastBucketID = ""

  createEffect(
    () => [selectedRead(), selectedObjectKey()],
    () => {
      const read = selectedRead()
      if (!read) return
      const artifact = read.artifact
      const key = selectedObjectKey()
      const openURL =
        getArtifactOpenURL(artifact) || getAttachmentOpenURL(read.attachment)
      mergeObjectArtifactOptions(key, {
        artifact,
        downloadURL: openURL || undefined,
        content: read.content,
        totalLines: read.totalLines,
        totalBytes: read.totalBytes,
        contentType: artifact.contentType,
      })

      if (selectedObjectContent() !== read.content) {
        setSelectedObjectContent(read.content)
      }
      if (openURL && selectedObjectURL() !== openURL) {
        setSelectedObjectURL(openURL)
      }
    }
  )

  createEffect(
    () => props.bucket.id,
    () => {
      const nextBucketID = props.bucket.id
      if (nextBucketID === lastBucketID) return
      lastBucketID = nextBucketID
      setObjectArtifactOptions({})
      navigateToPrefix("")
    }
  )

  createEffect(
    () => [
      bucketBrowserEnabled(),
      bucketObjectItems(),
      bucketObjectsQuery.isLoading,
      bucketObjectsQuery.isPending,
      visibleObjects(),
      selectedObjectKey(),
      selectedObject(),
    ],
    () => {
      if (
        !bucketBrowserEnabled() ||
        (!bucketObjectItems() &&
          (bucketObjectsQuery.isLoading || bucketObjectsQuery.isPending))
      )
        return
      const items = visibleObjects()
      const selectedKey = selectedObjectKey()
      if (selectedObject()) {
        return
      }
      const firstFile = items.find((item) => item.kind === "file" && item.key)
      if (firstFile) {
        selectBucketObject(firstFile)
        return
      }
      if (selectedKey) {
        resetSelectedObject()
      }
    }
  )

  return (
    <section class="flex h-full min-h-0 overflow-hidden bg-background">
      <aside
        class={cn(
          "flex min-h-0 flex-none shrink-0 flex-col overflow-hidden border-r border-border",
          props.browserPaneWidth ?? "w-[420px]"
        )}
      >
        <div class="shrink-0 border-b border-border px-3 py-2.5">
          <div class="mb-2 flex w-full min-w-0 items-center gap-2">
            <Show when={!props.hideSearchInput}>
              <div class="relative min-w-0 flex-1">
                <Search class="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-primary" />
                <Input
                  value={props.searchQuery}
                  onInput={(event) =>
                    props.onSearchQueryChange(event.currentTarget.value)
                  }
                  aria-label={t(msg("Search Hippius files"))}
                  placeholder={t(msg("Search bucket files..."))}
                  class={cn(
                    "h-9 w-full rounded-lg pl-10 pr-3 text-sm font-medium text-foreground",
                    "border border-border bg-muted shadow-inner",
                    "placeholder:text-muted-foreground/70",
                    "transition-all focus:border-construction-highlight focus:outline-none focus:ring-0"
                  )}
                />
              </div>
            </Show>
            <Button
              type="button"
              variant="outline"
              size="sm"
              class="h-9 shrink-0"
              onClick={() => {
                bucketObjectsQuery.refetch()
                if (selectedObjectKey()) void loadSelectedObject()
              }}
              disabled={
                !bucketBrowserEnabled() || bucketObjectsQuery.isFetching
              }
            >
              <Show
                when={!bucketObjectsQuery.isFetching}
                fallback={<Loader2 class="h-4 w-4 animate-spin" />}
              >
                <RefreshCw class="h-4 w-4" />
              </Show>
              <T>Refresh</T>
            </Button>
          </div>
          <div class="flex min-w-0 flex-wrap items-center gap-1 text-sm">
            <button
              type="button"
              class="max-w-[240px] truncate rounded-md px-1.5 py-1 font-mono text-xs font-medium text-foreground hover:bg-muted"
              onClick={() => navigateToPrefix("")}
              title={props.bucket.bucket}
            >
              {hippiusBucketLabel(props.bucket)}
            </button>
            <For each={bucketBreadcrumbs()}>
              {(crumb) => (
                <>
                  <ChevronRight class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <button
                    type="button"
                    class="max-w-[180px] truncate rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                    onClick={() => navigateToPrefix(crumb.prefix)}
                    title={crumb.prefix}
                  >
                    {crumb.name}
                  </button>
                </>
              )}
            </For>
          </div>
        </div>

        <div class="min-h-0 flex-1 overflow-auto p-2">
          <Switch>
            <Match when={!props.bucket.enabled}>
              <div class="flex h-full flex-col items-center justify-center px-6 text-center">
                <Folder class="h-10 w-10 text-muted-foreground/50" />
                <p class="mt-3 text-sm font-medium">
                  <T>Bucket disabled</T>
                </p>
                <p class="mt-1 text-xs text-muted-foreground">
                  <T>
                    Enable this Hippius bucket in Settings to browse its files.
                  </T>
                </p>
              </div>
            </Match>
            <Match
              when={
                !bucketObjectItems() &&
                (bucketObjectsQuery.isLoading || bucketObjectsQuery.isPending)
              }
            >
              <ArtifactListSkeleton />
            </Match>
            <Match when={!bucketObjectItems() && bucketObjectsQuery.isError}>
              <div class="flex h-full flex-col items-center justify-center px-6 text-center">
                <AlertCircle class="h-10 w-10 text-destructive" />
                <p class="mt-3 text-sm font-medium">
                  <T>Bucket files did not load</T>
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="mt-4"
                  onClick={() => bucketObjectsQuery.refetch()}
                >
                  <T>Try again</T>
                </Button>
              </div>
            </Match>
            <Match
              when={!!bucketObjectItems() && visibleObjects().length === 0}
            >
              <div class="flex h-full flex-col items-center justify-center px-6 text-center">
                <FolderOpen class="h-10 w-10 text-muted-foreground/50" />
                <p class="mt-3 text-sm font-medium">
                  {props.searchQuery.trim() ? (
                    <T>No bucket files found</T>
                  ) : (
                    <T>This folder is empty</T>
                  )}
                </p>
                <p class="mt-1 text-xs text-muted-foreground">
                  {props.searchQuery.trim() ? (
                    <T>Try another name or path.</T>
                  ) : (
                    <T>Files uploaded to this bucket will appear here.</T>
                  )}
                </p>
              </div>
            </Match>
            <Match when={true}>
              <HippiusBucketObjectTree
                bucket={props.bucket}
                items={visibleObjects()}
                selectedObjectKey={selectedObjectKey()}
                selectedObjectURL={selectedObjectURL()}
                selectedObjectContent={selectedObjectContent()}
                selectedObjectRead={selectedObjectRead()}
                objectArtifactOptions={objectArtifactOptions()}
                expandedFolders={expandedBucketFolders()}
                bucketBrowserEnabled={bucketBrowserEnabled()}
                onToggleFolder={toggleBucketFolder}
                onSelectFile={selectBucketObject}
                searchQuery={props.searchQuery}
              />
              <Show when={bucketObjectList()?.isTruncated}>
                <div class="border-t border-border px-2 py-3 text-xs text-muted-foreground">
                  <T>
                    Showing the first{" "}
                    <Var>{bucketObjectItems()?.length ?? 0}</Var> items in this
                    folder.
                  </T>
                </div>
              </Show>
            </Match>
          </Switch>
        </div>
      </aside>

      <div class="min-w-0 flex-1">
        <HippiusBucketArtifactViewer
          bucket={props.bucket}
          artifact={selectedArtifact()}
          nativeArtifact={selectedAdoptedArtifact()}
          read={selectedViewerRead()}
          content={selectedContent()}
          loading={selectedLoading()}
          error={selectedError()}
          ensuringArtifact={adoptObjectMutation.isPending}
          showOpenAction={shouldShowHippiusObjectOpenAction(selectedObject())}
          deleting={
            deleteObjectMutation.isPending || deleteArtifactMutation.isPending
          }
          confirmDelete={confirmDeleteObjectKey() === selectedObjectKey()}
          onOpen={openSelectedObject}
          onDelete={deleteSelectedObject}
          onCancelDelete={() => setConfirmDeleteObjectKey("")}
          onRetry={() => void loadSelectedObject()}
          onEnsureArtifact={ensureSelectedAdoptedArtifact}
          onSaved={handleObjectSaved}
          canDownloadAudio={props.canDownloadAudio === true}
        />
      </div>
    </section>
  )
}

export const ArtifactsWorkspace: Component<{
  context?: "modal" | "sidebar"
  variant?: "workspace" | "reader"
  onOpenWorkspace?: () => void
  agentId?: string | null
  threadTitle?: string
  workspaceColumn?: JSX.Element
  browserPaneWidth?: string
  searchQuery?: string
  onSearchQueryChange?: (value: string) => void
  sourceFilter?: ArtifactSourceFilter
  onSourceFilterChange?: (value: ArtifactSourceFilter) => void
  nativeBottomReachability?: boolean
  hideSearchInput?: boolean
  hideBrowserTitle?: boolean
  hippiusBucket?: HippiusStorageBucket | null
}> = (props) => {
  const t = useT()
  const { activeThreadId, sessions } = useThreads()
  const docxEnabled = useFeature(FLAG_DOCX_ARTIFACTS)
  // The active knowledge graph ("" = main). Scopes artifact reads + the artifact
  // assistant prompt to the active workspace, so a subscribed/shared graph reads
  // the OWNER's artifacts (read-only) just like SendMessage.
  const activeKgID = useActiveGraphKgID()
  const { user: authUser, accountScopedStateVersion } = useAuth()
  const activeGraph = useActiveGraphState()
  const [serverAudioCanDownload, setServerAudioCanDownload] = createSignal<
    boolean | null
  >(null)
  const effectiveCanDownloadAudio = () =>
    serverAudioCanDownload() ?? activeGraph().canAdminister === true
  const captureArtifactWriteTarget = (): ActiveGraphTarget | null => {
    const target = writableActiveGraphTarget(activeGraph())
    if (!target) {
      const graph = activeGraph()
      toast.error(
        graph.status === "loading"
          ? t(
              msg(
                "Wait for the active workspace to load before changing files."
              )
            )
          : graph.status === "missing"
            ? t(msg("This workspace is unavailable. Choose another workspace."))
            : t(msg("This workspace is read-only."))
      )
    }
    return target
  }
  const artifactWriteTargetStillActive = (target: ActiveGraphTarget) => {
    if (activeGraphTargetMatches(target, activeGraph())) return true
    toast.error(
      t(msg("Workspace changed. Switch back to {{label}} and try again."), {
        label: target.label,
      })
    )
    return false
  }
  const artifactWriteScopeKey = () => {
    const graph = activeGraph()
    return JSON.stringify([
      accountScopedStateVersion(),
      authUser()?.uid ?? "",
      graph.status,
      graph.alias,
      graph.kgID,
      graph.companyID ?? "",
    ])
  }
  const userQuery = useUser()
  const modal = useModal()
  const { viewMemoryBySourcePairID, isSourcePairLoading } = useMemoryViewer()
  const shortcuts = shortcutLabels()
  const [docxCommandContainer, setDocxCommandContainer] =
    createSignal<HTMLElement>()
  const agentId = () =>
    props.agentId === undefined
      ? (activeThreadId() ?? "main")
      : (props.agentId ?? "main")
  const artifactListAgentId = () => {
    const selectedAgentId =
      props.agentId === undefined ? activeThreadId() : props.agentId
    return selectedAgentId ?? ALL_AGENT_ARTIFACTS_ID
  }
  const allArtifactAgentIds = createMemo(() => [
    "main",
    ...sessions().map((session) => session.id),
  ])
  const selectedHippiusBucket = createMemo(() => props.hippiusBucket ?? null)
  const isHippiusWorkspace = () => !!selectedHippiusBucket()

  const [workspaceStates, setWorkspaceStates] = createSignal<
    Record<string, ArtifactWorkspaceState>
  >(readArtifactWorkspaceStates())
  // Each write stores every account's places, so follow when one is taken out.
  onCleanup(
    onAccountStorageForgotten(() =>
      setWorkspaceStates(readArtifactWorkspaceStates())
    )
  )
  const workspaceStateKey = () =>
    artifactWorkspaceStateKey(
      authUser()?.uid,
      artifactWorkspaceGraphScope(activeGraph()),
      selectedHippiusBucket()
        ? `hippius:${selectedHippiusBucket()?.id ?? ""}`
        : artifactListAgentId()
    )
  const workspaceState = createMemo(
    () =>
      workspaceStates()[workspaceStateKey()] ?? defaultArtifactWorkspaceState()
  )
  const updateWorkspaceState = (
    next:
      | Partial<ArtifactWorkspaceState>
      | ((state: ArtifactWorkspaceState) => ArtifactWorkspaceState)
  ) => {
    // A cold non-main deep link has no canonical KG yet. Do not let viewer
    // effects write selection state under that temporary scope; they rerun when
    // ActiveGraphState resolves and can then persist against the authoritative KG.
    if (!canPersistArtifactWorkspaceState(activeGraph())) return
    const key = workspaceStateKey()
    setWorkspaceStates((currentStates) => {
      const currentState = currentStates[key] ?? defaultArtifactWorkspaceState()
      const nextState = normalizeArtifactWorkspaceState(
        typeof next === "function"
          ? next(currentState)
          : { ...currentState, ...next }
      )
      if (artifactWorkspaceStateEquals(currentState, nextState)) {
        return currentStates
      }

      const nextStates = { ...currentStates, [key]: nextState }
      writeArtifactWorkspaceStates(nextStates)
      return nextStates
    })
  }
  const selectedArtifactId = () => workspaceState().selectedArtifactId
  createEffect(
    () => [
      selectedArtifactId(),
      workspaceState().selectedArtifactAgentId,
      activeKgID(),
    ],
    () => {
      setServerAudioCanDownload(null)
    }
  )
  const selectedArtifactStoredAgentId = () =>
    workspaceState().selectedArtifactAgentId
  const setSelectedArtifactId = (
    id: string | null,
    ownerAgentId?: string | null
  ) => {
    const artifactId = id?.trim() || null
    const normalizedOwnerAgentId = ownerAgentId?.trim() || null
    updateWorkspaceState((state) => ({
      ...state,
      selectedArtifactId: artifactId,
      selectedArtifactAgentId: artifactId
        ? (normalizedOwnerAgentId ??
          (state.selectedArtifactId === artifactId
            ? state.selectedArtifactAgentId
            : null))
        : null,
    }))
  }
  const filter = () => workspaceState().filter
  const setFilter = (value: ArtifactFilter) =>
    updateWorkspaceState({ filter: value })

  // Listen for external filter change requests (e.g. from Agent Tasks "View project")
  if (typeof window !== "undefined") {
    const handleFilterEvent = (e: Event) => {
      const detail = (e as CustomEvent).detail
      if (detail?.filter) setFilter(detail.filter as ArtifactFilter)
      if (detail?.expandFolder) {
        setExpandedFolders((current) => ({
          ...current,
          [detail.expandFolder]: true,
        }))
      }
    }
    window.addEventListener("ditto:set-artifact-filter", handleFilterEvent)
    onCleanup(() =>
      window.removeEventListener("ditto:set-artifact-filter", handleFilterEvent)
    )
  }
  const viewMode = () => workspaceState().viewMode
  const setViewMode = (value: ViewMode) =>
    updateWorkspaceState({ viewMode: value })
  const workspaceScreen = () => workspaceState().workspaceScreen
  const setWorkspaceScreen = (value: WorkspaceScreen) =>
    updateWorkspaceState({ workspaceScreen: value })
  const [searchQueries, setSearchQueries] = createSignal<
    Record<string, string>
  >({})
  const searchQuery = () =>
    props.searchQuery ?? searchQueries()[workspaceStateKey()] ?? ""
  const setSearchQuery = (value: string) => {
    if (props.onSearchQueryChange) {
      props.onSearchQueryChange(value)
      return
    }
    const key = workspaceStateKey()
    setSearchQueries((current) =>
      current[key] === value ? current : { ...current, [key]: value }
    )
  }
  const sourceFilter = () => props.sourceFilter ?? "all"
  const [draftTitle, setDraftTitle] = createSignal("")
  const [draftPath, setDraftPath] = createSignal("")
  const [draftContent, setDraftContent] = createSignal("")
  const [editHistory, setEditHistory] =
    createSignal<ArtifactEditHistory | null>(null)
  const [editorRestoreToken, setEditorRestoreToken] = createSignal(0)
  const [confirmDeleteId, setConfirmDeleteId] = createSignal<string | null>(
    null
  )
  // Mobile uses a confirmation dialog instead of the desktop inline two-step
  // confirm (which lives in an open dropdown and caused menu reflow/flicker).
  const [deleteDialogArtifact, setDeleteDialogArtifact] =
    createSignal<AgentArtifact | null>(null)
  const isDeleteDialogBookmark = () => {
    const artifact = deleteDialogArtifact()
    return !!artifact && isBookmarkArtifact(artifact)
  }
  // Folder/file row actions now route through a ⋯ menu + shared dialogs
  // instead of an inline double-tap trash: a folder-delete confirm target, a
  // rename target (file or folder), and a read-only details descriptor.
  const [folderDeleteTarget, setFolderDeleteTarget] = createSignal<{
    target: ArtifactFolderTarget
    name: string
  } | null>(null)
  const [renameState, setRenameState] = createSignal<
    | { kind: "file"; artifact: AgentArtifact; currentName: string }
    | { kind: "folder"; target: ArtifactFolderTarget; currentName: string }
    | null
  >(null)
  const [renaming, setRenaming] = createSignal(false)
  const [detailsData, setDetailsData] =
    createSignal<ArtifactDetailsData | null>(null)
  const [handledInitialTarget, setHandledInitialTarget] = createSignal("")
  const [browserPaneCollapsed, setBrowserPaneCollapsed] = createSignal(false)
  const [draftSourceArtifactId, setDraftSourceArtifactId] = createSignal<
    string | null
  >(null)
  const [draftSourceSignature, setDraftSourceSignature] = createSignal("")
  // The file whose text is in the draft. The draft is filled by an effect, and
  // Solid holds those writes while a fetch is running, so for a while after a
  // file is selected the draft is still empty or still holds the previous file.
  const [draftLoadedArtifactId, setDraftLoadedArtifactId] = createSignal<
    string | null
  >(null)
  const [lastSavedDraftSignature, setLastSavedDraftSignature] = createSignal("")
  const [draftBaseRevision, setDraftBaseRevision] = createSignal(0)
  // Set when an autosave fails with a 409 revision conflict (someone else
  // saved a newer revision). While set, autosaves pause and the editor shows
  // a banner with explicit resolve actions instead of silently dropping the
  // local draft.
  const [saveConflict, setSaveConflict] = createSignal(false)
  const [downloadMenuArtifactId, setDownloadMenuArtifactId] = createSignal<
    string | null
  >(null)
  const [handlePromptArtifactId, setHandlePromptArtifactId] = createSignal<
    string | null
  >(null)
  // Visibility chosen before the handle prompt interrupted the publish flow,
  // so claiming a handle resumes the publish with the same visibility.
  const [pendingPublishVisibility, setPendingPublishVisibility] = createSignal<
    ShareVisibility | undefined
  >(undefined)
  const [artifactAssistantBusy, setArtifactAssistantBusy] = createSignal(false)
  const [artifactAssistantStreamingParts, setArtifactAssistantStreamingParts] =
    createSignal<ContentV2[]>([])
  const [artifactAssistantStreamingArgs, setArtifactAssistantStreamingArgs] =
    createSignal<Map<string, string>>(new Map())
  const [artifactAssistantMessages, setArtifactAssistantMessages] =
    createSignal<ArtifactAssistantMessage[]>([])
  let artifactAssistantScrollRef: HTMLDivElement | undefined

  const [artifactAssistantDocxJobId, setArtifactAssistantDocxJobId] =
    createSignal<string>()
  const [artifactAssistantDocxJobKgID, setArtifactAssistantDocxJobKgID] =
    createSignal<string>()
  const [artifactAssistantSelectedText, setArtifactAssistantSelectedText] =
    createSignal("")
  const artifactAssistantDocxJobQuery = useAgentJobDetail(
    artifactAssistantDocxJobId
  )
  const artifactAssistantDocxJob = () =>
    loadedQueryDataOrNull(artifactAssistantDocxJobQuery)
  const artifactAssistantDocxJobRunning = () => {
    const status = artifactAssistantDocxJob()?.status
    return (
      status === "awaiting_approval" ||
      status === "pending" ||
      status === "running"
    )
  }
  const artifactAssistantDocxEvents = useAgentJobEvents(
    artifactAssistantDocxJobId,
    artifactAssistantDocxJobKgID,
    artifactAssistantDocxJobRunning
  )
  const [pendingArtifactAssistantEdit, setPendingArtifactAssistantEdit] =
    createSignal<PendingArtifactAssistantEdit | null>(null)
  const [imageEditVersions, setImageEditVersions] = createSignal<
    AgentArtifact[]
  >([])
  const [presentedArtifactImages, setPresentedArtifactImages] = createSignal<
    Record<string, AgentArtifact>
  >({})
  const [linkedArtifactImages, setLinkedArtifactImages] = createSignal<
    Record<string, AgentArtifact>
  >({})
  const [artifactImageHydrationToken, setArtifactImageHydrationToken] =
    createSignal(0)
  const [artifactAssistantApplying, setArtifactAssistantApplying] =
    createSignal(false)
  const shouldOpenArtifactAssistantComposer = untrack(requestedEditWithDitto)
  const [artifactAssistantOpen, setArtifactAssistantOpen] = createSignal(false)
  const [artifactAssistantHasUnread, setArtifactAssistantHasUnread] =
    createSignal(false)
  const [artifactAssistantComposerOpen, setArtifactAssistantComposerOpen] =
    createSignal(shouldOpenArtifactAssistantComposer)
  // Consume the flag so it doesn't persist across navigations
  onSettled(() => {
    if (shouldOpenArtifactAssistantComposer) setRequestedEditWithDitto(false)
  })
  const [editingArtifactPath, setEditingArtifactPath] = createSignal(false)
  const [newDocumentPromptOpen, setNewDocumentPromptOpen] = createSignal(false)
  const [newDocumentPath, setNewDocumentPath] = createSignal("new-document.md")
  const [selectedPathSuggestionIndex, setSelectedPathSuggestionIndex] =
    createSignal(0)
  const [editorFocusToken, setEditorFocusToken] = createSignal(0)
  const [isWideViewport, setIsWideViewport] = createSignal(
    typeof window === "undefined"
      ? true
      : window.matchMedia("(min-width: 768px)").matches
  )
  const [expandedFolders, setExpandedFolders] = createSignal<
    Record<string, boolean>
  >({})
  const [listScrollTops, setListScrollTops] = createSignal<
    Record<string, number>
  >({})
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let listScrollRef: HTMLDivElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let artifactPathInputRef: HTMLInputElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let newDocumentPathInputRef: HTMLInputElement | undefined
  let historyCommitTimeout: number | undefined
  let artifactSaveInFlight = false
  let isApplyingEditHistory = false

  const usesTreeView = () => !shouldUseFlatArtifactList(filter())
  const artifactListFilters = (): AgentArtifactListFilters => {
    switch (filter()) {
      case "markdown":
        // Keep every Docs path for the folder tree while filtering out other
        // categories before the server cuts each page.
        return { surface: "documents", compact: true }
      case "image_generation":
        return { surface: "images" }
      case "audio":
        return { surface: "audio" }
      case "bookmark":
        return { surface: "bookmarks", compact: true }
      case "projects":
        return { project: true }
    }
  }
  const artifactPageSize = () => {
    // Flat media grids render thumbnails (presigned), so keep them at 100.
    if (filter() === "image_generation" || filter() === "audio") return 100
    // Compact tree views can pull a whole project in a single request.
    if (usesTreeView()) return 1000
    return 10
  }
  const artifactsQuery = useAgentArtifactsInfinite(
    artifactListAgentId,
    artifactListFilters,
    artifactPageSize,
    {
      allAgentIds: allArtifactAgentIds,
      // The Projects view renders from the aggregated projectsQuery below, so we
      // don't run the file-artifact infinite query for it. That's what used to
      // page through every project file (per agent) and spam /artifacts.
      enabled: () => filter() !== "projects" && !isHippiusWorkspace(),
      // Files sent in chat reach the list without a change made here, so
      // opening the window or a tab always checks for them.
      staleTime: 0,
    }
  )
  const isAllConversationsList = () =>
    artifactListAgentId() === ALL_AGENT_ARTIFACTS_ID
  // Aggregated projects (one row per project) for the Projects view — at most
  // one request per agent instead of paging through hundreds of file artifacts.
  const projectsQuery = useAgentProjects(artifactListAgentId, {
    allAgentIds: allArtifactAgentIds,
    enabled: () => filter() === "projects" && !isHippiusWorkspace(),
  })
  const projectGroups = createMemo<ProjectGroup[]>(() => {
    const projects = loadedQueryDataOrNull(projectsQuery)
    if (!projects) return []
    const namespaceByAgent = isAllConversationsList()
    return projects.map((project) => {
      const groupAgentId = namespaceByAgent
        ? normalizeArtifactAgentId(project.agentId)
        : undefined
      return {
        key: groupAgentId
          ? scopedArtifactGroupKey(groupAgentId, project.projectDir)
          : project.projectDir,
        name: project.name || project.projectDir,
        description: project.description,
        entrypoint: project.entrypoint || "index.html",
        projectType: project.projectType || "app",
        repos: project.repos,
        projectDir: project.projectDir,
        agentId: groupAgentId,
        // Docs-tree folder ids are unscoped (folders merge across agents).
        folderKey: artifactFolderId(project.projectDir),
        fileCount: project.fileCount,
        created: project.createdAt,
        serviceUrl: project.serviceURL,
        hasBackend: project.hasBackend,
        // Loaded lazily on open; the grid never needs the file artifact itself.
        entrypointArtifact: undefined,
      }
    })
  })
  // Loads a single project's file artifacts on demand (for preview / zip),
  // paging through the projectDir filter so big code projects still work.
  const projectAgentId = (project: ProjectGroup) =>
    normalizeArtifactAgentId(project.agentId) ||
    normalizeArtifactAgentId(artifactListAgentId())
  // Loads a single project's file artifacts on demand (for the ZIP download),
  // compact + 1000/page so even a big project is a couple of requests.
  const loadProjectFiles = async (
    project: ProjectGroup
  ): Promise<AgentArtifact[]> => {
    const targetAgentId = projectAgentId(project)
    const kgID = resolvedArtifactReadKG(activeKgID())
    const files: AgentArtifact[] = []
    let page = 1
    // Hard cap so a pathological response can never loop here.
    for (let safety = 0; safety < 100; safety++) {
      const result = await listAgentArtifactsPage(targetAgentId, {
        projectDir: project.projectDir,
        page,
        pageSize: 1000,
        compact: true,
        kg: kgID,
      })
      files.push(...result.items)
      const loaded = files.length
      const hasMore =
        result.items.length > 0 &&
        (result.nextPage
          ? result.nextPage > result.page
          : loaded < result.total)
      if (!hasMore) break
      page = result.nextPage ?? page + 1
    }
    return files
  }
  // Opening a project preview only needs its entrypoint file, not every file —
  // fetch just that one artifact (one request) by exact path, with a
  // projectDir-based fallback for projects whose paths have drifted.
  const loadProjectEntrypoint = async (
    project: ProjectGroup
  ): Promise<AgentArtifact | null> => {
    const targetAgentId = projectAgentId(project)
    const kgID = resolvedArtifactReadKG(activeKgID())
    const entrypointPath = `${project.projectDir}/${project.entrypoint}`
    // Fast path: the entrypoint at its canonical path (with/without the hidden
    // ".md" wrapper) — one request for the common, non-drifted case.
    for (const path of [entrypointPath, `${entrypointPath}.md`]) {
      const result = await listAgentArtifactsPage(targetAgentId, {
        path,
        projectDir: project.projectDir,
        pageSize: 1,
        compact: true,
        kg: kgID,
      })
      if (result.items.length > 0) return result.items[0]
    }
    // Fallback: a foldermerge can drift a project's file paths off its
    // projectDir (e.g. path becomes "apps/index.html.md" while projectDir stays
    // "polyphonic-touch-synth"), so the exact-path lookup above misses and the
    // app "opens nothing". Resolve by projectDir + basename instead, which is
    // immune to where the files were moved.
    const files = await loadProjectFiles(project)
    return selectProjectEntrypoint(files, project.entrypoint)
  }
  const loadedArtifacts = createMemo(
    () =>
      loadedQueryDataOrNull(artifactsQuery)?.pages.flatMap(
        (page) => page.items
      ) ?? []
  )
  const selectedArtifactFromList = createMemo(() => {
    const artifacts = loadedArtifacts()
    const id = selectedArtifactId()
    return artifacts.find((artifact) => artifact.id === id) ?? null
  })
  const selectedArtifactReadAgentId = () =>
    selectedArtifactFromList()?.agentId ||
    selectedArtifactStoredAgentId() ||
    (artifactListAgentId() === ALL_AGENT_ARTIFACTS_ID
      ? ALL_AGENT_ARTIFACTS_ID
      : agentId())
  const online = useOnline()
  const readQuery = useAgentArtifactRead(
    selectedArtifactReadAgentId,
    selectedArtifactId,
    () => {
      if (isHippiusWorkspace()) return false
      const id = selectedArtifactId()
      if (!id) return false
      const artifact = selectedArtifactFromList()
      if (!artifact) return true
      return (
        canReadArtifactContent(artifact, artifact.content) ||
        isImageArtifact(artifact) ||
        artifact.artifactType === "attachment" ||
        isAudioArtifact(artifact)
      )
    },
    { allAgentIds: allArtifactAgentIds }
  )
  const selectedRead = () => {
    const read = loadedQueryDataOrNull(readQuery)
    if (read?.artifact.id !== selectedArtifactId()) return null
    return read
  }
  // The window reopens on the file it last showed, which may be deleted since.
  const selectionIsGone = () =>
    artifactSelectionIsGone({
      error: readQuery.error,
      isFetching: readQuery.isFetching,
      hasContent: !!selectedRead(),
    })
  const selectedArtifact = createMemo(() => {
    const listArtifact = selectedArtifactFromList()
    const read = selectedRead()
    if (read?.artifact.id === selectedArtifactId()) {
      return listArtifact
        ? { ...listArtifact, ...read.artifact }
        : read.artifact
    }
    return listArtifact
  })
  let handledDocxCompletion = ""
  const captureArtifactAssistantSubmissionContext =
    (): ArtifactAssistantSubmissionContext | null => {
      const user = authUser()
      const artifact = selectedArtifact()
      const target = captureArtifactWriteTarget()
      if (!user || !artifact || !target) return null
      const attachment = selectedRead()?.attachment
      return {
        artifact: { ...artifact },
        attachment: attachment ? { ...attachment } : undefined,
        target,
        accountVersion: accountScopedStateVersion(),
        user,
      }
    }
  const artifactAssistantSubmissionContextStillActive = (
    context: ArtifactAssistantSubmissionContext
  ) => {
    const artifact = selectedArtifact()
    if (
      !artifact ||
      artifact.id !== context.artifact.id ||
      artifact.agentId !== context.artifact.agentId
    ) {
      toast.error(t(msg("The selected file changed. Open it again and retry.")))
      return false
    }
    if (
      authUser()?.uid !== context.user.uid ||
      accountScopedStateVersion() !== context.accountVersion
    ) {
      toast.error(t(msg("Account changed. Switch back and try again.")))
      return false
    }
    return artifactWriteTargetStillActive(context.target)
  }
  const artifactAssistantWriteScopeKey = () =>
    `${artifactWriteScopeKey()}:${selectedArtifact()?.id ?? ""}:${
      selectedArtifact()?.agentId ?? ""
    }`
  const imageVersionArtifacts = createMemo(() => {
    const byId = new Map<string, AgentArtifact>()
    for (const artifact of loadedArtifacts()) {
      if (isImageArtifact(artifact)) byId.set(artifact.id, artifact)
    }
    for (const artifact of Object.values(presentedArtifactImages())) {
      if (isImageArtifact(artifact)) byId.set(artifact.id, artifact)
    }
    for (const artifact of imageEditVersions()) {
      if (isImageArtifact(artifact)) byId.set(artifact.id, artifact)
    }
    return [...byId.values()]
  })
  const imageVersionRootID = (
    artifact: AgentArtifact,
    allArtifacts: AgentArtifact[]
  ) => {
    const byId = new Map(allArtifacts.map((item) => [item.id, item]))
    let current = artifact
    const seen = new Set<string>()
    while (!seen.has(current.id)) {
      seen.add(current.id)
      const sourceID = imageEditSourceArtifactID(current)
      if (!sourceID || sourceID === current.id) return current.id
      const source = byId.get(sourceID)
      if (!source) return sourceID
      current = source
    }
    return artifact.id
  }
  const selectedImageVersions = createMemo(() => {
    const selected = selectedArtifact()
    if (!selected || !isImageArtifact(selected, selectedRead()?.attachment)) {
      return []
    }
    const allArtifacts = imageVersionArtifacts()
    const rootID = imageVersionRootID(selected, allArtifacts)
    return allArtifacts
      .filter(
        (artifact) => imageVersionRootID(artifact, allArtifacts) === rootID
      )
      .sort((a, b) => {
        if (a.id === rootID) return -1
        if (b.id === rootID) return 1
        return (
          timestampValue(a.createdAt || a.updatedAt) -
          timestampValue(b.createdAt || b.updatedAt)
        )
      })
  })
  const resolveArtifactImageURL: ArtifactImageURLResolver = (href) => {
    const parsed = parseDittoLink(href)
    if (!parsed || parsed.kind !== "artifact") return undefined
    const artifact =
      presentedArtifactImages()[parsed.id] ||
      linkedArtifactImages()[parsed.id] ||
      loadedArtifacts().find((item) => item.id === parsed.id)
    if (!artifact) return undefined
    const url = getArtifactPreviewURL(artifact) || getArtifactOpenURL(artifact)
    if (!url) return undefined
    return isImageArtifact(artifact) || href.startsWith("ditto://artifact/")
      ? url
      : undefined
  }
  const fetchLinkedArtifactImage = async (link: {
    id: string
    agentId?: string
  }): Promise<string | undefined> => {
    if (!isValidArtifactID(link.id)) return undefined
    const kgID = resolvedArtifactReadKG(activeKgID())
    const candidates = uniqueStrings([
      link.agentId,
      selectedArtifact()?.agentId,
      agentId(),
      "main",
    ])

    let lastError: unknown
    for (const candidateAgentId of candidates) {
      try {
        const result = await readAgentArtifact(candidateAgentId, link.id, kgID)
        const url =
          getArtifactPreviewURL(result.artifact) ||
          getArtifactOpenURL(result.artifact)
        if (!url) continue
        setLinkedArtifactImages((current) => ({
          ...current,
          [result.artifact.id]: result.artifact,
        }))
        setArtifactImageHydrationToken((token) => token + 1)
        return url
      } catch (error) {
        lastError = error
      }
    }
    console.error("Failed to resolve artifact image:", lastError)
    return undefined
  }
  const loadArtifactImageURL: ArtifactImageURLLoader = async (href) => {
    const resolvedURL = resolveArtifactImageURL(href)
    if (resolvedURL) return resolvedURL
    const parsed = parseDittoLink(href)
    if (!parsed || parsed.kind !== "artifact") return undefined
    if (!isValidArtifactID(parsed.id)) return undefined
    return fetchLinkedArtifactImage({
      id: parsed.id,
      agentId: parsed.agentId,
    })
  }
  const persistedImageURLForMarkdown = (href: string) => {
    const parsed = parseDittoLink(href)
    if (!parsed || parsed.kind !== "artifact") return undefined
    if (!isValidArtifactID(parsed.id)) return undefined
    const artifact =
      presentedArtifactImages()[parsed.id] ||
      linkedArtifactImages()[parsed.id] ||
      loadedArtifacts().find((item) => item.id === parsed.id)
    if (!artifact) return undefined
    return artifact.previewURL || artifact.downloadURL || artifact.fileURL
  }
  const rewritePlanImageEmbeds = (plan: ArtifactEditPlan): ArtifactEditPlan => {
    let changed = false
    const rewriteMarkdown = (markdown: string) =>
      markdown
        .replace(/\r\n/g, "\n")
        .split("\n")
        .map((line) => {
          const image = parseMarkdownImageLine(line)
          if (!image) return line
          const nextHref = persistedImageURLForMarkdown(image.href)
          if (!nextHref || nextHref === image.href) return line
          changed = true
          return `![${image.alt}](${nextHref}${image.title ? ` "${image.title}"` : ""})`
        })
        .join("\n")

    const operations = plan.operations.map((operation) => {
      if (operation.type === "delete_block") return operation
      const markdown = rewriteMarkdown(operation.markdown)
      return markdown === operation.markdown
        ? operation
        : { ...operation, markdown }
    })

    return changed ? { ...plan, operations } : plan
  }
  const selectedArtifactMountAnchor = createMemo<AgentArtifact | null>(
    (previous) => {
      const artifact = selectedArtifact()
      if (!artifact) return null
      return previous?.id === artifact.id ? previous : artifact
    }
  )
  const selectedArtifactMountKey = createMemo(() => {
    const artifact = selectedArtifact()
    return artifact ? `${artifact.agentId || "main"}/${artifact.id}` : ""
  })
  const hasSelectedItem = createMemo(() => !!selectedArtifactId())
  const isReaderMode = () => props.variant === "reader"
  const isSidebarContext = () => props.context === "sidebar"
  const usesSinglePaneFlow = () =>
    isSidebarContext() || isReaderMode() || !isWideViewport()
  const nativeBottomReachabilityClass = () =>
    props.nativeBottomReachability
      ? "native-bottom-reachability-scroll"
      : undefined
  const usesMobilePublishedCopyAction = () =>
    !isWideViewport() && selectedShare()?.published
  const shouldAutoSelectFirstItem = createMemo(() => !usesSinglePaneFlow())

  onCleanup(() => {
    setFilesSurfaceSelection({ title: "", kind: "" })
  })

  const createArtifact = useCreateAgentArtifact()
  const uploadAudioArtifact = useUploadSpaceAudioArtifact()
  const [fileDropActive, setFileDropActive] = createSignal(false)
  const [fileDropUploading, setFileDropUploading] = createSignal(false)
  const [artifactMoveTarget, setArtifactMoveTarget] = createSignal<
    string | null
  >(null)
  const [artifactMovePending, setArtifactMovePending] = createSignal(false)
  let fileDropDepth = 0
  let fileDropController: AbortController | undefined
  const updateContent = useUpdateAgentArtifactContent()
  const renameArtifact = useRenameAgentArtifact()
  const deleteArtifact = useDeleteAgentArtifact()
  const selectedArtifactAgentId = () =>
    selectedArtifact()?.agentId || selectedArtifactStoredAgentId() || agentId()
  const shareQuery = useAgentArtifactShare(
    selectedArtifactAgentId,
    selectedArtifactId,
    () => !isHippiusWorkspace() && !!selectedArtifactId()
  )
  const publishShare = usePublishAgentArtifactShare()
  const unpublishShare = useUnpublishAgentArtifactShare()
  // On a read-only graph (a subscribed/shared graph you don't own) you can view
  // artifacts but must not publish/share them — they're another user's. Gate the
  // publish controls on graph writability (the backend also rejects the write).
  const isGraphWritable = useSelectedKgWritable()
  const projectActionAvailability = () =>
    artifactProjectActionAvailability(activeGraph())
  const canPublishHere = (artifact: AgentArtifact) =>
    canPublishArtifact(artifact) && isGraphWritable()

  onCleanup(() => fileDropController?.abort())

  const listScrollKey = () =>
    `${workspaceStateKey()}::${filter()}::${searchQuery().trim()}`

  const currentListScrollTop = () => listScrollTops()[listScrollKey()] ?? 0

  const rememberListScroll = () => {
    const scrollTop = listScrollRef?.scrollTop ?? currentListScrollTop()
    const key = listScrollKey()
    setListScrollTops((current) => {
      if (current[key] === scrollTop) return current
      return { ...current, [key]: scrollTop }
    })
    return scrollTop
  }

  const restoreListScroll = (scrollTop: number) => {
    if (!listScrollRef) return
    listScrollRef.scrollTop = scrollTop
  }

  const scheduleListScrollRestore = (scrollTop = currentListScrollTop()) => {
    if (typeof window === "undefined") {
      restoreListScroll(scrollTop)
      return
    }

    window.queueMicrotask(() => restoreListScroll(scrollTop))
    window.requestAnimationFrame(() => restoreListScroll(scrollTop))
  }

  const preserveListScroll = (callback: () => void) => {
    const scrollTop = rememberListScroll()
    callback()
    scheduleListScrollRestore(scrollTop)
  }

  const selectArtifact = (artifact: AgentArtifact, shouldTrack = true) => {
    // Repo placeholder artifacts open GitHub in a new tab
    const meta = artifact.metadata as Record<string, unknown> | undefined
    const repoURL = safeExternalURL(meta?.repoUrl)
    if (meta?.isRepoPlaceholder && repoURL) {
      window.open(repoURL, "_blank", "noopener,noreferrer")
      return
    }

    // Save what was just typed before the draft turns to the next file.
    if (artifact.id !== selectedArtifactId()) flushAutosave()
    preserveListScroll(() => {
      if (shouldTrack) {
        track("artifacts", { action: "select", type: artifact.artifactType })
        clearArtifactViewerRequest()
      }
      setNewDocumentPromptOpen(false)
      setSelectedArtifactId(artifact.id, artifact.agentId)
      setConfirmDeleteId(null)
      setViewMode("preview")
      if (
        usesSinglePaneFlow() ||
        (props.hideBrowserTitle && isMarkdownArtifact(artifact))
      ) {
        setWorkspaceScreen("viewer")
      }
    })
  }

  const selectSavedItem = (item: SavedItem, shouldTrack = true) => {
    selectArtifact(item.artifact, shouldTrack)
  }

  const displayArtifactPath = () => {
    const artifact = selectedArtifact()
    if (artifact && isAppProjectArtifact(artifact)) {
      return appProjectName(artifact) || artifact?.title || t(msg("App"))
    }
    const raw =
      draftPath() || artifact?.path || artifact?.title || t(msg("Untitled"))
    // Strip trailing .md wrapper from double extensions like .html.md
    if (/\.\w+\.md$/i.test(raw)) return raw.replace(/\.md$/i, "")
    return raw
  }

  const newDocumentWriteAgentId = () => normalizeArtifactAgentId(agentId())

  const pathExists = (path: string) =>
    artifactPathExistsForAgent(
      loadedArtifacts(),
      path,
      newDocumentWriteAgentId()
    )

  const promptPathFromArtifactPath = (path: string) =>
    path.startsWith("docs/") ? path.slice("docs/".length) : path

  const artifactPathFromPromptPath = (path: string) => {
    const normalized = path
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\/+/, "")
      .replace(/\/{2,}/g, "/")
    if (!normalized) return ""
    const markdownPath = normalized.toLowerCase().endsWith(".md")
      ? normalized
      : `${normalized}.md`
    return markdownPath.startsWith("docs/")
      ? markdownPath
      : joinArtifactPath("docs", markdownPath)
  }

  const existingPromptFolderPaths = createMemo(() => {
    const folders = new Set<string>()
    const targetAgentId = newDocumentWriteAgentId()
    for (const artifact of loadedArtifacts()) {
      if (artifact.fileType !== "markdown") continue
      if (!artifactBelongsToAgent(artifact, targetAgentId)) continue
      const promptPath = promptPathFromArtifactPath(artifact.path)
      const parts = promptPath.split("/").filter(Boolean)
      for (let index = 1; index < parts.length; index += 1) {
        folders.add(parts.slice(0, index).join("/"))
      }
    }
    return [...folders].sort((a, b) => a.localeCompare(b))
  })

  const newDocumentPathPrefix = () => {
    const value = newDocumentPath().replace(/\\/g, "/")
    const slashIndex = value.lastIndexOf("/")
    if (slashIndex < 0) return { folder: "", segment: value }
    return {
      folder: value.slice(0, slashIndex),
      segment: value.slice(slashIndex + 1),
    }
  }

  const pathSuggestions = createMemo<NewDocumentPathSuggestion[]>(() => {
    const { folder, segment } = newDocumentPathPrefix()
    const normalizedSegment = segment.toLowerCase()
    return existingPromptFolderPaths()
      .filter((path) => {
        const parent = path.split("/").slice(0, -1).join("/")
        const label = path.split("/").at(-1) ?? path
        return (
          parent === folder && label.toLowerCase().startsWith(normalizedSegment)
        )
      })
      .slice(0, 8)
      .map((path) => ({ path, label: path.split("/").at(-1) ?? path }))
  })

  const openNewDocumentPrompt = (folderPath = "") => {
    if (!isGraphWritable()) return
    const promptFolder = promptPathFromArtifactPath(folderPath)
    setFilter("markdown")
    setSelectedPathSuggestionIndex(0)
    setNewDocumentPath(joinArtifactPath(promptFolder, "new-document.md"))
    setNewDocumentPromptOpen(true)
  }

  onSettled(() => {
    if (typeof window === "undefined") return
    const handleOpenNewDocument = () => openNewDocumentPrompt()
    window.addEventListener(
      "ditto:open-new-artifact-document",
      handleOpenNewDocument
    )
    return () => {
      window.removeEventListener(
        "ditto:open-new-artifact-document",
        handleOpenNewDocument
      )
    }
  })

  const cancelNewDocumentPrompt = () => {
    if (createArtifact.isPending) return
    setNewDocumentPromptOpen(false)
    setSelectedPathSuggestionIndex(0)
  }

  const completeNewDocumentPath = () => {
    const suggestions = pathSuggestions()
    if (suggestions.length === 0) return false
    const selected =
      suggestions[selectedPathSuggestionIndex()] ?? suggestions[0]
    setNewDocumentPath(`${selected.path}/`)
    setSelectedPathSuggestionIndex(0)
    return true
  }

  const createDocumentFromPrompt = async () => {
    if (!isGraphWritable() || createArtifact.isPending) return
    const path = artifactPathFromPromptPath(newDocumentPath())
    if (!path) {
      toast.error(t(msg("Add a document path first")))
      return
    }
    if (pathExists(path)) {
      toast.error(t(msg("A document already exists at that path")))
      return
    }

    const artifact = await createArtifact.mutate({
      agentId: agentId(),
      path,
      title: titleFromPath(path),
      content: "",
      metadata: { source: "ditto-app", placeholder: true },
    })

    const promptFolder = promptPathFromArtifactPath(path)
      .split("/")
      .slice(0, -1)
      .join("/")
    if (promptFolder) {
      const parts = promptFolder.split("/")
      setExpandedFolders((current) => {
        const next = { ...current }
        // Tree folders are merged across agents, so ids are unscoped paths.
        for (let index = 1; index <= parts.length; index += 1) {
          next[artifactFolderId(parts.slice(0, index).join("/"))] = true
        }
        return next
      })
    }
    track("artifacts", { action: "create" })
    setFilter("markdown")
    setNewDocumentPromptOpen(false)
    setSelectedArtifactId(artifact.id, artifact.agentId)
    setConfirmDeleteId(null)
    setViewMode("edit")
    setWorkspaceScreen("viewer")
    setEditorFocusToken((token) => token + 1)
  }

  const dataTransferHasFiles = (transfer: DataTransfer | null) =>
    Array.from(transfer?.types ?? []).includes("Files")

  const uploadDroppedFiles = async (transfer: DataTransfer) => {
    if (fileDropUploading()) return
    if (!isGraphWritable() || isHippiusWorkspace()) {
      toast.error("You do not have permission to add files here.")
      return
    }

    setFileDropUploading(true)
    fileDropController = new AbortController()
    let uploaded = 0
    let skipped = 0
    let firstError = ""
    try {
      const dropped = await collectDroppedArtifactFiles(transfer)
      if (dropped.length === 0) return
      if (dropped.length > 500) {
        toast.error("Drop up to 500 files at a time.")
        return
      }

      for (const item of dropped) {
        if (fileDropController.signal.aborted) break
        const wordFormatError = validateDocxFilename(item.file)
        if (wordFormatError) {
          if (!firstError) firstError = wordFormatError
          skipped += 1
          continue
        }
        const isWordDoc =
          item.path.toLowerCase().endsWith(".docx") || isDocxFile(item.file)
        if (isWordDoc && !docxEnabled()) {
          if (!firstError) {
            firstError = t(
              msg("Word (.docx) documents are not enabled on this account.")
            )
          }
          skipped += 1
          continue
        }
        const isAudioDoc = !isWordDoc && isAudioUploadFile(item.file)
        const maxSize = isAudioDoc
          ? MAX_AUDIO_ARTIFACT_UPLOAD_BYTES
          : 25 * 1024 * 1024
        if (item.file.size > maxSize || pathExists(item.path)) {
          skipped += 1
          continue
        }
        try {
          if (isAudioDoc) {
            const currentKg = activeKgID()
            await uploadAudioArtifact.mutate({
              agentId: newDocumentWriteAgentId(),
              kg: currentKg,
              file: item.file,
              title: titleFromPath(item.path),
              path: item.path,
              ingestToGraph: Boolean(parseSpaceAppIdFromKg(currentKg)),
              signal: fileDropController.signal,
              suppressErrorToast: true,
            })
            uploaded += 1
            continue
          }
          const contentBase64 = isWordDoc
            ? await encodeValidatedDocxFileInWorker(
                item.file,
                fileDropController.signal
              )
            : await fileToBase64(item.file, fileDropController.signal)
          await createArtifact.mutate({
            agentId: newDocumentWriteAgentId(),
            path: item.path,
            title: titleFromPath(item.path),
            artifactType: "attachment",
            fileType: isWordDoc
              ? "docx"
              : artifactFileType(item.file, item.path),
            contentType: isWordDoc
              ? DOCX_CONTENT_TYPE
              : item.file.type || "application/octet-stream",
            originalFilename: item.file.name,
            contentBase64,
            metadata: {
              source: "ditto-app",
              imported: true,
              relativePath: item.path,
            },
            suppressErrorToast: true,
          })
          uploaded += 1
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") {
            break
          }
          console.error("Failed to upload dropped file:", item.path, error)
          if (!firstError) firstError = getErrorMessage(error)
          skipped += 1
        }
      }
      if (uploaded > 0) {
        track("artifacts", { action: "drop_upload", count: uploaded })
        toast.success(
          `${uploaded} file${uploaded === 1 ? "" : "s"} uploaded${skipped ? `; ${skipped} skipped` : ""}`
        )
        if (skipped > 0 && firstError) {
          toast.error(firstError)
        }
      } else if (skipped > 0) {
        toast.error(
          firstError ||
            "No files uploaded. Check size limits and duplicate paths."
        )
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        console.error("Failed to read dropped files:", error)
        toast.error("Could not read the dropped files.")
      }
    } finally {
      fileDropController = undefined
      setFileDropUploading(false)
    }
  }

  const handleBrowserDragEnter: JSX.EventHandlerUnion<
    HTMLElement,
    DragEvent
  > = (event) => {
    if (!dataTransferHasFiles(event.dataTransfer)) return
    event.preventDefault()
    fileDropDepth += 1
    setFileDropActive(true)
  }

  const handleBrowserDragLeave: JSX.EventHandlerUnion<
    HTMLElement,
    DragEvent
  > = (event) => {
    if (!dataTransferHasFiles(event.dataTransfer)) return
    fileDropDepth = Math.max(0, fileDropDepth - 1)
    if (fileDropDepth === 0) setFileDropActive(false)
  }

  const handleBrowserDrop: JSX.EventHandlerUnion<HTMLElement, DragEvent> = (
    event
  ) => {
    if (!dataTransferHasFiles(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    fileDropDepth = 0
    setFileDropActive(false)
    if (event.dataTransfer) void uploadDroppedFiles(event.dataTransfer)
  }

  const currentEditSnapshot = (): ArtifactEditSnapshot | null => {
    const artifact = selectedArtifact()
    if (!artifact?.editable) return null
    return {
      artifactId: artifact.id,
      title: draftTitle(),
      path: draftPath(),
      content: draftContent(),
    }
  }

  const resetEditHistory = (snapshot: ArtifactEditSnapshot | null) => {
    if (typeof window !== "undefined" && historyCommitTimeout !== undefined) {
      window.clearTimeout(historyCommitTimeout)
      historyCommitTimeout = undefined
    }
    setEditHistory(snapshot ? createArtifactEditHistory(snapshot) : null)
  }

  const commitEditHistorySnapshot = () => {
    historyCommitTimeout = undefined
    const snapshot = currentEditSnapshot()
    if (!snapshot) return
    setEditHistory((history) =>
      history
        ? pushArtifactEditSnapshot(history, snapshot)
        : createArtifactEditHistory(snapshot)
    )
  }

  const flushEditHistoryCommit = () => {
    if (typeof window !== "undefined" && historyCommitTimeout !== undefined) {
      window.clearTimeout(historyCommitTimeout)
    }
    flush()
    commitEditHistorySnapshot()
  }

  const scheduleEditHistoryCommit = () => {
    if (
      isApplyingEditHistory ||
      typeof window === "undefined" ||
      !currentEditSnapshot()
    ) {
      return
    }
    if (historyCommitTimeout !== undefined) {
      window.clearTimeout(historyCommitTimeout)
    }
    historyCommitTimeout = window.setTimeout(
      commitEditHistorySnapshot,
      artifactAutosaveDelayMs
    )
  }

  const noteDraftEdited = () => {
    if (isApplyingEditHistory) return
    setEditHistory((history) =>
      history ? clearArtifactEditRedo(history) : history
    )
    scheduleEditHistoryCommit()
  }

  const updateDraftContent = (value: string) => {
    if (value === draftContent()) return
    setDraftContent(value)
    noteDraftEdited()
  }

  const updateDraftPath = (value: string) => {
    setDraftPath(value)
    setDraftTitle(titleFromPath(value))
    noteDraftEdited()
  }

  const applyEditSnapshot = (snapshot: ArtifactEditSnapshot) => {
    isApplyingEditHistory = true
    setDraftTitle(snapshot.title)
    setDraftPath(snapshot.path)
    setDraftContent(snapshot.content)
    setEditorRestoreToken((token) => token + 1)
    isApplyingEditHistory = false
  }

  const canUndoDraft = () =>
    canUndoArtifactEdit(editHistory(), currentEditSnapshot())

  const canRedoDraft = () => canRedoArtifactEdit(editHistory())

  const undoDraft = () => {
    const history = editHistory()
    if (!history) return
    if (typeof window !== "undefined" && historyCommitTimeout !== undefined) {
      window.clearTimeout(historyCommitTimeout)
      historyCommitTimeout = undefined
    }
    const nextHistory = undoArtifactEdit(history, currentEditSnapshot())
    if (nextHistory === history && !canUndoArtifactEdit(history)) return
    setEditHistory(nextHistory)
    applyEditSnapshot(nextHistory.current)
  }

  const redoDraft = () => {
    const history = editHistory()
    if (!history || !canRedoArtifactEdit(history)) return
    if (typeof window !== "undefined" && historyCommitTimeout !== undefined) {
      window.clearTimeout(historyCommitTimeout)
      historyCommitTimeout = undefined
    }
    const nextHistory = redoArtifactEdit(history)
    setEditHistory(nextHistory)
    applyEditSnapshot(nextHistory.current)
  }

  onCleanup(() => {
    if (typeof window !== "undefined" && historyCommitTimeout !== undefined) {
      window.clearTimeout(historyCommitTimeout)
    }
  })

  const artifactMatchesFilter = (artifact: AgentArtifact) => {
    if (isDocxArtifact(artifact) && !docxEnabled()) return false
    switch (filter()) {
      case "projects":
        return true
      case "markdown":
        return shouldShowArtifactInDocsTab(artifact)
      case "image_generation":
        return isImageArtifact(artifact)
      case "audio":
        return isAudioArtifact(artifact)
      case "bookmark":
        return isBookmarkArtifact(artifact)
    }
  }
  const artifactMatchesSourceFilter = (artifact: AgentArtifact) => {
    switch (sourceFilter()) {
      case "all":
        return true
      case "generated":
        return artifact.artifactType !== "attachment"
      case "uploaded":
        return artifact.artifactType === "attachment"
    }
  }

  const filteredItems = createMemo<SavedItem[]>(() => {
    const query = searchQuery().trim().toLowerCase()
    const selectedKey = selectedArtifactId()
    const items: SavedItem[] = []

    for (const artifact of loadedArtifacts()) {
      if (!artifactMatchesFilter(artifact)) continue
      if (!artifactMatchesSourceFilter(artifact)) continue
      if (!shouldIncludeArtifactInSavedList(artifact, selectedKey)) continue
      const bookmarkPreview = isBookmarkArtifact(artifact)
        ? getBookmarkPreview(artifact)
        : ""
      if (
        query &&
        !artifact.title.toLowerCase().includes(query) &&
        !artifact.path.toLowerCase().includes(query) &&
        !artifact.fileType.toLowerCase().includes(query) &&
        !getArtifactKindLabel(artifact).toLowerCase().includes(query) &&
        !bookmarkPreview.toLowerCase().includes(query)
      ) {
        continue
      }
      items.push({
        id: artifact.id,
        artifact,
        timestamp: timestampValue(artifact.updatedAt || artifact.createdAt),
      })
    }

    return items.sort((a, b) => b.timestamp - a.timestamp)
  })
  const hiddenTreeRootSegment = () => {
    switch (filter()) {
      case "markdown":
        return "docs"
      case "bookmark":
        return "bookmarks"
      default:
        return ""
    }
  }
  const artifactTree = createMemo(() =>
    buildArtifactTree(filteredItems(), hiddenTreeRootSegment(), {
      namespaceByAgent: isAllConversationsList(),
    })
  )

  const listIsLoading = () =>
    filteredItems().length === 0 && artifactsQuery.isLoading
  const listHasError = () => artifactsQuery.error
  const listIsFetchingMore = () => artifactsQuery.isFetchingNextPage
  const listHasNextPage = () => !!artifactsQuery.hasNextPage
  const activeFilterLabel = () =>
    filterOptions.find((option) => option.id === filter())?.label ?? msg("Docs")
  const searchPlaceholder = () =>
    t(msg("Search {{filter}}..."), {
      filter: t(activeFilterLabel()).toLowerCase(),
    })
  const emptyListState = () => {
    const hasSearch = !!searchQuery().trim()
    switch (filter()) {
      case "markdown":
        return {
          icon: FileText,
          title: hasSearch ? t(msg("No docs found")) : t(msg("No docs yet")),
          description: hasSearch
            ? t(msg("Try another title, path, or file type."))
            : t(msg("Create a doc or ask Ditto to save Markdown here.")),
        }
      case "projects":
        return {
          icon: Briefcase,
          title: hasSearch
            ? t(msg("No projects found"))
            : t(msg("No projects yet")),
          description: hasSearch
            ? t(msg("Try another project name or file path."))
            : t(
                msg(
                  "Generated app projects will appear here when Ditto saves them."
                )
              ),
        }
      case "image_generation":
        return {
          icon: FileImage,
          title: hasSearch
            ? t(msg("No images found"))
            : t(msg("No images yet")),
          description: hasSearch
            ? t(msg("Try another image title or path."))
            : t(msg("Generated and uploaded images will collect here.")),
        }
      case "audio":
        return {
          icon: AudioLines,
          title: hasSearch ? t(msg("No audio found")) : t(msg("No audio yet")),
          description: hasSearch
            ? t(msg("Try another audio title or path."))
            : t(
                msg(
                  "Audio artifacts will appear here when a task creates them."
                )
              ),
        }
      case "bookmark":
        return {
          icon: BookmarkCheck,
          title: hasSearch
            ? t(msg("No bookmarks found"))
            : t(msg("No bookmarks yet")),
          description: hasSearch
            ? t(msg("Try another phrase from a saved exchange."))
            : t(msg("Bookmark useful exchanges to keep them in Files.")),
        }
    }
  }
  const folderIsExpanded = (folderKey: string, folderPath?: string) =>
    !!searchQuery().trim() ||
    expandedFolders()[folderKey] === true ||
    (!!folderPath && expandedFolders()[folderPath] === true)
  const toggleFolder = (folderKey: string) => {
    setExpandedFolders((current) => ({
      ...current,
      [folderKey]: !current[folderKey],
    }))
  }
  const fetchNextArtifactsPage = () => {
    if (!listHasNextPage() || artifactsQuery.isFetchingNextPage) return
    void artifactsQuery.fetchNextPage()
  }
  const handleListScroll = () => {
    rememberListScroll()
    if (usesTreeView()) return
    const element = listScrollRef
    if (!element) return
    const distanceFromBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight
    if (distanceFromBottom < 240) fetchNextArtifactsPage()
  }

  onSettled(() => {
    if (typeof window === "undefined") return
    const mediaQuery = window.matchMedia("(min-width: 768px)")
    const handleChange = () => setIsWideViewport(mediaQuery.matches)
    handleChange()
    mediaQuery.addEventListener("change", handleChange)
    return () => mediaQuery.removeEventListener("change", handleChange)
  })

  onSettled(() => {
    if (typeof window === "undefined") return
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      const targetElement = target instanceof HTMLElement ? target : null
      if (
        targetElement instanceof HTMLElement &&
        (targetElement.isContentEditable ||
          ["textarea", "select"].includes(targetElement.tagName.toLowerCase()))
      ) {
        return
      }

      const modifier = event.metaKey || event.ctrlKey
      if (!modifier || event.altKey || event.key.toLowerCase() !== "n") return
      event.preventDefault()
      openNewDocumentPrompt()
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  })

  // Conflicts are per-artifact: switching files clears any pending banner.
  const conflictArtifactKey = createMemo(() => selectedArtifactId())

  const draftIsLoaded = () => {
    const id = selectedArtifactId()
    return !!id && draftLoadedArtifactId() === id
  }

  const currentDraftSignature = () => {
    const artifact = selectedArtifact()
    if (!artifact) return ""
    return draftSignatureFor(
      artifact.id,
      draftTitle(),
      draftPath(),
      draftContent()
    )
  }

  const contentIsDirty = () =>
    !!selectedArtifact()?.editable &&
    !!selectedRead() &&
    draftContent() !== selectedRead()?.content

  const metadataIsDirty = () => {
    const read = selectedRead()
    const selected = selectedArtifact()
    const artifact =
      read && read.artifact.id === selected?.id ? read.artifact : selected
    if (!artifact) return false
    return (
      draftTitle().trim() !== artifact.title ||
      draftPath().trim() !== artifact.path
    )
  }

  const isDirty = () =>
    draftIsLoaded() &&
    (contentIsDirty() || metadataIsDirty()) &&
    currentDraftSignature() !== lastSavedDraftSignature()
  const isSaving = () => updateContent.isPending || renameArtifact.isPending
  const artifactSyncLabel = () => {
    if (isSaving()) return t(msg("Saving changes"))
    if (saveConflict()) return t(msg("Save conflict"))
    if (isDirty()) return t(msg("Autosaving soon"))
    return t(msg("Saved"))
  }
  const selectedIsTruncated = () => selectedRead()?.truncated ?? false

  const handleCopy = async (
    value: string,
    label: string,
    messages: { success?: string; failure?: string } = {}
  ) => {
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      toast.success(messages.success ?? t(msg("{{label}} copied"), { label }))
    } catch (error) {
      console.error("Failed to copy artifact value:", error)
      toast.error(
        messages.failure ??
          t(msg("Failed to copy {{label}}"), { label: label.toLowerCase() })
      )
    }
  }

  const artifactDownloadName = (artifact: AgentArtifact) =>
    artifact.originalFilename || artifact.path || artifact.title || "artifact"

  // Exports read what the user sees while they have unsaved edits, otherwise
  // the authoritative saved body — which also covers files the viewer's read
  // window truncates. One in-flight body per (artifact, revision) so the menu's
  // Markdown → PDF → CSV clicks share a single fetch.
  let exportBodyCache: { key: string; body: Promise<string> } | null = null
  const exportSourceContent = async (artifact: AgentArtifact) => {
    if (isDirty()) return draftContent()
    const key = `${artifact.id}:${artifact.revision}`
    if (exportBodyCache?.key !== key) {
      const kg = resolvedArtifactReadKG(activeKgID())
      const body = fetchAgentArtifactContent(
        artifact.agentId || selectedArtifactAgentId(),
        artifact.id,
        { kg }
      ).then((response) => response.text())
      exportBodyCache = { key, body }
      body.catch(() => {
        if (exportBodyCache?.key === key) exportBodyCache = null
      })
    }
    return exportBodyCache.body
  }

  const handleDownloadMarkdown = async (artifact: AgentArtifact) => {
    try {
      downloadBlob(
        new Blob([await exportSourceContent(artifact)], {
          type: "text/markdown;charset=utf-8",
        }),
        filenameWithExtension(artifactDownloadName(artifact), "md")
      )
      track("artifacts", {
        action: "download_markdown",
        type: artifact.artifactType,
      })
    } catch (error) {
      console.error("Failed to download artifact Markdown:", error)
      toast.error(t(msg("Failed to download Markdown")))
    }
  }

  const handleDownloadCsv = async (artifact: AgentArtifact) => {
    try {
      saveCsvFile(
        artifact,
        extractCsvBody(await exportSourceContent(artifact)),
        artifactDownloadName(artifact)
      )
      track("artifacts", {
        action: "download_csv",
        type: artifact.artifactType,
      })
    } catch (error) {
      console.error("Failed to download artifact CSV:", error)
      toast.error(t(msg("Failed to download CSV")))
    }
  }

  const askForExternalImages = useExternalImageConsent()
  const handleDownloadPdf = async (artifact: AgentArtifact) => {
    try {
      const content = await exportSourceContent(artifact)
      const blob = await markdownToPdfBlob(
        content,
        artifact.title || artifact.path,
        {
          resolveImageURL: loadArtifactImageURL,
          includeExternalImages: await askForExternalImages(content),
        }
      )
      downloadBlob(
        blob,
        filenameWithExtension(artifactDownloadName(artifact), "pdf")
      )
      track("artifacts", {
        action: "download_pdf",
        type: artifact.artifactType,
      })
    } catch (error) {
      console.error("Failed to download artifact PDF:", error)
      toast.error(t(msg("Failed to download PDF")))
    }
  }

  // Saves the stored file itself (image, generated PDF, audio, HTML, DOCX…)
  // through the authenticated content route rather than opening the presigned
  // storage URL, which renders inline and expires (#2703).
  const fileDownload = useArtifactFileDownload({ entry: "files_header" })
  const handleDownloadFile = (artifact: AgentArtifact) =>
    fileDownload.download({
      ...artifact,
      agentId: artifact.agentId || selectedArtifactAgentId(),
    })

  const handleSave = async (options?: {
    auto?: boolean
    baseRevision?: number
  }): Promise<ArtifactSaveOutcome> => {
    const target = captureArtifactWriteTarget()
    if (!target) return { status: "skipped", reason: "unresolved-workspace" }
    const artifact = selectedArtifact()
    const read = selectedRead()
    const signature = currentDraftSignature()
    if (
      !artifact ||
      !read ||
      readQuery.error ||
      isSaving() ||
      artifactSaveInFlight ||
      !isDirty()
    )
      return { status: "skipped", reason: "not-ready-or-not-dirty" }
    // While a revision conflict is unresolved, autosaves pause; the conflict
    // banner's explicit actions are the only way forward for silent saves.
    if (options?.auto && saveConflict())
      return { status: "skipped", reason: "existing-conflict" }
    if (contentIsDirty() && read?.truncated) {
      toast.error(t(msg("Cannot save a truncated file")))
      return { status: "skipped", reason: "truncated" }
    }

    artifactSaveInFlight = true
    try {
      const ownerAgentId = artifact.agentId || selectedArtifactAgentId()
      const nextPath = draftPath().trim()
      const nextTitle = titleFromPath(nextPath, draftTitle())
      const shouldSaveContent = contentIsDirty()
      const shouldSaveMetadata = metadataIsDirty()
      const baseRevision = options?.baseRevision ?? draftBaseRevision()
      let acknowledgedRevision = baseRevision
      if (shouldSaveContent) {
        const updated = await updateContent.mutate({
          agentId: ownerAgentId,
          artifactId: artifact.id,
          content: draftContent(),
          path: shouldSaveMetadata ? nextPath : undefined,
          title: nextTitle,
          baseRevision,
          kg: target.kgID,
          silent: options?.auto,
        })
        acknowledgedRevision = updated.revision
      }

      if (shouldSaveMetadata && !shouldSaveContent) {
        const updated = await renameArtifact.mutate({
          agentId: ownerAgentId,
          artifactId: artifact.id,
          path: nextPath,
          title: nextTitle,
          baseRevision,
          kg: target.kgID,
          silent: options?.auto,
        })
        acknowledgedRevision = updated.revision
      }

      if (
        selectedArtifactId() !== artifact.id ||
        !artifactWriteTargetStillActive(target)
      ) {
        return {
          status: "saved",
          artifactId: artifact.id,
          kgID: target.kgID,
          previousRevision: baseRevision,
          revision: acknowledgedRevision,
        }
      }
      setDraftBaseRevision((current) => Math.max(current, acknowledgedRevision))
      setLastSavedDraftSignature(signature)
      setSaveConflict(false)
      track("artifacts", { action: options?.auto ? "autosave" : "save" })
      return {
        status: "saved",
        artifactId: artifact.id,
        kgID: target.kgID,
        previousRevision: baseRevision,
        revision: acknowledgedRevision,
      }
    } catch (error) {
      if (hasErrorStatus(error, 409)) {
        // Both autosave and Cmd/Ctrl+S preserve the local draft and expose the
        // same explicit CAS resolution path. Manual saves also get the hook's
        // toast and exact-KG refetch.
        setSaveConflict(true)
        return {
          status: "conflict",
          artifactId: artifact.id,
          kgID: target.kgID,
          revision: options?.baseRevision ?? draftBaseRevision(),
        }
      }
      console.error("Failed to save artifact:", error)
      return { status: "skipped", reason: "save-failed" }
    } finally {
      artifactSaveInFlight = false
    }
  }

  // Load the saved revision while preserving the local draft as redo.
  const resolveConflictReloadTheirs = async () => {
    try {
      const recoverableDraft = currentEditSnapshot()
      const result = await readQuery.refetch()
      if (result.error) throw result.error
      const read = result.data
      if (!read) {
        throw result.error ?? new Error("Failed to load latest version")
      }
      if (read.artifact.id !== selectedArtifactId()) return
      const signature = draftSignatureFor(
        read.artifact.id,
        read.artifact.title,
        read.artifact.path,
        read.content
      )

      setDraftTitle(read.artifact.title)
      setDraftPath(read.artifact.path)
      setDraftContent(read.content)
      setDraftSourceArtifactId(read.artifact.id)
      setDraftLoadedArtifactId(read.artifact.id)
      setDraftSourceSignature(signature)
      setLastSavedDraftSignature(signature)
      setDraftBaseRevision(read.revision)
      setSaveConflict(false)

      const authoritative = {
        artifactId: read.artifact.id,
        title: read.artifact.title,
        path: read.artifact.path,
        content: read.content,
      }
      setEditHistory(
        recoverableDraft &&
          recoverableDraft.artifactId === authoritative.artifactId
          ? createArtifactConflictReloadHistory(authoritative, recoverableDraft)
          : createArtifactEditHistory(authoritative)
      )
      if (recoverableDraft) {
        toast.success(
          t(msg("Saved version loaded. Redo restores your local edits."))
        )
      }
    } catch (error) {
      console.error("Failed to reload latest artifact version:", error)
      toast.error(t(msg("Failed to load their version")))
    }
  }

  // "Keep my edits": refetch to get the fresh revision, then save the
  // local draft on top of it.
  const resolveConflictKeepMine = async () => {
    try {
      const result = await readQuery.refetch()
      if (result.error) throw result.error
      const read = result.data
      if (!read) {
        throw result.error ?? new Error("Failed to load latest revision")
      }
      if (read.artifact.id !== selectedArtifactId()) return
      setSaveConflict(false)
      await handleSave({ baseRevision: read.revision })
    } catch (error) {
      console.error("Failed to overwrite with local version:", error)
      toast.error(t(msg("Failed to save your version")))
    }
  }

  const parseFirstArtifactEditPlan = (outputs: string[]) => {
    for (const output of outputs) {
      try {
        return parseArtifactEditPlan(output)
      } catch {}
    }
    return null
  }

  const parseGeneratedPdfSourceRewrite = (
    value: unknown
  ): GeneratedPdfSourceRewrite | null => {
    const parseCandidate = (
      candidate: unknown,
      depth = 0
    ): GeneratedPdfSourceRewrite | null => {
      if (depth > 4) return null
      if (typeof candidate === "string") {
        const stripped = candidate
          .trim()
          .replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1")
        try {
          return parseCandidate(JSON.parse(stripped), depth + 1)
        } catch {
          const firstBrace = stripped.indexOf("{")
          const lastBrace = stripped.lastIndexOf("}")
          if (firstBrace < 0 || lastBrace <= firstBrace) return null
          try {
            return parseCandidate(
              JSON.parse(stripped.slice(firstBrace, lastBrace + 1)),
              depth + 1
            )
          } catch {
            return null
          }
        }
      }
      if (Array.isArray(candidate)) {
        for (const item of candidate) {
          const parsed = parseCandidate(item, depth + 1)
          if (parsed) return parsed
        }
        return null
      }
      if (!candidate || typeof candidate !== "object") return null
      const record = candidate as Record<string, unknown>
      if (
        record.type === "artifact.source_rewrite" &&
        typeof record.artifactId === "string" &&
        typeof record.baseRevision === "number" &&
        typeof record.content === "string"
      ) {
        return {
          artifactId: record.artifactId,
          baseRevision: record.baseRevision,
          content: record.content,
          summary:
            typeof record.summary === "string" ? record.summary : undefined,
        }
      }
      for (const key of ["data", "output", "result", "rewrite"]) {
        const parsed = parseCandidate(record[key], depth + 1)
        if (parsed) return parsed
      }
      return null
    }

    return parseCandidate(value)
  }

  const shortBlockLabel = (markdown: string) => {
    const firstLine = markdown
      .split(/\r?\n/, 1)[0]
      .replace(/^#{1,6}\s+/, "")
      .replace(/^[-*]\s+/, "")
      .trim()
    if (!firstLine) return t(msg("empty block"))
    return firstLine.length > 56 ? `${firstLine.slice(0, 53)}...` : firstLine
  }

  const describeArtifactAssistantChanges = (
    submittedContent: string,
    plan: ArtifactEditPlan
  ) => {
    const document = parseArtifactMarkdown(submittedContent)
    const blockForId = (blockId: string) => {
      const exact = document.blocks.find((block) => block.id === blockId)
      if (exact) return exact
      if (!/^\d+$/.test(blockId)) return null
      const position = Number(blockId)
      return document.blocks[position - 1] ?? document.blocks[position] ?? null
    }
    return plan.operations.map((operation) => {
      if (operation.type === "append")
        return t(msg("Append new markdown at the end"))
      const block = blockForId(operation.blockId)
      const target = block
        ? shortBlockLabel(block.markdown)
        : t(msg("block {{id}}"), { id: operation.blockId })
      switch (operation.type) {
        case "replace_block":
          return t(msg('Replace "{{target}}"'), { target })
        case "insert_before":
          return t(msg('Insert before "{{target}}"'), { target })
        case "insert_after":
          return t(msg('Insert after "{{target}}"'), { target })
        case "delete_block":
          return t(msg('Delete "{{target}}"'), { target })
      }
    })
  }

  const buildArtifactEditPrompt = (
    artifact: AgentArtifact,
    revision: number,
    content: string,
    instruction: string,
    conversation: ArtifactAssistantMessage[]
  ) => {
    // For project files, tell the LLM to use the code agent tool instead of inline edits
    const meta = (artifact.metadata ?? {}) as Record<string, unknown>
    const projectDir = meta.projectDir as string | undefined
    const projectName = meta.project as string | undefined
    if (projectDir) {
      return `${artifactEditPromptMarker}

The user is editing a file in their project "${projectName || projectDir}" (folder: ${projectDir}).
They want to make changes to this project using the coding agent.

IMPORTANT: Use the execute_agent_job tool to run a code task for this request. The agent will modify the project files directly. Do NOT try to edit the artifact inline — use the agent tool instead.

The file being viewed: ${stripMdWrapper(artifact.path)}
Current file content (for context):
${content.slice(0, 2000)}${content.length > 2000 ? "\n... [truncated]" : ""}

User request:
${instruction}`
    }

    const document = parseArtifactMarkdown(content)
    return `${artifactEditPromptMarker}

You are in a compact chat attached to a markdown artifact in Ditto. You can talk with the user about the document before proposing changes.

If the user is asking a question, brainstorming, asking what you would change, or clarifying intent, answer conversationally in chat and do not call tools.

When the user asks you to actually change the file or approves a direction, propose the edit by calling the artifacts tool with operation="edit_plan" and include artifact_id, base_revision, operations, and summary. Each operation must use backend field names: type, block_id, and content. If tools are unavailable and you are proposing an edit, return only a JSON artifact.edit_plan and do not include prose outside JSON.

Rules:
- Use the exact block IDs from the structured document.
- Do not use position numbers such as "1" as block_id unless no id is available.
- For replace_block, insert_before, insert_after, and delete_block, put the selected block id in block_id.
- For replace_block, insert_before, insert_after, and append, put markdown in content.
- When the user asks you to add, insert, make, or generate a new image for this document, call create_image first. After the image tool returns, call artifacts with operation="edit_plan" to insert markdown image syntax into the document.
- When adding an image from a generated or saved artifact, use markdown image syntax. Prefer the artifact URI from the tool result: ![short alt text](ditto://artifact/{agentId}/{artifactId}). If the tool result only gives a browser-loadable previewURL, fileURL, or downloadURL, use that URL as the image source.
- If a create_image tool result says the image was already displayed, that only applies to normal chat. For this file editor request, still insert the generated image into the markdown document when the user asked you to.
- Do not paste bare artifact links into the document.
- Prefer the smallest set of operations that satisfies the user request.
- Preserve markdown formatting unless the user asks to change it.
- Set artifact_id/artifactId and base_revision/baseRevision exactly as provided.

Artifact:
${JSON.stringify(
  {
    artifactId: artifact.id,
    agentId: artifact.agentId || agentId(),
    path: stripMdWrapper(artifact.path),
    title: stripMdWrapper(artifact.title),
    baseRevision: revision,
  },
  null,
  2
)}

Structured document:
${JSON.stringify(artifactDocumentForPrompt(document), null, 2)}

Conversation so far:
${JSON.stringify(
  conversation.map((message) => ({
    role: message.role,
    content: message.content,
  })),
  null,
  2
)}

User request:
${instruction}`
  }

  const buildGeneratedPdfSourceEditPrompt = (
    artifact: AgentArtifact,
    revision: number,
    content: string,
    instruction: string,
    conversation: ArtifactAssistantMessage[]
  ) => `${artifactEditPromptMarker}

You are in a compact chat attached to a generated PDF artifact in Ditto. The PDF is rendered from editable HTML source. The user is editing the PDF's source, not creating a separate HTML file.

If the user is asking a question, brainstorming, asking what you would change, or clarifying intent, answer conversationally and do not call tools.

When the user asks you to actually change the PDF, return only one JSON object with this exact shape:
{
  "type": "artifact.source_rewrite",
  "artifactId": "${artifact.id}",
  "baseRevision": ${revision},
  "content": "<complete updated HTML document source>",
  "summary": "Short description of the change"
}

Rules:
- Do not call tools.
- Do not create an HTML artifact.
- Do not create a new PDF artifact.
- Do not change the path or file extension.
- Preserve a complete HTML document in content.
- Set artifactId and baseRevision exactly as provided.
- The app will PATCH the existing PDF artifact and the backend will regenerate the PDF bytes from the HTML source.

Current generated PDF artifact:
${JSON.stringify(
  {
    artifactId: artifact.id,
    agentId: artifact.agentId || agentId(),
    path: artifact.path,
    title: artifact.title,
    baseRevision: revision,
    fileType: artifact.fileType,
    contentType: artifact.contentType,
  },
  null,
  2
)}

Current HTML source:
${content}

Conversation so far:
${JSON.stringify(
  conversation.map((message) => ({
    role: message.role,
    content: message.content,
  })),
  null,
  2
)}

User request:
${instruction}`

  const buildImageArtifactEditPrompt = (
    artifact: AgentArtifact,
    imageURL: string,
    instruction: string,
    conversation: ArtifactAssistantMessage[]
  ) => `You are in a compact chat attached to an image artifact in Ditto. The user is asking for natural-language image editing.

If the user is asking a question, brainstorming, asking what you would change, or clarifying intent, answer conversationally and do not call tools.

When the user asks you to actually change the image or approves a direction, call the edit_image tool with artifact_id set exactly to the current artifact ID, agent_id set exactly to the current artifact agent ID, artifact_uri set exactly to the current artifact URI, image_url set to the current image URL, prompt set to the user's requested edit, and a short title for the edited image.

After the edited image is created, present the new image artifact so the artifact viewer can update to the edited result. If tools are unavailable, explain briefly that image editing is not available yet.

Current image artifact:
${JSON.stringify(
  {
    artifactId: artifact.id,
    agentId: artifact.agentId || agentId(),
    artifactURI: `ditto://artifact/${artifact.agentId || agentId()}/${artifact.id}`,
    title: artifact.title,
    path: artifact.path,
    contentType: artifact.contentType,
    fileType: artifact.fileType,
    previewURL: artifact.previewURL,
    downloadURL: artifact.downloadURL,
    fileURL: artifact.fileURL,
    imageURL,
  },
  null,
  2
)}

Conversation so far:
${JSON.stringify(
  conversation.map((message) => ({
    role: message.role,
    content: message.content,
  })),
  null,
  2
)}

User request:
${instruction}`

  const applyAssistantEditPlan = async (
    plan: ArtifactEditPlan,
    submittedContent: string,
    submittedArtifactId: string,
    submittedRevision: number,
    preparedContent?: string
  ): Promise<ArtifactAssistantApplyOutcome> => {
    const artifact = selectedArtifact()
    if (!artifact || artifact.id !== submittedArtifactId) {
      toast.error(t(msg("That file changed before Ditto finished. Try again.")))
      return { status: "skipped", reason: "artifact-changed" }
    }
    if (plan.artifactId !== submittedArtifactId) {
      toast.error(t(msg("Ditto returned an edit for a different file.")))
      return { status: "skipped", reason: "wrong-artifact" }
    }
    if (plan.baseRevision !== submittedRevision) {
      toast.error(t(msg("Ditto edited an older file revision. Try again.")))
      return { status: "skipped", reason: "stale-plan" }
    }
    if (draftContent() !== submittedContent) {
      toast.error(
        t(msg("The file changed while Ditto was editing. Try again."))
      )
      return { status: "skipped", reason: "dirty-draft" }
    }
    if (saveConflict()) {
      toast.error(
        t(msg("Resolve the current file conflict before applying this edit."))
      )
      return { status: "skipped", reason: "existing-conflict" }
    }

    const nextContent =
      preparedContent ??
      serializeArtifactMarkdown(
        applyArtifactEditPlan(parseArtifactMarkdown(submittedContent), plan)
      )
    updateDraftContent(nextContent)
    setEditorRestoreToken((token) => token + 1)
    flushEditHistoryCommit()
    const save = await handleSave({
      auto: true,
      baseRevision: plan.baseRevision,
    })
    if (save.status !== "saved") return save
    track("artifacts", { action: "assistant_edit" })
    return { ...save, status: "applied" }
  }

  const applyGeneratedPdfSourceRewrite = async (
    rewrite: GeneratedPdfSourceRewrite,
    submittedContent: string,
    submittedArtifactId: string,
    submittedRevision: number
  ) => {
    const artifact = selectedArtifact()
    if (
      !artifact ||
      artifact.id !== submittedArtifactId ||
      !isGeneratedPdfArtifact(artifact)
    ) {
      toast.error(t(msg("That PDF changed before Ditto finished. Try again.")))
      return
    }
    if (rewrite.artifactId !== submittedArtifactId) {
      toast.error(t(msg("Ditto returned an edit for a different PDF.")))
      return
    }
    if (rewrite.baseRevision !== submittedRevision) {
      toast.error(t(msg("Ditto edited an older PDF revision. Try again.")))
      return
    }
    if (draftContent() !== submittedContent) {
      toast.error(
        t(msg("The PDF source changed while Ditto was editing. Try again."))
      )
      return
    }

    const nextContent = rewrite.content
    updateDraftContent(nextContent)
    setEditorRestoreToken((token) => token + 1)
    flushEditHistoryCommit()
    await updateContent.mutate({
      agentId: artifact.agentId || selectedArtifactAgentId(),
      artifactId: artifact.id,
      content: nextContent,
      title: draftTitle(),
      baseRevision: rewrite.baseRevision,
      silent: false,
    })
    const signature = draftSignatureFor(
      artifact.id,
      draftTitle(),
      draftPath(),
      nextContent
    )
    setDraftSourceSignature(signature)
    setLastSavedDraftSignature(signature)
    track("artifacts", { action: "assistant_pdf_source_rewrite" })
  }

  const applyPendingArtifactAssistantEdit = async () => {
    const pending = pendingArtifactAssistantEdit()
    if (!pending || artifactAssistantApplying()) return
    setArtifactAssistantApplying(true)
    try {
      const outcome = await applyAssistantEditPlan(
        pending.plan,
        pending.submittedContent,
        pending.submittedArtifactId,
        pending.submittedRevision,
        pending.nextContent
      )
      const resolution = artifactAssistantApplyResolution(
        outcome,
        pending.recoveredConflict
      )
      if (resolution.clearPending) {
        setPendingArtifactAssistantEdit(null)
      }
      appendArtifactAssistantMessage("assistant", resolution.message, false)
    } finally {
      setArtifactAssistantApplying(false)
    }
  }

  const discardPendingArtifactAssistantEdit = () => {
    setPendingArtifactAssistantEdit(null)
    appendArtifactAssistantMessage(
      "assistant",
      t(msg("Discarded that draft.")),
      false
    )
    track("artifacts", { action: "assistant_edit_discard" })
  }

  const appendArtifactAssistantMessage = (
    role: ArtifactAssistantMessage["role"],
    content: string,
    notify = true
  ) => {
    if (notify && role === "assistant" && !artifactAssistantOpen()) {
      setArtifactAssistantHasUnread(true)
    }
    setArtifactAssistantMessages((messages) => [
      ...messages,
      {
        id: `${Date.now()}-${messages.length}`,
        role,
        content,
      },
    ])
  }

  const handleArtifactAssistantArtifactPresented = (
    data: ArtifactPresentedEventData
  ) => {
    const parsedArtifact = AgentArtifactSchema.safeParse(data.artifact)
    if (!parsedArtifact.success) {
      void artifactsQuery.refetch()
      return
    }

    const artifact = {
      ...parsedArtifact.data,
      fileURL: data.fileURL || parsedArtifact.data.fileURL,
      previewURL: data.previewURL || parsedArtifact.data.previewURL,
    }
    if (!isImageArtifact(artifact)) {
      void artifactsQuery.refetch()
      return
    }

    setPresentedArtifactImages((current) => ({
      ...current,
      [artifact.id]: artifact,
    }))
    setArtifactImageHydrationToken((token) => token + 1)
    setEditorRestoreToken((token) => token + 1)
    const selected = selectedArtifact()
    if (selected && isImageArtifact(selected, selectedRead()?.attachment)) {
      setImageEditVersions((versions) => {
        const current = selectedArtifact()
        const next =
          current && !versions.some((v) => v.id === current.id)
            ? [...versions, snapshot(current)]
            : versions
        return next.some((v) => v.id === artifact.id)
          ? next
          : [...next, snapshot(artifact)]
      })
      setFilter("image_generation")
      setSelectedArtifactId(artifact.id, artifact.agentId)
    }
    void artifactsQuery.refetch()
  }

  const appendStreamingToolCalls = (toolCalls: ToolCallInfo[]) => {
    setArtifactAssistantStreamingParts((prev) => [
      ...prev,
      ...toolCalls.map(
        (tc): ContentV2 => ({
          type: "tool_call",
          content: "",
          toolCall: {
            id: tc.id,
            name: tc.name,
            args: tc.args,
            rawArguments: tc.args,
          },
        })
      ),
    ])
  }

  const updateStreamingToolCallProgress = (toolCallData: any) => {
    const id = toolCallData.id || ""
    const argsDelta = toolCallData.arguments || ""
    if (!id && !argsDelta) return
    const parts = artifactAssistantStreamingParts()
    let targetId = id
    if (!targetId) {
      for (let i = parts.length - 1; i >= 0; i--) {
        if (parts[i]?.type === "tool_call") {
          targetId = parts[i].toolCall?.id || ""
          break
        }
      }
    }
    if (targetId && argsDelta) {
      const prev = artifactAssistantStreamingArgs()
      const current = prev.get(targetId) || ""
      // Tool arguments arrive as ordered deltas; repeated fragments are valid.
      const next = new Map(prev)
      next.set(targetId, current + argsDelta)
      setArtifactAssistantStreamingArgs(next)
    }
    if (id && !parts.some((p) => p.toolCall?.id === id)) {
      setArtifactAssistantStreamingParts((prev) => [
        ...prev,
        {
          type: "tool_call",
          content: "",
          toolCall: {
            id,
            name: toolCallData.name || "",
            args: "",
            rawArguments: argsDelta,
          },
        },
      ])
    }
  }

  const completeStreamingToolCall = (id: string, name: string) => {
    setArtifactAssistantStreamingParts((prev) =>
      prev.map((p) =>
        p.toolCall?.id === id
          ? {
              ...p,
              toolCall: {
                ...p.toolCall!,
                name,
                args:
                  artifactAssistantStreamingArgs().get(id) || p.toolCall!.args,
              },
            }
          : p
      )
    )
  }

  const submitImageArtifactAssistantInstruction = async (
    instruction: string,
    attachments: PromptV2Content[],
    context: ArtifactAssistantSubmissionContext
  ): Promise<boolean> => {
    const { artifact, attachment, target } = context
    const imageURL =
      getArtifactOpenURL(artifact, attachment) ||
      getArtifactPreviewURL(artifact, attachment)
    if (!imageURL || artifactAssistantBusy()) return false
    if (!artifactAssistantSubmissionContextStillActive(context)) return false

    setArtifactAssistantComposerOpen(true)
    setPendingArtifactAssistantEdit(null)
    const conversation = artifactAssistantMessages()
    appendArtifactAssistantMessage("user", instruction)
    const responseChunks: string[] = []
    setArtifactAssistantStreamingParts([])
    setArtifactAssistantStreamingArgs(new Map())
    setArtifactAssistantBusy(true)
    setArtifactAssistantStreamActive(true)

    try {
      const responseText = await prompt({
        input: [
          {
            type: "text",
            content: buildImageArtifactEditPrompt(
              artifact,
              imageURL,
              instruction,
              conversation
            ),
          },
          {
            type: "image",
            content: imageURL,
            originalFilename:
              artifact.originalFilename || artifact.title || artifact.path,
          },
          ...attachments,
        ],
        sessionId: artifact.agentId || agentId(),
        kgID: target.kgID,
        source: "artifact_image_edit",
        inputSummary: [
          {
            type: "text",
            content: instruction,
          },
        ],
        textCallback: (chunk) => responseChunks.push(chunk),
        onToolCalls: appendStreamingToolCalls,
        onToolCallProgress: updateStreamingToolCallProgress,
        onToolCallCompleted: completeStreamingToolCall,
        onArtifactPresented: handleArtifactAssistantArtifactPresented,
      })
      if (!artifactAssistantSubmissionContextStillActive(context)) return false
      const reply = (responseText || responseChunks.join("")).trim()
      appendArtifactAssistantMessage(
        "assistant",
        reply || t(msg("I sent that image edit request."))
      )
      track("artifacts", { action: "assistant_image_edit" })
      return true
    } catch (error) {
      console.error("Failed to apply image artifact assistant edit:", error)
      toast.error(getErrorMessage(error))
      return false
    } finally {
      setArtifactAssistantStreamActive(false)
      setArtifactAssistantBusy(false)
      setArtifactAssistantStreamingParts([])
      setArtifactAssistantStreamingArgs(new Map())
    }
  }

  const submitDocxArtifactAssistantInstruction = async (
    instruction: string,
    _attachments: PromptV2Content[],
    context: ArtifactAssistantSubmissionContext
  ): Promise<boolean> => {
    const { artifact, target, user } = context
    const session = getDocxSession(artifact.id)
    if (!session || artifactAssistantBusy()) {
      toast.error(
        t(msg("The Word document is still opening. Try again in a moment."))
      )
      return false
    }
    if (!artifactAssistantSubmissionContextStillActive(context)) return false
    const selectedText = artifactAssistantSelectedText().trim()
    const promptWithSelection = selectedText
      ? `${instruction}\n\nUse this selected document text as the edit context:\n${selectedText}`
      : instruction
    // Submission is scoped from the immutable selected-artifact snapshot, not
    // the sidebar's reactive job signal. The signal may still be clearing
    // during a fast document switch; the artifact itself is authoritative.
    const existingJobId = selectedDocxTaskID(artifact.id, artifact)
    setArtifactAssistantBusy(true)
    try {
      const proposal = await createDocxEditProposal(user.uid, {
        prompt: promptWithSelection,
        agentId: artifact.agentId || "main",
        ...(existingJobId ? { jobId: existingJobId } : {}),
        title: artifact.title,
        artifactId: artifact.id,
        path: artifact.path,
        baseRevision: session.revision,
        kgID: target.kgID,
      })
      if (!artifactAssistantSubmissionContextStillActive(context)) return false
      setArtifactAssistantDocxJobId(proposal.jobId)
      setArtifactAssistantDocxJobKgID(target.kgID)
      setArtifactAssistantSelectedText("")
      setArtifactAssistantOpen(true)
      setArtifactAssistantComposerOpen(false)
      // The document already shows this job's live activity beside the exact
      // Word render. Keep that context visible instead of letting the desktop
      // shell's generic 0 -> running task behavior switch Files to Tasks.
      suppressNextAgentTaskAutoOpen()
      try {
        await approveAgentJob(user.uid, proposal.jobId)
      } finally {
        invalidateAgentJobScope(user.uid, target.kgID, proposal.jobId)
      }
      await artifactAssistantDocxJobQuery.refetch()
      track("artifacts", { action: "assistant_docx_edit_dispatched" })
      return true
    } catch (error) {
      console.error("Failed to start Word artifact edit:", error)
      toast.error(getErrorMessage(error))
      appendArtifactAssistantMessage(
        "assistant",
        t(msg("I couldn't start that Word edit. Please try sending it again.")),
        false
      )
      return false
    } finally {
      setArtifactAssistantBusy(false)
    }
  }

  const submitArtifactAssistantInstruction = async (
    instruction: string,
    attachments: PromptV2Content[],
    context: ArtifactAssistantSubmissionContext
  ): Promise<boolean | void> => {
    const { artifact, attachment, target } = context
    if (artifactAssistantBusy()) return false
    if (!artifactAssistantSubmissionContextStillActive(context)) return false
    if (isImageArtifact(artifact, attachment)) {
      return await submitImageArtifactAssistantInstruction(
        instruction,
        attachments,
        context
      )
    }
    if (isDocxArtifact(artifact)) {
      return await submitDocxArtifactAssistantInstruction(
        instruction,
        attachments,
        context
      )
    }
    const read = selectedRead()
    if (!read) return false
    if (!canReadArtifactContent(artifact, draftContent()) || !artifact.editable)
      return false
    setArtifactAssistantComposerOpen(true)
    setPendingArtifactAssistantEdit(null)
    const conversation = artifactAssistantMessages()
    appendArtifactAssistantMessage("user", instruction)
    const submittedContent = draftContent()
    const submittedArtifactId = artifact.id
    const submittedRevision = read.revision
    const toolOutputs: string[] = []
    const responseChunks: string[] = []
    setArtifactAssistantStreamingParts([])
    setArtifactAssistantStreamingArgs(new Map())
    setArtifactAssistantBusy(true)
    setArtifactAssistantStreamActive(true)

    try {
      const responseText = await prompt({
        input: [
          {
            type: "text",
            content: isGeneratedPdfArtifact(artifact)
              ? buildGeneratedPdfSourceEditPrompt(
                  artifact,
                  submittedRevision,
                  submittedContent,
                  instruction,
                  conversation
                )
              : buildArtifactEditPrompt(
                  artifact,
                  submittedRevision,
                  submittedContent,
                  instruction,
                  conversation
                ),
          },
          ...attachments,
        ],
        sessionId: artifact.agentId || selectedArtifactAgentId(),
        kgID: target.kgID,
        source: isGeneratedPdfArtifact(artifact)
          ? "artifact_pdf_source_edit"
          : "artifact_edit",
        inputSummary: [
          {
            type: "text",
            content: instruction,
          },
        ],
        textCallback: (chunk) => responseChunks.push(chunk),
        onToolCalls: appendStreamingToolCalls,
        onToolCallProgress: updateStreamingToolCallProgress,
        onToolCallCompleted: completeStreamingToolCall,
        onToolResult: (result) => toolOutputs.push(result.output),
        onArtifactPresented: handleArtifactAssistantArtifactPresented,
      })
      if (!artifactAssistantSubmissionContextStillActive(context)) return false
      if (isGeneratedPdfArtifact(artifact)) {
        const rewrite = parseGeneratedPdfSourceRewrite([
          ...toolOutputs,
          responseText,
          responseChunks.join(""),
        ])
        if (!rewrite) {
          const reply = (responseText || responseChunks.join("")).trim()
          appendArtifactAssistantMessage(
            "assistant",
            reply ||
              t(
                msg(
                  "I can edit this PDF source, but I need a specific change to apply."
                )
              )
          )
          return
        }
        await applyGeneratedPdfSourceRewrite(
          rewrite,
          submittedContent,
          submittedArtifactId,
          submittedRevision
        )
        appendArtifactAssistantMessage(
          "assistant",
          rewrite.summary ||
            t(msg("Updated the PDF source and regenerated the PDF.")),
          false
        )
        return
      }
      const plan = parseFirstArtifactEditPlan([
        ...toolOutputs,
        responseText,
        responseChunks.join(""),
      ])
      if (!plan) {
        const reply = (responseText || responseChunks.join("")).trim()
        appendArtifactAssistantMessage(
          "assistant",
          reply ||
            t(msg("I can help with that. Tell me what direction you want."))
        )
        return
      }
      const rewrittenPlan = rewritePlanImageEmbeds(plan)
      const recovery = classifyArtifactEditPlanRecovery(
        toolOutputs,
        submittedRevision,
        rewrittenPlan.baseRevision
      )
      if (recovery === "unsafe-stale") {
        appendArtifactAssistantMessage(
          "assistant",
          t(
            msg(
              "The file changed while Ditto was preparing the edit. Nothing was applied; refresh and review a new proposal."
            )
          ),
          false
        )
        toast.error(
          t(msg("The proposed edit is based on a different file revision."))
        )
        return
      }
      const nextContent = serializeArtifactMarkdown(
        applyArtifactEditPlan(
          parseArtifactMarkdown(submittedContent),
          rewrittenPlan
        )
      )
      setPendingArtifactAssistantEdit({
        plan: rewrittenPlan,
        submittedContent,
        submittedArtifactId,
        submittedRevision,
        nextContent,
        recoveredConflict: recovery === "recovered",
        changes: describeArtifactAssistantChanges(
          submittedContent,
          rewrittenPlan
        ),
      })
      if (!artifactAssistantOpen()) setArtifactAssistantHasUnread(true)
      setArtifactAssistantComposerOpen(true)
      appendArtifactAssistantMessage(
        "assistant",
        rewrittenPlan.summary ||
          (recovery === "recovered"
            ? t(
                msg(
                  "I refreshed the file revision and prepared a structured edit for review."
                )
              )
            : t(msg("I prepared a structured edit for review.")))
      )
    } catch (error) {
      console.error("Failed to apply artifact assistant edit:", error)
      toast.error(getErrorMessage(error))
    } finally {
      setArtifactAssistantStreamActive(false)
      setArtifactAssistantBusy(false)
      setArtifactAssistantStreamingParts([])
      setArtifactAssistantStreamingArgs(new Map())
    }
  }

  const flushAutosave = () => {
    if (
      !isDirty() ||
      isSaving() ||
      readQuery.error ||
      !selectedRead() ||
      selectedIsTruncated() ||
      saveConflict()
    )
      return
    void handleSave({ auto: true })
  }

  // Closing the window within the autosave delay must not drop the last words.
  onCleanup(() => flushAutosave())

  const navigateBackToBrowser = () => {
    flushAutosave()
    setWorkspaceScreen("browser")
  }

  onSettled(() => {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return
    }

    const handleBeforeUnload = () => flushAutosave()
    const handlePageHide = () => flushAutosave()
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushAutosave()
      }
    }

    window.addEventListener("beforeunload", handleBeforeUnload)
    window.addEventListener("pagehide", handlePageHide)
    document.addEventListener("visibilitychange", handleVisibilityChange)

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload)
      window.removeEventListener("pagehide", handlePageHide)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
    }
  })

  // Files inside a project folder are managed at the project level; only loose
  // files and those in known virtual folders may be deleted individually. Keep
  // this in sync with the desktop inline delete guard below.
  const canDeleteArtifactFile = (artifact: AgentArtifact) => {
    if (isReaderMode() || !projectActionAvailability().delete) return false
    const path = (selectedArtifact() ?? artifact).path
    if (!path.includes("/")) return true
    return [
      "messages",
      "bookmarks",
      "notes",
      "memories",
      "docs",
      "workspace",
    ].includes(path.split("/")[0].toLowerCase())
  }

  const performDelete = async (artifact: AgentArtifact) => {
    const target = captureArtifactWriteTarget()
    if (!target) return
    const scrollTop = currentListScrollTop()
    await deleteArtifact.mutate({
      agentId: artifact.agentId || agentId(),
      artifactId: artifact.id,
      bookmark: isBookmarkArtifact(artifact),
    })
    if (!artifactWriteTargetStillActive(target)) return
    track("artifacts", { action: "delete", type: artifact.artifactType })
    setConfirmDeleteId(null)
    setSelectedArtifactId(null)
    setWorkspaceScreen("browser")
    scheduleListScrollRestore(scrollTop)
  }

  // Desktop inline two-step confirm. Mobile routes through a dialog instead
  // (see deleteDialogArtifact), so this is only reached on md+ breakpoints.
  const handleDelete = async (artifact: AgentArtifact) => {
    if (confirmDeleteId() !== artifact.id) {
      setConfirmDeleteId(artifact.id)
      return
    }
    await performDelete(artifact)
  }

  const handleDeleteFolder = async (target: ArtifactFolderTarget) => {
    const writeTarget = captureArtifactWriteTarget()
    if (!writeTarget) return
    const folderPath = target.path
    const targetAgentId = target.agentId
      ? normalizeArtifactAgentId(target.agentId)
      : ""
    const artifacts = loadedArtifacts().filter((artifact) => {
      if (!artifact.path.startsWith(folderPath + "/")) return false
      return (
        !targetAgentId ||
        normalizeArtifactAgentId(artifact.agentId) === targetAgentId
      )
    })
    let deleted = 0

    // Delete any deployed Cloud Run app service for this project
    const uid = authUser()?.uid
    for (const a of artifacts) {
      const meta = a.metadata as Record<string, unknown> | undefined
      if (!meta?.serviceUrl) continue

      const match = (meta.serviceUrl as string).match(/(ditto-app-[a-f0-9]+)/)
      if (match && uid) {
        try {
          await deleteAgentApp(uid, match[1])
          toast.success(t(msg("App service deleted")))
        } catch {
          // non-fatal
        }
      }
      break
    }

    // Delete workspace snapshot from GCS (best-effort)
    // This runs regardless of whether the app was published, since
    // ClearServiceURL only triggers on service delete.
    if (uid && !targetAgentId) {
      deleteAgentSnapshot(uid, folderPath).catch(() => {})
    }

    for (const artifact of artifacts) {
      if (!artifactWriteTargetStillActive(writeTarget)) return
      try {
        await deleteAgentArtifact(artifact.agentId || agentId(), artifact.id)
        if (uid) {
          forgetRecentFile(uid, writeTarget.kgID, artifact)
          void forgetStoredWorkbook(uid, writeTarget.kgID, artifact.id)
        }
        deleted++
      } catch {
        // continue deleting remaining files
      }
    }
    // Invalidate ALL artifact queries to clear paginated caches
    queryClient.invalidateQueries({ queryKey: ["agent-artifacts"] })
    track("artifacts", { action: "delete_folder" })
    setSelectedArtifactId(null)
    setWorkspaceScreen("browser")
    toast.success(
      t(msg("Deleted {{count}} files from {{folder}}"), {
        count: deleted,
        folder: folderPath,
      })
    )
  }

  // Deletes an ENTIRE project by its durable projectDir, not a path prefix. The
  // old project delete reused handleDeleteFolder, which filtered the in-memory
  // loadedArtifacts() by path — but the Projects view never loads those file
  // rows, and a foldermerge can drift a project's paths off its projectDir, so
  // it matched nothing and "delete did nothing". The backend endpoint soft-
  // deletes every file of the project in one query, immune to path drift.
  // Projects with a delete in flight, keyed by ProjectGroup.key. Deleting a
  // large project takes a while (service teardown + per-file deletes), and the
  // card only leaves the list on refetch — without this the UI shows nothing.
  const [deletingProjectKeys, setDeletingProjectKeys] = createSignal<
    ReadonlySet<string>
  >(new Set<string>())

  const handleDeleteProject = async (project: ProjectGroup) => {
    if (deletingProjectKeys().has(project.key)) return
    const target = captureArtifactWriteTarget()
    if (!target) return
    setDeletingProjectKeys((prev) => new Set(prev).add(project.key))
    try {
      const uid = authUser()?.uid
      // Tear down the deployed Cloud Run service first (best-effort).
      const serviceUrl = project.serviceUrl
      if (uid && serviceUrl) {
        const match = serviceUrl.match(/(ditto-app-[a-f0-9]+)/)
        if (match) {
          try {
            await deleteAgentApp(uid, match[1])
          } catch {
            // non-fatal: still delete the files below
          }
        }
      }
      // Best-effort workspace snapshot cleanup (only for the user's own agent).
      if (uid && !project.agentId) {
        deleteAgentSnapshot(uid, project.projectDir).catch(() => {})
      }
      const res = await deleteAgentProject(
        projectAgentId(project),
        project.projectDir,
        target.kgID
      )
      if (!artifactWriteTargetStillActive(target)) return
      invalidateAllArtifactQueries()
      setSelectedArtifactId(null)
      setWorkspaceScreen("browser")
      track("artifacts", { action: "delete_project" })
      toast.success(
        res.deleted > 0
          ? res.deleted === 1
            ? t(msg("Deleted project (1 file)"))
            : t(msg("Deleted project ({{count}} files)"), {
                count: res.deleted,
              })
          : t(msg("Project deleted"))
      )
      // Keep the "Deleting…" state on the card until the refetched list
      // actually drops it, so it doesn't flash back to normal first.
      await queryClient.invalidateQueries({ queryKey: ["agent-projects"] })
    } catch (error) {
      console.error("Failed to delete project:", error)
      toast.error(t(msg("Failed to delete project")))
    } finally {
      setDeletingProjectKeys((prev) => {
        const next = new Set(prev)
        next.delete(project.key)
        return next
      })
    }
  }

  // Live artifacts under a folder, honoring the same agent scoping as delete.
  const folderArtifactsFor = (target: ArtifactFolderTarget) => {
    const targetAgentId = target.agentId
      ? normalizeArtifactAgentId(target.agentId)
      : ""
    return loadedArtifacts().filter((artifact) => {
      if (!artifact.path.startsWith(target.path + "/")) return false
      return (
        !targetAgentId ||
        normalizeArtifactAgentId(artifact.agentId) === targetAgentId
      )
    })
  }

  // A folder backs a DittoCode project when its files carry projectDir. Renaming
  // it via path-rewrite would drift the path off projectDir and orphan the
  // project (card shows, files vanish) — the exact bug the backend just fixed.
  const folderIsProject = (target: ArtifactFolderTarget) =>
    folderArtifactsFor(target).some(
      (a) => (a.metadata as Record<string, unknown> | undefined)?.projectDir
    )

  const artifactMovePayloadFromTransfer = (transfer: DataTransfer | null) =>
    transfer
      ? decodeArtifactMovePayload(transfer.getData(ARTIFACT_MOVE_MIME))
      : null

  const dataTransferHasArtifactMove = (transfer: DataTransfer | null) =>
    Array.from(transfer?.types ?? []).includes(ARTIFACT_MOVE_MIME)

  const startArtifactMove = (
    event: DragEvent,
    payload: ArtifactMovePayload
  ) => {
    if (!event.dataTransfer || artifactMovePending()) return
    event.dataTransfer.effectAllowed = "move"
    event.dataTransfer.setData(
      ARTIFACT_MOVE_MIME,
      encodeArtifactMovePayload(payload)
    )
    // Firefox will not start a drag unless a text flavor is also present.
    event.dataTransfer.setData("text/plain", payload.path)
  }

  const destinationCollides = (
    artifacts: AgentArtifact[],
    path: string,
    agentId: string,
    movingArtifactIds: ReadonlySet<string>
  ) =>
    artifacts.some(
      (artifact) =>
        !movingArtifactIds.has(artifact.id) &&
        normalizeArtifactAgentId(artifact.agentId) === agentId &&
        artifact.path.toLowerCase() === path.toLowerCase()
    )

  const loadAllArtifactsForMove = async (agentId: string, kg: string) => {
    const artifacts: AgentArtifact[] = []
    let page = 1
    for (let safety = 0; safety < 100; safety += 1) {
      const result = await listAgentArtifactsPage(agentId, {
        page,
        pageSize: 1000,
        compact: true,
        kg,
      })
      artifacts.push(...result.items)
      if (!result.nextPage || result.nextPage <= page) break
      page = result.nextPage
    }
    return artifacts
  }

  const moveArtifactPayload = async (
    payload: ArtifactMovePayload,
    targetFolderPath: string
  ) => {
    if (artifactMovePending() || !isGraphWritable()) return
    const target = captureArtifactWriteTarget()
    if (!target) return

    setArtifactMovePending(true)
    try {
      if (payload.kind === "file") {
        const artifact = loadedArtifacts().find(
          (candidate) =>
            candidate.id === payload.artifactId &&
            normalizeArtifactAgentId(candidate.agentId) === payload.agentId
        )
        if (!artifact) {
          toast.error("That file is no longer available")
          return
        }
        const destination = artifactMoveDestinationPath(
          artifact.path,
          targetFolderPath
        )
        if (destination.toLowerCase() === artifact.path.toLowerCase()) return
        const destinationPage = await listAgentArtifactsPage(payload.agentId, {
          path: destination,
          pageSize: 2,
          compact: true,
          kg: target.kgID,
        })
        if (
          destinationCollides(
            destinationPage.items,
            destination,
            payload.agentId,
            new Set([artifact.id])
          )
        ) {
          toast.error("A file with that name already exists there")
          return
        }
        await renameArtifact.mutate({
          agentId: artifact.agentId || agentId(),
          artifactId: artifact.id,
          path: destination,
          silent: true,
        })
        if (!artifactWriteTargetStillActive(target)) return
        invalidateAllArtifactQueries()
        track("artifacts", { action: "move_file" })
        toast.success(`Moved ${stripMdWrapper(artifact.title)}`)
        return
      }

      const source = {
        path: payload.path,
        agentId: payload.agentId,
      }
      const invalidReason = invalidFolderMoveReason(
        source.path,
        targetFolderPath
      )
      if (invalidReason === "descendant") {
        toast.error("A folder cannot be moved inside itself")
        return
      }
      if (invalidReason === "same") return
      const agentArtifacts = await loadAllArtifactsForMove(
        payload.agentId,
        target.kgID
      )
      const artifacts = agentArtifacts.filter((artifact) =>
        artifact.path.startsWith(`${source.path}/`)
      )
      if (artifacts.length === 0) {
        toast.error("That folder is no longer available")
        return
      }
      if (
        artifacts.some(
          (artifact) =>
            (artifact.metadata as Record<string, unknown> | undefined)
              ?.projectDir
        )
      ) {
        toast.error("Project folders cannot be moved from Files")
        return
      }
      const movingIds = new Set(artifacts.map((artifact) => artifact.id))
      const moves = artifacts.map((artifact) => ({
        artifact,
        path: artifactPathAfterFolderMove(
          artifact.path,
          source.path,
          targetFolderPath
        ),
      }))
      if (
        moves.every(
          ({ artifact, path }) =>
            path.toLowerCase() === artifact.path.toLowerCase()
        )
      )
        return
      if (
        moves.some(({ artifact, path }) =>
          destinationCollides(
            agentArtifacts,
            path,
            normalizeArtifactAgentId(artifact.agentId),
            movingIds
          )
        )
      ) {
        toast.error("That folder conflicts with files already there")
        return
      }

      for (const move of moves) {
        await renameArtifact.mutate({
          agentId: move.artifact.agentId || agentId(),
          artifactId: move.artifact.id,
          path: move.path,
          silent: true,
        })
      }
      if (!artifactWriteTargetStillActive(target)) return
      invalidateAllArtifactQueries()
      track("artifacts", { action: "move_folder" })
      toast.success(`Moved ${artifactMoveDestinationPath(source.path, "")}`)
    } catch (error) {
      console.error("Failed to move artifact:", error)
      invalidateAllArtifactQueries()
      toast.error("Could not move that item")
    } finally {
      setArtifactMovePending(false)
      setArtifactMoveTarget(null)
    }
  }

  const dropArtifactOnFolder = (
    event: DragEvent,
    target: ArtifactFolderTarget
  ) => {
    event.preventDefault()
    event.stopPropagation()
    const payload = artifactMovePayloadFromTransfer(event.dataTransfer)
    setArtifactMoveTarget(null)
    if (payload) void moveArtifactPayload(payload, target.path)
  }

  const handleRenameFolder = async (
    target: ArtifactFolderTarget,
    newName: string
  ) => {
    const oldPath = target.path
    const parent = oldPath.includes("/")
      ? oldPath.slice(0, oldPath.lastIndexOf("/") + 1)
      : ""
    // A folder rename only changes the last path segment; never a slashed path.
    const segment = newName.trim().replace(/\//g, "-")
    if (!segment) return
    const newPath = parent + segment
    if (newPath === oldPath) return

    const artifacts = folderArtifactsFor(target)
    let renamed = 0
    for (const artifact of artifacts) {
      try {
        await renameArtifact.mutate({
          agentId: artifact.agentId || agentId(),
          artifactId: artifact.id,
          path: newPath + artifact.path.slice(oldPath.length),
          silent: true,
        })
        renamed++
      } catch {
        // keep renaming the rest; a collision leaves that file in place
      }
    }
    invalidateAllArtifactQueries()
    track("artifacts", { action: "rename_folder" })
    toast.success(t(msg("Renamed folder to {{name}}"), { name: segment }))
    return renamed
  }

  const handleRenameFile = async (artifact: AgentArtifact, newName: string) => {
    const storedName = artifact.path.includes("/")
      ? artifact.path.slice(artifact.path.lastIndexOf("/") + 1)
      : artifact.path
    const dir = artifact.path.slice(0, artifact.path.length - storedName.length)
    // Preserve any hidden wrapper suffix (e.g. the ".md" the UI strips) so the
    // stored filename convention survives the rename.
    const suffix = storedName.slice(stripMdWrapper(storedName).length)
    const newStoredName = newName.trim().replace(/\//g, "-") + suffix
    if (!newStoredName || dir + newStoredName === artifact.path) return
    await renameArtifact.mutate({
      agentId: artifact.agentId || agentId(),
      artifactId: artifact.id,
      path: dir + newStoredName,
      title: newStoredName,
    })
    track("artifacts", { action: "rename", type: artifact.artifactType })
  }

  const performRename = async (newName: string) => {
    const state = renameState()
    if (!state) return
    setRenaming(true)
    try {
      if (state.kind === "folder") {
        await handleRenameFolder(state.target, newName)
      } else {
        await handleRenameFile(state.artifact, newName)
      }
      setRenameState(null)
    } catch {
      // mutation hooks surface their own error toast; keep the dialog open
    } finally {
      setRenaming(false)
    }
  }

  const openRenameFolder = (
    target: ArtifactFolderTarget,
    currentName: string
  ) => {
    if (folderIsProject(target)) {
      toast.error(t(msg("Rename a project from the Projects tab")))
      return
    }
    setRenameState({ kind: "folder", target, currentName })
  }

  const openRenameFile = (artifact: AgentArtifact) => {
    const detached = snapshot(artifact)
    setRenameState({
      kind: "file",
      artifact: detached,
      currentName: stripMdWrapper(detached.title || detached.path),
    })
  }

  const openFileDetails = (artifact: AgentArtifact) => {
    const read = selectedRead()
    const kgID = activeKgID()
    // The read query is scoped to the current principal and graph. Reuse its
    // attachment only for the exact row revision it describes.
    const attachment =
      read &&
      read.artifact.id === artifact.id &&
      read.revision === artifact.revision &&
      read.artifact.userId === artifact.userId &&
      read.artifact.agentId === artifact.agentId &&
      (read.artifact.kgId ?? "") === (artifact.kgId ?? "") &&
      kgID !== undefined &&
      (read.artifact.kgId ?? "") === kgID
        ? read.attachment
        : undefined
    const fields: ArtifactDetailsData["fields"] = [
      {
        label: t(msg("Type")),
        value: getArtifactKindLabel(artifact, attachment) || t(msg("File")),
      },
      { label: t(msg("Path")), value: artifact.path, mono: true },
    ]
    if (artifact.totalLines)
      fields.push({
        label: t(msg("Lines")),
        value: String(artifact.totalLines),
      })
    if (artifact.updatedAt)
      fields.push({
        label: t(msg("Updated")),
        value: formatTimestamp(artifact.updatedAt),
      })
    if (artifact.createdAt)
      fields.push({
        label: t(msg("Created")),
        value: formatTimestamp(artifact.createdAt),
      })
    setDetailsData({
      kind: "file",
      title: stripMdWrapper(artifact.title || artifact.path),
      fields,
      // Lets the dialog load this file's knowledge-graph subjects.
      agentId: artifact.agentId,
      artifactId: artifact.id,
    })
  }

  const openFolderDetails = (
    target: ArtifactFolderTarget,
    name: string,
    agentCount: number
  ) => {
    const artifacts = folderArtifactsFor(target)
    const latest = artifacts.reduce(
      (max, a) => (a.updatedAt > max ? a.updatedAt : max),
      ""
    )
    const fields: ArtifactDetailsData["fields"] = [
      { label: t(msg("Path")), value: target.path, mono: true },
      { label: t(msg("Files")), value: String(artifacts.length) },
    ]
    if (agentCount > 1)
      fields.push({ label: t(msg("Agents")), value: String(agentCount) })
    if (latest)
      fields.push({ label: t(msg("Updated")), value: formatTimestamp(latest) })
    setDetailsData({ kind: "folder", title: name, fields })
  }

  const invalidateAllArtifactQueries = () => {
    queryClient.invalidateQueries({ queryKey: ["agent-artifacts"] })
    queryClient.invalidateQueries({ queryKey: ["agent-artifact"] })
  }

  const appDomainsEnabled = useFeature(APP_CUSTOM_DOMAINS_FLAG)
  const [appDomainsFor, setAppDomainsFor] = createSignal<{
    target: AppDomainTarget
    name: string
  } | null>(null)
  // Captures the write target when opened, like publishing does, so the
  // dialog keeps addressing the same app if the active workspace changes.
  const openAppDomains = (projectDir: string, name = projectDir) => {
    const uid = authUser()?.uid
    if (!uid) return
    const target = captureArtifactWriteTarget()
    if (!target) return
    setAppDomainsFor({
      target: { userId: uid, projectDir, kgID: target.kgID },
      name,
    })
  }

  const handleRedeployProject = async (projectDir: string) => {
    const uid = authUser()?.uid
    if (!uid) return
    const target = captureArtifactWriteTarget()
    if (!target) return
    try {
      const result = await redeployAgentApp(uid, projectDir, target.kgID)
      if (!artifactWriteTargetStillActive(target)) return
      toast.success(t(msg("Published! {{url}}"), { url: result.serviceUrl }))
      invalidateAllArtifactQueries()
      void queryClient.invalidateQueries({ queryKey: ["agent-projects"] })
    } catch (err) {
      if (
        authUser()?.uid !== uid ||
        !activeGraphTargetMatches(target, activeGraph())
      )
        return
      notifyError(err, t, {
        operation: t(msg("Couldn't publish the app")),
        where: t(msg("Files")),
        onRetry: () => {
          if (authUser()?.uid !== uid) {
            toast.error(t(msg("Account changed. Switch back and try again.")))
            return false
          }
          if (
            !captureArtifactWriteTarget() ||
            !artifactWriteTargetStillActive(target)
          )
            return false
          return handleRedeployProject(projectDir)
        },
      })
    }
  }

  const handleUnpublishProject = async (
    projectDir: string,
    serviceUrl: string
  ) => {
    const uid = authUser()?.uid
    if (!uid) return
    const target = captureArtifactWriteTarget()
    if (!target) return
    const match = serviceUrl.match(/(ditto-app-[a-f0-9]+)/)
    if (!match) {
      toast.error(t(msg("Could not determine service name")))
      return
    }
    try {
      await deleteAgentApp(uid, match[1])
      if (!artifactWriteTargetStillActive(target)) return
      toast.success(t(msg("App taken offline")))
      // Clear serviceUrl from cached artifact metadata so Live badge disappears
      queryClient.setQueriesData<
        AgentArtifactListResult | InfiniteData<AgentArtifactListResult>
      >({ queryKey: ["agent-artifacts"], exact: false }, (current) => {
        if (!current) return current
        const clearServiceUrl = (page: AgentArtifactListResult) => ({
          ...page,
          items: page.items.map((a) => {
            const m = a.metadata as Record<string, unknown> | undefined
            if (m?.projectDir !== projectDir) return a
            const { serviceUrl: _removed, ...rest } = m
            return { ...a, metadata: rest }
          }),
        })
        if ("pages" in current) {
          return { ...current, pages: current.pages.map(clearServiceUrl) }
        }
        return clearServiceUrl(current)
      })
      // Also invalidate detail queries so current view refreshes
      invalidateAllArtifactQueries()
      void queryClient.invalidateQueries({ queryKey: ["agent-projects"] })
    } catch (err) {
      console.error("Unpublish failed:", err)
      toast.error(
        t(msg("Unpublish failed: {{error}}"), {
          error: err instanceof Error ? err.message : t(msg("Unknown error")),
        })
      )
    }
  }

  const currentHandle = createMemo<string>((previous) => {
    const graphHandle = activeShareOwnerHandle(activeGraph(), "")
    if (activeGraph().companyID) return graphHandle
    const user = queryData(userQuery)
    if (!user) return previous ?? ""
    return user.handle.trim()
  })
  const selectedShare = () => {
    const share = loadedQueryDataOrNull(shareQuery)
    const artifactId = selectedArtifactId()
    if (!share || !artifactId || share.artifactId !== artifactId) return null
    return share
  }
  const selectedPublicUrl = () => {
    const share = selectedShare()
    return share?.published ? share.publicUrl : ""
  }
  const shareIsBusy = () => publishShare.isPending || unpublishShare.isPending

  const publishArtifact = async (
    artifact: AgentArtifact,
    options: {
      skipHandleCheck?: boolean
      visibility?: ShareVisibility
      handle?: string
    } = {}
  ): Promise<AgentArtifactShareState | null> => {
    const target = captureArtifactWriteTarget()
    if (!target) return null
    if (!canPublishHere(artifact)) {
      toast.error(
        t(msg("Public publishing for this file type is not ready yet"))
      )
      return null
    }
    const visibility = options.visibility
    if (
      !options.skipHandleCheck &&
      requiresPersonalShareHandle(activeGraph(), currentHandle())
    ) {
      setPendingPublishVisibility(visibility)
      setHandlePromptArtifactId(artifact.id)
      return null
    }

    try {
      const share = await publishShare.mutate({
        agentId: artifact.agentId || agentId(),
        artifactId: artifact.id,
        ...(visibility ? { visibility } : {}),
        ...(options.handle ? { handle: options.handle } : {}),
      })
      if (!artifactWriteTargetStillActive(target)) return null
      setHandlePromptArtifactId(null)
      setPendingPublishVisibility(undefined)
      if (visibility === "friends") {
        toast.success(t(msg("Shared with all friends")))
      } else if (visibility === "shared") {
        toast.success(t(msg("Published — choose friends to share with")))
      } else if (share.publicUrl) {
        await handleCopy(share.publicUrl, t(msg("Public link")), {
          success: t(msg("File published and link copied")),
          failure: t(msg("File published, but link could not be copied")),
        })
      } else {
        toast.success(t(msg("File published")))
      }
      track("artifacts", {
        action: "publish",
        type: artifact.artifactType,
      })
      return share
    } catch (error) {
      // A refused handle goes back to the identity dialog to show inline.
      if (options.handle && handleRefusalMessage(error)) throw error
      if (hasErrorStatus(error, 403) && !target.companyID) {
        setPendingPublishVisibility(visibility)
        setHandlePromptArtifactId(artifact.id)
        return null
      }
      notifyError(error, t, {
        operation: t(msg("Couldn't publish")),
        where: "Files › Publish",
      })
      return null
    }
  }

  const unpublishArtifact = async (artifact: AgentArtifact) => {
    const target = captureArtifactWriteTarget()
    if (!target) return
    try {
      await unpublishShare.mutate({
        agentId: artifact.agentId || agentId(),
        artifactId: artifact.id,
      })
      if (!artifactWriteTargetStillActive(target)) return
      setHandlePromptArtifactId(null)
      toast.success(t(msg("Share link turned off")))
      track("artifacts", {
        action: "unpublish",
        type: artifact.artifactType,
      })
    } catch (error) {
      console.error("Failed to unpublish artifact:", error)
      toast.error(getErrorMessage(error))
    }
  }

  const publishArtifactAs = async (
    artifact: AgentArtifact,
    visibility: ShareVisibility,
    handle?: string
  ): Promise<AgentArtifactShareState | null> => {
    // For web apps with a live service URL, just copy the link
    const meta = artifact.metadata as Record<string, unknown> | undefined
    if (meta?.serviceUrl) {
      await copyDeployedAppLink(meta.serviceUrl as string, t)
      return null
    }
    return await publishArtifact(artifact, { visibility, handle })
  }

  const handlePromptPopover = (artifact: AgentArtifact) => (
    <Show when={handlePromptArtifactId() === artifact.id}>
      <div class="absolute right-0 top-full z-[90] mt-2 w-80 rounded-md border border-border bg-popover p-3 text-popover-foreground shadow-md">
        <div class="mb-3">
          <p class="text-sm font-semibold">
            <T>Claim your Ditto handle</T>
          </p>
          <p class="mt-1 text-xs text-muted-foreground">
            <T>Your public files live under this handle.</T>
          </p>
        </div>
        <DittoHandleForm
          initialHandle={currentHandle()}
          submitLabel={t(msg("Claim and publish"))}
          onSaved={async () => {
            await publishArtifact(artifact, {
              skipHandleCheck: true,
              visibility: pendingPublishVisibility(),
            })
          }}
        />
      </div>
    </Show>
  )

  const openDownload = (artifact: AgentArtifact) => {
    const url = safeBrowserURL(getArtifactOpenURL(artifact))
    if (!url) return
    window.open(url, "_blank", "noopener,noreferrer")
    track("artifacts", {
      action: "open_download",
      type: artifact.artifactType,
    })
  }

  const openSourceMemory = (artifact: AgentArtifact) => {
    if (!canOpenSourceMemory(artifact)) return
    track("artifacts", {
      action: "open_source_memory",
      type: artifact.artifactType,
    })
    void viewMemoryBySourcePairID(artifact.sourcePairID)
  }

  const handleEditorHistoryKeyDown: JSX.EventHandlerUnion<
    HTMLElement,
    KeyboardEvent
  > = (event) => {
    const modifier = event.metaKey || event.ctrlKey
    if (!modifier || event.altKey || !selectedArtifact()?.editable) return

    const key = event.key.toLowerCase()
    const shouldUndo = key === "z" && !event.shiftKey
    const shouldRedo = (key === "z" && event.shiftKey) || key === "y"
    if (!shouldUndo && !shouldRedo) return

    event.preventDefault()
    if (shouldUndo) undoDraft()
    else redoDraft()
  }

  const browserPane = (className = "") => (
    <aside
      class={cn(
        "relative flex min-h-0 flex-col overflow-hidden border-border",
        className
      )}
      onDragEnter={handleBrowserDragEnter}
      onDragOver={(event) => {
        if (!dataTransferHasFiles(event.dataTransfer)) return
        event.preventDefault()
        if (event.dataTransfer) event.dataTransfer.dropEffect = "copy"
      }}
      onDragLeave={handleBrowserDragLeave}
      onDrop={handleBrowserDrop}
    >
      <Show when={fileDropActive() || fileDropUploading()}>
        <div
          class="pointer-events-none absolute inset-3 z-50 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-background/95 p-6 text-center text-foreground shadow-paper"
          role="status"
          aria-live="polite"
        >
          <div class="flex max-w-sm flex-col items-center gap-2">
            <Show
              when={!fileDropUploading()}
              fallback={<Loader2 class="h-7 w-7 animate-spin text-primary" />}
            >
              <UploadCloud class="h-7 w-7 text-primary" />
            </Show>
            <span class="text-sm font-semibold">
              {fileDropUploading()
                ? "Uploading files…"
                : "Drop files or folders here"}
            </span>
            <Show when={!fileDropUploading()}>
              <span class="text-xs text-muted-foreground">
                Folder structure will be preserved in this agent’s Files.
              </span>
            </Show>
          </div>
        </div>
      </Show>
      <div class="artifact-browser-layout flex min-h-0 flex-1 overflow-hidden">
        <div class="artifact-file-column flex min-w-0 flex-1 flex-col overflow-hidden">
          <div class={cn("shrink-0 border-b border-border px-3 py-2.5")}>
            <div class="mb-2 flex w-full min-w-0 items-center gap-2">
              <Show when={isGraphWritable()}>
                <button
                  type="button"
                  onClick={() => openNewDocumentPrompt()}
                  class="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-md border border-construction-highlight/45 bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={t(msg("New doc"))}
                  title={t(shortcuts.newDoc)}
                >
                  <FilePlus2 class="h-4 w-4" />
                  <span>
                    <T>New doc</T>
                  </span>
                </button>
              </Show>
              <Show when={!props.hideSearchInput}>
                <div class="relative min-w-0 flex-1">
                  <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-primary z-10" />
                  <Input
                    value={searchQuery()}
                    onInput={(event) =>
                      setSearchQuery(event.currentTarget.value)
                    }
                    aria-label={t(msg("Search files"))}
                    placeholder={searchPlaceholder()}
                    class={cn(
                      "h-9 w-full pl-10 pr-3 rounded-lg text-sm text-foreground font-medium",
                      "bg-muted border border-border shadow-inner",
                      "placeholder:text-muted-foreground/70",
                      "focus:outline-none focus:border-construction-highlight focus:ring-0",
                      "transition-all"
                    )}
                  />
                </div>
              </Show>
            </div>

            <div class="mt-2 flex min-w-0 items-start">
              <div
                class="flex w-full min-w-0 flex-wrap gap-1.5"
                aria-label={t(msg("File filters"))}
              >
                <For each={filterOptions}>
                  {(option) => (
                    <button
                      type="button"
                      onClick={() => setFilter(option.id)}
                      aria-pressed={filter() === option.id ? "true" : "false"}
                      class={cn(
                        "inline-flex min-h-8 min-w-0 max-w-full items-center justify-center rounded-md border px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        filter() === option.id
                          ? "border-construction-highlight/50 bg-accent text-foreground shadow-sm"
                          : "border-border bg-muted/10 text-muted-foreground hover:bg-muted/40 hover:text-foreground"
                      )}
                    >
                      <span class="min-w-0 [overflow-wrap:anywhere]">
                        {t(option.label)}
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </div>
          </div>

          <div
            ref={(el) => {
              listScrollRef = el
              scheduleListScrollRestore()
            }}
            onScroll={handleListScroll}
            onDragOver={(event) => {
              if (!dataTransferHasArtifactMove(event.dataTransfer)) return
              event.preventDefault()
              if (event.dataTransfer) event.dataTransfer.dropEffect = "move"
              setArtifactMoveTarget(hiddenTreeRootSegment())
            }}
            onDrop={(event) => {
              if (!dataTransferHasArtifactMove(event.dataTransfer)) return
              event.preventDefault()
              event.stopPropagation()
              const payload = artifactMovePayloadFromTransfer(
                event.dataTransfer
              )
              setArtifactMoveTarget(null)
              if (payload)
                void moveArtifactPayload(payload, hiddenTreeRootSegment())
            }}
            class={cn(
              "min-h-0 flex-1 select-none overflow-auto p-2",
              nativeBottomReachabilityClass(),
              artifactMoveTarget() === hiddenTreeRootSegment() &&
                "ring-2 ring-inset ring-primary/40"
            )}
          >
            <Show when={listHasError()}>
              <div class="mb-2 rounded-md border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">
                <div class="flex items-center justify-between gap-2">
                  <span>
                    <T>Some saved items did not load.</T>
                  </span>
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 font-medium text-destructive underline hover:decoration-2"
                    onClick={() => {
                      artifactsQuery.refetch()
                    }}
                  >
                    <RefreshCw class="h-3 w-3" />
                    <T>Retry</T>
                  </button>
                </div>
              </div>
            </Show>
            <Switch>
              <Match when={filter() === "projects"}>
                <Switch>
                  <Match when={projectsQuery.isLoading}>
                    <ArtifactListSkeleton />
                  </Match>
                  <Match when={projectGroups().length === 0}>
                    <div class="flex h-full flex-col items-center justify-center px-6 text-center">
                      <Dynamic
                        component={emptyListState().icon}
                        class="h-10 w-10 text-muted-foreground/50"
                      />
                      <p class="mt-3 text-sm font-medium">
                        {emptyListState().title}
                      </p>
                      <p class="mt-1 text-xs text-muted-foreground">
                        {emptyListState().description}
                      </p>
                    </div>
                  </Match>
                  <Match when={true}>
                    <ProjectCardList
                      projects={projectGroups()}
                      loadProjectFiles={loadProjectFiles}
                      loadProjectEntrypoint={loadProjectEntrypoint}
                      onSelectArtifact={(artifact) => {
                        selectSavedItem({
                          id: artifact.id,
                          artifact,
                          timestamp: timestampValue(
                            artifact.updatedAt || artifact.createdAt
                          ),
                        })
                      }}
                      onDeleteProject={handleDeleteProject}
                      onRedeployProject={handleRedeployProject}
                      onUnpublishProject={handleUnpublishProject}
                      onOpenAppDomains={
                        appDomainsEnabled() ? openAppDomains : undefined
                      }
                      projectActionsDisabled={
                        !projectActionAvailability().publish
                      }
                      deletingProjects={deletingProjectKeys()}
                    />
                  </Match>
                </Switch>
              </Match>
              <Match when={listIsLoading()}>
                <ArtifactListSkeleton />
              </Match>
              <Match when={filteredItems().length === 0}>
                <div class="flex h-full flex-col items-center justify-center px-6 text-center">
                  <Dynamic
                    component={emptyListState().icon}
                    class="h-10 w-10 text-muted-foreground/50"
                  />
                  <p class="mt-3 text-sm font-medium">
                    {emptyListState().title}
                  </p>
                  <p class="mt-1 text-xs text-muted-foreground">
                    {emptyListState().description}
                  </p>
                </div>
              </Match>
              <Match when={true}>
                <Show when={filter() !== "projects"}>
                  <Show
                    when={usesTreeView()}
                    fallback={
                      <SavedItemFlatList
                        items={filteredItems()}
                        selectedId={selectedArtifactId()}
                        onSelect={selectSavedItem}
                        showAgentBadge={isAllConversationsList()}
                      />
                    }
                  >
                    <Show when={filter() === "markdown"}>
                      <FolderMergeSuggestionsBanner />
                    </Show>
                    <ArtifactTreeList
                      nodes={artifactTree()}
                      selectedId={selectedArtifactId()}
                      isExpanded={folderIsExpanded}
                      onToggle={toggleFolder}
                      onSelect={selectSavedItem}
                      onRequestDeleteFolder={
                        isGraphWritable()
                          ? (target, name) =>
                              setFolderDeleteTarget({ target, name })
                          : undefined
                      }
                      onRenameFolder={
                        isGraphWritable()
                          ? (target, name) => openRenameFolder(target, name)
                          : undefined
                      }
                      onFolderDetails={openFolderDetails}
                      onRequestDeleteFile={
                        isGraphWritable()
                          ? (artifact) =>
                              setDeleteDialogArtifact(snapshot(artifact))
                          : undefined
                      }
                      onRenameFile={
                        isGraphWritable() ? openRenameFile : undefined
                      }
                      onFileDetails={openFileDetails}
                      onMoveStart={
                        isGraphWritable() ? startArtifactMove : undefined
                      }
                      onMoveEnd={() => setArtifactMoveTarget(null)}
                      onDropOnFolder={dropArtifactOnFolder}
                      onMoveOverFolder={(_event, path) =>
                        setArtifactMoveTarget(path)
                      }
                      moveTargetPath={artifactMoveTarget()}
                      showAgentBadge={isAllConversationsList()}
                    />
                  </Show>
                </Show>
                <Show when={listIsFetchingMore()}>
                  <div class="flex items-center justify-center gap-2 py-4 text-xs text-muted-foreground">
                    <Loader2 class="h-4 w-4 animate-spin" />
                    <T>Loading more files</T>
                  </div>
                </Show>
              </Match>
            </Switch>
          </div>
        </div>
      </div>
      <Show when={newDocumentPromptOpen() && isGraphWritable()}>
        <div class="absolute inset-0 z-[80] flex items-start justify-center bg-background/85 px-3 pt-14">
          <form
            class="w-full max-w-xl overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-surface"
            onSubmit={(event) => {
              event.preventDefault()
              void createDocumentFromPrompt()
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault()
                cancelNewDocumentPrompt()
                return
              }
              if (event.key === "Enter") {
                event.preventDefault()
                if (pathSuggestions().length > 0) {
                  completeNewDocumentPath()
                  return
                }
                void createDocumentFromPrompt()
                return
              }
              if (event.key === "Tab") {
                event.preventDefault()
                completeNewDocumentPath()
                return
              }
              if (event.key === "ArrowDown") {
                event.preventDefault()
                const count = pathSuggestions().length
                if (count > 0) {
                  setSelectedPathSuggestionIndex(
                    (selectedPathSuggestionIndex() + 1) % count
                  )
                }
                return
              }
              if (event.key === "ArrowUp") {
                event.preventDefault()
                const count = pathSuggestions().length
                if (count > 0) {
                  setSelectedPathSuggestionIndex(
                    (selectedPathSuggestionIndex() - 1 + count) % count
                  )
                }
              }
            }}
          >
            <div class="border-b border-border px-4 py-4">
              <div class="mb-3 flex items-center gap-2">
                <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                  <FilePlus2 class="h-4 w-4" />
                </span>
                <div class="min-w-0">
                  <h3 class="text-sm font-semibold leading-tight text-foreground">
                    <T>New document</T>
                  </h3>
                </div>
              </div>
              <label class="block text-xs font-medium text-muted-foreground">
                <T>Path</T>
              </label>
              <Input
                ref={newDocumentPathInputRef}
                value={newDocumentPath()}
                onInput={(event) => {
                  setNewDocumentPath(event.currentTarget.value)
                  setSelectedPathSuggestionIndex(0)
                }}
                placeholder="new-document.md"
                class="mt-1 h-11 font-mono text-sm"
                aria-label={t(msg("New document path"))}
              />
            </div>
            <div class="flex items-center gap-3 border-b border-border px-4 py-3">
              <p class="min-w-0 flex-1 text-xs text-muted-foreground">
                <T>Name new doc or keep browsing.</T>
              </p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                class="h-9 shrink-0"
                disabled={createArtifact.isPending}
                onClick={cancelNewDocumentPrompt}
              >
                <T>Cancel</T>
              </Button>
              <Button
                type="button"
                size="sm"
                class="h-9 shrink-0"
                disabled={createArtifact.isPending}
                onClick={() => void createDocumentFromPrompt()}
              >
                <Show
                  when={createArtifact.isPending}
                  fallback={
                    <span>
                      <T>Create</T>
                    </span>
                  }
                >
                  <Loader2 class="h-4 w-4 animate-spin" />
                </Show>
              </Button>
            </div>
            <Show when={pathSuggestions().length > 0}>
              <div class="max-h-80 overflow-auto p-2">
                <p class="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <T>Folders</T>
                </p>
                <For each={pathSuggestions()}>
                  {(suggestion, index) => (
                    <button
                      type="button"
                      class={cn(
                        "flex h-9 w-full items-center gap-2 rounded-md px-2 text-left text-sm transition-colors",
                        selectedPathSuggestionIndex() === index()
                          ? "bg-accent text-accent-foreground"
                          : "text-foreground hover:bg-accent hover:text-accent-foreground"
                      )}
                      onMouseEnter={() =>
                        setSelectedPathSuggestionIndex(index())
                      }
                      onClick={() => {
                        setNewDocumentPath(`${suggestion.path}/`)
                        newDocumentPathInputRef?.focus()
                      }}
                    >
                      <Folder class="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span class="min-w-0 flex-1 truncate">
                        {suggestion.label}
                      </span>
                      <span class="min-w-0 truncate font-mono text-xs text-muted-foreground">
                        {suggestion.path}/
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </form>
        </div>
      </Show>
    </aside>
  )

  const [viewerHeaderIsNarrow, setViewerHeaderIsNarrow] = createSignal(false)
  let viewerHeaderObserver: ResizeObserver | undefined
  onCleanup(() => viewerHeaderObserver?.disconnect())
  const watchViewerHeaderWidth = (header: HTMLElement) => {
    if (typeof ResizeObserver === "undefined") return
    viewerHeaderObserver?.disconnect()
    viewerHeaderObserver = new ResizeObserver(([entry]) =>
      setViewerHeaderIsNarrow(
        entry.contentRect.width < VIEWER_HEADER_ONE_LINE_WIDTH
      )
    )
    viewerHeaderObserver.observe(header)
  }

  const viewerPane = (className = "") => (
    <section
      class={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
        className
      )}
      onKeyDown={handleEditorHistoryKeyDown}
    >
      <Show
        keyed
        when={selectedArtifactMountKey()}
        fallback={
          <Show
            when={selectedArtifactId()}
            fallback={
              <div class="flex h-full flex-col items-center justify-start gap-3 p-10 pt-32 text-center">
                <Show
                  when={
                    props.onOpenWorkspace ||
                    (usesSinglePaneFlow() && !isReaderMode())
                  }
                >
                  <Button
                    size="sm"
                    variant="outline"
                    class="mb-1 h-8"
                    onClick={() => {
                      flushAutosave()
                      if (props.onOpenWorkspace) {
                        props.onOpenWorkspace()
                        return
                      }
                      setWorkspaceScreen("browser")
                    }}
                  >
                    <ArrowLeft class="h-4 w-4" />
                    <T>Files</T>
                  </Button>
                </Show>
                <div class="flex h-14 w-14 items-center justify-center rounded-lg border border-border bg-muted/20 text-muted-foreground">
                  <SplitSquareHorizontal class="h-7 w-7" />
                </div>
                <p class="text-sm font-semibold">
                  <T>Pick a file to preview</T>
                </p>
                <p class="max-w-xs text-xs leading-5 text-muted-foreground">
                  <T>
                    Select an image, document, attachment, or bookmark from the
                    list. Details and edit tools will open here.
                  </T>
                </p>
              </div>
            }
          >
            <div class="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-muted-foreground">
              <Show
                when={
                  readQuery.error &&
                  !(selectionIsGone() && artifactsQuery.isFetching)
                }
                fallback={
                  <>
                    <Loader2 class="h-5 w-5 animate-spin" />
                    <p class="text-sm font-medium">
                      <Show
                        when={readQuery.fetchStatus === "paused" && !online()}
                        fallback={<T>Loading file…</T>}
                      >
                        <T>
                          You're offline. This file opens when your connection
                          is back.
                        </T>
                      </Show>
                    </p>
                  </>
                }
              >
                <AlertCircle class="h-8 w-8 text-destructive" />
                <div>
                  <p class="text-sm font-medium text-foreground">
                    <T>Couldn't open this file</T>
                  </p>
                  <p class="mt-1 max-w-sm text-xs">
                    <Show
                      when={isConnectionError(readQuery.error)}
                      fallback={
                        <T>
                          Choose another file, or try opening this one again.
                        </T>
                      }
                    >
                      <T>Check your connection and try again.</T>
                    </Show>
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void readQuery.refetch()}
                >
                  <T>Try again</T>
                </Button>
              </Show>
            </div>
          </Show>
        }
      >
        {(_mountKey) => {
          const artifact = selectedArtifactMountAnchor()!
          const ArtifactIcon = getArtifactIcon(artifact)
          const artifactAssistantAvailable = () => {
            if (isReaderMode()) return false
            if (isDocxArtifact(artifact)) {
              return docxEnabled() && !selectedIsTruncated() && !readQuery.error
            }
            if (isImageArtifact(artifact, selectedRead()?.attachment)) {
              const attachment = selectedRead()?.attachment
              return !!(
                getArtifactPreviewURL(artifact, attachment) ||
                getArtifactOpenURL(artifact, attachment)
              )
            }
            return (
              artifact.editable &&
              canReadArtifactContent(artifact, draftContent()) &&
              !selectedIsTruncated() &&
              !readQuery.error
            )
          }
          const artifactAssistantDisabled = () =>
            artifactAssistantComposerDisabled(
              projectActionAvailability(),
              (canReadArtifactContent(artifact, draftContent()) &&
                readQuery.isLoading) ||
                isSaving() ||
                artifactAssistantApplying()
            )
          const artifactAssistantBusyForUI = () =>
            artifactAssistantBusy() ||
            (isDocxArtifact(artifact) && artifactAssistantDocxJobRunning())
          const artifactBodyReadLoading = () =>
            readQuery.isLoading ||
            (readQuery.isFetching && !selectedRead()) ||
            (!!selectedRead() && !draftIsLoaded())
          const artifactAssistantEmptyText = () =>
            isImageArtifact(artifact)
              ? t(msg("Ask Ditto to edit this image"))
              : t(msg("Ask Ditto to edit this file"))
          // Smart name, the path and the document tools don't fit on one line
          // in a narrow pane, so the tools move to a second line there.
          const wrapsHeader = () =>
            viewerHeaderIsNarrow() &&
            !isSidebarContext() &&
            !isReaderMode() &&
            shouldShowDocumentChrome(artifact, draftContent())
          return (
            <>
              <div
                ref={watchViewerHeaderWidth}
                class={cn(
                  "flex shrink-0 border-b border-border/70 px-3 py-0 md:h-[52px] md:items-center md:px-4",
                  wrapsHeader() && "md:h-auto md:py-2",
                  isSidebarContext() &&
                    "md:h-auto md:min-h-[88px] md:items-stretch md:py-2"
                )}
              >
                <div
                  class={cn(
                    "flex min-h-0 min-w-0 flex-1 flex-col items-stretch gap-1 md:flex-row md:items-center md:gap-4",
                    wrapsHeader() && "md:flex-col md:items-stretch md:gap-1",
                    isSidebarContext() &&
                      "md:flex-col md:items-stretch md:gap-2"
                  )}
                >
                  <div
                    class={cn(
                      "hidden min-w-0 items-center md:flex",
                      isSidebarContext() && "md:w-full"
                    )}
                  >
                    <div
                      class={cn(
                        "flex items-center gap-2 text-[11px] leading-4 text-muted-foreground",
                        shouldShowDocumentChrome(artifact, draftContent())
                          ? "shrink-0"
                          : "min-w-0 flex-1"
                      )}
                    >
                      <Show when={usesSinglePaneFlow() && !isReaderMode()}>
                        <Button
                          size="sm"
                          variant="ghost"
                          class="-ml-2 mr-1 h-8 shrink-0 px-2"
                          onClick={() => navigateBackToBrowser()}
                        >
                          <ArrowLeft class="h-4 w-4" />
                          <span>
                            <T>Back</T>
                          </span>
                        </Button>
                      </Show>
                      <Show
                        when={
                          !shouldShowDocumentChrome(artifact, draftContent())
                        }
                      >
                        <ArtifactIcon class="hidden h-4 w-4 text-primary md:block" />
                        <h3
                          class={cn(
                            "hidden min-w-0 max-w-[48rem] flex-1 truncate font-mono text-sm font-semibold leading-5 text-foreground md:block",
                            isSidebarContext() && "max-w-none"
                          )}
                        >
                          {selectedArtifact()?.title ||
                            artifact.title ||
                            artifact.path}
                        </h3>
                        <span class="hidden shrink-0 rounded border border-border bg-muted/30 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground md:inline">
                          {getArtifactKindLabel(
                            artifact,
                            selectedRead()?.attachment
                          )}
                        </span>
                      </Show>
                      <Show
                        when={
                          isGraphWritable() &&
                          !isReaderMode() &&
                          canSmartNameArtifact(artifact)
                        }
                      >
                        <SmartNameArtifactButton
                          artifact={selectedArtifact() ?? artifact}
                          disabled={isSaving() || isDirty()}
                        />
                      </Show>
                    </div>
                    <Show
                      when={isReaderMode()}
                      fallback={
                        <Show
                          when={artifact.editable}
                          fallback={
                            <Show
                              when={shouldShowDocumentChrome(
                                artifact,
                                draftContent()
                              )}
                            >
                              <div class="hidden min-w-0 md:block">
                                <h3 class="max-w-[48rem] truncate font-mono text-sm font-semibold leading-5">
                                  {selectedArtifact()?.title ||
                                    artifact.title ||
                                    artifact.path}
                                </h3>
                                <Show
                                  when={shouldShowViewerPath(
                                    artifact,
                                    draftContent()
                                  )}
                                >
                                  <p class="truncate font-mono text-[11px] leading-4 text-muted-foreground">
                                    {artifact.path}
                                  </p>
                                </Show>
                                <Show when={artifact.createdByName}>
                                  <p class="truncate text-[11px] leading-4 text-muted-foreground">
                                    <T>
                                      Created by{" "}
                                      <Var>{artifact.createdByName}</Var>
                                    </T>
                                  </p>
                                </Show>
                              </div>
                            </Show>
                          }
                        >
                          <div class="flex min-w-0 items-center gap-2">
                            <div class="min-w-0 flex-1 overflow-hidden">
                              <Show
                                when={editingArtifactPath()}
                                fallback={
                                  <Show
                                    when={
                                      !isAppProjectArtifact(
                                        selectedArtifact()!
                                      ) &&
                                      artifactRenameControlVisible(
                                        projectActionAvailability()
                                      )
                                    }
                                    fallback={
                                      <span class="block min-h-9 max-w-full truncate px-2 py-1.5 font-mono text-sm font-semibold text-foreground">
                                        {displayArtifactPath()}
                                      </span>
                                    }
                                  >
                                    <button
                                      type="button"
                                      class="block min-h-9 max-w-full rounded-md px-2 py-1.5 text-left font-mono text-sm font-semibold text-foreground transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                      onClick={() =>
                                        setEditingArtifactPath(true)
                                      }
                                      aria-label={t(msg("Rename file"))}
                                    >
                                      <span class="block truncate">
                                        {displayArtifactPath()}
                                      </span>
                                    </button>
                                  </Show>
                                }
                              >
                                <Input
                                  ref={artifactPathInputRef}
                                  value={draftPath()}
                                  onInput={(event) => {
                                    updateDraftPath(event.currentTarget.value)
                                  }}
                                  onBlur={() => setEditingArtifactPath(false)}
                                  onKeyDown={(event) => {
                                    if (event.key === "Enter") {
                                      event.preventDefault()
                                      flushEditHistoryCommit()
                                      event.currentTarget.blur()
                                      void handleSave({ auto: true })
                                    } else if (event.key === "Escape") {
                                      setDraftPath(artifact.path)
                                      setDraftTitle(
                                        titleFromPath(artifact.path)
                                      )
                                      event.currentTarget.blur()
                                    }
                                  }}
                                  class="h-9 font-mono text-sm"
                                  aria-label={t(msg("File path"))}
                                />
                              </Show>
                              <Show when={artifact.createdByName}>
                                <p class="truncate px-2 text-[11px] leading-4 text-muted-foreground">
                                  <T>
                                    Created by{" "}
                                    <Var>{artifact.createdByName}</Var>
                                  </T>
                                </p>
                              </Show>
                            </div>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span
                                  role="status"
                                  aria-label={artifactSyncLabel()}
                                  class={cn(
                                    "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-transparent text-muted-foreground transition-colors hover:border-border hover:bg-muted/50",
                                    (isDirty() || isSaving()) && "text-primary"
                                  )}
                                >
                                  <Show
                                    when={isSaving()}
                                    fallback={
                                      <Show
                                        when={saveConflict()}
                                        fallback={
                                          <Show
                                            when={isDirty()}
                                            fallback={<Check class="h-4 w-4" />}
                                          >
                                            <RefreshCw class="h-4 w-4" />
                                          </Show>
                                        }
                                      >
                                        <AlertCircle class="h-4 w-4 text-amber-500" />
                                      </Show>
                                    }
                                  >
                                    <Loader2 class="h-4 w-4 animate-spin" />
                                  </Show>
                                </span>
                              </TooltipTrigger>
                              <TooltipContent side="bottom">
                                {artifactSyncLabel()}
                              </TooltipContent>
                            </Tooltip>
                          </div>
                        </Show>
                      }
                    >
                      <h3 class="mt-1 truncate text-sm font-semibold">
                        {selectedArtifact()?.title ||
                          artifact.title ||
                          artifact.path}
                      </h3>
                    </Show>
                  </div>

                  <Show
                    when={shouldShowDocumentChrome(artifact, draftContent())}
                    fallback={
                      <div
                        class={cn(
                          "relative flex min-w-0 shrink-0 items-center gap-1 md:-mx-1 md:gap-1.5 md:overflow-visible md:px-1",
                          isSidebarContext() &&
                            "md:mx-0 md:w-full md:flex-wrap md:justify-start md:px-0"
                        )}
                      >
                        <Show when={usesSinglePaneFlow() && !isReaderMode()}>
                          <Button
                            size="sm"
                            variant="ghost"
                            class="h-8 min-w-0 px-1 text-xs md:hidden"
                            onClick={() => navigateBackToBrowser()}
                          >
                            <ArrowLeft class="h-4 w-4" />
                            <span>
                              <T>Back</T>
                            </span>
                          </Button>
                        </Show>
                        <Show
                          when={
                            canDownloadArtifactFile(artifact, draftContent()) &&
                            (!isAudioArtifact(artifact) ||
                              effectiveCanDownloadAudio())
                          }
                        >
                          <Button
                            size="sm"
                            variant="ghost"
                            class="h-8 min-w-0 px-1 text-xs md:h-7 md:shrink-0 md:px-2"
                            disabled={fileDownload.downloading(artifact.id)}
                            onClick={() => void handleDownloadFile(artifact)}
                            aria-label={t(msg("Download file"))}
                          >
                            <Download class="h-4 w-4 text-primary" />
                            <span class="hidden md:inline">
                              <T>Download</T>
                            </span>
                          </Button>
                        </Show>
                        <Show
                          when={
                            (!isAudioArtifact(artifact) ||
                              effectiveCanDownloadAudio()) &&
                            safeBrowserURL(getArtifactOpenURL(artifact))
                          }
                        >
                          <Button
                            size="sm"
                            variant="ghost"
                            class="hidden h-8 min-w-0 px-1 text-xs md:inline-flex md:h-7 md:shrink-0 md:px-2"
                            onClick={() => openDownload(artifact)}
                            aria-label={t(msg("Open"))}
                          >
                            <ExternalLink class="h-4 w-4 text-primary" />
                            <span class="hidden md:inline">
                              <T>Open</T>
                            </span>
                          </Button>
                        </Show>
                        <Show when={canOpenSourceMemory(artifact)}>
                          <Button
                            size="sm"
                            variant="outline"
                            class="hidden h-8 min-w-0 px-1 text-xs md:inline-flex md:h-7 md:shrink-0 md:px-2"
                            onClick={() => openSourceMemory(artifact)}
                            disabled={isSourcePairLoading(
                              artifact.sourcePairID
                            )}
                            aria-label={t(msg("Source"))}
                          >
                            <Show
                              when={isSourcePairLoading(artifact.sourcePairID)}
                              fallback={
                                <FileText class="h-4 w-4 text-primary" />
                              }
                            >
                              <Loader2 class="h-4 w-4 animate-spin" />
                            </Show>
                            <span class="hidden md:inline">
                              <T>Source</T>
                            </span>
                          </Button>
                        </Show>
                        {(() => {
                          const target = () =>
                            deployableArtifactProjectTarget(
                              selectedArtifact() ?? artifact
                            )

                          return (
                            <Show
                              when={target()}
                              fallback={
                                <Show when={canPublishHere(artifact)}>
                                  <ShareVisibilityControl
                                    canPublish={true}
                                    busy={shareIsBusy()}
                                    published={!!selectedShare()?.published}
                                    visibility={
                                      selectedShare()?.visibility ?? ""
                                    }
                                    publicUrl={selectedPublicUrl()}
                                    shareId={selectedShare()?.shareId ?? ""}
                                    ownerType={selectedShare()?.ownerType}
                                    ownerName={selectedShare()?.ownerName}
                                    canonicalHandle={
                                      selectedShare()?.canonicalHandle
                                    }
                                    customHandle={selectedShare()?.customHandle}
                                    canManagePublicHandle={
                                      selectedShare()?.canManagePublicHandle ??
                                      false
                                    }
                                    copyOnTrigger={usesMobilePublishedCopyAction()}
                                    class="h-8 min-w-0 px-1 text-xs md:h-7 md:shrink-0 md:px-2"
                                    onPublish={(visibility, handle) =>
                                      publishArtifactAs(
                                        artifact,
                                        visibility,
                                        handle
                                      )
                                    }
                                    onUnpublish={() =>
                                      unpublishArtifact(artifact)
                                    }
                                    onCopyLink={(url) =>
                                      void handleCopy(url, t(msg("Share link")))
                                    }
                                  />
                                </Show>
                              }
                            >
                              {(project) => (
                                <>
                                  <Show
                                    when={project().serviceUrl}
                                    fallback={
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        class="h-8 min-w-0 px-2 text-xs md:h-7 border-muted-foreground/30 text-muted-foreground"
                                        disabled={
                                          !projectActionAvailability().publish
                                        }
                                        onClick={() =>
                                          void handleRedeployProject(
                                            project().projectDir
                                          )
                                        }
                                      >
                                        <Globe class="h-4 w-4 text-muted-foreground" />
                                        <span class="hidden md:inline">
                                          <T>Publish</T>
                                        </span>
                                      </Button>
                                    }
                                  >
                                    {(url) => (
                                      <>
                                        <span class="flex items-center gap-1 rounded-md border border-green-500/40 bg-green-500/10 px-2 py-1 text-xs text-green-400">
                                          <Globe class="h-3.5 w-3.5 text-green-400" />
                                          <span class="hidden md:inline">
                                            <T>Live</T>
                                          </span>
                                        </span>
                                        <Button
                                          size="sm"
                                          variant="ghost"
                                          class="h-8 min-w-0 px-2 text-xs md:h-7"
                                          onClick={() =>
                                            void copyDeployedAppLink(url(), t)
                                          }
                                        >
                                          <Link2 class="h-4 w-4" />
                                          <span class="hidden md:inline">
                                            <T>Copy link</T>
                                          </span>
                                        </Button>
                                        <DropdownMenu>
                                          <DropdownMenuTrigger
                                            as="button"
                                            class="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground md:h-7 md:w-7"
                                          >
                                            <MoreHorizontal class="h-3.5 w-3.5" />
                                          </DropdownMenuTrigger>
                                          <DropdownMenuContent>
                                            <DropdownMenuItem
                                              disabled={
                                                !projectActionAvailability()
                                                  .publish
                                              }
                                              onSelect={() =>
                                                void handleRedeployProject(
                                                  project().projectDir
                                                )
                                              }
                                            >
                                              <RefreshCw class="h-4 w-4" />
                                              <T>Publish changes</T>
                                            </DropdownMenuItem>
                                            <Show when={appDomainsEnabled()}>
                                              <DropdownMenuItem
                                                onSelect={() =>
                                                  openAppDomains(
                                                    project().projectDir
                                                  )
                                                }
                                              >
                                                <Globe class="h-4 w-4" />
                                                <T>Custom domains</T>
                                              </DropdownMenuItem>
                                            </Show>
                                            <DropdownMenuSeparator />
                                            <DropdownMenuItem
                                              variant="destructive"
                                              disabled={
                                                !projectActionAvailability()
                                                  .takeOffline
                                              }
                                              onSelect={() =>
                                                void handleUnpublishProject(
                                                  project().projectDir,
                                                  url()
                                                )
                                              }
                                            >
                                              <X class="h-4 w-4" />
                                              <T>Take offline</T>
                                            </DropdownMenuItem>
                                          </DropdownMenuContent>
                                        </DropdownMenu>
                                      </>
                                    )}
                                  </Show>
                                </>
                              )}
                            </Show>
                          )
                        })()}
                        <Show when={selectedPublicUrl()}>
                          {(url) => (
                            <Button
                              size="sm"
                              variant="ghost"
                              class="hidden h-8 min-w-0 px-1 text-xs transition-all md:inline-flex md:h-7 md:shrink-0 md:px-2"
                              onClick={() =>
                                void handleCopy(url(), t(msg("Share link")))
                              }
                              aria-label={t(msg("Copy link"))}
                            >
                              <Link2 class="h-4 w-4" />
                              <span class="hidden md:inline">
                                <T>Copy link</T>
                              </span>
                            </Button>
                          )}
                        </Show>
                        <Show
                          when={
                            !isReaderMode() &&
                            projectActionAvailability().delete &&
                            !(
                              (selectedArtifact() ?? artifact).path.includes(
                                "/"
                              ) &&
                              ![
                                "messages",
                                "bookmarks",
                                "notes",
                                "memories",
                                "docs",
                                "workspace",
                              ].includes(
                                (selectedArtifact() ?? artifact).path
                                  .split("/")[0]
                                  .toLowerCase()
                              )
                            )
                          }
                        >
                          <Button
                            size="sm"
                            variant={
                              confirmDeleteId() === artifact.id
                                ? "destructive"
                                : "ghost"
                            }
                            class={cn(
                              "hidden h-8 min-w-0 px-1 text-xs md:ml-5 md:inline-flex md:h-7 md:px-2",
                              isSidebarContext() && "md:ml-auto",
                              confirmDeleteId() !== artifact.id &&
                                "text-muted-foreground hover:text-destructive"
                            )}
                            onClick={() => handleDelete(artifact)}
                            disabled={deleteArtifact.isPending}
                          >
                            <Trash2
                              class={cn(
                                "h-4 w-4",
                                confirmDeleteId() !== artifact.id &&
                                  "text-destructive"
                              )}
                            />
                            <span class="hidden md:inline">
                              {confirmDeleteId() === artifact.id
                                ? t(msg("Confirm"))
                                : t(msg("Delete"))}
                            </span>
                          </Button>
                          <Show when={confirmDeleteId() === artifact.id}>
                            <Button
                              size="icon"
                              variant="ghost"
                              class="hidden h-8 w-8 md:inline-flex"
                              onClick={() => setConfirmDeleteId(null)}
                              aria-label={t(msg("Cancel delete"))}
                            >
                              <X class="h-4 w-4" />
                            </Button>
                          </Show>
                        </Show>
                        <Show
                          when={
                            isGraphWritable() &&
                            !isReaderMode() &&
                            canSmartNameArtifact(artifact)
                          }
                        >
                          <span class="md:hidden">
                            <SmartNameArtifactButton
                              artifact={selectedArtifact() ?? artifact}
                              disabled={isSaving() || isDirty()}
                            />
                          </span>
                        </Show>
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            as={Button}
                            size="sm"
                            variant="ghost"
                            class="h-8 min-w-0 px-1 text-xs md:hidden"
                            aria-label={t(msg("More file actions"))}
                          >
                            <MoreHorizontal class="h-4 w-4 text-primary" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent class="w-44" align="end">
                            <Show when={selectedShare()?.published}>
                              <DropdownMenuItem
                                onSelect={() =>
                                  void unpublishArtifact(artifact)
                                }
                              >
                                <Globe class="h-4 w-4 text-emerald-500" />
                                <T>Unpublish</T>
                              </DropdownMenuItem>
                            </Show>
                            <Show when={canDeleteArtifactFile(artifact)}>
                              <DropdownMenuItem
                                variant="destructive"
                                disabled={deleteArtifact.isPending}
                                onSelect={() =>
                                  setDeleteDialogArtifact(snapshot(artifact))
                                }
                              >
                                <Trash2 class="h-4 w-4" />
                                <T>Delete</T>
                              </DropdownMenuItem>
                            </Show>
                          </DropdownMenuContent>
                        </DropdownMenu>
                        {handlePromptPopover(artifact)}
                        <Show when={props.onOpenWorkspace && isReaderMode()}>
                          <Button
                            size="sm"
                            variant="outline"
                            class="h-8 shrink-0"
                            onClick={props.onOpenWorkspace}
                          >
                            <FolderOpen class="h-4 w-4" />
                            <T>Workspace</T>
                          </Button>
                        </Show>
                      </div>
                    }
                  >
                    <div class="relative flex min-w-0 shrink-0 items-center gap-1 overflow-hidden md:-mx-1 md:gap-1.5 md:overflow-visible md:px-1">
                      <Show when={usesSinglePaneFlow() && !isReaderMode()}>
                        <Button
                          size="sm"
                          variant="ghost"
                          class="h-8 min-w-0 px-1 text-xs md:hidden"
                          onClick={() => navigateBackToBrowser()}
                        >
                          <ArrowLeft class="h-4 w-4" />
                          <span>
                            <T>Back</T>
                          </span>
                        </Button>
                      </Show>
                      <div
                        class={cn(
                          "flex h-8 w-fit shrink-0 items-center gap-0.5 rounded-md border border-border bg-muted/20 px-0.5 md:gap-1 md:p-1"
                        )}
                      >
                        <Show
                          when={
                            !isReaderMode() &&
                            artifact.editable &&
                            !isDocxArtifact(artifact) &&
                            !(artifact.metadata as Record<string, unknown>)
                              ?.projectDir
                          }
                        >
                          <ArtifactHeaderAction
                            label={t(shortcuts.undo)}
                            onClick={undoDraft}
                            disabled={!canUndoDraft()}
                          >
                            <Undo2 class="h-4 w-4" />
                          </ArtifactHeaderAction>
                          <ArtifactHeaderAction
                            label={t(shortcuts.redo)}
                            onClick={redoDraft}
                            disabled={!canRedoDraft()}
                          >
                            <Redo2 class="h-4 w-4" />
                          </ArtifactHeaderAction>
                        </Show>
                        <Show when={isDocxArtifact(artifact)}>
                          <span
                            ref={setDocxCommandContainer}
                            class="contents"
                            aria-label="Word document commands"
                          />
                        </Show>
                        <Show
                          when={canCopyArtifactValue(artifact, draftContent())}
                        >
                          <ArtifactHeaderAction
                            label={t(msg("Copy markdown"))}
                            onClick={() =>
                              handleCopy(draftContent(), t(msg("Markdown")))
                            }
                            disabled={!draftIsLoaded()}
                            class="hidden md:inline-flex"
                          >
                            <Copy class="h-4 w-4" />
                          </ArtifactHeaderAction>
                        </Show>
                        <Show
                          when={
                            canDownloadMarkdownArtifact(
                              artifact,
                              draftContent()
                            ) ||
                            canDownloadCsvArtifact(artifact, draftContent())
                          }
                        >
                          <div class="relative hidden md:block">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  class="h-8 w-8"
                                  disabled={readQuery.isLoading}
                                  aria-label={t(msg("Download file"))}
                                  aria-expanded={
                                    downloadMenuArtifactId() === artifact.id
                                      ? "true"
                                      : "false"
                                  }
                                  onClick={() => {
                                    setDownloadMenuArtifactId((current) =>
                                      current === artifact.id
                                        ? null
                                        : artifact.id
                                    )
                                  }}
                                >
                                  <Download class="h-4 w-4" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent side="bottom">
                                <T>Download file</T>
                              </TooltipContent>
                            </Tooltip>
                            <Show
                              when={downloadMenuArtifactId() === artifact.id}
                            >
                              <div class="absolute right-0 top-full z-[80] mt-1 w-36 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md">
                                <Show
                                  when={canDownloadMarkdownArtifact(
                                    artifact,
                                    draftContent()
                                  )}
                                >
                                  <button
                                    type="button"
                                    class="flex h-9 w-full items-center gap-2 rounded-sm px-2 text-left text-sm hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-none"
                                    onClick={() => {
                                      void handleDownloadMarkdown(artifact)
                                      setDownloadMenuArtifactId(null)
                                    }}
                                  >
                                    <FileText class="h-4 w-4 text-muted-foreground" />
                                    <span>
                                      <T>Markdown</T>
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    class="flex h-9 w-full items-center gap-2 rounded-sm px-2 text-left text-sm hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-none"
                                    disabled={selectedIsTruncated()}
                                    onClick={() => {
                                      void handleDownloadPdf(artifact)
                                      setDownloadMenuArtifactId(null)
                                    }}
                                  >
                                    <File class="h-4 w-4 text-muted-foreground" />
                                    <span>PDF</span>
                                  </button>
                                </Show>
                                <Show
                                  when={canDownloadCsvArtifact(
                                    artifact,
                                    draftContent()
                                  )}
                                >
                                  <button
                                    type="button"
                                    class="flex h-9 w-full items-center gap-2 rounded-sm px-2 text-left text-sm hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-none"
                                    onClick={() => {
                                      void handleDownloadCsv(artifact)
                                      setDownloadMenuArtifactId(null)
                                    }}
                                  >
                                    <FileText class="h-4 w-4 text-muted-foreground" />
                                    <span>CSV</span>
                                  </button>
                                </Show>
                              </div>
                            </Show>
                          </div>
                        </Show>
                        <Show
                          when={canDownloadArtifactFile(
                            artifact,
                            draftContent()
                          )}
                        >
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                size="icon"
                                variant="ghost"
                                class="h-8 w-8"
                                disabled={fileDownload.downloading(artifact.id)}
                                aria-label={t(msg("Download file"))}
                                onClick={() =>
                                  void handleDownloadFile(artifact)
                                }
                              >
                                <Download class="h-4 w-4" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom">
                              <T>Download file</T>
                            </TooltipContent>
                          </Tooltip>
                        </Show>
                        <Show
                          when={
                            (isGeneratedPdfArtifact(artifact) ||
                              isHtmlArtifact(artifact) ||
                              isCsvArtifact(artifact) ||
                              isHtmlWrappedArtifact(
                                artifact,
                                draftContent()
                              )) &&
                            artifact.editable &&
                            !isReaderMode() &&
                            !isAppProjectArtifact(artifact)
                          }
                        >
                          <ArtifactHeaderAction
                            label={
                              viewMode() === "edit"
                                ? isGeneratedPdfArtifact(artifact)
                                  ? t(msg("Show PDF preview"))
                                  : isCsvArtifact(artifact)
                                    ? t(msg("Show table preview"))
                                    : t(msg("Show HTML preview"))
                                : isGeneratedPdfArtifact(artifact)
                                  ? t(msg("Edit PDF source"))
                                  : isCsvArtifact(artifact)
                                    ? t(msg("Edit CSV source"))
                                    : t(msg("Edit HTML source"))
                            }
                            onClick={() => {
                              const next =
                                viewMode() === "edit" ? "preview" : "edit"
                              setViewMode(next)
                              if (next === "edit") {
                                setEditorFocusToken((token) => token + 1)
                              }
                            }}
                            disabled={readQuery.isLoading && !draftContent()}
                          >
                            <PencilLine class="h-4 w-4" />
                          </ArtifactHeaderAction>
                        </Show>
                      </div>
                      {(() => {
                        const target = () =>
                          deployableArtifactProjectTarget(
                            selectedArtifact() ?? artifact
                          )

                        return (
                          <Show
                            when={target()}
                            fallback={
                              <>
                                <ShareVisibilityControl
                                  canPublish={canPublishHere(artifact)}
                                  busy={shareIsBusy()}
                                  published={!!selectedShare()?.published}
                                  visibility={selectedShare()?.visibility ?? ""}
                                  publicUrl={selectedPublicUrl()}
                                  shareId={selectedShare()?.shareId ?? ""}
                                  ownerType={selectedShare()?.ownerType}
                                  ownerName={selectedShare()?.ownerName}
                                  canonicalHandle={
                                    selectedShare()?.canonicalHandle
                                  }
                                  customHandle={selectedShare()?.customHandle}
                                  canManagePublicHandle={
                                    selectedShare()?.canManagePublicHandle ??
                                    false
                                  }
                                  copyOnTrigger={usesMobilePublishedCopyAction()}
                                  class={cn(
                                    "h-8 min-w-0 shrink-0 px-1.5 text-xs md:h-7 md:px-2",
                                    !canPublishHere(artifact) && "opacity-45"
                                  )}
                                  onPublish={(visibility, handle) =>
                                    publishArtifactAs(
                                      artifact,
                                      visibility,
                                      handle
                                    )
                                  }
                                  onUnpublish={() =>
                                    unpublishArtifact(artifact)
                                  }
                                  onCopyLink={(url) =>
                                    void handleCopy(url, t(msg("Share link")))
                                  }
                                />
                                <Show when={selectedPublicUrl()}>
                                  {(url) => (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      class="hidden h-8 min-w-0 px-1 text-xs transition-all md:inline-flex md:h-7 md:shrink-0 md:px-2"
                                      onClick={() =>
                                        void handleCopy(
                                          url(),
                                          t(msg("Share link"))
                                        )
                                      }
                                    >
                                      <Link2 class="h-4 w-4" />
                                      <span>
                                        <T>Copy link</T>
                                      </span>
                                    </Button>
                                  )}
                                </Show>
                              </>
                            }
                          >
                            {(project) => (
                              <>
                                <Show
                                  when={project().serviceUrl}
                                  fallback={
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      class="h-8 min-w-0 px-2 text-xs md:h-7 border-muted-foreground/30 text-muted-foreground"
                                      disabled={
                                        !projectActionAvailability().publish
                                      }
                                      onClick={() =>
                                        void handleRedeployProject(
                                          project().projectDir
                                        )
                                      }
                                    >
                                      <Globe class="h-4 w-4 text-muted-foreground" />
                                      <span class="hidden md:inline">
                                        <T>Publish</T>
                                      </span>
                                    </Button>
                                  }
                                >
                                  {(url) => (
                                    <>
                                      <span class="flex items-center gap-1 rounded-md border border-green-500/40 bg-green-500/10 px-2 py-1 text-xs text-green-400">
                                        <Globe class="h-3.5 w-3.5 text-green-400" />
                                        <span class="hidden md:inline">
                                          <T>Live</T>
                                        </span>
                                      </span>
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        class="h-8 min-w-0 px-2 text-xs md:h-7"
                                        onClick={() =>
                                          void copyDeployedAppLink(url(), t)
                                        }
                                      >
                                        <Link2 class="h-4 w-4" />
                                        <span class="hidden md:inline">
                                          <T>Copy link</T>
                                        </span>
                                      </Button>
                                      <DropdownMenu>
                                        <DropdownMenuTrigger
                                          as="button"
                                          class="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground md:h-7 md:w-7"
                                        >
                                          <MoreHorizontal class="h-3.5 w-3.5" />
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent>
                                          <DropdownMenuItem
                                            disabled={
                                              !projectActionAvailability()
                                                .publish
                                            }
                                            onSelect={() =>
                                              void handleRedeployProject(
                                                project().projectDir
                                              )
                                            }
                                          >
                                            <RefreshCw class="h-4 w-4" />
                                            <T>Publish changes</T>
                                          </DropdownMenuItem>
                                          <Show when={appDomainsEnabled()}>
                                            <DropdownMenuItem
                                              onSelect={() =>
                                                openAppDomains(
                                                  project().projectDir
                                                )
                                              }
                                            >
                                              <Globe class="h-4 w-4" />
                                              <T>Custom domains</T>
                                            </DropdownMenuItem>
                                          </Show>
                                          <DropdownMenuSeparator />
                                          <DropdownMenuItem
                                            variant="destructive"
                                            disabled={
                                              !projectActionAvailability()
                                                .takeOffline
                                            }
                                            onSelect={() =>
                                              void handleUnpublishProject(
                                                project().projectDir,
                                                url()
                                              )
                                            }
                                          >
                                            <X class="h-4 w-4" />
                                            <T>Take offline</T>
                                          </DropdownMenuItem>
                                        </DropdownMenuContent>
                                      </DropdownMenu>
                                    </>
                                  )}
                                </Show>
                              </>
                            )}
                          </Show>
                        )
                      })()}
                      <Show
                        when={
                          canDownloadMarkdownArtifact(
                            artifact,
                            draftContent()
                          ) || canDownloadCsvArtifact(artifact, draftContent())
                        }
                      >
                        <div class="relative md:hidden">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                size="sm"
                                variant="ghost"
                                class="h-8 min-w-0 shrink-0 px-1.5 text-xs"
                                disabled={readQuery.isLoading}
                                aria-label={t(msg("Download file"))}
                                aria-expanded={
                                  downloadMenuArtifactId() === artifact.id
                                    ? "true"
                                    : "false"
                                }
                                onClick={() => {
                                  setDownloadMenuArtifactId((current) =>
                                    current === artifact.id ? null : artifact.id
                                  )
                                }}
                              >
                                <Download class="h-4 w-4 text-primary" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom">
                              <T>Download file</T>
                            </TooltipContent>
                          </Tooltip>
                          <Show when={downloadMenuArtifactId() === artifact.id}>
                            <div class="absolute right-0 top-full z-[80] mt-1 w-36 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md">
                              <Show
                                when={canDownloadMarkdownArtifact(
                                  artifact,
                                  draftContent()
                                )}
                              >
                                <button
                                  type="button"
                                  class="flex h-9 w-full items-center gap-2 rounded-sm px-2 text-left text-sm hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-none"
                                  onClick={() => {
                                    void handleDownloadMarkdown(artifact)
                                    setDownloadMenuArtifactId(null)
                                  }}
                                >
                                  <FileText class="h-4 w-4 text-muted-foreground" />
                                  <span>
                                    <T>Markdown</T>
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  class="flex h-9 w-full items-center gap-2 rounded-sm px-2 text-left text-sm hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-none"
                                  disabled={selectedIsTruncated()}
                                  onClick={() => {
                                    void handleDownloadPdf(artifact)
                                    setDownloadMenuArtifactId(null)
                                  }}
                                >
                                  <File class="h-4 w-4 text-muted-foreground" />
                                  <span>PDF</span>
                                </button>
                              </Show>
                              <Show
                                when={canDownloadCsvArtifact(
                                  artifact,
                                  draftContent()
                                )}
                              >
                                <button
                                  type="button"
                                  class="flex h-9 w-full items-center gap-2 rounded-sm px-2 text-left text-sm hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-none"
                                  onClick={() => {
                                    void handleDownloadCsv(artifact)
                                    setDownloadMenuArtifactId(null)
                                  }}
                                >
                                  <FileText class="h-4 w-4 text-muted-foreground" />
                                  <span>CSV</span>
                                </button>
                              </Show>
                            </div>
                          </Show>
                        </div>
                      </Show>
                      {handlePromptPopover(artifact)}
                      <Show
                        when={
                          !isReaderMode() &&
                          isGraphWritable() &&
                          !(
                            (selectedArtifact() ?? artifact).path.includes(
                              "/"
                            ) &&
                            ![
                              "messages",
                              "bookmarks",
                              "notes",
                              "memories",
                              "docs",
                              "workspace",
                            ].includes(
                              (selectedArtifact() ?? artifact).path
                                .split("/")[0]
                                .toLowerCase()
                            )
                          )
                        }
                      >
                        <ArtifactHeaderAction
                          label={
                            confirmDeleteId() === artifact.id
                              ? t(msg("Confirm delete"))
                              : t(msg("Delete file"))
                          }
                          variant={
                            confirmDeleteId() === artifact.id
                              ? "destructive"
                              : "ghost"
                          }
                          onClick={() => handleDelete(artifact)}
                          disabled={deleteArtifact.isPending}
                          class="hidden md:ml-1 md:inline-flex"
                        >
                          <Trash2
                            class={cn(
                              "h-4 w-4",
                              confirmDeleteId() !== artifact.id &&
                                "text-destructive"
                            )}
                          />
                        </ArtifactHeaderAction>
                        <Show when={confirmDeleteId() === artifact.id}>
                          <ArtifactHeaderAction
                            label={t(msg("Cancel delete"))}
                            onClick={() => setConfirmDeleteId(null)}
                            class="hidden md:inline-flex"
                          >
                            <X class="h-4 w-4" />
                          </ArtifactHeaderAction>
                        </Show>
                        <Show
                          when={
                            isGraphWritable() &&
                            !isReaderMode() &&
                            canSmartNameArtifact(artifact)
                          }
                        >
                          <span class="md:hidden">
                            <SmartNameArtifactButton
                              artifact={selectedArtifact() ?? artifact}
                              disabled={isSaving() || isDirty()}
                            />
                          </span>
                        </Show>
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            as={Button}
                            size="sm"
                            variant="ghost"
                            class="h-8 min-w-0 shrink-0 px-1.5 text-xs md:hidden"
                            aria-label={t(msg("More file actions"))}
                          >
                            <MoreHorizontal class="h-4 w-4 text-primary" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent class="w-44" align="end">
                            <Show
                              when={canCopyArtifactValue(
                                artifact,
                                draftContent()
                              )}
                            >
                              <DropdownMenuItem
                                disabled={!draftIsLoaded()}
                                onSelect={() =>
                                  handleCopy(draftContent(), t(msg("Markdown")))
                                }
                              >
                                <Copy class="h-4 w-4" />
                                <T>Copy markdown</T>
                              </DropdownMenuItem>
                            </Show>
                            <Show when={selectedShare()?.published}>
                              <DropdownMenuItem
                                onSelect={() =>
                                  void unpublishArtifact(artifact)
                                }
                              >
                                <Globe class="h-4 w-4 text-emerald-500" />
                                <T>Unpublish</T>
                              </DropdownMenuItem>
                            </Show>
                            <Show when={canDeleteArtifactFile(artifact)}>
                              <DropdownMenuItem
                                variant="destructive"
                                disabled={deleteArtifact.isPending}
                                onSelect={() =>
                                  setDeleteDialogArtifact(snapshot(artifact))
                                }
                              >
                                <Trash2 class="h-4 w-4" />
                                <T>Delete</T>
                              </DropdownMenuItem>
                            </Show>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </Show>
                      <Show when={props.onOpenWorkspace && isReaderMode()}>
                        <ArtifactHeaderAction
                          label={t(msg("Open workspace"))}
                          onClick={props.onOpenWorkspace}
                        >
                          <FolderOpen class="h-4 w-4" />
                        </ArtifactHeaderAction>
                      </Show>
                      <Show when={!usesSinglePaneFlow() && !isReaderMode()}>
                        <ArtifactHeaderAction
                          label={
                            browserPaneCollapsed()
                              ? t(msg("Show file browser"))
                              : t(msg("Hide file browser"))
                          }
                          onClick={() => setBrowserPaneCollapsed((v) => !v)}
                        >
                          <Show
                            when={browserPaneCollapsed()}
                            fallback={<Maximize2 class="h-4 w-4" />}
                          >
                            <Minimize2 class="h-4 w-4" />
                          </Show>
                        </ArtifactHeaderAction>
                      </Show>
                    </div>
                  </Show>
                </div>
              </div>

              <Show when={saveConflict()}>
                <div class="flex flex-wrap items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
                  <span class="min-w-0 flex-1">
                    <T>
                      This file changed after your edit started. Your local
                      edits are kept here but not saved yet.
                    </T>
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    class="h-7 shrink-0 px-2 text-xs"
                    disabled={isSaving() || readQuery.isFetching}
                    onClick={() => void resolveConflictReloadTheirs()}
                  >
                    <T>Load saved version</T>
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    class="h-7 shrink-0 px-2 text-xs"
                    disabled={isSaving() || readQuery.isFetching}
                    onClick={() => void resolveConflictKeepMine()}
                  >
                    <T>Keep my edits</T>
                  </Button>
                </div>
              </Show>

              <Show when={selectedIsTruncated()}>
                <div class="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
                  <T>
                    Showing the first 400 lines. Editing and markdown downloads
                    are disabled for partial previews.
                  </T>
                </div>
              </Show>

              <div class="min-h-0 flex-1 overflow-hidden">
                <div class="flex h-full min-h-0">
                  <div class="relative min-h-0 min-w-0 flex-1 overflow-hidden">
                    <ArtifactBody
                      artifact={artifactForStableViewerMount(
                        artifact,
                        selectedArtifact()
                      )}
                      agentId={artifact.agentId || selectedArtifactAgentId()}
                      readLoading={artifactBodyReadLoading()}
                      readError={readQuery.error}
                      viewMode={
                        artifact.editable &&
                        !isReaderMode() &&
                        !isGeneratedPdfArtifact(artifact) &&
                        !isHtmlArtifact(artifact) &&
                        !isCsvArtifact(artifact) &&
                        !isHtmlWrappedArtifact(artifact, draftContent())
                          ? "edit"
                          : viewMode()
                      }
                      content={draftContent()}
                      attachment={selectedRead()?.attachment}
                      setContent={(value) => {
                        // An editor that is going away can still report its text.
                        if (
                          selectedArtifactId() === artifact.id &&
                          draftIsLoaded()
                        )
                          updateDraftContent(value)
                      }}
                      onSave={async () => {
                        await handleSave()
                      }}
                      editorRestoreToken={editorRestoreToken()}
                      imageHydrationToken={artifactImageHydrationToken()}
                      editorFocusToken={editorFocusToken()}
                      canDownloadAudio={effectiveCanDownloadAudio()}
                      canManageSpaceIngest={
                        activeGraph().canAdminister === true
                      }
                      onAudioCanDownloadChange={setServerAudioCanDownload}
                      resolveArtifactImageURL={resolveArtifactImageURL}
                      loadArtifactImageURL={loadArtifactImageURL}
                      imageVersions={selectedImageVersions()}
                      selectedImageVersionId={selectedArtifactId() ?? ""}
                      onSelectImageVersion={(version) => {
                        setFilter("image_generation")
                        setSelectedArtifactId(version.id, version.agentId)
                      }}
                      onRedeployProject={handleRedeployProject}
                      onUnpublishProject={handleUnpublishProject}
                      projectActionsDisabled={
                        !projectActionAvailability().publish
                      }
                      canEdit={
                        (artifact.editable ||
                          (docxEnabled() && isDocxArtifact(artifact))) &&
                        !selectedIsTruncated() &&
                        !isReaderMode() &&
                        isGraphWritable()
                      }
                      docxCommandContainer={docxCommandContainer()}
                      onDocxSelectionChange={setArtifactAssistantSelectedText}
                      twoPane={!usesSinglePaneFlow()}
                      readerMode={isReaderMode()}
                      nativeBottomReachability={props.nativeBottomReachability}
                    />
                    <Show
                      when={
                        artifactAssistantAvailable() &&
                        !artifactAssistantOpen() &&
                        isGraphWritable()
                      }
                    >
                      <ArtifactFloatingAssistant
                        open={artifactAssistantComposerOpen()}
                        disabled={artifactAssistantDisabled()}
                        isBusy={artifactAssistantBusyForUI()}
                        writeScopeKey={artifactAssistantWriteScopeKey()}
                        pending={pendingArtifactAssistantEdit()}
                        selectedText={artifactAssistantSelectedText()}
                        streamingParts={artifactAssistantStreamingParts()}
                        streamingArgs={artifactAssistantStreamingArgs}
                        isApplying={artifactAssistantApplying()}
                        hasUnread={artifactAssistantHasUnread()}
                        lastAssistantMessage={
                          [...artifactAssistantMessages()]
                            .reverse()
                            .find((m) => m.role === "assistant")?.content ?? ""
                        }
                        onOpenChange={setArtifactAssistantComposerOpen}
                        onOpenHistory={() => {
                          setArtifactAssistantOpen(true)
                          setArtifactAssistantComposerOpen(false)
                          setArtifactAssistantHasUnread(false)
                        }}
                        onDismissUnread={() =>
                          setArtifactAssistantHasUnread(false)
                        }
                        onApply={applyPendingArtifactAssistantEdit}
                        onDiscard={discardPendingArtifactAssistantEdit}
                        onClearSelectedText={() =>
                          setArtifactAssistantSelectedText("")
                        }
                        captureSubmissionContext={
                          captureArtifactAssistantSubmissionContext
                        }
                        submissionContextStillActive={
                          artifactAssistantSubmissionContextStillActive
                        }
                        onSubmit={submitArtifactAssistantInstruction}
                      />
                    </Show>
                  </div>
                  <Show
                    when={
                      artifactAssistantAvailable() &&
                      projectActionAvailability().fileAssistant
                    }
                  >
                    <aside
                      class={cn(
                        "flex h-full shrink-0 flex-col overflow-hidden bg-background backdrop-blur transition-[width,min-width,opacity] duration-300 ease-in-out",
                        isWideViewport()
                          ? cn(
                              "border-l border-border/60",
                              artifactAssistantOpen()
                                ? "w-[340px] min-w-[340px] opacity-100"
                                : "w-0 min-w-0 border-l-0 opacity-0"
                            )
                          : cn(
                              "fixed inset-0 z-[90] border-l-0",
                              artifactAssistantOpen()
                                ? "pointer-events-auto w-screen min-w-0 opacity-100"
                                : "pointer-events-none w-0 min-w-0 opacity-0"
                            )
                      )}
                    >
                      <Show when={!isWideViewport() && artifactAssistantOpen()}>
                        <button
                          type="button"
                          class="fixed right-3 top-3 z-[120] inline-flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-surface backdrop-blur transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={() => setArtifactAssistantOpen(false)}
                          aria-label={t(msg("Close Ditto chat"))}
                        >
                          <X class="h-5 w-5" />
                        </button>
                      </Show>
                      <div class="flex items-center gap-2 border-b border-border/40 px-4 py-3">
                        <img
                          src={DITTO_AVATAR}
                          alt="Ditto"
                          class="h-5 w-5 rounded-full"
                        />
                        <span class="text-sm font-semibold text-foreground">
                          Ditto
                        </span>
                        <button
                          type="button"
                          class="ml-auto inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
                          onClick={() => setArtifactAssistantOpen(false)}
                          aria-label={t(msg("Close chat"))}
                        >
                          <X class="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div
                        ref={(el) => {
                          artifactAssistantScrollRef = el
                        }}
                        class="min-h-0 flex-1 overflow-auto px-3 py-3"
                      >
                        <Show
                          when={
                            artifactAssistantMessages().length > 0 ||
                            pendingArtifactAssistantEdit() ||
                            artifactAssistantBusy() ||
                            artifactAssistantDocxJobId()
                          }
                          fallback={
                            <div class="flex h-full flex-col items-center justify-center gap-2 text-center text-muted-foreground">
                              <Wand2 class="h-8 w-8 opacity-30" />
                              <p class="text-sm">
                                {artifactAssistantEmptyText()}
                              </p>
                            </div>
                          }
                        >
                          <ArtifactAssistantPanel
                            messages={artifactAssistantMessages()}
                            pending={pendingArtifactAssistantEdit()}
                            docxEvents={artifactAssistantDocxEvents.events()}
                            docxJobId={artifactAssistantDocxJobId()}
                            docxJobCreatedAt={
                              artifactAssistantDocxJob()?.createdAt
                            }
                            docxJobRunning={artifactAssistantDocxJobRunning()}
                            isBusy={artifactAssistantBusy()}
                            streamingParts={artifactAssistantStreamingParts()}
                            streamingArgs={artifactAssistantStreamingArgs}
                            isApplying={artifactAssistantApplying()}
                            onApply={applyPendingArtifactAssistantEdit}
                            onDiscard={discardPendingArtifactAssistantEdit}
                          />
                        </Show>
                      </div>
                      <div class="shrink-0 border-t border-border/40 px-3 pb-3 pt-3">
                        <ArtifactChatBox
                          disabled={artifactAssistantDisabled()}
                          isBusy={artifactAssistantBusyForUI()}
                          writeScopeKey={artifactAssistantWriteScopeKey()}
                          selectedText={artifactAssistantSelectedText()}
                          onClearSelectedText={() =>
                            setArtifactAssistantSelectedText("")
                          }
                          onToggleComposer={
                            !isWideViewport()
                              ? () => setArtifactAssistantOpen(false)
                              : undefined
                          }
                          toggleComposerIcon={<X class="h-4 w-4" />}
                          toggleComposerLabel={t(msg("Close Ditto chat"))}
                          toggleComposerTooltip={t(msg("Close chat"))}
                          captureSubmissionContext={
                            captureArtifactAssistantSubmissionContext
                          }
                          submissionContextStillActive={
                            artifactAssistantSubmissionContextStillActive
                          }
                          onSubmit={submitArtifactAssistantInstruction}
                        />
                      </div>
                    </aside>
                  </Show>
                </div>
              </div>
            </>
          )
        }}
      </Show>
    </section>
  )

  createEffect(
    () => [
      artifactAssistantMessages().length,
      pendingArtifactAssistantEdit(),
      artifactAssistantOpen(),
    ],
    () => {
      const el = artifactAssistantScrollRef
      if (!el) return
      const frame = requestAnimationFrame(() => {
        el.scrollTop = el.scrollHeight
      })
      return () => cancelAnimationFrame(frame)
    }
  )

  createEffect(
    () => [
      selectedRead()?.artifact,
      selectedArtifactId(),
      selectedArtifactStoredAgentId(),
    ],
    () => {
      const artifact = selectedRead()?.artifact
      if (!artifact || artifact.id !== selectedArtifactId()) return
      if (artifact.agentId === selectedArtifactStoredAgentId()) return
      setSelectedArtifactId(artifact.id, artifact.agentId)
    }
  )

  createEffect(
    () =>
      [
        selectedArtifactId(),
        selectedArtifact(),
        activeGraph().ready,
        activeGraph().kgID,
      ] as const,
    ([selectedID, artifact, graphReady, graphKgID], previous) => {
      const selectionChanged = previous?.[0] !== selectedID
      const previousJobID = previous
        ? selectedDocxTaskID(previous[0], previous[1])
        : ""
      const jobID = selectedDocxTaskID(selectedID, artifact)
      const currentJobID = untrack(artifactAssistantDocxJobId)
      const nextJobID =
        selectionChanged || jobID !== previousJobID ? jobID : currentJobID

      // A job is the durable conversation for exactly one Word document.
      // Clear the previous document's task immediately on selection change,
      // rebind whenever the artifact's own task ID changes, and preserve an
      // in-flight proposal job ID across graph updates or unchanged refetches.
      if (nextJobID !== currentJobID) {
        setArtifactAssistantDocxJobId(nextJobID)
      }
      setArtifactAssistantDocxJobKgID(
        nextJobID && artifact && graphReady ? graphKgID : undefined
      )

      if (selectionChanged) {
        handledDocxCompletion = ""
        setArtifactAssistantSelectedText("")
        setArtifactAssistantMessages([])
        setPendingArtifactAssistantEdit(null)
      }
    }
  )

  createEffect(
    () => [
      selectedArtifact(),
      artifactAssistantDocxEvents.events(),
      artifactAssistantDocxJobId(),
    ],
    () => {
      const artifact = selectedArtifact()
      const completed = [...artifactAssistantDocxEvents.events()]
        .reverse()
        .find((event) => event.eventType === "docx_completed")
      if (!artifact || !isDocxArtifact(artifact) || !completed) return
      const payload = completed.payload as Record<string, unknown>
      if (
        typeof payload.artifactId === "string" &&
        payload.artifactId !== artifact.id
      ) {
        return
      }
      const completionKey = `${artifactAssistantDocxJobId()}:${completed.id}`
      if (completionKey === handledDocxCompletion) return
      handledDocxCompletion = completionKey
      void (async () => {
        await queryClient.invalidateQueries({ queryKey: ["agent-artifacts"] })
        await readQuery.refetch()
        await artifactsQuery.refetch()
      })()
    }
  )

  createEffect(
    () => [selectedArtifactId(), selectedArtifact()] as const,
    ([selectedId, artifact]) => {
      setImageEditVersions((versions) =>
        nextImageEditVersionsForSelection(
          versions,
          selectedId,
          artifact && isImageArtifact(artifact) ? snapshot(artifact) : artifact
        )
      )
    }
  )

  createEffect(
    () => draftContent(),
    (content) => {
      const links = artifactImageLinksFromMarkdown(content)
      for (const link of links) {
        if (
          presentedArtifactImages()[link.id] ||
          linkedArtifactImages()[link.id] ||
          loadedArtifacts().some((artifact) => artifact.id === link.id)
        ) {
          continue
        }

        void fetchLinkedArtifactImage(link)
      }
    }
  )

  createEffect(
    () => [
      selectedHippiusBucket(),
      selectedArtifactMountAnchor(),
      props.hideBrowserTitle,
      usesSinglePaneFlow(),
      workspaceScreen(),
    ],
    () => {
      const bucket = selectedHippiusBucket()
      if (bucket) {
        setFilesSurfaceSelection({
          title: hippiusBucketLabel(bucket),
          kind: t(msg("Hippius bucket")),
        })
        return
      }

      const artifact = selectedArtifactMountAnchor()
      const title =
        props.hideBrowserTitle &&
        usesSinglePaneFlow() &&
        workspaceScreen() === "viewer" &&
        artifact
          ? artifact.title || artifact.path
          : ""
      setFilesSurfaceSelection({
        title,
        kind: title && artifact ? getArtifactKindLabel(artifact) : "",
      })
    }
  )

  createEffect(
    () => projectActionAvailability().rename,
    () => {
      if (projectActionAvailability().rename) return
      setEditingArtifactPath(false)
    }
  )

  createEffect(
    () => [workspaceScreen(), listScrollKey()] as const,
    ([screen]) => {
      if (screen === "browser") scheduleListScrollRestore()
    }
  )

  createEffect(
    () => [
      usesTreeView(),
      filteredItems().length,
      artifactsQuery.hasNextPage,
      artifactsQuery.isFetchingNextPage,
    ],
    () => {
      if (usesTreeView()) {
        fetchNextArtifactsPage()
        return
      }

      const element = listScrollRef
      if (!element || filteredItems().length === 0) return
      if (element.scrollHeight <= element.clientHeight + 80) {
        fetchNextArtifactsPage()
      }
    }
  )

  createEffect(
    () => [
      modal.getModalState(ModalId.artifacts)?.initialTabId,
      handledInitialTarget(),
    ],
    () => {
      const initialTarget =
        modal.getModalState(ModalId.artifacts)?.initialTabId ?? ""
      if (!initialTarget || initialTarget === handledInitialTarget()) return

      setHandledInitialTarget(initialTarget)

      if (initialTarget === "library" || initialTarget === "bookmarks") {
        setFilter("bookmark")
        setWorkspaceScreen("browser")
        return
      }

      if (initialTarget === "artifacts") {
        setFilter("markdown")
        setWorkspaceScreen("browser")
        return
      }

      if (initialTarget.startsWith("artifact:")) {
        const artifactId = initialTarget.slice("artifact:".length)
        setFilter("markdown")
        if (artifactId) {
          setSelectedArtifactId(artifactId)
          setViewMode("preview")
          setWorkspaceScreen("viewer")
        }
        return
      }

      setFilter("markdown")
    }
  )

  createEffect(
    () => selectedArtifactId(),
    () => {
      setEditingArtifactPath(false)
    }
  )

  createEffect(
    () => editingArtifactPath(),
    () => {
      if (!editingArtifactPath() || typeof window === "undefined") return
      const frame = window.requestAnimationFrame(() => {
        artifactPathInputRef?.focus()
        artifactPathInputRef?.select()
      })
      return () => window.cancelAnimationFrame(frame)
    }
  )

  createEffect(
    () => newDocumentPromptOpen(),
    () => {
      if (!newDocumentPromptOpen() || typeof window === "undefined") return
      const frame = window.requestAnimationFrame(() => {
        newDocumentPathInputRef?.focus()
        newDocumentPathInputRef?.select()
      })
      return () => window.cancelAnimationFrame(frame)
    }
  )

  createEffect(
    () => [pathSuggestions(), selectedPathSuggestionIndex()],
    () => {
      const suggestions = pathSuggestions()
      if (selectedPathSuggestionIndex() < suggestions.length) return
      setSelectedPathSuggestionIndex(0)
    }
  )

  createEffect(
    () => selectedArtifactWorkspaceMode(),
    () => {
      const requestedMode = selectedArtifactWorkspaceMode()
      if (requestedMode) {
        setFilter(requestedMode === "bookmarks" ? "bookmark" : "markdown")
        setWorkspaceScreen("browser")
        requestArtifactWorkspaceMode(null)
      }
    }
  )

  createEffect(
    () => [selectedArtifactViewerId(), selectedArtifactViewerAgentId()],
    () => {
      const requestedId = selectedArtifactViewerId()
      if (!requestedId) return
      setFilter("markdown")
      setSelectedArtifactId(requestedId, selectedArtifactViewerAgentId())
      setViewMode("preview")
      setWorkspaceScreen("viewer")
    }
  )

  createEffect(
    () => [
      isHippiusWorkspace(),
      filteredItems(),
      selectedArtifactId(),
      selectedArtifactViewerId(),
      selectedRead(),
      filter(),
      readQuery.isLoading,
      readQuery.isFetching,
      readQuery.error,
      listIsLoading(),
      artifactsQuery.isFetching,
      shouldAutoSelectFirstItem(),
    ],
    () => {
      if (isHippiusWorkspace()) return

      const items = filteredItems()
      const selectedKey = selectedArtifactId() ?? ""
      const requestedId = selectedArtifactViewerId()
      if (requestedId) {
        if (selectedRead()?.artifact.id === requestedId) {
          clearArtifactViewerRequest()
          return
        }

        const requestedItem = items.find((item) => item.id === requestedId)
        if (!requestedItem) {
          return
        }
        if (selectedArtifactId() !== requestedId) {
          setSelectedArtifactId(requestedId, requestedItem.artifact.agentId)
        }
        setWorkspaceScreen("viewer")
        clearArtifactViewerRequest()
        return
      }

      // The Projects grid renders from the aggregated projectsQuery, not from
      // filteredItems() — file artifacts are not loaded under this filter, so an
      // empty/mismatched items list says nothing about the current selection.
      // Clearing here would immediately wipe the entrypoint a project card just
      // opened (right pane stuck on "Pick a file to preview").
      if (filter() === "projects") return

      // Pick again below once the list is current: its newest file may have
      // replaced the deleted one.
      const pickAgain = selectionIsGone() && !artifactsQuery.isFetching

      // A direct file link can select an image while the Docs list is empty.
      // Keep the independently loaded selection before reconciling list filters.
      if (
        selectedKey &&
        !pickAgain &&
        (readQuery.isLoading ||
          readQuery.isFetching ||
          readQuery.error ||
          selectedRead()?.artifact.id === selectedKey)
      ) {
        return
      }

      if (items.length === 0) {
        if (!listIsLoading()) {
          setSelectedArtifactId(null)
        }
        return
      }

      const selectionIsVisible =
        !!selectedKey && items.some((item) => item.id === selectedKey)
      if (selectionIsVisible) return

      if (!shouldAutoSelectFirstItem()) {
        if (selectedKey) {
          setSelectedArtifactId(null)
        }
        return
      }

      selectSavedItem(items[0], false)
    }
  )

  createEffect(
    () => [
      selectedArtifact(),
      selectedRead(),
      draftSourceArtifactId(),
      draftContent(),
      draftSourceSignature(),
      currentDraftSignature(),
      draftBaseRevision(),
    ],
    () => {
      const artifact = selectedArtifact()
      if (!artifact) {
        setDraftTitle("")
        setDraftPath("")
        setDraftContent("")
        setDraftSourceArtifactId(null)
        setDraftLoadedArtifactId(null)
        setDraftSourceSignature("")
        setLastSavedDraftSignature("")
        setDraftBaseRevision(0)
        resetEditHistory(null)
        return
      }

      const artifactChanged = draftSourceArtifactId() !== artifact.id
      if (!canReadArtifactContent(artifact, draftContent())) {
        const signature = draftSignatureFor(
          artifact.id,
          artifact.title,
          artifact.path,
          ""
        )
        setDraftTitle(artifact.title)
        setDraftPath(artifact.path)
        setDraftContent("")
        setDraftSourceArtifactId(artifact.id)
        setDraftLoadedArtifactId(selectedRead() ? artifact.id : null)
        setDraftSourceSignature(signature)
        setLastSavedDraftSignature(signature)
        setDraftBaseRevision(artifact.revision)
        resetEditHistory({
          artifactId: artifact.id,
          title: artifact.title,
          path: artifact.path,
          content: "",
        })
        setViewMode("preview")
        return
      }

      const read = selectedRead()
      if (read?.artifact.id === artifact.id) {
        const nextSourceSignature = draftSignatureFor(
          read.artifact.id,
          read.artifact.title,
          read.artifact.path,
          read.content
        )
        const currentSignature = currentDraftSignature()
        const firstLoad = artifactChanged || !draftIsLoaded()
        // Renamed while the text was still loading: keep the new name.
        const keepName =
          !artifactChanged &&
          firstLoad &&
          currentSignature !== draftSourceSignature()
        const reconciliation = reconcileArtifactEditorRead({
          artifactChanged: firstLoad,
          draftSourceSignature: draftSourceSignature(),
          currentDraftSignature: currentSignature,
          nextSourceSignature,
          currentBaseRevision: draftBaseRevision(),
          nextRevision: read.revision,
        })
        if (reconciliation.preserveLocalDraft) return
        setDraftBaseRevision(reconciliation.baseRevision)
        if (reconciliation.hasLocalDraftChanges) {
          setDraftSourceArtifactId(artifact.id)
          setDraftSourceSignature(nextSourceSignature)
          setLastSavedDraftSignature(nextSourceSignature)
          return
        }

        if (
          !firstLoad &&
          editHistory()?.future.length &&
          currentSignature === nextSourceSignature
        ) {
          setDraftSourceArtifactId(artifact.id)
          setDraftSourceSignature(nextSourceSignature)
          setLastSavedDraftSignature(nextSourceSignature)
          return
        }

        if (!keepName) {
          setDraftTitle(read.artifact.title)
          setDraftPath(read.artifact.path)
        }
        setDraftContent(read.content)
        setDraftSourceArtifactId(artifact.id)
        setDraftLoadedArtifactId(artifact.id)
        setDraftSourceSignature(nextSourceSignature)
        setLastSavedDraftSignature(nextSourceSignature)
        if (firstLoad || editHistory()?.current.artifactId !== artifact.id) {
          resetEditHistory({
            artifactId: artifact.id,
            title: read.artifact.title,
            path: read.artifact.path,
            content: read.content,
          })
        }
        return
      }

      if (artifactChanged) {
        const signature = draftSignatureFor(
          artifact.id,
          artifact.title,
          artifact.path,
          ""
        )
        setDraftTitle(artifact.title)
        setDraftPath(artifact.path)
        setDraftContent("")
        setDraftSourceArtifactId(artifact.id)
        setDraftLoadedArtifactId(null)
        setDraftSourceSignature(signature)
        setLastSavedDraftSignature(signature)
        setDraftBaseRevision(artifact.revision)
        resetEditHistory({
          artifactId: artifact.id,
          title: artifact.title,
          path: artifact.path,
          content: "",
        })
      }
    }
  )

  createEffect(
    conflictArtifactKey,
    () => {
      setSaveConflict(false)
    },
    { defer: true }
  )

  createEffect(
    () => [
      isDirty(),
      isSaving(),
      readQuery.error,
      selectedIsTruncated(),
      saveConflict(),
      selectedArtifact()?.editable,
      selectedRead(),
    ],
    ([dirty, saving, error, truncated, conflict, editable, read]) => {
      if (
        !dirty ||
        saving ||
        error ||
        truncated ||
        conflict ||
        !editable ||
        !read
      ) {
        return
      }

      let cancelIdleSave = () => {}
      const timeout = window.setTimeout(() => {
        cancelIdleSave = scheduleIdleTask(() => {
          void handleSave({ auto: true })
        })
      }, artifactAutosaveDelayMs)

      return () => {
        window.clearTimeout(timeout)
        cancelIdleSave()
      }
    }
  )

  return (
    <Switch>
      <Match when={selectedHippiusBucket()}>
        <div
          class={cn(
            "flex h-full min-h-0 flex-col overflow-hidden bg-background",
            props.hideBrowserTitle && "files-surface-artifacts-workspace"
          )}
        >
          <HippiusBucketWorkspace
            bucket={selectedHippiusBucket()!}
            searchQuery={searchQuery()}
            onSearchQueryChange={setSearchQuery}
            hideSearchInput={props.hideSearchInput}
            browserPaneWidth={props.browserPaneWidth}
            canDownloadAudio={activeGraph().canAdminister === true}
          />
        </div>
      </Match>
      <Match when={true}>
        <div
          class={cn(
            "flex h-full min-h-0 flex-col overflow-hidden bg-background",
            props.hideBrowserTitle && "files-surface-artifacts-workspace"
          )}
        >
          <Show
            when={usesSinglePaneFlow()}
            fallback={
              <div class="flex h-full min-h-0 overflow-hidden bg-background">
                <Show when={!isReaderMode()}>
                  <div
                    class={cn(
                      "flex-none shrink-0 overflow-hidden transition-[width,min-width,opacity,border-width] duration-300 ease-in-out",
                      browserPaneCollapsed()
                        ? "w-0 min-w-0 opacity-0 border-r-0"
                        : cn(
                            props.hideBrowserTitle &&
                              "files-surface-browser-pane",
                            props.browserPaneWidth ??
                              (props.workspaceColumn
                                ? "w-[560px]"
                                : "w-[420px]"),
                            "opacity-100 border-r"
                          )
                    )}
                  >
                    {browserPane("h-full w-full min-w-0")}
                  </div>
                </Show>
                {viewerPane(
                  cn(
                    props.hideBrowserTitle &&
                      !browserPaneCollapsed() &&
                      "files-surface-viewer-pane",
                    !hasSelectedItem() && !isReaderMode()
                      ? "hidden md:flex"
                      : ""
                  )
                )}
              </div>
            }
          >
            <div class="flex h-full min-h-0 overflow-hidden bg-background">
              <Show
                when={isReaderMode() || workspaceScreen() === "viewer"}
                fallback={browserPane("flex-1")}
              >
                {viewerPane("flex-1")}
              </Show>
            </div>
          </Show>
          <Dialog
            open={deleteDialogArtifact() !== null}
            onOpenChange={(open) => {
              if (!open) setDeleteDialogArtifact(null)
            }}
          >
            <DialogContent class="max-w-sm">
              <DialogHeader>
                <DialogTitle>
                  {isDeleteDialogBookmark()
                    ? t(msg("Remove bookmark"))
                    : t(msg("Delete file"))}
                </DialogTitle>
                <DialogDescription>
                  <T>
                    Are you sure you want to delete{" "}
                    <strong>
                      <Var>
                        {deleteDialogArtifact()?.title ||
                          titleFromPath(
                            deleteDialogArtifact()?.path ?? "",
                            t(msg("this file"))
                          )}
                      </Var>
                    </strong>
                    ? This cannot be undone.
                  </T>
                </DialogDescription>
              </DialogHeader>
              <DialogFooter class="flex gap-2">
                <Button
                  variant="outline"
                  onClick={() => setDeleteDialogArtifact(null)}
                >
                  <T>Cancel</T>
                </Button>
                <Button
                  variant="destructive"
                  disabled={deleteArtifact.isPending}
                  onClick={async () => {
                    const target = deleteDialogArtifact()
                    if (!target) return
                    try {
                      await performDelete(target)
                      setDeleteDialogArtifact(null)
                    } catch {
                      // performDelete surfaces its own error toast; keep the dialog
                      // open so the user can retry.
                    }
                  }}
                >
                  <T>Delete</T>
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Dialog
            open={folderDeleteTarget() !== null}
            onOpenChange={(open) => {
              if (!open) setFolderDeleteTarget(null)
            }}
          >
            <DialogContent class="max-w-sm">
              <DialogHeader>
                <DialogTitle>
                  <T>Delete folder</T>
                </DialogTitle>
                <DialogDescription>
                  <T>
                    Are you sure you want to delete{" "}
                    <strong>
                      <Var>{folderDeleteTarget()?.name}</Var>
                    </strong>{" "}
                    and all its files? This cannot be undone.
                  </T>
                </DialogDescription>
              </DialogHeader>
              <DialogFooter class="flex gap-2">
                <Button
                  variant="outline"
                  onClick={() => setFolderDeleteTarget(null)}
                >
                  <T>Cancel</T>
                </Button>
                <Button
                  variant="destructive"
                  onClick={async () => {
                    const pending = folderDeleteTarget()
                    if (!pending) return
                    setFolderDeleteTarget(null)
                    await handleDeleteFolder(pending.target)
                  }}
                >
                  <T>Delete folder</T>
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <RenameArtifactDialog
            target={
              renameState()
                ? {
                    kind: renameState()!.kind,
                    currentName: renameState()!.currentName,
                  }
                : null
            }
            pending={renaming()}
            onCancel={() => setRenameState(null)}
            onConfirm={performRename}
          />
          <ArtifactDetailsDialog
            data={detailsData()}
            onClose={() => setDetailsData(null)}
          />
          <Show when={appDomainsEnabled()}>
            <AppDomainsDialog
              open={appDomainsFor() !== null}
              onClose={() => setAppDomainsFor(null)}
              target={appDomainsFor()?.target ?? null}
              projectName={appDomainsFor()?.name ?? ""}
              onViewPlans={modal.createCloseHandler(ModalId.artifacts)}
            />
          </Show>
        </div>
      </Match>
    </Switch>
  )
}
/** Only loaded identities: this must never enumerate agents or fetch files. */
export function artifactWorkspaceOptions(
  sessions: readonly { id: string; title: string }[],
  agents: readonly { id: string; mainThreadId: string; name: string }[]
) {
  const known = new Map(
    sessions.map((session) => [
      session.id,
      { id: session.id, title: session.title },
    ])
  )
  for (const agent of agents) {
    if (agent.id === "main") continue
    const id = agent.mainThreadId || agent.id
    known.set(id, { id, title: agent.name })
  }
  return [...known.values()]
}

const ArtifactsModal: Component = () => {
  const t = useT()
  const { activeThreadId, setActiveThreadId, sessions, sidebarAgents } =
    useThreads()
  const workspaceThreads = createMemo(() =>
    artifactWorkspaceOptions(sessions(), sidebarAgents())
  )
  const hippiusStatusQuery = useHippiusStorage()
  const [sourceFilter, setSourceFilter] =
    createSignal<ArtifactSourceFilter>("all")
  const [sourceFilterDialogOpen, setSourceFilterDialogOpen] =
    createSignal(false)
  const [selectedHippiusBucketID, setSelectedHippiusBucketID] = createSignal<
    string | null
  >(null)
  const hippiusBuckets = createMemo(() =>
    hippiusStatusQuery.isLoading || hippiusStatusQuery.isPending
      ? []
      : (queryData(hippiusStatusQuery)?.buckets ?? [])
  )
  const selectedHippiusBucket = createMemo(() => {
    const selectedID = selectedHippiusBucketID()
    if (!selectedID) return null
    return hippiusBuckets().find((bucket) => bucket.id === selectedID) ?? null
  })
  const sourceFilterLabel = () =>
    sourceFilterOptions.find((option) => option.id === sourceFilter())?.label ??
    msg("All files")
  const threadTitle = () => {
    const selectedBucket = selectedHippiusBucket()
    if (selectedBucket) return hippiusBucketLabel(selectedBucket)
    const activeId = activeThreadId()
    if (!activeId) return t(msg("All conversations"))
    return (
      workspaceThreads().find((session) => session.id === activeId)?.title ||
      t(msg("Agent"))
    )
  }
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = createSignal(false)

  const switchWorkspace = (threadId: string | null) => {
    setSelectedHippiusBucketID(null)
    setActiveThreadId(threadId)
    setWorkspaceMenuOpen(false)
    track("artifacts", { action: "switch_workspace" })
  }

  const switchHippiusBucket = (bucketID: string) => {
    setSelectedHippiusBucketID(bucketID)
    setWorkspaceMenuOpen(false)
    track("artifacts", { action: "switch_hippius_bucket" })
  }

  const headerAfterTitle = (
    <Show when={!selectedHippiusBucket()}>
      <button
        type="button"
        class={cn(
          "hidden h-8 items-center justify-center rounded-md border border-border bg-muted/10 px-2 text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:inline-flex",
          sourceFilter() !== "all" && "border-primary/50 text-foreground"
        )}
        aria-label={t(msg("Filter files by source: {{label}}"), {
          label: t(sourceFilterLabel()),
        })}
        aria-pressed={sourceFilter() !== "all" ? "true" : "false"}
        title={t(msg("Filter files"))}
        onClick={() => setSourceFilterDialogOpen(true)}
      >
        <ListFilter class="h-4 w-4" />
      </button>
    </Show>
  )

  const headerRight = (
    <div class="relative hidden sm:block">
      <button
        type="button"
        class="flex max-w-[260px] items-center gap-2 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={t(msg("Switch artifact workspace"))}
        aria-expanded={workspaceMenuOpen() ? "true" : "false"}
        onClick={() => setWorkspaceMenuOpen((open) => !open)}
      >
        <FolderOpen class="h-4 w-4 shrink-0 text-primary" />
        <span class="min-w-0 truncate">{threadTitle()}</span>
        <ChevronDown class="h-3.5 w-3.5 shrink-0" />
      </button>
      <Show when={workspaceMenuOpen()}>
        <div class="absolute right-0 top-full z-[80] mt-2 max-h-[min(70vh,34rem)] w-72 overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md">
          <button
            type="button"
            onClick={() => switchWorkspace(null)}
            class="flex h-8 w-full items-center gap-2 rounded-sm px-2 text-left hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-none"
          >
            <Check
              class={cn(
                "h-4 w-4",
                activeThreadId() === null && !selectedHippiusBucket()
                  ? "opacity-100"
                  : "opacity-0"
              )}
            />
            <span class="min-w-0 truncate text-sm">
              <T>All conversations</T>
            </span>
          </button>
          <For each={workspaceThreads()}>
            {(session) => (
              <button
                type="button"
                onClick={() => switchWorkspace(session.id)}
                class="flex h-8 w-full items-center gap-2 rounded-sm px-2 text-left hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-none"
              >
                <Check
                  class={cn(
                    "h-4 w-4",
                    activeThreadId() === session.id && !selectedHippiusBucket()
                      ? "opacity-100"
                      : "opacity-0"
                  )}
                />
                <span class="min-w-0 truncate text-sm">
                  {session.title || t(msg("Agent"))}
                </span>
              </button>
            )}
          </For>
          <Show when={hippiusBuckets().length > 0}>
            <div class="my-1 border-t border-border" />
            <div class="px-2 py-1 text-[11px] font-semibold text-muted-foreground">
              <T>Hippius buckets</T>
            </div>
            <For each={hippiusBuckets()}>
              {(bucket) => (
                <button
                  type="button"
                  onClick={() => switchHippiusBucket(bucket.id)}
                  class="flex h-9 w-full items-center gap-2 rounded-sm px-2 text-left hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-none"
                  title={bucket.bucket}
                >
                  <Check
                    class={cn(
                      "h-4 w-4",
                      selectedHippiusBucketID() === bucket.id
                        ? "opacity-100"
                        : "opacity-0"
                    )}
                  />
                  <span class="min-w-0 flex-1 truncate text-sm">
                    {hippiusBucketLabel(bucket)}
                  </span>
                  <Show when={bucket.default}>
                    <span class="shrink-0 rounded border border-primary/30 px-1.5 py-0.5 text-[10px] text-primary">
                      <T>Default</T>
                    </span>
                  </Show>
                  <Show when={!bucket.enabled}>
                    <span class="shrink-0 rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      <T>Off</T>
                    </span>
                  </Show>
                </button>
              )}
            </For>
          </Show>
        </div>
      </Show>
    </div>
  )

  createEffect(
    () => [selectedHippiusBucketID(), hippiusBuckets()],
    () => {
      const selectedID = selectedHippiusBucketID()
      if (!selectedID) return
      if (hippiusBuckets().some((bucket) => bucket.id === selectedID)) return
      setSelectedHippiusBucketID(null)
    }
  )

  return (
    <>
      <Modal
        id={ModalId.artifacts}
        title={t(msg("Files"))}
        icon={<Briefcase class="h-5 w-5 text-primary" />}
        headerAfterTitleContent={headerAfterTitle}
        headerRightContent={headerRight}
        initialSize={{ width: 1120, height: 760 }}
        fullScreen={true}
        mobileDock="top"
        mobileDockSize="50dvh"
        mobileDockBreakpoint="(max-width: 900px)"
        dockBackgroundInteractive={true}
        useGradientTitle={false}
      >
        <ArtifactsWorkspace
          context="modal"
          variant="workspace"
          sourceFilter={sourceFilter()}
          onSourceFilterChange={setSourceFilter}
          hippiusBucket={selectedHippiusBucket()}
        />
      </Modal>
      <Dialog
        open={sourceFilterDialogOpen()}
        onOpenChange={setSourceFilterDialogOpen}
      >
        <DialogContent class="max-w-xs">
          <DialogHeader>
            <DialogTitle>
              <T>Filter files</T>
            </DialogTitle>
            <DialogDescription>
              <T>Choose whether Files shows generated or uploaded items.</T>
            </DialogDescription>
          </DialogHeader>
          <div class="space-y-1">
            <For each={sourceFilterOptions}>
              {(option) => (
                <button
                  type="button"
                  class={cn(
                    "flex w-full items-start gap-2 rounded-md border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    sourceFilter() === option.id
                      ? "border-primary/50 bg-muted/50 text-foreground"
                      : "border-border bg-transparent text-muted-foreground hover:bg-muted/35 hover:text-foreground"
                  )}
                  onClick={() => {
                    setSourceFilter(option.id)
                    setSourceFilterDialogOpen(false)
                  }}
                >
                  <Check
                    class={cn(
                      "mt-0.5 h-4 w-4 shrink-0 text-primary",
                      sourceFilter() === option.id ? "opacity-100" : "opacity-0"
                    )}
                  />
                  <span class="min-w-0">
                    <span class="block text-sm font-medium">
                      {t(option.label)}
                    </span>
                    <span class="mt-0.5 block text-xs text-muted-foreground">
                      {t(option.description)}
                    </span>
                  </span>
                </button>
              )}
            </For>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

// AgentBadge shows which agent a file/folder came from. It only renders in the
// merged "All conversations" (Main Agent) view, where artifacts from every agent
// are combined and provenance would otherwise be ambiguous.
const AgentBadge: Component<{ agentId?: string; class?: string }> = (props) => {
  const t = useT()
  const { sessions, sidebarAgents } = useThreads()
  const label = () => {
    const normalized = normalizeArtifactAgentId(props.agentId)
    if (normalized === "main")
      return mainAgentVisibleName(
        sidebarAgents().find((agent) => isMainAgentID(agent.id))?.name,
        t(msg("Ditto"))
      )
    return (
      sidebarAgents()
        .find(
          (agent) =>
            agent.id === normalized || agent.mainThreadId === normalized
        )
        ?.name.trim() ||
      sessions()
        .find((session) => session.id === normalized)
        ?.title?.trim() ||
      t(msg("Agent"))
    )
  }
  return (
    <span
      class={cn(
        "inline-flex max-w-[9rem] shrink-0 items-center gap-1 rounded-full border border-border bg-muted/40 px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground",
        props.class
      )}
      title={t(msg("From {{name}}"), { name: label() })}
    >
      <Bot class="h-2.5 w-2.5 shrink-0" />
      <span class="truncate">{label()}</span>
    </span>
  )
}

// FolderAgentBadge labels a folder row in the merged "All conversations" view.
// A folder built from one agent shows that agent's badge; a super-folder merged
// from several same-named folders shows how many agents contributed (expanding
// it reveals each file's own AgentBadge).
const FolderAgentBadge: Component<{ agentIds: string[] }> = (props) => {
  const t = useT()
  const { sessions, sidebarAgents } = useThreads()
  const agentLabel = (agentId: string) => {
    const normalized = normalizeArtifactAgentId(agentId)
    if (normalized === "main")
      return mainAgentVisibleName(
        sidebarAgents().find((agent) => isMainAgentID(agent.id))?.name,
        t(msg("Ditto"))
      )
    return (
      sidebarAgents()
        .find(
          (agent) =>
            agent.id === normalized || agent.mainThreadId === normalized
        )
        ?.name.trim() ||
      sessions()
        .find((session) => session.id === normalized)
        ?.title?.trim() ||
      t(msg("Agent"))
    )
  }
  return (
    <Show
      when={props.agentIds.length > 1}
      fallback={<AgentBadge agentId={props.agentIds[0]} />}
    >
      <span
        class="inline-flex max-w-[9rem] shrink-0 items-center gap-1 rounded-full border border-border bg-muted/40 px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground"
        title={t(msg("From {{name}}"), {
          name: props.agentIds.map(agentLabel).join(", "),
        })}
      >
        <Bot class="h-2.5 w-2.5 shrink-0" />
        <span class="truncate">
          <T>
            <Var>{props.agentIds.length}</Var> agents
          </T>
        </span>
      </span>
    </Show>
  )
}

export const SavedItemFlatList: Component<{
  items: SavedItem[]
  selectedId: string | null
  onSelect: (item: SavedItem) => void
  showAgentBadge?: boolean
}> = (props) => {
  const itemKey = (item: SavedItem) =>
    `${normalizeArtifactAgentId(item.artifact.agentId)}:${item.id}`

  return (
    <div class="space-y-1">
      <For each={props.items} keyed={itemKey}>
        {(item) => (
          <SavedItemListItem
            item={item()}
            selected={props.selectedId === item().id}
            onSelect={() => props.onSelect(item())}
            showAgentBadge={props.showAgentBadge}
          />
        )}
      </For>
    </div>
  )
}

export const ArtifactTreeList: Component<{
  nodes: ArtifactTreeNode[]
  selectedId: string | null
  depth?: number
  isExpanded: (path: string, fallbackPath?: string) => boolean
  onToggle: (path: string) => void
  onSelect: (item: SavedItem) => void
  onRequestDeleteFolder?: (target: ArtifactFolderTarget, name: string) => void
  onRenameFolder?: (
    target: ArtifactFolderTarget,
    name: string,
    agentCount: number
  ) => void
  onFolderDetails?: (
    target: ArtifactFolderTarget,
    name: string,
    agentCount: number
  ) => void
  onRequestDeleteFile?: (artifact: AgentArtifact) => void
  onRenameFile?: (artifact: AgentArtifact) => void
  onFileDetails?: (artifact: AgentArtifact) => void
  onMoveStart?: (event: DragEvent, payload: ArtifactMovePayload) => void
  onMoveEnd?: () => void
  onDropOnFolder?: (event: DragEvent, target: ArtifactFolderTarget) => void
  onMoveOverFolder?: (event: DragEvent, path: string) => void
  moveTargetPath?: string | null
  showAgentBadge?: boolean
}> = (props) => {
  const t = useT()
  const depth = () => props.depth ?? 0
  const nodeKey = (node: ArtifactTreeNode) =>
    node.type === "folder"
      ? `folder:${node.id}`
      : `file:${normalizeArtifactAgentId(node.item.artifact.agentId)}:${node.id}`
  const folderAgentIdsFor = (
    folder: Extract<ArtifactTreeNode, { type: "folder" }>
  ) => {
    const agentIds = new Set<string>()
    const visit = (nodes: ArtifactTreeNode[]) => {
      for (const node of nodes) {
        if (node.type === "folder") visit(node.children)
        else agentIds.add(normalizeArtifactAgentId(node.item.artifact.agentId))
      }
    }
    visit(folder.children)
    return [...agentIds]
  }
  const folderTargetFor = (
    folder: Extract<ArtifactTreeNode, { type: "folder" }>
  ): ArtifactFolderTarget => {
    const agentIds = folder.agentIds ?? folderAgentIdsFor(folder)
    return {
      // A merged folder spans several agents — act unscoped so every agent's
      // files under the path are affected; single-agent folders stay scoped.
      path: folder.canonicalPath,
      agentId: agentIds.length === 1 ? agentIds[0] : folder.agentId,
    }
  }

  return (
    <div class="space-y-1">
      <For each={props.nodes} keyed={nodeKey}>
        {(node) => {
          const file = () =>
            node() as Extract<ArtifactTreeNode, { type: "file" }>
          return (
            <Show
              when={
                node().type === "folder"
                  ? (node() as Extract<ArtifactTreeNode, { type: "folder" }>)
                  : undefined
              }
              fallback={
                <SavedItemListItem
                  item={file().item}
                  selected={props.selectedId === file().id}
                  indent={depth()}
                  showAgentBadge={props.showAgentBadge}
                  onSelect={() => props.onSelect(file().item)}
                  onRename={props.onRenameFile}
                  onDetails={props.onFileDetails}
                  onDelete={props.onRequestDeleteFile}
                  onMoveStart={props.onMoveStart}
                  onMoveEnd={props.onMoveEnd}
                />
              }
            >
              {(folder) => {
                const expanded = () =>
                  props.isExpanded(folder().id, folder().path)
                return (
                  <div>
                    <div
                      class={cn(
                        "group/folder flex w-full select-none items-center gap-1 rounded-md text-sm font-medium text-foreground",
                        props.moveTargetPath === folder().canonicalPath &&
                          "bg-primary/10 ring-2 ring-primary/50"
                      )}
                      style={{
                        "padding-left": `${0.5 + depth() * 0.75}rem`,
                      }}
                      onDragOver={(event) => {
                        if (
                          !dataTransferHasArtifactMoveType(event.dataTransfer)
                        )
                          return
                        event.preventDefault()
                        event.stopPropagation()
                        if (event.dataTransfer)
                          event.dataTransfer.dropEffect = "move"
                        props.onMoveOverFolder?.(event, folder().canonicalPath)
                      }}
                      onDrop={(event) => {
                        if (
                          !dataTransferHasArtifactMoveType(event.dataTransfer)
                        )
                          return
                        props.onDropOnFolder?.(event, folderTargetFor(folder()))
                      }}
                    >
                      <button
                        type="button"
                        draggable={
                          !!props.onMoveStart &&
                          folderAgentIdsFor(folder()).length === 1
                            ? "true"
                            : "false"
                        }
                        onDragStart={(event) => {
                          const agentId = folderTargetFor(folder()).agentId
                          if (!agentId) return
                          props.onMoveStart?.(event, {
                            kind: "folder",
                            agentId: normalizeArtifactAgentId(agentId),
                            path: folder().canonicalPath,
                          })
                        }}
                        onDragEnd={() => props.onMoveEnd?.()}
                        class="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-2 text-left transition-colors hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        aria-expanded={expanded() ? "true" : "false"}
                        onClick={() => props.onToggle(folder().id)}
                      >
                        <Show
                          when={expanded()}
                          fallback={
                            <ChevronRight class="h-4 w-4 shrink-0 text-muted-foreground" />
                          }
                        >
                          <ChevronDown class="h-4 w-4 shrink-0 text-muted-foreground" />
                        </Show>
                        <Show
                          when={expanded()}
                          fallback={
                            <Folder class="h-4 w-4 shrink-0 text-[var(--construction-blue-text)]" />
                          }
                        >
                          <FolderOpen class="h-4 w-4 shrink-0 text-[var(--construction-blue-text)]" />
                        </Show>
                        <span class="min-w-0 flex-1 truncate">
                          {folder().name}
                        </span>
                        <Show
                          when={
                            props.showAgentBadge && folder().agentIds?.length
                          }
                        >
                          <FolderAgentBadge agentIds={folder().agentIds!} />
                        </Show>
                        <span class="text-xs font-normal text-muted-foreground">
                          {folder().count}
                        </span>
                      </button>
                      <Show
                        when={
                          props.onRequestDeleteFolder ||
                          props.onRenameFolder ||
                          props.onFolderDetails
                        }
                      >
                        <div class="shrink-0 opacity-100 transition-opacity focus-within:opacity-100 md:opacity-0 md:group-hover/folder:opacity-100">
                          <RowActionsMenu
                            ariaLabel={t(msg("Actions for {{name}}"), {
                              name: folder().name,
                            })}
                            onRename={
                              props.onRenameFolder
                                ? () =>
                                    props.onRenameFolder?.(
                                      folderTargetFor(folder()),
                                      folder().name,
                                      folder().agentIds?.length ?? 1
                                    )
                                : undefined
                            }
                            onDetails={
                              props.onFolderDetails
                                ? () =>
                                    props.onFolderDetails?.(
                                      folderTargetFor(folder()),
                                      folder().name,
                                      folder().agentIds?.length ?? 1
                                    )
                                : undefined
                            }
                            onDelete={
                              props.onRequestDeleteFolder
                                ? () =>
                                    props.onRequestDeleteFolder?.(
                                      folderTargetFor(folder()),
                                      folder().name
                                    )
                                : undefined
                            }
                            renameLabel={t(msg("Rename folder"))}
                            deleteLabel={t(msg("Delete folder"))}
                          />
                        </div>
                      </Show>
                    </div>
                    <Show when={expanded()}>
                      <ArtifactTreeList
                        nodes={folder().children}
                        selectedId={props.selectedId}
                        depth={depth() + 1}
                        isExpanded={props.isExpanded}
                        onToggle={props.onToggle}
                        onSelect={props.onSelect}
                        onRequestDeleteFolder={props.onRequestDeleteFolder}
                        onRenameFolder={props.onRenameFolder}
                        onFolderDetails={props.onFolderDetails}
                        onRequestDeleteFile={props.onRequestDeleteFile}
                        onRenameFile={props.onRenameFile}
                        onFileDetails={props.onFileDetails}
                        onMoveStart={props.onMoveStart}
                        onMoveEnd={props.onMoveEnd}
                        onDropOnFolder={props.onDropOnFolder}
                        onMoveOverFolder={props.onMoveOverFolder}
                        moveTargetPath={props.moveTargetPath}
                        showAgentBadge={props.showAgentBadge}
                      />
                    </Show>
                  </div>
                )
              }}
            </Show>
          )
        }}
      </For>
    </div>
  )
}

const SavedItemListItem: Component<{
  item: SavedItem
  selected: boolean
  indent?: number
  onSelect: () => void
  showAgentBadge?: boolean
  onRename?: (artifact: AgentArtifact) => void
  onDetails?: (artifact: AgentArtifact) => void
  onDelete?: (artifact: AgentArtifact) => void
  onMoveStart?: (event: DragEvent, payload: ArtifactMovePayload) => void
  onMoveEnd?: () => void
}> = (props) => {
  const t = useT()
  const artifact = () => props.item.artifact
  const isRepoPlaceholder = () =>
    (artifact().metadata as Record<string, unknown> | undefined)
      ?.isRepoPlaceholder === true
  const ItemIcon = () => {
    if (isRepoPlaceholder()) return Github
    return getArtifactIcon(artifact())
  }
  const isBookmark = () => isBookmarkArtifact(artifact())
  const imagePreviewURL = () =>
    isImageArtifact(artifact()) ? getArtifactPreviewURL(artifact()) : ""
  const hasActions = () =>
    !!(props.onRename || props.onDetails || props.onDelete)

  return (
    <div class="group/file relative flex items-stretch">
      <button
        type="button"
        draggable={props.onMoveStart ? "true" : "false"}
        onDragStart={(event) =>
          props.onMoveStart?.(event, {
            kind: "file",
            artifactId: artifact().id,
            agentId: normalizeArtifactAgentId(artifact().agentId),
            path: artifact().path,
          })
        }
        onDragEnd={() => props.onMoveEnd?.()}
        onClick={props.onSelect}
        class={cn(
          "w-full min-w-0 select-none overflow-hidden rounded-md border px-3 py-2.5 text-left transition-colors",
          hasActions() && "pr-10",
          props.selected
            ? "border-primary/35 bg-primary/5 shadow-sm"
            : "border-transparent hover:border-primary/25 hover:bg-primary/5"
        )}
        style={{ "padding-left": `${0.75 + (props.indent ?? 0) * 0.75}rem` }}
      >
        <div
          class={cn(
            "flex min-w-0 items-start gap-3",
            imagePreviewURL() && "min-h-20"
          )}
        >
          <Show
            when={imagePreviewURL()}
            fallback={
              <div
                class={cn(
                  "mt-0.5 rounded-md border p-1.5",
                  props.selected
                    ? "border-primary/30 bg-primary/5 text-primary"
                    : "border-border bg-muted/30 text-muted-foreground"
                )}
              >
                {(() => {
                  const Icon = ItemIcon()
                  return <Icon class="h-4 w-4" />
                })()}
              </div>
            }
          >
            {(url) => (
              <div class="h-16 w-20 shrink-0 overflow-hidden rounded-md border border-border bg-muted/30">
                <img
                  src={url()}
                  alt=""
                  loading="lazy"
                  class="h-full w-full object-cover"
                />
              </div>
            )}
          </Show>
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-semibold leading-5">
              <Show
                when={isBookmark()}
                fallback={stripMdWrapper(artifact().title)}
              >
                {getBookmarkTitle(artifact())}
              </Show>
            </p>
            <div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] leading-4 text-muted-foreground">
              <Show
                when={isRepoPlaceholder()}
                fallback={
                  <>
                    <span>{getArtifactKindLabel(artifact())}</span>
                    <Show
                      when={shouldShowLineCount(artifact(), artifact().content)}
                    >
                      <span>
                        <T>
                          <Var>{artifact().totalLines}</Var> lines
                        </T>
                      </span>
                    </Show>
                    <span>{formatTimestamp(artifact().updatedAt)}</span>
                  </>
                }
              >
                <span class="flex items-center gap-1 text-primary">
                  <ExternalLink class="h-3 w-3" />
                  <T>Open on GitHub</T>
                </span>
              </Show>
              <Show when={props.showAgentBadge}>
                <AgentBadge agentId={artifact().agentId} />
              </Show>
            </div>
          </div>
        </div>
      </button>
      <Show when={hasActions()}>
        <div class="absolute right-1.5 top-1/2 -translate-y-1/2 opacity-100 transition-opacity focus-within:opacity-100 md:opacity-0 md:group-hover/file:opacity-100">
          <RowActionsMenu
            ariaLabel={t(msg("Actions for {{name}}"), {
              name: stripMdWrapper(artifact().title),
            })}
            onRename={
              props.onRename ? () => props.onRename?.(artifact()) : undefined
            }
            onDetails={
              props.onDetails ? () => props.onDetails?.(artifact()) : undefined
            }
            onDelete={
              props.onDelete ? () => props.onDelete?.(artifact()) : undefined
            }
          />
        </div>
      </Show>
    </div>
  )
}

const bookmarkPairText = (parts: ContentV2[] | undefined) =>
  parts
    ?.filter((part) => part.type === "text")
    .map((part) => part.content ?? "")
    .join("")
    .trim() || undefined

const BookmarkArtifactBody: Component<{
  artifact: AgentArtifact
  class?: string
}> = (props) => {
  const storedUserMessage = () => metadataString(props.artifact, "userMessage")
  const storedAssistantMessage = () =>
    metadataString(props.artifact, "assistantMessage")
  // A bookmark in an encrypted graph keeps no copy of the exchange: its
  // metadata is not sealed, so the server stores only the pair's id. Read the
  // text from the memory pair itself, which the server opens for the viewer.
  const [pairText, setPairText] = createSignal<{
    user?: string
    assistant?: string
  }>()
  const [pairLoading, setPairLoading] = createSignal(false)
  const userMessage = () => storedUserMessage() || pairText()?.user
  const assistantMessage = () =>
    storedAssistantMessage() || pairText()?.assistant

  createEffect(
    () =>
      storedUserMessage() || storedAssistantMessage()
        ? ""
        : props.artifact.sourcePairID,
    (sourcePairID) => {
      setPairText(undefined)
      setPairLoading(false)
      if (!sourcePairID) return
      let live = true

      setPairLoading(true)
      fetchMemoryBySourcePairID(sourcePairID)
        .then((memory) => {
          if (!live) return
          setPairText({
            user: bookmarkPairText(memory.input),
            assistant: bookmarkPairText(memory.output),
          })
        })
        .catch(() => undefined)
        .finally(() => {
          if (live) setPairLoading(false)
        })
      return () => {
        live = false
      }
    }
  )

  return (
    <div
      class={cn("h-full min-h-0 overflow-auto bg-muted/10 p-5", props.class)}
    >
      <div class="mx-auto max-w-3xl space-y-4 lg:max-w-none">
        <Show when={userMessage()}>
          <section class="rounded-md border border-border bg-card p-5">
            <div class="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[var(--construction-blue-text)]">
              <div class="h-px w-8 bg-[var(--construction-blue)]/40" />
              <T>You</T>
            </div>
            <MarkdownRenderer class="artifact-markdown-preview">
              {userMessage()!}
            </MarkdownRenderer>
          </section>
        </Show>

        <Show when={assistantMessage()}>
          <section class="rounded-md border border-border bg-card p-5">
            <div class="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <div class="h-px w-8 bg-muted-foreground/40" />
              Ditto
            </div>
            <MarkdownRenderer class="artifact-markdown-preview">
              {assistantMessage()!}
            </MarkdownRenderer>
          </section>
        </Show>

        <Show when={pairLoading()}>
          <div
            role="status"
            class="flex min-h-[260px] items-center justify-center rounded-md border border-border bg-card p-8"
          >
            <Loader2 class="h-5 w-5 animate-spin text-muted-foreground" />
            <span class="sr-only">
              <T>Loading bookmark</T>
            </span>
          </div>
        </Show>

        <Show when={!pairLoading() && !userMessage() && !assistantMessage()}>
          <div class="flex min-h-[260px] flex-col items-center justify-center gap-3 rounded-md border border-border bg-card p-8 text-center">
            <BookmarkCheck class="h-10 w-10 text-muted-foreground/50" />
            <p class="text-sm font-medium">
              <T>Bookmark metadata unavailable</T>
            </p>
            <p class="max-w-sm text-xs text-muted-foreground">
              <T>
                Ditto saved this exchange as a bookmark artifact, but the
                conversation preview was not included in the artifact metadata.
              </T>
            </p>
          </div>
        </Show>
      </div>
    </div>
  )
}

const ArtifactListSkeleton: Component = () => (
  <div class="space-y-2">
    <For each={[0, 1, 2, 3]}>
      {() => (
        <div class="rounded-md border border-border p-3">
          <div class="h-4 w-2/3 animate-skeleton-pulse rounded bg-muted/60" />
          <div class="mt-2 h-3 w-full animate-skeleton-pulse rounded bg-muted/50" />
          <div class="mt-3 h-3 w-1/2 animate-skeleton-pulse rounded bg-muted/40" />
        </div>
      )}
    </For>
  </div>
)

const sourceEditorTheme = EditorView.theme({
  "&": {
    backgroundColor: "hsl(var(--background))",
    color: "hsl(var(--foreground))",
    height: "100%",
    fontSize: "0.75rem",
  },
  ".cm-scroller": {
    fontFamily:
      'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
    lineHeight: "1.625",
    overflow: "auto",
  },
  ".cm-content": {
    minHeight: "100%",
    padding: "1rem",
  },
  ".cm-gutters": {
    backgroundColor: "hsl(var(--muted) / 0.3)",
    borderRight: "1px solid hsl(var(--border))",
    color: "hsl(var(--muted-foreground))",
  },
  ".cm-activeLineGutter, .cm-activeLine": {
    backgroundColor: "hsl(var(--muted) / 0.45)",
  },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
    backgroundColor: "hsl(var(--primary) / 0.22)",
  },
  ".cm-cursor": {
    borderLeftColor: "hsl(var(--foreground))",
  },
  "&.cm-focused": {
    outline: "none",
  },
})

const SourceCodeEditor: Component<{
  label: string
  value: string
  setValue: (value: string) => void
  onSave: () => void | Promise<void>
}> = (props) => {
  let hostRef: HTMLDivElement | undefined
  let editorView: EditorView | undefined

  onSettled(() => {
    if (!hostRef) return
    editorView = new EditorView({
      parent: hostRef,
      state: EditorState.create({
        doc: props.value,
        extensions: [
          basicSetup,
          html(),
          sourceEditorTheme,
          keymap.of([
            {
              key: "Mod-s",
              run: () => {
                void props.onSave()
                return true
              },
            },
          ]),
          EditorView.domEventHandlers({
            blur: () => {
              void props.onSave()
            },
          }),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return
            props.setValue(update.state.doc.toString())
          }),
        ],
      }),
    })
  })

  onCleanup(() => {
    editorView?.destroy()
  })

  createEffect(
    () => props.value,
    () => {
      const nextValue = props.value
      if (!editorView) return
      const currentValue = editorView.state.doc.toString()
      if (currentValue === nextValue) return
      editorView.dispatch({
        changes: {
          from: 0,
          to: currentValue.length,
          insert: nextValue,
        },
      })
    }
  )

  return (
    <div class="flex h-full min-h-0 flex-col bg-background">
      <div class="shrink-0 border-b border-border bg-muted/30 px-4 py-2">
        <span class="text-[11px] font-medium text-muted-foreground">
          {props.label}
        </span>
      </div>
      <div
        ref={(element) => {
          hostRef = element
        }}
        class="min-h-0 flex-1 overflow-hidden bg-background"
      />
    </div>
  )
}

// Rows rendered in the CSV table view. Beyond this the view shows a
// "first N rows" notice; the raw source (and downloads) always keep every row.
const CSV_PREVIEW_MAX_ROWS = 500

const CsvTablePreview: Component<{
  content: string
  tabSeparated: boolean
  canEdit: boolean
  setContent: (value: string) => void
  onSave: () => void | Promise<void>
  class?: string
}> = (props) => {
  const t = useT()
  const savedBody = createMemo(() => extractCsvBody(props.content))
  // Saving writes back the separator the file came with.
  const delimiter = createMemo(() =>
    props.tabSeparated ? "\t" : detectCsvDelimiter(savedBody())
  )
  const savedRows = createMemo(() => parseCsv(savedBody(), delimiter()))
  // null = no local edits; the table tracks its own draft so Save/Revert are
  // explicit and a background refetch can't silently clobber typed cells.
  const [draftRows, setDraftRows] = createSignal<string[][] | null>(null)
  const [saving, setSaving] = createSignal(false)
  const rows = () => draftRows() ?? savedRows()
  const isDirty = () => draftRows() !== null
  const columnIndices = createMemo(() =>
    Array.from({ length: Math.max(csvColumnCount(rows()), 1) }, (_, i) => i)
  )
  const headerRow = createMemo(() => rows()[0] ?? [])
  const bodyRows = createMemo(() => rows().slice(1, 1 + CSV_PREVIEW_MAX_ROWS))
  const omittedRows = createMemo(() =>
    Math.max(0, rows().length - 1 - CSV_PREVIEW_MAX_ROWS)
  )

  const commitCell = (rowIndex: number, colIndex: number, value: string) => {
    const current = rows()
    if ((current[rowIndex]?.[colIndex] ?? "") === value) return
    setDraftRows(
      current.map((row, ri) => {
        if (ri !== rowIndex) return row
        const next = [...row]
        while (next.length <= colIndex) next.push("")
        next[colIndex] = value
        return next
      })
    )
  }

  const addRow = () => {
    const width = Math.max(csvColumnCount(rows()), 1)
    setDraftRows([...rows(), Array.from({ length: width }, () => "")])
  }

  const addColumn = () => {
    const current = rows().length > 0 ? rows() : [[""]]
    setDraftRows(current.map((row) => [...row, ""]))
  }

  const deleteRow = (rowIndex: number) => {
    setDraftRows(rows().filter((_, ri) => ri !== rowIndex))
  }

  const revert = () => setDraftRows(null)

  const save = async () => {
    const next = draftRows()
    if (!next || saving()) return
    setSaving(true)
    try {
      props.setContent(stringifyCsv(next, delimiter()))
      flush()
      await props.onSave()
      setDraftRows(null)
    } finally {
      setSaving(false)
    }
  }

  const cellInput = (rowIndex: number, colIndex: number, value: string) => (
    <input
      type="text"
      value={value}
      class="w-full min-w-24 bg-transparent px-3 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      aria-label={t(msg("Row {{row}}, column {{column}}"), {
        row: rowIndex,
        column: colIndex + 1,
      })}
      onChange={(event) =>
        commitCell(rowIndex, colIndex, event.currentTarget.value)
      }
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault()
          event.currentTarget.blur()
        }
      }}
    />
  )

  return (
    <div class="flex h-full min-h-0 flex-col bg-background">
      <Show when={props.canEdit}>
        <div class="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border bg-muted/30 px-3 py-1.5">
          <Button
            size="sm"
            variant="ghost"
            class="h-7 px-2 text-xs"
            onClick={addRow}
          >
            <Plus class="h-3.5 w-3.5" />
            <T>Row</T>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            class="h-7 px-2 text-xs"
            onClick={addColumn}
          >
            <Plus class="h-3.5 w-3.5" />
            <T>Column</T>
          </Button>
          <Show when={isDirty()}>
            <span class="ml-auto text-[11px] text-muted-foreground">
              <T>Unsaved changes</T>
            </span>
            <Button
              size="sm"
              variant="ghost"
              class="h-7 px-2 text-xs"
              onClick={revert}
              disabled={saving()}
            >
              <T>Revert</T>
            </Button>
            <Button
              size="sm"
              class="h-7 px-2.5 text-xs"
              onClick={() => void save()}
              disabled={saving()}
            >
              <Show
                when={!saving()}
                fallback={<Loader2 class="h-3.5 w-3.5 animate-spin" />}
              >
                <Check class="h-3.5 w-3.5" />
              </Show>
              <T>Save</T>
            </Button>
          </Show>
        </div>
      </Show>
      <div
        class={cn(
          "min-h-0 flex-1 overflow-auto overscroll-contain",
          props.class
        )}
        style={{
          // The CSV grid can be wider than its container (`w-max` table), so it
          // must scroll on both axes. `pan-y` alone lets the browser claim the
          // horizontal gesture, leaving a visible scrollbar that touch can't
          // move; `pan-x pan-y` allows one-finger panning in either direction.
          "touch-action": "pan-x pan-y",
          "-webkit-overflow-scrolling": "touch",
        }}
      >
        <Show
          when={rows().length > 0}
          fallback={
            <div class="flex h-full min-h-[200px] items-center justify-center text-sm text-muted-foreground">
              <T>This CSV file is empty</T>
            </div>
          }
        >
          <table
            class="w-max min-w-full border-collapse text-sm"
            aria-label={t(msg("CSV table"))}
          >
            <thead class="sticky top-0 z-10">
              <tr>
                <th
                  scope="col"
                  class="w-10 border-b border-r border-border bg-muted px-2 py-1.5 text-right text-[11px] font-medium text-muted-foreground"
                  aria-label={t(msg("Row number"))}
                />
                <For each={columnIndices()}>
                  {(col) => (
                    <th
                      scope="col"
                      class="border-b border-r border-border bg-muted text-left font-medium last:border-r-0"
                    >
                      <Show
                        when={props.canEdit}
                        fallback={
                          <span class="block px-3 py-1.5">
                            {headerRow()[col] ?? ""}
                          </span>
                        }
                      >
                        {cellInput(0, col, headerRow()[col] ?? "")}
                      </Show>
                    </th>
                  )}
                </For>
              </tr>
            </thead>
            <tbody>
              <For each={bodyRows()}>
                {(row, rowIndex) => (
                  <tr class="group/csvrow odd:bg-muted/20">
                    <td class="relative border-b border-r border-border/60 bg-muted/40 px-2 py-1 text-right text-[11px] tabular-nums text-muted-foreground">
                      <span
                        class={cn(
                          props.canEdit && "group-hover/csvrow:opacity-0",
                          "transition-opacity"
                        )}
                      >
                        {rowIndex() + 1}
                      </span>
                      <Show when={props.canEdit}>
                        <button
                          ref={removesListItem}
                          type="button"
                          class="absolute inset-0 flex items-center justify-center text-muted-foreground opacity-0 transition-opacity hover:text-destructive focus-visible:opacity-100 focus-visible:outline-none group-hover/csvrow:opacity-100"
                          aria-label={t(msg("Delete row {{row}}"), {
                            row: rowIndex() + 1,
                          })}
                          onClick={() => deleteRow(rowIndex() + 1)}
                        >
                          <X class="h-3.5 w-3.5" />
                        </button>
                      </Show>
                    </td>
                    <For each={columnIndices()}>
                      {(col) => (
                        <td class="border-b border-r border-border/60 align-top last:border-r-0">
                          <Show
                            when={props.canEdit}
                            fallback={
                              <span class="block whitespace-pre-wrap break-words px-3 py-1">
                                {row[col] ?? ""}
                              </span>
                            }
                          >
                            {cellInput(rowIndex() + 1, col, row[col] ?? "")}
                          </Show>
                        </td>
                      )}
                    </For>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
          <Show when={omittedRows() > 0}>
            <p class="px-3 py-2 text-xs text-muted-foreground">
              <T>
                Showing the first <Var>{CSV_PREVIEW_MAX_ROWS}</Var> rows;{" "}
                <Var>{omittedRows()}</Var> more rows are in the file. Use Edit
                CSV source or Download CSV for the full data.
              </T>
            </p>
          </Show>
          <div class="h-40 sm:h-44" aria-hidden="true" />
        </Show>
      </div>
    </div>
  )
}

export const ArtifactBody: Component<{
  artifact: AgentArtifact
  /**
   * The saved artifact to download, stream or fall back to when `artifact` is
   * a bucket row with a synthetic id; null when nothing is saved yet. Defaults
   * to `artifact`.
   */
  contentArtifact?: AgentArtifact | null
  readLoading: boolean
  readError: Error | null
  viewMode: ViewMode
  content: string
  attachment?: AgentArtifactAttachment
  setContent: (value: string) => void
  onSave: () => void | Promise<void>
  canEdit: boolean
  canDownloadAudio?: boolean
  canManageSpaceIngest?: boolean
  onAudioCanDownloadChange?: (canDownload: boolean | null) => void
  editorRestoreToken: number
  imageHydrationToken: number
  editorFocusToken: number
  resolveArtifactImageURL?: ArtifactImageURLResolver
  loadArtifactImageURL?: ArtifactImageURLLoader
  imageVersions?: AgentArtifact[]
  selectedImageVersionId?: string
  onSelectImageVersion?: (artifact: AgentArtifact) => void
  onRedeployProject?: (projectDir: string) => Promise<void>
  onUnpublishProject?: (projectDir: string, serviceUrl: string) => Promise<void>
  projectActionsDisabled?: boolean
  twoPane: boolean
  readerMode?: boolean
  nativeBottomReachability?: boolean
  docxCommandContainer?: HTMLElement
  onDocxSelectionChange?: (text: string) => void
  agentId?: string
}> = (props) => {
  const t = useT()
  const { handleImageClick } = useImageViewerHandler()
  const docxEnabled = useFeature(FLAG_DOCX_ARTIFACTS)
  const linkRefreshEnabled = useFeature(FLAG_ARTIFACT_LINK_REFRESH)
  const activeKgID = useActiveGraphKgID()
  const canDownloadAudio = () => props.canDownloadAudio === true
  const contentArtifact = () =>
    props.contentArtifact === undefined ? props.artifact : props.contentArtifact
  const resolvedAgentId = () =>
    (contentArtifact() ?? props.artifact).agentId || props.agentId || "main"
  const fileDownload = useArtifactFileDownload({ entry: "artifact_body" })
  const downloadFile = () => {
    const source = contentArtifact()
    if (!source) return
    return fileDownload.download(
      source.agentId ? source : { ...source, agentId: resolvedAgentId() }
    )
  }
  const downloading = () =>
    fileDownload.downloading(contentArtifact()?.id ?? "")
  const loadPdfFallback = createMemo<
    ((signal: AbortSignal) => Promise<Blob>) | undefined
  >(() => {
    if (!linkRefreshEnabled()) return undefined
    const kg = activeKgID()
    if (kg === undefined) return undefined
    const agentId = resolvedAgentId()
    const artifactId = contentArtifact()?.id
    if (!artifactId) return undefined
    return async (signal: AbortSignal): Promise<Blob> => {
      if (activeKgID() !== kg) {
        throw new DOMException("The file workspace changed", "AbortError")
      }
      const response = await fetchAgentArtifactContent(agentId, artifactId, {
        kg,
        signal,
      })
      return response.blob()
    }
  })
  const displayKind = createMemo(() => {
    const kind = artifactDisplayKind(props.artifact, {
      attachment: props.attachment,
      content: props.content,
    })
    const metadata = props.artifact.metadata as Record<string, unknown> | null
    if (kind === "html" && metadata?.htmlPreviewDisabled === true) {
      return "markdown"
    }
    return kind
  })
  const previewURL = () =>
    getArtifactPreviewURL(props.artifact, props.attachment)
  const openURL = () => getArtifactOpenURL(props.artifact, props.attachment)
  const openFileURL = () => safeBrowserURL(openURL())
  const filename = () =>
    props.artifact.originalFilename ||
    props.artifact.title ||
    props.artifact.path ||
    "Artifact"
  const audioFilename = () => props.attachment?.filename || filename()
  const generatedPdfSource = createMemo(() =>
    isGeneratedPdfArtifact(props.artifact)
  )
  // Share this decision between the editor gate and live preview. Rejected
  // metadata must neither load as a live app nor suppress the HTML editor.
  const serviceUrl = createMemo(() => {
    const raw = props.artifact.metadata?.serviceUrl
    return (
      deployedAppFrameURL(typeof raw === "string" ? raw : undefined) ||
      undefined
    )
  })
  const nativeBottomReachabilityClass = () =>
    props.nativeBottomReachability
      ? "native-bottom-reachability-scroll"
      : undefined

  return (
    <Switch>
      <Match when={isBookmarkArtifact(props.artifact)}>
        <BookmarkArtifactBody
          artifact={props.artifact}
          class={nativeBottomReachabilityClass()}
        />
      </Match>
      <Match when={displayKind() === "document" && docxEnabled()}>
        <DocxArtifactViewer
          artifact={props.artifact}
          commandContainer={props.docxCommandContainer}
          onSelectionChange={props.onDocxSelectionChange}
        />
      </Match>
      <Match when={displayKind() === "document"}>
        <div class="flex h-full min-h-[360px] flex-col items-center justify-center gap-3 p-8 text-center">
          <FileText class="h-8 w-8 text-muted-foreground" />
          <div>
            <p class="text-sm font-medium">
              <T>Word preview is in early access</T>
            </p>
            <p class="mt-1 max-w-sm text-xs text-muted-foreground">
              <T>
                DOCX preview and editing are not enabled for this account yet.
              </T>
            </p>
          </div>
        </div>
      </Match>
      <Match when={displayKind() === "markdown" && props.readLoading}>
        <div class="flex h-full min-h-[360px] items-center justify-center gap-3 text-sm text-muted-foreground">
          <Loader2 class="h-5 w-5 animate-spin" />
          <T>Loading file…</T>
        </div>
      </Match>
      <Match when={displayKind() === "markdown" && props.readError}>
        <div class="flex h-full min-h-[360px] flex-col items-center justify-center gap-3 p-8 text-center">
          <AlertCircle class="h-8 w-8 text-destructive" />
          <div>
            <p class="text-sm font-medium">
              <T>Content did not load</T>
            </p>
            <p class="mt-1 text-xs text-muted-foreground">
              <T>
                The file metadata is available, but the markdown body could not
                be read.
              </T>
            </p>
          </div>
        </div>
      </Match>
      <Match
        when={
          displayKind() === "html" &&
          props.readLoading &&
          props.viewMode === "edit"
        }
      >
        <div class="flex h-full min-h-[360px] items-center justify-center gap-3 text-sm text-muted-foreground">
          <Loader2 class="h-5 w-5 animate-spin" />
          <T>Loading HTML source</T>
        </div>
      </Match>
      <Match
        when={
          displayKind() === "html" &&
          props.viewMode === "edit" &&
          props.canEdit &&
          !serviceUrl()
        }
      >
        <SourceCodeEditor
          label={t(msg("HTML source"))}
          value={props.content}
          setValue={props.setContent}
          onSave={props.onSave}
        />
      </Match>
      <Match when={displayKind() === "html"}>
        {(() => {
          const meta = () =>
            props.artifact.metadata as Record<string, unknown> | undefined
          const projectDir = () =>
            deployableArtifactProjectTarget(props.artifact)?.projectDir
          // A Space-only app refuses its own URL; it loads through a session
          // the backend opens for a member (DITTO-818).
          const liveSrc = useDeployedAppSrc(() => serviceUrl() ?? "")
          return (
            <div class="flex h-full flex-col">
              <div class="flex items-center gap-2 border-b border-border bg-muted/30 px-4 py-2">
                <span class="text-[11px] font-medium text-muted-foreground">
                  {serviceUrl() ? <T>Live app</T> : <T>HTML preview</T>}
                </span>
                <Show when={!serviceUrl() && meta()?.projectType === "app"}>
                  <span class="flex items-center gap-1.5 rounded bg-orange-500/10 px-2 py-0.5 text-[10px] font-medium text-orange-400">
                    <T>Frontend only — publish to deploy the backend</T>
                  </span>
                </Show>
                <Show when={serviceUrl()}>
                  <Show
                    when={
                      !projectDir() &&
                      meta()?.projectType !== "code" &&
                      (props.onRedeployProject || props.onUnpublishProject)
                    }
                  >
                    <span role="status" class="text-xs text-muted-foreground">
                      <T>Project folder missing. Publishing is unavailable.</T>
                    </span>
                  </Show>
                  <div class="ml-auto">
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        as="button"
                        class="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <MoreHorizontal class="h-3.5 w-3.5" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent>
                        <DropdownMenuItem
                          onSelect={() =>
                            void copyDeployedAppLink(serviceUrl()!, t)
                          }
                        >
                          <ExternalLink class="h-4 w-4" />
                          <T>Copy app URL</T>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() =>
                            void openDeployedAppInNewTab(serviceUrl()!, t)
                          }
                        >
                          <ExternalLink class="h-4 w-4" />
                          <T>Open in new tab</T>
                        </DropdownMenuItem>
                        <Show when={props.onRedeployProject && projectDir()}>
                          <DropdownMenuItem
                            disabled={props.projectActionsDisabled}
                            onSelect={() => {
                              const dir = projectDir()
                              if (!dir) return
                              void props.onRedeployProject!(dir)
                            }}
                          >
                            <RefreshCw class="h-4 w-4" />
                            <T>Publish changes</T>
                          </DropdownMenuItem>
                        </Show>
                        <Show when={props.onUnpublishProject && projectDir()}>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            disabled={props.projectActionsDisabled}
                            onSelect={() => {
                              const dir = projectDir()
                              if (!dir || !serviceUrl()) return
                              void props.onUnpublishProject!(dir, serviceUrl()!)
                            }}
                          >
                            <X class="h-4 w-4" />
                            <T>Take offline</T>
                          </DropdownMenuItem>
                        </Show>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </Show>
              </div>
              {/* A srcdoc frame would share the app's origin, so inline HTML
                  never gets allow-same-origin. serviceUrl has already passed
                  deployedAppFrameURL. A public app loads that run.app URL; a
                  Space-only one loads a member's session URL on the API
                  (DITTO-818), which stays opaque because the API host is not
                  the app's own origin. Public full-stack apps keep theirs for
                  relative fetches, storage and cookies. One frame per
                  address, so a stale srcdoc never covers a live URL and
                  changed sandbox flags apply. */}
              <Show
                when={serviceUrl()}
                fallback={
                  <iframe
                    sandbox={legacyHtmlFrameSandbox()}
                    class="flex-1 border-0 bg-white"
                    srcdoc={htmlFrameDocument(
                      extractHtmlFromCodeBlock(props.content)
                    )}
                    title={t(msg("HTML preview"))}
                  />
                }
              >
                <Switch>
                  {/* While the address resolves there is nothing to load
                      yet: say so rather than show an empty frame. */}
                  <Match when={liveSrc() === undefined}>
                    <div
                      class="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
                      role="status"
                    >
                      <Loader2 class="h-4 w-4 animate-spin" />
                      <T>Opening the live app…</T>
                    </div>
                  </Match>
                  <Match when={liveSrc() === null}>
                    <iframe
                      sandbox={legacyHtmlFrameSandbox()}
                      class="flex-1 border-0 bg-white"
                      srcdoc={privateAppNotice(
                        t(msg("This app is private to its Space."))
                      )}
                      title={t(msg("Live app"))}
                    />
                  </Match>
                  <Match when={liveSrc()} keyed>
                    {(url) => (
                      <iframe
                        sandbox={legacyHtmlFrameSandbox(url)}
                        class="flex-1 border-0 bg-white"
                        src={url}
                        title={t(msg("Live app"))}
                      />
                    )}
                  </Match>
                </Switch>
              </Show>
            </div>
          )
        })()}
      </Match>
      <Match when={displayKind() === "csv" && props.readLoading}>
        <div class="flex h-full min-h-[360px] items-center justify-center gap-3 text-sm text-muted-foreground">
          <Loader2 class="h-5 w-5 animate-spin" />
          <T>Loading CSV content</T>
        </div>
      </Match>
      <Match when={displayKind() === "csv" && props.readError}>
        <div class="flex h-full min-h-[360px] flex-col items-center justify-center gap-3 p-8 text-center">
          <AlertCircle class="h-8 w-8 text-destructive" />
          <div>
            <p class="text-sm font-medium">
              <T>Content did not load</T>
            </p>
            <p class="mt-1 text-xs text-muted-foreground">
              <T>
                The file metadata is available, but the CSV body could not be
                read.
              </T>
            </p>
          </div>
        </div>
      </Match>
      <Match
        when={
          displayKind() === "csv" && props.viewMode === "edit" && props.canEdit
        }
      >
        <SourceCodeEditor
          label={t(msg("CSV source"))}
          value={props.content}
          setValue={props.setContent}
          onSave={props.onSave}
        />
      </Match>
      <Match when={displayKind() === "csv"}>
        <CsvTablePreview
          content={props.content}
          tabSeparated={isTsvArtifact(props.artifact)}
          canEdit={props.canEdit}
          setContent={props.setContent}
          onSave={props.onSave}
          class={nativeBottomReachabilityClass()}
        />
      </Match>
      <Match when={displayKind() === "markdown"}>
        <Show
          when={props.viewMode === "edit" && props.canEdit}
          fallback={
            <div
              class={cn(
                "h-full min-h-0 overflow-auto overscroll-contain bg-background",
                nativeBottomReachabilityClass(),
                props.readerMode
                  ? "p-3"
                  : "px-5 pb-40 pt-4 sm:px-8 sm:pb-44 sm:pt-6"
              )}
              style={{
                "touch-action": "pan-y",
                "-webkit-overflow-scrolling": "touch",
              }}
            >
              <div
                class={cn(
                  "mx-auto w-full max-w-3xl",
                  props.readerMode ? "px-1 pb-6 pt-1" : "lg:max-w-none"
                )}
              >
                <MarkdownRenderer class="artifact-markdown-preview after:block after:h-40 after:content-[''] sm:after:h-44">
                  {rewriteArtifactImageMarkdown(
                    props.content,
                    props.resolveArtifactImageURL
                  )}
                </MarkdownRenderer>
                <div
                  class={cn(
                    "shrink-0 bg-background",
                    props.readerMode ? "h-8" : "h-40 sm:h-44"
                  )}
                  aria-hidden="true"
                />
              </div>
            </div>
          }
        >
          <MarkdownWysiwygEditor
            content={props.content}
            setContent={props.setContent}
            onSave={props.onSave}
            restoreToken={props.editorRestoreToken}
            imageHydrationToken={props.imageHydrationToken}
            focusToken={props.editorFocusToken}
            canEdit={props.canEdit}
            resolveArtifactImageURL={props.resolveArtifactImageURL}
            loadArtifactImageURL={props.loadArtifactImageURL}
          />
        </Show>
      </Match>
      <Match when={displayKind() === "image" && previewURL()}>
        <div class="flex h-full min-h-0 flex-col bg-background">
          <Show when={(props.imageVersions?.length ?? 0) > 1}>
            <div class="shrink-0 border-b border-border/60 bg-background px-3 py-2">
              <div class="flex items-center gap-2 overflow-x-auto">
                <span class="shrink-0 text-xs font-medium text-muted-foreground">
                  <T>Versions</T>
                </span>
                <For each={props.imageVersions ?? []}>
                  {(version, index) => {
                    const versionURL =
                      getArtifactPreviewURL(version) ||
                      getArtifactOpenURL(version)
                    const selected = () =>
                      props.selectedImageVersionId === version.id
                    return (
                      <button
                        type="button"
                        class={cn(
                          "flex h-12 shrink-0 items-center gap-2 rounded-md border px-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          selected()
                            ? "border-primary bg-primary/10 text-foreground"
                            : "border-border bg-card text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                        )}
                        onClick={() => props.onSelectImageVersion?.(version)}
                        aria-label={t(msg("Select image version {{n}}"), {
                          n: index() + 1,
                        })}
                        aria-pressed={selected() ? "true" : "false"}
                      >
                        <Show when={versionURL}>
                          {(url) => (
                            <img
                              src={url()}
                              alt=""
                              class="h-8 w-8 rounded object-cover"
                              loading="lazy"
                            />
                          )}
                        </Show>
                        <span class="whitespace-nowrap font-medium">
                          v{index() + 1}
                        </span>
                      </button>
                    )
                  }}
                </For>
              </div>
            </div>
          </Show>
          <div
            class={cn(
              "min-h-0 flex-1 overflow-auto",
              nativeBottomReachabilityClass()
            )}
          >
            <button
              type="button"
              class="mx-auto flex min-h-full w-full items-center justify-center bg-background p-0"
              onClick={() =>
                handleImageClick(openURL() || previewURL(), {
                  filename: previewTitle(props.artifact),
                  contentType: props.artifact.contentType,
                  artifact: { ...props.artifact, kg: activeKgID() },
                })
              }
              aria-label={t(msg("Open image viewer"))}
            >
              <img
                src={previewURL()}
                alt={previewTitle(props.artifact)}
                class="max-h-[calc(100dvh-8.5rem)] w-auto max-w-full rounded object-contain md:max-h-[calc(100dvh-12rem)]"
                loading="lazy"
              />
            </button>
          </div>
        </div>
      </Match>
      <Match
        when={
          displayKind() === "pdf" &&
          generatedPdfSource() &&
          props.readLoading &&
          props.viewMode === "edit"
        }
      >
        <div class="flex h-full min-h-[360px] items-center justify-center gap-3 text-sm text-muted-foreground">
          <Loader2 class="h-5 w-5 animate-spin" />
          <T>Loading PDF source</T>
        </div>
      </Match>
      <Match
        when={
          displayKind() === "pdf" &&
          generatedPdfSource() &&
          props.viewMode === "edit" &&
          props.canEdit
        }
      >
        <SourceCodeEditor
          label={t(msg("PDF HTML source"))}
          value={props.content}
          setValue={props.setContent}
          onSave={props.onSave}
        />
      </Match>
      <Match
        when={
          displayKind() === "pdf" &&
          (!!openURL() || (linkRefreshEnabled() && !!loadPdfFallback()))
        }
      >
        <div class="flex h-full min-h-0 flex-col bg-background">
          <div class="min-h-0 flex-1 overflow-hidden bg-background">
            <Show
              when={`${resolvedAgentId()}:${props.artifact.id}:${activeKgID() ?? ""}`}
              keyed
            >
              {(previewKey) => (
                <PdfPreview
                  sourceKey={previewKey}
                  url={openURL()}
                  filename={filename()}
                  loadFallback={loadPdfFallback()}
                  onDownload={
                    contentArtifact() ? () => void downloadFile() : undefined
                  }
                  downloading={downloading()}
                  preferDownloadRecovery={linkRefreshEnabled()}
                />
              )}
            </Show>
          </div>
        </div>
      </Match>
      <Match
        when={
          displayKind() === "audio" &&
          !props.readLoading &&
          !props.readError &&
          contentArtifact()
        }
      >
        {(source) => (
          <div class="flex w-full flex-col items-center">
            <ArtifactAudioPlayer
              agentId={source().agentId}
              artifactId={source().id}
              kg={activeKgID()}
              kgReady={activeKgID() !== undefined}
              filename={audioFilename()}
              contentType={
                props.attachment?.contentType || props.artifact.contentType
              }
              canDownload={canDownloadAudio()}
              onCanDownloadChange={props.onAudioCanDownloadChange}
              downloading={downloading()}
              onDownload={() => void downloadFile()}
            />
            <SpaceAudioIngestBar
              artifactId={source().id}
              kg={activeKgID()}
              title={props.artifact.title || audioFilename()}
              canManage={props.canManageSpaceIngest === true}
            />
          </div>
        )}
      </Match>
      <Match when={displayKind() === "audio" && props.readLoading}>
        <div class="flex h-full min-h-[360px] items-center justify-center gap-3 text-sm text-muted-foreground">
          <Loader2 class="h-5 w-5 animate-spin" />
          <T>Loading audio attachment</T>
        </div>
      </Match>
      <Match when={displayKind() === "audio" && props.readError}>
        <div class="flex h-full min-h-[360px] flex-col items-center justify-center gap-3 p-8 text-center">
          <AlertCircle class="h-8 w-8 text-destructive" />
          <div>
            <p class="text-sm font-medium">
              <T>Audio did not load</T>
            </p>
            <p class="mt-1 text-xs text-muted-foreground">
              <T>
                The file metadata is available, but Ditto could not fetch a
                playable audio URL.
              </T>
            </p>
          </div>
        </div>
      </Match>
      <Match
        when={
          openFileURL() && (displayKind() !== "audio" || canDownloadAudio())
        }
      >
        <div class="flex h-full min-h-[360px] flex-col items-center justify-center gap-4 p-8 text-center">
          {(() => {
            const PreviewIcon = getArtifactIcon(props.artifact)
            return <PreviewIcon class="h-12 w-12 text-primary" />
          })()}
          <div>
            <p class="text-sm font-medium">{props.artifact.title}</p>
            <p class="mt-1 text-xs text-muted-foreground">
              <Show
                when={props.artifact.metadata?.source === "hippius"}
                fallback={t(msg("{{kind}} stored from this agent."), {
                  kind: getArtifactKindLabel(props.artifact, props.attachment),
                })}
              >
                <T>Stored in your Hippius bucket.</T>
              </Show>
            </p>
          </div>
          <div class="flex flex-wrap items-center justify-center gap-2">
            <Show when={contentArtifact()}>
              <Button
                variant="outline"
                disabled={downloading()}
                onClick={() => void downloadFile()}
              >
                <Download class="h-4 w-4" />
                <T>Download</T>
              </Button>
            </Show>
            <Button
              variant="outline"
              onClick={() =>
                window.open(openFileURL(), "_blank", "noopener,noreferrer")
              }
            >
              <ExternalLink class="h-4 w-4" />
              <T>Open file</T>
            </Button>
          </div>
        </div>
      </Match>
      <Match when={true}>
        <div class="flex h-full min-h-[360px] flex-col items-center justify-center gap-3 p-8 text-center">
          <File class="h-10 w-10 text-muted-foreground/50" />
          <p class="text-sm font-medium">
            <T>No preview available</T>
          </p>
          <p class="max-w-sm text-xs text-muted-foreground">
            <T>
              Ditto saved this file, but the current response does not include
              inline content or a downloadable file URL.
            </T>
          </p>
        </div>
      </Match>
    </Switch>
  )
}

// --- Project Cards ---

function ProjectCardList(props: {
  projects: ProjectGroup[]
  loadProjectFiles: (project: ProjectGroup) => Promise<AgentArtifact[]>
  loadProjectEntrypoint: (
    project: ProjectGroup
  ) => Promise<AgentArtifact | null>
  namespaceByAgent?: boolean
  onSelectArtifact: (artifact: AgentArtifact) => void
  onDeleteProject?: (project: ProjectGroup) => void
  onRedeployProject?: (projectDir: string) => Promise<void>
  onUnpublishProject?: (projectDir: string, serviceUrl: string) => Promise<void>
  onOpenAppDomains?: (projectDir: string, name: string) => void
  projectActionsDisabled?: boolean
  // Keys of projects whose deletion is in flight (owned by the parent so the
  // state survives list re-renders); their cards show a "Deleting…" status.
  deletingProjects?: ReadonlySet<string>
}) {
  const t = useT()
  const activeKgID = useActiveGraphKgID()
  const projects = createMemo(() => props.projects)
  const isDeleting = (project: ProjectGroup) =>
    props.deletingProjects?.has(project.key) ?? false
  const [confirmDelete, setConfirmDelete] = createSignal<string | null>(null)
  const confirmDeleteProject = () =>
    projects().find((project) => project.key === confirmDelete()) ?? null
  const [redeploying, setRedeploying] = createSignal<string | null>(null)
  const [unpublishing, setUnpublishing] = createSignal<string | null>(null)
  const [downloading, setDownloading] = createSignal<string | null>(null)
  const [opening, setOpening] = createSignal<string | null>(null)
  const [detailsProject, setDetailsProject] = createSignal<ProjectGroup | null>(
    null
  )
  const projectDetailsData = (): ArtifactDetailsData | null => {
    const p = detailsProject()
    if (!p) return null
    const fields: ArtifactDetailsData["fields"] = [
      {
        label: t(msg("Type")),
        value:
          p.projectType === "code" ? t(msg("Code project")) : t(msg("App")),
      },
      { label: t(msg("Folder")), value: p.projectDir, mono: true },
      { label: t(msg("Files")), value: String(p.fileCount) },
    ]
    if (p.repos?.length)
      fields.push({ label: t(msg("Repos")), value: p.repos.join(", ") })
    if (p.serviceUrl)
      fields.push({
        label: t(msg("URL")),
        value: p.serviceUrl,
        mono: true,
        href: p.serviceUrl,
      })
    if (p.created)
      fields.push({
        label: t(msg("Created")),
        value: formatTimestamp(p.created),
      })
    return { kind: "project", title: p.name || p.projectDir, fields }
  }

  // Opening a project preview needs its entrypoint file artifact, which the
  // aggregated grid no longer has loaded — fetch the project's files on demand
  // and hand the matching entrypoint to the viewer. Code projects (and anything
  // without an entrypoint) fall back to the Docs folder view.
  const openProject = async (project: ProjectGroup) => {
    const openInDocs = () =>
      window.dispatchEvent(
        new CustomEvent("ditto:set-artifact-filter", {
          detail: { filter: "markdown", expandFolder: project.folderKey },
        })
      )
    if (project.projectType === "code") {
      openInDocs()
      return
    }
    setOpening(project.key)
    try {
      const entrypoint = await props.loadProjectEntrypoint(project)
      if (entrypoint) {
        props.onSelectArtifact(entrypoint)
      } else {
        openInDocs()
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Failed to open project"))
      )
    } finally {
      setOpening(null)
    }
  }

  const handleDownloadZip = async (project: ProjectGroup) => {
    setDownloading(project.key)
    try {
      const kgID = resolvedArtifactReadKG(activeKgID())
      const files = await props.loadProjectFiles(project)
      if (files.length === 0) {
        toast.error(t(msg("No files found for this project")))
        return
      }
      const result = await downloadProjectAsZip({
        projectName: project.name,
        projectDir: project.projectDir,
        artifacts: files,
        kg: kgID,
      })
      if (result.skipped > 0) {
        toast.warning(
          t(msg("Downloaded {{count}} files ({{skipped}} could not be read)"), {
            count: result.fileCount,
            skipped: result.skipped,
          })
        )
      } else {
        toast.success(
          t(msg("Downloaded {{count}} files as ZIP"), {
            count: result.fileCount,
          })
        )
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Failed to download project"))
      )
    } finally {
      setDownloading(null)
    }
  }

  return (
    <Show
      when={projects().length > 0}
      fallback={
        <div class="flex flex-col items-center justify-center gap-2 py-12 text-center">
          <FolderOpen class="h-8 w-8 text-muted-foreground/50" />
          <p class="text-sm text-muted-foreground">
            <T>No projects yet</T>
          </p>
          <p class="max-w-xs text-[12px] text-muted-foreground/70">
            <T>Projects created by the coding agent will appear here.</T>
          </p>
        </div>
      }
    >
      <div class="grid gap-3 sm:grid-cols-2">
        <For each={projects()}>
          {(project) => (
            <div
              class="group relative flex cursor-pointer flex-col gap-2 rounded-xl border border-border bg-muted/10 p-4 text-left transition-colors hover:border-primary/30 hover:bg-muted/30 aria-busy:opacity-60"
              role="button"
              tabindex={0}
              aria-busy={
                opening() === project.key || isDeleting(project)
                  ? "true"
                  : "false"
              }
              onClick={() => {
                if (isDeleting(project)) return
                void openProject(project)
              }}
            >
              <div class="flex flex-1 flex-col gap-2 text-left">
                <div class="flex items-center gap-2">
                  <FolderOpen class="h-4 w-4 shrink-0 text-primary" />
                  <span class="truncate text-sm font-semibold text-foreground">
                    {project.name}
                  </span>
                </div>
                <Show when={project.description}>
                  <p class="line-clamp-2 text-[12px] leading-relaxed text-muted-foreground">
                    {project.description}
                  </p>
                </Show>
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground/70">
                  <Show when={isDeleting(project)}>
                    <span
                      class="flex items-center gap-1 rounded bg-destructive/10 px-1.5 py-0.5 text-destructive"
                      role="status"
                    >
                      <Loader2 class="h-2.5 w-2.5 animate-spin" />
                      <T>Deleting…</T>
                    </span>
                  </Show>
                  <span>
                    <T>
                      <Var>{project.fileCount}</Var> files
                    </T>
                  </span>
                  <Show when={project.created}>
                    <span>{project.created}</span>
                  </Show>
                  <Show
                    when={project.serviceUrl}
                    fallback={
                      <Show when={project.projectType === "app"}>
                        <span class="flex items-center gap-1 rounded bg-orange-500/10 px-1.5 py-0.5 text-orange-400">
                          <T>Not deployed</T>
                        </span>
                      </Show>
                    }
                  >
                    <span class="flex items-center gap-1 rounded bg-green-500/10 px-1.5 py-0.5 text-green-400">
                      <Globe class="h-2.5 w-2.5" />
                      <T>Live</T>
                    </span>
                  </Show>
                  <Show
                    when={project.repos.length > 0}
                    fallback={
                      <span class="rounded bg-primary/10 px-1.5 py-0.5 text-primary">
                        {project.projectType === "app"
                          ? "app"
                          : project.entrypoint}
                      </span>
                    }
                  >
                    <Show when={project.projectType === "app"}>
                      <span class="rounded bg-primary/10 px-1.5 py-0.5 text-primary">
                        app
                      </span>
                    </Show>
                    <For each={project.repos}>
                      {(repo) => (
                        <a
                          href={`https://github.com/${repo}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          class="flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-muted-foreground hover:text-foreground transition-colors"
                          onClick={(e: MouseEvent) => e.stopPropagation()}
                        >
                          <Github class="h-2.5 w-2.5" />
                          {repo.split("/").pop()}
                        </a>
                      )}
                    </For>
                  </Show>
                </div>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger
                  as="button"
                  class="absolute right-2 top-2 z-10 flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground/40 transition-all hover:bg-muted hover:text-foreground"
                  onClick={(e: MouseEvent) => e.stopPropagation()}
                >
                  <Show
                    when={
                      redeploying() === project.projectDir ||
                      unpublishing() === project.projectDir ||
                      downloading() === project.key ||
                      isDeleting(project)
                    }
                    fallback={<MoreHorizontal class="h-3.5 w-3.5" />}
                  >
                    <Loader2 class="h-3.5 w-3.5 animate-spin text-primary" />
                  </Show>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  onClick={(e: MouseEvent) => e.stopPropagation()}
                >
                  <Show
                    when={project.projectType !== "code"}
                    fallback={
                      <>
                        <DropdownMenuItem
                          onSelect={() => {
                            window.dispatchEvent(
                              new CustomEvent("ditto:set-artifact-filter", {
                                detail: {
                                  filter: "markdown",
                                  expandFolder: project.folderKey,
                                },
                              })
                            )
                          }}
                        >
                          <FolderOpen class="h-4 w-4" />
                          <T>View files</T>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => setDetailsProject(snapshot(project))}
                        >
                          <Info class="h-4 w-4" />
                          <T>Details</T>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          disabled={downloading() !== null}
                          onSelect={() => {
                            void handleDownloadZip(project)
                          }}
                        >
                          <Download class="h-4 w-4" />
                          <T>Download ZIP</T>
                        </DropdownMenuItem>
                        <Show when={props.onDeleteProject}>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            disabled={isDeleting(project)}
                            onSelect={() => {
                              setConfirmDelete(project.key)
                            }}
                          >
                            <Trash2 class="h-4 w-4" />
                            <T>Delete project</T>
                          </DropdownMenuItem>
                        </Show>
                      </>
                    }
                  >
                    <DropdownMenuItem
                      onSelect={() => {
                        window.dispatchEvent(
                          new CustomEvent("ditto:set-artifact-filter", {
                            detail: {
                              filter: "markdown",
                              expandFolder: project.folderKey,
                            },
                          })
                        )
                      }}
                    >
                      <FolderOpen class="h-4 w-4" />
                      <T>View project files</T>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => setDetailsProject(snapshot(project))}
                    >
                      <Info class="h-4 w-4" />
                      <T>Details</T>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={downloading() !== null}
                      onSelect={() => {
                        void handleDownloadZip(project)
                      }}
                    >
                      <Download class="h-4 w-4" />
                      <T>Download ZIP</T>
                    </DropdownMenuItem>
                    <Show when={project.serviceUrl}>
                      <DropdownMenuItem
                        onSelect={() =>
                          void copyDeployedAppLink(project.serviceUrl, t)
                        }
                      >
                        <ExternalLink class="h-4 w-4" />
                        <T>Copy app URL</T>
                      </DropdownMenuItem>
                    </Show>
                    <Show when={props.onRedeployProject}>
                      <DropdownMenuItem
                        disabled={
                          props.projectActionsDisabled ||
                          redeploying() !== null ||
                          unpublishing() !== null
                        }
                        onSelect={async () => {
                          setRedeploying(project.projectDir)
                          try {
                            await props.onRedeployProject!(project.projectDir)
                          } finally {
                            setRedeploying(null)
                          }
                        }}
                      >
                        <Globe class="h-4 w-4" />
                        {project.serviceUrl ? (
                          <T>Publish changes</T>
                        ) : (
                          <T>Publish</T>
                        )}
                      </DropdownMenuItem>
                    </Show>
                    <Show when={props.onOpenAppDomains && project.serviceUrl}>
                      <DropdownMenuItem
                        disabled={
                          props.projectActionsDisabled ||
                          redeploying() !== null ||
                          unpublishing() !== null
                        }
                        onSelect={() =>
                          props.onOpenAppDomains?.(
                            project.projectDir,
                            project.name
                          )
                        }
                      >
                        <Globe class="h-4 w-4" />
                        <T>Custom domains</T>
                      </DropdownMenuItem>
                    </Show>
                    <Show when={props.onUnpublishProject && project.serviceUrl}>
                      <DropdownMenuItem
                        variant="destructive"
                        disabled={
                          props.projectActionsDisabled ||
                          redeploying() !== null ||
                          unpublishing() !== null
                        }
                        onSelect={async () => {
                          setUnpublishing(project.projectDir)
                          try {
                            await props.onUnpublishProject!(
                              project.projectDir,
                              project.serviceUrl
                            )
                          } finally {
                            setUnpublishing(null)
                          }
                        }}
                      >
                        <X class="h-4 w-4" />
                        <T>Take offline</T>
                      </DropdownMenuItem>
                    </Show>
                    <Show when={props.onDeleteProject}>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        variant="destructive"
                        disabled={isDeleting(project)}
                        onSelect={() => {
                          setConfirmDelete(project.key)
                        }}
                      >
                        <Trash2 class="h-4 w-4" />
                        <T>Delete project</T>
                      </DropdownMenuItem>
                    </Show>
                  </Show>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
        </For>
      </div>
      <Dialog
        open={confirmDelete() !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete(null)
        }}
      >
        <DialogContent class="max-w-sm">
          <DialogHeader>
            <DialogTitle>
              <T>Delete project</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                Are you sure you want to delete{" "}
                <strong>
                  <Var>{confirmDeleteProject()?.projectDir}</Var>
                </strong>{" "}
                and all its files? This cannot be undone.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter class="flex gap-2">
            <Button variant="outline" onClick={() => setConfirmDelete(null)}>
              <T>Cancel</T>
            </Button>
            <Button
              variant="destructive"
              disabled={(() => {
                const project = confirmDeleteProject()
                return project ? isDeleting(project) : false
              })()}
              onClick={() => {
                const project = confirmDeleteProject()
                if (project) {
                  props.onDeleteProject?.(project)
                }
                setConfirmDelete(null)
              }}
            >
              <T>Delete</T>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ArtifactDetailsDialog
        data={projectDetailsData()}
        onClose={() => setDetailsProject(null)}
      />
    </Show>
  )
}

export default ArtifactsModal
