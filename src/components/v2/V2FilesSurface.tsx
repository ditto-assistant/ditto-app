import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  on,
  Show,
  Suspense,
  Switch,
} from "solid-js"
import type {
  AgentArtifact,
  AgentArtifactAttachment,
} from "@/api/agentArtifacts"
import type { ShareVisibility } from "@/api/artifactShares"
import { friendDisplayName, friendshipCounterpart } from "@/api/friends"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { V2Icon, type V2IconName } from "@/components/v2/V2Brand"
import {
  V2FileCategoryTabs,
  v2FileKind,
} from "@/components/v2/V2FileDirectoryControls"
import V2FileDirectoryList from "@/components/v2/V2FileDirectoryList"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import V2ProfileMenu from "@/components/v2/V2ProfileMenu"
import V2WorkspaceStrip from "@/components/v2/V2WorkspaceStrip"
import {
  useAgentArtifactRead,
  useAgentArtifactShare,
  useGrantShareAccess,
  usePublishAgentArtifactShare,
  useRevokeShareAccess,
  useShareAccessList,
  useUnpublishAgentArtifactShare,
  useUpdateAgentArtifactContent,
} from "@/hooks/useAgentArtifacts"
import { useFriends } from "@/hooks/useFriends"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useWorkspaceDirectory } from "@/hooks/useWorkspaceDirectory"
import { artifactDisplayKind, isImageArtifact } from "@/lib/artifactTypes"
import { parseCsv } from "@/lib/csvUtils"
import type { V2FileCategory } from "@/components/v2/v2FilesState"

export default function V2FilesSurface() {
  const isDesktop = useMediaQuery("(min-width: 960px)")
  const directory = useV2FilesDirectory()
  const surfaces = useSurfaceCoordinator()
  const workspaces = useWorkspaceDirectory()

  return (
    <section
      class="v2-depth-surface v2-files-surface"
      data-main-surface="files"
    >
      <Switch>
        <Match when={directory.view() === "list"}>
          <Show
            when={!isDesktop()}
            fallback={
              <V2FilesDesktopLanding
                activeCategory={directory.category()}
                category={directory.categoryLabel()}
                itemCount={
                  directory.category() === "projects"
                    ? directory.projects().length
                    : directory.artifacts().length
                }
                pending={directory.categoryPending()}
                memoriesPending={workspaces.isPending()}
                memoryGraphCount={workspaces.workspaces().length}
                storageStatus={directory.storageDetail()}
                onCreate={directory.showCreate}
                onUpload={directory.openUploadPicker}
                onSelectCategory={directory.selectCategory}
                onOpenMemories={() => surfaces.openMemories("subjects")}
                previewURL={storageFolderPreviewURL(directory.artifacts())}
              />
            }
          >
            <header class="v2-depth-header">
              <V2ProfileMenu class="v2-file-avatar" label="Open profile menu" />
              <button
                type="button"
                class="v2-icon-action"
                onClick={directory.showCreate}
                aria-label="Add file"
              >
                <V2Icon name="doc-plus" size={24} />
              </button>
            </header>

            <div class="v2-depth-scroll">
              <label class="v2-search-field">
                <V2Icon name="search" />
                <input
                  type="search"
                  value={directory.query()}
                  onInput={(event) =>
                    directory.setQuery(event.currentTarget.value)
                  }
                  placeholder="Search files"
                  aria-label="Search files"
                />
              </label>

              <Suspense
                fallback={
                  <div class="v2-workspace-skeleton" aria-hidden="true" />
                }
              >
                <V2WorkspaceStrip />
              </Suspense>

              <div class="v2-storage-navigation">
                <V2FileCategoryTabs />
              </div>

              <V2StorageFolders
                activeCategory={directory.category()}
                itemCount={
                  directory.category() === "projects"
                    ? directory.projects().length
                    : directory.artifacts().length
                }
                pending={directory.categoryPending()}
                memoriesPending={workspaces.isPending()}
                memoryGraphCount={workspaces.workspaces().length}
                previewURL={storageFolderPreviewURL(directory.artifacts())}
                onSelect={directory.selectCategory}
                onOpenMemories={() => surfaces.openMemories("subjects")}
              />

              <section
                class="v2-storage-files-tray"
                aria-labelledby="v2-storage-file-heading"
              >
                <header class="v2-storage-file-heading">
                  <div>
                    <h2 id="v2-storage-file-heading">
                      {directory.categoryLabel()}
                    </h2>
                    <small>
                      {directory.categoryPending()
                        ? "Loading"
                        : `${
                            directory.category() === "projects"
                              ? directory.projects().length
                              : directory.artifacts().length
                          } ${
                            directory.category() === "projects" &&
                            directory.projects().length === 1
                              ? "project"
                              : directory.category() === "projects"
                                ? "projects"
                                : directory.artifacts().length === 1
                                  ? "file"
                                  : "files"
                          }`}
                    </small>
                  </div>
                  <span>{directory.sourceFilterLabel() || "All files"}</span>
                </header>
                <V2FileDirectoryList variant="main" />
              </section>
            </div>
          </Show>
        </Match>

        <Match when={directory.view() === "create"}>
          <V2FileCreate
            busy={directory.createPending()}
            onBack={directory.showList}
            onCreate={() => void directory.createDocument()}
            onUpload={directory.openUploadPicker}
          />
        </Match>

        <Match
          when={directory.view() === "editor" && directory.selectedArtifact()}
        >
          {(artifact) => (
            <V2FileEditor artifact={artifact()} onBack={directory.showList} />
          )}
        </Match>
      </Switch>
    </section>
  )
}

