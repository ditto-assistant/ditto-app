import type { MenuItemConstructorOptions } from "electron"
import { describe, expect, it, vi } from "vitest"
import {
  buildDesktopContextMenuTemplate,
  buildDesktopMenuTemplate,
  type DesktopCommand,
} from "./menu"

function buildMenu(
  options: {
    isMac?: boolean
    isPackaged?: boolean
    onZoom?: Parameters<typeof buildDesktopMenuTemplate>[0]["onZoom"]
  } = {}
) {
  const commands: DesktopCommand[] = []
  const onOpenDocs = vi.fn()
  const template = buildDesktopMenuTemplate({
    appName: "Ditto",
    isMac: options.isMac ?? false,
    isPackaged: options.isPackaged ?? true,
    onCommand: (command) => commands.push(command),
    onZoom: options.onZoom,
    onOpenDocs,
  })

  return { commands, onOpenDocs, template }
}

function submenu(
  item: MenuItemConstructorOptions
): MenuItemConstructorOptions[] {
  return Array.isArray(item.submenu) ? item.submenu : []
}

function topLevel(
  template: MenuItemConstructorOptions[],
  label: string
): MenuItemConstructorOptions {
  const item = template.find((item) => item.label === label)
  expect(item).toBeTruthy()
  return item!
}

function child(
  template: MenuItemConstructorOptions[],
  parentLabel: string,
  childLabel: string
): MenuItemConstructorOptions {
  const item = submenu(topLevel(template, parentLabel)).find(
    (item) => item.label === childLabel
  )
  expect(item).toBeTruthy()
  return item!
}

function roles(items: MenuItemConstructorOptions[]): string[] {
  return items.flatMap((item) => (item.role ? [item.role] : []))
}

describe("buildDesktopMenuTemplate", () => {
  it("routes zoom commands with standard shortcuts to the selected window", () => {
    const onZoom = vi.fn()
    const { template } = buildMenu({ onZoom })
    const window = {} as never
    for (const [label, accelerator, operation] of [
      ["Actual Size", "CmdOrCtrl+0", "reset"],
      ["Zoom In", "CmdOrCtrl+Plus", "in"],
      ["Zoom Out", "CmdOrCtrl+-", "out"],
    ]) {
      const item = child(template, "View", label)
      expect(item.accelerator).toBe(accelerator)
      expect(item.role).toBeUndefined()
      item.click?.({} as never, window, {} as never)
      expect(onZoom).toHaveBeenLastCalledWith(operation, window)
    }
  })
  it("offers Find in Page on both platforms", () => {
    for (const isMac of [false, true]) {
      const { commands, template } = buildMenu({ isMac })
      const find = child(template, "View", "Find in Page…")
      expect(find.accelerator).toBe("CmdOrCtrl+F")
      find.click?.(undefined as never, undefined, undefined as never)
      expect(commands).toEqual(["find-in-page"])
    }
  })

  it("wires common desktop commands to renderer command events", () => {
    const { commands, template } = buildMenu()

    child(template, "File", "New Chat").click?.(
      undefined as never,
      undefined,
      undefined as never
    )
    child(template, "File", "Settings").click?.(
      undefined as never,
      undefined,
      undefined as never
    )

    expect(commands).toEqual(["new-chat", "settings"])
    expect(child(template, "File", "New Chat").accelerator).toBe("CmdOrCtrl+N")
    expect(child(template, "File", "Settings").accelerator).toBe("CmdOrCtrl+,")
  })

  it("keeps reload and devtools out of packaged app menus", () => {
    const { template } = buildMenu({ isPackaged: true })

    expect(roles(submenu(topLevel(template, "View")))).toEqual([
      "resetZoom",
      "zoomIn",
      "zoomOut",
      "togglefullscreen",
    ])
  })

  it("includes reload and devtools roles in development menus", () => {
    const { template } = buildMenu({ isPackaged: false })

    expect(roles(submenu(topLevel(template, "View")))).toEqual([
      "reload",
      "forceReload",
      "toggleDevTools",
      "resetZoom",
      "zoomIn",
      "zoomOut",
      "togglefullscreen",
    ])
  })

  it("uses platform-appropriate macOS app and window menu roles", () => {
    const { commands, template } = buildMenu({ isMac: true })

    expect(template[0]?.label).toBe("Ditto")
    expect(child(template, "Ditto", "Settings").accelerator).toBe("CmdOrCtrl+,")
    expect(
      submenu(topLevel(template, "File")).some(
        (item) => item.label === "Settings"
      )
    ).toBe(false)
    expect(roles(submenu(topLevel(template, "File")))).toContain("close")
    expect(roles(submenu(topLevel(template, "Window")))).toEqual([
      "minimize",
      "zoom",
      "front",
    ])

    child(template, "Ditto", "Settings").click?.(
      undefined as never,
      undefined,
      undefined as never
    )
    expect(commands).toEqual(["settings"])
  })

  it("exposes the update command only when the updater is available", () => {
    const onCheckUpdates = vi.fn()
    const template = buildDesktopMenuTemplate({
      appName: "Ditto",
      isMac: true,
      isPackaged: true,
      onCommand: vi.fn(),
      onOpenDocs: vi.fn(),
      onCheckUpdates,
    })
    child(template, "Ditto", "Check for Updates…").click?.(
      undefined as never,
      undefined,
      undefined as never
    )
    expect(onCheckUpdates).toHaveBeenCalledOnce()
    expect(
      submenu(topLevel(buildMenu({ isMac: true }).template, "Ditto")).some(
        (item) => item.label === "Check for Updates…"
      )
    ).toBe(false)
  })

  it("keeps expected edit, window, and help menu affordances", () => {
    const { onOpenDocs, template } = buildMenu()

    expect(roles(submenu(topLevel(template, "Edit")))).toEqual([
      "undo",
      "redo",
      "cut",
      "copy",
      "paste",
      "pasteAndMatchStyle",
      "delete",
      "selectAll",
    ])
    expect(roles(submenu(topLevel(template, "Window")))).toEqual([
      "minimize",
      "close",
    ])

    child(template, "Help", "Ditto Docs").click?.(
      undefined as never,
      undefined,
      undefined as never
    )
    expect(onOpenDocs).toHaveBeenCalledTimes(1)
  })
})

describe("buildDesktopContextMenuTemplate", () => {
  it("shows copy affordances for selected page text", () => {
    const template = buildDesktopContextMenuTemplate({
      canCopy: true,
      canSelectAll: true,
      hasSelection: true,
      isEditable: false,
    })

    expect(roles(template)).toEqual(["copy", "selectAll"])
  })

  it("does not show a context menu for non-editable text without a selection", () => {
    const template = buildDesktopContextMenuTemplate({
      hasSelection: false,
      isEditable: false,
    })

    expect(template).toEqual([])
  })

  it("shows edit actions for editable fields", () => {
    const template = buildDesktopContextMenuTemplate({
      canCopy: true,
      canCut: true,
      canDelete: true,
      canPaste: true,
      canRedo: false,
      canSelectAll: true,
      canUndo: true,
      hasSelection: true,
      isEditable: true,
    })

    expect(roles(template)).toEqual([
      "undo",
      "redo",
      "cut",
      "copy",
      "paste",
      "delete",
      "selectAll",
    ])
    expect(template.find((item) => item.role === "redo")?.enabled).toBe(false)
    expect(template.find((item) => item.role === "paste")?.enabled).toBe(true)
  })
})
