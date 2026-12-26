import { describe, expect, it } from "vitest"
import { activityById } from "./activities"
import { activityForProgress } from "./activityFor"

describe("activityForProgress", () => {
  it("thinks when nothing more is known, and while checking memory", () => {
    expect(activityForProgress(undefined)).toBe("thinking")
    expect(activityForProgress({ icons: [] })).toBe("thinking")
    expect(activityForProgress({ phase: "memory", icons: ["memory"] })).toBe(
      "thinking"
    )
  })

  it("follows the first app it recognises", () => {
    const tools = (...icons: string[]) =>
      activityForProgress({ phase: "tools", icons })
    expect(tools("web")).toBe("web")
    expect(tools("googledrive")).toBe("reading")
    expect(tools("gmail")).toBe("email")
    expect(tools("slack")).toBe("message")
    expect(tools("some-new-app", "github")).toBe("code")
    expect(tools("some-new-app")).toBe("computer")
    expect(tools()).toBe("computer")
  })

  it("only names activities Pixel can act out", () => {
    for (const icon of [
      "web",
      "files",
      "image",
      "github",
      "workflow",
      "gmail",
      "slack",
    ]) {
      const id = activityForProgress({ phase: "tools", icons: [icon] })
      expect(activityById(id).id).toBe(id)
    }
    expect(activityById("writing").id).toBe("writing")
  })
})
