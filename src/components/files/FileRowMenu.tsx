import { formatFileSize } from "@/components/files/fileSize"
import { canCopyFile, spaceFileLink } from "./spaceFileActions"
import SpaceFileDialog from "./SpaceFileDialog"
import GeneratedImageReportDialog from "./GeneratedImageReportDialog"
import { Download, Flag } from "lucide-solid"
import { createSignal, lazy, Loading, onCleanup, Show } from "solid-js"
import { isComposingKey } from "@/lib/isComposingKey"
import { toast } from "@/lib/toast"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { FLAG_ARTIFACT_LINK_REFRESH } from "@/api/features"
import { BrandIcon } from "@/components/shell/Brand"
import {
  type ArtifactDetailsData,
  ArtifactDetailsDialog,
} from "@/components/artifacts/ArtifactDetailsDialog"
import {
  artifactActionCapabilities,
  getArtifactKindLabel,
  isAudioArtifact,
  isGeneratedImageArtifact,
  isHtmlWrappedArtifact,
} from "@/lib/artifactTypes"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useArtifactFileDownload } from "@/hooks/useArtifactFileDownload"
import { useCachedFeature } from "@/hooks/useFeatures"
import { formatTimestamp } from "@/lib/time"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  artifactFileDownloadName,
  isExpiredStorageDownloadError,
  saveRemoteFile,
} from "@/lib/artifactFileDownload"
import {
  isRefreshableStorageURL,
  refreshStorageURL,
} from "@/api/storageRefresh"
import { track } from "@/lib/analytics"
import { msg, useT } from "@/i18n"

/**
 * Per-file overflow menu, matching the affordance production carries on its
 * file rows. Lives as a sibling of the row button rather than inside it, so
 * the row stays a single tab stop and the menu gets its own.
 *
 * Space, path and name changes and deletion each open their own dialog, loaded
 * when asked for.
 */
/**
 * Same descriptor prod builds, so the V2 dialog shows the identical fields
 * rather than a second, divergent idea of what a file's details are.
 *
 * `agentId`/`artifactId` are what let the dialog load this file's
 * knowledge-graph subjects; omitting them silently dropped the Subjects
 * section from V2 while prod kept showing it.
 */
export function artifactDetails(artifact: AgentArtifact): ArtifactDetailsData {
  const fields: ArtifactDetailsData["fields"] = [
    { label: "Type", value: getArtifactKindLabel(artifact) || "File" },
    { label: "Path", value: artifact.path, mono: true },
  ]
  if (artifact.totalLines)
    fields.push({ label: "Lines", value: String(artifact.totalLines) })
  if (artifact.sizeBytes)
    fields.push({ label: "Size", value: formatFileSize(artifact.sizeBytes) })
  if (artifact.updatedAt)
    fields.push({
      label: "Updated",
      value: formatTimestamp(artifact.updatedAt),
    })
  if (artifact.createdAt)
    fields.push({
      label: "Created",
      value: formatTimestamp(artifact.createdAt),
    })
  return {
    kind: "file",
    title: artifact.title || artifact.path,
    fields,
    agentId: artifact.agentId,
    artifactId: artifact.id,
  }
}

const SpaceRecovery = lazy(() => import("./SpaceRecovery"))
const FileRenameDialog = lazy(() =>
  import("./FileRowDialogs").then((module) => ({
    default: module.FileRenameDialog,
  }))
)
const FileRowDeleteDialog = lazy(() =>
  import("./FileRowDialogs").then((module) => ({
    default: module.FileRowDeleteDialog,
  }))
)

