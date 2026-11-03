import type { InstructionSettings } from "@/api/instructionExtensions"

type Extension = InstructionSettings["extensions"][number]

// Response style choices beside custom instructions (DITTO-2123). Each one is
// an explicit instruction extension under a fixed key, so it is stored per
// scope and resolved server-side exactly like the instructions: an explicit
// choice beats a learned one, and an agent's choice overrides the account's
// for the same key. "Default" is the absence of an entry in this scope.
//
// Tone and length use the backend's preference-catalog keys and texts
// (backend pkg/services/instructions/policy.go), so a value the Instruction
// keeper learned shows up as the matching choice here.
export interface ResponseStyleOption {
  value: string
  label: string
  text: string
}

export interface ResponseStyleControl {
  key: string
  title: string
  options: readonly ResponseStyleOption[]
}

export const RESPONSE_STYLE_CONTROLS: readonly ResponseStyleControl[] = [
  {
    key: "writing.tone",
    title: "Tone",
    options: [
      {
        value: "casual",
        label: "Conversational",
        text: "Prefer a conversational tone.",
      },
      { value: "formal", label: "Formal", text: "Prefer a formal tone." },
      {
        value: "direct",
        label: "Direct",
        text: "Prefer direct, plain language.",
      },
      { value: "warm", label: "Warm", text: "Prefer a warm, friendly tone." },
    ],
  },
  {
    key: "writing.length",
    title: "Response length",
    options: [
      { value: "concise", label: "Concise", text: "Prefer concise answers." },
      {
        value: "detailed",
        label: "Detailed",
        text: "Prefer detailed explanations when useful.",
      },
    ],
  },
  {
    key: "writing.formatting",
    title: "Headers and lists",
    options: [
      {
        value: "more",
        label: "Use when helpful",
        text: "Use headers and lists when they make an answer easier to scan.",
      },
      {
        value: "fewer",
        label: "Prefer plain paragraphs",
        text: "Prefer plain paragraphs; use headers and lists only when essential.",
      },
    ],
  },
  {
    key: "writing.emoji",
    title: "Emoji",
    options: [
      {
        value: "some",
        label: "Some emoji",
        text: "Use an occasional emoji where it fits.",
      },
      { value: "none", label: "No emoji", text: "Do not use emoji." },
    ],
  },
]

const STYLE_KEYS = new Set(
  RESPONSE_STYLE_CONTROLS.map((control) => control.key)
)

export function isResponseStyleKey(key: string): boolean {
  return STYLE_KEYS.has(key)
}

/**
 * Whether a style control fully represents this entry, so it can be left out
 * of the free-form list: its text is one of the control's choices (enabled,
 * or a disabled opt-out of that choice). Custom text under a style key, on or
 * off, stays a visible, editable instruction.
 */
export function isControlledResponseStyle(extension: Extension): boolean {
  const control = RESPONSE_STYLE_CONTROLS.find(
    (candidate) => candidate.key === extension.key
  )
  return (
    !!control &&
    control.options.some((option) => option.text === extension.text.trim())
  )
}

/**
 * The choice this scope makes for a control: an option value, "" for Default
 * (no entry, or a disabled tombstone), or "custom" for enabled text that is
 * not one of the options (written by hand or by an older catalog).
 */
export function responseStyleValue(
  extensions: readonly Extension[],
  control: ResponseStyleControl
): string {
  const entry = extensions.find((extension) => extension.key === control.key)
  if (!entry || !entry.enabled) return ""
  return (
    control.options.find((option) => option.text === entry.text.trim())
      ?.value ?? "custom"
  )
}

/** Extensions after choosing `value` ("" for Default) for `control`. */
export function withResponseStyle(
  extensions: readonly Extension[],
  control: ResponseStyleControl,
  value: string,
  now = new Date()
): Extension[] {
  const rest = extensions.filter((extension) => extension.key !== control.key)
  const option = control.options.find((candidate) => candidate.value === value)
  if (!option) return rest
  const previous = extensions.find((extension) => extension.key === control.key)
  return [
    ...rest,
    {
      ...previous,
      key: control.key,
      title: control.title,
      text: option.text,
      enabled: true,
      origin: "user",
      // An explicit choice carries no learned provenance or upkeep.
      evidence: [],
      syncQuery: undefined,
      syncKind: undefined,
      syncStatus: undefined,
      context: undefined,
      updatedAt: now.toISOString(),
    },
  ]
}
