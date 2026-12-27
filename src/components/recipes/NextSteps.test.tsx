/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const compose = vi.hoisted(() => ({
  message: vi.fn(() => ""),
  isWaitingForResponse: vi.fn(() => false),
  setMessage: vi.fn(),
  handleSubmit: vi.fn(async () => ({ status: "started" })),
  editingMessage: vi.fn(() => null),
  replyingTo: vi.fn(() => null),
  documents: vi.fn((): File[] => []),
  images: vi.fn(() => []),
  audios: vi.fn(() => []),
  isValidatingDocuments: vi.fn(() => false),
  focusMainInput: vi.fn(),
}))
const home = vi.hoisted(() => ({ requestMainAgent: vi.fn() }))
vi.mock("@/contexts/ComposeContext", () => ({
  useOptionalComposeContext: () => compose,
}))
vi.mock("@/hooks/useHomeScreen", () => home)

import {
  registerSurfaceLeaveGuard,
  runAfterSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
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
    compose.setMessage.mockReset()
    compose.handleSubmit.mockResolvedValue({ status: "started" })
  })

  it("shows what, why, and sends the request from the chat", async () => {
    render(() => <NextStepsList steps={steps} inChat />)
    expect(screen.getByText("Email Sam the deck")).toBeTruthy()
    expect(screen.getByText(/promised it on the 18th/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: /Do it/ }))
    expect(compose.setMessage).toHaveBeenCalledWith(steps[0].prompt)
    expect(compose.handleSubmit).toHaveBeenCalled()
    flush()
    expect(await screen.findByText("Asked")).toBeTruthy()
  })

  it("sends a suggested action when the chat contains only whitespace", () => {
    compose.message.mockReturnValue("  \t\n")
    render(() => <NextStepsList steps={steps} inChat />)
    fireEvent.click(screen.getByRole("button", { name: /Do it/ }))
    expect(compose.setMessage).toHaveBeenCalledWith(steps[0].prompt)
    expect(compose.handleSubmit).toHaveBeenCalledTimes(1)
  })

  it("publishes the deferred composer message before submitting", () => {
    const [message, setMessage] = createSignal("")
    compose.message.mockImplementation(message)
    compose.setMessage.mockImplementation(setMessage)
    compose.handleSubmit.mockImplementation(async () => {
      expect(message()).toBe(steps[0].prompt)
      return { status: "started" }
    })
    render(() => <NextStepsList steps={steps} inChat />)
    fireEvent.click(screen.getByRole("button", { name: /Do it/ }))
    expect(compose.handleSubmit).toHaveBeenCalledTimes(1)
    expect(message()).toBe(steps[0].prompt)
    compose.setMessage.mockReset()
    compose.handleSubmit.mockReset()
  })

  it.each([true, false])(
    "preserves the destination draft and keeps the action available (inChat=%s)",
    (inChat) => {
      const draft = "half-written thought"
      const [message, setMessage] = createSignal(inChat ? draft : "")
      if (!inChat)
        home.requestMainAgent.mockImplementationOnce(() => {
          setMessage(draft)
        })
      compose.message.mockImplementation(message)
      compose.setMessage.mockImplementation(setMessage)
      render(() => <NextStepsList steps={steps} inChat={inChat} />)
      fireEvent.click(screen.getByRole("button", { name: /Do it/ }))
      flush()
      expect(message()).toBe(draft)
      expect(compose.setMessage).not.toHaveBeenCalled()
      expect(compose.handleSubmit).not.toHaveBeenCalled()
      expect(compose.focusMainInput).toHaveBeenCalled()
      expect(screen.getByRole("button", { name: /Do it/ })).toBeTruthy()
    }
  )

  it.each([true, false])(
    "waits for the leave guard before touching the destination draft (approved=%s)",
    async (approved) => {
      const [message, setMessage] = createSignal("")
      compose.message.mockImplementation(message)
      compose.setMessage.mockImplementation(setMessage)
      const leave = Promise.resolve(approved)
      const unregister = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: () => leave,
      })
      home.requestMainAgent.mockImplementation(() => {
        runAfterSurfaceLeave(() => setMessage("existing chat draft"))
      })
      try {
        render(() => <NextStepsList steps={steps} inChat={false} />)
        fireEvent.click(screen.getByRole("button", { name: /Do it/ }))
        expect(compose.setMessage).not.toHaveBeenCalled()
        expect(compose.focusMainInput).not.toHaveBeenCalled()
        await leave
        flush()
        expect(message()).toBe(approved ? "existing chat draft" : "")
        expect(compose.setMessage).not.toHaveBeenCalled()
        expect(compose.focusMainInput).toHaveBeenCalledTimes(approved ? 1 : 0)
        expect(compose.handleSubmit).not.toHaveBeenCalled()
      } finally {
        unregister()
        home.requestMainAgent.mockReset()
      }
    }
  )

  it("does not send a pending attachment with a suggestion", () => {
    compose.documents.mockReturnValueOnce([new File(["draft"], "notes.txt")])
    render(() => <NextStepsList steps={steps} inChat />)
    fireEvent.click(screen.getByRole("button", { name: /Do it/ }))
    expect(compose.handleSubmit).not.toHaveBeenCalled()
    expect(compose.setMessage).not.toHaveBeenCalled()
    expect(compose.focusMainInput).toHaveBeenCalled()
  })

  it("keeps the action available after a refused submission", async () => {
    compose.handleSubmit.mockResolvedValueOnce({ status: "blocked" })
    render(() => <NextStepsList steps={steps} inChat />)
    fireEvent.click(screen.getByRole("button", { name: /Do it/ }))
    await waitFor(() => {
      flush()
      expect(
        screen.getByRole("button", { name: /Do it/ }).hasAttribute("disabled")
      ).toBe(false)
    })
    expect(compose.handleSubmit).toHaveBeenCalledTimes(1)
    expect(screen.queryByText("Asked")).toBeNull()
    expect(screen.getByRole("button", { name: /Do it/ })).toBeTruthy()
  })

  it("leaves a suggestion unsent during a reply", () => {
    compose.isWaitingForResponse.mockReturnValueOnce(true)
    render(() => <NextStepsList steps={steps} inChat />)
    fireEvent.click(screen.getByRole("button", { name: /Do it/ }))
    flush()
    expect(compose.setMessage).toHaveBeenCalledWith(steps[0].prompt)
    expect(compose.handleSubmit).not.toHaveBeenCalled()
    expect(screen.queryByText("Asked")).toBeNull()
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
