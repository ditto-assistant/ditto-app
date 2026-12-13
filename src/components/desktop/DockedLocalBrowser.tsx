import { Maximize2, Minimize2 } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js"
import { FLAG_LOCAL_COMPUTERS } from "@/api/features"
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Globe,
  Lock,
  Plus,
  RefreshCw,
  X,
} from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT } from "@/i18n"
import {
  clampDockedBrowserWidth,
  closeDockedBrowser,
  DOCKED_BROWSER_MIN_WIDTH,
  dockedBrowserInitialUrl,
  dockedBrowserOpen,
  dockedBrowserOpenRequest,
  dockedBrowserWidth,
  persistDockedBrowserWidth,
  setDockedBrowserPending,
  setDockedBrowserWidth,
} from "@/lib/dockedBrowserState"
import { toast } from "@/lib/toast"
import type {
  DesktopLocalBrowserDockRect,
  DesktopLocalBrowserDockStatus,
  DesktopLocalBrowserDockTab,
} from "@/types/desktop"

function formatTabLabel(
  tab: DesktopLocalBrowserDockTab,
  fallback: string
): string {
  const title = tab.title?.trim()
  if (title) return title
  const rawUrl = tab.url?.trim()
  if (!rawUrl || rawUrl === "about:blank") return fallback
  try {
    return new URL(rawUrl).hostname || rawUrl
  } catch {
    return rawUrl
  }
}

function isSecureUrl(url: string): boolean {
  return url.startsWith("https://")
}

/**
 * Docked local Chrome host panel inside Ditto Desktop (DITTO-3578 stage 1).
 *
 * Renders Ditto's own tab strip and navigation toolbar wired to Chrome over
 * the BrowserRuntime CDP pipe, and measures its content stage rect so the main
 * process `DockController` keeps the borderless `--app` Chrome window aligned.
 * Strictly gated behind the `local_computers` feature flag (default OFF).
 */
