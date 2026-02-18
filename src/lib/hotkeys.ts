/**
 * TanStack Hotkeys utilities for Ditto
 *
 * Provides type-safe keyboard shortcut management with cross-platform support.
 *
 * @example
 * ```tsx
 * import { createHotkey, HOTKEYS } from '@/lib/hotkeys'
 *
 * function MyComponent() {
 *   createHotkey(HOTKEYS.CLOSE_MODAL, () => closeModal())
 *   return <div>Press Esc to close</div>
 * }
 * ```
 *
 * Note: This file only exports what's currently in use. Add more exports and
 * hotkey constants as needed when implementing new keyboard shortcuts.
 */

// Re-export only what's currently used
export {
  createHotkey,
  type HotkeyCallback,
  type HotkeyOptions,
} from "@tanstack/solid-hotkeys"

/**
 * Common hotkey patterns used throughout Ditto
 */
export const HOTKEYS = {
  CLOSE_MODAL: "Escape",
} as const
