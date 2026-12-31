import {
  detectPlatform,
  matchesKeyboardEvent,
  parseHotkey,
  type RawHotkeyChord,
} from "@tanstack/hotkeys"
import { createSignal } from "solid-js"
import { getPlatformInfo } from "@/lib/platform"

export type KeyboardShortcutAction =
  | "show-shortcuts"
  | "quick-search"
  | "search-chats"
  | "search-this-chat"
  | "switch-workspace"
  | "open-settings"
  | "new-chat"
  | "switch-model"
  | "focus-chat-input"
  | "toggle-live-mode"

export type KeyboardShortcutGroup = "Navigation" | "Chat"

export interface KeyboardShortcutDefinition {
  id: KeyboardShortcutAction
  label: string
  description: string
  group: KeyboardShortcutGroup
  defaultBinding: string
}

export const KEYBOARD_SHORTCUT_DEFINITIONS: KeyboardShortcutDefinition[] = [
  {
    id: "quick-search",
    label: "Quick search",
    description: "Find conversations, settings, and actions.",
    group: "Navigation",
    defaultBinding: "Mod+K",
  },
  {
    id: "search-chats",
    label: "Search chats",
    description: "Jump to the chat directory and search conversations.",
    group: "Navigation",
    defaultBinding: "Mod+Shift+F",
  },
  {
    id: "search-this-chat",
    label: "Search this chat",
    description: "Search the messages, media, and files in the open chat.",
    group: "Chat",
    defaultBinding: "Mod+F",
  },
  {
    id: "switch-workspace",
    label: "Switch workspace",
    description: "Move between your personal and shared workspaces.",
    group: "Navigation",
    defaultBinding: "Mod+Shift+K",
  },
  {
    id: "open-settings",
    label: "Open settings",
    description: "Jump straight to your settings.",
    group: "Navigation",
    defaultBinding: "Mod+Comma",
  },
  {
    id: "new-chat",
    label: "New chat",
    description: "Start a fresh conversation.",
    group: "Navigation",
    defaultBinding: "Alt+N",
  },
  {
    id: "switch-model",
    label: "Switch model",
    description: "Open the model picker from the composer.",
    group: "Chat",
    defaultBinding: "Alt+M",
  },
  {
    id: "focus-chat-input",
    label: "Focus chat input",
    description: "Move focus back to the message composer.",
    group: "Chat",
    defaultBinding: "Alt+C",
  },
  {
    id: "toggle-live-mode",
    label: "Start or end live mode",
    description: "Talk to Ditto by voice from anywhere in the app.",
    group: "Chat",
    defaultBinding: "Alt+L",
  },
  {
    id: "show-shortcuts",
    label: "Show shortcut reference",
    description: "Open the quick keyboard shortcut guide.",
    group: "Navigation",
    defaultBinding: "Shift+Slash",
  },
]

/** The shortcuts that do something now, for the lists people read. */
export function availableKeyboardShortcuts(options: {
  /** One chat per agent (DITTO-2110): there is no new chat to start. */
  threadsFolded: boolean
}): KeyboardShortcutDefinition[] {
  return KEYBOARD_SHORTCUT_DEFINITIONS.filter(
    ({ id }) => id !== "new-chat" || !options.threadsFolded
  )
}

const STORAGE_KEY = "ditto:keyboard-shortcuts:v1"
const shortcutActions = new Set<KeyboardShortcutAction>(
  KEYBOARD_SHORTCUT_DEFINITIONS.map((shortcut) => shortcut.id)
)
const defaultBindings = Object.fromEntries(
  KEYBOARD_SHORTCUT_DEFINITIONS.map((shortcut) => [
    shortcut.id,
    shortcut.defaultBinding,
  ])
) as Record<KeyboardShortcutAction, string>

function defaultKeyboardShortcut(action: KeyboardShortcutAction): string {
  if (action === "open-settings" && getPlatformInfo().isSafari) {
    return "Alt+Comma"
  }
  return defaultBindings[action]
}

