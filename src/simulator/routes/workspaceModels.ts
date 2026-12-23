/**
 * Native provider model catalogs (`GET /api/v5/models/:provider`) for the
 * providers Settings → Models and the model picker browse directly: OpenAI,
 * Anthropic, Chutes, Engy, Instant and Google AI Studio. Shaped like
 * OpenRouterModelsResponseSchema, the schema useProviderModelsInfinite and
 * modelServices parse with.
 */
import { failure, route, type SimulatorRoute } from "./router"

type NativeProvider =
  | "openai"
  | "anthropic"
  | "chutes"
  | "engy"
  | "instant"
  | "google-ai"

interface CatalogModel {
  id: string
  canonicalSlug: string
  name: string
  created: number
  description: string
  contextLength: number
  maxCompletionTokens: number
  inputModalities: string[]
  outputModalities: string[]
  supportedParameters: string[]
  reasoning?: { supportedEfforts: string[]; defaultEffort: string }
  pricing: { prompt: string; completion: string; request: string }
  free: boolean
  recommended: boolean
  zeroDataRetentionSupported: boolean
}

const LABELS: Record<NativeProvider, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  chutes: "Chutes",
  engy: "Engy",
  instant: "Instant",
  "google-ai": "Google AI Studio",
}

/** Per-token USD prices from per-million list prices. */
const price = (inputPerMillion: number, outputPerMillion: number) => ({
  prompt: String(inputPerMillion / 1_000_000),
  completion: String(outputPerMillion / 1_000_000),
  request: "",
})

const effort = (
  defaultEffort: string,
  efforts = ["low", "medium", "high"]
) => ({
  supportedEfforts: efforts,
  defaultEffort,
})

const model = (
  provider: NativeProvider,
  slug: string,
  fields: Omit<CatalogModel, "id" | "canonicalSlug" | "outputModalities"> & {
    outputModalities?: string[]
  }
): CatalogModel => ({
  id: `${provider}/${slug}`,
  canonicalSlug: slug,
  outputModalities: ["text"],
  ...fields,
})

