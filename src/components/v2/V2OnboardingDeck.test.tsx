import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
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
  listConnectors: vi.fn(),
  requestMemories: vi.fn(),
  requestFiles: vi.fn(),
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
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

// A live signal, not a static flag: the deck has to react to a connection that
// lands while its card is on screen.
const [googleLive, setGoogleLive] = createSignal(false)

vi.mock("@/hooks/useGoogleApps", () => ({
  useGoogleStatus: () => ({
    get data() {
      return {
        isConnected: mocks.googleConnected || googleLive(),
        accounts: [],
      }
    },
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

vi.mock("@/hooks/useHomeScreen", () => ({
  requestFiles: mocks.requestFiles,
  requestMemories: mocks.requestMemories,
  requestSettings: mocks.requestSettings,
  setSettingsSurfaceTab: mocks.setSettingsSurfaceTab,
}))

vi.mock("@/api/connectors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/connectors")>()),
  listConnectors: () => mocks.listConnectors(),
}))

const setup: V2OnboardingSetup = {
  kind: "onboarding_setup",
  version: "v2",
  cards: [
    {
      id: "connect-chats",
      title: "Bring your chats in",
      summary: "Connect a real inbox.",
    },
    {
      id: "claim-handle",
      title: "Claim your @",
      summary: "Claim a real handle.",
    },
    {
      id: "connect-agents",
      title: "Connect your coding agent",
      summary: "Claim a real agent.",
    },
    {
      id: "setup-complete",
      title: "You're set up",
      summary: "Here is what is connected.",
    },
  ],
}

const STORAGE_KEY = "ditto.v2.onboarding.v2.new-user"

const storedState = () =>
  JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null")

const seedResolutions = (
  resolutions: Record<string, "completed" | "skipped">
) =>
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ active: true, activatedAt: 1, resolutions })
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
    mocks.requestMemories.mockReset()
    mocks.requestFiles.mockReset()
    mocks.requestSettings.mockReset()
    mocks.setSettingsSurfaceTab.mockReset()
    mocks.listConnectors.mockReset()
    mocks.listConnectors.mockResolvedValue({ ok: [], err: undefined })
    setGoogleLive(false)
  })

  it("renders one finite deck containing only real supported capabilities", () => {
    const { container } = render(() => <V2OnboardingDeck setup={setup} />)

    expect(
      screen.getByRole("heading", { name: "Bring your chats in" })
    ).toBeInTheDocument()
    expect(container.querySelectorAll(".v2-onboarding-card")).toHaveLength(1)
    expect(container.querySelectorAll(".v2-onboarding-card-back")).toHaveLength(
      2
    )
    expect(screen.queryByText("Welcome to Ditto!")).not.toBeInTheDocument()
  })

  it("reports live progress instead of a fixed indicator", async () => {
    const { container } = render(() => <V2OnboardingDeck setup={setup} />)

    expect(
      screen.getByRole("list", { name: "Setup progress: step 1 of 3" })
    ).toBeInTheDocument()
    const steps = () =>
      Array.from(
        container.querySelectorAll(".v2-onboarding-card-progress li")
      ).map((step) => step.getAttribute("data-state"))
    expect(steps()).toEqual(["current", "todo", "todo"])

    await fireEvent.click(screen.getByRole("button", { name: "Later" }))

    expect(
      screen.getByRole("list", { name: "Setup progress: step 2 of 3" })
    ).toBeInTheDocument()
    expect(steps()).toEqual(["todo", "current", "todo"])
  })

  it("renders provider brand artwork instead of text or monochrome fallbacks", () => {
    const { container } = render(() => <V2OnboardingDeck setup={setup} />)
    const googleMark = container.querySelector(
      '.v2-onboarding-provider-mark[data-provider="google"]'
    )
    const slackMark = container.querySelector(
      '.v2-onboarding-provider-mark[data-provider="slack"]'
    )

    expect(
      googleMark?.querySelector('path[fill="#4285F4"]')
    ).toBeInTheDocument()
    expect(slackMark?.querySelector("svg")).toBeInTheDocument()
  })

  it("offers every chat app the backend advertises, not a hardcoded pair", async () => {
    mocks.listConnectors.mockResolvedValue({
      ok: [
        {
          id: "slack",
          name: "Slack",
          authKind: "oauth",
          logoKey: "slack",
          description: "",
          enabled: true,
          comingSoon: false,
          officialApi: true,
          setupSummary: "",
          setupUrl: "",
        },
        {
          id: "telegram",
          name: "Telegram",
          authKind: "phone",
          logoKey: "telegram",
          description: "",
          enabled: true,
          comingSoon: false,
          officialApi: true,
          setupSummary: "",
          setupUrl: "",
        },
        {
          id: "whatsapp",
          name: "WhatsApp",
          authKind: "qr",
          logoKey: "whatsapp",
          description: "",
          enabled: true,
          comingSoon: true,
          officialApi: false,
          setupSummary: "",
          setupUrl: "",
        },
      ],
      err: undefined,
    })
    render(() => <V2OnboardingDeck setup={setup} />)

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Select Telegram" })
      ).toBeInTheDocument()
    )
    // Slack keeps its single inline row rather than appearing twice.
    expect(
      screen.getAllByRole("button", { name: "Select Slack" })
    ).toHaveLength(1)
    // A scaffolded connector is advertised but not selectable.
    expect(
      screen.getByRole("button", { name: "WhatsApp coming soon" })
    ).toBeDisabled()

    await fireEvent.click(
      screen.getByRole("button", { name: "Select Telegram" })
    )
    await fireEvent.click(screen.getByRole("button", { name: /^Connect/ }))

    // A catalog connector owns its credential form in Settings; onboarding
    // hands off rather than duplicating it.
    expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("connections")
    expect(mocks.requestSettings).toHaveBeenCalledOnce()
    expect(storedState()).toBeNull()
  })

  it("shows the win before moving on when a connection lands mid-card", async () => {
    render(() => <V2OnboardingDeck setup={setup} />)

    setGoogleLive(true)
    await Promise.resolve()

    // The card stays: pulling it away mid-tap hides the result of the tap and
    // removes the chance to connect a second app.
    expect(
      screen.getByRole("heading", { name: "Bring your chats in" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Google Workspace connected" })
    ).toBeDisabled()
    expect(storedState()).toBeNull()

    await fireEvent.click(screen.getByRole("button", { name: /^Done/ }))

    expect(storedState().resolutions["connect-chats"]).toBe("completed")
    expect(
      screen.getByRole("heading", { name: "Claim your @" })
    ).toBeInTheDocument()
  })

  it("never deals a card the account already satisfied", () => {
    mocks.googleConnected = true
    render(() => <V2OnboardingDeck setup={setup} />)

    expect(
      screen.getByRole("heading", { name: "Claim your @" })
    ).toBeInTheDocument()
    expect(storedState().resolutions["connect-chats"]).toBe("completed")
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

  it("does not move the deck on a mostly vertical gesture", async () => {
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
      screen.getByRole("heading", { name: "Bring your chats in" })
    ).toBeInTheDocument()
    expect(storedState()).toBeNull()
  })

  it("clears an interrupted swipe instead of acting on the next pointer up", async () => {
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
      screen.getByRole("heading", { name: "Bring your chats in" })
    ).toBeInTheDocument()
    expect(storedState()).toBeNull()
  })

  it("rotates a swiped card to the back of the deck instead of destroying it", async () => {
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

    // Nothing is written to storage: "Later" must never look like an answer.
    expect(storedState()).toBeNull()
    expect(
      screen.getByRole("heading", { name: "Claim your @" })
    ).toBeInTheDocument()

    await fireEvent.click(screen.getByRole("button", { name: "Later" }))
    await fireEvent.click(screen.getByRole("button", { name: "Later" }))

    expect(
      screen.getByRole("heading", { name: "Bring your chats in" })
    ).toBeInTheDocument()
  })

  it("mirrors the rotation from the keyboard in both directions", async () => {
    const { container } = render(() => <V2OnboardingDeck setup={setup} />)
    const card = container.querySelector<HTMLElement>(".v2-onboarding-card")!

    card.focus()
    await fireEvent.keyDown(card, { key: "ArrowLeft" })
    expect(
      screen.getByRole("heading", { name: "Claim your @" })
    ).toBeInTheDocument()

    container.querySelector<HTMLElement>(".v2-onboarding-card")!.focus()
    await fireEvent.keyDown(
      container.querySelector<HTMLElement>(".v2-onboarding-card")!,
      { key: "ArrowRight" }
    )
    expect(
      screen.getByRole("heading", { name: "Connect your coding agent" })
    ).toBeInTheDocument()
    expect(storedState()).toBeNull()
  })

  it("skips the whole deck in one explicit move", async () => {
    render(() => <V2OnboardingDeck setup={setup} />)

    await fireEvent.click(screen.getByRole("button", { name: "Skip setup" }))

    expect(storedState().resolutions).toMatchObject({
      "connect-chats": "skipped",
      "claim-handle": "skipped",
      "connect-agents": "skipped",
      "setup-complete": "skipped",
    })
    expect(screen.queryByLabelText("New account setup")).not.toBeInTheDocument()
  })

  it("starts the real provider OAuth without pretending the card completed", async () => {
    render(() => <V2OnboardingDeck setup={setup} />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Select Google Workspace" })
    )
    await fireEvent.click(screen.getByRole("button", { name: /^Connect/ }))

    expect(mocks.googleConnect).toHaveBeenCalledOnce()
    expect(
      screen.getByRole("list", { name: "Setup progress: step 1 of 3" })
    ).toBeInTheDocument()
    expect(storedState()).toBeNull()
  })

  it("surfaces a failed sign-in handoff on the card instead of only a toast", async () => {
    mocks.googleConnect.mockRejectedValue(new Error("Popup blocked"))
    render(() => <V2OnboardingDeck setup={setup} />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Select Google Workspace" })
    )
    await fireEvent.click(screen.getByRole("button", { name: /^Connect/ }))

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Popup blocked")
    )
    expect(storedState()).toBeNull()
  })

  it("checks agent query state instead of offering self-confirmation", async () => {
    mocks.refetchAgents.mockResolvedValue({
      data: { agents: [{ id: "agent-1", status: "active" }] },
    })
    seedResolutions({ "connect-chats": "skipped", "claim-handle": "skipped" })
    render(() => <V2OnboardingDeck setup={setup} />)

    expect(screen.queryByText("I connected this agent")).not.toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Codex" }))
    await fireEvent.click(
      screen.getByRole("button", { name: "Check connection" })
    )

    await waitFor(() =>
      expect(storedState().resolutions["connect-agents"]).toBe("completed")
    )
  })

  it("blocks an invalid handle before spending a request on it", async () => {
    seedResolutions({ "connect-chats": "skipped", "connect-agents": "skipped" })
    render(() => <V2OnboardingDeck setup={setup} />)

    await fireEvent.input(screen.getByRole("textbox"), {
      target: { value: "no" },
    })

    expect(screen.getByRole("button", { name: "Claim handle" })).toBeDisabled()
    expect(mocks.checkHandle).not.toHaveBeenCalled()
  })

  it("resolves a handle only after the real mutations succeed", async () => {
    seedResolutions({ "connect-chats": "skipped", "connect-agents": "skipped" })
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
    // The deck stays for its closing card rather than vanishing mid-flow.
    expect(
      screen.getByRole("heading", { name: "Good start" })
    ).toBeInTheDocument()
    expect(screen.getByText("@newditto is yours")).toBeInTheDocument()
    expect(
      screen.getByRole("list", { name: "Setup progress: step 3 of 3" })
    ).toBeInTheDocument()
  })

  it("closes only from the summary card, and points somewhere real on the way out", async () => {
    seedResolutions({
      "connect-chats": "skipped",
      "claim-handle": "skipped",
      "connect-agents": "skipped",
    })
    render(() => <V2OnboardingDeck setup={setup} />)

    // Nothing was actually connected, so the card must not claim otherwise.
    expect(
      screen.getByRole("heading", { name: "Ready when you are" })
    ).toBeInTheDocument()
    expect(screen.getByText("No chat app connected yet")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Connect an app/ })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Skip setup" })
    ).not.toBeInTheDocument()

    await fireEvent.click(screen.getByRole("button", { name: /Memory/ }))

    expect(mocks.requestMemories).toHaveBeenCalledOnce()
    expect(storedState().resolutions["setup-complete"]).toBe("completed")
    expect(screen.queryByLabelText("New account setup")).not.toBeInTheDocument()
  })
})