function V2FilesDesktopLanding(props: {
  activeCategory: V2FileCategory
  category: string
  itemCount: number
  pending: boolean
  memoriesPending: boolean
  memoryGraphCount: number
  storageStatus: string
  onCreate: () => void
  onUpload: () => void
  onSelectCategory: (category: V2FileCategory) => void
  onOpenMemories: () => void
  previewURL: string
}) {
  return (
    <div class="v2-storage-overview" aria-label="Files workspace">
      <header class="v2-storage-overview-header">
        <div>
          <p>Files</p>
          <h1>Files and folders</h1>
          <span>
            Keep projects, documents, images, and audio close to the work they
            belong to.
          </span>
        </div>
        <div class="v2-storage-overview-actions">
          <button type="button" onClick={props.onCreate}>
            <V2Icon name="doc-plus" />
            <span>Create</span>
          </button>
          <button type="button" onClick={props.onUpload}>
            <V2Icon name="send" />
            <span>Upload</span>
          </button>
        </div>
      </header>

      <V2StorageFolders
        activeCategory={props.activeCategory}
        itemCount={props.itemCount}
        pending={props.pending}
        memoriesPending={props.memoriesPending}
        memoryGraphCount={props.memoryGraphCount}
        previewURL={props.previewURL}
        onSelect={props.onSelectCategory}
        onOpenMemories={props.onOpenMemories}
      />

      <footer class="v2-storage-overview-status">
        <div class="v2-storage-overview-selection">
          <span aria-hidden="true">
            <V2Icon
              name={
                props.activeCategory === "projects"
                  ? "folder"
                  : props.activeCategory === "images"
                    ? "image"
                    : props.activeCategory === "audio"
                      ? "mic"
                      : "doc"
              }
            />
          </span>
          <span>
            <strong>{props.category}</strong>
            <small>
              {props.pending
                ? "Loading files"
                : `${props.itemCount} ${props.itemCount === 1 ? "item" : "items"}`}
            </small>
          </span>
        </div>
        <div class="v2-storage-overview-connection">
          <span aria-hidden="true" />
          <span>
            <strong>{props.storageStatus}</strong>
            <small>DittoStorage connection</small>
          </span>
        </div>
        <p>Choose a folder to browse its files.</p>
      </footer>
    </div>
  )
}

type V2StorageFolderId = V2FileCategory | "memories"

const V2_STORAGE_FOLDERS: ReadonlyArray<{
  id: V2StorageFolderId
  label: string
  detail: string
  icon: V2IconName
  artIcon?: V2IconName
}> = [
  {
    id: "memories",
    label: "Memories",
    detail: "Knowledge graphs",
    icon: "folder",
    artIcon: "graph",
  },
  {
    id: "images",
    label: "Images",
    detail: "Photos and artwork",
    icon: "image",
  },
  {
    id: "projects",
    label: "Projects",
    detail: "Apps and sites",
    icon: "folder",
  },
  { id: "docs", label: "Docs", detail: "Notes and documents", icon: "doc" },
  { id: "audio", label: "Audio", detail: "Recordings and clips", icon: "mic" },
]

function storageFolderPreviewURL(artifacts: AgentArtifact[]): string {
  const image = artifacts.find(
    (artifact) =>
      isImageArtifact(artifact) &&
      Boolean(artifact.previewURL || artifact.fileURL || artifact.downloadURL)
  )
  return image
    ? safeBrowserURL(image.previewURL || image.fileURL || image.downloadURL)
    : ""
}

