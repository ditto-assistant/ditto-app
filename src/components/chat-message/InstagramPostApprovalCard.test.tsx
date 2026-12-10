/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import { parseInstagramPostProposal } from "@/lib/instagramLocalClient"
import { InstagramPostApprovalCard } from "./InstagramPostApprovalCard"

const proposal = parseInstagramPostProposal({
  ok: true,
  kind: "instagram_post_proposal",
  status: "awaiting_confirmation",
  executionTarget: "device_local",
  neverAutoPost: true,
  requiresExplicitApproval: true,
  message: "Ready",
  spec: {
    proposalId: "ig-1",
    toolName: "instagram_create_post",
    action: "create_post",
    caption: "Ship the carousel",
  },
})

describe("InstagramPostApprovalCard", () => {
  it("does not publish until photos from this computer are chosen", async () => {
    const execute = vi.fn(async () => ({
      ok: true as const,
      value: {
        receipt: {
          ok: true,
          code: "posted",
          permalink: "https://www.instagram.com/p/Abc/",
        },
      },
    }))
    vi.stubGlobal("dittoDesktop", { instagramLocal: { execute } })
    Object.assign(window, { dittoDesktop: { instagramLocal: { execute } } })
    if (!proposal) throw new Error("proposal")
    render(() => <InstagramPostApprovalCard proposal={proposal} />)
    expect(
      (screen.getByLabelText("Instagram caption") as HTMLTextAreaElement).value
    ).toBe("Ship the carousel")
    fireEvent.click(screen.getByTestId("instagram-publish"))
    expect(execute).not.toHaveBeenCalled()
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(/Choose the photos/)
    })
  })

  it("rejects secret fields in a cloud proposal", () => {
    expect(
      parseInstagramPostProposal({
        kind: "instagram_post_proposal",
        status: "awaiting_confirmation",
        spec: {
          proposalId: "ig-2",
          toolName: "instagram_create_post",
          action: "create_post",
          caption: "ok",
          cookie: "nope",
        },
      })
    ).toBeNull()
  })
})
