import { ChevronsUpDown, Eye, Network } from "lucide-solid"
import { createSignal, lazy, Loading, Show } from "solid-js"
import { OptionalLazyBoundary } from "@/components/ChatFeedErrorBoundary"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import {
  useWorkspaceDirectory,
  workspaceLabel,
} from "@/hooks/useWorkspaceDirectory"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"

const SpaceSwitcherDialog = lazy(
  () => import("@/components/spaces/SpaceSwitcherDialog")
)

/** Names the Space a settings page is about, and opens the Space switcher. */
export default function GraphSwitcher() {
  const t = useT()
  const directory = useWorkspaceDirectory()
  const [open, setOpen] = createSignal(false)
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let triggerRef: HTMLButtonElement | undefined

  const readOnly = () => {
    const active = directory.activeWorkspace()
    return !!active && !active.isMain && !active.canWrite && active.canRead
  }
  const label = () => {
    const active = directory.activeWorkspace()
    if (active) return workspaceLabel(active)
    const alias = activeGraphAlias()
    if (!alias || alias === "main") return t(msg("Personal Space"))
    return directory.isPending()
      ? t(msg("Loading Space…"))
      : t(msg("Unavailable Space"))
  }

  return (
    // Keep the trigger mounted through an access refresh. Its label already
    // distinguishes loading from an unavailable Space.
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t(
          msg("Space: {{name}}. Activate to switch or create a Space."),
          { name: label() }
        )}
        title={t(msg("Switch or create a Space"))}
        aria-haspopup="dialog"
        aria-expanded={open() ? "true" : "false"}
        class="flex w-full items-center gap-2 rounded-md border border-border/60 bg-background px-2.5 py-2 text-left text-sm text-foreground transition-colors hover:bg-muted/60 focus:outline-none focus:ring-2 focus:ring-primary/35"
      >
        <span
          class={cn(
            "flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px]",
            readOnly()
              ? "bg-amber-500/15 text-amber-500"
              : "bg-primary/15 text-primary"
          )}
        >
          <Show when={readOnly()} fallback={<Network class="h-3 w-3" />}>
            <Eye class="h-3 w-3" />
          </Show>
        </span>
        <span class="min-w-0 flex-1 truncate">{label()}</span>
        <ChevronsUpDown class="h-4 w-4 shrink-0 text-muted-foreground" />
      </button>
      <Show when={open()}>
        <OptionalLazyBoundary name="SpaceSwitcherDialog">
          <Loading fallback={null}>
            <SpaceSwitcherDialog
              announce
              opener={() => triggerRef}
              onClose={() => setOpen(false)}
            />
          </Loading>
        </OptionalLazyBoundary>
      </Show>
    </>
  )
}
