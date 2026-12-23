import { Bolt, Microchip } from "lucide-solid"

import {
  SiAnthropic,
  SiBytedance,
  SiChutes,
  SiDeepseek,
  SiDittoRouter,
  SiEngy,
  SiGemini,
  SiGM,
  SiGoogle,
  SiGrok,
  SiInception,
  SiInstant,
  SiKimi,
  SiMistral,
  SiMoonshot,
  SiNvidia,
  SiOpenai,
  SiOpenrouter,
  SiQwen,
  SiQwenCloud,
  SiX,
  SiZhipu,
} from "@/lib/brand-icons"
import { isAutoModel } from "@/lib/autoModel"
import { cn } from "@/lib/utils"
import { Vendor } from "@/types/llm"
import type { JSX } from "@solidjs/web"

export const VENDOR_COLORS: Record<string, string> = {
  google: "#4285F4",
  "google-ai": "#4285F4",
  openai: "#00A67E",
  anthropic: "#5436DA",
  mistral: "#7A88FF",
  mistralai: "#7A88FF",
  meta: "#0668E1",
  cerebras: "#FF4B4B",
  xai: "#7A7A7A",
  moonshotai: "#2E5A8F",
  qwen: "#6F3AFA",
  // Official QwenCloud brand violet from the qwencloud.com header SVG.
  qwencloud: "#4F21FF",
  deepseek: "#4D6BFE",
  nvidia: "#76B900",
  bytedance: "#325AB4",
  inception: "#FF6B35",
  zhipu: "#3B82F6",
  gm: "#0F8A7A",
  chutes: "#63D297",
  engy: "#F5511E",
  // Instant brand blue (instantnetwork.ai brand tokens, --instant-blue).
  instant: "#1C2E83",
  openrouter: "#7C6F64",
}

// Icons for specific model families (checked before vendor fallback)
const MODEL_ICONS: Record<string, (props: { class?: string }) => JSX.Element> =
  {
    gemini: (p) => <SiGemini {...p} />,
    grok: (p) => <SiGrok {...p} />,
    kimi: (p) => <SiKimi {...p} />,
  }

// Vendor icons by vendor ID
const VENDOR_ICONS: Record<string, (props: { class?: string }) => JSX.Element> =
  {
    google: (p) => <SiGoogle {...p} />,
    "google-ai": (p) => <SiGoogle {...p} />,
    openai: (p) => <SiOpenai {...p} />,
    anthropic: (p) => <SiAnthropic {...p} />,
    xai: (p) => <SiX {...p} />,
    mistral: (p) => <SiMistral {...p} />,
    mistralai: (p) => <SiMistral {...p} />,
    meta: (p) => <Bolt {...p} />,
    cerebras: (p) => <Microchip {...p} />,
    moonshotai: (p) => <SiMoonshot {...p} />,
    qwen: (p) => <SiQwen {...p} />,
    qwencloud: (p) => <SiQwenCloud {...p} />,
    deepseek: (p) => <SiDeepseek {...p} />,
    nvidia: (p) => <SiNvidia {...p} />,
    bytedance: (p) => <SiBytedance {...p} />,
    inception: (p) => <SiInception {...p} />,
    zhipu: (p) => <SiZhipu {...p} />,
    gm: (p) => <SiGM {...p} />,
    chutes: (p) => <SiChutes {...p} />,
    engy: (p) => <SiEngy {...p} />,
    instant: (p) => <SiInstant {...p} />,
    openrouter: (p) => <SiOpenrouter {...p} />,
  }

// Infer vendor from model name when vendor is not provided
const MODEL_NAME_TO_VENDOR: [string, Vendor][] = [
  ["gpt", "openai"],
  ["o1", "openai"],
  ["o3", "openai"],
  ["o4", "openai"],
  ["chatgpt", "openai"],
  ["claude", "anthropic"],
  ["gemini", "google"],
  ["google-ai/", "google-ai"],
  ["grok", "xai"],
  ["kimi", "moonshotai"],
  ["magistral", "mistral"],
  ["mistral", "mistral"],
  ["ministral", "mistral"],
  ["pixtral", "mistral"],
  ["voxtral", "mistral"],
  ["codestral", "mistral"],
  ["llama", "meta"],
  ["qwencloud", "qwencloud"],
  ["qwen", "qwen"],
  ["deepseek", "deepseek"],
  ["nemotron", "nvidia"],
  ["nvidia", "nvidia"],
  ["doubao", "bytedance"],
  ["seed", "bytedance"],
  ["inception", "inception"],
  ["glm", "zhipu"],
  ["chatglm", "zhipu"],
  ["gm/", "gm"],
  ["chutes/", "chutes"],
  ["engy/", "engy"],
  ["instant/", "instant"],
  ["openrouter/", "openrouter"],
]

/**
 * Get the best icon for a model.
 *
 * Resolution order:
 * 0. Auto (`ditto/auto`, any level) is always the Ditto Router mark. Auto's
 *    details carry its base model's provider, so the vendor must not decide it.
 * 1. Model-specific icon (gemini, grok, kimi) based on model name
 * 2. Vendor icon from `vendor` param (if provided)
 * 3. Vendor icon inferred from model name prefix (if vendor not provided)
 *
 * Handles both display names ("Gemini 3 Flash Preview") and
 * model IDs ("google/gemini-3-flash-preview"). Pass `modelId` when
 * `modelName` is a display name, so Auto is recognised by its id.
 */
export const getModelIcon = (
  modelName: string,
  vendor?: Vendor | string,
  className?: string,
  modelId?: string
): JSX.Element | null => {
  const props = { class: cn("w-full h-full", className) }

  if (isAutoModel(modelId) || isAutoModel(modelName)) {
    return <SiDittoRouter {...props} />
  }

  // Strip "provider/" prefix (e.g. "google/gemini-3-flash" → "gemini-3-flash")
  const raw = modelName.toLowerCase()
  const slashIdx = raw.indexOf("/")
  const name = slashIdx >= 0 ? raw.substring(slashIdx + 1) : raw

  // 1. Check model-specific icons
  for (const [prefix, icon] of Object.entries(MODEL_ICONS)) {
    if (name.startsWith(prefix)) return icon(props)
  }

  // 2. Use vendor if provided
  if (vendor && VENDOR_ICONS[vendor]) {
    return VENDOR_ICONS[vendor](props)
  }

  // 3. Infer vendor from model name (preserve explicit qwencloud/ prefix before
  // falling back to the stripped model name, which starts with "qwen").
  if (raw.startsWith("qwencloud/") && name) {
    return VENDOR_ICONS.qwencloud(props)
  }
  for (const [prefix, v] of MODEL_NAME_TO_VENDOR) {
    if (name.startsWith(prefix)) return VENDOR_ICONS[v]?.(props) ?? null
  }

  return null
}
