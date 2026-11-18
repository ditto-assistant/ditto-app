import { createSignal, For, Show } from "solid-js"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { useFilesDirectory } from "@/components/files/FilesDirectory"
import { BrandIcon, type IconName } from "@/components/shell/Brand"
import NewAgentSheet from "@/components/shell/NewAgentSheet"
import { useShellChrome } from "@/components/onboarding/conversationalOnboardingState"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import { msg, useT } from "@/i18n"

interface CreateAction {
  id: "chat" | "agent" | "file" | "upload" | "friend" | "connection"
  label: string
  description: string
  icon: IconName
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

export default function CreateControl(props: {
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
  const files = useFilesDirectory()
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
        surfaces.openFriendSearch()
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
        class={[
          "create-control",
          {
            "is-labelled": !isCompact(),
            "is-compact": isCompact(),
          },
        ]}
        aria-label="Create"
        aria-haspopup="dialog"
        aria-expanded={open() ? "true" : "false"}
        aria-controls="create-sheet"
        onClick={() => setOpen(true)}
      >
        <BrandIcon name="sidebar-create" />
        <Show when={!isCompact()}>
          <span>Create</span>
        </Show>
      </button>

      <Show when={open()}>
        <CreateSheet onClose={close} onChoose={choose} />
      </Show>

      <Show when={newAgentOpen()}>
        <NewAgentSheet onClose={closeNewAgent} onCreated={props.onNavigate} />
      </Show>
    </>
  )
}

function CreateSheet(props: {
  onClose: () => void
  onChoose: (action: CreateAction["id"]) => void
}) {
  const t = useT()
  // Two entries wait for setup to finish (DITTO-2778): "Connection" opens
  // Settings › Apps (apps connect in Ditto's chat there), and "New agent"
  // opens its own sheet (setup's agents come from its team card, DITTO-2785).
  const chrome = useShellChrome()
  const actions = () =>
    createActions.filter(
      (action) =>
        (action.id !== "connection" && action.id !== "agent") ||
        chrome.shows("settings")
    )
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let panelRef: HTMLDivElement | undefined
  // The desktop sheet is a popover anchored to the sidebar button. There is no
  // sidebar to anchor to on a phone, and 84px off the bottom edge lands inside
  // the command drawer — so mobile gets a bottom sheet instead.
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <DialogContent
        hideCloseButton
        ref={panelRef}
        id="create-sheet"
        class={`create-sheet top-drawer-dialog ${isDesktop() ? "is-desktop" : "is-mobile"}`}
        data-modal-z-index="130"
        aria-labelledby="v2-create-title"
        tabindex="-1"
      >
        <header>
          <div>
            <p>CREATE</p>
            <h2 id="v2-create-title">What would you like to make?</h2>
          </div>
          <button type="button" onClick={props.onClose} aria-label="Close">
            <BrandIcon name="plus" class="create-close-icon" />
          </button>
        </header>
        <div class="create-actions">
          <For each={actions()}>
            {(action) => (
              <button type="button" onClick={() => props.onChoose(action.id)}>
                <span aria-hidden="true">
                  <BrandIcon name={action.icon} />
                </span>
                <span>
                  <strong>{t(action.label)}</strong>
                  <small>{t(action.description)}</small>
                </span>
                <BrandIcon name="forward" />
              </button>
            )}
          </For>
        </div>
      </DialogContent>
    </Dialog>
  )
}
