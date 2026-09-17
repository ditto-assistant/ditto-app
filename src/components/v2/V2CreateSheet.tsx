import { createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import { V2Icon, type V2IconName } from "@/components/v2/V2Brand"
import V2NewAgentSheet from "@/components/v2/V2NewAgentSheet"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"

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
    label: "New agent",
    description: "An assistant with its own context and chats",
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
   * "compact" is the icon-only button the mobile Chats directory puts in its
   * header, so Create is reachable without opening the sidebar at all.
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
        {/* Compact, the trigger sits beside the "New chat" button (same
            chat-plus glyph) in the Chats header; a plain plus keeps the two
            actions legible as different things at a glance. */}
        <V2Icon name={isCompact() ? "plus" : "sidebar-create"} />
        <Show when={!isCompact()}>
          <span>Create</span>
        </Show>
      </button>

      <Show when={open()}>
        <V2CreateSheet onClose={close} onChoose={choose} />
      </Show>

      <Show when={newAgentOpen()}>
        <V2NewAgentSheet onClose={closeNewAgent} onCreated={props.onNavigate} />
      </Show>
    </>
  )
}

function V2CreateSheet(props: {
  onClose: () => void
  onChoose: (action: CreateAction["id"]) => void
}) {
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let panelRef: HTMLDivElement | undefined
  // The desktop sheet is a popover anchored to the sidebar button. There is no
  // sidebar to anchor to on a phone, and 84px off the bottom edge lands inside
  // the command drawer — so mobile gets a bottom sheet instead.
  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)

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
            "is-desktop": isDesktop(),
            "is-mobile": !isDesktop(),
          }}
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
                    <strong>{action.label}</strong>
                    <small>{action.description}</small>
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
