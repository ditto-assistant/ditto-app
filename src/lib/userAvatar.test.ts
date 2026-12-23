import { describe, expect, it } from "vitest"
import { DEFAULT_USER_AVATAR, DITTO_APP_ICON, DITTO_AVATAR } from "@/constants"
import { userAvatarSrc } from "./userAvatar"

describe("userAvatarSrc", () => {
  it.each([
    DITTO_AVATAR,
    DITTO_APP_ICON,
    "/assets/brand-kit/svg/ditto-face-dark.svg",
    "/assets/v2-onboarding/ditto-glyph-static.svg",
    "/icons/round/ditto-avatar-192x192.png",
    "/icons/square/ditto-pwa-avatar-512x512.png",
    "https://heyd.it/assets/brand-kit/svg/ditto-face.svg?version=2#avatar",
    "https://cdn.example.test/icons/round/ditto%2Davatar-192x192.png",
  ])("rejects bundled Ditto artwork used as a human photo: %s", (source) => {
    expect(userAvatarSrc(source)).toBeUndefined()
  })

  it.each([
    DEFAULT_USER_AVATAR,
    "/icons/round/user-avatar-192x192.png",
    "https://photos.example.test/user.png?token=123",
    "blob:https://heyd.it/123",
    "data:image/png;base64,iVBORw0KGgo=",
  ])("preserves user photos and neutral fallback images: %s", (source) => {
    expect(userAvatarSrc(source)).toBe(source)
  })

  it("uses the first actual photo when a legacy profile default precedes it", () => {
    expect(
      userAvatarSrc(
        null,
        " ",
        DITTO_AVATAR,
        "https://example.test/me.jpg",
        DEFAULT_USER_AVATAR
      )
    ).toBe("https://example.test/me.jpg")
    expect(userAvatarSrc("https://example.test/me.jpg", DITTO_AVATAR)).toBe(
      "https://example.test/me.jpg"
    )
    expect(userAvatarSrc(undefined, null, DITTO_AVATAR)).toBeUndefined()
  })
})
