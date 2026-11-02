import { flush } from "solid-js"
import { waitFor } from "@solidjs/testing-library"
import { type Accessor, createRoot, createSignal, type Setter } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_USER_AVATAR } from "@/constants"
import {
  clearPersistentAvatarCacheForTests,
  getCachedPersistentAvatarSrc,
  resolvePersistentAvatarSrc,
  usePersistentAvatarSrc,
} from "./usePersistentAvatarSrc"

describe("persistent avatar sources", () => {
  let originalCreateObjectURL: typeof URL.createObjectURL | undefined

  beforeEach(() => {
    clearPersistentAvatarCacheForTests()
    originalCreateObjectURL = URL.createObjectURL
  })

  afterEach(() => {
    clearPersistentAvatarCacheForTests()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()

    if (originalCreateObjectURL) {
      Object.defineProperty(URL, "createObjectURL", {
        configurable: true,
        value: originalCreateObjectURL,
      })
    } else {
      Reflect.deleteProperty(URL, "createObjectURL")
    }
  })

  it("localizes a remote avatar once for repeated callers", async () => {
    const avatarUrl = "https://cdn.example.com/avatar.png"
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response("avatar", {
          status: 200,
          headers: { "Content-Type": "image/png" },
        })
      )
    )
    const createObjectURLMock = vi.fn(() => "blob:persistent-avatar")

    vi.stubGlobal("fetch", fetchMock)
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: createObjectURLMock,
    })

    flush()
    expect(getCachedPersistentAvatarSrc(avatarUrl)).toBe(DEFAULT_USER_AVATAR)

    const [firstSrc, secondSrc] = await Promise.all([
      resolvePersistentAvatarSrc(avatarUrl),
      resolvePersistentAvatarSrc(avatarUrl),
    ])
    const thirdSrc = await resolvePersistentAvatarSrc(avatarUrl)

    flush()
    expect(firstSrc).toBe("blob:persistent-avatar")
    flush()
    expect(secondSrc).toBe(firstSrc)
    flush()
    expect(thirdSrc).toBe(firstSrc)
    flush()
    expect(getCachedPersistentAvatarSrc(avatarUrl)).toBe(firstSrc)
    flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    flush()
    expect(createObjectURLMock).toHaveBeenCalledTimes(1)
  })

  it("reuses cached avatars across signed URL refreshes", async () => {
    const firstUrl =
      "https://cdn.example.com/users/1/avatar.png?X-Amz-Date=20260531T000000Z&X-Amz-Signature=first"
    const secondUrl =
      "https://cdn.example.com/users/1/avatar.png?X-Amz-Date=20260531T010000Z&X-Amz-Signature=second"
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response("avatar", {
          status: 200,
          headers: { "Content-Type": "image/png" },
        })
      )
    )
    const createObjectURLMock = vi.fn(() => "blob:persistent-avatar")

    vi.stubGlobal("fetch", fetchMock)
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: createObjectURLMock,
    })

    const firstSrc = await resolvePersistentAvatarSrc(firstUrl)
    const secondSrc = await resolvePersistentAvatarSrc(secondUrl)

    flush()
    expect(firstSrc).toBe("blob:persistent-avatar")
    flush()
    expect(secondSrc).toBe(firstSrc)
    flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    flush()
    expect(createObjectURLMock).toHaveBeenCalledTimes(1)
  })

  it("keeps the current avatar visible while a new remote source resolves", async () => {
    const firstUrl = "https://cdn.example.com/users/1/avatar.png?v=1"
    const secondUrl = "https://cdn.example.com/users/1/avatar.png?v=2"
    let resolveSecondFetch: ((response: Response) => void) | undefined
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("avatar-1", {
          status: 200,
          headers: { "Content-Type": "image/png" },
        })
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveSecondFetch = resolve
          })
      )
    const createObjectURLMock = vi
      .fn()
      .mockReturnValueOnce("blob:first-avatar")
      .mockReturnValueOnce("blob:second-avatar")

    vi.stubGlobal("fetch", fetchMock)
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: createObjectURLMock,
    })

    let setSource!: Setter<string>
    let avatarSrc!: Accessor<string>
    const dispose = createRoot((dispose) => {
      const [source, updateSource] = createSignal(firstUrl)
      setSource = updateSource
      avatarSrc = usePersistentAvatarSrc(source)
      return dispose
    })

    try {
      await waitFor(() => expect(avatarSrc()).toBe("blob:first-avatar"))

      setSource!(secondUrl)
      await Promise.resolve()

      flush()
      expect(avatarSrc!()).toBe("blob:first-avatar")

      resolveSecondFetch!(
        new Response("avatar-2", {
          status: 200,
          headers: { "Content-Type": "image/png" },
        })
      )

      await waitFor(() => expect(avatarSrc()).toBe("blob:second-avatar"))
    } finally {
      dispose()
    }
  })

  it("keeps local avatar assets unchanged", async () => {
    await expect(resolvePersistentAvatarSrc(DEFAULT_USER_AVATAR)).resolves.toBe(
      DEFAULT_USER_AVATAR
    )
  })
})
