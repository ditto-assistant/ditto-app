// Monochrome maker marks from @lobehub/icons-static-svg, the set the Ditto app's
// model picker uses. Inlined as raw SVG so `fill="currentColor"` follows the
// console theme instead of carrying each vendor's brand colour.
import ai21 from "@lobehub/icons-static-svg/icons/ai21.svg?raw";
import alibaba from "@lobehub/icons-static-svg/icons/alibaba.svg?raw";
import amazon from "@lobehub/icons-static-svg/icons/nova.svg?raw";
import anthropic from "@lobehub/icons-static-svg/icons/anthropic.svg?raw";
import arcee from "@lobehub/icons-static-svg/icons/arcee.svg?raw";
import baidu from "@lobehub/icons-static-svg/icons/baidu.svg?raw";
import bytedance from "@lobehub/icons-static-svg/icons/bytedance.svg?raw";
import cohere from "@lobehub/icons-static-svg/icons/cohere.svg?raw";
import deepseek from "@lobehub/icons-static-svg/icons/deepseek.svg?raw";
import gemini from "@lobehub/icons-static-svg/icons/gemini.svg?raw";
import google from "@lobehub/icons-static-svg/icons/google.svg?raw";
import grok from "@lobehub/icons-static-svg/icons/grok.svg?raw";
import ibm from "@lobehub/icons-static-svg/icons/ibm.svg?raw";
import inception from "@lobehub/icons-static-svg/icons/inception.svg?raw";
import inflection from "@lobehub/icons-static-svg/icons/inflection.svg?raw";
import kimi from "@lobehub/icons-static-svg/icons/kimi.svg?raw";
import liquid from "@lobehub/icons-static-svg/icons/liquid.svg?raw";
import meta from "@lobehub/icons-static-svg/icons/meta.svg?raw";
import microsoft from "@lobehub/icons-static-svg/icons/microsoft.svg?raw";
import minimax from "@lobehub/icons-static-svg/icons/minimax.svg?raw";
import mistral from "@lobehub/icons-static-svg/icons/mistral.svg?raw";
import moonshot from "@lobehub/icons-static-svg/icons/moonshot.svg?raw";
import nous from "@lobehub/icons-static-svg/icons/nousresearch.svg?raw";
import nvidia from "@lobehub/icons-static-svg/icons/nvidia.svg?raw";
import openai from "@lobehub/icons-static-svg/icons/openai.svg?raw";
import openrouter from "@lobehub/icons-static-svg/icons/openrouter.svg?raw";
import perplexity from "@lobehub/icons-static-svg/icons/perplexity.svg?raw";
import qwen from "@lobehub/icons-static-svg/icons/qwen.svg?raw";
import stepfun from "@lobehub/icons-static-svg/icons/stepfun.svg?raw";
import tencent from "@lobehub/icons-static-svg/icons/tencent.svg?raw";
import xai from "@lobehub/icons-static-svg/icons/xai.svg?raw";
import zai from "@lobehub/icons-static-svg/icons/zai.svg?raw";
import zhipu from "@lobehub/icons-static-svg/icons/zhipu.svg?raw";

// GM's mark from the saygm.com header, as the Ditto app carries it.
const gm = `<svg viewBox="0 0 72.029 49.5" xmlns="http://www.w3.org/2000/svg"><path d="M 2.045 41.11 L 10.221 41.11 C 13.33 41.11 16.266 39.699 18.224 37.281 C 20.009 35.122 22.168 33.279 24.615 31.869 C 25.219 31.523 25.824 31.207 26.457 30.919 C 27.868 30.285 29.336 29.767 30.891 29.422 C 32.503 29.048 34.201 28.846 35.957 28.846 L 36.044 28.846 C 37.771 28.846 39.47 29.048 41.111 29.422 C 42.665 29.767 44.133 30.285 45.544 30.919 C 46.177 31.207 46.782 31.523 47.386 31.869 C 49.834 33.279 51.993 35.122 53.778 37.281 C 55.735 39.699 58.672 41.11 61.781 41.11 L 69.957 41.11 C 71.108 41.11 72.029 40.189 72.029 39.037 L 72.029 32.963 C 72.029 31.811 71.108 30.89 69.957 30.89 L 50.438 30.89 C 49.661 30.89 49.258 29.94 49.834 29.393 L 63.652 15.575 C 64.458 14.768 64.458 13.473 63.652 12.667 L 59.276 8.406 C 58.47 7.6 57.175 7.6 56.368 8.406 L 42.55 22.225 C 42.003 22.772 41.053 22.397 41.053 21.62 L 41.053 2.073 C 41.053 0.921 40.132 0 38.98 0 L 32.935 0 C 31.783 0 30.862 0.921 30.862 2.073 L 30.862 21.591 C 30.862 22.369 29.912 22.772 29.365 22.196 L 15.546 8.377 C 14.74 7.571 13.445 7.571 12.639 8.377 L 8.378 12.696 C 7.572 13.502 7.572 14.797 8.378 15.603 L 22.197 29.422 C 22.744 29.969 22.369 30.919 21.592 30.919 L 2.073 30.919 C 0.922 30.919 0.001 31.84 0.001 32.992 L 0.001 39.037 C -0.028 40.16 0.893 41.11 2.045 41.11 Z" fill="currentColor" fill-rule="nonzero"></path><circle cx="36.014" cy="42.3" r="7.2" fill="currentColor"></circle></svg>`;

