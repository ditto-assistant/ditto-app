import type { JSX } from "@solidjs/web"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  untrack,
} from "solid-js"
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  Clipboard,
  ClipboardPaste,
  CornerDownLeft,
  Globe,
  Hand,
  Keyboard,
  Layers,
  Loader2,
  Lock,
  Monitor,
  MousePointerClick,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-solid"
import {
  type BrowserEgress,
  type BrowserSession,
  type BrowserSessionScope,
  type BrowserTab,
  type DesktopBrowserActionDryRun,
  type DesktopBrowserActionRequest,
  type DesktopBrowserElement,
  type DesktopBrowserSnapshot,
  executeBrowserAction,
  getBrowserSnapshot,
} from "@/api/browserSessions"
import { Button } from "@/components/ui/button"

export type MobileBrowserViewMode = "reader" | "stream"
type ReaderSection = "page" | "controls"

const QUICK_KEYS: ReadonlyArray<{ label: string; key: string }> = [
  { label: "Enter", key: "Enter" },
  { label: "Tab", key: "Tab" },
  { label: "Esc", key: "Escape" },
  { label: "Backspace", key: "Backspace" },
  { label: "PgUp", key: "PageUp" },
  { label: "PgDn", key: "PageDown" },
]

const ZOOM_STEP = 0.5
const ZOOM_MIN = 1
const ZOOM_MAX = 3

const isTextInputElement = (el: DesktopBrowserElement): boolean => {
  if (el.tag === "textarea") return true
  if (el.role === "textbox") return true
  if (el.tag === "input") {
    const t = (el.inputType || "text").toLowerCase()
    return ![
      "button",
      "submit",
      "reset",
      "checkbox",
      "radio",
      "image",
      "file",
    ].includes(t)
  }
  return false
}

const isSelectElement = (el: DesktopBrowserElement): boolean =>
  el.tag === "select" && (el.options?.length ?? 0) > 0

const elementKindLabel = (el: DesktopBrowserElement): string => {
  if (el.isSensitive) return "Protected"
  if (isSelectElement(el)) return "Select"
  if (isTextInputElement(el)) return "Input"
  if (el.tag === "a" || el.role === "link") return "Link"
  return "Button"
}

const formatHostOrTitle = (
  snapshot: DesktopBrowserSnapshot | undefined,
  session: BrowserSession | undefined
): { primary: string; secondary: string } => {
  const url = snapshot?.url || session?.page.url || ""
  const title = snapshot?.title || session?.page.title || ""
  let host = ""
  if (url) {
    try {
      host = new URL(url).host
    } catch {
      host = url
    }
  }
  if (title && host) return { primary: title, secondary: host }
  if (title) return { primary: title, secondary: "" }
  if (host) return { primary: host, secondary: "" }
  return { primary: "Cloud browser", secondary: "" }
}

export interface MobileCloudBrowserProps {
  session: Accessor<BrowserSession | undefined>
  sessionScope: Accessor<Omit<BrowserSessionScope, "url"> | undefined>
  tabs: Accessor<BrowserTab[]>
  selectedTabID: Accessor<string>
  switchingTab: Accessor<boolean>
  onSwitchTab: (tabID: string) => Promise<void> | void
  statusDotClass: Accessor<string>
  egress: Accessor<BrowserEgress | undefined>
  streamState: Accessor<
    | "idle"
    | "connecting"
    | "connected"
    | "reconnecting"
    | "recovering"
    | "disconnected"
  >
  disconnected: Accessor<boolean>
  connectionError: Accessor<boolean>
  startingComputer: Accessor<boolean>
  startingSeconds: Accessor<number>
  handingBack: Accessor<boolean>
  zoom: Accessor<number>
  panMode: Accessor<boolean>
  onSetZoom: (nextScale: number) => void
  onResetZoom: () => void
  onTogglePanMode: () => void
  onPaste: () => void
  onCopy: () => void
  onHandBack: () => void
  onRetry: () => void
  onMinimize: () => void
  onClose: () => void
  streamSlot: JSX.Element
}

