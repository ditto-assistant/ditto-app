import { fileIdentity } from "@/lib/filePreferences"
import { getAllTabbableIn, isElementVisible } from "@/lib/tabbable"

export interface FilePreviewReturnFocusOrigin {
  element: HTMLElement | null
  layoutKey: string | null
  scope: HTMLElement | null
}

export interface FilePreviewReturnIdentity {
  agentId?: string | null
  artifactId?: string | null
}

export interface ScheduleFilePreviewFocusReturnOptions {
  origin?: FilePreviewReturnFocusOrigin | null
  scope?: HTMLElement | null
  closingRoot?: HTMLElement | null
  identities?: ReadonlyArray<FilePreviewReturnIdentity>
  layoutKeys?: ReadonlyArray<string | null | undefined>
  /**
   * `surface` is a fallback for cases where `<FilePreview>` never mounted
   * (e.g. closed during `<Loading>` or `<Errored>`). It yields if a preview
   * cleanup already scheduled restoration for the same close.
   */
  source?: "preview" | "surface"
}

const PREVIEW_PANE_SELECTOR = ".files-document-pane, .file-preview"
const ROW_MAIN_BUTTON_SELECTOR =
  "button.library-row-main, button.library-card-main, button.file-row"
const MAX_RESTORE_FRAMES = 8

let pendingToken = 0
let pendingFrame = 0
let pendingSource: "preview" | "surface" | null = null
let pendingActive = false
let pendingOpenOrigin: FilePreviewReturnFocusOrigin | null = null

function clearPendingSchedule(): void {
  if (pendingFrame && typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(pendingFrame)
  }
  pendingFrame = 0
  pendingSource = null
  pendingActive = false
}

export function cancelFilePreviewFocusReturn(): void {
  pendingToken += 1
  clearPendingSchedule()
}

export function rememberFilePreviewReturnFocusOrigin(options?: {
  requireFilesSurface?: boolean
  scopeHint?: HTMLElement | null
}): FilePreviewReturnFocusOrigin | null {
  const origin = captureFilePreviewReturnFocusOrigin(options)
  pendingOpenOrigin = origin
  return origin
}

export function peekFilePreviewReturnFocusOrigin(
  scope?: HTMLElement | null
): FilePreviewReturnFocusOrigin | null {
  if (!pendingOpenOrigin) return null
  if (scope && pendingOpenOrigin.scope && pendingOpenOrigin.scope !== scope) {
    return null
  }
  return pendingOpenOrigin
}

export function consumeFilePreviewReturnFocusOrigin(
  scope?: HTMLElement | null
): FilePreviewReturnFocusOrigin | null {
  const origin = peekFilePreviewReturnFocusOrigin(scope)
  if (origin) pendingOpenOrigin = null
  return origin
}

export function clearPendingFilePreviewReturnFocusOrigin(): void {
  pendingOpenOrigin = null
}

export function isFilePreviewReturnFocusAvailable(
  element: HTMLElement,
  closingRoot?: HTMLElement | null
): boolean {
  if (!element.isConnected) return false
  if (closingRoot?.contains(element)) return false
  if (element.matches(":disabled")) return false
  if (element.closest('[aria-hidden="true"], [inert], [hidden]')) return false
  return isElementVisible(element)
}

function resolveActiveOpener(): HTMLElement | null {
  if (typeof document === "undefined") return null
  const active = document.activeElement
  const menuTriggerId = active
    ?.closest('[role="menu"]')
    ?.getAttribute("aria-labelledby")
  const candidate =
    (menuTriggerId && document.getElementById(menuTriggerId)) || active
  if (
    candidate instanceof HTMLElement &&
    candidate !== document.body &&
    candidate !== document.documentElement
  ) {
    return candidate
  }
  return null
}

/**
 * Snapshot the element that triggered a Library/Files preview BEFORE the
 * workspace hides (`is-reading-wide` -> `display: none`) or unmounts on narrow
 * viewports, or before a `lazy()` preview chunk finishes loading.
 */
