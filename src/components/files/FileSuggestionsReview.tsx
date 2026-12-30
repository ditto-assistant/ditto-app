import {
  ArrowRight,
  Check,
  FileText,
  Folder,
  FolderInput,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  X,
} from "lucide-solid"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { toast } from "@/lib/toast"
import {
  acceptFolderMergeSuggestion,
  dismissFolderMergeSuggestion,
  type FolderMergeSuggestion,
  listFolderMergeSuggestions,
} from "@/api/folderSuggestions"
import { folderMergeSuggestionKeys } from "@/components/FolderMergeSuggestions"
import { BrandIcon } from "@/components/shell/Brand"
import { queryClient } from "@/lib/queryClient"
import { DittoHTTPError } from "@/types/errors"

type SuggestionSource = {
  name: string
  fileCount: number
  agentCount: number
}

function suggestionSources(
  suggestion: FolderMergeSuggestion
): SuggestionSource[] {
  const sources = new Map<string, { fileCount: number; agents: Set<string> }>()
  for (const member of suggestion.members) {
    const name =
      suggestion.kind === "file_group" ? member.filePath : member.folderPath
    if (!name) continue
    const current = sources.get(name) ?? {
      fileCount: 0,
      agents: new Set<string>(),
    }
    current.fileCount += member.fileCount || 0
    current.agents.add(member.agentId)
    sources.set(name, current)
  }
  return [...sources.entries()].map(([name, detail]) => ({
    name,
    fileCount: detail.fileCount,
    agentCount: detail.agents.size,
  }))
}

function actionErrorMessage(error: unknown): string {
  if (error instanceof DittoHTTPError) {
    if (error.status === 403)
      return "You no longer have permission to organize files in this memory."
    if (error.status === 404 || error.status === 409)
      return "This suggestion is no longer pending. Refresh to see what still needs review."
  }
  return error instanceof Error
    ? error.message
    : "Ditto couldn’t update this suggestion. Try again."
}

const ReviewState: Component<{
  icon: "loading" | "unavailable" | "empty" | "error"
  title: string
  body: string
  onRetry?: () => void
}> = (props) => (
  <div class="file-suggestions-state" role="status">
    <span aria-hidden="true">
      <Switch>
        <Match when={props.icon === "loading"}>
          <LoaderCircle class="is-spinning" />
        </Match>
        <Match when={props.icon === "unavailable"}>
          <LockKeyhole />
        </Match>
        <Match when={props.icon === "error"}>
          <RefreshCw />
        </Match>
        <Match when={props.icon === "empty"}>
          <Check />
        </Match>
      </Switch>
    </span>
    <h2>{props.title}</h2>
    <p>{props.body}</p>
    <Show when={props.onRetry}>
      {(retry) => (
        <button type="button" onClick={retry()}>
          Try again
        </button>
      )}
    </Show>
  </div>
)

