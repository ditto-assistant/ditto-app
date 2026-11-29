import { createSignal, Show } from "solid-js"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { AppResponse } from "@/api/appStore"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  graphAliasMatches,
  setActiveGraphAlias,
} from "@/hooks/activeGraphParam"
import { useCreateSpace } from "@/hooks/useAppStore"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"

export interface CreateSpaceDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated?: (alias: string) => void
  returnFocusTo?: () => HTMLElement | undefined
  workspaces?: () => readonly AccessibleKnowledgeGraph[]
}

/**
 * Resolve the canonical ?graph= alias for a newly created Space: prefer the
 * entry in the refreshed accessible-graphs list (e.g. handle/slug or slug),
 * falling back to the response's slug or appID.
 */
export function resolveCreatedSpaceAlias(
  space: Pick<AppResponse, "appID" | "slug"> | undefined,
  workspaces: readonly AccessibleKnowledgeGraph[]
): string {
  if (!space) return ""
  const match = workspaces.find(
    (g) =>
      (space.appID && graphAliasMatches(g.appID, space.appID)) ||
      (space.slug && graphAliasMatches(g.alias, space.slug)) ||
      (space.appID && graphAliasMatches(g.alias, space.appID))
  )
  return match?.alias || space.slug || space.appID || ""
}

/**
 * Create a new personal Space and switch into it. Shares the same mutation,
 * copy, and analytics event as GraphSwitcher's inline creation step.
 */
export function CreateSpaceDialog(props: CreateSpaceDialogProps) {
  const t = useT()
  const createSpace = useCreateSpace()
  const [name, setName] = createSignal("")
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let nameRef: HTMLInputElement | undefined

  const close = () => {
    if (createSpace.isPending) return
    props.onOpenChange(false)
  }

  const submit = async () => {
    const trimmed = name().trim()
    if (!trimmed || createSpace.isPending) return
    try {
      const res = await createSpace.mutate(trimmed)
      const alias = resolveCreatedSpaceAlias(res, props.workspaces?.() ?? [])
      track("graph_switcher", { action: "create_graph" })
      props.onOpenChange(false)
      runAfterSurfaceLeave(() => {
        if (alias) setActiveGraphAlias(alias)
        props.onCreated?.(alias)
      })
    } catch {
      // useCreateSpace already toasts on error; keep the dialog open so the
      // user can edit the name or retry.
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(next) => {
        if (!next) close()
      }}
    >
      <DialogContent
        class="max-w-md"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          nameRef?.focus({ preventScroll: true })
        }}
        onCloseAutoFocus={(event) => {
          const target = props.returnFocusTo?.()
          if (!target) return
          event.preventDefault()
          queueMicrotask(() =>
            restoreFocusAfterModalClose(
              target.isConnected &&
                !target.closest("[inert], [aria-hidden='true']")
                ? target
                : document.querySelector<HTMLElement>(
                    "[data-modal-return-focus-default='true']"
                  )
            )
          )
        }}
      >
        <DialogHeader>
          <DialogTitle>
            <T>New Space</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              A Space brings your agents, chats, files, and memories together.
              You control who can access it.
            </T>
          </DialogDescription>
        </DialogHeader>

        <form
          class="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <Input
            ref={nameRef}
            value={name()}
            disabled={createSpace.isPending}
            onInput={(event) => setName(event.currentTarget.value)}
            placeholder={t(msg("Space name (e.g. engineering)"))}
            aria-label={t(msg("New Space name"))}
          />
          <DialogFooter class="gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={createSpace.isPending}
              onClick={close}
            >
              <T>Cancel</T>
            </Button>
            <Button
              type="submit"
              disabled={!name().trim() || createSpace.isPending}
            >
              <Show when={createSpace.isPending} fallback={<T>Create Space</T>}>
                <T>Creating…</T>
              </Show>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
