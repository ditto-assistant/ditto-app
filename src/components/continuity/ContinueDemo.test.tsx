import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import ContinueDemo from "./ContinueDemo"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("synthetic continuity preview", () => {
  it("prepares a draft without sending, preserves typed text, and keeps the composer across surfaces", async () => {
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    render(() => <ContinueDemo />)
    const composer = screen.getByRole("textbox", {
      name: "Message draft",
    }) as HTMLTextAreaElement
    fireEvent.input(composer, {
      target: { value: "Keep this unfinished thought." },
    })
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Prepare next message" })
    )
    await waitFor(() => expect(composer).toHaveFocus())
    expect(composer.value).toMatch(/^Keep this unfinished thought\.\n\nReview/)
    const draft = composer.value

    fireEvent.click(screen.getByRole("button", { name: "Back from a break" }))
    flush()
    expect(screen.getByRole("textbox", { name: "Message draft" })).toBe(
      composer
    )
    expect(composer.value).toBe(draft)
    expect(fetch).not.toHaveBeenCalled()
    expect(
      screen.queryByRole("button", { name: "Send" })
    ).not.toBeInTheDocument()
  })

  it("previews, cancels, applies and undoes a supported view request", () => {
    render(() => <ContinueDemo />)
    fireEvent.click(screen.getByRole("button", { name: "Adjust recap" }))
    flush()
    const request = screen.getByRole("textbox", {
      name: "How would you like to see this?",
    })
    fireEvent.input(request, { target: { value: "focus on the next step" } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Preview view" }))
    flush()
    expect(screen.getByText("Current view: Compact")).toBeInTheDocument()
    expect(screen.getByText("Preview: Next step only")).toBeInTheDocument()
    expect(screen.queryByText("Where we stopped")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Cancel preview" }))
    flush()
    expect(screen.getByText("Where we stopped")).toBeInTheDocument()

    fireEvent.input(request, { target: { value: "focus next" } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Preview view" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Apply view" }))
    flush()
    expect(screen.getByText("Current view: Next step only")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Undo view change" }))
    flush()
    expect(screen.getByText("Current view: Compact")).toBeInTheDocument()
    expect(screen.getByText("Where we stopped")).toBeInTheDocument()
  })

  it("asks about ambiguous instructions and stores correction separately from source messages", () => {
    render(() => <ContinueDemo />)
    const transcript = screen.getByRole("region", {
      name: "Sample conversation",
    })
    const sourceText = transcript.textContent
    fireEvent.click(screen.getByRole("button", { name: "Adjust recap" }))
    flush()
    fireEvent.input(
      screen.getByRole("textbox", { name: "How would you like to see this?" }),
      {
        target: { value: "Make it shorter and mark the project done" },
      }
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Preview view" }))
    flush()
    expect(
      screen.getByText(
        "Choose compact, details, or the next step only. Nothing has changed."
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Apply view" })
    ).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Correct content" }))
    flush()
    fireEvent.input(
      screen.getByRole("textbox", { name: "What should be corrected?" }),
      {
        target: {
          value: "A second reviewer still needs to check the opening.",
        },
      }
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Add correction" }))
    flush()
    expect(
      screen.getByText("A second reviewer still needs to check the opening.")
    ).toBeInTheDocument()
    expect(
      screen.getByText("Kept separate from the original sources.")
    ).toBeInTheDocument()
    expect(transcript.textContent).toBe(sourceText)

    fireEvent.click(screen.getByRole("button", { name: "Hide recap" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Show recap" }))
    flush()
    expect(
      screen.getByText("A second reviewer still needs to check the opening.")
    ).toBeInTheDocument()
    expect(transcript.textContent).toBe(sourceText)
  })

  it("keeps pending previews separate from undo and discards them when hiding the recap", () => {
    render(() => <ContinueDemo />)
    fireEvent.click(screen.getByRole("button", { name: "More detail" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Apply view" }))
    flush()
    expect(screen.getByText("Current view: Details")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Adjust recap" }))
    flush()
    fireEvent.input(
      screen.getByRole("textbox", { name: "How would you like to see this?" }),
      { target: { value: "focus next" } }
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Preview view" }))
    flush()
    expect(screen.getByText("Preview: Next step only")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Undo view change" })
    ).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Hide recap" }))
    flush()
    expect(
      screen.queryByRole("group", { name: "Review view change" })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Show recap" }))
    flush()
    expect(screen.getByText("Current view: Details")).toBeInTheDocument()
    expect(screen.getByText("The preview export finished.")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Undo view change" }))
    flush()
    expect(screen.getByText("Current view: Compact")).toBeInTheDocument()
    expect(
      screen.queryByText("The preview export finished.")
    ).not.toBeInTheDocument()
  })

  it("separates an explicit approval request from a finished run with no requested review", () => {
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    render(() => <ContinueDemo />)
    fireEvent.click(screen.getByRole("button", { name: "Back from a break" }))
    flush()
    const needs = screen.getByRole("region", { name: "Needs you" })
    const finished = screen.getByRole("region", { name: "Finished" })
    expect(
      within(needs).getByText("Claude Code · sample agent")
    ).toBeInTheDocument()
    expect(
      within(needs).getByText("Awaiting your approval")
    ).toBeInTheDocument()
    expect(
      within(finished).getByText("Codex · sample agent")
    ).toBeInTheDocument()
    expect(within(finished).getByText("Run completed")).toBeInTheDocument()
    expect(
      within(finished).queryByRole("button", { name: "Review request" })
    ).not.toBeInTheDocument()

    fireEvent.click(
      within(needs).getByRole("button", { name: "Review request" })
    )
    fireEvent.click(
      within(finished).getByRole("button", { name: "View result" })
    )
    flush()
    expect(
      within(needs).getByText(
        "The release note is prepared. May I publish it? I will wait for your approval."
      )
    ).toBeInTheDocument()
    expect(
      within(finished).getByText(
        "Export complete: release-preview.html. No further action requested. The release itself has not been published."
      )
    ).toBeInTheDocument()
    fireEvent.click(
      within(needs).getByRole("button", { name: "Draft a reply" })
    )
    flush()
    expect(screen.getByRole("textbox", { name: "Message draft" })).toHaveValue(
      "Regarding the release note publishing request: "
    )
    expect(
      within(needs).getByText("Awaiting your approval")
    ).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })
})
