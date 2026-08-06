import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { V2OnboardingSetup } from "./v2OnboardingState"
import V2OnboardingDeck from "./V2OnboardingDeck"

const mocks = vi.hoisted(() => ({
  googleConnected: false,
  slackConnected: false,
  googleConnect: vi.fn(),
  slackConnect: vi.fn(),
  checkHandle: vi.fn(),
  setHandle: vi.fn(),
  agents: [] as Array<{ id: string; status: string }>,
  refetchAgents: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "new-user", email: "new@ditto.test" }),
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    data: { email: "new@ditto.test", handle: "" },
    isLoading: false,
    isPending: false,
  }),
  useHandleAvailability: () => ({
    mutateAsync: mocks.checkHandle,
    isPending: false,
  }),
  useSetDittoHandle: () => ({
    mutateAsync: mocks.setHandle,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useAgentAccounts", () => ({
  useAgentAccountsList: () => ({
    data: { agents: mocks.agents },
    isPending: false,
    refetch: mocks.refetchAgents,
  }),
}))

vi.mock("@/hooks/useGoogleApps", () => ({
  useGoogleStatus: () => ({
    data: { isConnected: mocks.googleConnected, accounts: [] },
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useGoogleOAuth", () => ({
  useGoogleOAuth: () => ({
    connect: mocks.googleConnect,
    isConnecting: () => false,
  }),
}))

vi.mock("@/hooks/useSlack", () => ({
  useSlackStatus: () => ({
    data: { connected: mocks.slackConnected, installs: [] },
    isLoading: false,
    isPending: false,
  }),
  useSlackOAuth: () => ({
    connect: mocks.slackConnect,
    isConnecting: () => false,
  }),
}))

const setup: V2OnboardingSetup = {
  kind: "onboarding_setup",
  version: "v1",
  cards: [
    {
      id: "connect-chats",
      title: "Connect Chats",
      summary: "Connect a real inbox.",
    },
    {
      id: "connect-agents",
      title: "Connect Agents",
      summary: "Claim a real agent.",
    },
    {
      id: "claim-handle",
      title: "Claim your @",
      summary: "Claim a real handle.",
    },
  ],
}

const storedState = () =>
  JSON.parse(
    window.localStorage.getItem("ditto.v2.onboarding.v1.new-user") ?? "null"
  )

describe("V2OnboardingDeck", () => {
  beforeEach(() => {
    window.localStorage.clear()
    mocks.googleConnected = false
    mocks.slackConnected = false
    mocks.agents = []
    mocks.googleConnect.mockReset()
    mocks.slackConnect.mockReset()
    mocks.checkHandle.mockReset()
    mocks.setHandle.mockReset()
    mocks.refetchAgents.mockReset()
  })

  it("renders one finite deck containing only real supported capabilities", () => {
    const { container } = render(() => <V2OnboardingDeck setup={setup} />)

    expect(screen.getByText("3 Cards")).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Connect Chats" })
    ).toBeInTheDocument()
    expect(container.querySelectorAll(".v2-onboarding-card")).toHaveLength(1)
    expect(container.querySelectorAll(".v2-onboarding-card-back")).toHaveLength(
      2
    )
    expect(screen.queryByText("Activate Account")).not.toBeInTheDocument()
    expect(screen.queryByText("Silence the Noise")).not.toBeInTheDocument()
    expect(screen.queryByText("Welcome to Ditto!")).not.toBeInTheDocument()
  })

  it("renders provider brand artwork instead of text or monochrome fallbacks", () => {
    const { container } = render(() => <V2OnboardingDeck setup={setup} />)
    const googleMark = container.querySelector(
      '.v2-onboarding-provider-mark[data-provider="google"]'
    )
    const slackMark = container.querySelector(
      '.v2-onboarding-provider-mark[data-provider="slack"]'
    )

    expect(googleMark?.querySelector("svg")).toBeInTheDocument()
    expect(
      googleMark?.querySelector(".v2-onboarding-google-g")
    ).not.toBeInTheDocument()
    expect(
      googleMark?.querySelector('path[fill="#4285F4"]')
    ).toBeInTheDocument()
    expect(slackMark?.querySelectorAll("svg path")).toHaveLength(4)
    expect(slackMark?.querySelector('path[fill="#E01E5A"]')).toBeInTheDocument()
    expect(slackMark?.querySelector('path[fill="#36C5F0"]')).toBeInTheDocument()
    expect(slackMark?.querySelector('path[fill="#2EB67D"]')).toBeInTheDocument()
    expect(slackMark?.querySelector('path[fill="#ECB22E"]')).toBeInTheDocument()
  })

  it("keeps card controls clickable instead of capturing their pointer", async () => {
    const { container } = render(() => <V2OnboardingDeck setup={setup} />)
    const card = container.querySelector<HTMLElement>(".v2-onboarding-card")!
    const capturePointer = vi.fn()
    card.setPointerCapture = capturePointer

    const providerButton = screen.getByRole("button", {
      name: "Select Google Workspace",
    })
    await fireEvent.pointerDown(providerButton, {
      pointerId: 1,
      clientX: 120,
      clientY: 120,
    })
    await fireEvent.pointerUp(providerButton, {
      pointerId: 1,
      clientX: 120,
      clientY: 120,
    })
    await fireEvent.click(providerButton)

    expect(capturePointer).not.toHaveBeenCalled()
    expect(providerButton).toHaveAttribute("aria-pressed", "true")
  })

  it("pulls right without resolving the card and focuses its first control", async () => {
    const { container } = render(() => <V2OnboardingDeck setup={setup} />)
    const card = container.querySelector<HTMLElement>(".v2-onboarding-card")!

    await fireEvent.pointerDown(card, {
      pointerId: 2,
      clientX: 90,
      clientY: 100,
    })
    await fireEvent.pointerMove(card, {
      pointerId: 2,
      clientX: 185,
      clientY: 104,
    })
    await fireEvent.pointerUp(card, {
      pointerId: 2,
      clientX: 185,
      clientY: 104,
    })

    expect(card).toHaveAttribute("data-card-state", "active")
    expect(screen.getByText("2 Cards")).toBeInTheDocument()
    expect(screen.getByText("Connect Chats")).toBeInTheDocument()
    expect(storedState()).toBeNull()
    expect(
      screen.getByRole("button", { name: "Select Google Workspace" })
    ).toHaveFocus()
  })

  it("does not dismiss on a mostly vertical gesture", async () => {
    const { container } = render(() => <V2OnboardingDeck setup={setup} />)
    const card = container.querySelector<HTMLElement>(".v2-onboarding-card")!

    await fireEvent.pointerDown(card, {
      pointerId: 3,
      clientX: 210,
      clientY: 80,
    })
    await fireEvent.pointerMove(card, {
      pointerId: 3,
      clientX: 125,
      clientY: 210,
    })
    await fireEvent.pointerUp(card, {
      pointerId: 3,
      clientX: 125,
      clientY: 210,
    })

    expect(
      screen.getByRole("heading", { name: "Connect Chats" })
    ).toBeInTheDocument()
    expect(storedState()).toBeNull()
  })

  it("clears an interrupted swipe instead of dismissing on the next pointer up", async () => {
    const { container } = render(() => <V2OnboardingDeck setup={setup} />)
    const card = container.querySelector<HTMLElement>(".v2-onboarding-card")!

    await fireEvent.pointerDown(card, {
      pointerId: 4,
      clientX: 210,
      clientY: 100,
    })
    await fireEvent.pointerCancel(card, { pointerId: 4 })
    await fireEvent.pointerUp(card, {
      pointerId: 4,
      clientX: 90,
      clientY: 100,
    })

    expect(
      screen.getByRole("heading", { name: "Connect Chats" })
    ).toBeInTheDocument()
    expect(storedState()).toBeNull()
  })

  it("dismisses left and advances to the next card", async () => {
    const { container } = render(() => <V2OnboardingDeck setup={setup} />)
    const card = container.querySelector<HTMLElement>(".v2-onboarding-card")!

    await fireEvent.pointerDown(card, {
      pointerId: 5,
      clientX: 210,
      clientY: 100,
    })
    await fireEvent.pointerMove(card, {
      pointerId: 5,
      clientX: 105,
      clientY: 104,
    })
    await fireEvent.pointerUp(card, {
      pointerId: 5,
      clientX: 105,
      clientY: 104,
    })

    expect(storedState().resolutions["connect-chats"]).toBe("dismissed")
    expect(
      screen.getByRole("heading", { name: "Connect Agents" })
    ).toBeInTheDocument()
    expect(screen.getByText("2 Cards")).toBeInTheDocument()
  })

  it("mirrors both swipe directions from the keyboard", async () => {
    const { container } = render(() => <V2OnboardingDeck setup={setup} />)
    const card = container.querySelector<HTMLElement>(".v2-onboarding-card")!

    card.focus()
    await fireEvent.keyDown(card, { key: "ArrowRight" })
    expect(card).toHaveAttribute("data-card-state", "active")
    expect(screen.getByText("2 Cards")).toBeInTheDocument()

    card.focus()
    await fireEvent.keyDown(card, { key: "ArrowLeft" })
    expect(storedState().resolutions["connect-chats"]).toBe("dismissed")
    expect(
      screen.getByRole("heading", { name: "Connect Agents" })
    ).toBeInTheDocument()
  })

  it("starts the real provider OAuth without pretending the card completed", async () => {
    render(() => <V2OnboardingDeck setup={setup} />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Select Google Workspace" })
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Connect selected chat" })
    )

    expect(mocks.googleConnect).toHaveBeenCalledOnce()
    expect(screen.getByText("3 Cards")).toBeInTheDocument()
    expect(storedState()).toBeNull()
  })

  it("checks agent query state instead of offering self-confirmation", async () => {
    mocks.refetchAgents.mockResolvedValue({
      data: {
        agents: [{ id: "agent-1", status: "active" }],
      },
    })
    render(() => <V2OnboardingDeck setup={setup} />)
    await fireEvent.click(
      screen.getAllByRole("button", { name: "Dismiss Connect Chats" })[0]
    )

    expect(screen.queryByText("I connected this agent")).not.toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Check connection" })
    )

    await waitFor(() =>
      expect(storedState().resolutions["connect-agents"]).toBe("completed")
    )
    expect(
      screen.getByRole("heading", { name: "Claim your @" })
    ).toBeInTheDocument()
  })

  it("resolves a handle only after the real mutations succeed", async () => {
    window.localStorage.setItem(
      "ditto.v2.onboarding.v1.new-user",
      JSON.stringify({
        active: true,
        activatedAt: 1,
        resolutions: {
          "connect-chats": "dismissed",
          "connect-agents": "dismissed",
        },
      })
    )
    mocks.checkHandle.mockResolvedValue({ available: true })
    mocks.setHandle.mockResolvedValue({ handle: "newditto" })
    render(() => <V2OnboardingDeck setup={setup} />)

    await fireEvent.input(screen.getByRole("textbox"), {
      target: { value: "newditto" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Claim handle" }))

    await waitFor(() =>
      expect(storedState().resolutions["claim-handle"]).toBe("completed")
    )
    expect(screen.queryByLabelText("New user setup")).not.toBeInTheDocument()
  })
})