const shortcutKeyAliases: Record<string, string> = {
  ",": "Comma",
  ".": "Period",
  "/": "Slash",
  "\\": "Backslash",
  " ": "Space",
}

const shortcutDisplayLabels: Record<string, string> = {
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  Backslash: "\\",
  Comma: ",",
  Escape: "Esc",
  Period: ".",
  Slash: "/",
  Space: "Space",
}

const shortcutRegistrationKeys: Record<string, string> = {
  Backslash: "\\",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Space: " ",
}

// The recorder stores the physical key in brackets, such as [KeyY] or [Comma].
const physicalKeyPattern = /^\[([A-Za-z][A-Za-z0-9]*)\]$/

/** The name of a physical key token, or the part itself for a logical key. */
function shortcutKeyName(part: string): string {
  const code = physicalKeyPattern.exec(part)?.[1]
  return code?.replace(/^(?:Key|Digit)(?=.$)/, "") ?? part
}

function normalizeBinding(binding: string): string {
  const parts = binding
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length === 0) return ""

  const key = shortcutKeyAliases[parts.at(-1) ?? ""] ?? parts.at(-1) ?? ""
  const modifierSet = new Set(parts.slice(0, -1))
  const modifiers = ["Mod", "Control", "Alt", "Shift", "Meta"].filter(
    (modifier) => modifierSet.has(modifier)
  )
  return [...modifiers, key.length === 1 ? key.toUpperCase() : key].join("+")
}

function isValidStoredBinding(binding: unknown): binding is string {
  if (typeof binding !== "string" || binding.length > 80) return false
  const normalized = normalizeBinding(binding)
  if (!normalized || !normalized.includes("+")) return false
  return normalized.split("+").at(-1)?.length !== 0
}

function readCustomBindings(): Partial<Record<KeyboardShortcutAction, string>> {
  if (typeof window === "undefined") return {}
  try {
    const parsed = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "{}"
    ) as Record<string, unknown>
    return Object.fromEntries(
      Object.entries(parsed).flatMap(([action, binding]) => {
        if (
          !shortcutActions.has(action as KeyboardShortcutAction) ||
          !isValidStoredBinding(binding)
        ) {
          return []
        }
        const shortcutAction = action as KeyboardShortcutAction
        const normalized = normalizeBinding(binding)
        return normalized === defaultKeyboardShortcut(shortcutAction)
          ? []
          : [[shortcutAction, normalized]]
      })
    )
  } catch {
    return {}
  }
}

const [customBindings, setCustomBindings] =
  createSignal<Partial<Record<KeyboardShortcutAction, string>>>(
    readCustomBindings()
  )

function persistCustomBindings(
  bindings: Partial<Record<KeyboardShortcutAction, string>>
): void {
  if (typeof window === "undefined") return
  try {
    if (Object.keys(bindings).length === 0) {
      localStorage.removeItem(STORAGE_KEY)
      return
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(bindings))
  } catch {
    // Shortcut persistence is best-effort in restricted browser contexts.
  }
}

export function keyboardShortcut(action: KeyboardShortcutAction): string {
  return customBindings()[action] ?? defaultKeyboardShortcut(action)
}

export function setKeyboardShortcut(
  action: KeyboardShortcutAction,
  binding: string
): void {
  const normalized = normalizeBinding(binding)
  if (!isValidStoredBinding(normalized)) return

  setCustomBindings((current) => {
    const next = { ...current }
    if (normalized === defaultKeyboardShortcut(action)) {
      delete next[action]
    } else {
      next[action] = normalized
    }
    persistCustomBindings(next)
    return next
  })
}

