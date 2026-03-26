import { route } from "../lib/router"

const SUBSCRIPTIONS = [
  {
    id: "free",
    name: "Free",
    tier: 0,
    price: 0,
    features: ["Basic AI chat", "5 conversations per day", "Standard models"],
  },
  {
    id: "pro",
    name: "Pro",
    tier: 1,
    price: 9.99,
    features: [
      "Unlimited conversations",
      "All AI models",
      "Memory & knowledge graph",
      "Image generation",
      "Priority support",
    ],
  },
  {
    id: "ultra",
    name: "Ultra",
    tier: 2,
    price: 19.99,
    features: [
      "Everything in Pro",
      "Advanced reasoning models",
      "MCP integrations",
      "API access",
      "Early access to new features",
    ],
  },
]

export function registerSubscriptionRoutes() {
  route("GET", "/api/v2/subscriptions", () => {
    return Response.json(SUBSCRIPTIONS)
  })

  route("POST", "/api/v2/users/:user_id/refresh-subscription", () => {
    return new Response(null, { status: 204 })
  })
}
