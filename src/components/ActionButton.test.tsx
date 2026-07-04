/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import ActionButton from "@/components/ActionButton"
import { requestNewChat } from "@/hooks/useHomeScreen"
import { setWorkspacePanel } from "@/hooks/useWorkspaceMode"

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )

  return {
    Plus: Icon,
  }
})

vi.mock("@/hooks/useConversationHistory", () => ({
  useConversationHistory: () => ({
    streamingAssistant: () => null,
  }),
}))

describe("ActionButton", () => {
  beforeEach(() => {
    requestNewChat()
    setWorkspacePanel("chat")
  })

  afterEach(() => {
    cleanup()
  })

  it("stays hidden on desktop panels where the central composer is mounted", () => {
    for (const panel of ["chat", "files", "memories"] as const) {
      cleanup()
      requestNewChat()
      setWorkspacePanel(panel)

      render(() => <ActionButton desktop />)

      expect(screen.queryByRole("button", { name: "Ask Ditto" })).toBeNull()
    }
  })

  it("shows on desktop panels that do not have the central composer", () => {
    setWorkspacePanel("code")

    render(() => <ActionButton desktop />)

    expect(screen.getByRole("button", { name: "Ask Ditto" })).toBeVisible()
  })
})
