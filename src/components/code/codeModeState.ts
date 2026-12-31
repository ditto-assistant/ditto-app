import { createSignal, flush } from "solid-js"
import { agentTasksView, mainSurface, requestCode } from "@/hooks/useHomeScreen"
import { rememberCodeThread } from "@/lib/codeThreads"
import { HARNESSES } from "@/lib/harness"
import {
  type CodeTaskPrefs,
  loadCodeTaskPrefs,
  persistCodeTaskPrefs,
  repoRefFromUrl,
} from "./codeTasks"
import { EMPTY_WORK_FILTER, type WorkFilter } from "./codeWorkList"

/**
 * Cross-component state for Code mode. The context panel (in the rail, or
 * inline on the page until the rail lands) and the page share it: picking a
 * task in the panel opens it on the page, and "New task in repo" in the panel
 * fills the page's composer.
 *
 * Selection is scoped by account + graph, like the Tasks folder's, but kept in
 * its own key so the two views never select for each other.
 */

export interface CodeTaskTarget {
  uid: string
  kgID: string
  jobId: string
}

const selectionKey = (uid: string, kgID: string) =>
  `code:selected:${encodeURIComponent(uid)}:${encodeURIComponent(kgID || "main")}`

// `equals: false` so re-selecting the open task still notifies (it scrolls
// the page back to the top of the task).
const [selection, setSelection] = createSignal<CodeTaskTarget | null>(null, {
  equals: false,
})

/** The selected task for this scope: in-memory first, then this tab's reload. */
export function selectedCodeTask(
  uid: string,
  kgID: string
): string | undefined {
  const current = selection()
  if (current) {
    return current.uid === uid && current.kgID === kgID
      ? current.jobId || undefined
      : undefined
  }
  if (!uid) return undefined
  try {
    return sessionStorage.getItem(selectionKey(uid, kgID)) || undefined
  } catch {
    return undefined
  }
}

/**
 * Code mode's start view is on screen: the page with no task open. The chat
 * composer turns into the new-task composer there (see codeComposer.ts).
 */
export function codeStartViewActive(uid: string, kgID: string): boolean {
  return (
    mainSurface() === "agent-tasks" &&
    agentTasksView() === "code" &&
    !selectedCodeTask(uid, kgID)
  )
}

/** Open a task in Code mode. */
export function selectCodeTask(target: CodeTaskTarget): void {
  if (!target.uid || !target.jobId) return
  setSelection(target)
  try {
    sessionStorage.setItem(selectionKey(target.uid, target.kgID), target.jobId)
  } catch {
    // The in-memory selection still works without storage.
  }
  requestCode()
}

/**
 * Open a task. A Router code task is a chat thread, so it opens on the chat
 * surface (ChatFeed and the chat composer) and the shell frames it as Code; a
 * task from before Router code tasks opens in the task view.
 */
export function openCodeTask(
  job: { id: string; threadId?: string | null; createdAt?: string },
  scope: { uid: string; kgID: string },
  surfaces: { openThread: (threadId: string) => void }
): void {
  if (job.threadId) {
    rememberCodeThread(job.threadId, job.id, job.createdAt)
    clearCodeTask(scope.uid, scope.kgID)
    flush()
    surfaces.openThread(job.threadId)
    return
  }
  selectCodeTask({ uid: scope.uid, kgID: scope.kgID, jobId: job.id })
}

/** Back to the start view. An empty jobId records "nothing selected". */
export function clearCodeTask(uid: string, kgID: string): void {
  setSelection({ uid, kgID, jobId: "" })
  try {
    sessionStorage.removeItem(selectionKey(uid, kgID))
  } catch {
    // Selection persistence is progressive enhancement.
  }
}

/**
 * Where a new task works: zero or more repositories. Remembered per account so
 * the composer opens on the workspace the user last started in. An empty list
 * is a scratch task with no repository.
 */
export interface CodeWorkspace {
  repos: string[]
  /**
   * The project picked in "Where am I working?" (its repositories are
   * `repos`). Editing the repositories by hand leaves the project; the
   * backend then files the task under the project for that exact set.
   */
  projectId?: string
}

const workspaceKey = (uid: string) =>
  `ditto:code-workspace:${encodeURIComponent(uid)}`
