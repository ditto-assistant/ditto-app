import { createSignal, flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { closeDockedBrowser } from "@/lib/dockedBrowserState"
import LocalComputerTabContent from "./LocalComputerTabContent"

const mocks = vi.hoisted(() => ({
  uid: "user-a",
  revision: (() => 0) as () => number,
  requestCode: vi.fn(),
  toastError: vi.fn(),
  features: { obsidian: true, ditto_edge: true } as Record<string, boolean>,
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    error: (...args: unknown[]) => mocks.toastError(...args),
    success: vi.fn(),
  },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      mocks.revision()
      return { uid: mocks.uid }
    },
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (flag: string) => () => mocks.features[flag] === true,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestCode: () => mocks.requestCode(),
}))

vi.mock("@/components/desktop/DesktopLocalTasks", () => ({
  default: () => <div data-testid="panel-local-tasks">Local tasks panel</div>,
}))

vi.mock("@/components/desktop/DesktopCapabilities", () => ({
  DesktopLocalMemoryPanel: () => (
    <div data-testid="panel-local-memory">Local memory panel</div>
  ),
  DesktopWorkspaceTasksPanel: () => (
    <div data-testid="panel-workspace-tasks">Workspace tasks panel</div>
  ),
  DesktopCodingEnginesPanel: () => (
    <div data-testid="panel-coding-engines">Coding engines panel</div>
  ),
  DesktopOmniSynthPanel: () => (
    <div data-testid="panel-omnisynth">OmniSynth panel</div>
  ),
}))

vi.mock("@/components/desktop/DesktopDevicesPanel", () => ({
  default: () => <div data-testid="panel-devices">Devices panel</div>,
}))

vi.mock("@/components/desktop/DesktopFilesPanel", () => ({
  default: () => <div data-testid="panel-files">Files panel</div>,
}))
vi.mock("@/components/desktop/DesktopObsidianPanel", () => ({
  default: () => <div data-testid="panel-obsidian">Obsidian panel</div>,
}))

vi.mock("@/components/desktop/DesktopEgressTunnel", () => ({
  default: () => <div data-testid="panel-egress">Egress panel</div>,
}))

vi.mock("@/components/desktop/DesktopEdgeNode", () => ({
  default: () => <div data-testid="panel-edge">Edge panel</div>,
}))

vi.mock("@/components/modals/Settings/LocalComputersSection", () => ({
  LocalComputersSection: () => (
    <div data-testid="panel-local-computers-section" />
  ),
  LocalComputersRow: () => <div data-testid="row-local-computers" />,
}))

vi.mock("@/components/desktop/videoStudio/VideoStudioPanel", () => ({
  default: () => <div data-testid="panel-video-studio">Studio panel</div>,
}))

vi.mock("@/components/desktop/videoStudio/VideoStudioSetupPanel", () => ({
  default: () => (
    <div data-testid="panel-video-studio-setup">Video Studio setup panel</div>
  ),
}))

vi.mock("@/components/desktop/DesktopBrowserImport", () => ({
  default: () => (
    <div data-testid="panel-browser-import">Browser import panel</div>
  ),
}))

vi.mock("@/components/desktop/DesktopBrowserCompanion", () => ({
  default: () => (
    <div data-testid="panel-browser-companion">Browser companion panel</div>
  ),
}))