function V2StorageFolders(props: {
  activeCategory: V2FileCategory
  itemCount: number
  pending: boolean
  memoriesPending: boolean
  memoryGraphCount: number
  previewURL: string
  onSelect: (category: V2FileCategory) => void
  onOpenMemories: () => void
}) {
  return (
    <section class="v2-storage-folders" aria-labelledby="v2-storage-folders">
      <header>
        <h2 id="v2-storage-folders">Folders</h2>
        <small>
          <span class="v2-storage-folders-mobile-hint">Swipe to browse</span>
          <span class="v2-storage-folders-desktop-hint">
            Choose a collection
          </span>
        </small>
      </header>
      <div class="v2-storage-folder-rail">
        <For each={V2_STORAGE_FOLDERS}>
          {(folder) => {
            const active = () =>
              folder.id !== "memories" && props.activeCategory === folder.id
            const detail = () =>
              folder.id === "memories"
                ? props.memoriesPending
                  ? "Loading graphs"
                  : `${props.memoryGraphCount} ${
                      props.memoryGraphCount === 1 ? "graph" : "graphs"
                    }`
                : active()
                  ? props.pending
                    ? "Loading items"
                    : `${props.itemCount} ${props.itemCount === 1 ? "item" : "items"}`
                  : folder.detail

            return (
              <button
                type="button"
                class={`v2-storage-folder is-${folder.id}`}
                classList={{ "is-selected": active() }}
                aria-label={`Open ${folder.label} folder`}
                aria-pressed={active()}
                onClick={() =>
                  folder.id === "memories"
                    ? props.onOpenMemories()
                    : props.onSelect(folder.id)
                }
              >
                <span class="v2-storage-folder-portrait" aria-hidden="true">
                  <Show when={folder.id === "images" && props.previewURL}>
                    <img src={props.previewURL} alt="" />
                  </Show>
                  <span class="v2-storage-folder-art">
                    <V2Icon name={folder.artIcon ?? folder.icon} />
                  </span>
                </span>
                <span class="v2-storage-folder-label">
                  <V2Icon name={folder.icon} />
                  <span>
                    <strong>{folder.label}</strong>
                    <small>{detail()}</small>
                  </span>
                </span>
              </button>
            )
          }}
        </For>
      </div>
    </section>
  )
}

function V2FileCreate(props: {
  busy: boolean
  onBack: () => void
  onCreate: () => void
  onUpload: () => void
}) {
  return (
    <>
      <header class="v2-depth-header">
        <button
          type="button"
          class="v2-header-back"
          aria-label="Back to files"
          onClick={props.onBack}
        >
          <V2Icon name="back" />
          <span class="v2-header-back-label">Files</span>
        </button>
      </header>
      <div class="v2-depth-scroll">
        <div class="v2-file-actions">
          <button type="button" disabled={props.busy} onClick={props.onCreate}>
            <span>
              <V2Icon name="doc" />
            </span>
            <span class="v2-person-copy">
              <strong>New document</strong>
              <small>Start with a blank editable page</small>
            </span>
          </button>
          <button type="button" disabled={props.busy} onClick={props.onUpload}>
            <span>
              <V2Icon name="send" />
            </span>
            <span class="v2-person-copy">
              <strong>Upload from device</strong>
              <small>Documents, images, audio, or video</small>
            </span>
          </button>
          <button type="button" disabled>
            <span>
              <V2Icon name="camera" />
            </span>
            <span class="v2-person-copy">
              <strong>Scan document</strong>
              <small>Unavailable in this local web build</small>
            </span>
          </button>
          <button type="button" disabled>
            <span>
              <V2Icon name="folder" />
            </span>
            <span class="v2-person-copy">
              <strong>Import from connection</strong>
              <small>Unavailable until a provider is connected</small>
            </span>
          </button>
        </div>
      </div>
    </>
  )
}