// The single-repository key this replaced; read once so nobody loses their
// last repository on upgrade.
const legacyLastRepoKey = (uid: string) =>
  `ditto:code-last-repo:${encodeURIComponent(uid)}`

function loadCodeWorkspace(uid: string): CodeWorkspace {
  if (!uid) return { repos: [] }
  try {
    const raw = localStorage.getItem(workspaceKey(uid))
    if (raw) {
      const parsed = JSON.parse(raw) as { repos?: unknown; projectId?: unknown }
      if (Array.isArray(parsed.repos)) {
        return {
          repos: parsed.repos.filter(
            (repo): repo is string => typeof repo === "string" && !!repo
          ),
          projectId:
            typeof parsed.projectId === "string" && parsed.projectId
              ? parsed.projectId
              : undefined,
        }
      }
    }
    const legacy = localStorage.getItem(legacyLastRepoKey(uid))
    return { repos: legacy ? [legacy] : [] }
  } catch {
    return { repos: [] }
  }
}

function persistCodeWorkspace(uid: string, workspace: CodeWorkspace): void {
  if (!uid) return
  try {
    localStorage.setItem(workspaceKey(uid), JSON.stringify(workspace))
    localStorage.removeItem(legacyLastRepoKey(uid))
  } catch {
    /* best-effort */
  }
}

const [workspaceState, setWorkspaceState] = createSignal<{
  uid: string
  workspace: CodeWorkspace
} | null>(null)

/** The composer's workspace for this account. */
export function codeWorkspace(uid: string): CodeWorkspace {
  const current = workspaceState()
  if (current && current.uid === uid) return current.workspace
  const loaded = loadCodeWorkspace(uid)
  queueMicrotask(() => {
    if (workspaceState()?.uid !== uid) {
      setWorkspaceState({ uid, workspace: loaded })
    }
  })
  return loaded
}

export function setCodeWorkspace(uid: string, workspace: CodeWorkspace): void {
  const repos = dedupeRepos(workspace.repos)
  const next: CodeWorkspace = workspace.projectId
    ? { repos, projectId: workspace.projectId }
    : { repos }
  setWorkspaceState({ uid, workspace: next })
  persistCodeWorkspace(uid, next)
}

function dedupeRepos(repos: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const repo of repos) {
    const key = repoRefFromUrl(repo).key
    if (!repo || seen.has(key)) continue
    seen.add(key)
    out.push(repo)
  }
  return out
}

/**
 * A request for the composer to take focus, from "New task" in the panel. The
 * nonce makes repeated requests still fire.
 */
const [composerRequest, setComposerRequest] = createSignal<number>(0)
let nonce = 0

export const codeComposerFocusRequest = composerRequest

/**
 * Start a new task, optionally in a workspace: a repository URL (`""` for no
 * repository) or a whole workspace such as a project. `null` keeps the
 * composer's current workspace. Leaves any open task so the composer is
 * visible.
 */
export function startCodeTask(
  scope: { uid: string; kgID: string },
  target: string | CodeWorkspace | null = null
): void {
  if (scope.uid) {
    clearCodeTask(scope.uid, scope.kgID)
    if (typeof target === "string") {
      setCodeWorkspace(scope.uid, { repos: target ? [target] : [] })
    } else if (target) {
      setCodeWorkspace(scope.uid, target)
    }
  }
  setStartPanel("new")
  nonce += 1
  setComposerRequest(nonce)
  requestCode()
}

/**
 * What the start view shows: a new task (the default), the full pull request
 * inbox, or your computers. In memory only, so Back from a pull request opened
 * in the inbox returns to the inbox, and a reload starts clean.
 */
export type CodeStartPanel = "new" | "pull-requests" | "computers"
const [startPanel, setStartPanel] = createSignal<CodeStartPanel>("new")
export const codeStartPanel = startPanel

export function showCodeStartPanel(
  scope: { uid: string; kgID: string },
  panel: CodeStartPanel
): void {
  if (scope.uid) clearCodeTask(scope.uid, scope.kgID)
  setStartPanel(panel)
  requestCode()
}

// The list's filters, shared by the sidebar and the phone page. Kept for this
// visit only, and dropped when the account or space changes.
const [filterState, setFilterState] = createSignal<{
  scope: string
  filter: WorkFilter
} | null>(null)

const filterScope = (uid: string, kgID: string) => JSON.stringify([uid, kgID])

