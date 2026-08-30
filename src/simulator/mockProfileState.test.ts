import { afterEach, describe, expect, it, vi } from "vitest"

const FALLBACK_AVATAR_URL =
  "http://localhost:3000/assets/v2-onboarding/ditto-glyph-static.svg"

const importProfileStateWithOrigin = async (origin: string | undefined) => {
  vi.resetModules()
  vi.stubGlobal("location", origin === undefined ? undefined : { origin })
  return import("./mockProfileState")
}

describe("mockProfileState", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it("uses the current HTTP simulator origin for the default profile avatar", async () => {
    const profileState = await importProfileStateWithOrigin(
      "https://simulator.example"
    )

    expect(profileState.getSimulatorProfileAvatarURL()).toBe(
      "https://simulator.example/assets/v2-onboarding/ditto-glyph-static.svg"
    )
  })

  it("falls back when the current origin is opaque", async () => {
    const profileState = await importProfileStateWithOrigin("null")

    expect(profileState.getSimulatorProfileAvatarURL()).toBe(
      FALLBACK_AVATAR_URL
    )
  })

  it("falls back when URL construction fails during upload", async () => {
    const profileState = await importProfileStateWithOrigin("http://%")

    expect(profileState.setSimulatorProfileAvatarUploaded()).toBe(
      FALLBACK_AVATAR_URL
    )
  })
})
