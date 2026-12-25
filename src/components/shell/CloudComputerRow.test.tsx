import { createSignal, flush } from "solid-js"
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import CloudComputerRow from "./CloudComputerRow"

const mocks = vi.hoisted(() => ({
  browserOpen: vi.fn(() => false),
  requestBrowser: vi.fn(),
  localComputersEnabled: vi.fn(() => false),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  browserOpen: () => mocks.browserOpen(),
  requestBrowser: (...args: unknown[]) => mocks.requestBrowser(...args),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => mocks.localComputersEnabled(),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "app_team_owner",
}))
vi.mock("@/components/computers/CloudComputerPrice", () => ({
  CloudComputerPrice: (props: { kgId?: string }) => (
    <small>price for {props.kgId}</small>
  ),
}))
vi.mock("@/components/computers/ComputerPickerSection", () => ({
  ComputerPickerSection: (props: { onOpen?: () => void }) => (
    <div data-testid="mock-computer-picker" onClick={() => props.onOpen?.()}>
      Computer picker
    </div>
  ),
}))

describe("CloudComputerRow", () => {
  it("opens the person's cloud computer from chat details and steps aside", async () => {
    mocks.localComputersEnabled.mockReturnValue(false)
    const onOpen = vi.fn()
    render(() => <CloudComputerRow onOpen={onOpen} />)

    const row = screen.getByRole("region", { name: "Cloud computer" })
    expect(row).toHaveTextContent("Watch Ditto work, or take control")
    expect(row).toHaveTextContent("price for app_team_owner")
    const open = screen.getByRole("button", { name: "Open" })
    // The hint, not the row's own title, describes the button.
    expect(open).toHaveAccessibleDescription(
      "Watch Ditto work, or take control"
    )
    await fireEvent.click(open)

    // No session argument: the backend resumes the person's own computer.
    expect(mocks.requestBrowser).toHaveBeenCalledWith()
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it("says the computer is already open in its window", () => {
    mocks.localComputersEnabled.mockReturnValue(false)
    const [open, setOpen] = createSignal(false)
    mocks.browserOpen.mockImplementation(open)
    render(() => <CloudComputerRow />)
    expect(screen.getByRole("button", { name: "Open" })).toBeVisible()

    setOpen(true)
    flush()
    expect(screen.getByRole("button", { name: "Show" })).toBeVisible()
    expect(
      screen.getByRole("region", { name: "Cloud computer" })
    ).toHaveTextContent("Open in a window")
  })

  it("renders the unified computer picker when local_computers is enabled", () => {
    mocks.localComputersEnabled.mockReturnValue(true)
    render(() => <CloudComputerRow />)
    expect(screen.getByTestId("mock-computer-picker")).toBeVisible()
    expect(screen.queryByTestId("cloud-computer-row")).toBeNull()
  })
})
