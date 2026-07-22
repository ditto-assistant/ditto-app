import { createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { showV2FilesCreate } from "@/components/v2/V2FilesSurface"
import { showV2FriendsView } from "@/components/v2/V2FriendsSurface"
import { V2Icon, type V2IconName } from "@/components/v2/V2Brand"
import {
  requestFiles,
  requestFriends,
  requestNewChat,
  requestSettings,
  setSettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useThreads } from "@/hooks/useThreads"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"

type CreatePlacement = "desktop" | "mobile"

interface CreateAction {
  id: "chat" | "file" | "upload" | "friend" | "connection"
  label: string
  description: string
  icon: V2IconName
}

const createActions: CreateAction[] = [
  {
    id: "chat",
    label: "New chat",
    description: "Start from the main Ditto prompt",
    icon: "chat",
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

export default function V2CreateControl(props: { placement: CreatePlacement }) {
  const [open, setOpen] = createSignal(false)
  const { setActiveThreadId } = useThreads()
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let triggerRef: HTMLButtonElement | undefined

  const close = (): void => {
    setOpen(false)
    requestAnimationFrame(() => triggerRef?.focus({ preventScroll: true }))
  }

  const choose = (action: CreateAction["id"]): void => {
    setOpen(false)
    switch (action) {
      case "chat":
        setActiveThreadId(null)
        requestNewChat()
        break
      case "file":
        showV2FilesCreate()
        requestFiles({ workspaceId: null })
        break
      case "upload":
        // Keep the established Files uploader as the single upload owner. Solid
        // mounts the Files surface synchronously; the microtask retains the
        // originating user activation for the real device picker.
        showV2FilesCreate()
        requestFiles({ workspaceId: null })
        queueMicrotask(() =>
          document
            .querySelector<HTMLInputElement>(
              'input[aria-label="Upload files from device"]'
            )
            ?.click()
        )
        break
      case "friend":
        showV2FriendsView("explore")
        requestFriends()
        break
      case "connection":
        setSettingsSurfaceTab("apps")
        requestSettings()
        break
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        class={`v2-create-control is-${props.placement}`}
        aria-haspopup="dialog"
        aria-expanded={open()}
        aria-controls="v2-create-sheet"
        onClick={() => setOpen(true)}
      >
        <V2Icon name="plus" />
        <Show when={props.placement === "desktop"}>
          <span>Create</span>
        </Show>
      </button>

      <Show when={open()}>
        <V2CreateSheet
          placement={props.placement}
          onClose={close}
          onChoose={choose}
        />
      </Show>
    </>
  )
}

function V2CreateSheet(props: {
  placement: CreatePlacement
  onClose: () => void
  onChoose: (action: CreateAction["id"]) => void
}) {
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let panelRef: HTMLDivElement | undefined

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
      <div
        class="v2-create-overlay v2-portal-scope"
        data-modal-root="true"
        data-modal-z-index="130"
      >
        <button
          type="button"
          class="v2-create-scrim"
          onClick={props.onClose}
          aria-label="Close Create sheet"
        />
        <div
          ref={panelRef}
          id="v2-create-sheet"
          class={`v2-create-sheet is-${props.placement}`}
          role="dialog"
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
