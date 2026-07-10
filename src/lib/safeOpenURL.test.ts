import { describe, expect, it, vi } from "vitest"
import { openSafeExternalURL, safeExternalOpenURL } from "./safeOpenURL"

describe("safeExternalOpenURL", () => {
  it("allows http, https, and same-origin relative URLs", () => {
    expect(safeExternalOpenURL("https://example.com/file.pdf")).toBe(
      "https://example.com/file.pdf"
    )
    expect(safeExternalOpenURL("http://example.com/file.pdf")).toBe(
      "http://example.com/file.pdf"
    )
    expect(safeExternalOpenURL("/settings/apps")).toBe(
      "http://localhost:3000/settings/apps"
    )
  })

  it("blocks scriptable and malformed URLs", () => {
    expect(safeExternalOpenURL("javascript:alert(1)")).toBe("")
    expect(
      safeExternalOpenURL("data:text/html,<script>alert(1)</script>")
    ).toBe("")
    expect(safeExternalOpenURL("https://[not-a-host")).toBe("")
  })

  it("allows blob URLs only when the caller opts in", () => {
    expect(safeExternalOpenURL("blob:http://localhost:3000/id")).toBe("")
    expect(
      safeExternalOpenURL("blob:http://localhost:3000/id", {
        allowBlob: true,
      })
    ).toBe("blob:http://localhost:3000/id")
  })
})

describe("openSafeExternalURL", () => {
  it("opens only normalized safe URLs", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null)

    expect(openSafeExternalURL("javascript:alert(1)")).toBeNull()
    expect(open).not.toHaveBeenCalled()

    openSafeExternalURL("https://example.com/path")
    expect(open).toHaveBeenCalledWith(
      "https://example.com/path",
      "_blank",
      "noopener,noreferrer"
    )

    open.mockRestore()
  })
})
