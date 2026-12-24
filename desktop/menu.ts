import type { MenuItemConstructorOptions } from "electron"

export type DesktopCommand = "new-chat" | "settings"

interface DesktopMenuOptions {
  appName: string
  isMac: boolean
  isPackaged: boolean
  onCommand: (command: DesktopCommand) => void
  onTraverseHistory: (offset: -1 | 1, windowId?: number) => void
  onOpenDocs: () => void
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
}

export function buildDesktopMenuTemplate({
  appName,
  isMac,
  isPackaged,
  onCommand,
  onTraverseHistory,
  onOpenDocs,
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
}: DesktopContextMenuOptions): MenuItemConstructorOptions[] {
  if (isEditable) {
    return [
      { enabled: canUndo, role: "undo" },
      { enabled: canRedo, role: "redo" },
      { type: "separator" },
      { enabled: canCut, role: "cut" },
      { enabled: canCopy || hasSelection, role: "copy" },
      { enabled: canPaste, role: "paste" },
      { enabled: canDelete, role: "delete" },
      { type: "separator" },
      { enabled: canSelectAll, role: "selectAll" },
    ]
  }

  if (!hasSelection) return []

  return [
    { enabled: canCopy || hasSelection, role: "copy" },
    { type: "separator" },
    { enabled: canSelectAll, role: "selectAll" },
  ]
}
