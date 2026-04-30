// AI provider brand icons from @lobehub/icons-static-svg (installed locally)
// See: https://github.com/lobehub/lobe-icons
// Inlined as raw SVG so `fill="currentColor"` inherits the text color,
// automatically adapting to light/dark mode without CSS filter hacks.

import anthropicSvg from "@lobehub/icons-static-svg/icons/anthropic.svg?raw"
import appleSvg from "@lobehub/icons-static-svg/icons/apple.svg?raw"
import bytedanceSvg from "@lobehub/icons-static-svg/icons/bytedance.svg?raw"
import claudeSvg from "@lobehub/icons-static-svg/icons/claude.svg?raw"
import cursorSvg from "@lobehub/icons-static-svg/icons/cursor.svg?raw"
import deepseekSvg from "@lobehub/icons-static-svg/icons/deepseek.svg?raw"
import geminiSvg from "@lobehub/icons-static-svg/icons/gemini.svg?raw"
import githubSvg from "@lobehub/icons-static-svg/icons/github.svg?raw"
import googleSvg from "@lobehub/icons-static-svg/icons/google.svg?raw"
import grokSvg from "@lobehub/icons-static-svg/icons/grok.svg?raw"
import inceptionSvg from "@lobehub/icons-static-svg/icons/inception.svg?raw"
import kimiSvg from "@lobehub/icons-static-svg/icons/kimi.svg?raw"
import mistralSvg from "@lobehub/icons-static-svg/icons/mistral.svg?raw"
import moonshotSvg from "@lobehub/icons-static-svg/icons/moonshot.svg?raw"
import nvidiaSvg from "@lobehub/icons-static-svg/icons/nvidia.svg?raw"
import openaiSvg from "@lobehub/icons-static-svg/icons/openai.svg?raw"
import qwenSvg from "@lobehub/icons-static-svg/icons/qwen.svg?raw"
import xaiSvg from "@lobehub/icons-static-svg/icons/xai.svg?raw"
import zhipuSvg from "@lobehub/icons-static-svg/icons/zhipu.svg?raw"
import { type JSX, splitProps } from "solid-js"

interface IconProps extends JSX.HTMLAttributes<HTMLSpanElement> {
  size?: number | string
}

// Inlines SVG markup so `fill="currentColor"` works natively.
// The icon color follows the parent's CSS `color` property,
// so light/dark mode transitions happen automatically.
function createLobeIcon(svgContent: string, name: string) {
  return (props: IconProps) => {
    const [local, rest] = splitProps(props, ["size", "class"])

    return (
      <span
        innerHTML={svgContent}
        class={`${local.class || ""} [&>svg]:h-full [&>svg]:w-full`}
        style={{
          display: "inline-flex",
          "align-items": "center",
          "justify-content": "center",
          "vertical-align": "middle",
          // Only set inline dimensions when `size` is explicitly passed.
          // Otherwise, let CSS classes (w-4 h-4, w-full h-full, etc.) control sizing.
          ...(local.size != null
            ? {
                width:
                  typeof local.size === "number"
                    ? `${local.size}px`
                    : local.size,
                height:
                  typeof local.size === "number"
                    ? `${local.size}px`
                    : local.size,
              }
            : {}),
        }}
        role="img"
        aria-label={`${name} logo`}
        {...rest}
      />
    )
  }
}

// Auth provider icons
export const SiApple = createLobeIcon(appleSvg, "Apple")
export const SiGithub = createLobeIcon(githubSvg, "GitHub")

// AI provider icons (companies)
export const SiOpenai = createLobeIcon(openaiSvg, "OpenAI")
export const SiAnthropic = createLobeIcon(anthropicSvg, "Anthropic")
export const SiClaude = createLobeIcon(claudeSvg, "Claude")
export const SiCursor = createLobeIcon(cursorSvg, "Cursor")
export const SiGoogle = createLobeIcon(googleSvg, "Google")
export const SiX = createLobeIcon(xaiSvg, "xAI")
export const SiMistral = createLobeIcon(mistralSvg, "Mistral")
export const SiMoonshot = createLobeIcon(moonshotSvg, "Moonshot")
export const SiQwen = createLobeIcon(qwenSvg, "Qwen")
export const SiDeepseek = createLobeIcon(deepseekSvg, "DeepSeek")
export const SiNvidia = createLobeIcon(nvidiaSvg, "NVIDIA")
export const SiBytedance = createLobeIcon(bytedanceSvg, "ByteDance")
export const SiInception = createLobeIcon(inceptionSvg, "Inception")
export const SiZhipu = createLobeIcon(zhipuSvg, "Zhipu AI")

// AI model icons (products)
export const SiGemini = createLobeIcon(geminiSvg, "Gemini")
export const SiKimi = createLobeIcon(kimiSvg, "Kimi")
export const SiGrok = createLobeIcon(grokSvg, "Grok")
