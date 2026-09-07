import { route } from "../lib/router"

type SimulatorModelOptions = {
  name: string
  displayName: string
  provider: string
  family: string
  flavor: string
  /** Product line + generation for the model index (CONTRACT R2.1). */
  line: string
  generation: string
  tierRank?: number
  speed: number
  intelligence: number
  creativity: number
  stamina: number
  inputCost: number
  outputCost: number
  supportsTools?: boolean
  attachableImageCount?: number
  maxReasoningLevel?: number
  releaseTimestamp?: number
}

const makeModelIndex = (options: SimulatorModelOptions) => {
  const vendor = options.provider.toLowerCase()
  const base = options.name.includes("/")
    ? options.name
    : `${vendor}/${options.name}`
  const tier = options.flavor === "Standard" ? "" : options.flavor
  return {
    canonicalId: base.toLowerCase(),
    vendor,
    line: options.line,
    familyKey: `${vendor}/${options.line.toLowerCase()}-${options.generation}`,
    familyLabel: options.family,
    generation: options.generation,
    tier: tier.toLowerCase().replaceAll(" ", "-"),
    tierLabel: tier,
    tierRank: options.tierRank ?? 0,
    variants: [] as string[],
    size: "",
    snapshot: "",
    confidential: false,
    openWeights: false,
    displayName: options.displayName,
  }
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
  releaseTimestamp: options.releaseTimestamp,
  index: makeModelIndex(options),
})

const MODELS = {
  families: [
    {
      name: "GPT-5.6",
      provider: "openai",
      flavors: [
        makeModel({
          name: "openai/gpt-5.6-luna",
          line: "GPT",
          generation: "5.6",
          tierRank: 1,
          releaseTimestamp: 1800000000,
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
          line: "Claude",
          generation: "3.5",
          tierRank: 2,
          releaseTimestamp: 1730000000,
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
          line: "Claude",
          generation: "3.5",
          tierRank: 1,
          releaseTimestamp: 1730000000,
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
          line: "Gemini",
          generation: "2.5",
          tierRank: 2,
          releaseTimestamp: 1750000000,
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
          line: "GPT",
          generation: "4o",
          tierRank: 3,
          releaseTimestamp: 1715000000,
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
          line: "GPT",
          generation: "4o",
          tierRank: 2,
          releaseTimestamp: 1720000000,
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

const MODEL_INDEX = {
  lines: ["GPT", "Claude", "Gemini"].map((line) => {
    const models = AVAILABLE_MODELS.models.filter(
      (model) => model.index.line === line
    )
    const familyKeys = Array.from(
      new Set(models.map((model) => model.index.familyKey))
    )
    const families = familyKeys.map((familyKey) => {
      const familyModels = models.filter(
        (model) => model.index.familyKey === familyKey
      )
      return {
        familyKey,
        familyLabel: familyModels[0].index.familyLabel,
        generation: familyModels[0].index.generation,
        latestRelease: Math.max(
          ...familyModels.map((model) => model.releaseTimestamp ?? 0)
        ),
        models: familyModels
          .sort((a, b) => b.index.tierRank - a.index.tierRank)
          .map((model) => ({
            canonicalId: model.index.canonicalId,
            displayName: model.index.displayName,
            tier: model.index.tier,
            tierLabel: model.index.tierLabel,
            tierRank: model.index.tierRank,
            variants: model.index.variants,
            size: model.index.size,
            confidential: model.index.confidential,
            releaseTimestamp: model.releaseTimestamp ?? null,
            providers: [{ provider: "openrouter", id: model.name }],
          })),
      }
    })
    families.sort((a, b) => b.latestRelease - a.latestRelease)
    return {
      line,
      vendor: models[0]?.index.vendor ?? line.toLowerCase(),
      openWeights: false,
      latestRelease: Math.max(
        ...families.map((family) => family.latestRelease)
      ),
      families,
    }
  }),
}

export function registerModelRoutes() {
  route("GET", "/api/v4/models", () => {
    return Response.json(MODELS)
  })

  route("GET", "/api/v5/models/index", () => {
    return Response.json(MODEL_INDEX)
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
