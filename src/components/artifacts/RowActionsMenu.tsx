import { Info, MoreHorizontal, PencilLine, Trash2 } from "lucide-solid"
import { Component, Show } from "solid-js"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

export type RowActionsMenuProps = {
  onRename?: () => void
  onDetails?: () => void
  onDelete?: () => void
  renameLabel?: string
  detailsLabel?: string
  deleteLabel?: string
  ariaLabel?: string
  align?: "start" | "end"
  disabled?: boolean
  deleting?: boolean
  triggerClass?: string
  /** Extra items rendered above Rename (e.g. Publish/Unpublish). */
  children?: JSX.Element
}

/**
 * A single, consistent "three-dot" overflow menu for anything with row/card
 * actions — project cards, folder rows, file rows. It replaces bespoke inline
 * controls (notably the scary double-tap-to-delete trash) with Rename /
 * Details / Delete. Delete is left to the caller so it can route through the
 * app's shared "Are you sure?" confirm dialog rather than deleting on click.
 *
 * Works on touch: the trigger is a real button and the menu is the same
 * kobalte dropdown used elsewhere, so tapping opens it (no hover required).
 */
export const RowActionsMenu: Component<RowActionsMenuProps> = (props) => {
  const t = useT()
  const hasEntryAboveDelete = () =>
    !!(props.onRename || props.onDetails || props.children)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        as={Button}
        size="icon"
        variant="ghost"
        class={cn(
          "h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground",
          props.triggerClass
        )}
        aria-label={props.ariaLabel ?? t(msg("More actions"))}
        disabled={props.disabled}
        onClick={(e: MouseEvent) => e.stopPropagation()}
      >
        <MoreHorizontal class="h-4 w-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align={props.align ?? "end"} class="w-44">
        {props.children}
        <Show when={props.onRename}>
          <DropdownMenuItem onSelect={() => props.onRename?.()}>
            <PencilLine class="h-4 w-4" />
            {props.renameLabel ?? t(msg("Rename"))}
          </DropdownMenuItem>
        </Show>
        <Show when={props.onDetails}>
          <DropdownMenuItem onSelect={() => props.onDetails?.()}>
            <Info class="h-4 w-4" />
            {props.detailsLabel ?? t(msg("Details"))}
          </DropdownMenuItem>
        </Show>
        <Show when={props.onDelete}>
          <Show when={hasEntryAboveDelete()}>
            <DropdownMenuSeparator />
          </Show>
          <DropdownMenuItem
            variant="destructive"
            disabled={props.deleting}
            onSelect={() => props.onDelete?.()}
          >
            <Trash2 class="h-4 w-4" />
            {props.deleteLabel ?? t(msg("Delete"))}
          </DropdownMenuItem>
        </Show>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
