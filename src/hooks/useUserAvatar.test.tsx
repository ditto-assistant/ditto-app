import { flush } from "solid-js"
import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_USER_AVATAR, DITTO_AVATAR } from "@/constants"
import { useUserAvatar } from "./useUserAvatar"

const mocks = vi.hoisted(() => {
  const queryState = {
    data: undefined as unknown,
    isLoading: false,
    isPending: true,
    isError: false,
    throwOnDataRead: false,
  }

  return {
    queryState,
    query: {
      get isSuccess() {
        return !queryState.isPending && !queryState.isError
      },
      get data() {
        if (queryState.throwOnDataRead) {
          throw new Error("pending data read")
        }
        return queryState.data
      },
      get isLoading() {
        return queryState.isLoading
      },
      get isPending() {
        return queryState.isPending
      },
      get isError() {
        return queryState.isError
      },
    },
  }
})

vi.mock("@tanstack/solid-query", () => ({
  useQuery: () => mocks.query,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({
      uid: "user-1",
      photoURL: "https://example.test/avatar.png",
    }),
  }),
}))

describe("useUserAvatar", () => {
  beforeEach(() => {
    mocks.queryState.data = undefined
    mocks.queryState.isLoading = false
    mocks.queryState.isPending = true
    mocks.queryState.isError = false
    mocks.queryState.throwOnDataRead = false
  })

  afterEach(() => {
    cleanup()
  })

  function renderAvatar(fallbackAvatar = "/fallback-avatar.png") {
    let avatar!: ReturnType<typeof useUserAvatar>

    const Harness = () => {
      avatar = useUserAvatar(fallbackAvatar)
      return null
    }

    render(() => <Harness />)

    return () => avatar
  }

  it("returns the fallback avatar without reading idle-pending query data", () => {
    mocks.queryState.throwOnDataRead = true

    const avatar = renderAvatar()

    flush()
    expect(avatar()()).toBe("/fallback-avatar.png")
  })

  it("ignores legacy Ditto artwork rehydrated from the query cache", () => {
    mocks.queryState.isPending = false
    mocks.queryState.data = DITTO_AVATAR

    const avatar = renderAvatar()

    flush()
    expect(avatar()()).toBe("/fallback-avatar.png")
  })

  it("uses the neutral user image if a caller passes the assistant face as its fallback", () => {
    mocks.queryState.throwOnDataRead = true

    const avatar = renderAvatar(DITTO_AVATAR)

    flush()
    expect(avatar()()).toBe(DEFAULT_USER_AVATAR)
  })

  it("retains real user photos from the query cache", () => {
    mocks.queryState.isPending = false
    mocks.queryState.data = "https://example.test/me.png"

    const avatar = renderAvatar()

    flush()
    expect(avatar()()).toBe("https://example.test/me.png")
  })
})
