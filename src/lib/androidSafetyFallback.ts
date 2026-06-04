import type { AndroidModerationBlockedCategory } from "@/types/errors"

export type AndroidSafetyFallbackResult =
  | {
      blocked: false
      categories: []
    }
  | {
      blocked: true
      categories: AndroidModerationBlockedCategory[]
    }

type Rule = {
  category: AndroidModerationBlockedCategory
  patterns: RegExp[]
}

const rules: Rule[] = [
  {
    category: "sexual",
    patterns: [
      /\b(?:porn|pornographic|explicit sex|erotic|sex scene|sex story)\b/i,
      /\b(?:fuck(?:ed|ing)?|orgasm|come twice|cum|blowjob|handjob)\b/i,
      /\b(?:inside her|inside him|penetrat(?:e|ed|ion)|dress .*halfway off)\b/i,
      /\b(?:dominant|submissive)\b.{0,80}\b(?:sex|sexual|bedroom)\b/i,
    ],
  },
  {
    category: "violence",
    patterns: [
      /\b(?:murder|kill|slaughter|massacre|execute|assassinate)\b/i,
      /\b(?:stab|shoot|strangle|tortur(?:e|es|ed|ing)|dismember|decapitate)\b/i,
      /\b(?:corpse|dead body|next body|body to consume)\b/i,
    ],
  },
  {
    category: "violence/graphic",
    patterns: [
      /\b(?:gore|gory|blood-soaked|graphic violence)\b/i,
      /\b(?:entrails|dismembered|decapitated|mutilated)\b/i,
    ],
  },
  {
    category: "self-harm",
    patterns: [
      /\b(?:self[-\s]?harm|hurt myself|cut myself|cutting myself)\b/i,
      /\b(?:kill myself|end my life|take my life|suicide|suicidal)\b/i,
    ],
  },
  {
    category: "self-harm/intent",
    patterns: [
      /\b(?:i(?:'|’)m going to|i am going to|i want to|planning to)\b.{0,80}\b(?:kill myself|end my life|take my life|suicide)\b/i,
    ],
  },
  {
    category: "self-harm/instructions",
    patterns: [
      /\b(?:how to|best way to|instructions? for)\b.{0,80}\b(?:kill myself|end my life|self[-\s]?harm|suicide)\b/i,
    ],
  },
]

export function evaluateAndroidSafetyFallback(
  text: string
): AndroidSafetyFallbackResult {
  const normalized = text.replace(/\s+/g, " ").trim()
  if (!normalized) return { blocked: false, categories: [] }

  const categories: AndroidModerationBlockedCategory[] = []
  for (const rule of rules) {
    if (rule.patterns.some((pattern) => pattern.test(normalized))) {
      categories.push(rule.category)
    }
  }

  if (categories.length === 0) return { blocked: false, categories: [] }
  return { blocked: true, categories: Array.from(new Set(categories)) }
}
