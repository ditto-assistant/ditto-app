import { QueryClient } from "@tanstack/solid-query"
import { describe, expect, it, vi } from "vitest"
import { ChatSocketEventSchema, userTopic } from "@/api/chatSocket"
import { COMPUTERS_QUERY_KEY } from "@/hooks/useComputers"
import { applyHostPresenceRealtimeEvent } from "./ChatSocketContext"

vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://staging-api.heyditto.ai",
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
}))

const uid = "owner-uid"

describe("applyHostPresenceRealtimeEvent", () => {
  it("ignores unrelated events and frames for other users", () => {
    const queryClient = new QueryClient()
    const spy = vi.spyOn(queryClient, "invalidateQueries")

    expect(
      applyHostPresenceRealtimeEvent(
        ChatSocketEventSchema.parse({
          type: "keepalive",
          topic: userTopic(uid),
        }),
        uid,
        queryClient
      )
    ).toBe(false)

    expect(
      applyHostPresenceRealtimeEvent(
        ChatSocketEventSchema.parse({
          type: "host.presence",
          topic: userTopic("other-user"),
          data: { hostId: "h1", presence: "asleep" },
        }),
        uid,
        queryClient
      )
    ).toBe(false)

    expect(spy).not.toHaveBeenCalled()
  })

  it("invalidates active computers and hosts queries on host.presence and host.enrollment.updated", () => {
    const queryClient = new QueryClient()
    const spy = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined)

    for (const type of ["host.presence", "host.enrollment.updated"]) {
      spy.mockClear()
      const handled = applyHostPresenceRealtimeEvent(
        ChatSocketEventSchema.parse({
          type,
          topic: userTopic(uid),
          data: { hostId: "h1", presence: "online" },
        }),
        uid,
        queryClient
      )
      expect(handled).toBe(true)
      expect(spy).toHaveBeenCalledWith({
        queryKey: [COMPUTERS_QUERY_KEY],
        refetchType: "active",
      })
      expect(spy).toHaveBeenCalledWith({
        queryKey: ["localComputersHosts"],
        refetchType: "active",
      })
      expect(spy).toHaveBeenCalledWith({
        queryKey: ["hosts"],
        refetchType: "active",
      })
    }
  })
})
