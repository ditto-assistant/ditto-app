import type {
  ComposerShortcutId,
  ComposerShortcuts,
  DevicePreferences,
  MessageActionId,
  MessageActions,
} from "@/api/devicePreferences"

export const MOBILE_SHORTCUT_LIMIT = 5
export const DESKTOP_SHORTCUT_LIMIT = 6

export const COMPOSER_SHORTCUT_ORDER: ComposerShortcutId[] = [
  "expand",
  "attachments",
  "camera",
  "photo_library",
  "pdf",
  "audio_file",
  "voice",
  "model",
  "live_mode",
  "settings",
]

export const MESSAGE_ACTION_ORDER: MessageActionId[] = [
  "copy",
  "bookmark",
  "show_memories",
  "delete",
]

export type ChatCustomizationOptions = {
  hasCamera: boolean
  isDesktop: boolean
}

export function getDefaultComposerShortcutIds(
  options: ChatCustomizationOptions
): ComposerShortcutId[] {
  const base = options.isDesktop
    ? ([
        "expand",
        "attachments",
        "photo_library",
        "pdf",
        "voice",
        "model",
        "settings",
      ] satisfies ComposerShortcutId[])
    : ([
        "expand",
        "camera",
        "attachments",
        "voice",
        "model",
        "settings",
      ] satisfies ComposerShortcutId[])

  return normalizeComposerShortcutIds(base, options)
}

export function getDefaultComposerShortcuts(
  options: ChatCustomizationOptions
): ComposerShortcuts {
  return {
    version: 1,
    pinned: getDefaultComposerShortcutIds(options),
  }
}

export function getDefaultMessageActions(): MessageActions {
  return {
    version: 1,
    inline: ["copy"],
  }
}

export function getDefaultDevicePreferences(
  options: ChatCustomizationOptions
): DevicePreferences {
  return {
    device_id: "current-device",
    composer_shortcuts: getDefaultComposerShortcuts(options),
    message_actions: getDefaultMessageActions(),
    has_saved_preferences: false,
  }
}

export function normalizeComposerShortcutIds(
  ids: ComposerShortcutId[],
  options: ChatCustomizationOptions
): ComposerShortcutId[] {
  const filtered = COMPOSER_SHORTCUT_ORDER.filter((shortcutId) => {
    if (!ids.includes(shortcutId)) return false
    if (shortcutId === "camera" && !options.hasCamera) return false
    return true
  })

  const filled = [...filtered]
  for (const shortcutId of getDefaultComposerShortcutIdsFallback(options)) {
    if (filled.includes(shortcutId)) continue
    filled.push(shortcutId)
  }

  return filled.slice(0, getComposerShortcutLimit(options))
}

export function normalizeMessageActionIds(
  ids: MessageActionId[]
): MessageActionId[] {
  const filtered = MESSAGE_ACTION_ORDER.filter((actionId) =>
    ids.includes(actionId)
  )
  return filtered.length > 0 ? filtered : ["copy"]
}

export function getComposerShortcutLimit(
  options: ChatCustomizationOptions
): number {
  return options.isDesktop ? DESKTOP_SHORTCUT_LIMIT : MOBILE_SHORTCUT_LIMIT
}

function getDefaultComposerShortcutIdsFallback(
  options: ChatCustomizationOptions
): ComposerShortcutId[] {
  const defaults = options.isDesktop
    ? ([
        "expand",
        "attachments",
        "photo_library",
        "pdf",
        "voice",
        "model",
        "camera",
        "audio_file",
        "live_mode",
        "settings",
      ] satisfies ComposerShortcutId[])
    : ([
        "expand",
        "camera",
        "attachments",
        "voice",
        "model",
        "live_mode",
        "settings",
        "photo_library",
        "pdf",
        "audio_file",
      ] satisfies ComposerShortcutId[])

  return defaults.filter((shortcutId) => {
    if (shortcutId === "camera" && !options.hasCamera) return false
    return true
  })
}
