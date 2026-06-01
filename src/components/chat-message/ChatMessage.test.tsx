import { cleanup, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import ChatMessage from "./ChatMessage"

interface AvatarMockProps {
  children?: JSX.Element
  class?: string
  src?: string
  alt?: string
}

vi.mock("@/components/ui/avatar", () => ({
  Avatar: (props: AvatarMockProps) => (
    <span data-testid="avatar" class={props.class}>
      {props.children}
    </span>
  ),
  AvatarFallback: (props: AvatarMockProps) => <span>{props.children}</span>,
  AvatarImage: (props: AvatarMockProps) => (
    <img src={props.src} alt={props.alt} class={props.class} />
  ),
}))

vi.mock("@/hooks/useFontSize", () => ({
  useFontSize: () => ({ fontSize: () => "medium" }),
}))

vi.mock("@/hooks/useMemoryDeletion", () => ({
  createMemoryDeletion: () => ({ confirmMemoryDeletion: vi.fn() }),
}))

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: "light" },
  triggerHaptic: vi.fn(),
}))

vi.mock("../MarkdownRenderer", () => ({
  default: (props: { children?: unknown }) => <>{props.children}</>,
}))

vi.mock("./MessageActions", () => ({
  default: () => <div data-testid="message-actions" />,
}))

vi.mock("./MessagePartsRenderer", () => ({
  default: () => <div data-testid="message-parts" />,
}))

vi.mock("./TypingIndicator", () => ({
  default: () => <div data-testid="typing-indicator" />,
}))

describe("ChatMessage", () => {
  afterEach(() => cleanup())

  it("uses the provided profile avatar for user messages", () => {
    render(() => (
      <ChatMessage
        content="Hello"
        timestamp={new Date("2026-05-31T12:00:00Z")}
        isUser
        userAvatarSrc="https://example.com/profile.png"
        menuProps={{ id: "message-1" }}
      />
    ))

    expect(screen.getByAltText("User Avatar")).toHaveAttribute(
      "src",
      "https://example.com/profile.png"
    )
  })
})