function installDesktopMock() {
  const memoryScan = vi.fn().mockResolvedValue({ ok: true, value: undefined })
  const memoryStatus = vi.fn().mockResolvedValue({
    ok: true,
    value: {
      roots: [{ path: "/Users/me/notes" }, { path: "/Users/me/code" }],
      stats: { notes: 42, sessions: 10 },
      scanning: false,
      memoryEngine: true,
    },
  })
  const piStatus = vi.fn().mockResolvedValue({
    ok: true,
    value: {
      available: true,
      workspace: "/Users/me/heyditto",
      model: { ready: true, model: "claude-sonnet-4" },
      active: null,
    },
  })
  const enginesStatus = vi.fn().mockResolvedValue({
    ok: true,
    value: {
      engines: [
        { id: "claude-code", name: "Claude Code", installed: true },
        { id: "codex", name: "Codex", installed: true },
      ],
    },
  })
  const omnisynthStatus = vi.fn().mockResolvedValue({
    ok: true,
    value: { access: true, chatAccess: false },
  })
  const obsidianStatus = vi.fn().mockResolvedValue({
    ok: true,
    value: { enabled: true, vaults: [{ name: "Work" }] },
  })
  window.dittoDesktop = {
    local: {
      status: vi.fn().mockResolvedValue({
        ok: true,
        value: {
          workspace: "/Users/me/heyditto",
          providers: [{ name: "Claude Code", available: true }],
        },
      }),
      onEvent: vi.fn(() => () => {}),
    },
    capabilities: {
      memoryStatus,
      memoryScan,
      piStatus,
      enginesStatus,
      omnisynthStatus,
      obsidianStatus,
      onEvent: vi.fn(() => () => {}),
    },
    identity: {
      status: vi.fn().mockResolvedValue({
        ok: true,
        value: {
          linked: true,
          tailnet: { enrolled: true },
        },
      }),
      remoteStatus: vi.fn().mockResolvedValue({
        ok: true,
        value: { running: true },
      }),
      onEvent: vi.fn(() => () => {}),
    },
    egressTunnel: {
      status: vi.fn().mockResolvedValue({ ok: true, value: { enabled: true } }),
      onStatus: vi.fn(() => () => {}),
    },
    edgeNode: {
      status: vi
        .fn()
        .mockResolvedValue({ ok: true, value: { enabled: false } }),
      onStatus: vi.fn(() => () => {}),
    },
  } as unknown as Window["dittoDesktop"]
  return { memoryScan, memoryStatus, piStatus }
}

let setRevision: (next: number) => number

beforeEach(() => {
  mocks.uid = "user-a"
  mocks.features = { obsidian: true, ditto_edge: true }
  mocks.requestCode.mockReset()
  mocks.toastError.mockReset()
  closeDockedBrowser()
  const [revision, update] = createSignal(0)
  mocks.revision = revision
  setRevision = update
  delete window.dittoDesktop
})

afterEach(() => {
  cleanup()
  closeDockedBrowser()
  delete window.dittoDesktop
})