export function captureFilePreviewReturnFocusOrigin(options?: {
  requireFilesSurface?: boolean
  scopeHint?: HTMLElement | null
}): FilePreviewReturnFocusOrigin | null {
  const opener = resolveActiveOpener()
  if (!opener) {
    const scope = options?.scopeHint ?? null
    return scope ? { element: null, layoutKey: null, scope } : null
  }
  if (opener.closest(PREVIEW_PANE_SELECTOR)) {
    const scope =
      opener.closest<HTMLElement>(".files-surface") ??
      options?.scopeHint ??
      null
    return scope ? { element: null, layoutKey: null, scope } : null
  }
  const filesSurface = opener.closest<HTMLElement>(".files-surface")
  if (options?.requireFilesSurface && !filesSurface) {
    return null
  }
  const layoutKey =
    opener.closest<HTMLElement>("[data-layout-key]")?.dataset.layoutKey ?? null
  return {
    element: opener,
    layoutKey,
    scope: filesSurface ?? options?.scopeHint ?? null,
  }
}

function escapeAttributeValue(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value)
  }
  return value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')
}

function buildCandidateLayoutKeys(
  layoutKeys: ReadonlyArray<string | null | undefined>,
  identities: ReadonlyArray<FilePreviewReturnIdentity>
): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  const push = (value: string | null | undefined): void => {
    if (!value || seen.has(value)) return
    seen.add(value)
    result.push(value)
  }

  for (const key of layoutKeys) {
    push(key)
  }
  for (const entry of identities) {
    const artifactId = entry.artifactId?.trim()
    if (!artifactId) continue
    const identity = fileIdentity({
      agentId: entry.agentId?.trim() || "main",
      id: artifactId,
    })
    push(`ditto:${identity}`)
    push(identity)
  }
  return result
}

function findRowButtonByLayoutKey(
  scope: HTMLElement,
  key: string,
  closingRoot?: HTMLElement | null
): HTMLElement | undefined {
  const escaped = escapeAttributeValue(key)
  const containers = scope.querySelectorAll<HTMLElement>(
    `[data-layout-key="${escaped}"]`
  )
  for (const container of containers) {
    if (closingRoot?.contains(container)) continue
    if (
      container.tagName === "BUTTON" &&
      isFilePreviewReturnFocusAvailable(container, closingRoot)
    ) {
      return container
    }
    const primary = container.querySelector<HTMLElement>(
      ROW_MAIN_BUTTON_SELECTOR
    )
    if (primary && isFilePreviewReturnFocusAvailable(primary, closingRoot)) {
      return primary
    }
    const fallbackButton = container.querySelector<HTMLElement>("button")
    if (
      fallbackButton &&
      isFilePreviewReturnFocusAvailable(fallbackButton, closingRoot)
    ) {
      return fallbackButton
    }
  }
  return undefined
}

