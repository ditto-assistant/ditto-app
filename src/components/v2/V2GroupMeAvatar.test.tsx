import { flush } from "solid-js"
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { expect, it, vi } from "vitest"
import { SessionMetadataSchema } from "@/api/sessions"
import { V2GroupMeAvatar } from "./V2GroupMeAvatar"

const mocks = vi.hoisted(() => ({
  source: undefined as (() => string | null) | undefined,
}))
vi.mock("@/hooks/useConnectorAvatar", () => ({
  useConnectorAvatar: () => mocks.source!,
}))

it("keeps the provider photo through session parsing and restores initials if bytes fail", () => {
  const source =
    "/api/v5/users/owner/connectors/groupme/avatar?url=https%3A%2F%2Fi.groupme.com%2Fgroup"
  expect(
    SessionMetadataSchema.parse({ provider: "groupme", avatarUrl: source })
      .avatarUrl
  ).toBe(source)
  const [photo, setPhoto] = createSignal<string | null>("blob:group-photo")
  mocks.source = photo
  const { container } = render(() => (
    <V2GroupMeAvatar source={source} title="Synthetic group" />
  ))
  const image = container.querySelector("img")!
  expect(image.getAttribute("src")).toBe("blob:group-photo")
  fireEvent.error(image)
  flush()
  expect(container.querySelector("img")).toBeNull()
  expect(screen.getByText("S")).toBeTruthy()
  setPhoto("blob:recovered-photo")
  flush()
  expect(container.querySelector("img")?.getAttribute("src")).toBe(
    "blob:recovered-photo"
  )
})