export default function FileRowMenu(props: {
  artifact: AgentArtifact
  onOpen: () => void
  /** Folders "Move to folder…" offers. */
  folders?: () => readonly string[]
  /** When given, the menu also offers Favorites (the Library's star). */
  favorite?: boolean
  onToggleFavorite?: () => void
}) {
  const t = useT()
  const activeGraph = useActiveGraphState()
  const linkRefreshEnabled = useCachedFeature(FLAG_ARTIFACT_LINK_REFRESH)
  const fileDownload = useArtifactFileDownload({ entry: "file_row_menu" })
  const [details, setDetails] = createSignal<ArtifactDetailsData | null>(null)

  const [historyId, setHistoryId] = createSignal("")
  const [action, setAction] = createSignal<"move" | "copy" | null>(null)
  const [reporting, setReporting] = createSignal(false)
  const [managing, setManaging] = createSignal<"rename" | "delete" | null>(null)
  let trigger: HTMLElement | undefined
  const openDetails = (): void => {
    setDetails(artifactDetails(props.artifact))
    track("files", { action: "details" })
  }

  const isAudio = (): boolean => isAudioArtifact(props.artifact)
  // The files of a Ditto Code project belong together, so only the ones the
  // file view can edit are renamed or deleted one by one.
  const canManage = (): boolean =>
    activeGraph().ready &&
    activeGraph().canWrite &&
    (props.artifact.kgId ?? "") === activeGraph().kgID &&
    props.artifact.revision > 0 &&
    (props.artifact.editable || !props.artifact.metadata?.projectDir)
  // Only an admin can move a Space's recording to its Trash.
  const canDelete = (): boolean =>
    canManage() &&
    (!isAudio() || !activeGraph().kgID || activeGraph().canAdminister === true)
  const canDownloadAudio = (): boolean =>
    isAudio() && activeGraph().canAdminister === true
  // A stored file downloads the way it does inside the open file: its bytes,
  // saved under its current name. Opening the storage link instead shows the
  // file in a tab, under the name it was uploaded with.
  const useAuthenticatedDownload = (): boolean =>
    !isAudio() &&
    (Boolean(props.artifact.storageKey) ||
      (linkRefreshEnabled() &&
        (artifactActionCapabilities(props.artifact).canDownloadFile ||
          isHtmlWrappedArtifact(props.artifact, props.artifact.content ?? ""))))
  const downloadURL = (): string =>
    isAudio() ? "" : props.artifact.downloadURL || props.artifact.fileURL || ""
  const canDownload = (): boolean =>
    canDownloadAudio() || useAuthenticatedDownload() || Boolean(downloadURL())

  const handleDownload = (): void => {
    if (canDownloadAudio() || useAuthenticatedDownload()) {
      void fileDownload.download(props.artifact)
      return
    }
    const url = downloadURL()
    if (!url) return
    track("files", { action: "download" })
    if (linkRefreshEnabled() && isRefreshableStorageURL(url)) {
      if (savingLegacy()) return
      void saveWithLinkRefresh(url)
      return
    }
    window.open(url, "_blank", "noopener,noreferrer")
  }

  // Legacy rows with no storage key still carry a presigned URL. Save it, and
  // retry once with a refreshed URL when the signature has expired.
  const [savingLegacy, setSavingLegacy] = createSignal(false)
  const saveWithLinkRefresh = async (url: string): Promise<void> => {
    const filename = artifactFileDownloadName(props.artifact) || "file"
    setSavingLegacy(true)
    try {
      try {
        await saveRemoteFile(url, filename)
      } catch (primaryError) {
        if (!isExpiredStorageDownloadError(primaryError)) {
          // Not an expiry (for example a storage host without CORS for the
          // app origin): keep the pre-flag behavior of opening the link.
          window.open(url, "_blank", "noopener,noreferrer")
          return
        }
        const refreshed = await refreshStorageURL(url)
        await saveRemoteFile(refreshed.url, filename)
      }
    } catch (error) {
      console.error("Failed to download file:", error)
      toast.error(t(msg("Failed to download file")))
    } finally {
      setSavingLegacy(false)
    }
  }

  const copyPath = async (): Promise<void> => {
    const path = props.artifact.path || props.artifact.title || ""
    if (!path) return
    const copied = await copyTextToClipboard(path)
    toast[copied ? "success" : "error"](
      copied ? "Path copied" : "Could not copy the path"
    )
    if (copied) track("files", { action: "copy_path" })
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          ref={(element: HTMLElement) => {
            trigger = element
            // Cancel returns focus before keyup. Intercept repeats before Kobalte.
            const stopRepeat = (event: KeyboardEvent) => {
              if ((event.key !== "Enter" && event.key !== " ") || !event.repeat)
                return
              if (!isComposingKey(event)) event.preventDefault()
              event.stopPropagation()
            }
            element.addEventListener("keydown", stopRepeat, true)
            onCleanup(() =>
              element.removeEventListener("keydown", stopRepeat, true)
            )
          }}
          class="file-row-menu"
          aria-label={t(msg("File actions for {{name}}"), {
            name: props.artifact.title || props.artifact.path,
          })}
          onClick={(event: MouseEvent) => event.stopPropagation()}
        >
          <BrandIcon name="more" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="portal-scope">
          <DropdownMenuItem onSelect={props.onOpen}>
            <BrandIcon name="doc" />
            <span>Open</span>
          </DropdownMenuItem>
          <Show when={props.onToggleFavorite}>
            {(toggle) => (
              <DropdownMenuItem onSelect={() => toggle()()}>
                <BrandIcon name="bookmark" />
                <span>
                  {props.favorite
                    ? t(msg("Remove from favorites"))
                    : t(msg("Add to favorites"))}
                </span>
              </DropdownMenuItem>
            )}
          </Show>
          <Show
            when={
              activeGraph().ready &&
              (props.artifact.kgId ?? "") === activeGraph().kgID
            }
          >
            <DropdownMenuItem
              onSelect={async () => {
                const graph = activeGraph()
                if (
                  graph.kgID &&
                  (!graph.alias?.trim() || graph.alias === "main")
                ) {
                  toast.error(t(msg("Could not copy the link")))
                  return
                }
                const link = spaceFileLink(graph.alias, props.artifact)
                if (await copyTextToClipboard(link))
                  toast.success(
                    t(msg("Link copied. Existing access is required."))
                  )
                else toast.error(t(msg("Could not copy the link")))
              }}
            >
              <BrandIcon name="copy" />
              <span>{t(msg("Copy file link"))}</span>
            </DropdownMenuItem>
            <Show when={canCopyFile(props.artifact)}>
              <DropdownMenuItem onSelect={() => setAction("copy")}>
                <BrandIcon name="copy" />
                <span>{t(msg("Make a copy…"))}</span>
              </DropdownMenuItem>
            </Show>
            <Show
              when={
                activeGraph().canWrite &&
                props.artifact.revision > 0 &&
                !props.artifact.metadata?.projectDir
              }
            >
              <DropdownMenuItem onSelect={() => setAction("move")}>
                <BrandIcon name="folder" />
                <span>{t(msg("Move to folder…"))}</span>
              </DropdownMenuItem>
            </Show>
          </Show>
          <Show when={canManage()}>
            <DropdownMenuItem onSelect={() => setManaging("rename")}>
              <BrandIcon name="edit" />
              <span>{t(msg("Rename"))}</span>
            </DropdownMenuItem>
          </Show>
          <Show
            when={
              activeGraph().ready &&
              activeGraph().canWrite &&
              activeGraph().kgID &&
              props.artifact.kgId === activeGraph().kgID &&
              props.artifact.revision > 0
            }
          >
            <DropdownMenuItem onSelect={() => setHistoryId(props.artifact.id)}>
              <BrandIcon name="clock" />
              <span>{t(msg("Version history"))}</span>
            </DropdownMenuItem>
          </Show>
          <DropdownMenuItem onSelect={openDetails}>
            <BrandIcon name="info" />
            <span>Details</span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void copyPath()}>
            <BrandIcon name="copy" />
            <span>Copy path</span>
          </DropdownMenuItem>
          <Show when={isGeneratedImageArtifact(props.artifact)}>
            <DropdownMenuItem onSelect={() => setReporting(true)}>
              <Flag class="size-5" aria-hidden="true" />
              <span>{t(msg("Report image"))}</span>
            </DropdownMenuItem>
          </Show>
          <Show when={canDownload()}>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={
                fileDownload.downloading(props.artifact.id) || savingLegacy()
              }
              onSelect={handleDownload}
            >
              <Download class="size-5" aria-hidden="true" />
              <span>Download</span>
            </DropdownMenuItem>
          </Show>
          <Show when={canDelete()}>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => setManaging("delete")}
            >
              <BrandIcon name="trash" />
              <span>{t(msg("Delete"))}</span>
            </DropdownMenuItem>
          </Show>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* Sibling of the menu, not a child: selecting an item closes the
          dropdown, and a dialog mounted inside it unmounts with it. */}
      <Show
        when={
          historyId() &&
          historyId() === props.artifact.id &&
          activeGraph().ready &&
          activeGraph().canWrite &&
          props.artifact.kgId === activeGraph().kgID
        }
      >
        <Loading>
          <SpaceRecovery
            file={props.artifact}
            onClose={() => setHistoryId("")}
          />
        </Loading>
      </Show>
      <Show when={action()} keyed>
        {(mode) => (
          <SpaceFileDialog
            file={props.artifact}
            action={mode}
            folders={props.folders?.()}
            trigger={() => trigger}
            onClose={() => setAction(null)}
          />
        )}
      </Show>
      <Show when={managing() === "rename"}>
        <Loading>
          <FileRenameDialog
            file={props.artifact}
            trigger={() => trigger}
            onClose={() => setManaging(null)}
          />
        </Loading>
      </Show>
      <Show when={managing() === "delete"}>
        <Loading>
          <FileRowDeleteDialog
            file={props.artifact}
            trigger={() => trigger}
            onClose={() => setManaging(null)}
          />
        </Loading>
      </Show>
      <Show when={reporting()}>
        <GeneratedImageReportDialog
          image={{
            ...props.artifact,
            // "" means Personal Main, so an unresolved graph must stay unknown.
            kg: activeGraph().ready ? activeGraph().kgID : undefined,
          }}
          onClose={() => setReporting(false)}
          returnFocus={() => trigger}
        />
      </Show>
      <ArtifactDetailsDialog
        data={details()}
        onClose={() => setDetails(null)}
      />
    </>
  )
}
