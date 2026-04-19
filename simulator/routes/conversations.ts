import { route } from "../lib/router"

export function registerConversationRoutes() {
  route(
    "GET",
    "/api/v2/users/:user_id/conversations",
    (_req, url, _params, scenario) => {
      const conversations = scenario.conversations ?? []
      const cursor = url.searchParams.get("cursor") ?? ""
      const limit = parseInt(url.searchParams.get("limit") ?? "20", 10)

      let startIndex = 0
      if (cursor) {
        startIndex = conversations.findIndex((c: any) => c.id === cursor)
        if (startIndex === -1) startIndex = 0
        else startIndex += 1
      }

      const items = conversations.slice(startIndex, startIndex + limit)
      const nextCursor =
        startIndex + limit < conversations.length
          ? (conversations[startIndex + limit - 1]?.id ?? "")
          : ""

      return Response.json({ items, nextCursor })
    }
  )

  route(
    "DELETE",
    "/api/v2/users/:user_id/conversations/:conversation_id",
    () => {
      return new Response(null, { status: 204 })
    }
  )

  route(
    "DELETE",
    "/api/v4/users/:user_id/conversations/:conversation_id",
    () => {
      return new Response(null, { status: 204 })
    }
  )

  route("DELETE", "/api/v4/users/:user_id/pairs/:pair_id", () => {
    return new Response(null, { status: 204 })
  })
}
