import { createSignal, type JSX, Show } from "solid-js"
import { toast } from "sonner-solid"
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
import { V2Icon } from "@/components/v2/V2Brand"
import { ModalId, useModal } from "@/hooks/useModal"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"

/**
 * Per-chat overflow menu. Sibling of the row button rather than nested inside
 * it, matching V2FileRowMenu, so the row stays a single tab stop and the menu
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
 */
export default function V2ThreadRowMenu(props: {
  session: Session
  onArchived?: () => void
  /** Extra entries a host adds after Pin (the rail's "Move to section"). */
  extraItems?: JSX.Element
  /** True when an extra entry moved focus elsewhere (an inline rename). */
  keepFocusOnClose?: () => boolean
}) {
  const t = useT()
  const { activeThreadId, setActiveThreadId, updateThread, setEditingSession } =
    useThreads()
  const modal = useModal()
  const [confirming, setConfirming] = createSignal(false)
  const [archiving, setArchiving] = createSignal(false)

  // NewThreadModal doubles as the editor when `editingSession` is set — the
  // same pairing the legacy sidebar used before it stopped being rendered.
  const rename = () => {
    track("threads", { action: "open_edit", entry: "v2_sidebar" })
    setEditingSession(props.session)
    modal.createOpenHandler(ModalId.newThread)()
  }

  const togglePinned = async () => {
    const pinned = !props.session.pinned
    try {
      await updateThread(props.session.id, { pinned })
      track("threads", {
        action: pinned ? "pin" : "unpin",
        entry: "v2_sidebar",
      })
      toast.success(pinned ? t(msg("Chat pinned")) : t(msg("Chat unpinned")))
    } catch {
      toast.error(
        pinned ? t(msg("Failed to pin chat")) : t(msg("Failed to unpin chat"))
      )
    }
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
          class="v2-thread-row-menu"
          // Named after the chat it acts on. A sidebar of 100 chats otherwise
          // presents 100 buttons all called "Chat actions", which tells a
          // screen-reader user nothing about which one they are on.
          aria-label={t(msg("Chat actions for {{title}}"), { title: title() })}
          onClick={(event: MouseEvent) => event.stopPropagation()}
        >
          <V2Icon name="more" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          onCloseAutoFocus={(event: Event) => {
            if (props.keepFocusOnClose?.()) event.preventDefault()
          }}
        >
          <DropdownMenuItem onClick={rename}>
            <T>Rename</T>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void togglePinned()}>
            <Show when={props.session.pinned} fallback={<T>Pin</T>}>
              <T>Unpin</T>
            </Show>
          </DropdownMenuItem>
          {props.extraItems}
          <DropdownMenuItem onClick={() => setConfirming(true)}>
            <T>Archive</T>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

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