export default function DockedLocalBrowser(
  props: {
    expanded?: boolean
    nativeChat?: boolean
    compactChat?: boolean
    onExpand?: (value: boolean) => void
  } = {}
) {
  const t = useT()
  const localComputersFlag = useFeature(FLAG_LOCAL_COMPUTERS)

  const api = () =>
    typeof window !== "undefined"
      ? window.dittoDesktop?.localBrowser
      : undefined

  const isVisible = createMemo(
    () =>
      localComputersFlag() && Boolean(api()?.dockOpen) && dockedBrowserOpen()
  )

  const [dockStatus, setDockStatus] =
    createSignal<DesktopLocalBrowserDockStatus | null>(null)
  const [urlDraft, setUrlDraft] = createSignal("")
  const [urlFocused, setUrlFocused] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null)
  const [resizing, setResizing] = createSignal(false)

  let stageRef: HTMLDivElement | undefined
  let urlInputRef: HTMLInputElement | undefined
  const tabButtonRefs = new Map<string, HTMLButtonElement>()
  let lastReportedRect: DesktopLocalBrowserDockRect | null = null
  let lastHandledOpenRequest = 0
  let dockLaunchInFlight = false
  let resizeStartX = 0
  let resizeStartWidth = untrack(dockedBrowserWidth)

  const activeTab = createMemo<DesktopLocalBrowserDockTab | null>(() => {
    const st = dockStatus()
    if (!st || st.tabs.length === 0) return null
    return (
      st.tabs.find((tab) => tab.targetId === st.activeTargetId) ??
      st.tabs.find((tab) => tab.active) ??
      st.tabs[0] ??
      null
    )
  })

  // Keep the URL input synced with the active tab unless the user is editing it.
  createEffect(
    () => activeTab()?.url ?? "",
    (activeUrl) => {
      if (!untrack(urlFocused)) {
        setUrlDraft(activeUrl === "about:blank" ? "" : activeUrl)
      }
    }
  )

  const measureStageRect = (): DesktopLocalBrowserDockRect | null => {
    if (!stageRef) return null
    const rect = stageRef.getBoundingClientRect()
    if (
      !Number.isFinite(rect.x) ||
      !Number.isFinite(rect.y) ||
      !Number.isFinite(rect.width) ||
      !Number.isFinite(rect.height)
    ) {
      return null
    }
    return {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    }
  }

  const pushStageRect = (force = false) => {
    const browserApi = api()
    if (!browserApi?.dockSetRect) return
    const measured = measureStageRect()
    if (!measured || measured.width < 100 || measured.height < 100) return
    if (
      !force &&
      lastReportedRect &&
      lastReportedRect.x === measured.x &&
      lastReportedRect.y === measured.y &&
      lastReportedRect.width === measured.width &&
      lastReportedRect.height === measured.height
    ) {
      return
    }
    lastReportedRect = measured
    void browserApi.dockSetRect(measured).catch(() => {})
  }

  const openOrReopenDocked = async (initialUrl = "") => {
    const browserApi = api()
    if (!browserApi?.dockOpen) {
      setDockedBrowserPending(false)
      return
    }
    setBusy(true)
    setDockedBrowserPending(true)
    dockLaunchInFlight = true
    setErrorMessage(null)
    try {
      const contentRect = measureStageRect() ?? undefined
      if (contentRect) lastReportedRect = contentRect
      const res = await browserApi.dockOpen({
        ...(initialUrl ? { initialUrl } : {}),
        ...(contentRect ? { contentRect } : {}),
      })
      if (res?.ok) {
        setDockStatus(res.value)
      } else {
        const msgText =
          res?.error || t(msg("Could not open docked Ditto Browser."))
        setErrorMessage(msgText)
        toast.error(msgText)
      }
    } catch {
      const msgText = t(msg("Could not open docked Ditto Browser."))
      setErrorMessage(msgText)
      toast.error(msgText)
    } finally {
      dockLaunchInFlight = false
      setBusy(false)
      setDockedBrowserPending(false)
    }
  }

  const handleUndock = async () => {
    const browserApi = api()
    if (!browserApi?.dockUndock || busy()) return
    setBusy(true)
    setErrorMessage(null)
    try {
      const res = await browserApi.dockUndock({ persistPreference: false })
      if (res?.ok) {
        setDockStatus(res.value)
        closeDockedBrowser()
      } else {
        const msgText = res?.error || t(msg("Could not undock Ditto Browser."))
        setErrorMessage(msgText)
        toast.error(msgText)
      }
    } catch {
      const msgText = t(msg("Could not undock Ditto Browser."))
      setErrorMessage(msgText)
      toast.error(msgText)
    } finally {
      setBusy(false)
    }
  }

  const handleClose = async () => {
    const browserApi = api()
    if (busy()) return
    if (!browserApi?.dockClose) {
      const msgText = t(msg("Could not close Ditto Browser."))
      setErrorMessage(msgText)
      toast.error(msgText)
      return
    }
    setBusy(true)
    setErrorMessage(null)
    try {
      const res = await browserApi.dockClose()
      if (!res?.ok) {
        const msgText = res?.error || t(msg("Could not close Ditto Browser."))
        setErrorMessage(msgText)
        toast.error(msgText)
        return
      }
      setDockStatus(res.value)
      closeDockedBrowser()
    } catch {
      const msgText = t(msg("Could not close Ditto Browser."))
      setErrorMessage(msgText)
      toast.error(msgText)
    } finally {
      setBusy(false)
    }
  }

  const runNavAction = async (
    op: () => Promise<
      | { ok: true; value: DesktopLocalBrowserDockStatus }
      | { ok: false; code: string; error?: string }
      | undefined
    >,
    fallbackError: string
  ) => {
    if (busy()) return
    setBusy(true)
    setErrorMessage(null)
    try {
      const res = await op()
      if (res?.ok) {
        setDockStatus(res.value)
      } else if (res && !res.ok) {
        const msgText = res.error || fallbackError
        setErrorMessage(msgText)
        toast.error(msgText)
      }
    } catch {
      setErrorMessage(fallbackError)
      toast.error(fallbackError)
    } finally {
      setBusy(false)
    }
  }

  const handleNavigateSubmit = (event: SubmitEvent) => {
    event.preventDefault()
    const raw = (urlInputRef?.value ?? urlDraft()).trim()
    const browserApi = api()
    if (!raw || !browserApi?.dockNavigate) return
    setUrlDraft(raw)
    urlInputRef?.blur()
    void runNavAction(
      () => browserApi.dockNavigate!(raw, activeTab()?.targetId),
      t(msg("Could not navigate to that address."))
    )
  }

  const handleBack = () => {
    const browserApi = api()
    if (!browserApi?.dockBack || !dockStatus()?.canGoBack) return
    void runNavAction(
      () => browserApi.dockBack!(activeTab()?.targetId),
      t(msg("Could not go back."))
    )
  }

  const handleForward = () => {
    const browserApi = api()
    if (!browserApi?.dockForward || !dockStatus()?.canGoForward) return
    void runNavAction(
      () => browserApi.dockForward!(activeTab()?.targetId),
      t(msg("Could not go forward."))
    )
  }

  const handleReload = () => {
    const browserApi = api()
    if (!browserApi?.dockReload) return
    void runNavAction(
      () => browserApi.dockReload!(activeTab()?.targetId),
      t(msg("Could not reload the page."))
    )
  }

  const handleNewTab = () => {
    const browserApi = api()
    if (!browserApi?.dockNewTab) return
    void runNavAction(
      () => browserApi.dockNewTab!(""),
      t(msg("Could not open a new tab."))
    )
  }

  const handleActivateTab = (targetId: string) => {
    const browserApi = api()
    if (!browserApi?.dockActivateTab || !targetId) return
    void runNavAction(
      () => browserApi.dockActivateTab!(targetId),
      t(msg("Could not switch tab."))
    )
  }

  const handleTabKeyDown = (event: KeyboardEvent, currentIndex: number) => {
    const tabs = dockStatus()?.tabs ?? []
    if (tabs.length === 0) return
    let nextIndex = -1
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % tabs.length
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + tabs.length) % tabs.length
    } else if (event.key === "Home") {
      nextIndex = 0
    } else if (event.key === "End") {
      nextIndex = tabs.length - 1
    } else {
      return
    }
    event.preventDefault()
    const nextTab = tabs[nextIndex]
    if (!nextTab) return
    tabButtonRefs.get(nextTab.targetId)?.focus()
    if (nextTab.targetId !== dockStatus()?.activeTargetId) {
      handleActivateTab(nextTab.targetId)
    }
  }

  const handleCloseTab = (event: MouseEvent, targetId: string) => {
    event.stopPropagation()
    const browserApi = api()
    if (!browserApi?.dockCloseTab || !targetId) return
    void runNavAction(
      () => browserApi.dockCloseTab!(targetId),
      t(msg("Could not close tab."))
    )
  }

  const handleUrlFocus = () => {
    setUrlFocused(true)
    void api()
      ?.dockSetInputFocus?.(true)
      ?.catch(() => {})
  }

  const handleUrlBlur = () => {
    setUrlFocused(false)
    void api()
      ?.dockSetInputFocus?.(false)
      ?.catch(() => {})
  }

  const handleUrlKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      const currentUrl = activeTab()?.url ?? ""
      setUrlDraft(currentUrl === "about:blank" ? "" : currentUrl)
      urlInputRef?.blur()
    }
  }

  const beginResize = (
    event: PointerEvent & { currentTarget: HTMLElement }
  ) => {
    event.preventDefault()
    resizeStartX = event.clientX
    resizeStartWidth = dockedBrowserWidth()
    setResizing(true)
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  const updateResize = (event: PointerEvent) => {
    if (!resizing()) return
    const delta = resizeStartX - event.clientX
    setDockedBrowserWidth(resizeStartWidth + delta, { persist: false })
    pushStageRect()
  }

  const finishResize = (
    event: PointerEvent & { currentTarget: HTMLElement }
  ) => {
    if (!resizing()) return
    setResizing(false)
    event.currentTarget.releasePointerCapture?.(event.pointerId)
    persistDockedBrowserWidth(dockedBrowserWidth())
    pushStageRect(true)
  }

  const handleResizerKeyDown = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 64 : 16
    if (event.key === "ArrowLeft") {
      setDockedBrowserWidth(dockedBrowserWidth() + step)
    } else if (event.key === "ArrowRight") {
      setDockedBrowserWidth(dockedBrowserWidth() - step)
    } else if (event.key === "Home") {
      setDockedBrowserWidth(DOCKED_BROWSER_MIN_WIDTH)
    } else if (event.key === "End") {
      setDockedBrowserWidth(clampDockedBrowserWidth(Number.MAX_SAFE_INTEGER))
    } else {
      return
    }
    event.preventDefault()
    pushStageRect(true)
  }

  createEffect(
    () => (isVisible() ? dockedBrowserOpenRequest() : 0),
    (requestSeq) => {
      if (requestSeq > 0 && requestSeq !== lastHandledOpenRequest) {
        lastHandledOpenRequest = requestSeq
        void openOrReopenDocked(untrack(dockedBrowserInitialUrl))
      }
    }
  )

  onSettled(() => {
    const browserApi = api()
    if (!browserApi || !isVisible()) return

    const cleanups: (() => void)[] = []
    if (browserApi.onDockStatus) {
      cleanups.push(
        browserApi.onDockStatus((next) => {
          setDockStatus(next)
          if (next.mode === "undocked") {
            closeDockedBrowser()
          }
        })
      )
    }

    const onWindowResize = () => {
      setDockedBrowserWidth(clampDockedBrowserWidth(dockedBrowserWidth()), {
        persist: false,
      })
      pushStageRect(true)
    }
    window.addEventListener("resize", onWindowResize)
    cleanups.push(() => window.removeEventListener("resize", onWindowResize))

    let observer: ResizeObserver | undefined
    if (stageRef && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => pushStageRect())
      observer.observe(stageRef)
      cleanups.push(() => observer?.disconnect())
    }

    return () => {
      void browserApi.dockSetInputFocus?.(false)?.catch(() => {})
      for (const dispose of cleanups) dispose()
    }
  })

  onCleanup(() => {
    setDockedBrowserPending(false)
    const browserApi = api()
    void browserApi?.dockSetInputFocus?.(false)?.catch(() => {})
    const mode = untrack(dockStatus)?.mode
    if (
      mode === "docked" ||
      mode === "docking" ||
      (dockLaunchInFlight && mode !== "undocked" && mode !== "idle")
    ) {
      closeDockedBrowser()
      void browserApi
        ?.dockUndock?.({ persistPreference: false })
        ?.catch(() => {})
    }
  })

  const showMacFullscreenNotice = createMemo(() => {
    const st = dockStatus()
    return Boolean(st?.docked && st.hostFullScreen && st.platform === "darwin")
  })

  const showClosedByUserState = createMemo(
    () => dockStatus()?.mode === "closed_by_user"
  )

  const showErrorState = createMemo(() => dockStatus()?.mode === "error")

  return (
    <Show when={isVisible()}>
      <aside
        id={props.nativeChat ? "main-content" : undefined}
        tabindex={props.nativeChat ? -1 : undefined}
        class="fixed inset-y-0 right-0 z-30 flex min-w-0 flex-col border-l border-border bg-background shadow-lg"
        style={{
          width: props.expanded ? "100%" : `${dockedBrowserWidth()}px`,
          "z-index": props.expanded ? 45 : undefined,
          "padding-bottom":
            props.expanded && !props.nativeChat
              ? props.compactChat
                ? "60px"
                : "min(42dvh, 400px)"
              : undefined,
        }}
        aria-label={t(msg("Docked Ditto Browser"))}
        data-testid="docked-local-browser"
      >
        <Show when={!props.expanded}>
          <div
            class="absolute inset-y-0 left-0 z-10 w-1.5 cursor-col-resize hover:bg-primary/25 focus-visible:bg-primary/40 focus-visible:outline-none"
            role="separator"
            aria-orientation="vertical"
            aria-label={t(msg("Resize docked browser"))}
            aria-valuemin={DOCKED_BROWSER_MIN_WIDTH}
            aria-valuemax={clampDockedBrowserWidth(Number.MAX_SAFE_INTEGER)}
            aria-valuenow={dockedBrowserWidth()}
            tabindex={0}
            data-testid="docked-browser-resizer"
            onKeyDown={handleResizerKeyDown}
            onPointerDown={beginResize}
            onPointerMove={updateResize}
            onPointerUp={finishResize}
            onPointerCancel={finishResize}
          />
        </Show>
        {/* Tab strip */}
        <div
          class="flex h-10 shrink-0 items-center gap-1 border-b border-border/70 bg-muted/40 px-2"
          data-testid="docked-browser-tab-strip"
        >
          <div
            class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
            role="tablist"
            aria-label={t(msg("Browser tabs"))}
          >
            <For each={dockStatus()?.tabs ?? []}>
              {(tab, index) => {
                const isActive = () =>
                  tab.targetId === dockStatus()?.activeTargetId || tab.active
                const label = () => formatTabLabel(tab, t(msg("New Tab")))
                onCleanup(() => {
                  tabButtonRefs.delete(tab.targetId)
                })
                return (
                  <div
                    class={`group flex max-w-[180px] min-w-[96px] shrink-0 items-center gap-0.5 rounded-md border px-1.5 py-1 text-xs transition-colors ${
                      isActive()
                        ? "border-border bg-background font-medium text-foreground shadow-2xs"
                        : "border-transparent bg-transparent text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                    }`}
                  >
                    <button
                      ref={(el) => {
                        tabButtonRefs.set(tab.targetId, el)
                      }}
                      type="button"
                      role="tab"
                      tabindex={isActive() ? 0 : -1}
                      aria-selected={isActive() ? "true" : "false"}
                      data-testid={`docked-tab-${tab.targetId}`}
                      class="flex min-w-0 flex-1 items-center gap-1.5 rounded-xs text-left outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      title={tab.title || tab.url || label()}
                      onClick={() => handleActivateTab(tab.targetId)}
                      onKeyDown={(e) => handleTabKeyDown(e, index())}
                    >
                      <Globe
                        class="h-3.5 w-3.5 shrink-0 opacity-70"
                        aria-hidden="true"
                      />
                      <span class="min-w-0 flex-1 truncate">{label()}</span>
                    </button>
                    <button
                      type="button"
                      class="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground opacity-70 hover:bg-muted hover:text-foreground hover:opacity-100"
                      aria-label={t(msg("Close {{title}}"), { title: label() })}
                      data-testid={`docked-tab-close-${tab.targetId}`}
                      onClick={(e) => handleCloseTab(e, tab.targetId)}
                    >
                      <X class="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                )
              }}
            </For>
            <button
              type="button"
              class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
              aria-label={t(msg("New tab"))}
              title={t(msg("New tab"))}
              disabled={busy() || !dockStatus()?.docked}
              data-testid="docked-browser-new-tab"
              onClick={handleNewTab}
            >
              <Plus class="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div class="flex shrink-0 items-center gap-1 pl-1">
            <Show when={props.onExpand}>
              <button
                type="button"
                class="grid h-9 w-9 place-items-center rounded-md hover:bg-muted"
                aria-label={
                  props.expanded
                    ? t(msg("Exit full view"))
                    : t(msg("Expand browser"))
                }
                onClick={() => props.onExpand?.(!props.expanded)}
              >
                {props.expanded ? (
                  <Minimize2 size={16} />
                ) : (
                  <Maximize2 size={16} />
                )}
              </button>
            </Show>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              class="h-7 px-2 text-xs"
              disabled={busy()}
              title={t(msg("Open in separate Chrome window"))}
              data-testid="docked-browser-undock"
              onClick={() => void handleUndock()}
            >
              <ExternalLink class="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              <T>Undock</T>
            </Button>
            <button
              type="button"
              class="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
              aria-label={t(msg("Close docked browser"))}
              title={t(msg("Close docked browser"))}
              disabled={busy()}
              data-testid="docked-browser-close"
              onClick={() => void handleClose()}
            >
              <X class="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Navigation toolbar */}
        <div
          class="flex h-11 shrink-0 items-center gap-1.5 border-b border-border/70 bg-background px-2"
          data-testid="docked-browser-toolbar"
        >
          <button
            type="button"
            class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-35"
            aria-label={t(msg("Back"))}
            title={t(msg("Back"))}
            disabled={
              busy() || !dockStatus()?.docked || !dockStatus()?.canGoBack
            }
            data-testid="docked-browser-back"
            onClick={handleBack}
          >
            <ArrowLeft class="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-35"
            aria-label={t(msg("Forward"))}
            title={t(msg("Forward"))}
            disabled={
              busy() || !dockStatus()?.docked || !dockStatus()?.canGoForward
            }
            data-testid="docked-browser-forward"
            onClick={handleForward}
          >
            <ArrowRight class="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-35"
            aria-label={t(msg("Reload"))}
            title={t(msg("Reload"))}
            disabled={busy() || !dockStatus()?.docked}
            data-testid="docked-browser-reload"
            onClick={handleReload}
          >
            <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <form
            class="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-border/80 bg-muted/35 px-2.5 py-1 focus-within:border-primary/60 focus-within:bg-background"
            onSubmit={handleNavigateSubmit}
          >
            <Show
              when={isSecureUrl(activeTab()?.url ?? "")}
              fallback={
                <Globe
                  class="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              }
            >
              <Lock
                class="h-3.5 w-3.5 shrink-0 text-emerald-500"
                aria-hidden="true"
              />
            </Show>
            <input
              ref={(el) => {
                urlInputRef = el
              }}
              type="text"
              value={urlDraft()}
              onInput={(e) => setUrlDraft(e.currentTarget.value)}
              onFocus={handleUrlFocus}
              onBlur={handleUrlBlur}
              onKeyDown={handleUrlKeyDown}
              placeholder={t(msg("Search or enter website URL"))}
              aria-label={t(msg("Browser address bar"))}
              disabled={!dockStatus()?.docked}
              class="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
              data-testid="docked-browser-url-input"
            />
          </form>
        </div>

        <Show when={showMacFullscreenNotice()}>
          <div
            class="flex items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-foreground"
            role="status"
            data-testid="docked-browser-fullscreen-notice"
          >
            <span>
              <T>
                macOS fullscreen Spaces cannot overlay a docked Chrome window.
                Exit fullscreen or undock Chrome.
              </T>
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              class="h-6 shrink-0 px-2 text-xs"
              onClick={() => void handleUndock()}
            >
              <T>Undock</T>
            </Button>
          </div>
        </Show>

        <Show when={errorMessage()}>
          {(err) => (
            <div
              class="flex items-center gap-2 border-b border-destructive/30 bg-destructive/10 px-3 py-1.5 text-xs text-destructive"
              role="alert"
              data-testid="docked-browser-error"
            >
              <AlertCircle class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span class="min-w-0 flex-1 truncate">{err()}</span>
            </div>
          )}
        </Show>

        {/* Content stage tracked by main-process DockController */}
        <div
          ref={(el) => {
            stageRef = el
          }}
          class="relative flex min-h-0 flex-1 items-center justify-center bg-muted/20"
          data-testid="docked-browser-stage"
        >
          <Show
            when={showClosedByUserState()}
            fallback={
              <Show
                when={showErrorState()}
                fallback={
                  <p class="select-none px-6 text-center text-xs text-muted-foreground">
                    {dockStatus()?.mode === "docking" ? (
                      <T>Starting docked Ditto Browser…</T>
                    ) : (
                      <T>
                        Ditto Browser is docked here. Use Undock above to switch
                        to a standalone Chrome window.
                      </T>
                    )}
                  </p>
                }
              >
                <div
                  class="flex max-w-xs flex-col items-center gap-3 rounded-xl border border-border bg-card p-5 text-center shadow-xs"
                  data-testid="docked-browser-error-card"
                >
                  <AlertCircle
                    class="h-6 w-6 text-destructive"
                    aria-hidden="true"
                  />
                  <div class="space-y-1">
                    <p class="text-sm font-medium text-foreground">
                      <T>Could not dock Ditto Browser</T>
                    </p>
                    <p class="text-xs text-muted-foreground">
                      {dockStatus()?.error ||
                        t(
                          msg(
                            "Retry docking or open Chrome in a separate window."
                          )
                        )}
                    </p>
                  </div>
                  <div class="flex flex-wrap justify-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy()}
                      onClick={() => void openOrReopenDocked()}
                    >
                      <T>Retry</T>
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy()}
                      onClick={() => void handleUndock()}
                    >
                      <T>Open standalone</T>
                    </Button>
                  </div>
                </div>
              </Show>
            }
          >
            <div
              class="flex max-w-xs flex-col items-center gap-3 rounded-xl border border-border bg-card p-5 text-center shadow-xs"
              data-testid="docked-browser-closed-card"
            >
              <Globe class="h-6 w-6 text-muted-foreground" aria-hidden="true" />
              <div class="space-y-1">
                <p class="text-sm font-medium text-foreground">
                  <T>Chrome window closed</T>
                </p>
                <p class="text-xs text-muted-foreground">
                  <T>
                    The docked Chrome window was closed. Reopen it here or close
                    this pane.
                  </T>
                </p>
              </div>
              <div class="flex flex-wrap justify-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy()}
                  data-testid="docked-browser-reopen"
                  onClick={() => void openOrReopenDocked()}
                >
                  <T>Reopen docked browser</T>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy()}
                  onClick={() => closeDockedBrowser()}
                >
                  <T>Close pane</T>
                </Button>
              </div>
            </div>
          </Show>
        </div>
      </aside>
    </Show>
  )
}
