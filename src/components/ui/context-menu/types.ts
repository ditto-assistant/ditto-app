import type { JSX } from "@solidjs/web"

export type ContextMenuPoint = {
  x: number
  y: number
}

export type ContextMenuConfirmOptions = {
  /** Label shown while the item is armed (defaults to "Confirm <label>?"). */
  label?: string
  /** Auto-disarm timeout in ms (defaults to 3000ms). */
  timeoutMs?: number
}

export type ContextMenuItemEntry = {
  kind: "item"
  id: string
  label: string
  icon?: () => JSX.Element
  shortcut?: string
  disabled?: boolean
  danger?: boolean
  /** Renders a checkbox indicator when defined (boolean). */
  checked?: boolean
  /**
   * Two-step inline confirmation: first click arms the item in place with a
   * check affordance and short timeout instead of closing the menu; second
   * click runs `onSelect`.
   */
  confirm?: boolean | ContextMenuConfirmOptions
  onSelect: () => void | Promise<void>
  /** After closing the menu, before a keyboard action changes its trigger. */
  beforeKeyboardSelect?: () => void
  /** Fallback when a keyboard action replaces its own menu trigger. */
  keyboardFocusTarget?: () => HTMLElement | null | undefined
}

export type ContextMenuSeparatorEntry = {
  kind: "separator"
  id?: string
}

export type ContextMenuHeaderEntry = {
  kind: "header"
  id?: string
  label: string
  subtitle?: string
}

export type ContextMenuSubmenuChildEntry =
  | ContextMenuItemEntry
  | ContextMenuSeparatorEntry

export type ContextMenuSubmenuEntry = {
  kind: "submenu"
  id: string
  label: string
  icon?: () => JSX.Element
  disabled?: boolean
  items: readonly ContextMenuSubmenuChildEntry[]
}

export type ContextMenuEntry =
  | ContextMenuItemEntry
  | ContextMenuSeparatorEntry
  | ContextMenuHeaderEntry
  | ContextMenuSubmenuEntry

export type ContextMenuOpenOptions = {
  ariaLabel?: string
  returnFocusTo?: HTMLElement | null
  anchorElement?: HTMLElement | null
}
