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
import { setDittoHandle } from "@/api/handle"
import { PageLinkApproval } from "./PageLinkApproval"

vi.mock("@/api/agentArtifacts", () => ({ fetchAgentArtifactContent: vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "owner" }) }),
}))
vi.mock("@/api/handle", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/handle")>()),
  setDittoHandle: vi.fn(),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const html =
  '<p>Free picnic</p><script>alert(1)</script><a href="https://example.com">Go</a>'

async function setup(revision: string, body = html, handle = "owner_handle") {
  const client = new QueryClient()
  // Exercise the actual scoped profile update without refetching from Firebase.
  vi.spyOn(client, "invalidateQueries").mockResolvedValue(undefined)
  client.setQueryData(["user", "owner"], { handle, username: handle })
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
  it("keeps a rejected handle claim separate from the decision", async () => {
    vi.mocked(setDittoHandle).mockRejectedValueOnce(new Error("Already taken"))
    const { approve, reject } = await setup("5", html, "")
    const input = await screen.findByRole("textbox", { name: "Ditto handle" })
    fireEvent.input(input, { target: { value: "picnic_user" } })
    const claim = screen.getByRole("button", { name: "Claim handle" })
    await waitFor(() => expect(claim.hasAttribute("disabled")).toBe(false))
    fireEvent.click(claim)
    await waitFor(() => expect(setDittoHandle).toHaveBeenCalledOnce())
    await waitFor(() => expect(claim.hasAttribute("disabled")).toBe(false))
    expect(
      screen
        .getByRole("button", { name: "Create link" })
        .hasAttribute("disabled")
    ).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(reject).toHaveBeenCalledOnce()
    expect(approve).not.toHaveBeenCalled()
  })

  it("keeps the page private while the owner claims a missing handle", async () => {
    vi.mocked(setDittoHandle).mockResolvedValueOnce({ handle: "picnic_user" })
    const { approve } = await setup("5", html, "")
    await screen.findByTitle("Page preview")
    const create = () => screen.getByRole("button", { name: "Create link" })
    expect(create().hasAttribute("disabled")).toBe(true)
    const input = await screen.findByRole("textbox", { name: "Ditto handle" })
    fireEvent.input(input, { target: { value: "picnic_user" } })
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "Claim handle" })
          .hasAttribute("disabled")
      ).toBe(false)
    )
    fireEvent.click(screen.getByRole("button", { name: "Claim handle" }))
    await waitFor(() =>
      expect(setDittoHandle).toHaveBeenCalledWith(
        "picnic_user",
        expect.anything()
      )
    )
    await waitFor(() => expect(create().hasAttribute("disabled")).toBe(false))
    expect(approve).not.toHaveBeenCalled()
    fireEvent.click(create())
    expect(approve).toHaveBeenCalledOnce()
  })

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
