import type { BaseWindow, MenuItemConstructorOptions } from "electron"
import type { DesktopEditCommand } from "./edit"

export type DesktopCommand = "new-chat" | "settings"

interface DesktopMenuOptions {
  onEdit: (command: DesktopEditCommand, window?: BaseWindow) => void
  appName: string
  isMac: boolean
  isPackaged: boolean
  onCommand: (command: DesktopCommand) => void
  onOpenDocs: () => void
  onCheckUpdates?: () => void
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
  onEdit,
  appName,
  isMac,
  isPackaged,
  onCommand,
  onOpenDocs,
  onCheckUpdates,
  onStopLocalComputer,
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
              ...(onStopLocalComputer
                ? [
                    { type: "separator" as const },
                    {
                      click: onStopLocalComputer,
                      label: "STOP Local Computer Control",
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
        {
          label: "Undo",
          accelerator: "CmdOrCtrl+Z",
          click: (_item, window) => onEdit("undo", window),
        },
        {
          label: "Redo",
          accelerator: isMac ? "Shift+Command+Z" : "Control+Y",
          click: (_item, window) => onEdit("redo", window),
        },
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
