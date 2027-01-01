import { createSignal, createUniqueId, For, onSettled, Show } from "solid-js"
import { Portal } from "@solidjs/web"
import { PanelRightClose, PanelRightOpen } from "lucide-solid"
import { msg, useT } from "@/i18n"
import { headingIndexForFragment } from "@/lib/headingAnchors"
import "./DocumentWorkspace.css"
import type { TiptapEditorHTMLElement } from "@tiptap/core"
import type { JSX } from "@solidjs/web"

interface DocumentHeading {
  element: HTMLElement
  label: string
  level: number
}

/** The outline reads the rendered Markdown, so duplicate titles, inline
 * formatting, setext headings and fenced code follow the editor exactly. */
export default function DocumentWorkspace(props: {
  children: JSX.Element
  controlsHost?: HTMLElement
}) {
  const t = useT()
  const outlineId = createUniqueId()
  const [expanded, setExpanded] = createSignal(false)
  const [narrow, setNarrow] = createSignal(false)
  const [mobileOpen, setMobileOpen] = createSignal(false)
  const [headings, setHeadings] = createSignal<DocumentHeading[]>([])
  const [current, setCurrent] = createSignal<HTMLElement>()
  let outlineToggle: HTMLButtonElement | undefined
  let contentRef: HTMLDivElement | undefined
  let workspaceRef: HTMLDivElement | undefined
  let scrollOwner: HTMLElement | undefined
  let frame = 0
  /** The heading last followed from the outline, and where that left the view. */
  let followed: { element: HTMLElement; scrollTop: number } | undefined
  let outlineChosen = false
  let desktopOutlineDismissable = false

  const updateCurrent = () => {
    if (!scrollOwner) return
    const top = scrollOwner.getBoundingClientRect().top + 32
    const entries = headings()
    // A short last section can't scroll up to the top line. Its heading stays
    // marked until the view moves away from where following it ended.
    if (
      followed &&
      Math.abs(scrollOwner.scrollTop - followed.scrollTop) <= 1 &&
      entries.some((entry) => entry.element === followed?.element)
    ) {
      setCurrent(followed.element)
      return
    }
    followed = undefined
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
      ".artifact-markdown-preview, .document-page"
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
        ".document-content-scroll, .document-read-scroll"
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
  onSettled(() => {
    readHeadings()
    const closeOutline = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing)
        return
      const isNarrowOpen = narrow() && mobileOpen()
      const isDesktopOpen = !narrow() && expanded()
      if (!isNarrowOpen && !isDesktopOpen) return
      if (
        event.target instanceof Element &&
        event.target.closest(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-modal-root]'
        )
      )
        return
      const preview = workspaceRef?.closest(".file-preview")
      if (
        event.target instanceof Node &&
        event.target !== document.body &&
        event.target !== document.documentElement &&
        !(
          workspaceRef?.contains(event.target) ||
          props.controlsHost?.contains(event.target) ||
          preview?.contains(event.target)
        )
      )
        return
      if (isDesktopOpen) {
        const outlineEl = workspaceRef?.querySelector(".document-outline")
        const targetInOutline =
          event.target instanceof Node &&
          (outlineEl?.contains(event.target) ||
            outlineToggle?.contains(event.target))
        if (!desktopOutlineDismissable && !targetInOutline) return
        event.preventDefault()
        event.stopPropagation()
        outlineChosen = true
        desktopOutlineDismissable = false
        setExpanded(false)
        outlineToggle?.focus()
        return
      }
      event.preventDefault()
      event.stopPropagation()
      setMobileOpen(false)
      outlineToggle?.focus()
    }
    document.addEventListener("keydown", closeOutline)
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
    contentRef?.addEventListener("click", followHeadingLink, true)
    return () => {
      contentRef?.removeEventListener("click", followHeadingLink, true)
      document.removeEventListener("keydown", closeOutline)
      observer.disconnect()
      resizeObserver?.disconnect()
      scrollOwner?.removeEventListener("scroll", onScroll)
      if (frame) window.cancelAnimationFrame(frame)
    }
  })
  const navigate = (heading: HTMLElement) => {
    if (!scrollOwner || !contentRef?.contains(heading)) return
    const top =
      scrollOwner.scrollTop +
      heading.getBoundingClientRect().top -
      scrollOwner.getBoundingClientRect().top -
      32
    const editor = heading.closest<HTMLElement>("[contenteditable='true']")
    const tiptap = (editor as TiptapEditorHTMLElement | null)?.editor
    if (tiptap) {
      // Move the editor's own selection first. Given only a DOM selection right
      // after focus, ProseMirror takes one at the very start for a browser reset
      // and scrolls back to the old cursor.
      tiptap.commands.setTextSelection(tiptap.view.posAtDOM(heading, 0))
      tiptap.view.focus()
    } else if (editor) {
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
    // Read it back: the browser stops at the end of the document.
    followed = { element: heading, scrollTop: scrollOwner.scrollTop }
    setCurrent(heading)
  }
  /** A link such as `[Costs](#costs)` goes to that heading in this document.
   * Left alone, it would open Ditto again in a new tab. */
  const followHeadingLink = (event: MouseEvent) => {
    const link =
      event.target instanceof Element ? event.target.closest("a[href]") : null
    const fragment = link?.getAttribute("href") ?? ""
    // While editing, a click on a link only places the cursor.
    if (!fragment.startsWith("#") || link?.closest("[contenteditable='true']"))
      return
    event.preventDefault()
    const entries = headings()
    const index = headingIndexForFragment(
      entries.map((entry) => entry.label),
      fragment
    )
    if (index !== -1) navigate(entries[index].element)
    else if (fragment === "#" || fragment.toLowerCase() === "#top")
      scrollOwner?.scrollTo({ top: 0 })
  }

  const HeadingList = (listProps: {
    onNavigate: (heading: HTMLElement) => void
  }) => (
    <nav aria-label={t(msg("Document outline"))}>
      <Show
        when={headings().length}
        fallback={
          <p class="document-outline-empty">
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

  const OutlineToggle = () => (
    <button
      ref={(element) => {
        outlineToggle = element
      }}
      type="button"
      class="document-outline-toggle document-outline-entry"
      aria-label={
        (narrow() ? mobileOpen() : expanded())
          ? t(msg("Hide document outline"))
          : t(msg("Show document outline"))
      }
      aria-expanded={(narrow() ? mobileOpen() : expanded()) ? "true" : "false"}
      aria-controls={
        (narrow() ? mobileOpen() : expanded()) ? outlineId : undefined
      }
      onClick={() => {
        outlineChosen = true
        if (narrow()) {
          setMobileOpen(!mobileOpen())
        } else {
          const next = !expanded()
          desktopOutlineDismissable = next
          setExpanded(next)
        }
      }}
    >
      <Show
        when={narrow() ? mobileOpen() : expanded()}
        fallback={<PanelRightOpen size={20} aria-hidden="true" />}
      >
        <PanelRightClose size={20} aria-hidden="true" />
      </Show>
    </button>
  )

  return (
    <div
      class={[
        "document-workspace",
        {
          "is-outline-collapsed": !(narrow() ? mobileOpen() : expanded()),
          "is-outline-open": narrow() ? mobileOpen() : expanded(),
          "is-outline-narrow": narrow(),
        },
      ]}
      ref={(element) => {
        workspaceRef = element
      }}
    >
      <Show when={props.controlsHost} fallback={<OutlineToggle />}>
        {(host) => (
          <Portal mount={host()}>
            <OutlineToggle />
          </Portal>
        )}
      </Show>
      <Show when={narrow() ? mobileOpen() : expanded()}>
        <aside
          id={outlineId}
          class="document-outline"
          aria-label={t(msg("Outline"))}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault()
              event.stopPropagation()
              if (narrow()) {
                setMobileOpen(false)
              } else {
                outlineChosen = true
                desktopOutlineDismissable = false
                setExpanded(false)
              }
              ;(
                outlineToggle ??
                props.controlsHost?.querySelector<HTMLButtonElement>("button")
              )?.focus()
            }
          }}
        >
          <div class="document-outline-heading">
            <strong>{t(msg("Outline"))}</strong>
          </div>
          <HeadingList
            onNavigate={(heading) => {
              navigate(heading)
              if (narrow()) setMobileOpen(false)
              else desktopOutlineDismissable = true
            }}
          />
        </aside>
      </Show>
      <div
        class="document-workspace-content"
        ref={(element) => {
          contentRef = element
        }}
      >
        {props.children}
      </div>
    </div>
  )
}
