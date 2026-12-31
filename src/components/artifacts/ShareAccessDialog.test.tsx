import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ShareAccessGrant } from "@/api/shareAccess"

const api = vi.hoisted(() => ({
  grants: [] as ShareAccessGrant[],
  grant: vi.fn(),
}))

vi.mock("@/api/shareAccess", () => ({
  listShareAccess: vi.fn(async () => [...api.grants]),
  grantShareAccess: (...args: unknown[]) => api.grant(...args),
  revokeShareAccess: vi.fn(async () => {}),
}))

const clipboard = vi.hoisted(() => ({ copy: vi.fn(async () => true) }))
vi.mock("@/lib/clipboard", () => ({ copyTextToClipboard: clipboard.copy }))

const notifyError = vi.hoisted(() => vi.fn())
vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  notifyError,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "me" }),
    accountScopedStateVersion: () => 1,
  }),
}))

// A friend added by email who never claimed a username (FB-153).
vi.mock("@/hooks/useFriends", () => ({
  useFriends: () => ({
    data: [
      {
        id: 1,
        status: "accepted",
        direction: "outgoing",
        requester: { uid: "me", username: "me", firstName: "", lastName: "" },
        friend: {
          uid: "friend-uid",
          username: "",
          firstName: "Robin",
          lastName: "",
        },
      },
    ],
    isSuccess: true,
    isRefetchError: false,
    isLoading: false,
    isPending: false,
  }),
}))

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({
    data: { knowledgeGraphs: [] },
    isSuccess: true,
    isRefetchError: false,
    isLoading: false,
    isPending: false,
  }),
}))

import ShareVisibilityControl from "./ShareVisibilityControl"

beforeEach(() => {
  api.grants = []
  api.grant.mockReset()
  notifyError.mockReset()
})
afterEach(() => cleanup())

function press(element: HTMLElement) {
  fireEvent.pointerMove(element, { pointerType: "mouse" })
  flush()
  fireEvent.pointerDown(element, { button: 0, pointerType: "mouse" })
  flush()
  fireEvent.pointerUp(element, { button: 0, pointerType: "mouse" })
  flush()
  fireEvent.click(element)
  flush()
}

async function openShareAccessDialog() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <ShareVisibilityControl
        canPublish
        busy={false}
        published
        visibility="friends"
        publicUrl="https://example.com/s/share-1"
        shareId="share-1"
        onPublish={async () => ({ shareId: "share-1" }) as never}
        onUnpublish={() => {}}
        onCopyLink={() => {}}
      />
    </QueryClientProvider>
  ))
  press(screen.getByRole("button", { name: /Sharing/ }))
  press(await screen.findByRole("menuitem", { name: /Specific friends/ }))
  const [box] = await screen.findAllByRole("checkbox")
  return box as HTMLInputElement
}

describe("ShareAccessDialog friend checkboxes (FB-153)", () => {
  it("grants a friend with no username by uid and checks the box", async () => {
    api.grant.mockImplementation(async (shareId: string) => {
      const grant = {
        id: "7",
        share_id: shareId,
        granted_to_user_id: "friend-uid",
        permission: "view",
        created_at: "",
      }
      api.grants.push(grant)
      return grant
    })
    const box = await openShareAccessDialog()
    expect(box.disabled).toBe(false)

    fireEvent.click(box)
    flush()

    await waitFor(() =>
      expect(api.grant).toHaveBeenCalledWith("share-1", {
        username: undefined,
        userId: "friend-uid",
        groupId: undefined,
      })
    )
    await waitFor(() => expect(box.checked).toBe(true))
  })

  it("leaves the box empty and says why when the grant fails", async () => {
    api.grant.mockRejectedValue(new Error("boom"))
    const box = await openShareAccessDialog()

    fireEvent.click(box)
    flush()

    // In the window: notifications wait until it has closed (DITTO-5049).
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't share with them"
    )
    expect(notifyError).not.toHaveBeenCalled()
    expect(box.checked).toBe(false)
  })

  it("says on the button that the link was copied, or why not", async () => {
    await openShareAccessDialog()
    const button = screen.getByRole("button", { name: "Copy" })
    fireEvent.click(button)
    await waitFor(() => expect(button).toHaveTextContent("Copied"))
    expect(clipboard.copy).toHaveBeenCalledWith("https://example.com/s/share-1")

    clipboard.copy.mockResolvedValueOnce(false)
    fireEvent.click(button)
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Failed to copy link"
    )
    expect(button).toHaveTextContent("Copy")
  })
})
