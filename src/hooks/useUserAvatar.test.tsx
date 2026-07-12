import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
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

  function renderAvatar() {
    let avatar!: ReturnType<typeof useUserAvatar>

    const Harness = () => {
      avatar = useUserAvatar("/fallback-avatar.png")
      return null
    }

    render(() => <Harness />)

    return () => avatar
  }

  it("returns the fallback avatar without reading idle-pending query data", () => {
    mocks.queryState.throwOnDataRead = true

    const avatar = renderAvatar()

    expect(avatar()()).toBe("/fallback-avatar.png")
  })
})
