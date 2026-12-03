import { describe, expect, it, vi } from "vitest"
import { render, fireEvent, waitFor, screen } from "@solidjs/testing-library"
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
})
