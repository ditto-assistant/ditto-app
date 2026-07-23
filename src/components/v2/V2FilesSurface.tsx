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
import { AudioLines } from "lucide-solid"
import type {
  AgentArtifact,
  AgentArtifactAttachment,
} from "@/api/agentArtifacts"
import type { ShareVisibility } from "@/api/artifactShares"
import { friendDisplayName, friendshipCounterpart } from "@/api/friends"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { V2Icon } from "@/components/v2/V2Brand"
import {
  formatV2FileUpdatedAt,
  V2FileCategoryTabs,
  V2FileDirectoryRow,
  v2FileKind,
  V2StorageGroupSelector,
} from "@/components/v2/V2FileDirectoryControls"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import V2WorkspaceStrip from "@/components/v2/V2WorkspaceStrip"
import { useAuth } from "@/hooks/useAuth"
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
import { artifactDisplayKind } from "@/lib/artifactTypes"
import { parseCsv } from "@/lib/csvUtils"

export default function V2FilesSurface() {
  const isDesktop = useMediaQuery("(min-width: 960px)")
  const { user } = useAuth()
  const directory = useV2FilesDirectory()
  const surfaces = useSurfaceCoordinator()

  const initials = () =>
    (user()?.displayName || user()?.email || "D")
      .split(/\s+|@/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("")

  const openAccount = (): void => {
    surfaces.openSettings("storage")
  }

  return (
    <section
      class="v2-depth-surface v2-files-surface"
      data-main-surface="files"
    >
      <Switch>
        <Match when={directory.view() === "list"}>
          <Show when={!isDesktop()} fallback={<V2FilesDesktopEmpty />}>
            <header class="v2-depth-header">
              <button
                type="button"
                class="v2-file-avatar"
                onClick={openAccount}
                aria-label="Open storage settings"
              >
                {initials()}
              </button>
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
                <V2StorageGroupSelector />
                <V2FileCategoryTabs />
              </div>

              <p class="v2-directory-letter">{directory.categoryLabel()}</p>
              <div class="v2-file-list">
                <Switch>
                  <Match when={directory.categoryPending()}>
                    <div class="v2-directory-state" role="status">
                      Loading {directory.categoryLabel().toLowerCase()}…
                    </div>
                  </Match>
                  <Match
                    when={
                      directory.categoryError() && directory.categoryEmpty()
                    }
                  >
                    <div class="v2-directory-state is-error">
                      {directory.categoryLabel()} could not be loaded.
                    </div>
                  </Match>
                  <Match when={directory.categoryEmpty()}>
                    <Show
                      when={
                        !directory.query().trim() &&
                        directory.sourceFilter() === "all"
                      }
                      fallback={
                        <div class="v2-directory-state">
                          {directory.sourceFilterLabel()
                            ? `No files match ${directory.sourceFilterLabel()}.`
                            : "No matching files."}
                        </div>
                      }
                    >
                      <section class="v2-files-zero">
                        <span aria-hidden="true">
                          <V2Icon
                            name={
                              directory.category() === "projects"
                                ? "folder"
                                : directory.category() === "images"
                                  ? "image"
                                  : directory.category() === "audio"
                                    ? "mic"
                                    : "doc"
                            }
                          />
                        </span>
                        <h2>
                          No {directory.categoryLabel().toLowerCase()} yet
                        </h2>
                        <p>
                          {directory.category() === "projects"
                            ? "Projects created by Ditto will appear here."
                            : "Create a document, upload something, or connect a storage provider."}
                        </p>
                        <Show when={directory.category() !== "projects"}>
                          <button type="button" onClick={directory.showCreate}>
                            Add your first file
                          </button>
                        </Show>
                      </section>
                    </Show>
                  </Match>
                  <Match
                    when={
                      directory.category() === "projects" &&
                      directory.projects().length > 0
                    }
                  >
                    <For each={directory.projects()}>
                      {(project) => (
                        <V2FileDirectoryRow
                          disabled={
                            directory.openingProject() === project.projectDir
                          }
                          kind={project.projectType === "app" ? "APP" : "CODE"}
                          title={project.name}
                          detail={`${project.fileCount} ${
                            project.fileCount === 1 ? "file" : "files"
                          }`}
                          onClick={() => void directory.openProject(project)}
                        />
                      )}
                    </For>
                  </Match>
                  <Match
                    when={
                      directory.category() !== "projects" &&
                      directory.artifacts().length > 0
                    }
                  >
                    <For each={directory.artifacts()}>
                      {(artifact) => (
                        <V2FileDirectoryRow
                          kind={v2FileKind(artifact)}
                          title={
                            artifact.title ||
                            artifact.originalFilename ||
                            artifact.path
                          }
                          detail={formatV2FileUpdatedAt(
                            artifact.updatedAt || artifact.createdAt
                          )}
                          onClick={() => directory.openArtifact(artifact)}
                        />
                      )}
                    </For>
                  </Match>
                </Switch>
              </div>
              <Show when={directory.projectError()}>
                <p class="v2-directory-state is-error" role="alert">
                  {directory.projectError()}
                </p>
              </Show>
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

function V2FilesDesktopEmpty() {
  return (
    <section class="v2-desktop-owner-empty" aria-label="Files workspace">
      <span aria-hidden="true">
        <V2Icon name="folder" />
      </span>
      <h2>Select a file</h2>
      <p>
        The directory stays in the sidebar. Files open here for focused work.
      </p>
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
          <AudioLines aria-hidden="true" />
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
