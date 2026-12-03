import type { JSX } from "@solidjs/web"

export type ContextMenuPoint = {
  x: number
  y: number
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
  onSelect: () => void | Promise<void>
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
