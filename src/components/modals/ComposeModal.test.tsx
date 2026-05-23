/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import ComposeModal from "./ComposeModal"

const mocks = vi.hoisted(() => ({
  closeComposeModal: vi.fn(),
  focusMainInput: vi.fn(),
  handleSubmit: vi.fn(),
  isOpen: true,
  isWaitingForResponse: true,
  message: "queued from expanded compose",
  setIsOpen: vi.fn(),
  setMessage: vi.fn((value: string) => {
    mocks.message = value
  }),
}))

vi.mock("@tanstack/solid-hotkeys", () => ({
  createHotkey: vi.fn(),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    PlaneTakeoff: Icon,
    X: Icon,
  }
})

vi.mock("@/components/ui/button", () => ({
  Button: (props: {
    children: JSX.Element
    class?: string
    disabled?: boolean
    form?: string
    onClick?: (event: MouseEvent) => void
    type?: "button" | "submit"
    variant?: string
    size?: string
  }) => (
    <button
      class={props.class}
      disabled={props.disabled}
      form={props.form}
      onClick={props.onClick}
      type={props.type ?? "button"}
    >
      {props.children}
    </button>
  ),
}))

vi.mock("@/components/ui/dialog", () => ({
  Dialog: (props: { children: JSX.Element; open: boolean }) => (
    <>{props.open ? props.children : null}</>
  ),
  DialogClose: (props: {
    children: JSX.Element
    class?: string
    onClick?: (event: MouseEvent) => void
  }) => (
    <button class={props.class} onClick={props.onClick} type="button">
      {props.children}
    </button>
  ),
  DialogContent: (props: { children: JSX.Element; class?: string }) => (
    <div class={props.class}>{props.children}</div>
  ),
  DialogDescription: (props: { children: JSX.Element; class?: string }) => (
    <p class={props.class}>{props.children}</p>
  ),
  DialogHeader: (props: { children: JSX.Element; class?: string }) => (
    <div class={props.class}>{props.children}</div>
  ),
  DialogTitle: (props: { children: JSX.Element; class?: string }) => (
    <h2 class={props.class}>{props.children}</h2>
  ),
}))

vi.mock("@/components/ui/textarea", () => ({
  Textarea: (props: {
    autofocus?: boolean
    class?: string
    onInput?: (event: Event & { currentTarget: HTMLTextAreaElement }) => void
    placeholder?: string
    ref?: (element: HTMLTextAreaElement) => void
    spellcheck?: boolean
    value?: string
  }) => (
    <textarea
      autofocus={props.autofocus}
      class={props.class}
      onInput={props.onInput}
      placeholder={props.placeholder}
      spellcheck={props.spellcheck}
      value={props.value}
    />
  ),
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    closeComposeModal: mocks.closeComposeModal,
    focusMainInput: mocks.focusMainInput,
    handleSubmit: mocks.handleSubmit,
    isOpen: () => mocks.isOpen,
    isWaitingForResponse: () => mocks.isWaitingForResponse,
    message: () => mocks.message,
    setIsOpen: mocks.setIsOpen,
    setMessage: mocks.setMessage,
  }),
}))

vi.mock("@/lib/platform", () => ({
  getPlatformInfo: () => ({
    isMac: true,
    isMobile: false,
  }),
}))

describe("ComposeModal", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.isOpen = true
    mocks.isWaitingForResponse = true
    mocks.message = "queued from expanded compose"
  })

  it("keeps expanded compose send available while another thread is waiting", () => {
    render(() => <ComposeModal />)

    const sendButton = screen.getByRole("button", { name: /send/i })
    expect(sendButton).not.toBeDisabled()

    fireEvent.click(sendButton)

    expect(mocks.handleSubmit).toHaveBeenCalledOnce()
    expect(mocks.closeComposeModal).toHaveBeenCalledOnce()
  })
})
