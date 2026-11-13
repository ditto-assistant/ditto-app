import { render } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ErrorActionHost } from "./ErrorActionHost"
import { errorActionHandler } from "./errorActions"
import type { UserFacingError } from "./userFacingError"

const openSettings = vi.fn()

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openSettings }),
}))

const errorWith = (code: string): UserFacingError => ({
  title: "",
  message: "",
  action: "update_settings",
  retryable: false,
  reportable: false,
  code,
  technical: "",
})

describe("ErrorActionHost", () => {
  afterEach(() => openSettings.mockReset())

  it("opens the setting that fixes the error", () => {
    const { unmount } = render(() => <ErrorActionHost />)
    const handler = errorActionHandler("update_settings")

    handler?.(errorWith("handle_required"))
    expect(openSettings).toHaveBeenLastCalledWith("general")

    handler?.(errorWith("provider_key_undecryptable"))
    expect(openSettings).toHaveBeenLastCalledWith("usage")
    for (const code of [
      "orchestration_unavailable",
      "orchestration_stopped",
      "model_privacy_unavailable",
    ]) {
      handler?.(errorWith(code))
      expect(openSettings).toHaveBeenLastCalledWith("models")
    }
    unmount()
  })
})
