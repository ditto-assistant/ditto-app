import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import WelcomeModal from "./WelcomeModal"

const terms = vi.hoisted(() => ({
  accept: vi.fn(async (_choices?: unknown) => true),
  decline: vi.fn(),
  /** Set by the mock on render: drive the hook's reactive state. */
  setSaving: (_saving: boolean) => {},
  setSaveError: (_error: string | null) => {},
  status: null as { has_accepted: boolean; ever_accepted?: boolean } | null,
  updateOnly: (() => false) as () => boolean,
}))
vi.mock("@/components/onboarding/useAcceptTerms", async () => {
  const { createSignal } = await import("solid-js")
  return {
    useAcceptTerms: (options: { updateOnly: () => boolean }) => {
      terms.updateOnly = options.updateOnly
      const [saving, setSaving] = createSignal(false)
      const [saveError, setSaveError] = createSignal<string | null>(null)
      terms.setSaving = setSaving
      terms.setSaveError = setSaveError
      return {
        tos: {
          tos: { id: 1, content: "Full terms" },
          status: terms.status,
          error: null,
        },
        loading: () => false,
        saving,
        saveError,
        setSaveError,
        accept: terms.accept,
        decline: terms.decline,
      }
    },
  }
})
vi.mock("@/components/AIDataConsentDialog", () => ({
  AIDataConsentDetails: () => <p>AI details</p>,
}))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <div>{props.children}</div>,
}))

