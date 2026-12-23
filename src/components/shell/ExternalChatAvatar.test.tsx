import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"

import {
  ExternalChatAvatar,
  externalChatAvatarSource,
  hasExternalChatIdentity,
} from "./ExternalChatAvatar"

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  missing: new Error("No avatar"),
}))

vi.mock("@/api/connectors", () => ({
  fetchConnectorAvatar: mocks.fetch,
  ErrorConnectorAvatarMissing: mocks.missing,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "ext-avatar-user" }) }),
}))

afterEach(() => {
  cleanup()
  mocks.fetch.mockReset()
  vi.restoreAllMocks()
})

const photoPath = (
  source: ReturnType<typeof externalChatAvatarSource>
): string | undefined =>
  typeof source.photo === "function" ? source.photo("uid-1") : source.photo

describe("externalChatAvatarSource", () => {
  it("uses the Telegram peer photo route for a DM and for a group", () => {
    const dm = externalChatAvatarSource({
      metadata: { provider: "Telegram", threadId: "user:42" },
    })
    expect(dm.provider).toBe("telegram")
    expect(dm.logoKey).toBe("telegram")
    expect(photoPath(dm)).toBe(
      "/api/v5/users/uid-1/connectors/telegram/avatars/user:42?cache=avatar-v2"
    )
    const group = externalChatAvatarSource({
      metadata: { provider: "telegram", threadId: "chat:-100" },
    })
    expect(photoPath(group)).toBe(
      "/api/v5/users/uid-1/connectors/telegram/avatars/chat:-100?cache=avatar-v2"
    )
  })

  it("uses the WhatsApp peer route and a stored GroupMe photo", () => {
    expect(
      photoPath(
        externalChatAvatarSource({
          metadata: { provider: "whatsapp", threadId: "1203@g.us" },
        })
      )
    ).toBe("/api/v5/users/uid-1/connectors/whatsapp/avatars/1203%40g.us")
    // Same hour-long revalidation as WhatsAppConversationAvatar, so search
    // never shortens the shared cache entry's refresh interval.
    expect(
      externalChatAvatarSource({
        metadata: { provider: "whatsapp", threadId: "1203@g.us" },
      }).revalidateMs
    ).toBe(60 * 60_000)
    expect(
      externalChatAvatarSource({
        metadata: { provider: "telegram", threadId: "user:1" },
      }).revalidateMs
    ).toBeUndefined()
    expect(
      photoPath(
        externalChatAvatarSource({
          metadata: {
            provider: "groupme",
            avatarUrl: "/api/v5/connectors/groupme/avatar/abc",
          },
        })
      )
    ).toBe("/api/v5/connectors/groupme/avatar/abc")
  })

  it("falls back to the app icon when there is no photo source", () => {
    const discord = externalChatAvatarSource({
      metadata: { provider: "discord", threadId: "channel-without-route" },
    })
    expect(discord.photo).toBeUndefined()
    expect(discord.logoKey).toBe("discord")
    expect(hasExternalChatIdentity(discord)).toBe(true)
  })

  it("takes the provider from the agent when the session omits it", () => {
    const source = externalChatAvatarSource(
      { metadata: null },
      { metadata: { provider: "GroupMe", logoKey: "groupme" } }
    )
    expect(source.provider).toBe("groupme")
    expect(source.logoKey).toBe("groupme")
  })

  it("keeps the bot chip for MCP sources and unbranded connectors", () => {
    expect(
      hasExternalChatIdentity(
        externalChatAvatarSource(
          { metadata: { source: "claude.ai" } },
          { metadata: { provider: "ditto" } }
        )
      )
    ).toBe(false)
    expect(
      hasExternalChatIdentity(
        externalChatAvatarSource({ metadata: { provider: "newchatapp" } })
      )
    ).toBe(false)
  })

  it("has no identity for an external row with no provider", () => {
    expect(
      hasExternalChatIdentity(externalChatAvatarSource({ metadata: null }))
    ).toBe(false)
  })
})

describe("ExternalChatAvatar", () => {
  it("shows the photo with the app badge when the photo loads", async () => {
    mocks.fetch.mockResolvedValue({ ok: new Blob(["photo"]) })
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tg-photo")
    const { container } = render(() => (
      <ExternalChatAvatar
        source={externalChatAvatarSource({
          metadata: { provider: "telegram", threadId: "user:7" },
        })}
        size={28}
      />
    ))
    await vi.waitFor(() =>
      expect(container.querySelector('img[src="blob:tg-photo"]')).not.toBeNull()
    )
    const root = container.querySelector(
      '[data-testid="external-chat-avatar"]'
    )!
    expect(root.getAttribute("data-avatar")).toBe("photo")
    expect(root.getAttribute("data-provider")).toBe("telegram")
    expect(
      container.querySelector('[data-testid="external-chat-avatar-badge"]')
    ).not.toBeNull()
  })

  it("shows the app icon when the backend has no photo", async () => {
    mocks.fetch.mockResolvedValue({ err: mocks.missing })
    const { container } = render(() => (
      <ExternalChatAvatar
        source={externalChatAvatarSource({
          metadata: { provider: "telegram", threadId: "user:8" },
        })}
        size={28}
      />
    ))
    await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalled())
    const root = container.querySelector(
      '[data-testid="external-chat-avatar"]'
    )!
    expect(root.getAttribute("data-avatar")).toBe("app")
    expect(container.querySelector("img")).toBeNull()
    // The bundled Telegram glyph, not a generic person/bot silhouette.
    expect(root.querySelector("svg")).not.toBeNull()
  })

  it("distinguishes apps without photos by their icon", () => {
    const icon = (provider: string) => {
      const { container, unmount } = render(() => (
        <ExternalChatAvatar
          source={externalChatAvatarSource({ metadata: { provider } })}
          size={28}
        />
      ))
      const html = container.innerHTML
      unmount()
      return html
    }
    const telegram = icon("telegram")
    const discord = icon("discord")
    const groupme = icon("groupme")
    expect(telegram).not.toBe(discord)
    expect(groupme).toContain("/assets/integrations/groupme.png")
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
})