export const NATIVE_PROVIDER_MODELS: Record<NativeProvider, CatalogModel[]> = {
  openai: [
    model("openai", "gpt-5.6-luna", {
      name: "GPT-5.6 Luna",
      created: 1800000000,
      description:
        "OpenAI's fast everyday model with vision and tool use. A strong default for chat and agents.",
      contextLength: 128000,
      maxCompletionTokens: 32000,
      inputModalities: ["text", "image", "file"],
      supportedParameters: ["tools", "reasoning"],
      reasoning: effort("medium"),
      pricing: price(1, 6),
      free: false,
      recommended: true,
      zeroDataRetentionSupported: false,
    }),
    model("openai", "gpt-6-luna", {
      name: "GPT-6 Luna",
      created: 1806000000,
      description:
        "OpenAI's newest general model, tuned for long agentic tasks and careful tool calls.",
      contextLength: 400000,
      maxCompletionTokens: 128000,
      inputModalities: ["text", "image", "file"],
      supportedParameters: ["tools", "reasoning", "structured_outputs"],
      reasoning: effort("medium", ["minimal", "low", "medium", "high"]),
      pricing: price(2.5, 15),
      free: false,
      recommended: true,
      zeroDataRetentionSupported: false,
    }),
    model("openai", "gpt-5.5", {
      name: "GPT-5.5",
      created: 1790000000,
      description:
        "High-capability reasoning model for hard analysis, planning and code review.",
      contextLength: 1050000,
      maxCompletionTokens: 128000,
      inputModalities: ["text", "image", "audio", "file"],
      supportedParameters: ["tools", "reasoning"],
      reasoning: effort("high"),
      pricing: price(30, 180),
      free: false,
      recommended: false,
      zeroDataRetentionSupported: false,
    }),
    model("openai", "gpt-5.4-mini", {
      name: "GPT-5.4 Mini",
      created: 1775000000,
      description:
        "Small, quick and inexpensive. Good for titles, summaries and structured output.",
      contextLength: 400000,
      maxCompletionTokens: 64000,
      inputModalities: ["text", "image"],
      supportedParameters: ["tools", "reasoning", "structured_outputs"],
      reasoning: effort("low", ["minimal", "low", "medium"]),
      pricing: price(0.25, 2),
      free: false,
      recommended: false,
      zeroDataRetentionSupported: false,
    }),
    model("openai", "gpt-5.4-nano", {
      name: "GPT-5.4 Nano",
      created: 1774000000,
      description: "The lightest OpenAI model, for classification and routing.",
      contextLength: 128000,
      maxCompletionTokens: 16000,
      inputModalities: ["text"],
      supportedParameters: ["tools"],
      pricing: price(0.05, 0.4),
      free: false,
      recommended: false,
      zeroDataRetentionSupported: false,
    }),
  ],
  anthropic: [
    model("anthropic", "claude-sonnet-4.6", {
      name: "Claude Sonnet 4.6",
      created: 1780000000,
      description:
        "Balanced Claude model for writing, research and everyday coding.",
      contextLength: 200000,
      maxCompletionTokens: 64000,
      inputModalities: ["text", "image", "file"],
      supportedParameters: ["tools", "reasoning"],
      reasoning: effort("medium"),
      pricing: price(3, 15),
      free: false,
      recommended: false,
      zeroDataRetentionSupported: false,
    }),
    model("anthropic", "claude-opus-5", {
      name: "Claude Opus 5",
      created: 1804000000,
      description:
        "Anthropic's most capable model, for long agentic coding sessions and deep research.",
      contextLength: 1000000,
      maxCompletionTokens: 128000,
      inputModalities: ["text", "image", "file"],
      supportedParameters: ["tools", "reasoning"],
      reasoning: effort("high", ["low", "medium", "high", "max"]),
      pricing: price(5, 25),
      free: false,
      recommended: true,
      zeroDataRetentionSupported: false,
    }),
    model("anthropic", "claude-sonnet-5", {
      name: "Claude Sonnet 5",
      created: 1802000000,
      description:
        "Fast frontier Claude model. The default for Claude Code through the Router.",
      contextLength: 1000000,
      maxCompletionTokens: 64000,
      inputModalities: ["text", "image", "file"],
      supportedParameters: ["tools", "reasoning"],
      reasoning: effort("medium"),
      pricing: price(3, 15),
      free: false,
      recommended: true,
      zeroDataRetentionSupported: false,
    }),
    model("anthropic", "claude-haiku-4.5", {
      name: "Claude Haiku 4.5",
      created: 1760000000,
      description:
        "Quick, low-cost Claude for asides, summaries and high-volume tool rounds.",
      contextLength: 200000,
      maxCompletionTokens: 64000,
      inputModalities: ["text", "image"],
      supportedParameters: ["tools", "reasoning"],
      reasoning: effort("low"),
      pricing: price(1, 5),
      free: false,
      recommended: false,
      zeroDataRetentionSupported: false,
    }),
  ],
  chutes: [
    model("chutes", "Qwen/Qwen3-32B-TEE", {
      name: "Qwen3 32B",
      created: 1765000000,
      description:
        "Open-weight Qwen model served inside a trusted execution environment.",
      contextLength: 128000,
      maxCompletionTokens: 32000,
      inputModalities: ["text"],
      supportedParameters: ["tools"],
      pricing: price(0.08, 0.24),
      free: false,
      recommended: false,
      zeroDataRetentionSupported: true,
    }),
    model("chutes", "moonshotai/Kimi-K2.6-TEE", {
      name: "Kimi K2.6",
      created: 1795000000,
      description:
        "Moonshot's agentic coding model on confidential hardware. Prompts are never stored.",
      contextLength: 256000,
      maxCompletionTokens: 64000,
      inputModalities: ["text", "image"],
      supportedParameters: ["tools", "reasoning"],
      reasoning: effort("medium"),
      pricing: price(0.6, 2.5),
      free: false,
      recommended: true,
      zeroDataRetentionSupported: true,
    }),
    model("chutes", "deepseek-ai/DeepSeek-V3.2-TEE", {
      name: "DeepSeek V3.2",
      created: 1785000000,
      description:
        "DeepSeek's efficient long-context model for reasoning and code, served in a TEE.",
      contextLength: 164000,
      maxCompletionTokens: 64000,
      inputModalities: ["text"],
      supportedParameters: ["tools", "reasoning"],
      reasoning: effort("medium"),
      pricing: price(0.28, 0.42),
      free: false,
      recommended: false,
      zeroDataRetentionSupported: true,
    }),
    model("chutes", "zai-org/GLM-5.2-TEE", {
      name: "GLM 5.2",
      created: 1792000000,
      description:
        "Z.ai's open agent model with strong tool use, on confidential hardware.",
      contextLength: 208192,
      maxCompletionTokens: 32000,
      inputModalities: ["text"],
      supportedParameters: ["tools", "reasoning"],
      reasoning: effort("medium"),
      pricing: price(0.6, 2.2),
      free: false,
      recommended: false,
      zeroDataRetentionSupported: true,
    }),
  ],
  engy: [
    model("engy", "glm-5.2", {
      name: "GLM 5.2",
      created: 1792000000,
      description:
        "Z.ai's open agent model, billed in Ditto credits or through your Engy key.",
      contextLength: 208192,
      maxCompletionTokens: 32000,
      inputModalities: ["text"],
      supportedParameters: ["tools", "reasoning_effort"],
      reasoning: effort("medium"),
      pricing: price(0.68, 1.5),
      free: false,
      recommended: false,
      zeroDataRetentionSupported: true,
    }),
    model("engy", "qwen3.8-27b", {
      name: "Qwen3.8 27B",
      created: 1798000000,
      description:
        "Compact vision-capable Qwen with a one million token window.",
      contextLength: 1000000,
      maxCompletionTokens: 32000,
      inputModalities: ["text", "image"],
      supportedParameters: ["tools", "reasoning_effort"],
      reasoning: effort("low"),
      pricing: price(0.045, 0.32),
      free: false,
      recommended: false,
      zeroDataRetentionSupported: true,
    }),
    model("engy", "glm-5.3-flash", {
      name: "GLM 5.3 Flash",
      created: 1805000000,
      description:
        "Fast GLM for titles, routing and short replies. Always reasons briefly.",
      contextLength: 128000,
      maxCompletionTokens: 16000,
      inputModalities: ["text"],
      supportedParameters: ["tools", "reasoning_effort"],
      reasoning: effort("low", ["low", "medium"]),
      pricing: price(0.07, 0.4),
      free: false,
      recommended: true,
      zeroDataRetentionSupported: true,
    }),
    model("engy", "kimi-k2.6", {
      name: "Kimi K2.6",
      created: 1795000000,
      description: "Moonshot's agentic coding model with zero data retention.",
      contextLength: 256000,
      maxCompletionTokens: 64000,
      inputModalities: ["text", "image"],
      supportedParameters: ["tools", "reasoning_effort"],
      reasoning: effort("medium"),
      pricing: price(0.6, 2.5),
      free: false,
      recommended: false,
      zeroDataRetentionSupported: true,
    }),
  ],
  // Simulator fixture only. Instant names GLM 5.3 Flash Uncensored as its
  // model publicly (@thinkinstant); the native id and prices here are not
  // read from Instant's catalog, which needs a key.
  instant: [
    model("instant", "glm-5.3-flash-uncensored", {
      name: "GLM 5.3 Flash Uncensored",
      created: 1790000000,
      description:
        "Instant's uncensored GLM model on Bittensor SN46, charged to your Instant key.",
      contextLength: 131072,
      maxCompletionTokens: 16384,
      inputModalities: ["text"],
      supportedParameters: ["tools"],
      pricing: { prompt: "", completion: "", request: "" },
      free: false,
      recommended: false,
      zeroDataRetentionSupported: false,
    }),
  ],
  "google-ai": [
    model("google-ai", "gemini-2.5-flash", {
      name: "Gemini 2.5 Flash",
      created: 1750000000,
      description:
        "Google's fast multimodal model with a one million token window.",
      contextLength: 1048576,
      maxCompletionTokens: 65536,
      inputModalities: ["text", "image", "file"],
      supportedParameters: ["tools", "reasoning_effort"],
      reasoning: effort("medium"),
      pricing: price(0.3, 2.5),
      free: false,
      recommended: false,
      zeroDataRetentionSupported: false,
    }),
    model("google-ai", "gemini-3.1-pro-preview", {
      name: "Gemini 3.1 Pro Preview",
      created: 1801000000,
      description:
        "Google's strongest reasoning model for long documents, video and code.",
      contextLength: 1048576,
      maxCompletionTokens: 65536,
      inputModalities: ["text", "image", "audio", "file"],
      supportedParameters: ["tools", "reasoning_effort"],
      reasoning: effort("high"),
      pricing: price(2, 12),
      free: false,
      recommended: true,
      zeroDataRetentionSupported: false,
    }),
    model("google-ai", "gemini-3.1-flash-lite", {
      name: "Gemini 3.1 Flash Lite",
      created: 1799000000,
      description:
        "Google's cheapest multimodal model, quick enough for every aside.",
      contextLength: 1048576,
      maxCompletionTokens: 65536,
      inputModalities: ["text", "image", "audio", "file"],
      supportedParameters: ["tools", "reasoning_effort"],
      reasoning: effort("low"),
      pricing: price(0.1, 0.4),
      free: false,
      recommended: true,
      zeroDataRetentionSupported: false,
    }),
    model("google-ai", "gemini-2.5-pro", {
      name: "Gemini 2.5 Pro",
      created: 1748000000,
      description: "Google's previous flagship, still strong on long context.",
      contextLength: 1048576,
      maxCompletionTokens: 65536,
      inputModalities: ["text", "image", "audio", "file"],
      supportedParameters: ["tools", "reasoning_effort"],
      reasoning: effort("medium"),
      pricing: price(1.25, 10),
      free: false,
      recommended: false,
      zeroDataRetentionSupported: false,
    }),
  ],
}

