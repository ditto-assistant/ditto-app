import { describe, expect, it } from "vitest"
import {
  ANY_HOST,
  destinationList,
  widensSecretAccess,
} from "./SecretFormDialog"

const policy = (allowedHosts: string[]) => ({
  accessMode: "ask",
  allowedHosts,
  allowedSurfaces: [],
})

describe("destinationList", () => {
  it("spells an empty field as any destination", () => {
    expect(destinationList("")).toEqual([ANY_HOST])
    expect(destinationList(" ,  ")).toEqual([ANY_HOST])
  })

  it("keeps named hosts and never mixes them with *", () => {
    expect(destinationList("api.stripe.com, *.example.com")).toEqual([
      "api.stripe.com",
      "*.example.com",
    ])
    expect(destinationList("*, api.stripe.com")).toEqual(["api.stripe.com"])
  })
})

describe("widensSecretAccess with *", () => {
  it("treats a legacy empty list and * the same", () => {
    expect(widensSecretAccess(policy([]), policy([ANY_HOST]))).toBe(false)
    expect(widensSecretAccess(policy([ANY_HOST]), policy(["a.test"]))).toBe(
      false
    )
  })

  it("asks for the passphrase when a restricted secret becomes any-host", () => {
    expect(widensSecretAccess(policy(["a.test"]), policy([ANY_HOST]))).toBe(
      true
    )
  })
})
