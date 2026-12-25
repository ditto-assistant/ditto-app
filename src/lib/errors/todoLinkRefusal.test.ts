import { describe, expect, it } from "vitest"
import type { TranslateFn } from "@/i18n"
import { DittoBackendError } from "@/types/errors"
import { todoLinkRefusal } from "./todoLinkRefusal"

const t = ((text: string) => text) as TranslateFn
const refused = (code: string, status = 400) =>
  new DittoBackendError({ status, code, message: "internal detail" })

describe("todoLinkRefusal", () => {
  it.each([
    ["todo_link_unsupported", /^This link can't be added\./],
    ["todo_invalid", /^This link can't be added\./],
    ["todo_link_not_in_space", /same Space/],
    ["todo_link_limit", /Remove one/],
  ])("explains %s without the backend's wording", (code, copy) => {
    expect(todoLinkRefusal(refused(code), t)).toMatch(copy)
    expect(todoLinkRefusal(refused(code), t)).not.toContain("internal")
  })

  it("leaves every other failure to the usual toast", () => {
    expect(todoLinkRefusal(refused("todos_failed", 500), t)).toBeUndefined()
    expect(todoLinkRefusal(refused("todo_read_only", 403), t)).toBeUndefined()
    expect(todoLinkRefusal(new Error("offline"), t)).toBeUndefined()
  })
})