export function codeWorkFilter(uid: string, kgID: string): WorkFilter {
  const current = filterState()
  return current?.scope === filterScope(uid, kgID)
    ? current.filter
    : EMPTY_WORK_FILTER
}

export function updateCodeWorkFilter(
  uid: string,
  kgID: string,
  patch: Partial<WorkFilter>
): void {
  setFilterState({
    scope: filterScope(uid, kgID),
    filter: { ...codeWorkFilter(uid, kgID), ...patch },
  })
}

// Organize-menu preferences, shared by every mounted panel and the page's
// composer (pinned repositories appear in its picker). One signal per app,
// reloaded when the account changes.
const [prefsState, setPrefsState] = createSignal<{
  uid: string
  prefs: CodeTaskPrefs
} | null>(null)

export function codeTaskPrefs(uid: string): CodeTaskPrefs {
  const current = prefsState()
  if (current && current.uid === uid) return current.prefs
  const loaded = loadCodeTaskPrefs(uid)
  queueMicrotask(() => {
    if (prefsState()?.uid !== uid) setPrefsState({ uid, prefs: loaded })
  })
  return loaded
}

export function updateCodeTaskPrefs(
  uid: string,
  patch: Partial<CodeTaskPrefs>
): void {
  const next = { ...codeTaskPrefs(uid), ...patch }
  setPrefsState({ uid, prefs: next })
  persistCodeTaskPrefs(uid, next)
}

/**
 * Per-task execution harness and coding model overrides selected directly in
 * the Code tab composer. Omitted fields fall back to the account's Ditto Code
 * defaults (Settings → Ditto Code).
 */
export interface CodeRuntimeSelection {
  harness?: string
  model?: string
  modelLabel?: string
}

const VALID_HARNESS_IDS = new Set<string>(HARNESSES.map((h) => h.id))

const runtimeKey = (uid: string) =>
  `ditto:code-runtime:${encodeURIComponent(uid)}`

function normalizeCodeRuntime(
  input: Partial<CodeRuntimeSelection> | null | undefined
): CodeRuntimeSelection {
  const rawHarness =
    typeof input?.harness === "string" ? input.harness.trim() : ""
  const harness =
    rawHarness && VALID_HARNESS_IDS.has(rawHarness) ? rawHarness : undefined
  const rawModel = typeof input?.model === "string" ? input.model.trim() : ""
  const model = rawModel || undefined
  const rawModelLabel =
    model && typeof input?.modelLabel === "string"
      ? input.modelLabel.trim()
      : ""
  const modelLabel = rawModelLabel || undefined
  return {
    ...(harness ? { harness } : {}),
    ...(model ? { model } : {}),
    ...(modelLabel ? { modelLabel } : {}),
  }
}

function loadCodeRuntime(uid: string): CodeRuntimeSelection {
  if (!uid) return {}
  try {
    const raw = localStorage.getItem(runtimeKey(uid))
    if (!raw) return {}
    return normalizeCodeRuntime(
      JSON.parse(raw) as Partial<CodeRuntimeSelection>
    )
  } catch {
    return {}
  }
}

function persistCodeRuntime(uid: string, runtime: CodeRuntimeSelection): void {
  if (!uid) return
  try {
    if (!runtime.harness && !runtime.model) {
      localStorage.removeItem(runtimeKey(uid))
    } else {
      localStorage.setItem(runtimeKey(uid), JSON.stringify(runtime))
    }
  } catch {
    /* best-effort */
  }
}

const [runtimeState, setRuntimeState] = createSignal<{
  uid: string
  runtime: CodeRuntimeSelection
} | null>(null)

/** The composer's per-task harness/model override for this account. */
export function codeRuntime(uid: string): CodeRuntimeSelection {
  const current = runtimeState()
  if (current && current.uid === uid) return current.runtime
  const loaded = loadCodeRuntime(uid)
  queueMicrotask(() => {
    if (runtimeState() === current) {
      setRuntimeState({ uid, runtime: loaded })
    }
  })
  return loaded
}

export function setCodeRuntime(
  uid: string,
  patch: Partial<CodeRuntimeSelection>
): void {
  const next = normalizeCodeRuntime({ ...codeRuntime(uid), ...patch })
  setRuntimeState({ uid, runtime: next })
  persistCodeRuntime(uid, next)
}
