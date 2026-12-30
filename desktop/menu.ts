import type { MenuItemConstructorOptions } from "electron"

import type { DesktopMediaKind } from "./security"

export type DesktopCommand = "new-chat" | "settings"

interface DesktopMenuOptions {
  appName: string
  isMac: boolean
  isPackaged: boolean
  onCommand: (command: DesktopCommand) => void
  onTraverseHistory: (offset: -1 | 1, windowId?: number) => void
  onOpenDocs: () => void
  onOpenLauncher?: () => void
  onCheckUpdates?: () => void
  onResumeLocalComputer?: () => void
  onStopLocalComputer?: () => void
}

interface DesktopContextMenuOptions {
  canCopy?: boolean
  canCut?: boolean
  canDelete?: boolean
  canPaste?: boolean
  canRedo?: boolean
  canSelectAll?: boolean
  canUndo?: boolean
  hasSelection: boolean
  isEditable: boolean
  linkURL?: string
  onCopyImage?: () => void
  onCopyLink?: (url: string) => void
  onOpenLink?: (url: string) => void
  onReplaceMisspelling?: (suggestion: string) => void
  /** Leave out when the media cannot be saved. */
  saveMedia?: { kind: DesktopMediaKind; onSave: () => void }
  spellingSuggestions?: readonly string[]
}

const SAVE_MEDIA_LABELS: Record<DesktopMediaKind, string> = {
  audio: "Save Audio As…",
  image: "Save Image As…",
  video: "Save Video As…",
}

export function buildDesktopMenuTemplate({
  appName,
  isMac,
  isPackaged,
  onCommand,
  onTraverseHistory,
  onOpenDocs,
  onOpenLauncher,
  onCheckUpdates,
  onResumeLocalComputer,
  onStopLocalComputer,
}: DesktopMenuOptions): MenuItemConstructorOptions[] {
  // The renderer owns the user-editable Settings shortcut.
  const settingsItem: MenuItemConstructorOptions = {
    click: () => onCommand("settings"),
    label: "Settings",
  }

  return [
    ...(isMac
      ? [
          {
            label: appName,
            submenu: [
              { role: "about" as const },
              ...(onCheckUpdates
                ? [{ label: "Check for Updates…", click: onCheckUpdates }]
                : []),
              { type: "separator" as const },
              settingsItem,
              ...(onStopLocalComputer || onResumeLocalComputer
                ? [
                    { type: "separator" as const },
                    {
                      click: onResumeLocalComputer ?? onStopLocalComputer,
                      label: onResumeLocalComputer
                        ? "Resume on this Mac"
                        : "STOP Local Computer Control",
                    },
                  ]
                : []),
              { type: "separator" as const },
              { role: "services" as const },
              { type: "separator" as const },
              { role: "hide" as const },
              { role: "hideOthers" as const },
              { role: "unhide" as const },
              { type: "separator" as const },
              { role: "quit" as const },
            ],
          },
        ]
      : []),
    {
      label: "File",
      submenu: [
        {
          accelerator: "CmdOrCtrl+N",
          click: () => onCommand("new-chat"),
          label: "New Chat",
        },
        ...(onOpenLauncher
          ? [{ label: "Open Launcher", click: onOpenLauncher }]
          : []),
        ...(!isMac ? [settingsItem] : []),
        { type: "separator" as const },
        isMac ? { role: "close" as const } : { role: "quit" as const },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "pasteAndMatchStyle" },
        { role: "delete" },
        { type: "separator" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        {
          label: "Back",
          accelerator: isMac ? "Cmd+[" : "Alt+Left",
          click: (_item, window) => onTraverseHistory(-1, window?.id),
        },
        {
          label: "Forward",
          accelerator: isMac ? "Cmd+]" : "Alt+Right",
          click: (_item, window) => onTraverseHistory(1, window?.id),
        },
        { type: "separator" },
        ...(isPackaged
          ? []
          : ([
              { role: "reload" },
              { role: "forceReload" },
              { role: "toggleDevTools" },
              { type: "separator" },
            ] satisfies MenuItemConstructorOptions[])),
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        ...(isMac
          ? [
              { role: "zoom" as const },
              { type: "separator" as const },
              { role: "front" as const },
            ]
          : [{ role: "close" as const }]),
      ],
    },
    {
      label: "Help",
      submenu: [
        {
          click: onOpenDocs,
          label: "Ditto Docs",
        },
        ...(!isMac && onCheckUpdates
          ? [
              { type: "separator" as const },
              { label: "Check for Updates…", click: onCheckUpdates },
            ]
          : []),
      ],
    },
  ]
}

export function buildDesktopContextMenuTemplate({
  canCopy = false,
  canCut = false,
  canDelete = false,
  canPaste = false,
  canRedo = false,
  canSelectAll = false,
  canUndo = false,
  hasSelection,
  isEditable,
  linkURL,
  onCopyImage,
  onCopyLink,
  onOpenLink,
  onReplaceMisspelling,
  saveMedia,
  spellingSuggestions = [],
}: DesktopContextMenuOptions): MenuItemConstructorOptions[] {
  const template: MenuItemConstructorOptions[] = []
  if (isEditable) {
    if (onReplaceMisspelling && spellingSuggestions.length > 0) {
      template.push(
        ...spellingSuggestions.map((suggestion) => ({
          label: suggestion,
          click: () => onReplaceMisspelling(suggestion),
        })),
        { type: "separator" }
      )
    }
    template.push(
      { enabled: canUndo, role: "undo" },
      { enabled: canRedo, role: "redo" },
      { type: "separator" },
      { enabled: canCut, role: "cut" },
      { enabled: canCopy || hasSelection, role: "copy" },
      { enabled: canPaste, role: "paste" },
      { enabled: canPaste, role: "pasteAndMatchStyle" },
      { enabled: canDelete, role: "delete" },
      { type: "separator" },
      { enabled: canSelectAll, role: "selectAll" }
    )
  } else if (hasSelection) {
    template.push(
      { enabled: canCopy || hasSelection, role: "copy" },
      { type: "separator" },
      { enabled: canSelectAll, role: "selectAll" }
    )
  }

  const link = linkURL ? URL.parse(linkURL) : null
  if (link) {
    const isWebLink = link.protocol === "http:" || link.protocol === "https:"
    const linkActions: MenuItemConstructorOptions[] = []
    // The caller passes onOpenLink only for a link its policy lets Ditto open,
    // which includes approved deep links such as discord: and mailto:.
    if (onOpenLink && !link.username && !link.password) {
      linkActions.push({
        label: isWebLink ? "Open Link in Browser" : "Open Link",
        click: () => onOpenLink(link.href),
      })
    }
    if (onCopyLink && isWebLink) {
      linkActions.push({
        label: "Copy Link Address",
        click: () => onCopyLink(link.href),
      })
    }
    pushGroup(template, linkActions)
  }

  const mediaActions: MenuItemConstructorOptions[] = []
  if (onCopyImage)
    mediaActions.push({ label: "Copy Image", click: () => onCopyImage() })
  if (saveMedia) {
    mediaActions.push({
      label: SAVE_MEDIA_LABELS[saveMedia.kind],
      click: () => saveMedia.onSave(),
    })
  }
  pushGroup(template, mediaActions)
  return template
}

function pushGroup(
  template: MenuItemConstructorOptions[],
  items: MenuItemConstructorOptions[]
): void {
  if (template.length > 0 && items.length > 0)
    template.push({ type: "separator" })
  template.push(...items)
}
