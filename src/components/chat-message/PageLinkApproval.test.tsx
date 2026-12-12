import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { fetchAgentArtifactContent } from "@/api/agentArtifacts"
import { PageLinkApproval } from "./PageLinkApproval"

vi.mock("@/api/agentArtifacts", () => ({ fetchAgentArtifactContent: vi.fn() }))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const html =
  '<p>Free picnic</p><script>alert(1)</script><a href="https://example.com">Go</a>'

async function setup(revision: string, body = html) {
  const client = new QueryClient()
  const approve = vi.fn()
  const reject = vi.fn()
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(html)
  )
  const digest = Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, "0")
  ).join("")
  vi.mocked(fetchAgentArtifactContent).mockResolvedValueOnce(
    new Response(body, { headers: { "X-Artifact-Revision": revision } })
  )
  render(() => (
    <QueryClientProvider client={client}>
      <PageLinkApproval
        approval={{
          id: "approval-123",
          toolName: "publish_artifact",
          status: "pending",
          surface: "chat",
          arguments: {
            artifact_id: "6b6be767-deed-448c-9092-3105f8d594f4",
            agent_id: "main",
            title: "Invitation",
            revision: 5,
            sha256: digest,
            visibility: "unlisted",
            recipient: "Sam",
            channel: "Google Messages",
            message: "Come join us!",
          },
        }}
        userId="owner"
        state="pending"
        error=""
        onApprove={approve}
        onReject={reject}
        setStatusRef={() => {}}
      />
    </QueryClientProvider>
  ))
  return { approve, reject }
}

describe("PageLinkApproval", () => {
  it("shows the saved page, audience, intended recipient and separate send consent", async () => {
    const { approve } = await setup("5")
    const frame = await screen.findByTitle("Page preview")
    expect(frame.getAttribute("sandbox")).toBe("")
    const preview = frame.getAttribute("srcdoc")
    expect(preview).toContain("Free picnic")
    expect(preview).toContain("default-src 'none'")
    expect(preview).not.toContain("script>")
    expect(preview).not.toContain("https://example.com")
    expect(screen.getByText(/Anyone with the link/)).toBeTruthy()
    expect(screen.getByText("Sam")).toBeTruthy()
    expect(screen.getByText("Google Messages")).toBeTruthy()
    expect(screen.getByText("Come join us!")).toBeTruthy()
    expect(screen.getByText(/Sending needs separate approval/)).toBeTruthy()
    expect(approve).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Create link" }))
    expect(approve).toHaveBeenCalledOnce()
  })
  it.each([
    ["6", html],
    ["5", "<p>Changed</p>"],
  ])(
    "disables publication when version %s differs from the proposal",
    async (revision, body) => {
      const { approve, reject } = await setup(revision, body)
      await waitFor(() =>
        expect(screen.getByText(/verify this version/)).toBeTruthy()
      )
      expect(
        screen
          .getByRole("button", { name: "Create link" })
          .hasAttribute("disabled")
      ).toBe(true)
      expect(screen.queryByTitle("Page preview")).toBeNull()
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
      expect(reject).toHaveBeenCalledOnce()
      expect(approve).not.toHaveBeenCalled()
    }
  )
})
