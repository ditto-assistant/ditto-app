import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { TranslationProvider } from "solid-translate"
import { afterEach, describe, expect, it, vi } from "vitest"
import type {
  DesktopSessionStartInventory,
  DesktopSessionStartSession,
  DesktopSessionStartStatus,
  DittoDesktopSessionStartAPI,
} from "@/types/desktop"

const [mockUser, setMockUser] = createSignal<{ uid: string } | null>({
  uid: "u-1",
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mockUser }),
}))

const toastError = vi.fn()
vi.mock("@/lib/toast", () => ({
  toast: { error: (...args: unknown[]) => toastError(...args) },
}))

import DesktopSessionStart from "./DesktopSessionStart"

function inventory(
  patch: Partial<DesktopSessionStartInventory> = {}
): DesktopSessionStartInventory {
  return {
    version: 1,
    collectedAt: "2026-12-11T15:00:00.000Z",
    heyditto: { version: "3.39.0", source: "desktop" },
    profile: "default",
    defaultInference: "cliproxy",
    router: { available: true, endpoint: "my-endpoint" },
    cliproxy: {
      state: "ready",
      available: true,
      models: ["claude-sonnet-4-6", "gpt-5.2"],
    },
    projects: [{ name: "app", path: "/Users/me/code/app", git: true }],
    harnesses: [
      {
        id: "claude-code",
        name: "Claude Code",
        installed: true,
        version: "2.1.40",
        signedIn: true,
        startable: true,
        inference: ["router", "cliproxy", "native"],
        models: { cliproxy: ["claude-sonnet-4-6"], native: ["sonnet", "opus"] },
      },
      {
        id: "codex",
        name: "Codex",
        installed: true,
        signedIn: false,
        startable: true,
        inference: ["router"],
        models: {},
      },
      {
        id: "cursor",
        name: "Cursor",
        installed: true,
        signedIn: null,
        startable: false,
        inference: ["native"],
        models: {},
      },
      {
        id: "pi",
        name: "Pi",
        installed: false,
        signedIn: null,
        startable: false,
        inference: [],
        models: {},
      },
    ],
    ...patch,
  }
}

function session(
  patch: Partial<DesktopSessionStartSession> = {}
): DesktopSessionStartSession {
  return {
    requestId: "11111111-1111-4111-8111-111111111111",
    sessionId: "session-1",
    harness: "claude-code",
    harnessName: "Claude Code",
    project: "app",
    model: "sonnet",
    inference: "native",
    permissionMode: "default",
    title: "Fix the login bug",
    status: "running",
    startedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    endedAt: null,
    stoppable: true,
    ...patch,
  }
}

function makeStatus(
  patch: Partial<DesktopSessionStartStatus> = {}
): DesktopSessionStartStatus {
  return {
    enabled: false,
    permissionMode: "default",
    machineName: "Mac-mini",
    connected: true,
    cliAvailable: true,
    cliVersion: "3.39.0",
    inventoryState: "off",
    inventory: null,
    projectPaths: [],
    sessions: [],
    ...patch,
  }
}

function setupBridge(initial: DesktopSessionStartStatus) {
  let listener: (() => void) | undefined
  let current = initial
  const api = {
    status: vi.fn(async () => ({ ok: true as const, value: current })),
    setEnabled: vi.fn(async (_uid: string, enabled: boolean) => {
      current = enabled
        ? {
            ...current,
            enabled,
            inventoryState: "ready" as const,
            inventory: inventory(),
          }
        : {
            ...current,
            enabled,
            inventoryState: "off" as const,
            inventory: null,
          }
      return { ok: true as const, value: current }
    }),
    setFleetGrant: vi.fn(
      async (_uid: string, grant: DesktopSessionStartStatus["fleetGrant"]) => {
        current = { ...current, fleetGrant: grant }
        return { ok: true as const, value: current }
      }
    ),
    refresh: vi.fn(async () => ({ ok: true as const, value: current })),
    setPermissionMode: vi.fn(async (_uid: string, permissionMode: string) => {
      current = {
        ...current,
        permissionMode:
          permissionMode as DesktopSessionStartStatus["permissionMode"],
      }
      return { ok: true as const, value: current }
    }),
    addProject: vi.fn(async () => ({ ok: true as const, value: current })),
    removeProject: vi.fn(async (_uid: string, projectPath: string) => {
      current = {
        ...current,
        projectPaths: current.projectPaths.filter((p) => p !== projectPath),
        inventory: current.inventory
          ? {
              ...current.inventory,
              projects: current.inventory.projects.filter(
                (p) => p.path !== projectPath
              ),
            }
          : null,
      }
      return { ok: true as const, value: current }
    }),
    stop: vi.fn(async () => ({ ok: true as const, value: { stopped: true } })),
    onEvent: vi.fn((callback: () => void) => {
      listener = callback
      return () => {
        listener = undefined
      }
    }),
  }
  window.dittoDesktop = {
    platform: "electron",
    sessionStart: api as unknown as DittoDesktopSessionStartAPI,
  } as never
  return {
    api,
    update: (next: DesktopSessionStartStatus) => {
      current = next
      listener?.()
    },
  }
}

