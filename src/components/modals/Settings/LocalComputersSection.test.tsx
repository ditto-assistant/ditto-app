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
import { T } from "@/i18n"

const mocks = vi.hoisted(() => ({
  features: new Map<string, boolean>(),
  hosts: [] as Host[],
  enrollments: [] as HostEnrollment[],
  enrollmentsFail: false,
  approveEnrollment: vi.fn(),
  denyEnrollment: vi.fn(),
  approveCode: vi.fn(),
  updateHost: vi.fn(),
  revokeHost: vi.fn(),
  confirm: vi.fn(),
}))

vi.mock("@/i18n", async (importOriginal) => {
  const i18n = await importOriginal<typeof import("@/i18n")>()
  return { ...i18n, T: vi.fn(i18n.T) }
})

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
        return mocks.enrollmentsFail
          ? undefined
          : { enrollments: mocks.enrollments }
      return undefined
    },
    get isError() {
      return opts.url === "/api/v5/hosts/enrollments" && mocks.enrollmentsFail
    },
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

const { LocalComputersRow, LocalComputersSection } =
  await import("./LocalComputersSection")

function renderSection() {
  const client = new QueryClient()
  return render(() => (
    <QueryClientProvider client={client}>
      <LocalComputersSection />
    </QueryClientProvider>
  ))
}

async function openActions(name: string) {
  const trigger = await screen.findByRole("button", {
    name: `More actions for ${name}`,
  })
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
  fireEvent.click(trigger)
}

/** Kobalte menu items commit on pointer up, not on a synthetic click. */
function selectItem(item: HTMLElement) {
  fireEvent.pointerDown(item, { button: 0, pointerType: "mouse" })
  fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" })
}

describe("LocalComputersSection", () => {
  beforeEach(() => {
    mocks.features.clear()
    mocks.hosts = []
    mocks.enrollments = []
    mocks.enrollmentsFail = false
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
      expect(screen.getByText("Your computers")).toBeInTheDocument()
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
    const codeInput = screen.getByLabelText<HTMLInputElement>("Approval code")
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
    await openActions("Work Mac")
    selectItem(await screen.findByRole("menuitem", { name: "Revoke" }))
    await waitFor(() =>
      expect(mocks.revokeHost).toHaveBeenCalledWith(
        "host-1",
        "Revoked from Settings"
      )
    )
  })

  // Production Solid throws NoOwnerError when a click handler renders <T>, so
  // Revoke did nothing. Dev Solid stays quiet: assert the click renders no <T>.
  it.each([
    { kind: "an enrolled computer", enrolled: true },
    { kind: "an older computer without a device key", enrolled: false },
  ])("asks before revoking $kind", async ({ enrolled }) => {
    mocks.features.set("local_computers", true)
    mocks.hosts = [
      {
        id: "host-1",
        name: "Mac",
        kind: "cli",
        online: false,
        enrolled,
        sessions: [],
      },
    ]
    mocks.confirm.mockResolvedValue(false)
    renderSection()
    // A computer in use keeps Revoke in its menu; an inactive one shows it.
    if (enrolled) await openActions("Mac")
    const revoke = enrolled
      ? await screen.findByRole("menuitem", { name: "Revoke" })
      : await screen.findByText("Revoke")
    vi.mocked(T).mockClear()
    if (enrolled) selectItem(revoke)
    else fireEvent.click(revoke)
    expect(T).not.toHaveBeenCalled()
    expect(mocks.confirm).toHaveBeenCalledOnce()
    await Promise.resolve()
    expect(mocks.revokeHost).not.toHaveBeenCalled()
  })

  it("moves focus to the name field when Rename is chosen", async () => {
    mocks.features.set("local_computers", true)
    mocks.hosts = [
      {
        id: "host-1",
        name: "Mac",
        kind: "desktop",
        online: true,
        enrolled: true,
        sessions: [],
      },
    ]
    renderSection()
    await openActions("Mac")
    selectItem(await screen.findByRole("menuitem", { name: "Rename" }))
    await waitFor(() =>
      expect(screen.getByLabelText("Computer name")).toHaveFocus()
    )
  })

  it("says on the row when pending approvals can't load", async () => {
    mocks.features.set("local_computers", true)
    mocks.enrollmentsFail = true
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <LocalComputersRow />
      </QueryClientProvider>
    ))
    expect(
      await screen.findByText(
        "None enrolled yet · Couldn't load pending approvals. Try again later."
      )
    ).toBeInTheDocument()
  })

  it("folds inactive computers under the ones in use", async () => {
    mocks.features.set("local_computers", true)
    const host = (id: string, patch: Partial<Host>): Host =>
      ({
        id,
        name: id,
        kind: "cli",
        online: false,
        enrolled: false,
        sessions: [],
        ...patch,
      }) as Host
    mocks.hosts = [
      host("enrolled-offline", { enrolled: true }),
      host("cli-online", { online: true }),
      host("cli-offline", {}),
      host("revoked", { enrolled: true, revoked: true }),
    ]
    renderSection()

    const folded = (await screen.findByText("Inactive computers (2)")).closest(
      "details"
    )!
    expect(folded).not.toHaveAttribute("open")
    const isFolded = (id: string) =>
      folded.contains(screen.getByTestId(`local-computer-row-${id}`))
    expect(isFolded("enrolled-offline")).toBe(false)
    expect(isFolded("cli-online")).toBe(false)
    expect(isFolded("cli-offline")).toBe(true)
    expect(isFolded("revoked")).toBe(true)
  })

  describe("approval code field", () => {
    const type = (value: string) => {
      const field = screen.getByLabelText<HTMLInputElement>("Approval code")
      field.value = value
      fireEvent.input(field)
      return field
    }
    const approve = () => screen.getByRole("button", { name: "Approve code" })

    beforeEach(() => {
      mocks.features.set("local_computers", true)
      renderSection()
    })

    it("keeps saying where the code comes from while you type", async () => {
      const field = type("12")
      await waitFor(() => expect(field).toHaveValue("12"))
      expect(field).toHaveAccessibleDescription(/Ditto Desktop.*6-digit code/)
      expect(field).not.toHaveAttribute("aria-invalid")
      expect(screen.queryByRole("alert")).toBeNull()
      expect(approve()).toBeDisabled()
    })

    it.each(["ab12cd", "1234567", "12.34"])(
      "says why %s can't be a code, and clears once fixed",
      async (value) => {
        const field = type(value)
        expect(await screen.findByRole("alert")).toHaveTextContent(
          "Codes are exactly 6 digits"
        )
        expect(field).toHaveAttribute("aria-invalid", "true")
        expect(field).toHaveAccessibleDescription(/exactly 6 digits/)
        expect(approve()).toBeDisabled()

        type("123456")
        await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
        expect(field).not.toHaveAttribute("aria-invalid")
        expect(approve()).toBeEnabled()
      }
    )

    it.each(["123 456", "123-456", " 123 456 "])(
      "sends the digits of a code pasted as '%s'",
      async (value) => {
        const field = type(value)
        await waitFor(() => expect(approve()).toBeEnabled())
        expect(screen.queryByRole("alert")).toBeNull()
        fireEvent.submit(field.closest("form")!)
        await waitFor(() =>
          expect(mocks.approveCode).toHaveBeenCalledWith("123456")
        )
      }
    )
  })
})
