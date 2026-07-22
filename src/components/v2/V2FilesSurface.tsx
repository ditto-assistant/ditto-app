import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import type { ShareVisibility } from "@/api/artifactShares"
import { friendDisplayName, friendshipCounterpart } from "@/api/friends"
import { V2Icon } from "@/components/v2/V2Brand"
import { useAuth } from "@/hooks/useAuth"
import {
  ALL_AGENT_ARTIFACTS_ID,
  useAgentArtifactRead,
  useAgentArtifactShare,
  useAgentArtifactsInfinite,
  useCreateAgentArtifact,
  useGrantShareAccess,
  usePublishAgentArtifactShare,
  useRevokeShareAccess,
  useShareAccessList,
  useUnpublishAgentArtifactShare,
  useUpdateAgentArtifactContent,
} from "@/hooks/useAgentArtifacts"
import { useFriends } from "@/hooks/useFriends"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { useHippiusStorage } from "@/hooks/useHippiusStorage"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useThreads } from "@/hooks/useThreads"

type FileView = "list" | "create" | "editor"

const [v2FilesView, setV2FilesView] = createSignal<FileView>("list")
const [v2SelectedArtifact, setV2SelectedArtifact] =
  createSignal<AgentArtifact | null>(null)

export function showV2FilesList(): void {
  setV2FilesView("list")
}

export function showV2FilesCreate(): void {
  setV2FilesView("create")
}

export function showV2FileArtifact(artifact: AgentArtifact): void {
  setV2SelectedArtifact(artifact)
  setV2FilesView("editor")
}

function fileKind(artifact: AgentArtifact): string {
  const raw =
    artifact.originalFilename || artifact.path || artifact.fileType || "FILE"
  const extension = raw.includes(".") ? raw.split(".").pop() : artifact.fileType
  return (extension || artifact.artifactType || "FILE")
    .slice(0, 4)
    .toUpperCase()
}

