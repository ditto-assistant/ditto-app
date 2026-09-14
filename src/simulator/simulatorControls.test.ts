import { describe, expect, it } from "vitest"
import { chatSidebarCountsUrl, chatSidebarListUrl } from "@/api/chatSidebar"
import {
  isRecentSidebarQueryKey,
  RECENT_CHAT_SIDEBAR_FIRST_PAGE,
} from "./simulatorControls"
import { SIMULATOR_USER_ID } from "./simulatorConfig"

describe("sessions reset targeting", () => {
  it("selects only the recent sidebar lane key", () => {
    expect(
      isRecentSidebarQueryKey(["sessions", "", SIMULATOR_USER_ID, "recent", ""])
    ).toBe(true)
    for (const lane of ["pinned", "unread", "agents", "counts"]) {
      expect(
        isRecentSidebarQueryKey(["sessions", "", SIMULATOR_USER_ID, lane, ""])
      ).toBe(false)
    }
    expect(
      isRecentSidebarQueryKey([
        "sessions",
        "",
        SIMULATOR_USER_ID,
        "search",
        "a",
      ])
    ).toBe(false)
    expect(
      isRecentSidebarQueryKey(["sessions", "archived", SIMULATOR_USER_ID])
    ).toBe(false)
  })

  it("overrides the recent chat-sidebar first page and no other lane", () => {
    const uid = SIMULATOR_USER_ID
    for (const kgID of ["", "app_sim_owner"]) {
      expect(
        RECENT_CHAT_SIDEBAR_FIRST_PAGE.test(
          chatSidebarListUrl(uid, { kgID, limit: 50, pinnedLimit: 1 })
        )
      ).toBe(true)
      const others = [
        chatSidebarListUrl(uid, { kgID, limit: 1, pinnedLimit: 10 }),
        chatSidebarListUrl(uid, {
          kgID,
          limit: 1,
          pinnedLimit: 1,
          agentLimit: 50,
        }),
        chatSidebarListUrl(uid, {
          kgID,
          limit: 50,
          pinnedLimit: 1,
          cursor: "next",
        }),
        chatSidebarListUrl(uid, { kgID, q: "a", limit: 50, pinnedLimit: 10 }),
        chatSidebarCountsUrl(uid, kgID),
        `/api/v3/users/${uid}/sessions?status=active&limit=50`,
      ]
      for (const url of others) {
        expect(RECENT_CHAT_SIDEBAR_FIRST_PAGE.test(url)).toBe(false)
      }
    }
  })
})
