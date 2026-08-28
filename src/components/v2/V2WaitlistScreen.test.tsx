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

  it("reveals a static Live Mode smile after the finite wordmark animation", () => {
    const { container } = render(() => <V2WaitlistScreen />)

    expect(screen.getByRole("main")).toHaveAttribute("data-theme", "dark")
    const wordmark = screen.getByTestId("v2-wordmark-reveal")
    const smile = screen.getByTestId("v2-waitlist-smile")
    expect(wordmark).toHaveClass("is-animating")
    expect(
      wordmark.querySelector(".ditto-live-wordmark-morph__face")
    ).toBeTruthy()
    expect(smile).not.toHaveClass("is-visible")

    const finalLetter = wordmark.querySelector(".ditto-wave-o")
    const finishEvent = new Event("animationend", { bubbles: true })
    Object.defineProperty(finishEvent, "animationName", {
      value: "ditto-live-o-draw",
    })
    finalLetter?.dispatchEvent(finishEvent)

    expect(smile).toHaveClass("is-visible")
    expect(smile).not.toHaveClass("is-animating")
    expect(container.querySelector(".ditto-assemble")).toBeNull()
    expect(container.querySelector(".v2-waitlist-face")).toBeNull()
  })

  it("keeps the signed-in card wired to the V2 join mutation", () => {
    render(() => <V2WaitlistScreen />)

    fireEvent.click(screen.getByRole("button", { name: "Get Early Access" }))

    expect(mocks.join).toHaveBeenCalledTimes(1)
  })
})
