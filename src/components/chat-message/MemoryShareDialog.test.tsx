/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"

import { afterEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifactShareState } from "@/api/artifactShares"
import MemoryShareDialog from "./MemoryShareDialog"
import type { JSX } from "@solidjs/web"

const mocks = vi.hoisted(() => ({
  ensureConversationMemoryShare: vi.fn(),
  copyTextToClipboard: vi.fn(async () => true),
}))

vi.mock("@/api/memoryShares", () => ({
  ensureConversationMemoryShare: mocks.ensureConversationMemoryShare,
}))

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: mocks.copyTextToClipboard,
}))

vi.mock("@/components/artifacts/ShareVisibilityControl", () => ({
  default: (props: { visibility?: string }) => (
    <div data-testid="visibility">{props.visibility}</div>
  ),
}))

// Kobalte's dialog portals into #modal-root and locks the app root; plain
// wrappers keep the test on the dialog's copy and behaviour.
vi.mock("@/components/ui/dialog", () => {
  const Wrap = (props: { children?: JSX.Element }) => (
    <div>{props.children}</div>
  )
  return {
    Dialog: (props: { open: boolean; children?: JSX.Element }) =>
      props.open ? <div role="dialog">{props.children}</div> : null,
    DialogContent: Wrap,
    DialogHeader: Wrap,
    DialogFooter: Wrap,
    DialogTitle: (props: { children?: JSX.Element }) => (
      <h2>{props.children}</h2>
    ),
    DialogDescription: (props: { children?: JSX.Element }) => (
      <p>{props.children}</p>
    ),
  }
})

const LINK = "https://share.heyditto.ai/s/Ab3xYz9K2m"

const shareState = (visibility: string): AgentArtifactShareState =>
  ({
    agentId: "main",
    artifactId: "artifact-1",
    shareId: "Ab3xYz9K2m",
    publicUrl: LINK,
    published: true,
    visibility,
    title: "Garden plan",
  }) as AgentArtifactShareState

const renderDialog = () =>
  render(() => <MemoryShareDialog open pairID="pair-1" onClose={() => {}} />)

const restrictedCopy = "Only you and people you give access can open it."
const saysRestricted = () =>
  (screen.getByRole("dialog").textContent ?? "").includes(restrictedCopy)

describe("MemoryShareDialog", () => {
  afterEach(() => {
    mocks.ensureConversationMemoryShare.mockReset()
    mocks.copyTextToClipboard.mockClear()
    Reflect.deleteProperty(navigator, "share")
  })

  it("says the link is restricted only while it is", async () => {
    mocks.ensureConversationMemoryShare.mockResolvedValueOnce(
      shareState("shared")
    )
    const restricted = renderDialog()
    expect(await screen.findByText(LINK)).toBeTruthy()
    expect(saysRestricted()).toBe(true)
    restricted.unmount()

    mocks.ensureConversationMemoryShare.mockResolvedValueOnce(
      shareState("public")
    )
    renderDialog()
    expect(await screen.findByText(LINK)).toBeTruthy()
    expect(saysRestricted()).toBe(false)
  })

  it("hands the link to the share sheet, and a dismissed sheet copies nothing", async () => {
    const share = vi.fn(async () => {})
    Object.defineProperty(navigator, "share", {
      value: share,
      configurable: true,
    })
    mocks.ensureConversationMemoryShare.mockResolvedValue(shareState("shared"))
    renderDialog()
    await screen.findByText(LINK)

    await fireEvent.click(screen.getByRole("button", { name: "Share…" }))
    expect(share).toHaveBeenCalledWith({ title: "Garden plan", url: LINK })

    share.mockRejectedValueOnce(new DOMException("dismissed", "AbortError"))
    await fireEvent.click(screen.getByRole("button", { name: "Share…" }))
    await Promise.resolve()
    expect(mocks.copyTextToClipboard).not.toHaveBeenCalled()
  })
})
