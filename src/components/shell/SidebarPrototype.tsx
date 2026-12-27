/**
 * MOCKUP ONLY (never merged): phone sidebar options, chosen with `?sidebar=`.
 *
 *   today  the shipped agents home and its back chevron
 *   cover  full-width panel over the chat, closed from the same corner
 *   push   the chat slides aside and stays in view; follows the finger
 *   rail   a slim strip of agents beside a chat that stays usable
 *
 * Every option keeps its panel mounted, so opening only moves it.
 */
import { createSignal, For, Loading, onSettled, Show } from "solid-js"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import BotSidebar from "./BotSidebar"
import { BrandIcon, type IconName } from "./Brand"
import StudioSidebar, { StudioAccount } from "./StudioSidebar"
import { SidebarSpaceSwitcher } from "./WorkspaceStrip"
import "./SidebarPrototype.css"

export type SidebarVariant = "cover" | "push" | "rail"
export const PROTOTYPE_MOTION_MS = 220

export function sidebarVariant(): SidebarVariant | null {
  if (typeof window === "undefined") return null
  const value = new URLSearchParams(window.location.search).get("sidebar")
  return value === "cover" || value === "push" || value === "rail"
    ? value
    : null
}

/**
 * Follow a horizontal drag, moving the layers directly so no component re-renders while a finger moves.
 */
export function followSidebarDrag(
  shell: HTMLElement,
  isOpen: () => boolean,
  settle: (open: boolean) => void
): () => void {
  let start: { x: number; y: number; t: number; from: number } | null = null
  let dragging = false
  let progress = 0
  const width = () =>
    shell.querySelector<HTMLElement>(".proto-nav")?.offsetWidth || 1
  // Inline transforms on the three moving layers, never an inherited value.
  const place = (at: number | null) => {
    const nav = shell.querySelector<HTMLElement>(".proto-nav")
    const stage = shell.querySelector<HTMLElement>(".shell-stage")
    const dismiss = shell.querySelector<HTMLElement>(".proto-dismiss")
    const x = at === null ? 0 : at * width()
    if (nav)
      nav.style.transform =
        at === null ? "" : `translate3d(${x - width()}px, 0, 0)`
    if (stage)
      stage.style.transform = at === null ? "" : `translate3d(${x}px, 0, 0)`
    if (dismiss) {
      dismiss.style.transform = at === null ? "" : `translate3d(${x}px, 0, 0)`
      dismiss.style.opacity = at === null ? "" : String(at)
    }
  }
  const down = (event: TouchEvent) => {
    const touch = event.touches[0]
    if (!touch || event.touches.length > 1) return
    start = {
      x: touch.clientX,
      y: touch.clientY,
      t: event.timeStamp,
      from: isOpen() ? 1 : 0,
    }
    dragging = false
  }
  const move = (event: TouchEvent) => {
    const touch = event.touches[0]
    if (!start || !touch) return
    const dx = touch.clientX - start.x
    const dy = touch.clientY - start.y
    if (!dragging) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
        start = null
        return
      }
      if (Math.abs(dx) < 10 || (start.from ? dx > 0 : dx < 0)) return
      dragging = true
      shell.dataset.protoDragging = "true"
    }
    event.preventDefault()
    progress = Math.min(1, Math.max(0, start.from + dx / width()))
    place(progress)
  }
  const up = (event: TouchEvent) => {
    if (start && dragging) {
      const touch = event.changedTouches[0]
      const speed =
        ((touch?.clientX ?? start.x) - start.x) /
        Math.max(1, event.timeStamp - start.t)
      delete shell.dataset.protoDragging
      place(null)
      settle(Math.abs(speed) > 0.4 ? speed > 0 : progress > 0.5)
    }
    start = null
    dragging = false
  }
  shell.addEventListener("touchstart", down, { passive: true })
  shell.addEventListener("touchmove", move, { passive: false })
  shell.addEventListener("touchend", up)
  shell.addEventListener("touchcancel", up)
  return () => {
    shell.removeEventListener("touchstart", down)
    shell.removeEventListener("touchmove", move)
    shell.removeEventListener("touchend", up)
    shell.removeEventListener("touchcancel", up)
  }
}

