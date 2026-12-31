import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { Computer } from "@/api/computers"
import { ComputerSettingsDialog } from "./ComputerSettingsDialog"

const mockFetch = vi.fn()

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1", email: "user@example.com" }),
    loading: () => false,
  }),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => mockFetch(...args),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    requestConfirmation: vi.fn(async () => true),
  }),
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}))

const sampleMac: Computer = {
  id: "host:11111111-1111-4111-8111-111111111111",
  hostId: "11111111-1111-4111-8111-111111111111",
  kind: "local",
  name: "MacBook Pro",
  displayName: "Peyton's MacBook Pro",
  platform: "darwin",
  version: "3.240.0",
  presence: "online",
  online: true,
  enabled: true,
  selected: true,
  strictApprovalMode: false,
  auditScreenshotsEnabled: false,
  activeGrantCount: 1,
  capabilities: {
    screen: true,
    input: true,
    browserCdp: false,
    shell: false,
    permissions: { screenRecording: true, accessibility: true },
    apps: ["Notes", "Safari"],
    harnesses: [],
  },
}

describe("ComputerSettingsDialog P2 tabs (Settings / Grants / Activity)", () => {
  it("renders Grants and Activity tabs and lists grants and audit actions", async () => {
    mockFetch.mockImplementation(
      async (urlArg: unknown, _schema: unknown, opts?: { method?: string }) => {
        const url = typeof urlArg === "function" ? urlArg() : String(urlArg)
        if (
          url.includes("/grants") &&
          (!opts?.method || opts.method === "GET")
        ) {
          return {
            grants: [
              {
                id: "grant-1",
                computerId: sampleMac.id,
                maxActionClass: "act",
                appName: "Notes",
                expiresAt: new Date(Date.now() + 20 * 60_000).toISOString(),
                useCount: 2,
                createdAt: new Date().toISOString(),
              },
            ],
          }
        }
        if (url.includes("/actions")) {
          return {
            actions: [
              {
                id: "act-1",
                computerId: sampleMac.id,
                toolName: "click",
                actionClass: "act",
                targetApp: "Notes",
                summary: 'Click "New Note" in Notes on Peyton\'s MacBook Pro',
                decision: "granted",
                outcome: "succeeded",
                startedAt: new Date().toISOString(),
                createdAt: new Date().toISOString(),
              },
            ],
          }
        }
        return {}
      }
    )

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={qc}>
        <ComputerSettingsDialog
          computer={sampleMac}
          open={true}
          onOpenChange={() => {}}
        />
      </QueryClientProvider>
    ))

    expect(
      await screen.findByRole("switch", { name: "Strict approval mode" })
    ).toBeTruthy()
    expect(
      screen.getByRole("switch", { name: "Audit screenshots" })
    ).toBeTruthy()

    // Switch to Grants tab
    fireEvent.click(screen.getByTestId("computer-tab-grants"))
    expect(await screen.findByText("Act in Notes")).toBeTruthy()

    // Switch to Activity tab
    fireEvent.click(screen.getByTestId("computer-tab-activity"))
    await waitFor(async () => {
      expect(
        await screen.findByText(
          'Click "New Note" in Notes on Peyton\'s MacBook Pro'
        )
      ).toBeTruthy()
    })
  })

  it("supports ARIA arrow-key navigation and roving tabIndex on the tablist", async () => {
    mockFetch.mockResolvedValue({ grants: [], actions: [] })
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={qc}>
        <ComputerSettingsDialog
          computer={sampleMac}
          open={true}
          onOpenChange={() => {}}
        />
      </QueryClientProvider>
    ))

    const settingsTab = await screen.findByTestId("computer-tab-settings")
    const grantsTab = screen.getByTestId("computer-tab-grants")
    const activityTab = screen.getByTestId("computer-tab-activity")

    expect(settingsTab.getAttribute("tabindex")).toBe("0")
    expect(grantsTab.getAttribute("tabindex")).toBe("-1")
    expect(activityTab.getAttribute("tabindex")).toBe("-1")

    fireEvent.keyDown(settingsTab, { key: "ArrowRight" })
    await waitFor(() => {
      expect(grantsTab.getAttribute("aria-selected")).toBe("true")
      expect(grantsTab.getAttribute("tabindex")).toBe("0")
      expect(settingsTab.getAttribute("tabindex")).toBe("-1")
      expect(document.activeElement).toBe(grantsTab)
    })

    fireEvent.keyDown(grantsTab, { key: "End" })
    await waitFor(() => {
      expect(activityTab.getAttribute("aria-selected")).toBe("true")
      expect(document.activeElement).toBe(activityTab)
    })

    fireEvent.keyDown(activityTab, { key: "Home" })
    await waitFor(() => {
      expect(settingsTab.getAttribute("aria-selected")).toBe("true")
      expect(document.activeElement).toBe(settingsTab)
    })

    // Modified navigation shortcuts (e.g. Alt+ArrowLeft browser Back) must not
    // switch tabs or call preventDefault().
    const altLeft = new KeyboardEvent("keydown", {
      key: "ArrowLeft",
      altKey: true,
      bubbles: true,
      cancelable: true,
    })
    settingsTab.dispatchEvent(altLeft)
    expect(altLeft.defaultPrevented).toBe(false)
    expect(settingsTab.getAttribute("aria-selected")).toBe("true")

    const ctrlRight = new KeyboardEvent("keydown", {
      key: "ArrowRight",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    settingsTab.dispatchEvent(ctrlRight)
    expect(ctrlRight.defaultPrevented).toBe(false)
    expect(settingsTab.getAttribute("aria-selected")).toBe("true")

    const metaRight = new KeyboardEvent("keydown", {
      key: "ArrowRight",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    })
    settingsTab.dispatchEvent(metaRight)
    expect(metaRight.defaultPrevented).toBe(false)
    expect(settingsTab.getAttribute("aria-selected")).toBe("true")
  })

  it("shows a grant-load error with Retry instead of claiming there are no grants", async () => {
    let shouldFail = true
    mockFetch.mockImplementation(async (urlArg: unknown) => {
      const url = typeof urlArg === "function" ? urlArg() : String(urlArg)
      if (url.includes("/grants")) {
        if (shouldFail) {
          throw new Error("network down")
        }
        return {
          grants: [
            {
              id: "grant-retry-1",
              computerId: sampleMac.id,
              maxActionClass: "observe",
              appName: "Safari",
              expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
              useCount: 0,
              createdAt: new Date().toISOString(),
            },
          ],
        }
      }
      return { actions: [] }
    })

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, retryDelay: 10 } },
    })
    render(() => (
      <QueryClientProvider client={qc}>
        <ComputerSettingsDialog
          computer={sampleMac}
          open={true}
          onOpenChange={() => {}}
        />
      </QueryClientProvider>
    ))

    fireEvent.click(await screen.findByTestId("computer-tab-grants"))
    expect(
      await screen.findByText(
        "Couldn't load active grants.",
        {},
        { timeout: 3000 }
      )
    ).toBeTruthy()
    expect(
      screen.queryByText(
        "No active grants. Ditto will ask before acting on this Mac."
      )
    ).toBeNull()

    shouldFail = false
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(await screen.findByText("Observe in Safari")).toBeTruthy()
  })

  it("shows a failed change in the window until the tab changes", async () => {
    mockFetch.mockImplementation(
      async (_url: unknown, _schema: unknown, opts?: { method?: string }) => {
        if (opts?.method && opts.method !== "GET") {
          throw new TypeError("Failed to fetch")
        }
        return { grants: [], actions: [] }
      }
    )
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={qc}>
        <ComputerSettingsDialog
          computer={sampleMac}
          open={true}
          onOpenChange={() => {}}
        />
      </QueryClientProvider>
    ))
    await fireEvent.click(
      await screen.findByRole("switch", { name: "Strict approval mode" })
    )
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Couldn't update approval mode")
    expect(alert).toHaveTextContent("Check your connection and try again.")

    await fireEvent.click(screen.getByTestId("computer-tab-grants"))
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
  })
})