const isNativeProvider = (value: string): value is NativeProvider =>
  Object.hasOwn(LABELS, value)

function catalogResponse(provider: NativeProvider, query: URLSearchParams) {
  const q = query.get("q")?.toLowerCase() ?? ""
  const page = Math.max(Number(query.get("page") || "1"), 1)
  const pageSize = Math.max(Number(query.get("pageSize") || "50"), 1)
  const inputModality = query.get("inputModality")
  const capability = query.get("capability")
  const pricing = query.get("pricing")
  const minContext = Number(query.get("minContextLength") || "0")
  const catalog = NATIVE_PROVIDER_MODELS[provider]
  const filtered = catalog.filter((m) => {
    if (
      q &&
      !(
        m.id.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q)
      )
    )
      return false
    if (inputModality && !m.inputModalities.includes(inputModality))
      return false
    if (capability && !m.supportedParameters.includes(capability)) return false
    if (pricing === "free" && !m.free) return false
    if (pricing === "paid" && m.free) return false
    if (query.get("zdr") === "true" && !m.zeroDataRetentionSupported)
      return false
    return !(minContext > 0 && m.contextLength < minContext)
  })
  const sorted = [...filtered].sort((a, b) =>
    query.get("sort") === "release_asc"
      ? a.created - b.created
      : b.created - a.created
  )
  const offset = (page - 1) * pageSize
  const count = (predicate: (m: CatalogModel) => boolean) =>
    sorted.filter(predicate).length
  const withInput = (modality: string) =>
    count((m) => m.inputModalities.includes(modality))
  const reasoning = count((m) =>
    m.supportedParameters.some((p) => p.startsWith("reasoning"))
  )
  return {
    models: sorted.slice(offset, offset + pageSize),
    recommendedModelIds: sorted.filter((m) => m.recommended).map((m) => m.id),
    filterOptions: {
      providers: [
        { id: provider, label: LABELS[provider], count: sorted.length },
      ],
      inputModalities: [
        { id: "text", label: "Text", count: withInput("text") },
        { id: "image", label: "Image", count: withInput("image") },
        { id: "audio", label: "Audio", count: withInput("audio") },
        { id: "file", label: "File", count: withInput("file") },
      ].filter((option) => option.count > 0),
      supportedParameters: [
        {
          id: "tools",
          label: "Tools",
          count: count((m) => m.supportedParameters.includes("tools")),
        },
        { id: "reasoning", label: "Reasoning", count: reasoning },
      ].filter((option) => option.count > 0),
      flags: [
        {
          id: "recommended",
          label: "Ditto picks",
          count: count((m) => m.recommended),
        },
        { id: "image", label: "Image input", count: withInput("image") },
        { id: "reasoning", label: "Reasoning", count: reasoning },
        {
          id: "zero_data_retention",
          label: "Zero data retention",
          count: count((m) => m.zeroDataRetentionSupported),
        },
      ].filter((flag) => flag.count > 0),
    },
    page,
    nextPage: offset + pageSize < sorted.length ? page + 1 : 0,
    prevPage: page > 1 ? page - 1 : 0,
    pageSize,
  }
}

export const workspaceModelRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/models/:provider", ({ params, query }) =>
    isNativeProvider(params.provider)
      ? catalogResponse(params.provider, query)
      : failure(404, `No model catalog for ${params.provider}`)
  ),
]
