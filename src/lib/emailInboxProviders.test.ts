import { describe, expect, it } from "vitest"
import { emailInboxLinks } from "./emailInboxProviders"

describe("emailInboxLinks", () => {
  it("offers only Gmail for a gmail address, selecting that account", () => {
    expect(emailInboxLinks("Someone@Gmail.com")).toEqual([
      {
        id: "gmail",
        name: "Gmail",
        url: "https://mail.google.com/mail/u/?authuser=Someone%40Gmail.com",
      },
    ])
  })

  it("maps consumer Microsoft domains, including regional ones, to outlook.live.com", () => {
    for (const email of ["a@hotmail.com", "a@hotmail.co.uk", "a@live.fr"]) {
      expect(emailInboxLinks(email)).toEqual([
        {
          id: "outlook",
          name: "Outlook",
          url: "https://outlook.live.com/mail/",
        },
      ])
    }
  })

  it("maps yahoo and icloud domains to their own inbox", () => {
    expect(emailInboxLinks("a@yahoo.co.jp").map((l) => l.id)).toEqual(["yahoo"])
    expect(emailInboxLinks("a@me.com").map((l) => l.id)).toEqual(["icloud"])
  })

  it("offers every provider for a custom domain, with work Outlook", () => {
    const links = emailInboxLinks("claudetestuser@omniaura.ai")
    expect(links.map((l) => l.id)).toEqual([
      "gmail",
      "outlook",
      "yahoo",
      "icloud",
    ])
    expect(links[0].url).toBe(
      "https://mail.google.com/mail/u/?authuser=claudetestuser%40omniaura.ai"
    )
    expect(links[1].url).toBe("https://outlook.office.com/mail/")
  })

  it("offers every provider for corporate subdomains that start with a provider name", () => {
    for (const email of [
      "ops@outlook.acme.com",
      "support@yahoo.internal-corp.com",
      "a@live.example.co.uk",
    ]) {
      expect(emailInboxLinks(email).map((l) => l.id)).toEqual([
        "gmail",
        "outlook",
        "yahoo",
        "icloud",
      ])
    }
  })

  it("ignores inherited object properties when matching domains", () => {
    for (const email of ["a@constructor", "a@__proto__"]) {
      expect(emailInboxLinks(email).map((l) => l.id)).toEqual([
        "gmail",
        "outlook",
        "yahoo",
        "icloud",
      ])
    }
  })
})
