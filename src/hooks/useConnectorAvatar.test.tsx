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
  mocks.fetch.mockReset()
  vi.useRealTimers()
})

describe("useConnectorAvatar", () => {
  const mockDigest = () =>
    vi.spyOn(crypto.subtle, "digest").mockImplementation(async (_, input) => {
      const digest = new Uint8Array(32)
      digest[0] = new Uint8Array(input as ArrayBuffer)[0]
      return digest.buffer
    })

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

  it("recovers a failed shared fetch while both rows remain mounted", async () => {
    vi.useFakeTimers()
    mockDigest()
    mocks.fetch
      .mockResolvedValueOnce({ err: new Error("photo not cached yet") })
      .mockResolvedValue({ ok: new Blob(["full photo"]) })
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:recovered-avatar")
    const Photo = () => {
      const src = useConnectorAvatar(
        () =>
          "/api/v5/users/avatar-test-user/connectors/telegram/avatars/user:retry"
      )
      return <span>{src() ?? "initials"}</span>
    }
    render(() => (
      <>
        <Photo />
        <Photo />
      </>
    ))
    await vi.advanceTimersByTimeAsync(0)
    expect(screen.getAllByText("initials")).toHaveLength(2)
    expect(mocks.fetch).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(65_000)
    expect(mocks.fetch).toHaveBeenCalledTimes(2)
    expect(screen.getAllByText("blob:recovered-avatar")).toHaveLength(2)
  })

  it("upgrades a mounted thumbnail without blinking when bytes are unchanged", async () => {
    vi.useFakeTimers()
    mockDigest()
    mocks.fetch
      .mockResolvedValueOnce({ ok: new Blob(["thumbnail"]) })
      .mockResolvedValueOnce({ ok: new Blob(["thumbnail"]) })
      .mockResolvedValue({ ok: new Blob(["full photo"]) })
    const createURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValueOnce("blob:thumbnail")
      .mockReturnValue("blob:full-photo")
    const revokeURL = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {})
    const Photo = () => {
      const src = useConnectorAvatar(
        () =>
          "/api/v5/users/avatar-test-user/connectors/telegram/avatars/user:upgrade"
      )
      return <span>{src() ?? "initials"}</span>
    }
    render(() => <Photo />)
    await vi.advanceTimersByTimeAsync(0)
    expect(screen.getByText("blob:thumbnail")).toBeTruthy()

    await vi.advanceTimersByTimeAsync(65_000)
    expect(screen.getByText("blob:thumbnail")).toBeTruthy()
    expect(createURL).toHaveBeenCalledTimes(1)
    expect(revokeURL).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(65_000)
    expect(screen.getByText("blob:full-photo")).toBeTruthy()
    expect(createURL).toHaveBeenCalledTimes(2)
    expect(revokeURL).toHaveBeenCalledWith("blob:thumbnail")
  })
})
