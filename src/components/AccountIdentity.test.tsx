import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import { AccountAvatar } from "./AccountIdentity"

afterEach(cleanup)

describe("AccountAvatar", () => {
  it.each([
    "/assets/brand-kit/svg/ditto-face.svg",
    "https://heydittobot.com/assets/brand-kit/svg/ditto-face.svg?cached=1",
    "/assets/brand-kit/svg/ditto-app-icon-dark.svg",
  ])("uses the account initial instead of reserved image %s", (photoURL) => {
    const { container } = render(() => (
      <AccountAvatar
        account={{
          uid: "alan",
          email: "alan@example.com",
          displayName: "Alan Gothard",
          photoURL,
        }}
      />
    ))

    expect(container.querySelector("img")).toBeNull()
    expect(screen.getByText("A")).toBeInTheDocument()
  })

  it("retains an initial when the account has no photo", () => {
    render(() => (
      <AccountAvatar
        account={{
          uid: "maya",
          email: "maya@example.com",
          displayName: null,
          photoURL: null,
        }}
      />
    ))

    expect(screen.getByText("M")).toBeInTheDocument()
  })
})
