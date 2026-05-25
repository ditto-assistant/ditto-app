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
import mistralSvg from "@lobehub/icons-static-svg/icons/mistral-color.svg?raw"
import moonshotSvg from "@lobehub/icons-static-svg/icons/moonshot.svg?raw"
import nvidiaSvg from "@lobehub/icons-static-svg/icons/nvidia.svg?raw"
import openaiSvg from "@lobehub/icons-static-svg/icons/openai.svg?raw"
import qwenSvg from "@lobehub/icons-static-svg/icons/qwen.svg?raw"
import xaiSvg from "@lobehub/icons-static-svg/icons/xai.svg?raw"
import zhipuSvg from "@lobehub/icons-static-svg/icons/zhipu.svg?raw"
import { type JSX, splitProps } from "solid-js"

// X (formerly Twitter) logo. Inlined as a raw SVG string so it matches the
// `createLobeIcon` pattern used for the other auth providers — lobehub's
// static-svg package does not ship a standalone X/Twitter icon. Uses
// `currentColor` so it inherits light/dark mode from the parent text color.
const twitterSvg = `<svg viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>`

// OpenCode logo. Sourced from https://github.com/anomalyco/opencode/tree/dev/packages/console/app/src/asset/brand
// Modified to use `currentColor` for automatic light/dark mode adaptation.
const opencodeSvg = `<svg viewBox="0 0 240 300" fill="none" xmlns="http://www.w3.org/2000/svg"><g clip-path="url(#clip0_1401_86283)"><mask id="mask0_1401_86283" style="mask-type:luminance" maskUnits="userSpaceOnUse" x="0" y="0" width="240" height="300"><path d="M240 0H0V300H240V0Z" fill="white"/></mask><g mask="url(#mask0_1401_86283)"><path d="M180 240H60V120H180V240Z" fill="currentColor" opacity="0.5"/><path d="M180 60H60V240H180V60ZM240 300H0V0H240V300Z" fill="currentColor"/></g></g><defs><clipPath id="clip0_1401_86283"><rect width="240" height="300" fill="white"/></clipPath></defs></svg>`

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
// Firebase still identifies this provider as `twitter.com`, but the
// user-facing brand is X. Keep the export name aligned with the Firebase
// provider id so future maintainers can trace it back.
export const SiTwitter = createLobeIcon(twitterSvg, "X")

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

// AI code editors and tools
export const SiOpencode = createLobeIcon(opencodeSvg, "OpenCode")
