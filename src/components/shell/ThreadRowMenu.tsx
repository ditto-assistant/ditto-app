import { createSignal, onCleanup, Show } from "solid-js"
import { toast } from "@/lib/toast"
import type { Session } from "@/api/sessions"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { BrandIcon } from "@/components/shell/Brand"
import { createPinWriteGuard } from "@/components/shell/pinWriteGuard"
import { useSaveAsWorkflow } from "@/components/chat-message/useSaveAsWorkflow"
import { FLAG_WORKFLOW_FROM_CHAT } from "@/api/features"
import { isConnectedChatSession } from "@/hooks/useChatMemorySaving"
import { useFeature } from "@/hooks/useFeatures"
import { ModalId, useModal } from "@/hooks/useModal"
import { isSupersededPinError, useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { deletedChatMessage } from "@/lib/deletedChats"
import type { JSX } from "@solidjs/web"

/**
 * Per-chat overflow menu. Sibling of the row button rather than nested inside
 * it, matching FileRowMenu, so the row stays a single tab stop and the menu
 * gets its own.
 *
 * Archiving is reversible (chats stay in Archive and an Undo toast is shown),
 * so it runs immediately without a confirmation dialog.
 *
 * Rename and Pin live here because this menu is now the ONLY per-chat menu in
 * the app. Retiring the legacy shell (#2178) deleted TopBar and
 * MenuPanelContent and left ThreadSidebarContent unrendered, which took both
 * actions with it: `updateThread(..., { title })` lost every reachable caller,
 * and nothing could set `pinned` even though the sidebar still sorts by it.
 *
 * "Make a workflow from this chat" drafts from the whole chat, whatever it
 * holds (tool work, plain writing, an imported conversation), and opens the
 * same review editor as a turn's "Save as workflow". Drafting takes a while,
 * so a quiet status says so until the editor opens.
 */
/**
 * "Make a workflow from this chat", only with the workflow_from_chat flag on.
 * Its own component so the flag is read while the menu is open, not once per
 * sidebar row.
 */
function MakeWorkflowItem(props: { disabled: boolean; onSelect: () => void }) {
  const enabled = useFeature(FLAG_WORKFLOW_FROM_CHAT)
  return (
    <Show when={enabled()}>
      <DropdownMenuItem disabled={props.disabled} onSelect={props.onSelect}>
        <T>Make a workflow from this chat</T>
      </DropdownMenuItem>
    </Show>
  )
}

/** How long drafting runs before its status is shown. */
export const DRAFTING_STATUS_DELAY_MS = 600
const LOCAL_PIN_ERROR_CLEAR_MS = 8_000

export default function ThreadRowMenu(props: {
  session: Session
  /** Agent history knows the canonical Main ID even on a fallback Space. */
  isMain?: boolean
  /** Keep the accessible name aligned with host-specific Main labels. */
  mainLabel?: string
  beforeArchive?: () => () => void
  beforeUnpin?: () => void
  onArchived?: () => void
  /** Extra entries a host adds after Pin (the rail's "Move to section"). */
  extraItems?: JSX.Element
  /** True when an extra entry moved focus elsewhere (an inline rename). */
  keepFocusOnClose?: () => boolean
  /** An action took the person elsewhere (the workflow editor opened). */
  onNavigate?: () => void
}) {
  const t = useT()
  const {
    activeThreadId,
    setActiveThreadId,
    updateThread,
    setEditingSession,
    captureThreadWriteScope,
    pinErrorFor,
    pinWriteSequence,
  } = useThreads()
  const modal = useModal()
  const [archiving, setArchiving] = createSignal(false)
  const [localPinError, setLocalPinError] = createSignal<string | undefined>()
  const [localPinErrorTimer, setLocalPinErrorTimer] = createSignal<
    ReturnType<typeof setTimeout> | undefined
  >()
  const clearLocalPinError = () => {
    const timer = localPinErrorTimer()
    if (timer !== undefined) {
      clearTimeout(timer)
      setLocalPinErrorTimer(undefined)
    }
    setLocalPinError(undefined)
  }
  onCleanup(clearLocalPinError)
  const pinError = () =>
    pinErrorFor ? pinErrorFor(props.session.id) : localPinError()
  const workflow = useSaveAsWorkflow()

  const makeWorkflow = async (): Promise<void> => {
    if (workflow.working()) return
    track("threads", { action: "make_workflow", entry: "v2_sidebar" })
    // Drafting usually takes a while; say so only if it does, so a quick
    // answer doesn't flash a status on its way to the editor.
    let status: string | number | undefined
    const slow = window.setTimeout(() => {
      status = toast.loading(t(msg("Drafting a workflow from this chat…")), {
        // Drafting can take a while: a way out, right on the status.
        cancel: {
          label: t(msg("Cancel")),
          onClick: () => workflow.cancel(),
        },
      })
    }, DRAFTING_STATUS_DELAY_MS)
    try {
      const opened = await workflow.save({
        sessionId: props.session.id,
        wholeChat: true,
      })
      // The editor is open; a mobile drawer would now hide it.
      if (opened) props.onNavigate?.()
    } finally {
      window.clearTimeout(slow)
      if (status !== undefined) toast.dismiss(status)
    }
  }

  // NewThreadModal doubles as the editor when `editingSession` is set — the
  // same pairing the legacy sidebar used before it stopped being rendered.
  const rename = () => {
    track("threads", { action: "open_edit", entry: "v2_sidebar" })
    setEditingSession(props.session)
    modal.createOpenHandler(ModalId.newThread)()
  }

  const togglePinned = async () => {
    const pinned = !props.session.pinned
    const sessionId = props.session.id
    const guard = createPinWriteGuard({
      sessionId,
      captureThreadWriteScope,
      pinWriteSequence,
      isSupersededPinError,
    })
    const errorToastId = `thread-pin-error-${sessionId}`
    clearLocalPinError()
    toast.dismiss?.(errorToastId)
    try {
      if (!pinned) props.beforeUnpin?.()
      const req = updateThread(sessionId, { pinned })
      guard.trackRequest()
      await req
      if (!guard.isCurrent()) return
      track("threads", {
        action: pinned ? "pin" : "unpin",
        entry: "v2_sidebar",
      })
      toast.success(pinned ? t(msg("Chat pinned")) : t(msg("Chat unpinned")))
    } catch (error) {
      if (guard.shouldIgnoreError(error)) return
      const deleted = deletedChatMessage(error)
      if (deleted) {
        toast.error(t(deleted), { id: errorToastId })
        return
      }
      const message = pinned
        ? t(msg("Pin did not stick. Try again."))
        : t(msg("Unpin did not stick. Try again."))
      if (!pinErrorFor) {
        setLocalPinError(message)
        setLocalPinErrorTimer(
          setTimeout(clearLocalPinError, LOCAL_PIN_ERROR_CLEAR_MS)
        )
      }
      toast.error(message, { id: errorToastId })
    }
  }

  // Kobalte selects on keydown. Prevent the browser's following click from
  // activating the editor control that receives focus during that same press.
  const preventDialogKeyClick = (event: KeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") event.preventDefault()
  }

  const title = () =>
    props.isMain
      ? (props.mainLabel ?? t(msg("Main chat")))
      : props.session.title?.trim() || t(msg("this chat"))

  const unarchive = async (restorePinned: boolean): Promise<void> => {
    try {
      await updateThread(props.session.id, {
        status: "active",
        pinned: restorePinned,
      })
      track("threads", { action: "archive_undo", entry: "v2_sidebar" })
      toast.success(t(msg("Chat restored")))
    } catch (error) {
      toast.error(t(deletedChatMessage(error) ?? msg("Failed to restore chat")))
    }
  }

  const archive = async (): Promise<void> => {
    if (archiving()) return
    setArchiving(true)
    const onUndo = props.beforeArchive?.()
    const wasPinned = props.session.pinned
    try {
      await updateThread(props.session.id, {
        status: "archived",
        pinned: false,
      })
      // Leaving the archived chat selected would strand the user on a
      // conversation that is no longer in the list.
      if (activeThreadId() === props.session.id) setActiveThreadId(null)
      track("threads", { action: "archive", entry: "v2_sidebar" })
      props.onArchived?.()
      toast.success(t(msg("Chat archived")), {
        duration: 8_000,
        action: {
          label: t(msg("Undo")),
          onClick: () => {
            onUndo?.()
            void unarchive(Boolean(wasPinned))
          },
        },
      })
    } catch (error) {
      toast.error(t(deletedChatMessage(error) ?? msg("Failed to archive chat")))
    } finally {
      setArchiving(false)
    }
  }

  return (
    <>
      {/* The rename dialog owns background isolation. A modal menu would
          already hide #root when the dialog snapshots its previous state,
          leaving the app hidden from assistive technology after closing. */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          as="button"
          type="button"
          ref={(element: HTMLButtonElement) => {
            // Archive can move focus here before keyup. Intercept repeats before Kobalte.
            const stopRepeat = (event: KeyboardEvent) => {
              if (!event.repeat || (event.key !== "Enter" && event.key !== " "))
                return
              event.preventDefault()
              event.stopPropagation()
            }
            element.addEventListener("keydown", stopRepeat, true)
            onCleanup(() =>
              element.removeEventListener("keydown", stopRepeat, true)
            )
          }}
          class="thread-row-menu"
          // Named after the chat it acts on. A sidebar of 100 chats otherwise
          // presents 100 buttons all called "Chat actions", which tells a
          // screen-reader user nothing about which one they are on.
          aria-label={t(msg("Chat actions for {{title}}"), { title: title() })}
          onClick={(event: MouseEvent) => event.stopPropagation()}
        >
          <BrandIcon name="more" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          onCloseAutoFocus={(event: Event) => {
            if (props.keepFocusOnClose?.()) event.preventDefault()
          }}
        >
          <Show when={!props.isMain && !isConnectedChatSession(props.session)}>
            <DropdownMenuItem
              onSelect={rename}
              onKeyDown={preventDialogKeyClick}
            >
              <T>Rename</T>
            </DropdownMenuItem>
          </Show>
          <DropdownMenuItem onSelect={() => void togglePinned()}>
            <Show when={props.session.pinned} fallback={<T>Pin</T>}>
              <T>Unpin</T>
            </Show>
          </DropdownMenuItem>
          {props.extraItems}
          <MakeWorkflowItem
            disabled={workflow.working()}
            onSelect={() => void makeWorkflow()}
          />
          <Show
            when={props.session.status === "archived"}
            fallback={
              <Show when={!props.isMain}>
                <DropdownMenuItem
                  disabled={archiving()}
                  onSelect={() => void archive()}
                >
                  <T>Archive</T>
                </DropdownMenuItem>
              </Show>
            }
          >
            <DropdownMenuItem
              onSelect={() => void unarchive(Boolean(props.session.pinned))}
            >
              <T>Unarchive</T>
            </DropdownMenuItem>
          </Show>
        </DropdownMenuContent>
      </DropdownMenu>

      <Show when={pinError()}>
        {(message) => (
          <p
            class="thread-row-pin-error"
            role="alert"
            data-pin-error-for={props.session.id}
          >
            {message()}
          </p>
        )}
      </Show>
    </>
  )
}