export function findFilePreviewReturnFocusTarget(options: {
  origin?: FilePreviewReturnFocusOrigin | null
  scope?: HTMLElement | null
  closingRoot?: HTMLElement | null
  identities?: ReadonlyArray<FilePreviewReturnIdentity>
  layoutKeys?: ReadonlyArray<string | null | undefined>
}): HTMLElement | undefined {
  const { origin, closingRoot } = options
  const scope =
    (options.scope?.isConnected ? options.scope : null) ??
    (origin?.scope?.isConnected ? origin.scope : null) ??
    (typeof document !== "undefined"
      ? document.querySelector<HTMLElement>(".files-surface")
      : null)

  const targetKeys = buildCandidateLayoutKeys(
    options.layoutKeys ?? [],
    options.identities ?? []
  )
  const targetKeySet = new Set(targetKeys)

  const originElement = origin?.element ?? null
  const originAvailable =
    originElement !== null &&
    (!scope || scope.contains(originElement)) &&
    isFilePreviewReturnFocusAvailable(originElement, closingRoot)

  // If the captured opener belongs to the row matching the closed file/project
  // (e.g. keyboard Enter or mouse click on the row button, or opening from the
  // row's "..." menu), return directly to that exact element.
  if (originAvailable && originElement) {
    const originRowKey =
      originElement.closest<HTMLElement>("[data-layout-key]")?.dataset
        .layoutKey ?? null
    if (originRowKey && targetKeySet.has(originRowKey)) {
      return originElement
    }
  }

  // Prefer the closed file's row by its layout key (covers lazy-loaded
  // previews, wide-screen display:none blur on open, narrow-viewport remounts,
  // direct /files?artifact=... loads, in-place file switches, and Safari mouse
  // clicks that did not focus the button before onClick).
  if (scope?.isConnected) {
    for (const key of targetKeys) {
      const rowButton = findRowButtonByLayoutKey(scope, key, closingRoot)
      if (rowButton) return rowButton
    }
    if (origin?.layoutKey && !targetKeySet.has(origin.layoutKey)) {
      const originRowButton = findRowButtonByLayoutKey(
        scope,
        origin.layoutKey,
        closingRoot
      )
      if (originRowButton) return originRowButton
    }
  }

  if (originAvailable && originElement) {
    return originElement
  }

  if (scope?.isConnected) {
    return getAllTabbableIn(scope).find((element) =>
      isFilePreviewReturnFocusAvailable(element, closingRoot)
    )
  }

  return undefined
}

function isFocusUnownedForClose(
  active: Element | null,
  closingRoot?: HTMLElement | null
): boolean {
  if (
    !active ||
    active === document.body ||
    active === document.documentElement ||
    !active.isConnected
  ) {
    return true
  }
  if (closingRoot?.contains(active)) return true
  if (
    active instanceof HTMLElement &&
    (active.closest(PREVIEW_PANE_SELECTOR) !== null ||
      active.closest('[aria-hidden="true"], [inert], [hidden]') !== null)
  ) {
    return true
  }
  return false
}

export function scheduleFilePreviewFocusReturn(
  options: ScheduleFilePreviewFocusReturnOptions
): void {
  if (typeof document === "undefined") return
  const source = options.source ?? "preview"
  // If <FilePreview>'s cleanup already scheduled focus restoration for this
  // close, do not let <FilesSurface>'s fallback effect clobber it.
  if (source === "surface" && pendingActive && pendingSource === "preview") {
    return
  }

  const activeAtClose = document.activeElement
  if (!isFocusUnownedForClose(activeAtClose, options.closingRoot)) {
    return
  }

  pendingToken += 1
  clearPendingSchedule()
  pendingSource = source
  pendingActive = true
  const currentToken = pendingToken
  let attempts = 0

  const scheduleNextFrame = () => {
    if (
      attempts >= MAX_RESTORE_FRAMES ||
      typeof requestAnimationFrame !== "function"
    ) {
      if (currentToken === pendingToken) clearPendingSchedule()
      return
    }
    attempts += 1
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = 0
      tryRestore()
    })
  }

  const tryRestore = () => {
    if (currentToken !== pendingToken) return

    if (options.closingRoot?.isConnected) {
      scheduleNextFrame()
      return
    }

    const activeNow = document.activeElement
    if (
      activeNow instanceof HTMLElement &&
      !isFocusUnownedForClose(activeNow, options.closingRoot) &&
      isFilePreviewReturnFocusAvailable(activeNow, options.closingRoot)
    ) {
      clearPendingSchedule()
      return
    }

    const target = findFilePreviewReturnFocusTarget(options)
    if (target) {
      target.focus({ preventScroll: true })
      if (document.activeElement === target) {
        clearPendingSchedule()
        return
      }
    }

    scheduleNextFrame()
  }

  queueMicrotask(tryRestore)
}
