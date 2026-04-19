import { route } from "../lib/router"

const MODELS = {
  families: [
    {
      name: "Anthropic",
      models: [
        {
          id: "claude-3-5-sonnet-v2",
          name: "Claude 3.5 Sonnet",
          capabilities: ["chat", "code", "analysis"],
        },
        {
          id: "claude-3-5-haiku",
          name: "Claude 3.5 Haiku",
          capabilities: ["chat", "code"],
        },
      ],
    },
    {
      name: "Google",
      models: [
        {
          id: "gemini-2.5-flash",
          name: "Gemini 2.5 Flash",
          capabilities: ["chat", "code", "analysis"],
        },
        {
          id: "gemini-1.5-pro",
          name: "Gemini 1.5 Pro",
          capabilities: ["chat", "code", "analysis"],
        },
      ],
    },
    {
      name: "OpenAI",
      models: [
        {
          id: "gpt-4o",
          name: "GPT-4o",
          capabilities: ["chat", "code", "analysis"],
        },
        { id: "gpt-4o-mini", name: "GPT-4o Mini", capabilities: ["chat"] },
        {
          id: "o3-mini",
          name: "o3-mini",
          capabilities: ["chat", "code", "reasoning"],
        },
      ],
    },
    {
      name: "Meta",
      models: [
        {
          id: "llama-4-scout",
          name: "Llama 4 Scout",
          capabilities: ["chat", "code"],
        },
        {
          id: "llama-4-maverick",
          name: "Llama 4 Maverick",
          capabilities: ["chat", "code"],
        },
      ],
    },
    {
      name: "Mistral",
      models: [
        {
          id: "mistral-large",
          name: "Mistral Large",
          capabilities: ["chat", "code"],
        },
        {
          id: "mistral-small-3.1",
          name: "Mistral Small 3.1",
          capabilities: ["chat"],
        },
      ],
    },
  ],
}

const AVAILABLE_MODELS = {
  models: MODELS.families.flatMap((f) =>
    f.models.map((m) => ({ ...m, family: f.name }))
  ),
}

export function registerModelRoutes() {
  route("GET", "/api/v4/models", () => {
    return Response.json(MODELS)
  })

  route("GET", "/api/v2/models/available", () => {
    return Response.json(AVAILABLE_MODELS)
  })

  route("GET", "/api/v2/services/prompt", () => {
    return Response.json({
      services: MODELS.families.flatMap((f) =>
        f.models.map((m) => ({
          id: m.id,
          name: m.name,
          family: f.name,
          type: "prompt",
        }))
      ),
    })
  })

  route("GET", "/api/v2/services/image", () => {
    return Response.json({
      services: [
        { id: "dall-e-3", name: "DALL-E 3", family: "OpenAI", type: "image" },
        {
          id: "flux-1-1-pro-ultra",
          name: "FLUX 1.1 Pro Ultra",
          family: "Black Forest Labs",
          type: "image",
        },
      ],
    })
  })
}
