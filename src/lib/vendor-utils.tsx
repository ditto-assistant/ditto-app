import { Bolt, Microchip } from "lucide-solid"
import { JSXElement } from "solid-js"
import {
  SiAnthropic,
  SiGemini,
  SiGoogle,
  SiGrok,
  SiKimi,
  SiMistral,
  SiMoonshot,
  SiOpenai,
  SiX,
} from "@/lib/brand-icons"
import { cn } from "@/lib/utils"
import { Vendor } from "@/types/llm"

export const VENDOR_COLORS: Record<Vendor, string> = {
  google: "#4285F4",
  openai: "#00A67E",
  anthropic: "#5436DA",
  mistral: "#7A88FF",
  meta: "#0668E1",
  cerebras: "#FF4B4B",
  xai: "#000000",
  moonshotai: "#1E3A5F",
}

// Model-specific icons keyed by model name prefix (lowercased).
// Checked before falling back to the vendor icon.
const MODEL_ICONS: Record<string, (props: { class?: string }) => JSXElement> = {
  gemini: (p) => <SiGemini {...p} />,
  grok: (p) => <SiGrok {...p} />,
  kimi: (p) => <SiKimi {...p} />,
}

// Strip "provider/" prefix from model names like "google/gemini-3-flash-preview"
function stripProviderPrefix(name: string): string {
  const slashIdx = name.indexOf("/")
  return slashIdx >= 0 ? name.substring(slashIdx + 1) : name
}

// Map model name prefixes to vendors for getIconByModelName fallback
const MODEL_NAME_TO_VENDOR: [string, Vendor][] = [
  ["gpt", "openai"],
  ["o1", "openai"],
  ["o3", "openai"],
  ["o4", "openai"],
  ["chatgpt", "openai"],
  ["claude", "anthropic"],
  ["gemini", "google"],
  ["grok", "xai"],
  ["kimi", "moonshotai"],
  ["mistral", "mistral"],
  ["codestral", "mistral"],
  ["llama", "meta"],
]

/** Return the best icon for a model, falling back to its vendor icon. */
export const getModelIcon = (
  modelName: string,
  vendor: Vendor,
  className?: string
): JSXElement | null => {
  const props = { class: cn("w-full h-full", className) }
  const name = stripProviderPrefix(modelName.toLowerCase())
  for (const [prefix, icon] of Object.entries(MODEL_ICONS)) {
    if (name.startsWith(prefix)) return icon(props)
  }
  return getVendorIcon(vendor, className)
}

/**
 * Get an icon using only the model name string (no vendor/query required).
 * Infers the vendor from the model name prefix. Ideal for contexts where
 * the model name is available but provider info requires an async lookup.
 */
export const getIconByModelName = (
  modelName: string,
  className?: string
): JSXElement | null => {
  const props = { class: cn("w-full h-full", className) }
  const name = stripProviderPrefix(modelName.toLowerCase())

  // Check model-specific icons first (gemini, grok, kimi)
  for (const [prefix, icon] of Object.entries(MODEL_ICONS)) {
    if (name.startsWith(prefix)) return icon(props)
  }

  // Infer vendor from model name prefix
  for (const [prefix, vendor] of MODEL_NAME_TO_VENDOR) {
    if (name.startsWith(prefix)) return getVendorIcon(vendor, className)
  }

  return null
}

const getVendorIcon = (
  vendor: Vendor,
  className?: string
): JSXElement | null => {
  const props = { class: cn("w-full h-full", className) }
  switch (vendor) {
    case "google":
      return <SiGoogle {...props} />
    case "openai":
      return <SiOpenai {...props} />
    case "anthropic":
      return <SiAnthropic {...props} />
    case "xai":
      return <SiX {...props} />
    case "mistral":
      return <SiMistral {...props} />
    case "meta":
      return <Bolt {...props} />
    case "cerebras":
      return <Microchip {...props} />
    case "moonshotai":
      return <SiMoonshot {...props} />
    default:
      return null
  }
}
