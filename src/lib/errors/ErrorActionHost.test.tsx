import { render } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ErrorActionHost } from "./ErrorActionHost"
import { errorActionHandler } from "./errorActions"
import type { UserFacingError } from "./userFacingError"

const openSettings = vi.fn()
const applyUpdate = vi.fn()

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openSettings }),
}))
const platform = vi.hoisted(() => ({ native: false }))
vi.mock("@/lib/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/platform")>()),
  isNativePlatform: () => platform.native,
}))
vi.mock("@/lib/updateService", () => ({
  applyUpdate: () => applyUpdate(),
}))

const errorWith = (
  code: string,
  action: UserFacingError["action"] = "update_settings"
): UserFacingError => ({
  title: "",
  message: "",
  action,
  retryable: false,
  reportable: false,
  code,
  technical: "",
})

describe("ErrorActionHost", () => {
  afterEach(() => {
    openSettings.mockReset()
    applyUpdate.mockReset()
  })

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
      "model_region_unavailable",
      "tee_only_model_required",
    ]) {
      handler?.(errorWith(code))
      expect(openSettings).toHaveBeenLastCalledWith("models")
    }
    unmount()
  })

  it("opens the capped organization's limits in the Admin console", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    const { unmount } = render(() => <ErrorActionHost />)
    const handler = errorActionHandler("update_settings")
    const error = {
      ...errorWith("resource_spend_limit_reached"),
      spendLimitCompanyId: "org-1",
    }

    handler?.(error)
    expect(open).toHaveBeenCalledWith(
      "https://admin.heyditto.ai/spend?company=org-1#spending-limits",
      "_blank",
      "noopener,noreferrer"
    )
    expect(openSettings).not.toHaveBeenCalled()

    platform.native = true
    handler?.(error)
    expect(open).toHaveBeenCalledTimes(1)
    expect(openSettings).toHaveBeenLastCalledWith("usage")
    platform.native = false
    open.mockRestore()
    unmount()
  })

  it("applies an app update for update_app errors", () => {
    const { unmount } = render(() => <ErrorActionHost />)
    const handler = errorActionHandler("update_app")

    handler?.(errorWith("tee_inference_client_update", "update_app"))
    expect(applyUpdate).toHaveBeenCalledOnce()
    expect(openSettings).not.toHaveBeenCalled()
    unmount()
  })
})
