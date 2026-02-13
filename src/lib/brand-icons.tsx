// AI provider brand icons from @lobehub/icons-static-svg
// This provides official, high-quality SVG logos for all major AI providers
// See: https://github.com/lobehub/lobe-icons

import { JSX, splitProps } from "solid-js"

interface IconProps extends JSX.ImgHTMLAttributes<HTMLImageElement> {
  size?: number | string
}

// Helper to create icon components from lobe-icons SVG URLs
// These are monochrome logos that use currentColor, but since we load them as <img>,
// we need to use CSS filters to invert them in dark mode
function createLobeIcon(iconSlug: string) {
  return (props: IconProps) => {
    const [local, rest] = splitProps(props, ["size", "class"])
    const size = local.size ?? "1em"

    return (
      <img
        src={`https://unpkg.com/@lobehub/icons-static-svg@1.79.0/icons/${iconSlug}.svg`}
        width={size}
        height={size}
        class={`${local.class || ""} dark:invert`}
        style={{ display: "inline-block", "vertical-align": "middle" }}
        alt={`${iconSlug} logo`}
        {...rest}
      />
    )
  }
}

// Export AI provider icons (companies)
export const SiOpenai = createLobeIcon("openai")
export const SiAnthropic = createLobeIcon("anthropic")
export const SiGoogle = createLobeIcon("google")
export const SiX = createLobeIcon("xai")
export const SiMistral = createLobeIcon("mistral")
export const SiMoonshot = createLobeIcon("moonshot")

// Export AI model icons (products)
export const SiGemini = createLobeIcon("gemini")
export const SiKimi = createLobeIcon("kimi")
export const SiGrok = createLobeIcon("grok") // xAI's Grok model