function V2FileEditor(props: { artifact: AgentArtifact; onBack: () => void }) {
  const [draft, setDraft] = createSignal(props.artifact.content || "")
  const [viewMode, setViewMode] = createSignal<"preview" | "source">("preview")
  const [shareOpen, setShareOpen] = createSignal(false)
  const readQuery = useAgentArtifactRead(
    () => props.artifact.agentId,
    () => props.artifact.id,
    () => true
  )
  const updateArtifact = useUpdateAgentArtifactContent()
  const detail = createMemo(() =>
    readQuery.isPending || readQuery.isLoading ? undefined : readQuery.data
  )
  const artifact = createMemo(() => detail()?.artifact ?? props.artifact)
  const attachment = createMemo<AgentArtifactAttachment | undefined>(
    () => detail()?.attachment
  )
  const displayKind = createMemo(() => {
    const detected = artifactDisplayKind(artifact(), {
      content: draft(),
      attachment: attachment(),
    })
    if (
      detected === "unknown" &&
      ["md", "markdown"].includes(artifact().fileType.toLowerCase())
    ) {
      return "markdown"
    }
    return detected
  })
  const isPlainText = createMemo(
    () =>
      displayKind() === "unknown" &&
      (artifact().contentType.startsWith("text/") ||
        ["css", "js", "json", "jsonl", "ts", "txt"].includes(
          artifact().fileType.toLowerCase()
        ))
  )
  const canShowSource = createMemo(
    () => ["html", "markdown", "csv"].includes(displayKind()) || isPlainText()
  )

  createEffect(() => {
    const content = detail()?.content
    if (content !== undefined) setDraft(content)
  })
  createEffect(
    on(
      () => props.artifact.id,
      () => setViewMode("preview")
    )
  )

  const save = (): void => {
    const current = detail()
    if (!current) return
    updateArtifact.mutate({
      agentId: artifact().agentId,
      artifactId: artifact().id,
      content: draft(),
      baseRevision: current.revision,
    })
  }

  return (
    <>
      <header class="v2-depth-header v2-editor-header">
        <button
          type="button"
          class="v2-header-back"
          aria-label="Back to files"
          onClick={props.onBack}
        >
          <V2Icon name="back" />
          <span class="v2-header-back-label">Files</span>
        </button>
        <button
          type="button"
          class="v2-text-action"
          onClick={() => setShareOpen(true)}
        >
          Share
        </button>
      </header>

      <Show when={canShowSource()}>
        <div class="v2-editor-tools" aria-label="File view">
          <button
            type="button"
            classList={{ "is-active": viewMode() === "preview" }}
            aria-pressed={viewMode() === "preview"}
            onClick={() => setViewMode("preview")}
          >
            Preview
          </button>
          <button
            type="button"
            classList={{ "is-active": viewMode() === "source" }}
            aria-pressed={viewMode() === "source"}
            onClick={() => setViewMode("source")}
          >
            Source
          </button>
        </div>
      </Show>

      <div class="v2-editor-canvas">
        <Switch>
          <Match when={readQuery.isPending || readQuery.isLoading}>
            <div class="v2-directory-state" role="status">
              Opening file…
            </div>
          </Match>
          <Match when={readQuery.isError}>
            <div class="v2-directory-state is-error">
              This file could not be opened.
            </div>
          </Match>
          <Match when={viewMode() === "source" && canShowSource()}>
            <textarea
              value={draft()}
              onInput={(event) => setDraft(event.currentTarget.value)}
              readOnly={!artifact().editable}
              aria-label={`Edit ${artifact().title || "file"}`}
            />
          </Match>
          <Match when={viewMode() === "preview" || !canShowSource()}>
            <V2ArtifactPreview
              artifact={artifact()}
              attachment={attachment()}
              content={draft()}
              displayKind={displayKind()}
              plainText={isPlainText()}
            />
          </Match>
        </Switch>
      </div>

      <footer class="v2-editor-footer">
        <span>
          {updateArtifact.isPending
            ? "Saving…"
            : viewMode() === "source"
              ? artifact().editable
                ? "Editable source"
                : "Read-only source"
              : `${displayKind().toUpperCase()} preview`}
        </span>
        <Show
          when={
            artifact().editable && canShowSource() && viewMode() === "source"
          }
        >
          <button
            type="button"
            disabled={updateArtifact.isPending}
            onClick={save}
          >
            Save
          </button>
        </Show>
      </footer>

      <Show when={shareOpen()}>
        <V2FileShare
          artifact={artifact()}
          onClose={() => setShareOpen(false)}
        />
      </Show>
    </>
  )
}

function extractHtmlDocument(content: string): string {
  const match = /^```html?\s*\r?\n([\s\S]*?)\r?\n?```$/i.exec(content.trim())
  return match?.[1] ?? content
}