function formatUpdatedAt(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "Saved file"
  const elapsed = Date.now() - date.getTime()
  if (elapsed < 60_000) return "Updated just now"
  if (elapsed < 3_600_000)
    return `Updated ${Math.max(1, Math.floor(elapsed / 60_000))} min ago`
  if (elapsed < 86_400_000) return "Updated today"
  return `Updated ${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  let binary = ""
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize))
  }
  return btoa(binary)
}

export default function V2FilesSurface() {
  const [query, setQuery] = createSignal("")
  const isDesktop = useMediaQuery("(min-width: 960px)")
  let uploadInputRef: HTMLInputElement | undefined
  const setUploadInputRef = (element: HTMLInputElement): void => {
    uploadInputRef = element
  }

  const { sessions } = useThreads()
  const { user } = useAuth()
  const storageQuery = useHippiusStorage()
  const createArtifact = useCreateAgentArtifact()
  const artifactsQuery = useAgentArtifactsInfinite(
    () => ALL_AGENT_ARTIFACTS_ID,
    () => ({ compact: true }),
    () => 100,
    { allAgentIds: () => sessions().map((session) => session.id) }
  )

  const artifacts = createMemo<AgentArtifact[]>(() => {
    if (artifactsQuery.isPending || artifactsQuery.isLoading) return []
    const term = query().trim().toLowerCase()
    return (artifactsQuery.data?.pages ?? [])
      .flatMap((page) => page.items)
      .filter((artifact) => {
        if (!term) return true
        return [artifact.title, artifact.path, artifact.originalFilename]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(term)
      })
  })

  const initials = () =>
    (user()?.displayName || user()?.email || "D")
      .split(/\s+|@/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("")

  const storageDetail = createMemo(() => {
    if (storageQuery.isPending || storageQuery.isLoading)
      return "Loading storage"
    if (storageQuery.isError) return "Storage unavailable"
    if (!storageQuery.data?.configured) return "Not connected"
    if (!storageQuery.data.enabled) return "Connected, currently paused"
    return storageQuery.data.bucket || "Connected storage"
  })

  const openAccount = (): void => {
    setSettingsSurfaceTab("storage")
    requestSettings()
  }

  const openArtifact = (artifact: AgentArtifact): void => {
    showV2FileArtifact(artifact)
  }

  const createDocument = async (): Promise<void> => {
    const artifact = await createArtifact.mutateAsync({
      agentId: "main",
      title: "Untitled document",
      path: `Untitled document ${new Date().toISOString().slice(0, 10)}.md`,
      artifactType: "document",
      fileType: "md",
      contentType: "text/markdown",
      content: "",
    })
    openArtifact(artifact)
  }

  const uploadFiles = async (files: FileList | null): Promise<void> => {
    if (!files?.length) return
    for (const file of Array.from(files)) {
      const extension = file.name.includes(".")
        ? file.name.split(".").pop()
        : ""
      const isTextFile =
        file.type.startsWith("text/") ||
        ["css", "csv", "html", "js", "json", "md", "ts", "txt"].includes(
          extension?.toLowerCase() ?? ""
        )
      await createArtifact.mutateAsync({
        agentId: "main",
        title: file.name,
        path: file.name,
        artifactType: file.type.startsWith("image/")
          ? "image"
          : isTextFile
            ? "document"
            : "attachment",
        fileType: extension || file.type,
        contentType: file.type || "application/octet-stream",
        originalFilename: file.name,
        ...(isTextFile
          ? { content: await file.text() }
          : { contentBase64: arrayBufferToBase64(await file.arrayBuffer()) }),
      })
    }
    if (uploadInputRef) uploadInputRef.value = ""
    showV2FilesList()
  }

  return (
    <section
      class="v2-depth-surface v2-files-surface"
      data-main-surface="files"
    >
      <Switch>
        <Match when={v2FilesView() === "list"}>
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
                onClick={showV2FilesCreate}
                aria-label="Add file"
              >
                <V2Icon name="plus" />
              </button>
            </header>

            <div class="v2-depth-scroll">
              <label class="v2-search-field">
                <V2Icon name="search" />
                <input
                  type="search"
                  value={query()}
                  onInput={(event) => setQuery(event.currentTarget.value)}
                  placeholder="Search files"
                  aria-label="Search files"
                />
              </label>

              <div class="v2-files-scope" aria-label="DittoStorage status">
                <span>DittoStorage</span>
                <small>{storageDetail()}</small>
              </div>

              <nav class="v2-file-buckets" aria-label="File ownership">
                <button type="button" class="is-selected" aria-pressed="true">
                  Personal
                </button>
                <button
                  type="button"
                  disabled
                  aria-pressed="false"
                  title="Shared-file indexing is not available yet"
                >
                  Shared with me
                </button>
                <button
                  type="button"
                  disabled
                  aria-pressed="false"
                  title="Shared-file indexing is not available yet"
                >
                  Shared
                </button>
              </nav>

              <p class="v2-directory-letter">Recent</p>
              <div class="v2-file-list">
                <Switch>
                  <Match
                    when={artifactsQuery.isPending || artifactsQuery.isLoading}
                  >
                    <div class="v2-directory-state" role="status">
                      Loading files…
                    </div>
                  </Match>
                  <Match
                    when={artifactsQuery.isError && artifacts().length === 0}
                  >
                    <div class="v2-directory-state is-error">
                      Files could not be loaded.
                    </div>
                  </Match>
                  <Match when={artifacts().length === 0}>
                    <Show
                      when={!query().trim()}
                      fallback={
                        <div class="v2-directory-state">No matching files.</div>
                      }
                    >
                      <section class="v2-files-zero">
                        <span aria-hidden="true">
                          <V2Icon name="doc" />
                        </span>
                        <h2>No files yet</h2>
                        <p>
                          Create a document, upload something, or connect a
                          storage provider.
                        </p>
                        <button type="button" onClick={showV2FilesCreate}>
                          Add your first file
                        </button>
                      </section>
                    </Show>
                  </Match>
                  <Match when={artifacts().length > 0}>
                    <For each={artifacts()}>
                      {(artifact) => (
                        <button
                          type="button"
                          class="v2-file-row"
                          onClick={() => openArtifact(artifact)}
                        >
                          <span class="v2-file-kind">{fileKind(artifact)}</span>
                          <span class="v2-person-copy">
                            <strong>
                              {artifact.title ||
                                artifact.originalFilename ||
                                artifact.path}
                            </strong>
                            <small>
                              {formatUpdatedAt(
                                artifact.updatedAt || artifact.createdAt
                              )}
                            </small>
                          </span>
                          <V2Icon name="forward" />
                        </button>
                      )}
                    </For>
                  </Match>
                </Switch>
              </div>
            </div>
          </Show>
        </Match>

        <Match when={v2FilesView() === "create"}>
          <V2FileCreate
            busy={createArtifact.isPending}
            onBack={showV2FilesList}
            onCreate={() => void createDocument()}
            onUpload={() => uploadInputRef?.click()}
          />
        </Match>

        <Match when={v2FilesView() === "editor" && v2SelectedArtifact()}>
          {(artifact) => (
            <V2FileEditor artifact={artifact()} onBack={showV2FilesList} />
          )}
        </Match>
      </Switch>

      <input
        ref={setUploadInputRef}
        class="v2-visually-hidden"
        type="file"
        multiple
        onChange={(event) => void uploadFiles(event.currentTarget.files)}
        aria-label="Upload files from device"
      />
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
        <button type="button" class="v2-header-back" onClick={props.onBack}>
          <V2Icon name="back" />
          <span>Files</span>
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
  const [draft, setDraft] = createSignal("")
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
  const isText = createMemo(
    () =>
      artifact().editable ||
      artifact().contentType.startsWith("text/") ||
      [
        "md",
        "markdown",
        "txt",
        "csv",
        "json",
        "html",
        "css",
        "js",
        "ts",
      ].includes(artifact().fileType.toLowerCase())
  )

  createEffect(() => {
    const content = detail()?.content
    if (content !== undefined) setDraft(content)
  })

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
        <button type="button" class="v2-header-back" onClick={props.onBack}>
          <V2Icon name="back" />
          <span>Files</span>
        </button>
        <button
          type="button"
          class="v2-text-action"
          onClick={() => setShareOpen(true)}
        >
          Share
        </button>
      </header>

      <div class="v2-editor-tools" aria-label="Manual editing tools">
        <button type="button" class="is-active">
          Text
        </button>
        <button type="button" disabled>
          Highlight
        </button>
        <button type="button" disabled>
          Comment
        </button>
        <button type="button" disabled aria-label="More editing tools">
          <V2Icon name="more" />
        </button>
      </div>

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
          <Match when={isText()}>
            <textarea
              value={draft()}
              onInput={(event) => setDraft(event.currentTarget.value)}
              readOnly={!artifact().editable}
              aria-label={`Edit ${artifact().title || "file"}`}
            />
          </Match>
          <Match when={!isText()}>
            <div class="v2-binary-file">
              <span class="v2-file-kind">{fileKind(artifact())}</span>
              <strong>{artifact().title || artifact().originalFilename}</strong>
              <small>{artifact().contentType || "File"}</small>
              <Show
                when={
                  artifact().previewURL ||
                  artifact().downloadURL ||
                  artifact().fileURL
                }
              >
                {(url) => (
                  <a href={url()} target="_blank" rel="noreferrer">
                    Open file
                  </a>
                )}
              </Show>
            </div>
          </Match>
        </Switch>
      </div>

      <footer class="v2-editor-footer">
        <span>{updateArtifact.isPending ? "Saving…" : "Saved locally"}</span>
        <Show when={artifact().editable && isText()}>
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
