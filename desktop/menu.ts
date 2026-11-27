import type { BaseWindow, MenuItemConstructorOptions } from "electron"

export type DesktopCommand = "new-chat" | "settings" | "find-in-page"
export type DesktopZoomCommand = "reset" | "in" | "out"

interface DesktopMenuOptions {
  appName: string
  isMac: boolean
  isPackaged: boolean
  onCommand: (command: DesktopCommand) => void
  onOpenDocs: () => void
  onCheckUpdates?: () => void
  onZoom?: (command: DesktopZoomCommand, window: BaseWindow | undefined) => void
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
  onOpenDocs,
  onCheckUpdates,
  onZoom,
}: DesktopMenuOptions): MenuItemConstructorOptions[] {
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
              {
                accelerator: "CmdOrCtrl+,",
                click: () => onCommand("settings"),
                label: "Settings",
              },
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
        ...(!isMac
          ? [
              {
                accelerator: "CmdOrCtrl+,",
                click: () => onCommand("settings"),
                label: "Settings",
              },
            ]
          : []),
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
        ...(isPackaged
          ? []
          : ([
              { role: "reload" },
              { role: "forceReload" },
              { role: "toggleDevTools" },
              { type: "separator" },
            ] satisfies MenuItemConstructorOptions[])),
        {
          accelerator: "CmdOrCtrl+F",
          label: "Find in Page…",
          click: () => onCommand("find-in-page"),
        },
        { type: "separator" },
        ...(onZoom
          ? ([
              {
                label: "Actual Size",
                accelerator: "CmdOrCtrl+0",
                click: (_item, window) => onZoom("reset", window),
              },
              {
                label: "Zoom In",
                accelerator: "CmdOrCtrl+Plus",
                click: (_item, window) => onZoom("in", window),
              },
              {
                label: "Zoom Out",
                accelerator: "CmdOrCtrl+-",
                click: (_item, window) => onZoom("out", window),
              },
            ] satisfies MenuItemConstructorOptions[])
          : ([
              { role: "resetZoom" },
              { role: "zoomIn" },
              { role: "zoomOut" },
            ] satisfies MenuItemConstructorOptions[])),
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
