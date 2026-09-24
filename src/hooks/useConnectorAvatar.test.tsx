import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useConnectorAvatar } from "./useConnectorAvatar"

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
}))

vi.mock("@/api/connectors", () => ({ fetchConnectorAvatar: mocks.fetch }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "avatar-test-user" }) }),
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("useConnectorAvatar", () => {
  it("shares one authenticated photo across rows and remounts", async () => {
    mocks.fetch.mockResolvedValue({ ok: new Blob(["photo"]) })
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:shared-avatar")
    const Photo = () => {
      const src = useConnectorAvatar(
        () =>
          "/api/v5/users/avatar-test-user/connectors/telegram/avatars/user:42"
      )
      return <span>{src()}</span>
    }
    const first = render(() => (
      <>
        <Photo />
        <Photo />
      </>
    ))
    await waitFor(() =>
      expect(screen.getAllByText("blob:shared-avatar")).toHaveLength(2)
    )
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
    first.unmount()

    render(() => <Photo />)
    expect(screen.getByText("blob:shared-avatar")).toBeTruthy()
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
  })
})
