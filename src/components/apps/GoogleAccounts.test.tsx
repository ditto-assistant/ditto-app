import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { GoogleAccounts } from "./GoogleAccounts"
import type { GoogleAccountGroup } from "./googleAccountGroups"

const group = (
  key: string,
  ways: Partial<GoogleAccountGroup>
): GoogleAccountGroup => ({
  key,
  connection: {
    id: key,
    status: "ACTIVE",
    alias: key,
    identity: { email: key, name: "" },
  },
  isDefault: false,
  oneSignIn: false,
  products: [],
  separate: [],
  first: false,
  ...ways,
})

describe("GoogleAccounts", () => {
  afterEach(cleanup)

  it("shows each account once and opens the manager of each connection", () => {
    const onManage = vi.fn()
    const onManageFirst = vi.fn()
    render(() => (
      <GoogleAccounts
        accounts={[
          group("me@example.com", {
            oneSignIn: true,
            products: ["gmail", "googledrive"],
            separate: ["googledrive", "googleforms"],
          }),
          group("work@example.org", { first: true, products: ["gmail"] }),
        ]}
        nameOf={(slug) => (slug === "googleforms" ? "Google Forms" : slug)}
        onManage={onManage}
        onManageFirst={onManageFirst}
      />
    ))
    const section = within(
      screen.getByRole("region", { name: "Your Google accounts" })
    )
    expect(section.getAllByText(/@example\.com$/)).toHaveLength(1)
    expect(section.getAllByText(/@example\.org$/)).toHaveLength(1)
    section.getByText("Gmail, Google Drive")

    for (const name of [
      "Google sign-in",
      "Google Drive",
      "Google Forms",
      "Older Google connection",
    ])
      fireEvent.click(section.getByRole("button", { name: `Manage ${name}` }))
    expect(onManage.mock.calls).toEqual([
      ["googlesuper"],
      ["googledrive"],
      ["googleforms"],
    ])
    expect(onManageFirst).toHaveBeenCalledTimes(1)
  })
})
