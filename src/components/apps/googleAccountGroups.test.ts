import { describe, expect, it } from "vitest"
import type { GoogleAccount } from "@/api/apps"
import type { ComposioApp } from "@/api/composio"
import { groupGoogleAccounts } from "./googleAccountGroups"

const app = (
  slug: string,
  ...connections: Partial<ComposioApp["connections"][number]>[]
) =>
  ({
    slug,
    name: slug,
    connections: connections.map((connection) => ({
      id: `${slug}-${connection.identity?.email ?? "?"}`,
      status: "ACTIVE",
      alias: "",
      ...connection,
    })),
  }) as unknown as ComposioApp
const as = (email: string) => ({ identity: { email, name: "" } })
const first = (email: string) =>
  ({
    id: "t1",
    email,
    givenName: "",
    familyName: "",
    nickname: "",
    isPrimary: true,
    connectedAt: new Date(0),
  }) as GoogleAccount
const services = {
  isConnected: true,
  gmailEnabled: true,
  calendarEnabled: false,
  docsEnabled: false,
  sheetsEnabled: false,
  driveEnabled: false,
}

describe("groupGoogleAccounts", () => {
  it("shows an account with all three kinds of connection once", () => {
    const groups = groupGoogleAccounts(
      [
        app("googledocs", as("Me@example.com")),
        app("googleforms", as("me@example.com")),
        app("googlesuper", as("me@example.com")),
      ],
      { accounts: [first("ME@example.com")], services }
    )
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({
      key: "me@example.com",
      oneSignIn: true,
      separate: ["googledocs", "googleforms"],
      first: true,
    })
    expect(new Set(groups[0].products).size).toBe(groups[0].products.length)
    expect(groups[0].products).toContain("googleforms")
  })

  it("keeps different accounts apart and marks the default", () => {
    const groups = groupGoogleAccounts(
      [
        app("googlesuper", as("me@example.com"), {
          ...as("work@example.com"),
          isDefault: true,
        }),
        app("googlesheets", as("old@example.com"), {
          ...as("gone@example.com"),
          status: "EXPIRED",
        }),
      ],
      { accounts: [first("first@example.com")], services }
    )
    expect(
      groups.map((g) => [g.key, g.oneSignIn, g.isDefault, g.separate, g.first])
    ).toEqual([
      ["me@example.com", true, false, [], false],
      ["work@example.com", true, true, [], false],
      ["old@example.com", false, false, ["googlesheets"], false],
      ["first@example.com", false, false, [], true],
    ])
    expect(groups[2].products).toEqual(["googlesheets"])
    expect(groups[3].products).toEqual(["gmail"])
  })

  it("never counts a connection of an unknown account as a known one", () => {
    const groups = groupGoogleAccounts([
      app("googlesuper", as("me@example.com")),
      app("gmail", {}),
      app("googledrive", {}),
    ])
    expect(groups.map((g) => [g.key, g.separate])).toEqual([
      ["me@example.com", []],
      ["", ["gmail", "googledrive"]],
    ])
  })
})
