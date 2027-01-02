import { describe, expect, it } from "vitest"
import {
  BrowserSessionSchema,
  browserViewURL,
  isBrowserViewPath,
} from "@/api/browserSessions"
import { getAPIBaseURL } from "@/firebaseConfig"

const own = "/api/v5/browser/sessions/ditto-c-abc/view/?ticket=Ab_-9"

describe("live view addresses", () => {
  it.each([
    own,
    "/api/v5/browser/sessions/ditto-b-abc/view/?target=8F-1_a&ticket=Ab_-9",
    "/api/v5/browser/sessions/ditto-b-abc/view/",
    "",
  ])("accepts %j", (value) => {
    expect(isBrowserViewPath(value)).toBe(true)
  })

  it.each([
    "/",
    "@example.com/",
    ".example.com/",
    ":8443/",
    "//example.com/",
    "https://example.com/",
    "javascript:alert(1)",
    `@example.com${own}`,
    ` ${own}`,
    `${own}\n`,
    `${own}#x`,
    `${own}&next=//example.com`,
    "/api/v5/browser/sessions/../../x/view/?ticket=a",
    "/api/v5/browser/sessions/a%2fb/view/?ticket=a",
    "/api/v5/browser/sessions/a/view/other.html?ticket=a",
  ])("refuses %j", (viewUrl) => {
    expect(isBrowserViewPath(viewUrl)).toBe(false)
    expect(browserViewURL(viewUrl)).toBe("about:blank")
    expect(
      BrowserSessionSchema.safeParse({
        id: "a",
        viewUrl,
        page: { title: "", url: "" },
      }).success
    ).toBe(false)
  })

  it("puts its own path on the API's address", () => {
    expect(browserViewURL(own)).toBe(`${getAPIBaseURL()}${own}`)
    expect(browserViewURL(own, { mobile: true })).toBe(
      `${getAPIBaseURL()}${own}&mobile=1`
    )
  })
})
