import { describe, expect, it } from "vitest"
import { SessionSchema } from "@/api/sessions"
import {
  homeActivity,
  homeExcerpt,
  homeImageURL,
  homeThreads,
} from "./continueHome"

describe("live home source rules", () => {
  it("never treats idle, cancelled or connected as finished", () => {
    expect(homeActivity("completed")).toBe("finished")
    expect(homeActivity("awaiting_approval")).toBe("attention")
    expect(homeActivity("failed")).toBe("attention")
    expect(homeActivity("running")).toBe("working")
    expect(homeActivity("cancelled")).toBeNull()
  })
  it("keeps other workspaces and archived threads off the personal home", () => {
    const thread = (
      id: string,
      kgID?: string,
      status = "active",
      updatedAt = "2026-11-01"
    ) =>
      SessionSchema.parse({
        id,
        title: id,
        type: "chat",
        status,
        kgID,
        createdAt: updatedAt,
        updatedAt,
      })
    const result = homeThreads(
      [
        thread("older"),
        thread("other", "app_other"),
        thread("archive", "", "archived"),
        thread("newer", "", "active", "2026-11-05"),
      ],
      ""
    )
    expect(result.map((row) => row.id)).toEqual(["newer", "older"])
    expect(
      homeThreads(
        [thread("legacy"), thread("shared", "app_other")],
        "app_other"
      ).map((row) => row.id)
    ).toEqual(["shared"])
  })
  it("uses bounded plain excerpts and safe image schemes", () => {
    expect(
      homeExcerpt(
        "**Done** [source](https://example.com)\n```js\nsecret()\n```",
        40
      )
    ).toBe("Done source")
    expect(homeExcerpt("a".repeat(100), 10)).toHaveLength(11)
    expect(homeImageURL("javascript:alert(1)")).toBeUndefined()
    expect(homeImageURL("//tracker.example/a.png")).toBeUndefined()
    expect(homeImageURL("https://storage.example/photo.png")).toBe(
      "https://storage.example/photo.png"
    )
  })
})
