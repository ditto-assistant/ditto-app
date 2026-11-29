import { createSignal, onCleanup, Show } from "solid-js"
import { toast } from "@/lib/toast"
import type { Session } from "@/api/sessions"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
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
import { useFeature } from "@/hooks/useFeatures"
import { ModalId, useModal } from "@/hooks/useModal"
import { isSupersededPinError, useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import type { JSX } from "@solidjs/web"

/**
 * Per-chat overflow menu. Sibling of the row button rather than nested inside
 * it, matching FileRowMenu, so the row stays a single tab stop and the menu
 * gets its own.
 *
 * Archiving asks first. It removes a chat from the sidebar, and the row menu
 * sits directly under the pointer while scrolling a long list — an undo toast
 * alone puts the burden of noticing on the user, and it expires.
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
      <DropdownMenuItem disabled={props.disabled} onClick={props.onSelect}>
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
  const [confirming, setConfirming] = createSignal(false)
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
  // activating the dialog control that receives focus during that same press.
  const preventDialogKeyClick = (event: KeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") event.preventDefault()
  }

  const title = () => props.session.title?.trim() || t(msg("this chat"))

  const unarchive = async (restorePinned: boolean): Promise<void> => {
    try {
      await updateThread(props.session.id, {
        status: "active",
        pinned: restorePinned,
      })
      track("threads", { action: "archive_undo", entry: "v2_sidebar" })
      toast.success(t(msg("Chat restored")))
    } catch {
      toast.error(t(msg("Failed to restore chat")))
    }
  }

  const archive = async (): Promise<void> => {
    if (archiving()) return
    setArchiving(true)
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
      setConfirming(false)
      props.onArchived?.()
      // Undo stays even with the confirm step: confirming that you meant to
      // archive is not the same as being right about which chat.
      toast.success(t(msg("Chat archived")), {
        duration: 8_000,
        action: {
          label: t(msg("Undo")),
          onClick: () => void unarchive(Boolean(wasPinned)),
        },
      })
    } catch {
      toast.error(t(msg("Failed to archive chat")))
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
          <DropdownMenuItem onSelect={rename} onKeyDown={preventDialogKeyClick}>
            <T>Rename</T>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void togglePinned()}>
            <Show when={props.session.pinned} fallback={<T>Pin</T>}>
              <T>Unpin</T>
            </Show>
          </DropdownMenuItem>
          {props.extraItems}
          <MakeWorkflowItem
            disabled={workflow.working()}
            onSelect={() => void makeWorkflow()}
          />
          <DropdownMenuItem
            onSelect={() => setConfirming(true)}
            onKeyDown={preventDialogKeyClick}
          >
            <T>Archive</T>
          </DropdownMenuItem>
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

      <Show when={confirming()}>
        <Dialog
          open={confirming()}
          onOpenChange={(open) => {
            if (!archiving()) setConfirming(open)
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                <T>Archive this chat?</T>
              </DialogTitle>
              <DialogDescription>
                {t(
                  msg(
                    `“{{title}}” leaves your sidebar. Its messages and memories stay, and you can restore it from Archived.`
                  ),
                  { title: title() }
                )}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter class="flex-row gap-2 sm:flex-row">
              <Button
                variant="outline"
                disabled={archiving()}
                onClick={() => setConfirming(false)}
              >
                <T>Cancel</T>
              </Button>
              <Button disabled={archiving()} onClick={() => void archive()}>
                <Show when={archiving()} fallback={<T>Archive</T>}>
                  <T>Archiving…</T>
                </Show>
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </Show>
    </>
  )
}
