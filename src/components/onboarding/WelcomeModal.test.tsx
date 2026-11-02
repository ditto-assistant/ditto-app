import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import WelcomeModal from "./WelcomeModal"

const terms = vi.hoisted(() => ({
  accept: vi.fn(async () => true),
  decline: vi.fn(),
}))
vi.mock("@/components/onboarding/useAcceptTerms", () => ({
  useAcceptTerms: () => ({
    tos: { tos: { id: 1, content: "Full terms" }, error: null },
    loading: () => false,
    saving: () => false,
    saveError: () => null,
    setSaveError: vi.fn(),
    accept: terms.accept,
    decline: terms.decline,
  }),
}))
vi.mock("@/components/AIDataConsentDialog", () => ({
  AIDataConsentDetails: () => <p>AI details</p>,
}))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <div>{props.children}</div>,
}))

describe("WelcomeModal", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("is one screen: what Ditto is, then Connect apps or Start chatting", async () => {
    const onDone = vi.fn()
    render(() => <WelcomeModal open needsTerms={false} onDone={onDone} />)

    expect(
      screen.getByRole("heading", { name: "Meet Ditto" })
    ).toBeInTheDocument()
    expect(screen.getByText("Ditto is your main agent")).toBeInTheDocument()
    expect(screen.getByText("Add agents for the rest")).toBeInTheDocument()
    expect(screen.getByText("Connect your apps")).toBeInTheDocument()
    expect(screen.queryByTestId("welcome-modal-consent")).toBeNull()

    await fireEvent.click(screen.getByTestId("welcome-connect-apps"))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("apps"))
    expect(terms.accept).not.toHaveBeenCalled()
  })

  it("is only the consent and one Continue under chat-first onboarding", async () => {
    const onDone = vi.fn()
    render(() => <WelcomeModal open needsTerms chat onDone={onDone} />)

    expect(
      screen.getByRole("heading", { name: "Meet Ditto" })
    ).toBeInTheDocument()
    // The overview and Connect apps live in Ditto's chat now.
    expect(screen.queryByText("Ditto is your main agent")).toBeNull()
    expect(screen.queryByTestId("welcome-connect-apps")).toBeNull()
    expect(screen.getByTestId("welcome-modal-consent")).toBeInTheDocument()

    const next = screen.getByTestId("welcome-continue")
    expect(next).toBeDisabled()
    await fireEvent.click(screen.getByRole("checkbox"))
    await fireEvent.click(next)
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("chat"))
    expect(terms.accept).toHaveBeenCalledTimes(1)
  })

  it("carries the Terms consent when it is still owed, and records it first", async () => {
    const onDone = vi.fn()
    render(() => <WelcomeModal open needsTerms onDone={onDone} />)

    const start = screen.getByTestId("welcome-start-chatting")
    expect(start).toBeDisabled()
    expect(screen.getByTestId("welcome-connect-apps")).toBeDisabled()
    // Nothing required is dropped: the full terms, the AI notice and the
    // signup email choices are all reachable from the modal.
    expect(
      screen.getByRole("button", { name: "Read the full Terms of Service" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "What gets sent to AI providers" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Emails from Ditto" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "Privacy Policy" })
    ).toHaveAttribute("href")

    await fireEvent.click(screen.getByRole("checkbox"))
    expect(start).toBeEnabled()
    await fireEvent.click(start)
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("chat"))
    expect(terms.accept).toHaveBeenCalledWith(
      expect.objectContaining({ onboarding: true, newsletter: false })
    )
  })

  it("stays put when the consent could not be saved", async () => {
    terms.accept.mockResolvedValueOnce(false)
    const onDone = vi.fn()
    render(() => <WelcomeModal open needsTerms onDone={onDone} />)
    await fireEvent.click(screen.getByRole("checkbox"))
    await fireEvent.click(screen.getByTestId("welcome-connect-apps"))
    await waitFor(() => expect(terms.accept).toHaveBeenCalled())
    expect(onDone).not.toHaveBeenCalled()
  })

  it("shows the pressed button as busy while consent saves, and takes no second press", async () => {
    let finish: (ok: boolean) => void = () => {}
    terms.accept.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (finish = resolve))
    )
    const onDone = vi.fn()
    render(() => <WelcomeModal open needsTerms onDone={onDone} />)
    await fireEvent.click(screen.getByRole("checkbox"))

    const start = screen.getByTestId("welcome-start-chatting")
    expect(start).toHaveAttribute("aria-busy", "false")
    await fireEvent.click(start)
    await waitFor(() => expect(start).toHaveAttribute("aria-busy", "true"))
    expect(start).toBeDisabled()
    expect(screen.getByTestId("welcome-connect-apps")).toBeDisabled()
    expect(screen.getByTestId("welcome-connect-apps")).toHaveAttribute(
      "aria-busy",
      "false"
    )

    await fireEvent.click(start)
    expect(terms.accept).toHaveBeenCalledTimes(1)

    finish(true)
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("chat"))
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it("clears the busy state when consent fails so the user can retry", async () => {
    terms.accept.mockResolvedValueOnce(false)
    render(() => <WelcomeModal open needsTerms onDone={vi.fn()} />)
    await fireEvent.click(screen.getByRole("checkbox"))
    const start = screen.getByTestId("welcome-start-chatting")
    await fireEvent.click(start)
    await waitFor(() => expect(terms.accept).toHaveBeenCalled())
    await waitFor(() => expect(start).toHaveAttribute("aria-busy", "false"))
    expect(start).toBeEnabled()
  })

  it("offers to decline and sign out instead", async () => {
    render(() => <WelcomeModal open needsTerms onDone={vi.fn()} />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Decline and sign out" })
    )
    expect(terms.decline).toHaveBeenCalled()
  })
})
