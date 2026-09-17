import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  join: vi.fn(),
  navigate: vi.fn(),
}))

vi.mock("@solidjs/router", () => ({
  useNavigate: () => mocks.navigate,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "local-user", email: "local@example.com" }),
    isLoading: () => false,
  }),
}))

vi.mock("@/hooks/useV2Waitlist", () => ({
  useV2WaitlistStatus: () => ({
    isSuccess: false,
    data: undefined,
  }),
  useJoinV2Waitlist: () => ({
    isPending: false,
    isSuccess: false,
    isError: false,
    data: undefined,
    mutate: mocks.join,
  }),
  useCheckV2Access: () => ({
    isPending: false,
    isSuccess: false,
    isError: false,
    data: undefined,
    mutate: mocks.check,
  }),
}))

import V2WaitlistScreen from "./V2WaitlistScreen"

describe("V2WaitlistScreen", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("shows one canonical wordmark with the kit wave and no decorative avatar", () => {
    const { container } = render(() => <V2WaitlistScreen />)
    expect(screen.getByRole("main")).not.toHaveAttribute("data-theme", "dark")
    expect(screen.getByRole("img", { name: "Ditto" })).toHaveAttribute(
      "data-ditto-wordmark",
      "hybrid"
    )
    expect(container.querySelectorAll("[data-ditto-wordmark]")).toHaveLength(1)
    expect(container.querySelector(".v2-waitlist-smile")).toBeNull()
    expect(container.querySelector("video")).toBeNull()
    expect(screen.getByTestId("v2-mobile-sidebar-wave")).toHaveAttribute(
      "aria-hidden",
      "true"
    )
  })

  it("keeps the signed-in card wired to the V2 join mutation", () => {
    render(() => <V2WaitlistScreen />)

    fireEvent.click(screen.getByRole("button", { name: "Get Early Access" }))

    expect(mocks.join).toHaveBeenCalledTimes(1)
  })
})