export function MobileCloudBrowser(props: MobileCloudBrowserProps) {
  const [mode, setMode] = createSignal<MobileBrowserViewMode>("reader")
  const [readerSection, setReaderSection] = createSignal<ReaderSection>("page")
  const [snapshot, setSnapshot] = createSignal<
    DesktopBrowserSnapshot | undefined
  >(undefined)
  const [snapshotLoading, setSnapshotLoading] = createSignal(false)
  const [snapshotError, setSnapshotError] = createSignal("")
  const [actionBusy, setActionBusy] = createSignal(false)
  const [actionFeedback, setActionFeedback] = createSignal("")
  const [controlQuery, setControlQuery] = createSignal("")
  const [selectedInput, setSelectedInput] = createSignal<
    DesktopBrowserElement | undefined
  >(undefined)
  const [expandedSelectRef, setExpandedSelectRef] = createSignal("")
  const [typeText, setTypeText] = createSignal("")
  const [typeBarExpanded, setTypeBarExpanded] = createSignal(true)
  const [tabsDrawerOpen, setTabsDrawerOpen] = createSignal(false)
  const [editingUrl, setEditingUrl] = createSignal(false)
  const [urlDraft, setUrlDraft] = createSignal("")
  const [pendingConfirm, setPendingConfirm] = createSignal<
    | {
        token: string
        dryRun: DesktopBrowserActionDryRun
      }
    | undefined
  >(undefined)

  let typeInputRef: HTMLInputElement | undefined
  let snapshotSeq = 0

  const clearSnapshotScopedState = () => {
    if (untrack(selectedInput)?.isSensitive) {
      setTypeText("")
    }
    setPendingConfirm(undefined)
    setSelectedInput(undefined)
    setExpandedSelectRef("")
  }

  const fetchSnapshot = async (
    offset = 0,
    append = false,
    scopeOverride?: Omit<BrowserSessionScope, "url">
  ) => {
    if (scopeOverride === undefined && !props.session()) return
    // Snapshots renumber data-ditto-ref on the backend, so invalidate any
    // element-scoped selection or pending confirmation before refetching.
    clearSnapshotScopedState()
    const seq = ++snapshotSeq
    setSnapshotLoading(true)
    setSnapshotError("")
    try {
      const next = await getBrowserSnapshot({
        offset,
        scope:
          scopeOverride !== undefined ? scopeOverride : props.sessionScope(),
      })
      if (seq !== snapshotSeq) return
      setSnapshot((prev) => {
        if (!append || !prev) return next
        return {
          ...next,
          text: `${prev.text}\n${next.text}`,
          textOffset: prev.textOffset,
        }
      })
    } catch {
      if (seq !== snapshotSeq) return
      setSnapshotError(
        "Could not load page text. Use Live View or tap Refresh to try again."
      )
    } finally {
      if (seq === snapshotSeq) setSnapshotLoading(false)
    }
  }

  const activeSession = createMemo(() => {
    const id = props.session()?.id
    if (!id) return undefined
    return { id, scope: props.sessionScope() }
  })

  // Load a readable snapshot as soon as the desktop session is attached or switches.
  let loadedSessionID = ""
  createEffect(activeSession, (active) => {
    const nextID = active?.id ?? ""
    if (nextID === loadedSessionID) return
    loadedSessionID = nextID
    setPendingConfirm(undefined)
    setSelectedInput(undefined)
    setExpandedSelectRef("")
    setTypeText("")
    if (!active) {
      setSnapshot(undefined)
      return
    }
    void fetchSnapshot(0, false, active.scope)
  })

  const runAction = async (
    request: DesktopBrowserActionRequest,
    feedbackLabel?: string
  ): Promise<boolean> => {
    if (actionBusy()) return false
    const requestedTabID = props.selectedTabID()
    setActionBusy(true)
    setActionFeedback("")
    try {
      const result = await executeBrowserAction(request, props.sessionScope())
      if (result.status === "awaiting_confirmation") {
        if (!result.confirmationToken) {
          setPendingConfirm(undefined)
          setActionFeedback(
            "That action needs your confirmation, but the approval request could not be loaded. Try again or use Live View."
          )
          return false
        }
        setPendingConfirm({
          token: result.confirmationToken,
          dryRun: result.dryRun ?? {
            action: request.action ?? "action",
            targetLabel: request.targetLabel || "selected control",
            description:
              "This action requires your confirmation before running.",
          },
        })
        return true
      }
      setPendingConfirm(undefined)
      if (result.snapshot && props.selectedTabID() === requestedTabID) {
        snapshotSeq += 1
        setSnapshotLoading(false)
        clearSnapshotScopedState()
        setSnapshot(result.snapshot)
        setSnapshotError("")
      }
      if (feedbackLabel) {
        setActionFeedback(feedbackLabel)
      }
      return true
    } catch {
      setActionFeedback(
        "Could not complete that action. Try again or use Live View."
      )
      return false
    } finally {
      setActionBusy(false)
    }
  }

  const confirmPendingAction = async () => {
    const pending = pendingConfirm()
    if (!pending) return
    await runAction(
      { confirmationToken: pending.token },
      `Confirmed: ${pending.dryRun.targetLabel}`
    )
  }

  const cancelPendingAction = () => {
    setPendingConfirm(undefined)
    setActionFeedback("Cancelled. Nothing changed.")
  }

  const handleElementTap = (el: DesktopBrowserElement) => {
    if (isSelectElement(el)) {
      setExpandedSelectRef((cur) => (cur === el.ref ? "" : el.ref))
      return
    }
    if (isTextInputElement(el)) {
      setSelectedInput(el)
      setTypeBarExpanded(true)
      setTypeText("")
      queueMicrotask(() => typeInputRef?.focus())
      return
    }
    void runAction(
      {
        action: "click",
        ref: el.ref,
        targetLabel: el.label || el.role || el.tag,
      },
      `Tapped ${el.label || el.role}`
    )
  }

  const handleSelectOption = (
    el: DesktopBrowserElement,
    value: string,
    label: string
  ) => {
    setExpandedSelectRef("")
    void runAction(
      {
        action: "type",
        ref: el.ref,
        targetLabel: el.label || "dropdown",
        text: value,
        clear: true,
      },
      `Selected ${label}`
    )
  }

  const handleSendText = async (event: Event) => {
    event.preventDefault()
    const text = typeText()
    if (!text) return
    const target = selectedInput()
    if (target?.isSensitive) {
      // Clear immediately so sensitive inputs never linger in component state.
      setTypeText("")
    }
    const ok = await runAction(
      {
        action: "type",
        ref: target?.ref,
        targetLabel: target?.label,
        text,
        clear: target ? true : false,
        submit: false,
      },
      target?.isSensitive
        ? "Entered into protected field"
        : target
          ? `Typed into ${target.label || "field"}`
          : "Sent text to page"
    )
    if (ok && !target?.isSensitive) {
      setTypeText("")
    }
  }

  const openUrlEditor = () => {
    setUrlDraft(snapshot()?.url || props.session()?.page.url || "https://")
    setEditingUrl(true)
  }

  const submitUrl = async (event: Event) => {
    event.preventDefault()
    const trimmed = urlDraft().trim()
    if (!trimmed) {
      setEditingUrl(false)
      return
    }
    const normalized = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`
    setEditingUrl(false)
    await runAction({ action: "open", url: normalized }, "Opened page")
  }

  const activeTabs = createMemo(() => {
    const snapTabs = snapshot()?.tabs
    if (snapTabs && snapTabs.length > 0) return snapTabs
    return props.tabs()
  })

  const filteredElements = createMemo(() => {
    const els = snapshot()?.elements ?? []
    const q = controlQuery().trim().toLowerCase()
    if (!q) return els
    return els.filter((el) =>
      `${el.label} ${el.role} ${el.tag} ${el.href ?? ""}`
        .toLowerCase()
        .includes(q)
    )
  })

  const quickElements = createMemo(() => {
    const els = snapshot()?.elements ?? []
    return els.filter((el) => el.label.trim().length > 0).slice(0, 6)
  })

  const headerInfo = createMemo(() =>
    formatHostOrTitle(snapshot(), props.session())
  )

  const zoomPercent = () => Math.round(props.zoom() * 100)

  return (
    <div
      class="flex h-full min-h-0 flex-col bg-background text-foreground"
      data-testid="mobile-cloud-browser"
    >
      {/* Row 1: Page identity / URL editor + window controls */}
      <div class="flex shrink-0 items-center gap-1.5 border-b border-border/60 px-2.5 py-2">
        <Show
          when={editingUrl()}
          fallback={
            <button
              type="button"
              class="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-lg bg-muted/60 px-3 text-left transition-colors active:bg-muted"
              onClick={openUrlEditor}
              aria-label="Edit page address"
              data-testid="mobile-browser-url-button"
            >
              <span class={props.statusDotClass()} aria-hidden="true" />
              <div class="min-w-0 flex-1">
                <div class="truncate text-sm font-medium leading-tight text-foreground">
                  {headerInfo().primary}
                </div>
                <Show when={headerInfo().secondary}>
                  <div class="truncate text-xs leading-tight text-muted-foreground">
                    {headerInfo().secondary}
                  </div>
                </Show>
              </div>
              <Globe size={14} class="shrink-0 text-muted-foreground" />
            </button>
          }
        >
          <form
            class="flex min-w-0 flex-1 items-center gap-1.5"
            onSubmit={submitUrl}
          >
            <input
              type="url"
              inputmode="url"
              autocomplete="off"
              autocapitalize="off"
              spellcheck={false}
              aria-label="Website address"
              class="h-10 min-w-0 flex-1 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
              value={urlDraft()}
              onInput={(e) => setUrlDraft(e.currentTarget.value)}
            />
            <Button
              type="submit"
              size="sm"
              class="h-10 shrink-0 px-3"
              disabled={actionBusy()}
            >
              Go
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              class="size-10 shrink-0"
              aria-label="Cancel address edit"
              onClick={() => setEditingUrl(false)}
            >
              <X size={16} />
            </Button>
          </form>
        </Show>

        <Show when={!editingUrl() && props.egress()?.mode === "desktop"}>
          <span
            class="shrink-0 rounded-full bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
            data-testid="browser-egress-badge"
          >
            Via Desktop
          </span>
        </Show>

        <Show when={!editingUrl()}>
          <Button
            variant="ghost"
            size="icon"
            class="size-10 shrink-0 text-muted-foreground"
            aria-label="Minimize browser"
            onClick={props.onMinimize}
          >
            <ChevronDown size={20} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            class="size-10 shrink-0 text-muted-foreground"
            aria-label="Close browser"
            onClick={props.onClose}
          >
            <X size={18} />
          </Button>
        </Show>
      </div>

      {/* Row 2: One-tap Back/Forward/Reload + Reader / Live View switcher */}
      <div class="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-2.5 py-1.5">
        <div class="flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            class="size-10"
            aria-label="Go back"
            disabled={!props.session() || actionBusy()}
            onClick={() => void runAction({ action: "back" }, "Went back")}
          >
            <ArrowLeft size={18} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            class="size-10"
            aria-label="Go forward"
            disabled={!props.session() || actionBusy()}
            onClick={() =>
              void runAction({ action: "forward" }, "Went forward")
            }
          >
            <ArrowRight size={18} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            class="size-10"
            aria-label="Reload page"
            disabled={!props.session() || actionBusy()}
            onClick={() =>
              void runAction({ action: "reload" }, "Reloaded page")
            }
          >
            <RefreshCw
              size={16}
              class={actionBusy() || snapshotLoading() ? "animate-spin" : ""}
            />
          </Button>
          <Show when={activeTabs().length > 1}>
            <Button
              variant={tabsDrawerOpen() ? "secondary" : "ghost"}
              size="sm"
              class="h-10 gap-1 px-2.5 text-xs"
              aria-label={`Open tabs (${activeTabs().length})`}
              aria-expanded={tabsDrawerOpen() ? "true" : "false"}
              onClick={() => setTabsDrawerOpen((open) => !open)}
            >
              <Layers size={15} />
              <span class="tabular-nums">{activeTabs().length}</span>
            </Button>
          </Show>
        </div>

        <div
          class="flex items-center rounded-lg bg-muted p-0.5"
          role="tablist"
          aria-label="Browser view mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode() === "reader" ? "true" : "false"}
            data-testid="mobile-browser-mode-reader"
            class={[
              "flex h-9 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors",
              mode() === "reader"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground",
            ].join(" ")}
            onClick={() => {
              setMode("reader")
              if (!snapshot() && props.session()) void fetchSnapshot(0, false)
            }}
          >
            <BookOpen size={14} />
            Reader
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode() === "stream" ? "true" : "false"}
            data-testid="mobile-browser-mode-stream"
            class={[
              "flex h-9 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors",
              mode() === "stream"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground",
            ].join(" ")}
            onClick={() => setMode("stream")}
          >
            <Monitor size={14} />
            Live View
          </button>
        </div>
      </div>

      {/* Collapsible mobile tab strip when multiple tabs exist */}
      <Show when={tabsDrawerOpen() && activeTabs().length > 1}>
        <div
          class="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border/60 bg-muted/30 px-2.5 py-2"
          role="tablist"
          aria-label="Open browser tabs"
        >
          <For each={activeTabs()}>
            {(tab) => (
              <button
                type="button"
                role="tab"
                aria-selected={
                  tab.id === props.selectedTabID() || tab.active
                    ? "true"
                    : "false"
                }
                disabled={props.switchingTab() || actionBusy()}
                class={[
                  "max-w-48 shrink-0 truncate rounded-full px-3 py-1.5 text-xs font-medium transition-colors",
                  tab.id === props.selectedTabID() || tab.active
                    ? "bg-primary text-primary-foreground"
                    : "bg-background text-foreground ring-1 ring-border",
                ].join(" ")}
                onClick={async () => {
                  clearSnapshotScopedState()
                  setTabsDrawerOpen(false)
                  await props.onSwitchTab(tab.id)
                  void fetchSnapshot(0, false)
                }}
              >
                {tab.title || tab.url}
              </button>
            )}
          </For>
        </div>
      </Show>

      {/* Connection / recovery status banners */}
      <Show
        when={
          props.streamState() === "recovering" ||
          props.streamState() === "reconnecting"
        }
      >
        <div
          class="flex shrink-0 items-center gap-2 bg-muted/60 px-3 py-2 text-xs text-muted-foreground"
          role="status"
        >
          <Loader2 size={14} class="shrink-0 animate-spin" />
          <span>
            {props.streamState() === "recovering"
              ? "Switching to a healthy computer. Your session is safe."
              : "Reconnecting to live computer. Your session is safe."}
          </span>
        </div>
      </Show>

      <Show when={props.disconnected()}>
        <div class="flex shrink-0 items-center justify-between gap-3 bg-destructive/10 px-3 py-2 text-xs">
          <span>Live view disconnected. Your session is saved.</span>
          <Button
            variant="outline"
            size="sm"
            class="h-8"
            onClick={props.onRetry}
          >
            Reconnect
          </Button>
        </div>
      </Show>

      <Show when={actionFeedback()}>
        <div
          class="flex shrink-0 items-center justify-between gap-2 bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground"
          role="status"
          aria-live="polite"
        >
          <span class="truncate">{actionFeedback()}</span>
          <button
            type="button"
            class="shrink-0 p-1 text-muted-foreground"
            aria-label="Dismiss status"
            onClick={() => setActionFeedback("")}
          >
            <X size={12} />
          </button>
        </div>
      </Show>

      {/* Main Content Area: Booting / Error / Reader + Mounted Live Stream */}
      <div class="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <Show when={props.connectionError()}>
          <div class="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <Monitor size={28} class="text-muted-foreground" />
            <div>
              <div class="font-medium">Could not open the cloud browser</div>
              <div class="mt-1 text-sm text-muted-foreground">
                Your saved session is safe. Try reconnecting.
              </div>
            </div>
            <Button onClick={props.onRetry}>Try again</Button>
          </div>
        </Show>

        <Show when={props.startingComputer()}>
          <div
            class="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center"
            role="status"
            aria-live="polite"
          >
            <Loader2 size={28} class="animate-spin text-muted-foreground" />
            <div>
              <div class="font-medium">Starting your cloud browser...</div>
              <div class="mt-1 text-sm text-muted-foreground tabular-nums">
                {props.startingSeconds()}s elapsed. A fresh computer can take up
                to a minute.
              </div>
            </div>
          </div>
        </Show>

        {/* Keep the single-use-ticket live view iframe mounted at all times once
            the session is open, toggling visibility between Reader and Live View
            so switching modes is instant and never spends a second ticket. */}
        <Show when={props.session() && !props.connectionError()}>
          <div
            class="relative flex min-h-0 flex-1 flex-col"
            style={{ display: mode() === "stream" ? "flex" : "none" }}
            data-testid="mobile-browser-stream"
          >
            <div class="relative min-h-0 flex-1 bg-black">
              {props.streamSlot}
            </div>
            {/* Stream Zoom / Pan / Clipboard strip */}
            <div
              class="flex shrink-0 items-center justify-between gap-1.5 border-t border-border/60 bg-background px-2.5 py-1.5"
              data-testid="mobile-browser-zoom-bar"
            >
              <div class="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="icon"
                  class="size-9"
                  aria-label="Zoom out"
                  disabled={props.zoom() <= ZOOM_MIN}
                  onClick={() =>
                    props.onSetZoom(
                      Math.max(ZOOM_MIN, props.zoom() - ZOOM_STEP)
                    )
                  }
                >
                  <ZoomOut size={16} />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  class="h-9 min-w-14 px-2 text-xs tabular-nums"
                  aria-label="Reset zoom to fit"
                  onClick={props.onResetZoom}
                >
                  {props.zoom() <= 1.01 ? "Fit" : `${zoomPercent()}%`}
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  class="size-9"
                  aria-label="Zoom in"
                  disabled={props.zoom() >= ZOOM_MAX}
                  onClick={() =>
                    props.onSetZoom(
                      Math.min(ZOOM_MAX, props.zoom() + ZOOM_STEP)
                    )
                  }
                >
                  <ZoomIn size={16} />
                </Button>
                <Button
                  variant={props.panMode() ? "default" : "outline"}
                  size="sm"
                  class="h-9 gap-1 px-2.5 text-xs"
                  aria-pressed={props.panMode() ? "true" : "false"}
                  aria-label={
                    props.panMode()
                      ? "Switch to tap mode"
                      : "Switch to pan mode"
                  }
                  disabled={props.zoom() <= 1.01}
                  onClick={props.onTogglePanMode}
                >
                  <Hand size={14} />
                  {props.panMode() ? "Pan" : "Tap"}
                </Button>
              </div>
              <div class="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  class="h-9 gap-1 px-2 text-xs"
                  aria-label="Paste from clipboard into remote browser"
                  onClick={props.onPaste}
                >
                  <ClipboardPaste size={14} />
                  Paste
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  class="h-9 gap-1 px-2 text-xs"
                  aria-label="Copy selected remote browser text"
                  onClick={props.onCopy}
                >
                  <Clipboard size={14} />
                  Copy
                </Button>
              </div>
            </div>
          </div>
        </Show>

        {/* Reader & Tap-to-Act View (Page text and Controls do not compete for space) */}
        <Show
          when={
            props.session() && !props.connectionError() && mode() === "reader"
          }
        >
          <div
            class="flex min-h-0 flex-1 flex-col"
            data-testid="mobile-browser-reader"
          >
            {/* Sub-tab bar separating Page text from Controls list */}
            <div class="flex shrink-0 items-center justify-between gap-2 border-b border-border/50 px-3 py-2">
              <div
                class="flex items-center gap-1.5"
                role="tablist"
                aria-label="Reader sections"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={readerSection() === "page" ? "true" : "false"}
                  data-testid="mobile-reader-tab-page"
                  class={[
                    "h-9 rounded-full px-3.5 text-xs font-medium transition-colors",
                    readerSection() === "page"
                      ? "bg-foreground text-background"
                      : "bg-muted text-muted-foreground",
                  ].join(" ")}
                  onClick={() => setReaderSection("page")}
                >
                  Page text
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={
                    readerSection() === "controls" ? "true" : "false"
                  }
                  data-testid="mobile-reader-tab-controls"
                  class={[
                    "flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition-colors",
                    readerSection() === "controls"
                      ? "bg-foreground text-background"
                      : "bg-muted text-muted-foreground",
                  ].join(" ")}
                  onClick={() => setReaderSection("controls")}
                >
                  <SlidersHorizontal size={13} />
                  <span>Controls ({snapshot()?.elements.length ?? 0})</span>
                </button>
              </div>
              <Button
                variant="ghost"
                size="sm"
                class="h-9 gap-1 px-2.5 text-xs text-muted-foreground"
                disabled={snapshotLoading()}
                onClick={() => void fetchSnapshot(0, false)}
              >
                <RefreshCw
                  size={13}
                  class={snapshotLoading() ? "animate-spin" : ""}
                />
                Refresh
              </Button>
            </div>

            <Show when={snapshotError()}>
              <div class="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                <p class="text-sm text-muted-foreground">{snapshotError()}</p>
                <div class="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void fetchSnapshot(0, false)}
                  >
                    Refresh
                  </Button>
                  <Button size="sm" onClick={() => setMode("stream")}>
                    Open Live View
                  </Button>
                </div>
              </div>
            </Show>

            <Show when={!snapshotError()}>
              <Show
                when={readerSection() === "page"}
                fallback={
                  /* Controls list: dedicated full-height scroll area with search + tap-to-act chips */
                  <div
                    class="flex min-h-0 flex-1 flex-col"
                    data-testid="mobile-browser-controls-panel"
                  >
                    <div class="shrink-0 border-b border-border/50 px-3 py-2">
                      <div class="relative flex items-center">
                        <Search
                          size={15}
                          class="pointer-events-none absolute left-3 text-muted-foreground"
                        />
                        <input
                          type="search"
                          aria-label="Filter page controls"
                          placeholder="Filter buttons, links, fields..."
                          class="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
                          value={controlQuery()}
                          onInput={(e) =>
                            setControlQuery(e.currentTarget.value)
                          }
                        />
                      </div>
                    </div>
                    <div class="min-h-0 flex-1 overflow-y-auto px-3 py-2.5">
                      <Show
                        when={filteredElements().length > 0}
                        fallback={
                          <div class="py-10 text-center text-sm text-muted-foreground">
                            {snapshotLoading()
                              ? "Reading page controls..."
                              : "No matching controls on this page."}
                          </div>
                        }
                      >
                        <div class="flex flex-col gap-2">
                          <For each={filteredElements()}>
                            {(el) => (
                              <div class="rounded-xl border border-border/70 bg-card">
                                <button
                                  type="button"
                                  data-testid={`mobile-element-chip-${el.ref}`}
                                  disabled={actionBusy()}
                                  class="flex min-h-12 w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors active:bg-muted/70 disabled:opacity-60"
                                  onClick={() => handleElementTap(el)}
                                >
                                  <span class="shrink-0 rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                                    {elementKindLabel(el)}
                                  </span>
                                  <div class="min-w-0 flex-1">
                                    <div class="truncate text-sm font-medium text-foreground">
                                      {el.label || el.href || el.role}
                                    </div>
                                    <Show when={!el.isSensitive && el.value}>
                                      <div class="truncate text-xs text-muted-foreground">
                                        {el.value}
                                      </div>
                                    </Show>
                                  </div>
                                  <Show when={el.isSensitive}>
                                    <Lock
                                      size={14}
                                      class="shrink-0 text-muted-foreground"
                                      aria-label="Protected input"
                                    />
                                  </Show>
                                  <Show when={el.isSubmit}>
                                    <span class="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                                      Confirm
                                    </span>
                                  </Show>
                                </button>
                                <Show
                                  when={
                                    isSelectElement(el) &&
                                    expandedSelectRef() === el.ref
                                  }
                                >
                                  <div class="flex flex-wrap gap-1.5 border-t border-border/50 px-3 py-2.5">
                                    <For each={el.options ?? []}>
                                      {(opt) => (
                                        <button
                                          type="button"
                                          class="min-h-9 rounded-full border border-border bg-background px-3 py-1 text-xs font-medium active:bg-muted"
                                          onClick={() =>
                                            handleSelectOption(
                                              el,
                                              opt.value,
                                              opt.label
                                            )
                                          }
                                        >
                                          {opt.label}
                                        </button>
                                      )}
                                    </For>
                                  </div>
                                </Show>
                              </div>
                            )}
                          </For>
                        </div>
                      </Show>
                    </div>
                  </div>
                }
              >
                {/* Page text view: readable typography + quick action chips strip */}
                <div
                  class="flex min-h-0 flex-1 flex-col overflow-hidden"
                  data-testid="mobile-browser-page-panel"
                >
                  <Show when={quickElements().length > 0}>
                    <div
                      class="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border/50 px-3 py-2"
                      aria-label="Quick page actions"
                    >
                      <For each={quickElements()}>
                        {(el) => (
                          <button
                            type="button"
                            data-testid={`mobile-quick-chip-${el.ref}`}
                            disabled={actionBusy()}
                            class="flex min-h-9 max-w-44 shrink-0 items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground active:bg-muted disabled:opacity-60"
                            onClick={() => handleElementTap(el)}
                          >
                            <Show when={el.isSensitive}>
                              <Lock size={12} class="shrink-0" />
                            </Show>
                            <span class="truncate">{el.label}</span>
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>

                  <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3.5">
                    <Show
                      when={snapshot()?.text}
                      fallback={
                        <div class="py-10 text-center text-sm text-muted-foreground">
                          {snapshotLoading()
                            ? "Reading page..."
                            : "No readable text found on this page. Switch to Live View to interact directly."}
                        </div>
                      }
                    >
                      <article class="mx-auto max-w-prose whitespace-pre-wrap break-words text-[15px] leading-relaxed text-foreground">
                        {snapshot()?.text}
                      </article>
                      <div class="mt-4 flex flex-wrap items-center gap-2 pb-2">
                        <Show
                          when={
                            snapshot()?.textTruncated &&
                            typeof snapshot()?.nextOffset === "number"
                          }
                        >
                          <Button
                            variant="outline"
                            size="sm"
                            class="h-10"
                            disabled={snapshotLoading()}
                            onClick={() =>
                              void fetchSnapshot(
                                snapshot()?.nextOffset ?? 0,
                                true
                              )
                            }
                          >
                            Load more text
                          </Button>
                        </Show>
                        <Button
                          variant="ghost"
                          size="sm"
                          class="h-10 gap-1"
                          disabled={actionBusy()}
                          onClick={() =>
                            void runAction(
                              { action: "scroll", direction: "up" },
                              "Scrolled up"
                            )
                          }
                        >
                          <ArrowUp size={14} />
                          Scroll up
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          class="h-10 gap-1"
                          disabled={actionBusy()}
                          onClick={() =>
                            void runAction(
                              { action: "scroll", direction: "down" },
                              "Scrolled down"
                            )
                          }
                        >
                          <ArrowDown size={14} />
                          Scroll down
                        </Button>
                      </div>
                    </Show>
                  </div>
                </div>
              </Show>
            </Show>
          </div>
        </Show>
      </div>

      {/* Inline approval confirmation sheet for consequential actions (submit/send/pay) */}
      <Show when={pendingConfirm()}>
        {(pending) => (
          <div
            class="shrink-0 border-t border-amber-500/40 bg-amber-500/10 px-3.5 py-3"
            role="alertdialog"
            aria-label="Confirm browser action"
            data-testid="mobile-browser-confirm-bar"
          >
            <div class="flex items-start gap-2.5">
              <ShieldAlert
                size={18}
                class="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
              />
              <div class="min-w-0 flex-1">
                <div class="text-sm font-medium text-foreground">
                  Confirm {pending().dryRun.action}:{" "}
                  {pending().dryRun.targetLabel}
                </div>
                <p class="mt-0.5 text-xs text-muted-foreground">
                  {pending().dryRun.description}
                </p>
                <div class="mt-2.5 flex items-center gap-2">
                  <Button
                    size="sm"
                    class="h-10 gap-1.5 px-4"
                    disabled={actionBusy()}
                    data-testid="mobile-browser-confirm-approve"
                    onClick={() => void confirmPendingAction()}
                  >
                    <MousePointerClick size={14} />
                    Confirm
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    class="h-10 px-4"
                    disabled={actionBusy()}
                    data-testid="mobile-browser-confirm-cancel"
                    onClick={cancelPendingAction}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}
      </Show>

      {/* Compact On-Screen Quick Keys + Type Bar */}
      <Show
        when={props.session() && !props.connectionError() && typeBarExpanded()}
      >
        <div
          class="shrink-0 border-t border-border/60 bg-background px-2.5 pt-2 pb-1.5"
          data-testid="mobile-browser-type-bar"
        >
          <Show when={selectedInput()}>
            {(target) => (
              <div class="mb-1.5 flex items-center justify-between gap-2 rounded-lg bg-muted/60 px-2.5 py-1 text-xs">
                <span class="flex min-w-0 items-center gap-1.5 truncate">
                  <Show when={target().isSensitive}>
                    <Lock size={12} class="shrink-0 text-muted-foreground" />
                  </Show>
                  <span class="truncate">
                    Typing into:{" "}
                    <strong>{target().label || target().role}</strong>
                  </span>
                </span>
                <div class="flex shrink-0 items-center gap-1.5">
                  <Show when={target().isSensitive}>
                    <button
                      type="button"
                      class="font-medium text-primary underline"
                      onClick={() => setMode("stream")}
                    >
                      Use Live View
                    </button>
                  </Show>
                  <button
                    type="button"
                    aria-label="Clear selected input"
                    class="p-0.5 text-muted-foreground"
                    onClick={() => {
                      setSelectedInput(undefined)
                      setTypeText("")
                    }}
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>
            )}
          </Show>

          <div
            class="mb-1.5 flex items-center gap-1.5 overflow-x-auto pb-0.5"
            aria-label="Quick keyboard keys"
          >
            <For each={QUICK_KEYS}>
              {(item) => (
                <button
                  type="button"
                  disabled={actionBusy()}
                  class="flex h-8 shrink-0 items-center gap-1 rounded-md border border-border bg-muted/40 px-2.5 text-xs font-medium text-foreground active:bg-muted disabled:opacity-50"
                  onClick={() =>
                    void runAction(
                      { action: "press", key: item.key },
                      `Pressed ${item.label}`
                    )
                  }
                >
                  <Show when={item.key === "Enter"}>
                    <CornerDownLeft size={12} />
                  </Show>
                  {item.label}
                </button>
              )}
            </For>
          </div>

          <form class="flex items-center gap-1.5" onSubmit={handleSendText}>
            <input
              ref={typeInputRef}
              type={selectedInput()?.isSensitive ? "password" : "text"}
              autocomplete="off"
              enterkeyhint="send"
              aria-label="Type into cloud browser"
              placeholder={
                selectedInput()
                  ? `Type into ${selectedInput()?.label || "selected field"}...`
                  : "Type into focused field..."
              }
              class="h-10 min-w-0 flex-1 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
              value={typeText()}
              onInput={(e) => setTypeText(e.currentTarget.value)}
            />
            <Button
              type="submit"
              size="sm"
              class="h-10 shrink-0 gap-1.5 px-3.5"
              disabled={!typeText() || actionBusy()}
              aria-label="Send text to browser"
            >
              <Send size={14} />
              Send
            </Button>
          </form>
        </div>
      </Show>

      {/* One-Tap Takeover Handoff Footer */}
      <div
        class="flex shrink-0 items-center gap-2 border-t border-border/60 bg-background px-2.5 py-2"
        data-testid="mobile-browser-handoff-footer"
      >
        <Button
          variant="outline"
          size="icon"
          class="size-11 shrink-0"
          aria-label={
            typeBarExpanded() ? "Hide keyboard bar" : "Show keyboard bar"
          }
          aria-pressed={typeBarExpanded() ? "true" : "false"}
          onClick={() => setTypeBarExpanded((open) => !open)}
        >
          <Keyboard size={18} />
        </Button>
        <Button
          class="h-11 min-w-0 flex-1 gap-2 text-sm font-medium"
          aria-label={
            props.handingBack()
              ? "Saving session and handing control back to Ditto"
              : "Save session and hand control back to Ditto"
          }
          aria-busy={props.handingBack() ? "true" : undefined}
          disabled={!props.session() || props.handingBack()}
          onClick={props.onHandBack}
          data-testid="mobile-browser-hand-back"
        >
          <Show when={props.handingBack()} fallback={<Check size={16} />}>
            <Loader2 size={16} class="animate-spin" />
          </Show>
          {props.handingBack() ? "Saving session..." : "Hand back to Ditto"}
        </Button>
      </div>
    </div>
  )
}