const SuggestionReviewCard: Component<{
  suggestion: FolderMergeSuggestion
  busy: boolean
  canWrite: boolean
  error: string
  onApprove: () => void
  onDismiss: () => void
}> = (props) => {
  const sources = createMemo(() => suggestionSources(props.suggestion))
  const isFileGroup = () => props.suggestion.kind === "file_group"
  const sourceCount = () => sources().length
  const totalFiles = () =>
    sources().reduce((count, source) => count + source.fileCount, 0)

  return (
    <article class="file-suggestion-card">
      <header>
        <span class="file-suggestion-mark" aria-hidden="true">
          <FolderInput />
        </span>
        <div>
          <h2>
            {isFileGroup()
              ? `File ${sourceCount()} loose ${sourceCount() === 1 ? "file" : "files"}`
              : `Merge ${sourceCount()} related ${sourceCount() === 1 ? "folder" : "folders"}`}
          </h2>
          <p>
            {isFileGroup()
              ? `Move these files into “${props.suggestion.suggestedName}”. File contents will not change.`
              : `Rename these folders to “${props.suggestion.suggestedName}” so they appear together. File contents will not change.`}
          </p>
        </div>
      </header>

      <div class="file-suggestion-plan" aria-label="Proposed file changes">
        <ul>
          <For each={sources()}>
            {(source) => (
              <li>
                <Show
                  when={isFileGroup()}
                  fallback={<Folder aria-hidden="true" />}
                >
                  <FileText aria-hidden="true" />
                </Show>
                <span>
                  <strong>{source.name}</strong>
                  <small>
                    {isFileGroup()
                      ? source.agentCount > 1
                        ? `${source.agentCount} Dittos`
                        : "1 Ditto"
                      : `${source.fileCount} ${source.fileCount === 1 ? "file" : "files"}`}
                  </small>
                </span>
              </li>
            )}
          </For>
        </ul>
        <ArrowRight class="file-suggestion-arrow" aria-hidden="true" />
        <div class="file-suggestion-destination">
          <Folder aria-hidden="true" />
          <span>
            <small>{isFileGroup() ? "Move into" : "Merge as"}</small>
            <strong>{props.suggestion.suggestedName}</strong>
          </span>
        </div>
      </div>

      <Show when={props.suggestion.rationale}>
        <p class="file-suggestion-rationale">{props.suggestion.rationale}</p>
      </Show>

      <Show when={props.error}>
        <p class="file-suggestion-error" role="alert">
          {props.error}
        </p>
      </Show>

      <footer>
        <button
          type="button"
          class="is-primary"
          disabled={props.busy || !props.canWrite}
          onClick={props.onApprove}
        >
          <Show when={props.busy} fallback={<Check aria-hidden="true" />}>
            <LoaderCircle class="is-spinning" aria-hidden="true" />
          </Show>
          {isFileGroup()
            ? `File ${sourceCount()} ${sourceCount() === 1 ? "file" : "files"}`
            : `Merge ${totalFiles()} ${totalFiles() === 1 ? "file" : "files"}`}
        </button>
        <button
          type="button"
          disabled={props.busy || !props.canWrite}
          onClick={props.onDismiss}
        >
          <X aria-hidden="true" />
          Keep as they are
        </button>
      </footer>
    </article>
  )
}

