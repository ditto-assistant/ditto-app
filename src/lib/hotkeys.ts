/**
 * TanStack Hotkeys utilities for Ditto
 *
 * Provides type-safe keyboard shortcut management with cross-platform support.
 * Uses `Mod` key which automatically maps to:
 * - Cmd on macOS
 * - Ctrl on Windows/Linux
 *
 * @example
 * ```tsx
 * import { createHotkey } from '@/lib/hotkeys'
 *
 * function MyComponent() {
 *   createHotkey('Escape', () => closeModal())
 *   createHotkey('Mod+S', (e) => { e.preventDefault(); save() })
 *   return <div>Press Esc to close</div>
 * }
 * ```
 */

export {
  createHeldKeyCodes,
  createHeldKeys,
  createHotkey,
  createHotkeyRecorder,
  createHotkeySequence,
  createKeyHold,
  type HotkeyCallback,
  type HotkeyOptions,
  HotkeysProvider,
} from "@tanstack/solid-hotkeys"

/**
 * Common hotkey patterns used throughout Ditto
 */
export const HOTKEYS = {
  // Modal shortcuts
  CLOSE_MODAL: "Escape",

  // Editing shortcuts
  SAVE: "Mod+S",
  UNDO: "Mod+Z",
  REDO: "Mod+Shift+Z",

  // Navigation shortcuts
  NEXT_TAB: "Mod+]",
  PREV_TAB: "Mod+[",

  // Common actions
  SEND: "Mod+Enter",
  NEW_LINE: "Shift+Enter",
  SEARCH: "Mod+K",
} as const