export function resetKeyboardShortcut(
  action: KeyboardShortcutAction
): KeyboardShortcutDefinition | undefined {
  // The original chord may have been reassigned. Compare the platform keys
  // so a recorded Alt+[KeyN] also occupies the logical default Alt+N.
  const chord = (binding: string) =>
    normalizeBinding(shortcutAriaKeyShortcuts(binding))
  const target = chord(defaultKeyboardShortcut(action))
  const conflict = KEYBOARD_SHORTCUT_DEFINITIONS.find(
    ({ id }) => id !== action && chord(keyboardShortcut(id)) === target
  )
  if (conflict) return conflict

  setCustomBindings((current) => {
    if (!(action in current)) return current
    const next = { ...current }
    delete next[action]
    persistCustomBindings(next)
    return next
  })
  return undefined
}

export function resetAllKeyboardShortcuts(): void {
  persistCustomBindings({})
  setCustomBindings({})
}

export function isKeyboardShortcutCustomized(
  action: KeyboardShortcutAction
): boolean {
  return action in customBindings()
}

export function findKeyboardShortcutConflict(
  action: KeyboardShortcutAction,
  event: KeyboardEvent
): KeyboardShortcutDefinition | undefined {
  const platform = detectPlatform()
  return KEYBOARD_SHORTCUT_DEFINITIONS.find(
    ({ id }) =>
      id !== action &&
      matchesKeyboardEvent(
        event,
        parseHotkey(registerableKeyboardShortcut(id), platform),
        platform
      )
  )
}

export function isCompleteKeyboardShortcut(binding: string): boolean {
  return isValidStoredBinding(normalizeBinding(binding))
}

export function shortcutDisplayParts(
  binding: string,
  isMac = getPlatformInfo().isMac
): string[] {
  return normalizeBinding(binding)
    .split("+")
    .map((part) => {
      if (part === "Mod") return isMac ? "⌘" : "Ctrl"
      if (part === "Control") return isMac ? "⌃" : "Ctrl"
      if (part === "Alt") return isMac ? "⌥" : "Alt"
      if (part === "Shift") return isMac ? "⇧" : "Shift"
      if (part === "Meta") return isMac ? "⌘" : "Win"
      const key = shortcutKeyName(part)
      return shortcutDisplayLabels[key] ?? key
    })
}

export function shortcutAriaLabel(
  binding: string,
  isMac = getPlatformInfo().isMac
): string {
  return shortcutDisplayParts(binding, isMac)
    .map((part) => {
      if (part === "⌘") return "Command"
      if (part === "⌃") return "Control"
      if (part === "⌥") return "Option"
      if (part === "⇧") return "Shift"
      if (part === "↑") return "Arrow Up"
      if (part === "↓") return "Arrow Down"
      if (part === "←") return "Arrow Left"
      if (part === "→") return "Arrow Right"
      return part
    })
    .join(" plus ")
}

export function shortcutAriaKeyShortcuts(
  binding: string,
  isMac = getPlatformInfo().isMac
): string {
  return normalizeBinding(binding)
    .split("+")
    .map((part) => {
      if (part === "Mod") return isMac ? "Meta" : "Control"
      const key = shortcutKeyName(part)
      if (key === "Comma") return ","
      if (key === "Period") return "."
      if (key === "Slash") return "/"
      if (key === "Backslash") return "\\"
      return key
    })
    .join("+")
}

export function registerableKeyboardShortcut(
  action: KeyboardShortcutAction
): RawHotkeyChord {
  const parts = keyboardShortcut(action).split("+")
  const key = parts.at(-1) ?? ""
  const code = physicalKeyPattern.exec(key)?.[1]
  const modifiers = new Set(parts.slice(0, -1))
  const flags = {
    mod: modifiers.has("Mod"),
    ctrl: modifiers.has("Control"),
    shift: modifiers.has("Shift"),
    alt: modifiers.has("Alt"),
    meta: modifiers.has("Meta"),
  }
  return code
    ? { ...flags, code }
    : { ...flags, key: shortcutRegistrationKeys[key] ?? key }
}