describe("LocalComputerTabContent", () => {
  it("shows the desktop-only empty state when window.dittoDesktop is absent", () => {
    render(() => <LocalComputerTabContent />)
    flush()
    expect(screen.getByText("Available in Ditto Desktop")).toBeInTheDocument()
    expect(screen.queryByTestId("local-computer-cockpit")).toBeNull()
  })

  it("renders live cockpit summaries, and opens Workspace", async () => {
    installDesktopMock()
    render(() => <LocalComputerTabContent />)
    flush()

    await waitFor(() => {
      expect(
        screen.getByText("/Users/me/heyditto · 2 coding tools installed")
      ).toBeInTheDocument()
      expect(
        screen.getByText("52 indexed items · 2 folders · Memory engine on")
      ).toBeInTheDocument()
      expect(
        screen.getByText("/Users/me/heyditto · claude-sonnet-4")
      ).toBeInTheDocument()
      expect(
        screen.getByText("Linked · Remote Control running · Shared on tailnet")
      ).toBeInTheDocument()
      expect(
        screen.getByText("Obsidian on (1 vaults) · OmniSynth on")
      ).toBeInTheDocument()
      expect(
        screen.getByText("Cloud browser routing on · Ditto Edge off")
      ).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole("button", { name: /Open Workspace/ }))
    expect(mocks.requestCode).toHaveBeenCalledTimes(1)
  })

  it("leaves out workspace tasks when this build has no local runner", async () => {
    const { piStatus } = installDesktopMock()
    piStatus.mockResolvedValue({ ok: true, value: { available: false } })
    render(() => <LocalComputerTabContent />)
    // Every status is read together, so this row's count means pi is known.
    await screen.findByText(/2 coding tools installed/)
    expect(screen.queryByTestId("local-computer-open-workspace")).toBeNull()
    expect(screen.getByRole("button", { name: "Open Workspace" })).toBeEnabled()
  })

  it("keeps workspace tasks when the runner check fails", async () => {
    const { piStatus } = installDesktopMock()
    piStatus.mockRejectedValue(new Error("no answer"))
    render(() => <LocalComputerTabContent />)
    expect(
      await screen.findByTestId("local-computer-open-workspace")
    ).toBeInTheDocument()
  })

  it("lists areas as rows and keeps their controls off the page", async () => {
    installDesktopMock()
    mocks.features = {
      obsidian: true,
      ditto_edge: true,
      local_computers: true,
    }
    render(() => <LocalComputerTabContent />)
    await screen.findByTestId("local-computer-open-workspace")
    expect(
      screen.getAllByRole("heading").map((heading) => heading.textContent)
    ).toEqual(["Coding", "Memory and apps", "Computers and network"])
    expect(screen.getByTestId("row-local-computers")).toBeInTheDocument()
    expect(screen.queryByTestId("panel-local-computers-section")).toBeNull()
    expect(screen.queryByRole("textbox")).toBeNull()
  })

  it("offers folders Ditto can read only with the feature or a granted folder", async () => {
    installDesktopMock()
    const folders: unknown[] = []
    window.dittoDesktop!.capabilities!.filesStatus = vi.fn(() =>
      Promise.resolve({ ok: true, value: { folders, connected: false } })
    ) as never
    const first = render(() => <LocalComputerTabContent />)
    await screen.findByTestId("local-computer-open-workspace")
    expect(screen.queryByTestId("local-computer-open-files")).toBeNull()
    first.unmount()

    folders.push({ id: "a", name: "Work", path: "/w", available: true })
    const second = render(() => <LocalComputerTabContent />)
    expect(
      await screen.findByTestId("local-computer-open-files")
    ).toBeInTheDocument()
    expect(screen.getByText("Work")).toBeInTheDocument()
    second.unmount()

    folders.length = 0
    mocks.features = { ...mocks.features, desktop_files: true }
    render(() => <LocalComputerTabContent />)
    fireEvent.click(await screen.findByTestId("local-computer-open-files"))
    expect(await screen.findByTestId("panel-files")).toBeInTheDocument()
  })

  it("opens each focused drawer with its matching desktop panels", async () => {
    installDesktopMock()
    render(() => <LocalComputerTabContent />)
    flush()

    fireEvent.click(screen.getByTestId("local-computer-open-engines"))
    await waitFor(() => {
      expect(screen.getByTestId("panel-local-tasks")).toBeInTheDocument()
      expect(screen.getByTestId("panel-coding-engines")).toBeInTheDocument()
    })

    fireEvent.click(screen.getByTestId("local-computer-open-memory"))
    await waitFor(() =>
      expect(screen.getByTestId("panel-local-memory")).toBeInTheDocument()
    )

    fireEvent.click(await screen.findByTestId("local-computer-open-workspace"))
    await waitFor(() =>
      expect(screen.getByTestId("panel-workspace-tasks")).toBeInTheDocument()
    )

    fireEvent.click(screen.getByTestId("local-computer-open-devices"))
    await waitFor(() =>
      expect(screen.getByTestId("panel-devices")).toBeInTheDocument()
    )

    fireEvent.click(screen.getByTestId("local-computer-open-bridges"))
    await waitFor(() => {
      expect(screen.getByTestId("panel-obsidian")).toBeInTheDocument()
      expect(screen.getByTestId("panel-omnisynth")).toBeInTheDocument()
    })

    fireEvent.click(screen.getByTestId("local-computer-open-network"))
    await waitFor(() => {
      expect(screen.getByTestId("panel-egress")).toBeInTheDocument()
      expect(screen.getByTestId("panel-edge")).toBeInTheDocument()
    })
  })

  it("respects feature flags when gating Obsidian and Ditto Edge inside drawers", async () => {
    installDesktopMock()
    mocks.features = { obsidian: false, ditto_edge: false }
    window.dittoDesktop!.capabilities!.obsidianStatus = vi
      .fn()
      .mockResolvedValue({
        ok: true,
        value: { enabled: false, vaults: [] },
      })
    render(() => <LocalComputerTabContent />)
    flush()

    fireEvent.click(screen.getByTestId("local-computer-open-bridges"))
    await waitFor(() =>
      expect(screen.getByTestId("panel-omnisynth")).toBeInTheDocument()
    )
    expect(screen.queryByTestId("panel-obsidian")).toBeNull()

    fireEvent.click(screen.getByTestId("local-computer-open-network"))
    await waitFor(() =>
      expect(screen.getByTestId("panel-egress")).toBeInTheDocument()
    )
    expect(screen.queryByTestId("panel-edge")).toBeNull()
  })

  it("does not display unknown bridge or network status as off before status loads", async () => {
    installDesktopMock()
    window.dittoDesktop!.capabilities!.obsidianStatus = vi
      .fn()
      .mockResolvedValue({ ok: false, error: "unavailable" })
    window.dittoDesktop!.capabilities!.omnisynthStatus = vi
      .fn()
      .mockResolvedValue({ ok: false, error: "unavailable" })
    window.dittoDesktop!.egressTunnel!.status = vi
      .fn()
      .mockResolvedValue({ ok: false, error: "unavailable" })
    window.dittoDesktop!.edgeNode!.status = vi
      .fn()
      .mockResolvedValue({ ok: false, error: "unavailable" })

    render(() => <LocalComputerTabContent />)
    flush()

    await waitFor(() => {
      expect(
        screen.getByText(
          "Connect local desktop apps like Obsidian and OmniSynth."
        )
      ).toBeInTheDocument()
      expect(
        screen.getByText(
          "Manage home-network cloud browser routing and optional shadow-test network contribution."
        )
      ).toBeInTheDocument()
    })
    expect(screen.queryByText(/Obsidian off/)).toBeNull()
    expect(screen.queryByText(/Cloud browser routing off/)).toBeNull()
    expect(screen.queryByText(/Ditto Edge off/)).toBeNull()
  })

  it("coalesces bursts of capability progress events into one refresh", async () => {
    vi.useFakeTimers()
    try {
      const { memoryStatus } = installDesktopMock()
      let emitCapability: ((event: { scope: string }) => void) | undefined
      window.dittoDesktop!.capabilities!.onEvent = vi.fn((cb) => {
        emitCapability = cb as (event: { scope: string }) => void
        return () => {}
      })

      render(() => <LocalComputerTabContent />)
      flush()
      expect(memoryStatus).toHaveBeenCalledTimes(1)

      emitCapability?.({ scope: "memory" })
      emitCapability?.({ scope: "memory" })
      emitCapability?.({ scope: "memory" })
      expect(memoryStatus).toHaveBeenCalledTimes(1)

      vi.advanceTimersByTime(250)
      expect(memoryStatus).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it("closes any open drawer and reloads account-scoped state on uid change", async () => {
    const { memoryStatus } = installDesktopMock()
    render(() => <LocalComputerTabContent />)
    flush()

    fireEvent.click(screen.getByTestId("local-computer-open-memory"))
    await waitFor(() =>
      expect(screen.getByTestId("panel-local-memory")).toBeInTheDocument()
    )

    mocks.uid = "user-b"
    setRevision(1)
    flush()

    await waitFor(() => {
      expect(screen.queryByTestId("panel-local-memory")).toBeNull()
      expect(memoryStatus).toHaveBeenCalledWith("user-b")
    })
  })

  it("shows the Local browser row and drawer only when local_computers is enabled", async () => {
    installDesktopMock()
    window.dittoDesktop!.localBrowser = {
      discoverImportProfiles: vi.fn(),
      status: vi.fn().mockResolvedValue({
        ok: true,
        value: { browserName: "Google Chrome", running: false },
      }),
      launch: vi.fn().mockResolvedValue({
        ok: true,
        value: { browserName: "Google Chrome", running: true },
      }),
      close: vi.fn().mockResolvedValue({
        ok: true,
        value: { browserName: "Google Chrome", running: false },
      }),
      onStatus: vi.fn(() => () => {}),
    } as unknown as NonNullable<Window["dittoDesktop"]>["localBrowser"]

    // Flag OFF: Local browser row stays hidden.
    render(() => <LocalComputerTabContent />)
    flush()
    expect(screen.queryByTestId("local-computer-open-browser")).toBeNull()
    cleanup()

    // Flag ON: Local browser row renders and opens the browser drawer.
    mocks.features = { obsidian: true, ditto_edge: true, local_computers: true }
    const onOpenImport = vi.fn()
    render(() => <LocalComputerTabContent onOpenImport={onOpenImport} />)
    flush()

    await waitFor(() => {
      expect(
        screen.getByTestId("local-computer-open-browser")
      ).toBeInTheDocument()
    })
    fireEvent.click(screen.getByTestId("local-computer-open-browser"))
    await waitFor(() => {
      expect(
        screen.getByTestId("local-browser-dock-setting")
      ).toBeInTheDocument()
      expect(screen.getByTestId("panel-browser-companion")).toBeInTheDocument()
      expect(screen.queryByTestId("panel-browser-import")).toBeNull()
    })
    await fireEvent.click(
      await screen.findByTestId("browser-settings-import-btn")
    )
    expect(onOpenImport).toHaveBeenCalledOnce()
    expect(
      window.dittoDesktop!.localBrowser!.discoverImportProfiles
    ).not.toHaveBeenCalled()
  })

  it("toggles 'Dock browser inside Ditto' (default ON) and launches docked or standalone accordingly", async () => {
    installDesktopMock()
    const launch = vi.fn().mockResolvedValue({
      ok: true,
      value: { browserName: "Google Chrome", running: true },
    })
    const setDockEnabled = vi.fn().mockResolvedValue({
      ok: true,
      value: { dockEnabled: false, mode: "undocked", docked: false },
    })
    const dockOpen = vi.fn().mockResolvedValue({
      ok: true,
      value: { dockEnabled: true, mode: "docked", docked: true },
    })
    window.dittoDesktop!.localBrowser = {
      status: vi.fn().mockResolvedValue({
        ok: true,
        value: {
          browserName: "Google Chrome",
          running: false,
          dockEnabled: true,
        },
      }),
      dockStatus: vi.fn().mockResolvedValue({
        ok: true,
        value: { dockEnabled: true, mode: "idle", docked: false },
      }),
      setDockEnabled,
      dockOpen,
      launch,
      close: vi.fn().mockResolvedValue({
        ok: true,
        value: { browserName: "Google Chrome", running: false },
      }),
      onStatus: vi.fn(() => () => {}),
      onDockStatus: vi.fn(() => () => {}),
    } as unknown as NonNullable<Window["dittoDesktop"]>["localBrowser"]

    mocks.features = { obsidian: true, ditto_edge: true, local_computers: true }
    render(() => <LocalComputerTabContent />)
    flush()

    fireEvent.click(await screen.findByTestId("local-computer-open-browser"))
    const toggle = await screen.findByRole("switch", {
      name: "Dock browser inside Ditto",
    })
    expect(toggle).toBeChecked()

    // Turning the setting off persists dockEnabled=false via IPC.
    fireEvent.click(toggle)
    await waitFor(() => {
      expect(setDockEnabled).toHaveBeenCalledWith(false)
      expect(toggle).not.toBeChecked()
      expect(
        screen.getByTestId("local-browser-drawer-launch")
      ).not.toBeDisabled()
    })

    // Launching while undocked calls standalone launch({ appMode: false }).
    fireEvent.click(screen.getByTestId("local-browser-drawer-launch"))
    await waitFor(() => expect(launch).toHaveBeenCalledWith({ appMode: false }))
  })

  it("keeps browser drawer controls busy while docked launch is pending", async () => {
    installDesktopMock()
    const origMatchMedia = window.matchMedia
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(min-width: 1024px)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    try {
      let emitDockStatus: ((next: unknown) => void) | undefined
      window.dittoDesktop!.localBrowser = {
        status: vi.fn().mockResolvedValue({
          ok: true,
          value: {
            browserName: "Google Chrome",
            running: false,
            dockEnabled: true,
          },
        }),
        dockStatus: vi.fn().mockResolvedValue({
          ok: true,
          value: { dockEnabled: true, mode: "idle", docked: false },
        }),
        setDockEnabled: vi.fn().mockResolvedValue({
          ok: true,
          value: { dockEnabled: false, mode: "undocked", docked: false },
        }),
        dockOpen: vi.fn().mockResolvedValue({
          ok: true,
          value: { dockEnabled: true, mode: "docked", docked: true },
        }),
        launch: vi.fn(),
        close: vi.fn(),
        onStatus: vi.fn(() => () => {}),
        onDockStatus: vi.fn((cb) => {
          emitDockStatus = cb as (next: unknown) => void
          return () => {}
        }),
      } as unknown as NonNullable<Window["dittoDesktop"]>["localBrowser"]

      mocks.features = {
        obsidian: true,
        ditto_edge: true,
        local_computers: true,
      }
      render(() => <LocalComputerTabContent />)
      flush()

      fireEvent.click(await screen.findByTestId("local-computer-open-browser"))
      const launchBtn = await screen.findByTestId("local-browser-drawer-launch")
      fireEvent.click(launchBtn)
      flush()

      // Reopening the drawer while docked launch is still in flight keeps controls disabled.
      fireEvent.click(screen.getByTestId("local-computer-open-browser"))
      const reopenedToggle = await screen.findByRole("switch", {
        name: "Dock browser inside Ditto",
      })
      expect(reopenedToggle).toBeDisabled()
      expect(screen.getByTestId("local-browser-drawer-launch")).toBeDisabled()

      // Once main-process dock status transitions out of docking, controls re-enable.
      emitDockStatus?.({ dockEnabled: true, mode: "docked", docked: true })
      await waitFor(() => {
        expect(reopenedToggle).not.toBeDisabled()
        expect(
          screen.getByTestId("local-browser-drawer-launch")
        ).not.toBeDisabled()
      })
    } finally {
      window.matchMedia = origMatchMedia
    }
  })

  it("does not let a stale idle dockStatus response clear pending state while docked launch is in flight", async () => {
    installDesktopMock()
    const origMatchMedia = window.matchMedia
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(min-width: 1024px)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    try {
      let emitDockStatus: ((next: unknown) => void) | undefined
      let resolveStaleDockStatus!: (value: unknown) => void
      const staleDockStatusPromise = new Promise((resolve) => {
        resolveStaleDockStatus = resolve
      })
      const dockStatus = vi
        .fn()
        .mockReturnValueOnce(staleDockStatusPromise)
        .mockResolvedValue({
          ok: true,
          value: { dockEnabled: true, mode: "idle", docked: false },
        })
      window.dittoDesktop!.localBrowser = {
        status: vi.fn().mockResolvedValue({
          ok: true,
          value: {
            browserName: "Google Chrome",
            running: false,
            dockEnabled: true,
          },
        }),
        dockStatus,
        setDockEnabled: vi.fn().mockResolvedValue({
          ok: true,
          value: { dockEnabled: false, mode: "undocked", docked: false },
        }),
        dockOpen: vi.fn().mockResolvedValue({
          ok: true,
          value: { dockEnabled: true, mode: "docked", docked: true },
        }),
        launch: vi.fn(),
        close: vi.fn(),
        onStatus: vi.fn(() => () => {}),
        onDockStatus: vi.fn((cb) => {
          emitDockStatus = cb as (next: unknown) => void
          return () => {}
        }),
      } as unknown as NonNullable<Window["dittoDesktop"]>["localBrowser"]

      mocks.features = {
        obsidian: true,
        ditto_edge: true,
        local_computers: true,
      }
      render(() => <LocalComputerTabContent />)
      flush()

      // Refresh is still in flight; user starts a docked launch.
      fireEvent.click(await screen.findByTestId("local-computer-open-browser"))
      fireEvent.click(await screen.findByTestId("local-browser-drawer-launch"))
      flush()

      // Reopen drawer while launch is pending, then resolve earlier refresh with stale "idle".
      fireEvent.click(screen.getByTestId("local-computer-open-browser"))
      const reopenedToggle = await screen.findByRole("switch", {
        name: "Dock browser inside Ditto",
      })
      expect(reopenedToggle).toBeDisabled()

      resolveStaleDockStatus({
        ok: true,
        value: { dockEnabled: true, mode: "idle", docked: false },
      })
      await Promise.resolve()
      await Promise.resolve()
      flush()

      // Stale "idle" from refresh and from onDockStatus must keep controls busy.
      expect(reopenedToggle).toBeDisabled()
      expect(screen.getByTestId("local-browser-drawer-launch")).toBeDisabled()

      emitDockStatus?.({ dockEnabled: true, mode: "idle", docked: false })
      flush()
      expect(reopenedToggle).toBeDisabled()
      expect(screen.getByTestId("local-browser-drawer-launch")).toBeDisabled()

      // Settled non-idle dock outcome clears pending and re-enables controls.
      emitDockStatus?.({ dockEnabled: true, mode: "docked", docked: true })
      await waitFor(() => {
        expect(reopenedToggle).not.toBeDisabled()
        expect(
          screen.getByTestId("local-browser-drawer-launch")
        ).not.toBeDisabled()
      })
    } finally {
      window.matchMedia = origMatchMedia
    }
  })

  it("installs and removes Ditto Browser.app only on explicit user click when local_computers is enabled", async () => {
    installDesktopMock()
    const launcherStatus = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        supported: true,
        platform: "darwin",
        bundled: true,
        installed: false,
        needsUpdate: false,
        bundleId: "ai.heyditto.browser",
        installedPath: null,
        targetDir: "/Applications",
      },
    })
    const installLauncher = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        supported: true,
        platform: "darwin",
        bundled: true,
        installed: true,
        needsUpdate: false,
        bundleId: "ai.heyditto.browser",
        installedPath: "/Applications/Ditto Browser.app",
        targetDir: "/Applications",
      },
    })
    const uninstallLauncher = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        supported: true,
        platform: "darwin",
        bundled: true,
        installed: false,
        needsUpdate: false,
        bundleId: "ai.heyditto.browser",
        installedPath: null,
        targetDir: "/Applications",
      },
    })
    const setAvailable = vi.fn().mockResolvedValue({ ok: true, value: true })
    window.dittoDesktop!.localBrowser = {
      setAvailable,
      status: vi.fn().mockResolvedValue({
        ok: true,
        value: { browserName: "Google Chrome", running: false },
      }),
      launch: vi.fn().mockResolvedValue({
        ok: true,
        value: { browserName: "Google Chrome", running: true },
      }),
      close: vi.fn().mockResolvedValue({
        ok: true,
        value: { browserName: "Google Chrome", running: false },
      }),
      launcherStatus,
      installLauncher,
      uninstallLauncher,
      onStatus: vi.fn(() => () => {}),
    } as unknown as NonNullable<Window["dittoDesktop"]>["localBrowser"]

    mocks.features = { obsidian: true, ditto_edge: true, local_computers: true }
    render(() => <LocalComputerTabContent />)
    flush()

    await waitFor(() => {
      expect(
        screen.getByTestId("local-computer-open-browser")
      ).toBeInTheDocument()
    })
    // Never installs silently on mount or drawer open.
    expect(installLauncher).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId("local-computer-open-browser"))
    const installBtn = await screen.findByTestId(
      "local-browser-launcher-install"
    )
    expect(installBtn).toHaveTextContent("Add Ditto Browser to Applications")
    expect(installLauncher).not.toHaveBeenCalled()

    fireEvent.click(installBtn)
    await waitFor(() => {
      expect(installLauncher).toHaveBeenCalledTimes(1)
      expect(
        screen.getByTestId("local-browser-launcher-installed-badge")
      ).toHaveTextContent("In Applications")
    })

    fireEvent.click(screen.getByTestId("local-browser-launcher-uninstall"))
    await waitFor(() => {
      expect(uninstallLauncher).toHaveBeenCalledTimes(1)
      expect(
        screen.getByTestId("local-browser-launcher-install")
      ).toBeInTheDocument()
    })
    // Availability remains owned by DesktopComputerRelayController, never mutated by Settings.
    expect(setAvailable).not.toHaveBeenCalled()
  })

  it("shows Video Studio only with the video_studio flag and the Desktop bridge", async () => {
    installDesktopMock()
    const videoStudioStatus = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        enabled: true,
        active: true,
        runningJobs: 1,
        sims: [],
        repos: [{ key: "example-org/ledgerly", path: "/w/l" }],
        dependencies: [
          { name: "ffmpeg", installed: false, install: "brew install ffmpeg" },
        ],
      },
    })
    Object.assign(window.dittoDesktop!.capabilities!, { videoStudioStatus })

    // Flag off and Video Studio off on this Mac: no row.
    videoStudioStatus.mockResolvedValueOnce({
      ok: true,
      value: {
        enabled: false,
        active: false,
        runningJobs: 0,
        sims: [],
        repos: [],
      },
    })
    render(() => <LocalComputerTabContent />)
    flush()
    await waitFor(() => expect(videoStudioStatus).toHaveBeenCalled())
    expect(screen.queryByTestId("local-computer-open-video-setup")).toBeNull()
    cleanup()

    mocks.features = { obsidian: true, ditto_edge: true, video_studio: true }
    render(() => <LocalComputerTabContent />)
    flush()
    const open = await screen.findByTestId("local-computer-open-video-setup")
    await waitFor(() =>
      expect(
        screen.getByText("On · 1 checkout · 1 tool to install · 1 job running")
      ).toBeInTheDocument()
    )
    fireEvent.click(open)
    await waitFor(() =>
      expect(screen.getByTestId("panel-video-studio-setup")).toBeInTheDocument()
    )
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    })
    await waitFor(() =>
      expect(screen.queryByTestId("panel-video-studio-setup")).toBeNull()
    )
    fireEvent.click(screen.getByTestId("local-computer-open-video-studio"))
    await waitFor(() =>
      expect(screen.getByTestId("panel-video-studio")).toBeInTheDocument()
    )
  })

  it("uses standalone launch instead of docking before the saved dock preference finishes loading", async () => {
    installDesktopMock()
    const origMatchMedia = window.matchMedia
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(min-width: 1024px)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    try {
      const launch = vi.fn().mockResolvedValue({
        ok: true,
        value: {
          browserName: "Google Chrome",
          running: true,
          dockEnabled: false,
        },
      })
      const dockOpen = vi.fn().mockResolvedValue({
        ok: true,
        value: { dockEnabled: true, mode: "docked", docked: true },
      })
      // Keep both initial status snapshots unresolved to simulate clicking
      // Open Ditto Browser before the persisted dockEnabled=false setting loads.
      window.dittoDesktop!.localBrowser = {
        status: vi.fn(() => new Promise(() => {})),
        dockStatus: vi.fn(() => new Promise(() => {})),
        setDockEnabled: vi.fn(),
        dockOpen,
        launch,
        close: vi.fn(),
        onStatus: vi.fn(() => () => {}),
        onDockStatus: vi.fn(() => () => {}),
      } as unknown as NonNullable<Window["dittoDesktop"]>["localBrowser"]

      mocks.features = {
        obsidian: true,
        ditto_edge: true,
        local_computers: true,
      }
      render(() => <LocalComputerTabContent />)
      flush()

      fireEvent.click(await screen.findByTestId("local-computer-open-browser"))
      const launchBtn = await screen.findByTestId("local-browser-drawer-launch")
      fireEvent.click(launchBtn)

      await waitFor(() =>
        expect(launch).toHaveBeenCalledWith({ appMode: false })
      )
      expect(dockOpen).not.toHaveBeenCalled()
    } finally {
      window.matchMedia = origMatchMedia
    }
  })

  it("hides Video Studio on web, where the bridge is absent", () => {
    mocks.features = { video_studio: true }
    render(() => <LocalComputerTabContent />)
    expect(screen.queryByTestId("local-computer-open-video-setup")).toBeNull()
  })
})