export default function SidebarPrototype(props: {
  variant: SidebarVariant
  open: boolean
  /** The slide has finished; accessibility state may now restyle the panel. */
  settled: boolean
  onClose: () => void
  onSearch: () => void
}) {
  // Built once the first screen has painted, then kept.
  const [built, setBuilt] = createSignal(false)
  onSettled(() => {
    const timer = setTimeout(() => setBuilt(true), 300)
    return () => clearTimeout(timer)
  })
  const navigated = () => {
    if (props.variant !== "rail") props.onClose()
  }
  return (
    <>
      <nav
        id="proto-nav"
        class={`proto-nav is-${props.variant}`}
        aria-label="Sidebar"
        aria-hidden={props.open || props.settled ? undefined : "true"}
      >
        <button
          type="button"
          class="studio-icon-button proto-toggle"
          aria-label="Close sidebar"
          onClick={() => props.onClose()}
        >
          <BrandIcon name={props.variant === "cover" ? "close" : "sidebar"} />
        </button>
        <Show when={built()}>
          <Show
            when={props.variant === "cover"}
            fallback={
              <StudioSidebar
                collapsed={props.variant === "rail"}
                rail={props.variant === "rail"}
                onNavigate={navigated}
              />
            }
          >
            <CoverPanel onNavigate={navigated} onSearch={props.onSearch} />
          </Show>
        </Show>
      </nav>
      <Show when={props.variant === "push"}>
        <button
          type="button"
          class="proto-dismiss"
          aria-label="Back to chat"
          tabindex={props.open ? 0 : -1}
          onClick={() => props.onClose()}
        />
      </Show>
    </>
  )
}

function CoverPanel(props: { onNavigate: () => void; onSearch: () => void }) {
  const surfaces = useSurfaceCoordinator()
  const [more, setMore] = createSignal(false)
  type Row = { icon: IconName; label: string; open: () => void }
  const rows: Row[] = [
    {
      icon: "docs-folder",
      label: "Library",
      open: () => surfaces.openPrimary("files"),
    },
    { icon: "code-mode", label: "Code", open: () => surfaces.openCode() },
    {
      icon: "memory-settings",
      label: "Memories",
      open: () => surfaces.openMemories(),
    },
    {
      icon: "plug",
      label: "Connect apps",
      open: () => surfaces.openSettings("apps"),
    },
  ]
  const extra: Row[] = [
    {
      icon: "temporary-chat",
      label: "Temporary chat",
      open: () => surfaces.openTemporaryChats(),
    },
    { icon: "folder", label: "Archive", open: () => surfaces.openArchive() },
  ]
  const Item = (item: { row: Row }) => (
    <button
      type="button"
      class="proto-row"
      onClick={() => {
        item.row.open()
        props.onNavigate()
      }}
    >
      <BrandIcon name={item.row.icon} size={20} />
      <span>{item.row.label}</span>
    </button>
  )
  return (
    <div class="studio-sidebar proto-cover">
      <header class="proto-cover__head">
        <SidebarSpaceSwitcher onNavigate={props.onNavigate} />
      </header>
      <button
        type="button"
        class="proto-search"
        onClick={() => props.onSearch()}
      >
        <BrandIcon name="search" size={18} />
        <span>Search</span>
      </button>
      <div class="studio-sidebar-scroll">
        <For each={rows}>{(row) => <Item row={row} />}</For>
        <Show
          when={more()}
          fallback={
            <button
              type="button"
              class="proto-row"
              onClick={() => setMore(true)}
            >
              <span class="proto-more" aria-hidden="true">
                •••
              </span>
              <span>More</span>
            </button>
          }
        >
          <For each={extra}>{(row) => <Item row={row} />}</For>
        </Show>
        <Loading fallback={null}>
          <BotSidebar onNavigate={props.onNavigate} />
        </Loading>
      </div>
      <footer class="proto-cover__foot">
        <Loading fallback={null}>
          <StudioAccount onNavigate={props.onNavigate} />
        </Loading>
      </footer>
    </div>
  )
}
