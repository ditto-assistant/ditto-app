/// <reference lib="dom" />
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Host, HostEnrollment } from "@/api/sessionControl"

const mocks = vi.hoisted(() => ({
  features: new Map<string, boolean>(),
  hosts: [] as Host[],
  enrollments: [] as HostEnrollment[],
  approveEnrollment: vi.fn(),
  denyEnrollment: vi.fn(),
  approveCode: vi.fn(),
  updateHost: vi.fn(),
  revokeHost: vi.fn(),
  confirm: vi.fn(),
}))

vi.mock("@/components/computers/LocalComputerLiveView", () => ({
  LocalComputerLiveView: (props: { computerId: string }) => (
    <div>{props.computerId}</div>
  ),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (flag: string) => () => mocks.features.get(flag) === true,
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    requestConfirmation: (...args: unknown[]) => mocks.confirm(...args),
  }),
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: (opts: { url: string }) => ({
    get data() {
      if (opts.url === "/api/v5/hosts") return { hosts: mocks.hosts }
      if (opts.url === "/api/v5/hosts/enrollments")
        return { enrollments: mocks.enrollments }
      return undefined
    },
    isError: false,
    isPending: false,
    isSuccess: true,
    status: "success",
  }),
}))

vi.mock("@/api/sessionControl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/sessionControl")>()
  return {
    ...actual,
    approveHostEnrollment: (...args: unknown[]) =>
      mocks.approveEnrollment(...args),
    denyHostEnrollment: (...args: unknown[]) => mocks.denyEnrollment(...args),
    approveHostEnrollmentByCode: (...args: unknown[]) =>
      mocks.approveCode(...args),
    updateHostSettings: (...args: unknown[]) => mocks.updateHost(...args),
    revokeHost: (...args: unknown[]) => mocks.revokeHost(...args),
  }
})

const { LocalComputersSection } = await import("./LocalComputersSection")

function renderSection() {
  const client = new QueryClient()
  return render(() => (
    <QueryClientProvider client={client}>
      <LocalComputersSection />
    </QueryClientProvider>
  ))
}

describe("LocalComputersSection", () => {
  beforeEach(() => {
    mocks.features.clear()
    mocks.hosts = []
    mocks.enrollments = []
    mocks.approveEnrollment.mockReset().mockResolvedValue({})
    mocks.denyEnrollment.mockReset().mockResolvedValue({})
    mocks.approveCode.mockReset().mockResolvedValue({})
    mocks.updateHost.mockReset().mockResolvedValue({})
    mocks.revokeHost.mockReset().mockResolvedValue({})
    mocks.confirm.mockReset().mockResolvedValue(true)
  })

  afterEach(() => {
    cleanup()
  })

  it("stays hidden when local_computers feature flag is off", () => {
    const { container } = renderSection()
    expect(container.textContent).toBe("")
  })

  it("renders pending enrollment approvals, 6-digit fallback, and enrolled hosts with revoke", async () => {
    mocks.features.set("local_computers", true)
    mocks.enrollments = [
      {
        id: "enr-1",
        status: "pending",
        deviceName: "Peyton's MacBook Air",
        platform: "darwin",
        keyAlg: "p256",
        keyFingerprint:
          "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        approxLocation: "CA, US",
        requestedAt: "2026-12-03T05:00:00Z",
        expiresAt: "2026-12-03T05:10:00Z",
      },
    ]
    mocks.hosts = [
      {
        id: "host-1",
        name: "MacBook-Pro",
        displayName: "Work Mac",
        kind: "desktop",
        platform: "darwin",
        online: true,
        presence: "idle",
        enrolled: true,
        keyAlg: "ed25519",
        keyFingerprint:
          "sha256:fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210",
        revoked: false,
        computerEnabled: true,
        lastSeenAt: "2026-12-03T05:01:00Z",
        sessions: [],
      },
    ]

    renderSection()

    await waitFor(() =>
      expect(screen.getByText("Local computers")).toBeInTheDocument()
    )
    expect(screen.getByText("Peyton's MacBook Air")).toBeInTheDocument()
    expect(screen.getByText("Work Mac")).toBeInTheDocument()
    expect(screen.getByText("Idle")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "View Work Mac live" }))
    expect(await screen.findByText("host:host-1")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /dismiss/i }))
    await waitFor(() => expect(screen.queryByText("host:host-1")).toBeNull())

    // Approve pending enrollment
    const approveBtn = screen.getByRole("button", { name: /Approve$/i })
    fireEvent.click(approveBtn)
    await waitFor(() =>
      expect(mocks.approveEnrollment).toHaveBeenCalledWith("enr-1")
    )
    await waitFor(() => expect(approveBtn).not.toBeDisabled())

    // Approve via 6-digit fallback code
    const codeInput = screen.getByLabelText(
      /Six-digit approval code from Ditto Desktop/i
    ) as HTMLInputElement
    codeInput.value = "654321"
    fireEvent.input(codeInput)
    const approveCodeBtn = screen.getByRole("button", { name: /Approve code/i })
    await waitFor(() => expect(approveCodeBtn).not.toBeDisabled())
    fireEvent.submit(codeInput.closest("form")!)
    await waitFor(() =>
      expect(mocks.approveCode).toHaveBeenCalledWith("654321")
    )
    await waitFor(() => expect(approveBtn).not.toBeDisabled())

    // Revoke enrolled computer after confirmation
    fireEvent.click(screen.getByRole("button", { name: /Revoke/i }))
    await waitFor(() =>
      expect(mocks.revokeHost).toHaveBeenCalledWith(
        "host-1",
        "Revoked from Settings"
      )
    )
  })
})
