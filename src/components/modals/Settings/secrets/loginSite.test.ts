import { describe, expect, it } from "vitest"
import {
  loginDomains,
  loginNameForHost,
  loginSiteLabel,
  siteHost,
  uniqueLoginName,
} from "./loginSite"

describe("siteHost", () => {
  it.each([
    ["github.com", "github.com"],
    ["  GitHub.com  ", "github.com"],
    ["https://github.com/login?return_to=x", "github.com"],
    ["github.com/login", "github.com"],
    ["http://accounts.example.test/signin", "accounts.example.test"],
    ["*.example.test", "*.example.test"],
    ["localhost", "localhost"],
  ])("reads %j as %j", (input, host) => {
    expect(siteHost(input)).toBe(host)
  })

  it.each([
    "",
    "github",
    "ftp://github.com",
    "not a url",
    "javascript:alert(1)",
  ])("rejects %j", (input) => {
    expect(siteHost(input)).toBe("")
  })
})

describe("loginDomains", () => {
  it("adds the www twin of a bare site, never a wildcard", () => {
    expect(loginDomains("https://github.com/login")).toEqual([
      "github.com",
      "www.github.com",
    ])
    expect(loginDomains("www.example.test")).toEqual([
      "www.example.test",
      "example.test",
    ])
    expect(loginDomains("accounts.example.test")).toEqual([
      "accounts.example.test",
    ])
  })

  it("adds extra sites and drops duplicates and junk", () => {
    expect(
      loginDomains("example.test", ["auth.example.test", "example.test", "x"])
    ).toEqual(["example.test", "www.example.test", "auth.example.test"])
  })

  it("is empty for an invalid site", () => {
    expect(loginDomains("nope")).toEqual([])
  })
})

describe("login names", () => {
  it("derives a vault-safe name from the host", () => {
    expect(loginNameForHost("github.com")).toBe("GITHUB_COM_LOGIN")
    expect(loginNameForHost("www.example.test")).toBe("EXAMPLE_TEST_LOGIN")
    expect(loginNameForHost("*.example.test")).toBe("EXAMPLE_TEST_LOGIN")
    expect(loginNameForHost("1password.com")).toBe("SITE_1PASSWORD_COM_LOGIN")
    expect(loginNameForHost("a".repeat(100) + ".com").length).toBeLessThan(64)
  })

  it("never reuses a saved login's name", () => {
    expect(uniqueLoginName("GITHUB_COM_LOGIN", [])).toBe("GITHUB_COM_LOGIN")
    expect(
      uniqueLoginName("GITHUB_COM_LOGIN", [
        "GITHUB_COM_LOGIN",
        "GITHUB_COM_LOGIN_2",
      ])
    ).toBe("GITHUB_COM_LOGIN_3")
  })

  it("labels a login by its first non-www host", () => {
    expect(loginSiteLabel(["github.com", "www.github.com"])).toBe("github.com")
    expect(loginSiteLabel(["www.example.test"])).toBe("www.example.test")
  })
})
