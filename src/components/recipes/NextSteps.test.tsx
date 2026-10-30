/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const compose = vi.hoisted(() => ({
  message: vi.fn(() => ""),
  isWaitingForResponse: vi.fn(() => false),
  setMessage: vi.fn(),
  handleSubmit: vi.fn(async () => ({})),
  focusMainInput: vi.fn(),
}))
const home = vi.hoisted(() => ({ requestMainAgent: vi.fn() }))
vi.mock("@/contexts/ComposeContext", () => ({
  useOptionalComposeContext: () => compose,
}))
vi.mock("@/hooks/useHomeScreen", () => home)

import { NextStepsList } from "./NextSteps"

const steps = [
  {
    title: "Email Sam the deck",
    reason: "You promised it on the 18th; it's still open.",
    prompt: "Draft an email to Sam with the Q3 deck",
  },
]

describe("NextStepsList", () => {
  beforeEach(() => {
    for (const f of Object.values(compose)) f.mockClear()
    home.requestMainAgent.mockClear()
    compose.message.mockReturnValue("")
  })

  it("shows what, why, and sends the request from the chat", () => {
    render(() => <NextStepsList steps={steps} inChat />)
    expect(screen.getByText("Email Sam the deck")).toBeTruthy()
    expect(screen.getByText(/promised it on the 18th/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: /Do it/ }))
    expect(compose.setMessage).toHaveBeenCalledWith(steps[0].prompt)
    expect(compose.handleSubmit).toHaveBeenCalled()
    flush()
    expect(screen.getByText("Asked")).toBeTruthy()
  })

  it("publishes the deferred composer message before submitting", () => {
    const [message, setMessage] = createSignal("")
    compose.message.mockImplementation(message)
    compose.setMessage.mockImplementation(setMessage)
    compose.handleSubmit.mockImplementation(async () => {
      expect(message()).toBe(steps[0].prompt)
      return {}
    })
    render(() => <NextStepsList steps={steps} inChat />)
    fireEvent.click(screen.getByRole("button", { name: /Do it/ }))
    expect(compose.handleSubmit).toHaveBeenCalledTimes(1)
    expect(message()).toBe(steps[0].prompt)
    compose.setMessage.mockReset()
    compose.handleSubmit.mockReset()
  })

  it("never overwrites a draft: it fills the composer instead of sending", () => {
    compose.message.mockReturnValue("half-written thought")
    render(() => <NextStepsList steps={steps} inChat />)
    fireEvent.click(screen.getByRole("button", { name: /Do it/ }))
    expect(compose.handleSubmit).not.toHaveBeenCalled()
    expect(compose.focusMainInput).toHaveBeenCalled()
  })

  it("opens chat with the request filled in from the run page", () => {
    render(() => <NextStepsList steps={steps} inChat={false} />)
    fireEvent.click(screen.getByRole("button", { name: /Do it/ }))
    expect(home.requestMainAgent).toHaveBeenCalled()
    expect(compose.setMessage).toHaveBeenCalledWith(steps[0].prompt)
    expect(compose.handleSubmit).not.toHaveBeenCalled()
  })

  it("renders nothing without suggestions", () => {
    const { container } = render(() => <NextStepsList steps={[]} inChat />)
    expect(container.textContent).toBe("")
  })
})
