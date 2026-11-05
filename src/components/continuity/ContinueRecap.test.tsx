import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ContinuityRecap, ContinuityView } from "@/lib/continuity"
import { createContinuityFixture } from "@/simulator/continuityFixtures"
import { ContinueRecap } from "./ContinueRecap"

afterEach(cleanup)

function renderRecap() {
  const fixture = createContinuityFixture({
    userId: "demo-user",
    kgId: "",
    threadId: "demo-chat",
  })
  const [recap, setRecap] = createSignal<ContinuityRecap>(fixture)
  const [view, setView] = createSignal<ContinuityView>("compact")
  const [dismissed, setDismissed] = createSignal(false)
  const [correction, setCorrection] = createSignal<{
    text: string
    recordedAt: string
  }>()
  const prepare = vi.fn()
  const viewRequest = vi.fn()
  const correct = vi.fn((text: string) =>
    setCorrection({ text, recordedAt: "2026-11-04T20:20:00.000Z" })
  )
  const result = render(() => (
    <>
      <ContinueRecap
        recap={recap()}
        view={view()}
        dismissed={dismissed()}
        onViewChange={setView}
        onDismiss={() => setDismissed(true)}
        onReopen={() => setDismissed(false)}
        onPrepareNextStep={prepare}
        onViewRequest={viewRequest}
        onCorrection={correct}
        correction={correction()}
        demo
      />
      <textarea aria-label="Chat message" />
    </>
  ))
  return {
    ...result,
    fixture,
    setRecap,
    setView,
    prepare,
    viewRequest,
    correct,
  }
}

describe("ContinueRecap", () => {
  it("distinguishes a suggested next step, incomplete coverage and source timestamps", () => {
    const { fixture } = renderRecap()
    expect(screen.getByText(fixture.stoppingPoint.text)).toBeInTheDocument()
    expect(screen.getByText(/^· Suggested$/)).toBeInTheDocument()
    expect(screen.getByText(fixture.nextStep!.uncertainty!)).toBeInTheDocument()
    expect(screen.getByText(/Some context may be missing/)).toBeInTheDocument()
    expect(screen.queryByText(fixture.changed[0].text)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "More detail" }))
    flush()
    expect(screen.getByText(fixture.changed[0].text)).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Sources (3)" }))
    flush()
    expect(screen.getByText(fixture.sources[2].excerpt)).toBeInTheDocument()
    expect(screen.getByText(/Recap created/)).toBeInTheDocument()
    expect(
      document.querySelector(`time[datetime='${fixture.sourceCutoffAt}']`)
    ).not.toBeNull()
    expect(
      document.querySelector(`time[datetime='${fixture.generatedAt}']`)
    ).not.toBeNull()
    expect(screen.getByText(/Supports: Purpose/)).toBeInTheDocument()
  })

  it("prepares a draft only after an explicit action", () => {
    const { prepare, fixture } = renderRecap()
    fireEvent.click(screen.getByRole("button", { name: "More detail" }))
    fireEvent.click(screen.getByRole("button", { name: "Sources (3)" }))
    flush()
    expect(prepare).not.toHaveBeenCalled()
    fireEvent.click(
      screen.getByRole("button", { name: "Prepare next message" })
    )
    expect(prepare).toHaveBeenCalledExactlyOnceWith(fixture.nextStep!.text)
  })

  it("dismisses and reopens with keyboard focus on the surviving control", async () => {
    const { fixture } = renderRecap()
    const hide = screen.getByRole("button", { name: "Hide recap" })
    hide.focus()
    fireEvent.click(hide)
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Show recap" })).toHaveFocus()
    )
    expect(
      screen.queryByText(fixture.stoppingPoint.text)
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Show recap" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "More detail" })).toHaveFocus()
    )
    expect(screen.getByText(fixture.stoppingPoint.text)).toBeInTheDocument()
  })

  it("keeps view requests separate from a demo-local correction and its sources", () => {
    const { viewRequest, correct, fixture } = renderRecap()
    fireEvent.click(screen.getByRole("button", { name: "Adjust recap" }))
    flush()
    fireEvent.input(
      screen.getByRole("textbox", { name: "How would you like to see this?" }),
      { target: { value: "show only the next step" } }
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Preview view" }))
    expect(viewRequest).toHaveBeenCalledExactlyOnceWith(
      "show only the next step"
    )
    expect(correct).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Correct content" }))
    flush()
    expect(
      screen.getByText(
        "Adds a correction to this demo only. Original messages are not changed."
      )
    ).toBeInTheDocument()
    fireEvent.input(
      screen.getByRole("textbox", { name: "What should be corrected?" }),
      { target: { value: "We still need a second review." } }
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Add correction" }))
    flush()
    expect(correct).toHaveBeenCalledExactlyOnceWith(
      "We still need a second review."
    )
    expect(
      screen.getByText("We still need a second review.")
    ).toBeInTheDocument()
    expect(screen.getByText(/^· This demo only$/)).toBeInTheDocument()
    expect(screen.getByText(fixture.stoppingPoint.text)).toBeInTheDocument()
  })

  it("keeps the composer node and focus through a recap revision", () => {
    const { fixture, setRecap } = renderRecap()
    const composer = screen.getByRole("textbox", {
      name: "Chat message",
    }) as HTMLTextAreaElement
    composer.value = "My unfinished message"
    composer.focus()
    composer.setSelectionRange(3, 3)
    setRecap({
      ...fixture,
      revision: 2,
      stoppingPoint: {
        ...fixture.stoppingPoint,
        text: "A second review is ready.",
      },
    })
    flush()
    expect(screen.getByText("A second review is ready.")).toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Chat message" })).toBe(composer)
    expect(composer).toHaveFocus()
    expect(composer.value).toBe("My unfinished message")
    expect(composer.selectionStart).toBe(3)
  })

  it("drops open inspection and correction drafts on a scope change", () => {
    const { fixture, setRecap } = renderRecap()
    fireEvent.click(screen.getByRole("button", { name: "Sources (3)" }))
    fireEvent.click(screen.getByRole("button", { name: "Adjust recap" }))
    flush()
    fireEvent.input(
      screen.getByRole("textbox", { name: "How would you like to see this?" }),
      { target: { value: "Unsubmitted note" } }
    )
    flush()
    setRecap({
      ...fixture,
      scope: { ...fixture.scope, kgId: "another-workspace" },
    })
    flush()
    expect(
      screen.queryByText(fixture.sources[0].excerpt)
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("textbox", { name: "How would you like to see this?" })
    ).not.toBeInTheDocument()
    setRecap(fixture)
    flush()
    expect(
      screen.queryByRole("textbox", { name: "How would you like to see this?" })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Adjust recap" }))
    flush()
    expect(
      screen.getByRole("textbox", { name: "How would you like to see this?" })
    ).toHaveValue("")
  })

  it("does not invent a next step or offer to prepare one when none is recorded", () => {
    const { fixture, setRecap, setView } = renderRecap()
    setRecap({ ...fixture, nextStep: null })
    setView("next")
    flush()
    expect(screen.getByText("No next step is recorded.")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Prepare next message" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(fixture.stoppingPoint.text)
    ).not.toBeInTheDocument()
  })
})
