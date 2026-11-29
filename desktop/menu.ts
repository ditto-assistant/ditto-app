import type { MenuItemConstructorOptions } from "electron"

export type DesktopCommand = "new-chat" | "settings"

interface DesktopMenuOptions {
  appName: string
  isMac: boolean
  isPackaged: boolean
  onCommand: (command: DesktopCommand) => void
  onOpenDocs: () => void
  onCheckUpdates?: () => void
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
  onCopyLink?: (url: string) => void
  onOpenLink?: (url: string) => void
}

export function buildDesktopMenuTemplate({
  appName,
  isMac,
  isPackaged,
  onCommand,
  onOpenDocs,
  onCheckUpdates,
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
  onCopyLink,
  onOpenLink,
}: DesktopContextMenuOptions): MenuItemConstructorOptions[] {
  const template: MenuItemConstructorOptions[] = []
  if (isEditable) {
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
  if (link && (link.protocol === "http:" || link.protocol === "https:")) {
    const linkActions: MenuItemConstructorOptions[] = []
    if (onOpenLink && !link.username && !link.password) {
      linkActions.push({
        label: "Open Link in Browser",
        click: () => onOpenLink(link.href),
      })
    }
    if (onCopyLink) {
      linkActions.push({
        label: "Copy Link Address",
        click: () => onCopyLink(link.href),
      })
    }
    if (template.length && linkActions.length)
      template.push({ type: "separator" })
    template.push(...linkActions)
  }
  return template
}
