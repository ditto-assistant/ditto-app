import { route } from "../lib/router"

type SimulatorModelOptions = {
  name: string
  displayName: string
  provider: string
  family: string
  flavor: string
  speed: number
  intelligence: number
  creativity: number
  stamina: number
  inputCost: number
  outputCost: number
  supportsTools?: boolean
  attachableImageCount?: number
  maxReasoningLevel?: number
}

const makeModel = (options: SimulatorModelOptions) => ({
  id: options.name,
  name: options.name,
  displayName: options.displayName,
  description: `${options.displayName} simulator model.`,
  version: "simulator",
  provider: options.provider,
  modelFamily: options.family.toLowerCase().replaceAll(" ", "-"),
  modelFamilyDisplayName: options.family,
  modelFlavor: options.flavor,
  speedLevel: options.speed,
  intelligenceLevel: options.intelligence,
  creativityLevel: options.creativity,
  staminaLevel: options.stamina,
  characterClass: "Generalist",
  personality: "Reliable and concise",
  specialAbility: "Simulator responses",
  strengths: "Fast local development",
  weaknesses: "Not connected to live model providers",
  avatarStyle: "default",
  minimumTier: 0,
  supportsTools: options.supportsTools ?? true,
  isDateTagged: false,
  isDisabled: false,
  attachableImageCount: options.attachableImageCount ?? 4,
  costPerMillionInputTokens: options.inputCost,
  costPerMillionOutputTokens: options.outputCost,
  maxReasoningLevel: options.maxReasoningLevel ?? 0,
})

const MODELS = {
  families: [
    {
      name: "GPT-6",
      provider: "openai",
      flavors: [
        makeModel({
          name: "openai/gpt-6-luna",
          displayName: "GPT-6 Luna",
          provider: "OpenAI",
          family: "GPT-6",
          flavor: "Luna",
          speed: 10,
          intelligence: 9,
          creativity: 8,
          stamina: 10,
          inputCost: 0.1,
          outputCost: 0.5,
          maxReasoningLevel: 5,
        }),
      ],
    },
    {
      name: "GPT-5.6",
      provider: "openai",
      flavors: [
        makeModel({
          name: "openai/gpt-5.6-luna",
          displayName: "GPT-5.6 Luna",
          provider: "OpenAI",
          family: "GPT-5.6",
          flavor: "Luna",
          speed: 10,
          intelligence: 9,
          creativity: 8,
          stamina: 10,
          inputCost: 1,
          outputCost: 6,
          maxReasoningLevel: 5,
        }),
      ],
    },
    {
      name: "Claude 3.5",
      provider: "anthropic",
      flavors: [
        makeModel({
          name: "claude-3-5-sonnet-v2",
          displayName: "Claude 3.5 Sonnet",
          provider: "Anthropic",
          family: "Claude 3.5",
          flavor: "Sonnet",
          speed: 7,
          intelligence: 9,
          creativity: 8,
          stamina: 8,
          inputCost: 3,
          outputCost: 15,
        }),
        makeModel({
          name: "claude-3-5-haiku",
          displayName: "Claude 3.5 Haiku",
          provider: "Anthropic",
          family: "Claude 3.5",
          flavor: "Haiku",
          speed: 10,
          intelligence: 7,
          creativity: 7,
          stamina: 7,
          inputCost: 0.8,
          outputCost: 4,
        }),
      ],
    },
    {
      name: "Gemini 2.5",
      provider: "google",
      flavors: [
        makeModel({
          name: "gemini-2.5-flash",
          displayName: "Gemini 2.5 Flash",
          provider: "Google",
          family: "Gemini 2.5",
          flavor: "Flash",
          speed: 10,
          intelligence: 8,
          creativity: 7,
          stamina: 9,
          inputCost: 0.3,
          outputCost: 2.5,
        }),
      ],
    },
    {
      name: "GPT-4o",
      provider: "openai",
      flavors: [
        makeModel({
          name: "gpt-4o",
          displayName: "GPT-4o",
          provider: "OpenAI",
          family: "GPT-4o",
          flavor: "Standard",
          speed: 8,
          intelligence: 8,
          creativity: 8,
          stamina: 8,
          inputCost: 2.5,
          outputCost: 10,
        }),
        makeModel({
          name: "gpt-4o-mini",
          displayName: "GPT-4o Mini",
          provider: "OpenAI",
          family: "GPT-4o",
          flavor: "Mini",
          speed: 10,
          intelligence: 6,
          creativity: 7,
          stamina: 7,
          inputCost: 0.15,
          outputCost: 0.6,
        }),
      ],
    },
  ],
}

const AVAILABLE_MODELS = {
  models: MODELS.families.flatMap((family) =>
    family.flavors.map((model) => ({
      ...model,
      family: family.name,
    }))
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
      services: MODELS.families.flatMap((family) =>
        family.flavors.map((model) => ({
          id: model.name,
          name: model.displayName,
          family: family.name,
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
