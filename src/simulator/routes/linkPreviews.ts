/**
 * Link preview metadata (`/api/v5/links/preview`) for the simulator, so chat
 * links show a real title and description in their preview card instead of
 * falling through to the network. Text only: no Open Graph image, so the card
 * shows the site's favicon.
 */
import { isPreviewableLinkUrl } from "@/lib/linkPreview"
import { failure, reply, route, type SimulatorRoute } from "./router"

const KNOWN: Record<string, { title: string; description: string }> = {
  "gemini.google.com": {
    title: "Gemini Tasks",
    description: "Hand Gemini a task and it keeps working while you are away.",
  },
  "www.theverge.com": {
    title: "I let an AI agent run my week",
    description: "It booked, paid and emailed. Some of it was unsettling.",
  },
  "heyditto.ai": {
    title: "Ditto: memory that follows you",
    description: "One memory across every AI tool you use.",
  },
}

export const linkPreviewRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/links/preview", ({ query }) => {
    const raw = query.get("url") ?? ""
    // The same URLs the client asks about: public HTTP(S) only.
    if (!isPreviewableLinkUrl(raw)) return failure(400, "invalid url")
    const parsed = new URL(raw)
    const bare = parsed.hostname.replace(/^www\./, "")
    const known = KNOWN[bare] ?? KNOWN[`www.${bare}`]
    return reply({
      url: raw,
      domain: parsed.hostname.replace(/^www\./, ""),
      title: known?.title ?? `${parsed.hostname}${parsed.pathname}`,
      description: known?.description,
      favicon: `https://${parsed.hostname}/favicon.ico`,
      fetched: true,
    })
  }),
]
