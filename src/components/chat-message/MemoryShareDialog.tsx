import { createEffect, createSignal, Show } from "solid-js"
import { toast } from "@/lib/toast"
import {
  type AgentArtifactShareState,
  publishAgentArtifactShare,
  type ShareVisibility,
  unpublishAgentArtifactShare,
} from "@/api/artifactShares"
import { ensureConversationMemoryShare } from "@/api/memoryShares"
import ShareVisibilityControl from "@/components/artifacts/ShareVisibilityControl"
import { Button } from "@/components/ui/button"
import {
  createDialogFailure,
  DialogFailure,
} from "@/components/ui/DialogFailure"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Check, Link2, Loader2, Share2 } from "@/components/shell/AppIcons"
import { msg, T, useT } from "@/i18n"
import { createCopyFeedback } from "@/lib/createCopyFeedback"
import { notifyError } from "@/lib/errors"

interface MemoryShareDialogProps {
  open: boolean
  pairID: string
  onClose: () => void
  /** Stable return target when opened from a menu item that unmounts. */
  returnFocus?: () => HTMLElement | undefined
}

const canNativeShare = () =>
  typeof navigator !== "undefined" && typeof navigator.share === "function"

/**
 * Share one chat turn as a memory link. The link is created owner-only (see
 * ensureConversationMemoryShare); this dialog is where its owner widens or
 * revokes access, then hands the link on — natively where the platform offers
 * a share sheet, by copying otherwise. The link is loaded before either button
 * is enabled, so both act inside the click's user activation.
 */
export default function MemoryShareDialog(props: MemoryShareDialogProps) {
  const t = useT()
  const [share, setShare] = createSignal<AgentArtifactShareState | null>(null)
  const [busy, setBusy] = createSignal(false)
  const failure = createDialogFailure(() => props.open && props.pairID)
  const linkCopy = createCopyFeedback()

  const load = async () => {
    setBusy(true)
    try {
      setShare(await ensureConversationMemoryShare(props.pairID))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't create a link for this message")),
      })
      props.onClose()
    } finally {
      setBusy(false)
    }
  }

  createEffect(
    () => [props.open, props.pairID] as const,
    ([open]) => {
      linkCopy.reset()
      if (open) void load()
      else setShare(null)
    }
  )

  const target = () => {
    const state = share()
    return state?.agentId && state.artifactId
      ? { agentId: state.agentId, artifactId: state.artifactId }
      : null
  }

  const publish = async (visibility: ShareVisibility) => {
    const input = target()
    if (!input) return null
    const failed = failure.begin()
    setBusy(true)
    try {
      const next = await publishAgentArtifactShare(input, { visibility })
      setShare(next)
      return next
    } catch (error) {
      failed(error, {
        operation: t(msg("Couldn't change who can open this link")),
      })
      return null
    } finally {
      setBusy(false)
    }
  }

  const unpublish = async () => {
    const input = target()
    if (!input) return
    const failed = failure.begin()
    setBusy(true)
    try {
      await unpublishAgentArtifactShare(input)
      toast.success(t(msg("Link turned off")))
      props.onClose()
    } catch (error) {
      failed(error, { operation: t(msg("Couldn't turn off the link")) })
    } finally {
      setBusy(false)
    }
  }

  const copy = async (url: string) => {
    if (!url) return
    failure.clear()
    if (!(await linkCopy.copy(url))) failure.show(t(msg("Failed to copy link")))
  }

  const nativeShare = async () => {
    const url = share()?.publicUrl
    if (!url) return
    try {
      await navigator.share({ title: share()?.title || undefined, url })
    } catch (error) {
      // Dismissing the share sheet is not a failure.
      if (error instanceof DOMException && error.name === "AbortError") return
      await copy(url)
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <DialogContent
        class="message-dialog max-w-sm sm:max-w-md"
        data-testid="memory-share-dialog"
        onCloseAutoFocus={(event) => {
          const returnTarget = props.returnFocus?.()
          if (returnTarget?.isConnected) {
            event.preventDefault()
            returnTarget.focus({ preventScroll: true })
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>
            <T>Share this message</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Anyone who can open this link can read this message and Ditto's
              reply, and paste it into a Ditto chat to reference it.
            </T>
            <Show when={share()?.visibility === "shared"}>
              {" "}
              <T>Only you and people you give access can open it.</T>
            </Show>
          </DialogDescription>
        </DialogHeader>

        <Show
          when={share()}
          fallback={
            <div class="flex items-center gap-2 py-4 text-sm text-muted-foreground">
              <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
              <T>Creating link…</T>
            </div>
          }
        >
          {(state) => (
            <div class="flex flex-col gap-3 py-2">
              <div
                class="truncate rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-xs"
                data-testid="memory-share-url"
                title={state().publicUrl}
              >
                {state().publicUrl}
              </div>
              <ShareVisibilityControl
                canPublish
                busy={busy()}
                published={state().published}
                visibility={state().visibility}
                publicUrl={state().publicUrl}
                shareId={state().shareId}
                ownerType={state().ownerType}
                ownerName={state().ownerName}
                canonicalHandle={state().canonicalHandle}
                customHandle={state().customHandle}
                canManagePublicHandle={state().canManagePublicHandle}
                onPublish={publish}
                onUnpublish={unpublish}
                onCopyLink={(url) => void copy(url)}
              />
            </div>
          )}
        </Show>

        <DialogFailure failure={failure.current()} />

        <DialogFooter class="flex-row gap-2 sm:flex-row">
          <Button
            variant="outline"
            class="flex-1 gap-2"
            disabled={!share()?.publicUrl}
            onClick={() => void copy(share()?.publicUrl ?? "")}
          >
            <Show
              when={linkCopy.copied()}
              fallback={<Link2 class="h-4 w-4" aria-hidden="true" />}
            >
              <Check class="h-4 w-4" aria-hidden="true" />
            </Show>
            <span aria-live="polite">
              {linkCopy.copied() ? t(msg("Copied")) : t(msg("Copy link"))}
            </span>
          </Button>
          <Show when={canNativeShare()}>
            <Button
              class="flex-1 gap-2"
              disabled={!share()?.publicUrl}
              onClick={() => void nativeShare()}
            >
              <Share2 class="h-4 w-4" aria-hidden="true" />
              <T>Share…</T>
            </Button>
          </Show>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
