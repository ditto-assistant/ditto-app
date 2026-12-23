import { describe, expect, it } from "vitest"
import { defaultAgentConnectionValue } from "@/lib/agentConnectionValue"
import { buildConsentRequest } from "./oauthConsent"

// chats:read is confirmed by picking chat apps, never by itself (DITTO-2804).
describe("buildConsentRequest with chat apps", () => {
  const params = {
    client_id: "dcr-client",
    redirect_uri: "https://client.example.com/cb",
    code_challenge: "abc",
    code_challenge_method: "S256",
    response_type: "code",
    state: "s1",
    scope: "mcp:read mcp:write chats:read offline_access",
  }
  const connection = defaultAgentConnectionValue({ name: "Claude Code" })
  const pick = {
    connection_id: "tg",
    account_binding:
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  }

  it("sends chats:read and the picks together", () => {
    const body = buildConsentRequest(
      params,
      connection,
      false,
      undefined,
      undefined,
      true,
      [],
      [pick]
    )
    expect(body?.scope?.split(" ")).toContain("chats:read")
    expect(body?.confirmed_scopes).toEqual(["chats:read"])
    expect(body?.chat_connections).toEqual([pick])
  })

  it("drops chats:read when no app is ticked, even if its box was", () => {
    const body = buildConsentRequest(
      params,
      connection,
      false,
      undefined,
      undefined,
      true,
      ["chats:read"],
      []
    )
    expect(body?.scope?.split(" ")).not.toContain("chats:read")
    expect(body?.confirmed_scopes).toBeUndefined()
    expect(body?.chat_connections).toBeUndefined()
  })

  it("adds chats:read for picks on a connector that asked only for memory", () => {
    const body = buildConsentRequest(
      { ...params, scope: "mcp:read mcp:write offline_access" },
      connection,
      false,
      undefined,
      undefined,
      true,
      [],
      [pick]
    )
    expect(body?.scope?.split(" ")).toContain("chats:read")
    expect(body?.chat_connections).toEqual([pick])
  })
})
