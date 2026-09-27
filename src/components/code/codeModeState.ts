import { createSignal } from "solid-js"
import { requestCode } from "@/hooks/useHomeScreen"
import {
  type CodeTaskPrefs,
  loadCodeTaskPrefs,
  persistCodeTaskPrefs,
} from "./codeTasks"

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

/** Back to the start view. An empty jobId records "nothing selected". */
export function clearCodeTask(uid: string, kgID: string): void {
  setSelection({ uid, kgID, jobId: "" })
  try {
    sessionStorage.removeItem(selectionKey(uid, kgID))
  } catch {
    // Selection persistence is progressive enhancement.
  }
}

const lastRepoKey = (uid: string) =>
  `ditto:code-last-repo:${encodeURIComponent(uid)}`

/** The repository the composer starts with: the last one the user started in. */
export function loadLastCodeRepo(uid: string): string {
  if (!uid) return ""
  try {
    return localStorage.getItem(lastRepoKey(uid)) ?? ""
  } catch {
    return ""
  }
}

export function persistLastCodeRepo(uid: string, url: string): void {
  if (!uid) return
  try {
    if (url) localStorage.setItem(lastRepoKey(uid), url)
    else localStorage.removeItem(lastRepoKey(uid))
  } catch {
    /* best-effort */
  }
}

/**
 * A request for the composer to switch to a repository and take focus, from
 * "New task" in the panel. The nonce makes repeated requests for the same
 * repository still fire.
 */
export interface ComposerRepoRequest {
  url: string | null
  nonce: number
}
const [composerRequest, setComposerRequest] =
  createSignal<ComposerRepoRequest | null>(null)
let nonce = 0

export const codeComposerRequest = composerRequest

/**
 * Start a new task, optionally in a repository (`null` keeps the composer's
 * current repository). Leaves any open task so the composer is visible.
 */
export function startCodeTask(
  scope: { uid: string; kgID: string },
  url: string | null = null
): void {
  if (scope.uid) clearCodeTask(scope.uid, scope.kgID)
  nonce += 1
  setComposerRequest({ url, nonce })
  requestCode()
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
