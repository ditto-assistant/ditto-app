import type { MenuItemConstructorOptions } from "electron"
import { describe, expect, it, vi } from "vitest"
import {
  buildDesktopContextMenuTemplate,
  buildDesktopMenuTemplate,
  type DesktopCommand,
} from "./menu"

function buildMenu(options: { isMac?: boolean; isPackaged?: boolean } = {}) {
  const commands: DesktopCommand[] = []
  const onOpenDocs = vi.fn()
  const onTraverseHistory = vi.fn()
  const template = buildDesktopMenuTemplate({
    appName: "Ditto",
    isMac: options.isMac ?? false,
    isPackaged: options.isPackaged ?? true,
    onCommand: (command) => commands.push(command),
    onOpenDocs,
    onTraverseHistory,
  })

  return { commands, onOpenDocs, onTraverseHistory, template }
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
  it("offers a local resume instead of a second STOP while stopped", () => {
    const stop = vi.fn()
    const resume = vi.fn()
    const options = {
      appName: "Ditto",
      isMac: true,
      isPackaged: true,
      onOpenDocs: vi.fn(),
      onCommand: vi.fn(),
      onTraverseHistory: vi.fn(),
      onStopLocalComputer: stop,
    }
    expect(
      child(
        buildDesktopMenuTemplate(options),
        "Ditto",
        "STOP Local Computer Control"
      ).click
    ).toBe(stop)
    const stopped = buildDesktopMenuTemplate({
      ...options,
      onResumeLocalComputer: resume,
    })
    expect(child(stopped, "Ditto", "Resume on this Mac").click).toBe(resume)
    expect(
      submenu(topLevel(stopped, "Ditto")).some((item) => item.click === stop)
    ).toBe(false)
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
    expect(child(template, "File", "Settings").accelerator).toBeUndefined()
  })

  it.each([
    { isMac: true, back: "Cmd+[", forward: "Cmd+]" },
    { isMac: false, back: "Alt+Left", forward: "Alt+Right" },
  ])(
    "uses the platform history shortcuts in the View menu (%j)",
    (bindings) => {
      const { onTraverseHistory, template } = buildMenu(bindings)
      const back = child(template, "View", "Back")
      const forward = child(template, "View", "Forward")
      expect(back.accelerator).toBe(bindings.back)
      expect(forward.accelerator).toBe(bindings.forward)
      const window = { id: 42 } as Parameters<NonNullable<typeof back.click>>[1]
      back.click?.(undefined as never, window, undefined as never)
      forward.click?.(undefined as never, window, undefined as never)
      expect(onTraverseHistory.mock.calls).toEqual([
        [-1, 42],
        [1, 42],
      ])
    }
  )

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
    expect(child(template, "Ditto", "Settings").accelerator).toBeUndefined()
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
      onTraverseHistory: vi.fn(),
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

    const onCheckWinUpdates = vi.fn()
    const winTemplate = buildDesktopMenuTemplate({
      appName: "Ditto",
      isMac: false,
      isPackaged: true,
      onCommand: vi.fn(),
      onTraverseHistory: vi.fn(),
      onOpenDocs: vi.fn(),
      onCheckUpdates: onCheckWinUpdates,
    })
    child(winTemplate, "Help", "Check for Updates…").click?.(
      undefined as never,
      undefined,
      undefined as never
    )
    expect(onCheckWinUpdates).toHaveBeenCalledOnce()
    expect(
      submenu(topLevel(buildMenu({ isMac: false }).template, "Help")).some(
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