type Maker = { label: string; svg?: string };

/** Keyed by the namespace of a catalog id (`anthropic/…`, `x-ai/…`). */
const MAKERS: Record<string, Maker> = {
  anthropic: { label: "Anthropic", svg: anthropic },
  openai: { label: "OpenAI", svg: openai },
  google: { label: "Google", svg: google },
  gm: { label: "GM", svg: gm },
  "x-ai": { label: "xAI", svg: xai },
  xai: { label: "xAI", svg: xai },
  deepseek: { label: "DeepSeek", svg: deepseek },
  qwen: { label: "Qwen", svg: qwen },
  alibaba: { label: "Alibaba", svg: alibaba },
  moonshotai: { label: "Moonshot", svg: moonshot },
  "z-ai": { label: "Z.ai", svg: zai },
  thudm: { label: "Zhipu", svg: zhipu },
  zhipu: { label: "Zhipu", svg: zhipu },
  mistralai: { label: "Mistral", svg: mistral },
  mistral: { label: "Mistral", svg: mistral },
  "meta-llama": { label: "Meta", svg: meta },
  meta: { label: "Meta", svg: meta },
  minimax: { label: "MiniMax", svg: minimax },
  nvidia: { label: "NVIDIA", svg: nvidia },
  cohere: { label: "Cohere", svg: cohere },
  perplexity: { label: "Perplexity", svg: perplexity },
  amazon: { label: "Amazon", svg: amazon },
  bytedance: { label: "ByteDance", svg: bytedance },
  "bytedance-seed": { label: "ByteDance", svg: bytedance },
  inception: { label: "Inception", svg: inception },
  stepfun: { label: "StepFun", svg: stepfun },
  "stepfun-ai": { label: "StepFun", svg: stepfun },
  tencent: { label: "Tencent", svg: tencent },
  baidu: { label: "Baidu", svg: baidu },
  microsoft: { label: "Microsoft", svg: microsoft },
  ai21: { label: "AI21", svg: ai21 },
  liquid: { label: "Liquid", svg: liquid },
  nousresearch: { label: "Nous", svg: nous },
  "arcee-ai": { label: "Arcee", svg: arcee },
  "ibm-granite": { label: "IBM", svg: ibm },
  inflection: { label: "Inflection", svg: inflection },
  openrouter: { label: "OpenRouter", svg: openrouter },
};

/** The makers people reach for first; everything else follows by catalog size. */
export const MAKER_ORDER = [
  "anthropic",
  "openai",
  "google",
  "gm",
  "x-ai",
  "deepseek",
  "qwen",
  "moonshotai",
  "z-ai",
  "mistralai",
  "meta-llama",
  "minimax",
];

/** Model-line marks that read better than the maker's (Gemini, Grok, Kimi). */
const LINE_MARKS: Array<[RegExp, string]> = [
  [/(^|\/)gemini/, gemini],
  [/(^|\/)grok/, grok],
  [/(^|\/)kimi/, kimi],
];

/** Bare ids (`claude-opus-4-1`, `gpt-5`) name no maker; infer one for the mark. */
const BARE_ID_MAKERS: Array<[RegExp, string]> = [
  [/^claude/, "anthropic"],
  [/^(gpt|o\d|chatgpt|codex)/, "openai"],
  [/^(gemini|gemma)/, "google"],
  [/^grok/, "x-ai"],
  [/^deepseek/, "deepseek"],
  [/^(qwen|qwq)/, "qwen"],
  [/^kimi/, "moonshotai"],
  [/^glm/, "z-ai"],
  [/^(mistral|magistral|codestral|devstral|ministral)/, "mistralai"],
  [/^llama/, "meta-llama"],
  [/^minimax/, "minimax"],
];

export function makerOf(id: string): string {
  const lower = id.toLowerCase();
  const slash = lower.indexOf("/");
  if (slash > 0) return lower.slice(0, slash).replace(/^~/, "");
  return BARE_ID_MAKERS.find(([pattern]) => pattern.test(lower))?.[1] ?? "";
}

export function makerLabel(maker: string): string {
  if (!maker) return "Other";
  const known = MAKERS[maker]?.label;
  if (known) return known;
  return maker
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join(" ");
}

/** The lobehub files carry a <title>; the mark is decorative next to the name. */
const decorative = (svg: string) =>
  svg.replace(/<title>[^<]*<\/title>/, "").replace(/ (width|height)="1em"/g, "");

/** SVG markup for a model id's mark, or undefined to fall back to an initial. */
export function markSvg(id: string): string | undefined {
  const lower = id.toLowerCase();
  const svg = LINE_MARKS.find(([pattern]) => pattern.test(lower))?.[1] ?? MAKERS[makerOf(id)]?.svg;
  return svg ? decorative(svg) : undefined;
}