export const FileSuggestionsReview: Component<{
  kgID: string
  workspaceName: string
  canWrite: boolean
  accessState: "pending" | "available" | "unavailable" | "unknown"
  onDone: () => void
}> = (props) => {
  const [busyId, setBusyId] = createSignal<string | null>(null)
  const [loadedSuggestions, setLoadedSuggestions] = createSignal<
    FolderMergeSuggestion[]
  >([])
  const [loadState, setLoadState] = createSignal<
    "loading" | "success" | "error"
  >("loading")
  const [backgroundError, setBackgroundError] = createSignal(false)
  const [approvedAny, setApprovedAny] = createSignal(false)
  const [resolvedIds, setResolvedIds] = createSignal<ReadonlySet<string>>(
    new Set()
  )
  const [actionErrors, setActionErrors] = createSignal<
    ReadonlyMap<string, string>
  >(new Map())

  const suggestions = createMemo(() => {
    const resolved = resolvedIds()
    return loadedSuggestions().filter(
      (suggestion) => !resolved.has(suggestion.id)
    )
  })

  const loadSuggestions = async (): Promise<void> => {
    const keepCurrent = loadedSuggestions().length > 0
    if (!keepCurrent) setLoadState("loading")
    setBackgroundError(false)
    try {
      setLoadedSuggestions(await listFolderMergeSuggestions(props.kgID))
      setLoadState("success")
    } catch {
      if (keepCurrent) {
        setBackgroundError(true)
        setLoadState("success")
      } else {
        setLoadState("error")
      }
    }
  }

  let loadStarted = false
  createEffect(
    () => props.accessState,
    (accessState) => {
      if (
        loadStarted ||
        accessState === "pending" ||
        accessState === "unavailable"
      )
        return
      loadStarted = true
      void loadSuggestions()
    }
  )

  const resolveSuggestion = (id: string): void => {
    setResolvedIds((current) => new Set([...current, id]))
    setActionErrors((current) => {
      const next = new Map(current)
      next.delete(id)
      return next
    })
    void queryClient.invalidateQueries({
      queryKey: folderMergeSuggestionKeys.all,
    })
  }

  const runAction = async (
    suggestion: FolderMergeSuggestion,
    action: "approve" | "dismiss"
  ): Promise<void> => {
    if (busyId() || !props.canWrite) return
    setBusyId(suggestion.id)
    setActionErrors((current) => {
      const next = new Map(current)
      next.delete(suggestion.id)
      return next
    })
    try {
      if (action === "approve") {
        const result = await acceptFolderMergeSuggestion(
          suggestion.id,
          props.kgID
        )
        toast.success(
          `Organized ${result.renamedFiles} ${result.renamedFiles === 1 ? "file" : "files"} in “${suggestion.suggestedName}”.`
        )
        setApprovedAny(true)
        // Active Files views retain their settled rows while this background
        // refresh lands, so paths update behind the dialog without replacing
        // the shell or waiting for a later window-focus refetch.
        void queryClient.invalidateQueries({
          queryKey: ["agent-artifacts"],
        })
      } else {
        await dismissFolderMergeSuggestion(suggestion.id, props.kgID)
        toast.success("Suggestion dismissed. Your files were not changed.")
      }
      resolveSuggestion(suggestion.id)
    } catch (error) {
      const message = actionErrorMessage(error)
      setActionErrors((current) => new Map(current).set(suggestion.id, message))
      if (
        error instanceof DittoHTTPError &&
        (error.status === 404 || error.status === 409)
      ) {
        await loadSuggestions()
      }
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section
      class="file-suggestions-review"
      aria-labelledby="file-review-title"
    >
      <header class="file-suggestions-header">
        <button
          type="button"
          class="surface-return-button"
          autofocus
          onKeyDown={(event) => {
            // Enter may still be held from opening the notification.
            if (event.key === "Enter" && event.repeat) event.preventDefault()
          }}
          onClick={props.onDone}
        >
          <BrandIcon name="back" />
          <span>Close review</span>
        </button>
        <div>
          <h1 id="file-review-title">Review file organization</h1>
          <p>
            Nothing changes until you approve a suggestion. Review each source
            and destination before deciding.
          </p>
        </div>
        <Show when={props.accessState !== "unavailable"}>
          <span class="file-suggestions-scope">{props.workspaceName}</span>
        </Show>
      </header>

      <div class="file-suggestions-scroll">
        <Switch>
          <Match when={props.accessState === "pending"}>
            <ReviewState
              icon="loading"
              title="Checking memory access…"
              body="Confirming which file-organization actions are available."
            />
          </Match>
          <Match when={props.accessState === "unavailable"}>
            <ReviewState
              icon="unavailable"
              title="This memory is no longer available"
              body="The notification points to a memory you can’t access anymore. No files were changed."
            />
          </Match>
          <Match when={loadState() === "loading"}>
            <ReviewState
              icon="loading"
              title="Loading suggestions…"
              body={`Checking ${props.workspaceName} for pending file changes.`}
            />
          </Match>
          <Match when={loadState() === "error"}>
            <ReviewState
              icon="error"
              title="Suggestions couldn’t be loaded"
              body="Your files are unchanged. Check your connection and try again."
              onRetry={() => void loadSuggestions()}
            />
          </Match>
          <Match when={suggestions().length === 0}>
            <ReviewState
              icon="empty"
              title={
                approvedAny()
                  ? "All suggestions reviewed"
                  : "Nothing is waiting for review"
              }
              body={
                approvedAny()
                  ? "Approved changes are saved. Dismissed suggestions left those files unchanged."
                  : "These suggestions were already approved, dismissed, or became stale. No new changes were made."
              }
            />
          </Match>
          <Match when={suggestions().length > 0}>
            <Show when={props.accessState === "unknown"}>
              <div class="file-suggestions-permission" role="note">
                <LockKeyhole aria-hidden="true" />
                <span>
                  Ditto couldn’t confirm your edit access yet. You can review
                  these suggestions while the memory directory reconnects.
                </span>
              </div>
            </Show>
            <Show when={props.accessState !== "unknown" && !props.canWrite}>
              <div class="file-suggestions-permission" role="note">
                <LockKeyhole aria-hidden="true" />
                <span>
                  You can review these suggestions, but only an editor or owner
                  of {props.workspaceName} can approve or dismiss them.
                </span>
              </div>
            </Show>
            <Show when={backgroundError()}>
              <div class="file-suggestions-background-error" role="status">
                Refresh failed. Showing the last suggestions Ditto loaded.
              </div>
            </Show>
            <div class="file-suggestions-list">
              <For each={suggestions()}>
                {(suggestion) => (
                  <SuggestionReviewCard
                    suggestion={suggestion}
                    busy={busyId() === suggestion.id}
                    canWrite={props.canWrite}
                    error={actionErrors().get(suggestion.id) ?? ""}
                    onApprove={() => void runAction(suggestion, "approve")}
                    onDismiss={() => void runAction(suggestion, "dismiss")}
                  />
                )}
              </For>
            </div>
          </Match>
        </Switch>
      </div>
    </section>
  )
}
