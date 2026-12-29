/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  setSharedAgentsRegistry,
  SharedAgentSummarySchema,
} from "@/api/agentShares"
import { SharedAgentAccountNotice } from "./OwnerAccountNotice"

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => "shared-thread" }),
}))

const graph = vi.hoisted(() => ({ kgID: "" }))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ready: true, kgID: graph.kgID }),
}))

const share = (ownerAccountAnswers: boolean) =>
  setSharedAgentsRegistry([
    SharedAgentSummarySchema.parse({
      id: "shared-agent",
      ownerUid: "owner",
      name: "Trip planner",
      mainThreadId: "shared-thread",
      shareId: "share",
      ownerAccountAnswers,
    }),
  ])

afterEach(() => {
  cleanup()
  graph.kgID = ""
  setSharedAgentsRegistry([])
})

describe("SharedAgentAccountNotice", () => {
  it("follows the owner's account while the guest's chat is open", () => {
    share(false)
    render(() => <SharedAgentAccountNotice />)
    expect(screen.queryByRole("note")).toBeNull()
    share(true)
    flush()
    expect(screen.getByRole("note").textContent).toBe(
      "Your messages to this agent can be processed with the owner's AI account. Its privacy settings then apply."
    )
    share(false)
    flush()
    expect(screen.queryByRole("note")).toBeNull()
  })

  it("shows nothing in a shared Space", () => {
    graph.kgID = "space-1"
    share(true)
    render(() => <SharedAgentAccountNotice />)
    expect(screen.queryByRole("note")).toBeNull()
  })

  it("shows nothing in a chat nobody shared with this account", () => {
    render(() => <SharedAgentAccountNotice />)
    expect(screen.queryByRole("note")).toBeNull()
  })
})
