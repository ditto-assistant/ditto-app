import { describe, expect, it } from "vitest"
import type { ActiveGraphState } from "@/hooks/useActiveGraph"
import {
  activeShareOwnerHandle,
  requiresPersonalShareHandle,
} from "./artifactShareScope"

const state = (overrides: Partial<ActiveGraphState>): ActiveGraphState => ({
  alias: "main",
  kgID: "",
  status: "main",
  label: "Main memory",
  canWrite: true,
  ready: true,
  ...overrides,
})

describe("artifact share ownership scope", () => {
  it("keeps Personal Main on the authenticated user's handle", () => {
    const graph = state({})
    expect(requiresPersonalShareHandle(graph, "")).toBe(true)
    expect(requiresPersonalShareHandle(graph, "peytonspencer")).toBe(false)
    expect(activeShareOwnerHandle(graph, "peytonspencer")).toBe("peytonspencer")
  })

  it("uses the canonical company slug without requiring an actor handle", () => {
    const graph = state({
      alias: "omniaura/ditto",
      kgID: "app_ditto_owner",
      status: "resolved",
      companyID: "company-id",
      companySlug: "omniaura",
      companyName: "Omniaura",
    })
    expect(requiresPersonalShareHandle(graph, "")).toBe(false)
    expect(activeShareOwnerHandle(graph, "peytonspencer")).toBe("omniaura")
  })

  it("fails closed while a non-main alias is unresolved", () => {
    const graph = state({
      alias: "missing",
      status: "missing",
      ready: false,
      canWrite: false,
    })
    expect(requiresPersonalShareHandle(graph, "")).toBe(false)
    expect(activeShareOwnerHandle(graph, "peytonspencer")).toBe("peytonspencer")
  })
})
