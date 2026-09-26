import {
  createSignal,
  createUniqueId,
  For,
  type JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { PanelLeftClose, PanelLeftOpen } from "lucide-solid"
import { msg, useT } from "@/i18n"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import "./V2DocumentWorkspace.css"

interface DocumentHeading {
  element: HTMLElement
  label: string
  level: number
}

/** The outline reads the rendered Markdown, so duplicate titles, inline
 * formatting, setext headings and fenced code follow the editor exactly. */
export default function V2DocumentWorkspace(props: { children: JSX.Element }) {
  const t = useT()
  const outlineId = createUniqueId()
  const [expanded, setExpanded] = createSignal(false)
  const [narrow, setNarrow] = createSignal(false)
  const [mobileOpen, setMobileOpen] = createSignal(false)
  let pendingHeading: HTMLElement | undefined
  const [headings, setHeadings] = createSignal<DocumentHeading[]>([])
  const [current, setCurrent] = createSignal<HTMLElement>()
  let contentRef: HTMLDivElement | undefined
  let workspaceRef: HTMLDivElement | undefined
  let scrollOwner: HTMLElement | undefined
  let frame = 0
  let outlineChosen = false

  const updateCurrent = () => {
    if (!scrollOwner) return
    const top = scrollOwner.getBoundingClientRect().top + 32
    const entries = headings()
    let active = entries[0]?.element
    for (const entry of entries) {
      if (entry.element.getBoundingClientRect().top > top) break
      active = entry.element
    }
    setCurrent(active)
  }
  const onScroll = () => {
    if (!frame)
      frame = window.requestAnimationFrame(() => {
        frame = 0
        updateCurrent()
      })
  }
  const readHeadings = () => {
    const document = contentRef?.querySelector<HTMLElement>(
      ".artifact-markdown-preview, .v2-document-page"
    )
    const next = Array.from(
      document?.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6") ?? []
    )
      .filter((element) => !element.closest("pre,code"))
      .map((element) => ({
        element,
        label: (element.textContent ?? "").replace(/\u200b/g, "").trim(),
        level: Number(element.tagName.slice(1)),
      }))
      .filter((entry) => entry.label)
    setHeadings((previous) =>
      next.length === previous.length &&
      next.every(
        (entry, index) =>
          entry.element === previous[index].element &&
          entry.label === previous[index].label &&
          entry.level === previous[index].level
      )
        ? previous
        : next
    )
    const nextScrollOwner =
      document?.closest<HTMLElement>(
        ".v2-document-content-scroll, .v2-document-read-scroll"
      ) ??
      document?.parentElement ??
      undefined
    if (scrollOwner !== nextScrollOwner) {
      scrollOwner?.removeEventListener("scroll", onScroll)
      scrollOwner = nextScrollOwner
      scrollOwner?.addEventListener("scroll", onScroll, { passive: true })
    }
    updateCurrent()
  }
  onMount(() => {
    readHeadings()
    const sizeOutline = () => {
      const width = workspaceRef?.clientWidth ?? 0
      setNarrow(width < 900)
      if (width >= 900) setMobileOpen(false)
      if (!outlineChosen) setExpanded(width >= 1200)
    }
    sizeOutline()
    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(sizeOutline)
    if (workspaceRef) resizeObserver?.observe(workspaceRef)
    const observer = new MutationObserver(readHeadings)
    if (contentRef)
      observer.observe(contentRef, {
        subtree: true,
        childList: true,
        characterData: true,
      })
    onCleanup(() => {
      observer.disconnect()
      resizeObserver?.disconnect()
      scrollOwner?.removeEventListener("scroll", onScroll)
      if (frame) window.cancelAnimationFrame(frame)
    })
  })
  const navigate = (heading: HTMLElement) => {
    if (!scrollOwner || !contentRef?.contains(heading)) return
    const top =
      scrollOwner.scrollTop +
      heading.getBoundingClientRect().top -
      scrollOwner.getBoundingClientRect().top -
      32
    const editor = heading.closest<HTMLElement>("[contenteditable='true']")
    if (editor) {
      editor.focus({ preventScroll: true })
      const range = window.document.createRange()
      range.selectNodeContents(heading)
      range.collapse(true)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
    } else {
      heading.tabIndex = -1
      heading.focus({ preventScroll: true })
    }
    // Never scroll the app shell or its navigation when following an outline.
    scrollOwner.scrollTop = Math.max(0, top)
    setCurrent(heading)
  }

  const HeadingList = (listProps: {
    onNavigate: (heading: HTMLElement) => void
  }) => (
    <nav id={outlineId} aria-label={t(msg("Document outline"))}>
      <Show
        when={headings().length}
        fallback={
          <p class="v2-document-outline-empty">
            {t(msg("Headings will appear here."))}
          </p>
        }
      >
        <ol>
          <For each={headings()}>
            {(heading) => (
              <li>
                <button
                  type="button"
                  style={{ "--heading-depth": Math.max(0, heading.level - 1) }}
                  aria-current={
                    current() === heading.element ? "location" : undefined
                  }
                  onClick={() => listProps.onNavigate(heading.element)}
                >
                  {heading.label}
                </button>
              </li>
            )}
          </For>
        </ol>
      </Show>
    </nav>
  )

  return (
    <div
      class="v2-document-workspace"
      classList={{
        "is-outline-collapsed": narrow() || !expanded(),
        "is-outline-narrow": narrow(),
      }}
      ref={(element) => {
        workspaceRef = element
      }}
    >
      <Show
        when={!narrow()}
        fallback={
          <Popover
            open={mobileOpen()}
            onOpenChange={setMobileOpen}
            placement="bottom-start"
          >
            <PopoverTrigger
              class="v2-document-outline-toggle v2-document-outline-entry"
              aria-label={t(msg("Show document outline"))}
            >
              <PanelLeftOpen size={20} aria-hidden="true" />
            </PopoverTrigger>
            <PopoverPortal mount={getInteractiveOverlayRoot()}>
              <PopoverContent
                class="v2-document-outline-popover"
                aria-label={t(msg("Document outline"))}
                onCloseAutoFocus={(event) => {
                  if (pendingHeading) {
                    event.preventDefault()
                    navigate(pendingHeading)
                    pendingHeading = undefined
                  }
                }}
              >
                <strong>{t(msg("Outline"))}</strong>
                <HeadingList
                  onNavigate={(heading) => {
                    pendingHeading = heading
                    setMobileOpen(false)
                  }}
                />
              </PopoverContent>
            </PopoverPortal>
          </Popover>
        }
      >
        <button
          type="button"
          class="v2-document-outline-toggle v2-document-outline-entry"
          aria-label={
            expanded()
              ? t(msg("Hide document outline"))
              : t(msg("Show document outline"))
          }
          aria-expanded={expanded()}
          aria-controls={outlineId}
          onClick={() => {
            outlineChosen = true
            setExpanded(!expanded())
          }}
        >
          <Show
            when={expanded()}
            fallback={<PanelLeftOpen size={20} aria-hidden="true" />}
          >
            <PanelLeftClose size={20} aria-hidden="true" />
          </Show>
        </button>
        <aside class="v2-document-outline" hidden={!expanded()}>
          <div class="v2-document-outline-heading">{t(msg("Outline"))}</div>
          <HeadingList onNavigate={navigate} />
        </aside>
      </Show>
      <div
        class="v2-document-workspace-content"
        ref={(element) => {
          contentRef = element
        }}
      >
        {props.children}
      </div>
    </div>
  )
}
