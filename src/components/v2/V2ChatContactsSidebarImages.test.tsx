import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { SessionSchema } from "@/api/sessions"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ConnectorMessageSchema } from "@/api/connectors"
import { ConnectorChatImage, ContactImages } from "./V2ChatContactsSidebar"

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  list: vi.fn(),
  setReturnFocusTo: vi.fn(),
  artifactError: false,
  artifactItems: [] as Array<Record<string, string>>,
  setMediaUrl: vi.fn(),
  open: vi.fn(),
}))
vi.mock("@/api/connectors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/connectors")>()),
  fetchConnectorAttachment: mocks.fetch,
  listConnectorMessages: mocks.list,
}))
vi.mock("@/hooks/useImageViewer", () => ({
  useMediaViewer: () => ({
    setMediaUrl: mocks.setMediaUrl,
    setReturnFocusTo: mocks.setReturnFocusTo,
  }),
}))
vi.mock("@/hooks/useModal", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useModal")>()),
  useModal: () => ({ createOpenHandler: () => mocks.open }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "image-test" }) }),
}))
vi.mock("@/hooks/useAgentArtifacts", () => ({
  useAgentArtifactsInfinite: () => ({
    isPending: false,
    isSuccess: !mocks.artifactError,
    isRefetchError: false,
    isError: mocks.artifactError,
    hasNextPage: false,
    data: { pages: [{ items: mocks.artifactItems }] },
  }),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
beforeEach(() => {
  mocks.fetch.mockReset().mockResolvedValue({ ok: new Blob(["image"]) })
  mocks.setMediaUrl.mockReset()
  mocks.open.mockReset()
  mocks.setReturnFocusTo.mockReset()
  mocks.list
    .mockReset()
    .mockResolvedValue({ ok: { messages: [], hasMore: false } })
  mocks.artifactError = false
  mocks.artifactItems = []
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})
const message = ConnectorMessageSchema.parse({
  id: "row-1",
  messageId: "1",
  senderName: "Sender",
  sentAt: "2026-10-08T12:00:00Z",
})

describe("Chat Info image tiles", () => {
  it("keeps a loaded thumbnail when a refetch replaces the attachment object with the same URL", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:stable-tile")
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    const [attachment, setAttachment] = createSignal({
      type: "image" as const,
      name: "Photo",
      url: "/api/photo",
    })
    render(() => (
      <ConnectorChatImage message={message} attachment={attachment()} />
    ))
    await waitFor(() =>
      expect(screen.getByAltText("Photo")).toHaveAttribute(
        "src",
        "blob:stable-tile"
      )
    )
    setAttachment({ ...attachment() })
    await Promise.resolve()
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
    expect(revoke).not.toHaveBeenCalled()
    expect(screen.getByAltText("Photo")).toHaveAttribute(
      "src",
      "blob:stable-tile"
    )
  })

  it("revokes replaced tile URLs while giving the viewer an independently owned URL", async () => {
    vi.spyOn(URL, "createObjectURL")
      .mockReturnValueOnce("blob:old-tile")
      .mockReturnValueOnce("blob:new-tile")
      .mockReturnValueOnce("blob:viewer")
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    const [url, setURL] = createSignal("/api/old")
    const rendered = render(() => (
      <ConnectorChatImage
        message={message}
        attachment={{ type: "image", name: "Photo", url: url() }}
      />
    ))
    await waitFor(() =>
      expect(screen.getByAltText("Photo")).toHaveAttribute(
        "src",
        "blob:old-tile"
      )
    )
    setURL("/api/new")
    await waitFor(() =>
      expect(screen.getByAltText("Photo")).toHaveAttribute(
        "src",
        "blob:new-tile"
      )
    )
    expect(revoke).toHaveBeenCalledWith("blob:old-tile")
    fireEvent.click(
      screen.getByRole("button", { name: "Open image from Sender" })
    )
    expect(mocks.setMediaUrl).toHaveBeenCalledWith("blob:viewer", {
      ownedObjectURL: true,
      filename: "Photo",
    })
    rendered.unmount()
    expect(revoke).toHaveBeenCalledWith("blob:new-tile")
    expect(revoke).not.toHaveBeenCalledWith("blob:viewer")
  })

  it("disables a loading tile and retries an authenticated download failure", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:retry")
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    mocks.fetch.mockResolvedValueOnce({ err: new Error("unavailable") })
    render(() => (
      <ConnectorChatImage
        message={message}
        attachment={{ type: "image", name: "Photo", url: "/api/photo" }}
      />
    ))
    expect(
      screen.getByRole("button", { name: "Open image from Sender" })
    ).toBeDisabled()
    const retry = await screen.findByRole("button", { name: "Retry image" })
    expect(retry).toBeEnabled()
    fireEvent.click(retry)
    flush()
    await waitFor(() =>
      expect(screen.getByAltText("Photo")).toHaveAttribute("src", "blob:retry")
    )
    expect(mocks.fetch).toHaveBeenCalledTimes(2)
    expect(
      screen.getByRole("button", { name: "Open image from Sender" })
    ).toBeEnabled()
  })
  it("releases a fetched blob when the image cannot be decoded", async () => {
    vi.spyOn(URL, "createObjectURL")
      .mockReturnValueOnce("blob:decode-failed")
      .mockReturnValueOnce("blob:retry")
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    render(() => (
      <ConnectorChatImage
        message={message}
        attachment={{ type: "image", name: "Photo", url: "/api/photo" }}
      />
    ))
    const image = await screen.findByAltText("Photo")
    fireEvent.error(image)
    flush()
    expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:decode-failed")
    expect(screen.getByRole("button", { name: "Retry image" })).toBeEnabled()
    fireEvent.click(screen.getByRole("button", { name: "Retry image" }))
    flush()
    await waitFor(() =>
      expect(screen.getByAltText("Photo")).toHaveAttribute("src", "blob:retry")
    )
    expect(mocks.fetch).toHaveBeenCalledTimes(2)
    fireEvent.error(image)
    flush()
    expect(screen.getByAltText("Photo")).toHaveAttribute("src", "blob:retry")
    expect(revoke).toHaveBeenCalledTimes(1)
  })
  it("recreates a failed external image with its exact signed URL on retry", () => {
    const url = "https://images.example/photo?signature=keep%2Fthis&expires=123"
    render(() => (
      <ConnectorChatImage
        message={message}
        attachment={{ type: "image", name: "Signed photo", url }}
      />
    ))
    const original = screen.getByAltText("Signed photo")
    fireEvent.error(original)
    flush()
    expect(screen.queryByAltText("Signed photo")).toBeNull()
    expect(screen.getByLabelText("Image unavailable")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Retry image" }))
    flush()
    const retried = screen.getByAltText("Signed photo")
    expect(retried).not.toBe(original)
    expect(retried).toHaveAttribute("src", url)
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it("captures the durable tile before the modal changes focus", () => {
    render(() => (
      <ConnectorChatImage
        message={message}
        attachment={{
          type: "image",
          name: "Photo",
          url: "https://images.example/photo",
        }}
      />
    ))
    const tile = screen.getByRole("button", { name: "Open image from Sender" })
    let focusAtOpen: HTMLElement | undefined
    mocks.open.mockImplementation(() => {
      focusAtOpen = mocks.setReturnFocusTo.mock.calls.at(-1)?.[0]
    })
    fireEvent.click(tile)
    flush()
    expect(mocks.open).toHaveBeenCalledOnce()
    expect(focusAtOpen).toBe(tile)
  })
})

const session = SessionSchema.parse({
  id: "image-chat",
  type: "external",
  title: "Connected",
  metadata: { provider: "telegram" },
  status: "active",
  createdAt: "2026-10-08T00:00:00Z",
  updatedAt: "2026-10-08T00:00:00Z",
})
function renderImages(withArtifacts = false, selectedSession = session) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rendered = render(() => (
    <QueryClientProvider client={client}>
      <ContactImages
        activeThreadId={selectedSession.id}
        contact={{
          id: "app",
          kind: "app",
          name: "Connected",
          subtitle: "",
          status: "active",
          updatedAt: selectedSession.updatedAt,
          resourceAgentId: withArtifacts ? "ditto-agent" : undefined,
          conversations: [
            {
              id: selectedSession.id,
              title: selectedSession.title,
              status: selectedSession.status,
              updatedAt: selectedSession.updatedAt,
              session: selectedSession,
            },
          ],
        }}
      />
    </QueryClientProvider>
  ))
  return { ...rendered, client }
}

describe("Chat Info combined image states", () => {
  it("does not show connector emptiness beside a Ditto image", async () => {
    mocks.artifactItems = [
      {
        id: "ditto-image",
        path: "images/ditto.png",
        title: "Ditto image",
        artifactType: "image_generation",
        fileType: "png",
        contentType: "image/png",
        previewURL: "https://images.example/ditto.png",
      },
    ]
    const { client } = renderImages(true)
    await screen.findByRole("button", { name: "Open Ditto image" })
    await waitFor(() =>
      expect(
        client.getQueryState([
          "connector-chat-info-images",
          "image-test",
          session.id,
        ])?.status
      ).toBe("success")
    )
    expect(screen.queryByText("No images in this chat yet")).toBeNull()
  })

  it("shows one empty state when both image sources are empty", async () => {
    const { client } = renderImages(true)
    await waitFor(() =>
      expect(
        client.getQueryState([
          "connector-chat-info-images",
          "image-test",
          session.id,
        ])?.status
      ).toBe("success")
    )
    expect(screen.getAllByText("No images in this chat yet")).toHaveLength(1)
    expect(screen.queryByText("No images yet")).toBeNull()
  })

  it("waits for all connector pages before declaring the chat empty", async () => {
    mocks.list.mockResolvedValueOnce({
      ok: { messages: [], hasMore: true, nextCursor: "older" },
    })
    renderImages()
    const older = await screen.findByRole("button", {
      name: "Load older images",
    })
    expect(
      screen.queryByText("No images in this chat yet")
    ).not.toBeInTheDocument()
    fireEvent.click(older)
    flush()
    await screen.findByText("No images in this chat yet")
    expect(mocks.list).toHaveBeenLastCalledWith("image-chat", {
      limit: 50,
      cursor: "older",
    })
  })

  it("keeps loaded images visible without an empty-load error after a later page fails", async () => {
    mocks.list
      .mockResolvedValueOnce({
        ok: {
          messages: [
            {
              ...message,
              attachments: [
                {
                  type: "image",
                  name: "Loaded photo",
                  url: "https://images.example/photo",
                },
              ],
            },
          ],
          hasMore: true,
          nextCursor: "older",
        },
      })
      .mockResolvedValueOnce({ err: new Error("later page failed") })
    renderImages()
    await screen.findByAltText("Loaded photo")
    fireEvent.click(screen.getByRole("button", { name: "Load older images" }))
    flush()
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Load older images" })
      ).toBeEnabled()
    )
    expect(screen.getByAltText("Loaded photo")).toBeInTheDocument()
    expect(
      screen.queryByText("Images could not be loaded")
    ).not.toBeInTheDocument()
  })

  it("keeps loaded images visible without an empty-load error after a refresh fails", async () => {
    mocks.list
      .mockResolvedValueOnce({
        ok: {
          messages: [
            {
              ...message,
              attachments: [
                {
                  type: "image",
                  name: "Cached photo",
                  url: "https://images.example/cached",
                },
              ],
            },
          ],
          hasMore: false,
        },
      })
      .mockResolvedValueOnce({ err: new Error("refresh failed") })
    const { client } = renderImages()
    await screen.findByAltText("Cached photo")
    await client.invalidateQueries()
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2))
    expect(screen.getByAltText("Cached photo")).toBeInTheDocument()
    const retry = await screen.findByRole("button", { name: "Retry images" })
    mocks.list.mockResolvedValueOnce({ ok: { messages: [], hasMore: false } })
    fireEvent.click(retry)
    flush()
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(3))
    expect(
      screen.queryByText("Images could not be loaded")
    ).not.toBeInTheDocument()
  })

  it("deduplicates overlapping image pages by message identity", async () => {
    const entry = {
      ...message,
      attachments: [
        {
          type: "image",
          name: "Overlapping photo",
          url: "https://images.example/overlap",
        },
      ],
    }
    mocks.list
      .mockResolvedValueOnce({
        ok: { messages: [entry], hasMore: true, nextCursor: "older" },
      })
      .mockResolvedValueOnce({
        ok: {
          messages: [
            {
              ...entry,
              attachments: [
                {
                  ...entry.attachments[0],
                  name: "Stale overlapping photo",
                  url: "https://images.example/stale",
                },
                {
                  ...entry.attachments[0],
                  name: "Extra stale photo",
                  url: "https://images.example/stale-extra",
                },
              ],
            },
          ],
          hasMore: false,
        },
      })
    const { client } = renderImages()
    await screen.findByAltText("Overlapping photo")
    fireEvent.click(screen.getByRole("button", { name: "Load older images" }))
    flush()
    await waitFor(() =>
      expect(
        client.getQueryData<{ pages: unknown[] }>([
          "connector-chat-info-images",
          "image-test",
          session.id,
        ])?.pages
      ).toHaveLength(2)
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Load older images" })
      ).toBeNull()
    )
    expect(screen.getAllByAltText("Overlapping photo")).toHaveLength(1)
    expect(screen.queryByAltText("Stale overlapping photo")).toBeNull()
    expect(screen.queryByAltText("Extra stale photo")).toBeNull()
  })

  it("shows a Ditto source failure even when the connector source succeeds empty", async () => {
    mocks.artifactError = true
    renderImages(true)
    await screen.findByText("No images in this chat yet")
    expect(screen.getByText("Images could not be loaded")).toBeInTheDocument()
  })
})

it("does not fetch connector images for a synthetic metadata-null app conversation", async () => {
  renderImages(false, {
    ...session,
    id: "agent-directory-placeholder",
    metadata: null,
  })
  await Promise.resolve()
  expect(mocks.list).not.toHaveBeenCalled()
  expect(screen.getByText("No images yet")).toBeInTheDocument()
})

it("does not fetch connector images when an external app conversation has no provider", async () => {
  renderImages(false, {
    ...session,
    id: "agent-directory-without-provider",
    metadata: {},
  })
  await Promise.resolve()
  expect(mocks.list).not.toHaveBeenCalled()
  expect(screen.getByText("No images yet")).toBeInTheDocument()
})
