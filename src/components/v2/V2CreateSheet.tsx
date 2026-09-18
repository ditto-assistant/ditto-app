import { createSignal, For, type JSX, onCleanup, onMount, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import { V2Icon, type V2IconName } from "@/components/v2/V2Brand"
import V2NewAgentSheet from "@/components/v2/V2NewAgentSheet"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"
import { msg, useT } from "@/i18n"

interface CreateAction {
  id: "chat" | "agent" | "file" | "upload" | "friend" | "connection"
  label: string
  description: string
  icon: V2IconName
}

const createActions: CreateAction[] = [
  {
    id: "chat",
    label: "New chat",
    description: "A new conversation with Main Ditto",
    icon: "chat-plus",
  },
  {
    id: "agent",
    label: msg("New Ditto"),
    description: msg("An assistant with its own context and chats"),
    icon: "bot",
  },
  {
    id: "file",
    label: "New file",
    description: "Create a blank editable document",
    icon: "doc",
  },
  {
    id: "upload",
    label: "Upload",
    description: "Choose files from this device",
    icon: "folder",
  },
  {
    id: "friend",
    label: "Invite friend",
    description: "Find a real Ditto profile",
    icon: "people",
  },
  {
    id: "connection",
    label: "Connection",
    description: "Manage connected apps and services",
    icon: "bolt",
  },
]

export default function V2CreateControl(props: {
  /**
   * "sidebar" is the labelled pill the desktop and mobile sidebars carry.
   * "compact" is the icon-only button in the mobile drawer's directory
   * toolbar. Both entry points open the same full action sheet.
   */
  variant?: "sidebar" | "compact"
  onNavigate?: () => void
}) {
  const [open, setOpen] = createSignal(false)
  const [newAgentOpen, setNewAgentOpen] = createSignal(false)
  const surfaces = useSurfaceCoordinator()
  const files = useV2FilesDirectory()
  const isCompact = () => props.variant === "compact"
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let triggerRef: HTMLButtonElement | undefined

  const close = (): void => {
    setOpen(false)
    requestAnimationFrame(() => triggerRef?.focus({ preventScroll: true }))
  }

  const closeNewAgent = (): void => {
    setNewAgentOpen(false)
    requestAnimationFrame(() => triggerRef?.focus({ preventScroll: true }))
  }

  const choose = (action: CreateAction["id"]): void => {
    setOpen(false)
    switch (action) {
      case "chat":
        surfaces.openNewChat()
        break
      case "agent":
        setNewAgentOpen(true)
        break
      case "file":
        files.showCreate()
        break
      case "upload":
        files.openUploadPicker()
        break
      case "friend":
        surfaces.openFriends("explore")
        break
      case "connection":
        surfaces.openSettings("apps")
        break
    }
    // Agent creation owns a second sheet. Keep its drawer owner mounted until
    // success; other actions have already navigated to their destination.
    if (action !== "agent") props.onNavigate?.()
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        class="v2-create-control"
        classList={{
          "is-labelled": !isCompact(),
          "is-compact": isCompact(),
        }}
        aria-label="Create"
        aria-haspopup="dialog"
        aria-expanded={open()}
        aria-controls="v2-create-sheet"
        onClick={() => setOpen(true)}
      >
        <V2Icon name="sidebar-create" />
        <Show when={!isCompact()}>
          <span>Create</span>
        </Show>
      </button>

      <Show when={open()}>
        <V2CreateSheet
          owner={triggerRef?.closest<HTMLElement>(
            ".v2-mobile-sidebar, .v2-desktop-context-pane"
          )}
          onClose={close}
          onChoose={choose}
        />
      </Show>

      <Show when={newAgentOpen()}>
        <V2NewAgentSheet onClose={closeNewAgent} onCreated={props.onNavigate} />
      </Show>
    </>
  )
}

function V2CreateSheet(props: {
  owner?: HTMLElement | null
  onClose: () => void
  onChoose: (action: CreateAction["id"]) => void
}) {
  const t = useT()
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let panelRef: HTMLDivElement | undefined
  // Keep the portal's modal isolation while fitting the card that opened it.
  // Standalone Create controls retain their responsive sheet presentation.
  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)
  const [ownerStyle, setOwnerStyle] = createSignal<JSX.CSSProperties>()

  onMount(() => {
    const owner = props.owner
    if (!owner) return
    const updateBounds = (): void => {
      const bounds = owner.getBoundingClientRect()
      setOwnerStyle({
        top: `${bounds.top}px`,
        left: `${bounds.left}px`,
        width: `${bounds.width}px`,
        height: `${bounds.height}px`,
        "border-radius": getComputedStyle(owner).borderRadius,
      })
    }
    updateBounds()
    const observer = new ResizeObserver(updateBounds)
    observer.observe(owner)
    window.addEventListener("resize", updateBounds)
    onCleanup(() => {
      observer.disconnect()
      window.removeEventListener("resize", updateBounds)
    })
  })

  onMount(() => {
    if (!panelRef) return
    const release = activateModalFocusTrap({
      modalElement: panelRef,
      onClose: props.onClose,
    })
    onCleanup(release)
  })

  return (
    <Portal mount={getInteractiveOverlayRoot()}>
      <div class="v2-create-overlay v2-portal-scope">
        <button
          type="button"
          class="v2-create-scrim"
          onClick={props.onClose}
          aria-label="Close Create sheet"
        />
        <div
          ref={panelRef}
          id="v2-create-sheet"
          class="v2-create-sheet"
          classList={{
            "is-attached": !!props.owner,
            "is-desktop": !props.owner && isDesktop(),
            "is-mobile": !props.owner && !isDesktop(),
          }}
          style={ownerStyle()}
          role="dialog"
          data-modal-root="true"
          data-modal-z-index="130"
          aria-modal="true"
          aria-labelledby="v2-create-title"
          tabindex="-1"
        >
          <header>
            <div>
              <p>CREATE</p>
              <h2 id="v2-create-title">What would you like to make?</h2>
            </div>
            <button type="button" onClick={props.onClose} aria-label="Close">
              <V2Icon name="plus" class="v2-create-close-icon" />
            </button>
          </header>
          <div class="v2-create-actions">
            <For each={createActions}>
              {(action) => (
                <button type="button" onClick={() => props.onChoose(action.id)}>
                  <span aria-hidden="true">
                    <V2Icon name={action.icon} />
                  </span>
                  <span>
                    <strong>{t(action.label)}</strong>
                    <small>{t(action.description)}</small>
                  </span>
                  <V2Icon name="forward" />
                </button>
              )}
            </For>
          </div>
        </div>
      </div>
    </Portal>
  )
}
