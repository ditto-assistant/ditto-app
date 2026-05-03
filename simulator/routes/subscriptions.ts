import { route } from "../lib/router"

const SUBSCRIPTIONS = {
  tiers: [
    {
      name: "Free",
      description: "Basic access for local simulator sessions.",
      features: ["Basic AI chat", "5 conversations per day", "Standard models"],
      prices: [
        {
          lookupKey: "free-monthly",
          amount: 0,
          currency: "usd",
          interval: "month",
        },
      ],
      mostPopular: false,
      planTier: 0,
    },
    {
      name: "Pro",
      description: "Expanded simulator plan for paid-user UI states.",
      features: [
        "Unlimited conversations",
        "All AI models",
        "Memory and knowledge graph",
        "Image generation",
        "Priority support",
      ],
      prices: [
        {
          lookupKey: "pro-monthly",
          amount: 9.99,
          currency: "usd",
          interval: "month",
        },
      ],
      mostPopular: true,
      planTier: 1,
    },
    {
      name: "Ultra",
      description: "Highest simulator plan for premium UI states.",
      features: [
        "Everything in Pro",
        "Advanced reasoning models",
        "MCP integrations",
        "API access",
        "Early access to new features",
      ],
      prices: [
        {
          lookupKey: "ultra-monthly",
          amount: 19.99,
          currency: "usd",
          interval: "month",
        },
      ],
      mostPopular: false,
      planTier: 2,
    },
  ],
}

export function registerSubscriptionRoutes() {
  route("GET", "/api/v2/subscriptions", () => {
    return Response.json(SUBSCRIPTIONS)
  })

  route("POST", "/api/v2/users/:user_id/refresh-subscription", () => {
    return new Response(null, { status: 204 })
  })
}