describe("WelcomeModal", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // A test that fails midway must not leave its queued failures behind.
    terms.accept.mockReset().mockImplementation(async () => true)
    terms.status = { has_accepted: false, ever_accepted: false }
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

  it("is the overview and one Agree and continue under chat-first onboarding", async () => {
    const onDone = vi.fn()
    render(() => <WelcomeModal open needsTerms chat onDone={onDone} />)

    expect(
      screen.getByRole("heading", { name: "Meet Ditto" })
    ).toBeInTheDocument()
    // A page of its own, not a dialog boxed into the chat panel.
    expect(screen.getByTestId("welcome-modal")).toHaveAttribute(
      "data-layout",
      "screen"
    )
    expect(screen.getByText("Ditto is your main agent")).toBeInTheDocument()
    expect(screen.getByText("Connect your apps")).toBeInTheDocument()
    expect(screen.queryByText("Add agents for the rest")).toBeNull()
    // Connect apps lives in Ditto's chat; consent is the button (clickwrap),
    // with no checkbox, full-Terms panel or email choices in the way.
    expect(screen.queryByTestId("welcome-connect-apps")).toBeNull()
    expect(screen.queryByTestId("welcome-modal-consent")).toBeNull()
    expect(screen.queryByRole("checkbox")).toBeNull()
    expect(screen.queryByText("Emails from Ditto")).toBeNull()
    expect(screen.queryByText("Agree to the Terms to continue")).toBeNull()
    expect(screen.getByTestId("welcome-modal-clickwrap")).toHaveTextContent(
      "By continuing, you agree to the Terms of Service and Privacy Policy"
    )
    expect(
      screen.getByRole("link", { name: "Terms of Service" })
    ).toHaveAttribute("href", "https://heyditto.ai/terms")
    expect(
      screen.getByRole("button", { name: "What gets sent to AI providers" })
    ).toBeInTheDocument()

    const next = screen.getByTestId("welcome-continue")
    expect(next).toHaveTextContent("Agree and continue")
    expect(next).not.toHaveAttribute("aria-disabled")
    await fireEvent.click(next)
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("chat"))
    expect(terms.accept).toHaveBeenCalledTimes(1)
  })

  it("covers the app behind the full-screen welcome until it closes", async () => {
    const root = document.createElement("div")
    root.id = "root"
    document.body.append(root)
    const [open, setOpen] = createSignal(true)
    render(() => (
      <WelcomeModal open={open()} needsTerms chat onDone={vi.fn()} />
    ))

    await waitFor(() => expect(root).toHaveAttribute("inert"))
    setOpen(false)
    await waitFor(() => expect(root).not.toHaveAttribute("inert"))
    root.remove()
  })

  it("keeps focus inside the welcome: body-level portals are covered too", async () => {
    const toasts = document.createElement("div")
    const alreadyInert = document.createElement("div")
    alreadyInert.setAttribute("inert", "")
    document.body.append(toasts, alreadyInert)
    const [open, setOpen] = createSignal(true)
    render(() => (
      <WelcomeModal open={open()} needsTerms chat onDone={vi.fn()} />
    ))

    await waitFor(() => expect(toasts).toHaveAttribute("inert"))
    const welcome = document.querySelector('[data-layout="screen"]')
    expect(welcome?.closest("[inert]")).toBeNull()
    setOpen(false)
    await waitFor(() => expect(toasts).not.toHaveAttribute("inert"))
    // Released only what it covered.
    expect(alreadyInert).toHaveAttribute("inert")
    toasts.remove()
    alreadyInert.remove()
  })

  it("is the overview and a plain Continue when nothing is owed", () => {
    render(() => <WelcomeModal open needsTerms={false} chat onDone={vi.fn()} />)

    expect(screen.getByText("Ditto is your main agent")).toBeInTheDocument()
    expect(screen.queryByTestId("welcome-modal-clickwrap")).toBeNull()
    expect(screen.getByTestId("welcome-continue")).toHaveTextContent(
      /^Continue$/
    )
  })

  it("carries the Terms consent when it is still owed, and records it first", async () => {
    const onDone = vi.fn()
    render(() => <WelcomeModal open needsTerms onDone={onDone} />)

    const start = screen.getByTestId("welcome-start-chatting")
    expect(start).toHaveAttribute("aria-disabled", "true")
    expect(screen.getByTestId("welcome-connect-apps")).toHaveAttribute(
      "aria-disabled",
      "true"
    )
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
    expect(start).not.toHaveAttribute("aria-disabled")
    await fireEvent.click(start)
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("chat"))
    expect(terms.accept).toHaveBeenCalledWith(
      expect.objectContaining({ onboarding: true, newsletter: false })
    )
  })

  // DITTO-2164: the box sat at the bottom of the scrolling body, below the
  // fold on a phone and on a laptop, and nobody knew to scroll for it. It
  // belongs in the footer with the buttons, which never scrolls. jsdom does no
  // layout, so this pins the structure; scripts/tests/welcome-consent-fold-probe.ts
  // checks the geometry in a real browser.
  it("keeps the consent box in the footer with the buttons, not in the scrolling body", async () => {
    render(() => <WelcomeModal open needsTerms onDone={vi.fn()} />)

    const footer = screen.getByTestId("welcome-modal-footer")
    const box = screen.getByRole("checkbox")
    expect(footer).toContainElement(box)
    expect(footer).toContainElement(screen.getByTestId("welcome-connect-apps"))
    expect(footer).toContainElement(
      screen.getByTestId("welcome-start-chatting")
    )
    expect(footer).toContainElement(
      screen.getByRole("link", { name: "Privacy Policy" })
    )
    expect(screen.getByTestId("welcome-modal-consent")).not.toContainElement(
      box
    )
    // The short label carries the full statement as its description.
    expect(box).toHaveAccessibleDescription(
      expect.stringContaining("selected AI providers")
    )

    // The footer's Terms link opens the full Terms in the body.
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    await fireEvent.click(
      screen.getByRole("button", { name: "Terms of Service" })
    )
    expect(
      screen.getByRole("button", { name: "Read the full Terms of Service" })
    ).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByText("Full terms")).toBeInTheDocument()
    expect(scrollIntoView).toHaveBeenCalled()
    // DITTO-2166: focus goes to what opened, not left on the footer link.
    expect(
      screen.getByRole("button", { name: "Read the full Terms of Service" })
    ).toHaveFocus()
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

  // DITTO-2140: a new user pressed Connect apps over and over and nothing
  // happened. The button was disabled until a checkbox below the fold was
  // ticked, and nothing said so.
  it("explains a press before the box is ticked instead of doing nothing", async () => {
    const onDone = vi.fn()
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    render(() => <WelcomeModal open needsTerms onDone={onDone} />)

    expect(screen.queryByRole("alert")).toBeNull()
    await fireEvent.click(screen.getByTestId("welcome-connect-apps"))

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Tick the box above to agree to the Terms"
    )
    expect(scrollIntoView).toHaveBeenCalled()
    expect(screen.getByRole("checkbox")).toHaveFocus()
    expect(terms.accept).not.toHaveBeenCalled()
    expect(onDone).not.toHaveBeenCalled()

    // Ticking it clears the nudge and the same button now goes on.
    await fireEvent.click(screen.getByRole("checkbox"))
    expect(screen.queryByRole("alert")).toBeNull()
    await fireEvent.click(screen.getByTestId("welcome-connect-apps"))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("apps"))
  })

  it("shows a failed save inside the modal with a way to try again", async () => {
    const onDone = vi.fn()
    const full =
      "We couldn't save your agreement. Try again. If it keeps failing, check your connection."
    const fail = async () => {
      terms.setSaveError(full)
      return false
    }
    terms.accept.mockImplementationOnce(fail).mockImplementationOnce(fail)
    render(() => <WelcomeModal open needsTerms onDone={onDone} />)
    await fireEvent.click(screen.getByRole("checkbox"))
    await fireEvent.click(screen.getByTestId("welcome-connect-apps"))

    // DITTO-2166: the first failure is one line, Try again inside it, so the
    // footer does not grow by the three-line message over a 40px button.
    const alert = await screen.findByTestId("welcome-consent-error")
    expect(alert.tagName).toBe("P")
    expect(alert).toHaveTextContent("Couldn't save your agreement. Try again")
    expect(alert).not.toHaveTextContent("Check your connection")
    expect(alert).toContainElement(
      screen.getByRole("button", { name: "Try again" })
    )
    expect(onDone).not.toHaveBeenCalled()
    expect(screen.getByTestId("welcome-connect-apps")).toBeEnabled()

    // A retry that fails too spells out what to check.
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(terms.accept).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(screen.getByTestId("welcome-consent-error")).toHaveTextContent(
        "Still couldn't save. Check your connection"
      )
    )

    // Try again repeats the press that failed, Connect apps here.
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("apps"))
    expect(terms.accept).toHaveBeenCalledTimes(3)
  })

  it("says it is saving while the agreement is in flight", async () => {
    render(() => <WelcomeModal open needsTerms onDone={vi.fn()} />)
    terms.setSaving(true)
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Saving your agreement"
    )
    expect(screen.getByTestId("welcome-connect-apps")).toBeDisabled()
  })

  // The backend answers 400 to signup email choices from an account that
  // accepted an earlier Terms version; the modal must send it as a re-accept.
  it("re-accepts without signup choices for an account that accepted before", () => {
    terms.status = { has_accepted: false, ever_accepted: true }
    render(() => <WelcomeModal open needsTerms onDone={vi.fn()} />)
    expect(terms.updateOnly()).toBe(true)
    expect(
      screen.queryByRole("button", { name: "Emails from Ditto" })
    ).toBeNull()
  })

  it("offers no signup choices before the Terms status is known", () => {
    terms.status = null
    render(() => <WelcomeModal open needsTerms onDone={vi.fn()} />)
    expect(
      screen.queryByRole("button", { name: "Emails from Ditto" })
    ).toBeNull()
  })

  it("signs up with email choices for an account that never accepted", () => {
    terms.status = { has_accepted: false, ever_accepted: false }
    render(() => <WelcomeModal open needsTerms onDone={vi.fn()} />)
    expect(terms.updateOnly()).toBe(false)
    expect(
      screen.getByRole("button", { name: "Emails from Ditto" })
    ).toBeInTheDocument()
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

  it("offers a waiting app update while consent is still owed", async () => {
    render(() => <WelcomeModal open needsTerms onDone={vi.fn()} />)
    expect(screen.queryByTestId("gate-update-notice")).toBeNull()
    window.dispatchEvent(
      new CustomEvent("update-ready", {
        detail: {
          status: "update-ready",
          currentVersion: "3.11.1",
          needsRefresh: true,
          justUpdated: false,
        },
      })
    )
    expect(
      await screen.findByRole("button", { name: "Update now" })
    ).toBeInTheDocument()
  })
})