const mount = () =>
  render(() => (
    <TranslationProvider translations={{}}>
      <DesktopSessionStart />
    </TranslationProvider>
  ))

/** The page shows one row; everything but the switch opens in a drawer. */
const openDetails = () =>
  fireEvent.click(screen.getByTestId("desktop-session-start-open"))

describe("DesktopSessionStart", () => {
  afterEach(() => {
    cleanup()
    delete window.dittoDesktop
    setMockUser({ uid: "u-1" })
    toastError.mockReset()
  })

  it("sends a local grant for only the selected workflow and project, then revokes it", async () => {
    const { api } = setupBridge(
      makeStatus({
        enabled: true,
        inventoryState: "ready",
        inventory: inventory(),
      })
    )
    mount()
    openDetails()
    const orgId = "00000000-1111-4222-8333-123456789012"
    const workflowId = "11111111-2222-4333-8444-555555555555"
    fireEvent.click(await screen.findByText("Organization workflow access"))
    fireEvent.input(screen.getByLabelText("Organization ID"), {
      target: { value: orgId },
    })
    fireEvent.input(screen.getByLabelText("Workflow ID"), {
      target: { value: workflowId },
    })
    fireEvent.change(screen.getByLabelText("Git project"), {
      target: { value: "/Users/me/code/app" },
    })
    const review = screen.getByRole("button", {
      name: "Review access",
    }) as HTMLButtonElement
    await waitFor(() => expect(review.disabled).toBe(false))
    fireEvent.click(review)
    await waitFor(() =>
      expect(api.setFleetGrant).toHaveBeenCalledWith("u-1", {
        orgId,
        workflowId,
        projectPath: "/Users/me/code/app",
      })
    )
    fireEvent.click(
      await screen.findByRole("button", { name: "Revoke workflow access" })
    )
    await waitFor(() =>
      expect(api.setFleetGrant).toHaveBeenLastCalledWith("u-1", null)
    )
  })

  it("is off by default and names this computer", async () => {
    const { api } = setupBridge(makeStatus())
    mount()
    const toggle = screen.getByRole("switch", {
      name: "Let mobile and web start remote chat & coding sessions here",
    }) as HTMLInputElement
    openDetails()
    await waitFor(() =>
      expect(
        screen.getByTestId("desktop-session-start-connection").textContent
      ).toBe("Off")
    )
    expect(api.status).toHaveBeenCalledWith("u-1")
    expect(toggle.checked).toBe(false)
    expect(
      screen.getByTestId("desktop-session-start-machine").textContent
    ).toBe("Mac-mini")
    expect(screen.queryByTestId("desktop-session-start-harnesses")).toBeNull()
  })

  it("turns on for the signed-in account and shows what this computer reports", async () => {
    const { api } = setupBridge(makeStatus())
    mount()
    const toggle = await screen.findByRole("switch", {
      name: "Let mobile and web start remote chat & coding sessions here",
    })
    await waitFor(() =>
      expect((toggle as HTMLInputElement).disabled).toBe(false)
    )
    fireEvent.click(toggle)
    openDetails()
    await waitFor(() =>
      expect(api.setEnabled).toHaveBeenCalledWith("u-1", true)
    )
    await waitFor(() =>
      expect(
        screen.getByTestId("desktop-session-start-connection").textContent
      ).toBe("On. Ditto can start coding sessions on Mac-mini.")
    )
    const projects = within(
      screen.getByTestId("desktop-session-start-projects")
    )
    expect(projects.getByText("app")).toBeTruthy()
    expect(projects.getByText("Active workspace")).toBeTruthy()
    expect(screen.getByTestId("desktop-session-start-route").textContent).toBe(
      "CLIProxy (heyditto profile default)"
    )
    expect(
      screen.getByTestId("desktop-session-start-endpoint").textContent
    ).toBe("my-endpoint")
    expect(
      screen.getByTestId("desktop-session-start-cliproxy").textContent
    ).toBe("Running, models: 2")
    const rows = within(
      screen.getByTestId("desktop-session-start-harnesses")
    ).getAllByRole("listitem")
    expect(rows.map((row) => row.textContent)).toEqual([
      "Claude CodeDitto Router, CLIProxy (models: 1), Own sign-in (models: 2)Signed in · Ready",
      "CodexDitto RouterNot signed in",
      "CursorDitto can't start it yet",
    ])
    expect(screen.getByText("Not installed: Pi")).toBeInTheDocument()
  })

  it("explains a missing endpoint, project folder and connection", async () => {
    setupBridge(
      makeStatus({
        enabled: true,
        connected: false,
        inventoryState: "ready",
        inventory: inventory({
          router: { available: false },
          projects: [],
          cliproxy: { state: "stopped", available: false },
        }),
      })
    )
    mount()
    openDetails()
    await waitFor(() =>
      expect(
        screen.getByTestId("desktop-session-start-endpoint").textContent
      ).toBe("No Ditto endpoint selected")
    )
    expect(
      screen.getByTestId("desktop-session-start-projects").textContent
    ).toContain(
      "None yet. Chat sessions work now; add a project folder here or choose one under Projects and coding tools for coding sessions."
    )
    expect(
      screen.getByTestId("desktop-session-start-cliproxy").textContent
    ).toBe("Not running")
    expect(
      screen.getByTestId("desktop-session-start-connection").textContent
    ).toBe(
      "Connect this computer under Ditto device network so Ditto can reach it."
    )
  })

  it("asks for a Desktop update when the bundled CLI is too old", async () => {
    setupBridge(makeStatus({ enabled: true, inventoryState: "outdated" }))
    mount()
    openDetails()
    await waitFor(() =>
      expect(
        screen.getByTestId("desktop-session-start-connection").textContent
      ).toBe(
        "This version of Ditto Desktop can't start coding sessions yet. Update Ditto Desktop."
      )
    )
  })

  it("lists sessions started here and stops one", async () => {
    const { api, update } = setupBridge(
      makeStatus({
        enabled: true,
        inventoryState: "ready",
        inventory: inventory(),
        sessions: [session()],
      })
    )
    mount()
    openDetails()
    const stop = await screen.findByRole("button", {
      name: "Stop Claude Code session",
    })
    const row = screen.getByTestId("desktop-session-start-session")
    expect(row.textContent).toContain("Running")
    expect(row.textContent).toContain("Fix the login bug")
    expect(row.textContent).toContain("app · Own sign-in · sonnet · 5m ago")
    fireEvent.click(stop)
    await waitFor(() =>
      expect(api.stop).toHaveBeenCalledWith(
        "u-1",
        "11111111-1111-4111-8111-111111111111"
      )
    )
    update(
      makeStatus({
        enabled: true,
        inventoryState: "ready",
        inventory: inventory(),
        sessions: [session({ status: "ended", stoppable: false })],
      })
    )
    await waitFor(() =>
      expect(
        screen.getByTestId("desktop-session-start-session").textContent
      ).toContain("Ended")
    )
    expect(
      screen.queryByRole("button", { name: "Stop Claude Code session" })
    ).toBeNull()
  })

  it("reports a session that could not be stopped", async () => {
    const { api } = setupBridge(
      makeStatus({
        enabled: true,
        inventoryState: "ready",
        inventory: inventory(),
        sessions: [session()],
      })
    )
    api.stop.mockResolvedValueOnce({ ok: true, value: { stopped: false } })
    mount()
    openDetails()
    fireEvent.click(
      await screen.findByRole("button", { name: "Stop Claude Code session" })
    )
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Couldn't stop this session. It may have already ended."
      )
    )
  })

  it("never shows one account's answer to another", async () => {
    const { api } = setupBridge(makeStatus({ enabled: true }))
    mount()
    await waitFor(() => expect(api.status).toHaveBeenCalledWith("u-1"))
    setMockUser({ uid: "u-2" })
    await waitFor(() => expect(api.status).toHaveBeenCalledWith("u-2"))
  })

  it("caps what Ditto-started sessions may do, asking first by default", async () => {
    const { api } = setupBridge(makeStatus())
    mount()
    expect(screen.queryByTestId("desktop-session-start-permission")).toBeNull()

    const toggle = await screen.findByRole("switch", {
      name: "Let mobile and web start remote chat & coding sessions here",
    })
    await waitFor(() =>
      expect((toggle as HTMLInputElement).disabled).toBe(false)
    )
    fireEvent.click(toggle)
    openDetails()
    const select = (await screen.findByRole("combobox", {
      name: "What sessions started by Ditto may do without asking",
    })) as HTMLSelectElement
    expect(select.value).toBe("default")
    await waitFor(() => expect(select.disabled).toBe(false))
    fireEvent.change(select, { target: { value: "acceptEdits" } })
    await waitFor(() =>
      expect(api.setPermissionMode).toHaveBeenCalledWith("u-1", "acceptEdits")
    )
    await waitFor(() => expect(select.value).toBe("acceptEdits"))
  })

  it("shows a session Desktop can't watch as started, without Stop", async () => {
    setupBridge(
      makeStatus({
        enabled: true,
        inventoryState: "ready",
        inventory: inventory(),
        sessions: [session({ status: "started", stoppable: false })],
      })
    )
    mount()
    openDetails()
    await waitFor(() =>
      expect(
        screen.getByTestId("desktop-session-start-session").textContent
      ).toContain("Started")
    )
    expect(
      screen.queryByRole("button", { name: "Stop Claude Code session" })
    ).toBeNull()
  })

  it("puts the saved permission back when changing it fails", async () => {
    const { api } = setupBridge(
      makeStatus({
        enabled: true,
        inventoryState: "ready",
        inventory: inventory(),
      })
    )
    api.setPermissionMode.mockResolvedValueOnce({
      ok: false,
      code: "session-start-failed",
    } as never)
    mount()
    openDetails()
    const select = (await screen.findByRole("combobox", {
      name: "What sessions started by Ditto may do without asking",
    })) as HTMLSelectElement
    await waitFor(() => expect(select.disabled).toBe(false))
    fireEvent.change(select, { target: { value: "bypass" } })
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "Couldn't change this setting. Try again."
      )
    )
    expect(select.value).toBe("default")

    api.setPermissionMode.mockRejectedValueOnce(new Error("ipc closed"))
    fireEvent.change(select, { target: { value: "acceptEdits" } })
    await waitFor(() => expect(api.setPermissionMode).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(select.value).toBe("default"))
  })

  it("drops a stop result after the account changes", async () => {
    const { api } = setupBridge(
      makeStatus({
        enabled: true,
        inventoryState: "ready",
        inventory: inventory(),
        sessions: [session()],
      })
    )
    let answer: (value: unknown) => void = () => {}
    api.stop.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }) as never
    )
    mount()
    openDetails()
    fireEvent.click(
      await screen.findByRole("button", { name: "Stop Claude Code session" })
    )
    await waitFor(() => expect(api.stop).toHaveBeenCalled())
    setMockUser({ uid: "u-2" })
    answer({ ok: true, value: { stopped: false } })
    await waitFor(() => expect(api.status).toHaveBeenCalledWith("u-2"))
    await Promise.resolve()
    expect(toastError).not.toHaveBeenCalled()
  })

  it("shows Gemini native subscription CLI and labels chat-mode sessions as Ditto Chat", async () => {
    setupBridge(
      makeStatus({
        enabled: true,
        inventoryState: "ready",
        inventory: inventory({
          projects: [],
          harnesses: [
            {
              id: "gemini",
              name: "Gemini",
              installed: true,
              signedIn: true,
              startable: true,
              inference: ["native"],
              models: { native: ["gemini-2.5-pro"] },
            },
          ],
        }),
        sessions: [
          session({
            harness: "gemini",
            harnessName: "Gemini",
            project: "__ditto_chat__",
            sessionMode: "chat",
            model: "gemini-2.5-pro",
            inference: "native",
            title: "Morning planning",
          }),
        ],
      })
    )
    mount()
    openDetails()
    const rows = within(
      await screen.findByTestId("desktop-session-start-harnesses")
    ).getAllByRole("listitem")
    expect(rows.map((row) => row.textContent)).toEqual([
      "GeminiOwn sign-in (models: 1)Signed in · Ready",
    ])
    const sessionRow = screen.getByTestId("desktop-session-start-session")
    expect(sessionRow.textContent).toContain("Ditto Chat · Own sign-in")
    expect(sessionRow.textContent).not.toContain("__ditto_chat__")
  })

  it("adds and removes approved project folders while keeping the active workspace marked", async () => {
    const initial = makeStatus({
      enabled: true,
      inventoryState: "ready",
      inventory: inventory(),
      projectPaths: [],
    })
    const { api } = setupBridge(initial)
    api.addProject.mockResolvedValueOnce({
      ok: true,
      value: makeStatus({
        enabled: true,
        inventoryState: "ready",
        inventory: inventory({
          projects: [
            { name: "app", path: "/Users/me/code/app", git: true },
            { name: "backend", path: "/Users/me/code/backend", git: true },
          ],
        }),
        projectPaths: ["/Users/me/code/backend"],
      }),
    })
    mount()
    openDetails()

    const addButton = await screen.findByTestId(
      "desktop-session-start-add-project"
    )
    expect(screen.getAllByTestId("desktop-session-start-project")).toHaveLength(
      1
    )
    expect(screen.queryByRole("button", { name: "Remove app" })).toBeNull()

    fireEvent.click(addButton)
    await waitFor(() => expect(api.addProject).toHaveBeenCalledWith("u-1"))
    await waitFor(() =>
      expect(
        screen.getAllByTestId("desktop-session-start-project")
      ).toHaveLength(2)
    )
    const rows = screen.getAllByTestId("desktop-session-start-project")
    expect(rows[0].textContent).toContain("app")
    expect(rows[0].textContent).toContain("Active workspace")
    expect(rows[1].textContent).toContain("backend")
    expect(rows[1].textContent).toContain("/Users/me/code/backend")

    const removeBackend = screen.getByRole("button", { name: "Remove backend" })
    fireEvent.click(removeBackend)
    await waitFor(() =>
      expect(api.removeProject).toHaveBeenCalledWith(
        "u-1",
        "/Users/me/code/backend"
      )
    )
    await waitFor(() =>
      expect(
        screen.getAllByTestId("desktop-session-start-project")
      ).toHaveLength(1)
    )
    expect(screen.queryByRole("button", { name: "Remove backend" })).toBeNull()
  })

  it("ignores cancelled folder picks and reports limit-reached errors", async () => {
    const { api } = setupBridge(
      makeStatus({
        enabled: true,
        inventoryState: "ready",
        inventory: inventory(),
        projectPaths: [],
      })
    )
    api.addProject
      .mockResolvedValueOnce({ ok: false, code: "cancelled" } as never)
      .mockResolvedValueOnce({ ok: false, code: "limit-reached" } as never)
    mount()
    openDetails()

    const addButton = (await screen.findByTestId(
      "desktop-session-start-add-project"
    )) as HTMLButtonElement
    fireEvent.click(addButton)
    await waitFor(() => expect(api.addProject).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(addButton.disabled).toBe(false))
    expect(toastError).not.toHaveBeenCalled()

    fireEvent.click(addButton)
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "You can add up to 32 project folders."
      )
    )
  })

  it("only shows Ready via CLIProxy when cliproxy is actually available", async () => {
    const inv = inventory({
      cliproxy: { state: "stopped", available: false, models: [] },
      harnesses: [
        {
          id: "claude-code",
          name: "Claude Code",
          installed: true,
          startable: true,
          signedIn: false,
          inference: ["cliproxy", "native"],
        },
      ],
    })
    const { update } = setupBridge(
      makeStatus({
        enabled: true,
        inventoryState: "ready",
        inventory: inv,
      })
    )
    mount()
    openDetails()

    expect(await screen.findByText("Not signed in")).toBeInTheDocument()
    expect(screen.queryByText("Ready via CLIProxy")).toBeNull()

    update(
      makeStatus({
        enabled: true,
        inventoryState: "ready",
        inventory: {
          ...inv,
          cliproxy: {
            state: "ready",
            available: true,
            models: ["claude-sonnet-4-5"],
          },
        },
      })
    )
    expect(await screen.findByText("Ready via CLIProxy")).toBeInTheDocument()
  })
})
