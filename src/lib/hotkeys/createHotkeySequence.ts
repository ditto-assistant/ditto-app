import { createHotkey, type CreateHotkeySequenceOptions } from "./createHotkey"
import type { HotkeyCallback, HotkeySequence } from "@tanstack/hotkeys"

export type { CreateHotkeySequenceOptions } from "./createHotkey"

/** Compatibility alias; new code can pass sequences directly to createHotkey. */
export function createHotkeySequence(
  sequence: HotkeySequence | (() => HotkeySequence),
  callback: HotkeyCallback,
  options:
    | CreateHotkeySequenceOptions
    | (() => CreateHotkeySequenceOptions) = {}
): void {
  createHotkey(sequence, callback, options)
}