function safeBrowserURL(value: string | undefined): string {
  if (!value) return ""
  try {
    const url = new URL(value, window.location.href)
    return ["http:", "https:", "blob:"].includes(url.protocol) ? url.href : ""
  } catch {
    return ""
  }
}

function artifactOpenURL(
  artifact: AgentArtifact,
  attachment?: AgentArtifactAttachment
): string {
  return safeBrowserURL(
    artifact.previewURL ||
      attachment?.previewURL ||
      artifact.fileURL ||
      attachment?.fileURL ||
      artifact.downloadURL ||
      attachment?.url
  )
}

function V2ArtifactPreview(props: {
  artifact: AgentArtifact
  attachment?: AgentArtifactAttachment
  content: string
  displayKind: ReturnType<typeof artifactDisplayKind> | "markdown"
  plainText: boolean
}) {
  const openURL = () => artifactOpenURL(props.artifact, props.attachment)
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
        <div class="v2-binary-file">
          <span class="v2-file-kind">{v2FileKind(props.artifact)}</span>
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
      <Match when={props.displayKind === "html" && !!storedHtml()}>
        <iframe
          class="v2-html-preview"
          title={props.artifact.title || "HTML preview"}
          sandbox="allow-forms allow-modals allow-popups allow-scripts"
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
          <iframe
            class="v2-html-preview"
            title={props.artifact.title || "HTML preview"}
            sandbox="allow-forms allow-modals allow-popups allow-same-origin allow-scripts"
            src={url()}
          />
        )}
      </Match>
      <Match when={props.displayKind === "markdown"}>
        <article class="v2-document-preview">
          <MarkdownRenderer>{props.content}</MarkdownRenderer>
        </article>
      </Match>
      <Match when={props.displayKind === "csv"}>
        <div class="v2-csv-preview">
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
        <div class="v2-media-preview">
          <img src={openURL()} alt={props.artifact.title || "File preview"} />
        </div>
      </Match>
      <Match when={props.displayKind === "audio" && !!openURL()}>
        <div class="v2-audio-preview">
          <V2Icon name="audio" />
          <strong>
            {props.artifact.title || props.artifact.originalFilename}
          </strong>
          <audio controls preload="metadata" src={openURL()} />
        </div>
      </Match>
      <Match when={props.displayKind === "pdf" && !!openURL()}>
        <iframe
          class="v2-document-frame"
          title={props.artifact.title || "PDF preview"}
          src={openURL()}
        />
      </Match>
      <Match when={props.plainText}>
        <pre class="v2-plain-text-preview">{props.content}</pre>
      </Match>
    </Switch>
  )
}

function V2FileShare(props: { artifact: AgentArtifact; onClose: () => void }) {
  const [specificOpen, setSpecificOpen] = createSignal(false)
  const [specificShareId, setSpecificShareId] = createSignal("")
  const shareQuery = useAgentArtifactShare(
    () => props.artifact.agentId,
    () => props.artifact.id
  )
  const publish = usePublishAgentArtifactShare()
  const unpublish = useUnpublishAgentArtifactShare()
  const share = createMemo(() =>
    shareQuery.isPending || shareQuery.isLoading ? undefined : shareQuery.data
  )
  const currentVisibility = createMemo(() =>
    !share()?.published ? "private" : share()?.visibility || "public"
  )

  const setVisibility = async (
    visibility: "private" | ShareVisibility
  ): Promise<void> => {
    const input = {
      agentId: props.artifact.agentId,
      artifactId: props.artifact.id,
    }
    if (visibility === "private") {
      if (share()?.published) unpublish.mutate(input)
      return
    }
    if (visibility === "shared") {
      const result = await publish.mutateAsync({ ...input, visibility })
      if (result.shareId) {
        setSpecificShareId(result.shareId)
        setSpecificOpen(true)
      }
      return
    }
    publish.mutate({ ...input, visibility })
  }

  return (
    <Show
      when={!specificOpen()}
      fallback={
        <V2SpecificFriendsShare
          shareId={specificShareId() || share()?.shareId || ""}
          onBack={() => setSpecificOpen(false)}
          onClose={props.onClose}
        />
      }
    >
      <div
        class="v2-sheet-overlay"
        role="dialog"
        aria-modal="true"
        aria-label="Share file"
      >
        <button
          type="button"
          class="v2-sheet-scrim"
          onClick={props.onClose}
          aria-label="Close share settings"
        />
        <section class="v2-share-sheet">
          <header>
            <strong>Share</strong>
            <button type="button" onClick={props.onClose}>
              Done
            </button>
          </header>
          <p>General access</p>
          <div class="v2-share-options">
            <For
              each={[
                {
                  id: "private" as const,
                  label: "Private",
                  detail: "Only you",
                },
                {
                  id: "shared" as const,
                  label: "Specific people",
                  detail: "Choose Ditto friends",
                },
                {
                  id: "friends" as const,
                  label: "Friends",
                  detail: "Your Ditto friends",
                },
                {
                  id: "public" as const,
                  label: "Public",
                  detail: "Anyone with the link",
                },
              ]}
            >
              {(option) => (
                <button
                  type="button"
                  aria-pressed={currentVisibility() === option.id}
                  classList={{
                    "is-active": currentVisibility() === option.id,
                  }}
                  disabled={
                    shareQuery.isPending ||
                    shareQuery.isLoading ||
                    publish.isPending ||
                    unpublish.isPending
                  }
                  onClick={() => void setVisibility(option.id)}
                >
                  <span class="v2-person-copy">
                    <strong>{option.label}</strong>
                    <small>{option.detail}</small>
                  </span>
                  <Show when={currentVisibility() === option.id}>
                    <V2Icon name="check" />
                  </Show>
                </button>
              )}
            </For>
          </div>
          <Show when={share()?.publicUrl}>
            {(url) => (
              <a
                class="v2-share-link"
                href={url()}
                target="_blank"
                rel="noreferrer"
              >
                Open share link
              </a>
            )}
          </Show>
        </section>
      </div>
    </Show>
  )
}

