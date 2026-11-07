import { cleanup, render, screen } from "@solidjs/testing-library"
import { For } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"

import { WhatsAppConversationAvatar } from "./WhatsAppConversationAvatar"

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  missing: new Error("No avatar"),
}))

vi.mock("@/api/connectors", () => ({
  fetchConnectorAvatar: mocks.fetch,
  ErrorConnectorAvatarMissing: mocks.missing,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "wa-avatar-user" }) }),
}))

afterEach(() => {
  cleanup()
  mocks.fetch.mockReset()
  vi.useRealTimers()
})

describe("WhatsAppConversationAvatar", () => {
  it("requests a missing group photo once however often it renders", async () => {
    vi.useFakeTimers()
    mocks.fetch.mockResolvedValue({ err: mocks.missing })
    const rows = () => (
      <>
        <For each={Array.from({ length: 8 })}>
          {() => (
            <WhatsAppConversationAvatar
              threadId="120363000000000000@g.us"
              threadKind="group"
              enabled
            />
          )}
        </For>
      </>
    )
    for (let i = 0; i < 6; i++) {
      const view = render(rows)
      await vi.advanceTimersByTimeAsync(2 * 60 * 60_000)
      expect(screen.queryAllByRole("img")).toHaveLength(0)
      view.unmount()
    }
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
    expect(mocks.fetch.mock.calls[0][0]).toBe(
      "/api/v5/users/wa-avatar-user/connectors/whatsapp/avatars/120363000000000000%40g.us"
    )
  })

  it("shares one request for a photo across rows", async () => {
    mocks.fetch.mockResolvedValue({ ok: new Blob(["photo"]) })
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:wa-photo")
    const { container } = render(() => (
      <>
        <For each={Array.from({ length: 5 })}>
          {() => (
            <WhatsAppConversationAvatar
              threadId="15550000000@s.whatsapp.net"
              threadKind="dm"
              enabled
            />
          )}
        </For>
      </>
    ))
    await vi.waitFor(() =>
      expect(
        container.querySelectorAll('img[src="blob:wa-photo"]')
      ).toHaveLength(5)
    )
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
  })
})
