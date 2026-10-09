import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ConnectorMessageSchema } from "@/api/connectors"
import { ConnectorChatImage } from "./V2ChatContactsSidebar"

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  setMediaUrl: vi.fn(),
  open: vi.fn(),
}))
vi.mock("@/api/connectors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/connectors")>()),
  fetchConnectorAttachment: mocks.fetch,
}))
vi.mock("@/hooks/useImageViewer", () => ({
  useMediaViewer: () => ({ setMediaUrl: mocks.setMediaUrl }),
}))
vi.mock("@/hooks/useModal", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useModal")>()),
  useModal: () => ({ createOpenHandler: () => mocks.open }),
}))
beforeEach(() => {
  mocks.fetch.mockReset().mockResolvedValue({ ok: new Blob(["image"]) })
  mocks.setMediaUrl.mockReset()
  mocks.open.mockReset()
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
    await waitFor(() =>
      expect(screen.getByAltText("Photo")).toHaveAttribute("src", "blob:retry")
    )
    expect(mocks.fetch).toHaveBeenCalledTimes(2)
    expect(
      screen.getByRole("button", { name: "Open image from Sender" })
    ).toBeEnabled()
  })
})