function V2SpecificFriendsShare(props: {
  shareId: string
  onBack: () => void
  onClose: () => void
}) {
  const friendsQuery = useFriends()
  const grantsQuery = useShareAccessList(
    () => props.shareId,
    () => !!props.shareId
  )
  const grantAccess = useGrantShareAccess()
  const revokeAccess = useRevokeShareAccess()

  const friends = createMemo(() =>
    friendsQuery.isPending || friendsQuery.isLoading
      ? []
      : (friendsQuery.data ?? [])
  )
  const grants = createMemo(() =>
    grantsQuery.isPending || grantsQuery.isLoading
      ? []
      : (grantsQuery.data ?? [])
  )
  const grantForUid = (uid: string) =>
    grants().find((grant) => grant.granted_to_user_id === uid)
  const busy = () => grantAccess.isPending || revokeAccess.isPending

  const toggleFriend = (uid: string, username: string): void => {
    const grant = grantForUid(uid)
    if (grant) {
      revokeAccess.mutate({ shareId: props.shareId, accessId: grant.id })
      return
    }
    grantAccess.mutate({ shareId: props.shareId, username })
  }

  return (
    <div
      class="v2-sheet-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Share with specific friends"
    >
      <button
        type="button"
        class="v2-sheet-scrim"
        onClick={props.onClose}
        aria-label="Close specific friend sharing"
      />
      <section class="v2-share-sheet">
        <header>
          <button type="button" onClick={props.onBack}>
            Back
          </button>
          <strong>Specific people</strong>
          <button type="button" onClick={props.onClose}>
            Done
          </button>
        </header>
        <p>Only the friends you select can open this file.</p>
        <div class="v2-share-options" aria-label="Ditto friends">
          <Switch>
            <Match
              when={
                friendsQuery.isPending ||
                friendsQuery.isLoading ||
                grantsQuery.isPending ||
                grantsQuery.isLoading
              }
            >
              <div class="v2-directory-state" role="status">
                Loading friends…
              </div>
            </Match>
            <Match when={friends().length === 0}>
              <div class="v2-directory-state">
                Add friends in Ditto before sharing with specific people.
              </div>
            </Match>
            <Match when={friends().length > 0}>
              <For each={friends()}>
                {(friendship) => {
                  const counterpart = () => friendshipCounterpart(friendship)
                  return (
                    <Show when={counterpart()}>
                      {(friend) => (
                        <label class="v2-share-person">
                          <span class="v2-person-copy">
                            <strong>{friendDisplayName(friend())}</strong>
                            <small>
                              {friend().username
                                ? `@${friend().username}`
                                : "Username required to share"}
                            </small>
                          </span>
                          <input
                            type="checkbox"
                            checked={!!grantForUid(friend().uid)}
                            disabled={busy() || !friend().username}
                            onChange={() =>
                              toggleFriend(
                                friend().uid,
                                friend().username ?? ""
                              )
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
      </section>
    </div>
  )
}
