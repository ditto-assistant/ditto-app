import { beforeEach, describe, expect, it } from "vitest"
import {
  mainSurface,
  normalizeSettingsSurfaceTab,
  requestFiles,
  requestNewChat,
  requestSettings,
  requestSubjectView,
  returnFromSettings,
  setMainSurface,
} from "@/hooks/useHomeScreen"

const resetHomeScreen = () => {
  setMainSurface("new-chat")
  requestSettings()
  returnFromSettings()
}

describe("useHomeScreen settings navigation", () => {
  beforeEach(() => {
    resetHomeScreen()
  })

  it("returns from settings to the surface that opened it", () => {
    requestFiles()
    requestSettings()
    expect(mainSurface()).toBe("settings")

    returnFromSettings()
    expect(mainSurface()).toBe("files")

    requestNewChat()
    requestSettings()
    returnFromSettings()
    expect(mainSurface()).toBe("new-chat")

    setMainSurface("chat")
    requestSettings()
    returnFromSettings()
    expect(mainSurface()).toBe("chat")

    requestSubjectView({ id: "subject-1", name: "Subject" })
    requestSettings()
    returnFromSettings()
    expect(mainSurface()).toBe("memories")
  })

  it("keeps the original return target when settings is requested twice", () => {
    requestFiles()
    requestSettings()
    requestSettings()

    returnFromSettings()
    expect(mainSurface()).toBe("files")
  })

  it("normalizes legacy settings tab aliases", () => {
    expect(normalizeSettingsSurfaceTab("usage")).toBe("usage")
    expect(normalizeSettingsSurfaceTab("billing")).toBe("usage")
    expect(normalizeSettingsSurfaceTab("api-keys")).toBe("usage")
    expect(normalizeSettingsSurfaceTab("account")).toBe("general")
    expect(normalizeSettingsSurfaceTab("unknown")).toBeNull()
  })
})
