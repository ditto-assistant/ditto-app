/**
 * TeX math as readable plain text, for one-line previews (a toast, a
 * notification row) that cannot render KaTeX. `$$\frac{1}{3}$$` reads "1/3",
 * `\(e^{i\pi}\)` reads "e^(iπ)". Not a renderer: anything it does not know is
 * kept as its command name rather than dropped.
 */

const SYMBOLS: Record<string, string> = {
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ε",
  varepsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  vartheta: "ϑ",
  iota: "ι",
  kappa: "κ",
  lambda: "λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  pi: "π",
  rho: "ρ",
  sigma: "σ",
  tau: "τ",
  upsilon: "υ",
  phi: "φ",
  varphi: "φ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
  Gamma: "Γ",
  Delta: "Δ",
  Theta: "Θ",
  Lambda: "Λ",
  Xi: "Ξ",
  Pi: "Π",
  Sigma: "Σ",
  Phi: "Φ",
  Psi: "Ψ",
  Omega: "Ω",
  int: "∫",
  iint: "∬",
  oint: "∮",
  sum: "∑",
  prod: "∏",
  infty: "∞",
  partial: "∂",
  nabla: "∇",
  cdot: "·",
  times: "×",
  div: "÷",
  pm: "±",
  mp: "∓",
  le: "≤",
  leq: "≤",
  ge: "≥",
  geq: "≥",
  ne: "≠",
  neq: "≠",
  approx: "≈",
  equiv: "≡",
  sim: "∼",
  propto: "∝",
  to: "→",
  rightarrow: "→",
  leftarrow: "←",
  Rightarrow: "⇒",
  Leftarrow: "⇐",
  leftrightarrow: "↔",
  iff: "⇔",
  implies: "⇒",
  mapsto: "↦",
  in: "∈",
  notin: "∉",
  subset: "⊂",
  subseteq: "⊆",
  supset: "⊃",
  cup: "∪",
  cap: "∩",
  emptyset: "∅",
  forall: "∀",
  exists: "∃",
  neg: "¬",
  land: "∧",
  lor: "∨",
  angle: "∠",
  circ: "∘",
  degree: "°",
  ldots: "…",
  cdots: "⋯",
  dots: "…",
  prime: "′",
  hbar: "ħ",
  ell: "ℓ",
  langle: "⟨",
  rangle: "⟩",
  lfloor: "⌊",
  rfloor: "⌋",
  lceil: "⌈",
  rceil: "⌉",
  vert: "|",
  mid: "|",
}

/** Commands whose argument is the text: `\text{if } x` reads "if x". */
const WRAPPERS =
  /\\(?:text|textrm|textbf|textit|mathrm|mathbf|mathit|mathsf|mathtt|mathcal|mathbb|mathfrak|operatorname|boldsymbol|bm|hat|bar|vec|tilde|dot|overline|underline)\s*\{([^{}]*)\}/g

const SUPER: Record<string, string> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "+": "⁺",
  "-": "⁻",
  "=": "⁼",
  "(": "⁽",
  ")": "⁾",
  n: "ⁿ",
  i: "ⁱ",
}
const SUB: Record<string, string> = {
  "0": "₀",
  "1": "₁",
  "2": "₂",
  "3": "₃",
  "4": "₄",
  "5": "₅",
  "6": "₆",
  "7": "₇",
  "8": "₈",
  "9": "₉",
  "+": "₊",
  "-": "₋",
  "=": "₌",
  "(": "₍",
  ")": "₎",
}

const script = (mark: "^" | "_", body: string): string => {
  const table = mark === "^" ? SUPER : SUB
  const chars = [...body]
  if (chars.length > 0 && chars.every((c) => table[c])) {
    return chars.map((c) => table[c]).join("")
  }
  return chars.length === 1 ? `${mark}${body}` : `${mark}(${body})`
}

/** One TeX expression (no delimiters) as plain text. */
export function texToText(tex: string): string {
  let out = tex
    .replace(/\\(?:left|right|big|Big|bigg|Bigg)(?=[^a-zA-Z])/g, "")
    .replace(/\\(?:displaystyle|textstyle|limits|nolimits)\b/g, "")
    .replace(/\\[,;:!> ]|\\q?quad\b|~/g, " ")
  // Innermost first, so nested fractions and wrappers resolve outwards.
  for (let pass = 0; pass < 8; pass++) {
    const before = out
    out = out
      .replace(WRAPPERS, "$1")
      .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_, a, b) => {
        const wrap = (s: string) => (/^[\p{L}\p{N}.]+$/u.test(s) ? s : `(${s})`)
        return `${wrap(a.trim())}/${wrap(b.trim())}`
      })
      .replace(/\\sqrt\s*\[([^\]]*)\]\s*\{([^{}]*)\}/g, "$1√($2)")
      .replace(/\\sqrt\s*\{([^{}]*)\}/g, (_, a: string) =>
        /^[\p{L}\p{N}]$/u.test(a.trim()) ? `√${a.trim()}` : `√(${a.trim()})`
      )
      .replace(/([\^_])\s*\{([^{}]*)\}/g, (_, mark, body) =>
        script(mark, body.trim())
      )
    if (out === before) break
  }
  return (
    out
      .replace(/\\([a-zA-Z]+)/g, (_, name: string) => SYMBOLS[name] ?? name)
      .replace(/\\([{}$%&#_|])/g, "$1")
      // Not "(": that is a group the loop above already set.
      .replace(/([\^_])([^\s(])/g, (_, mark, body) => script(mark, body))
      .replace(/[{}]/g, "")
      .replace(/\s+/g, " ")
      .trim()
  )
}

/**
 * Display (`$$…$$`, `\[…\]`) and inline (`\(…\)`, `$…$`) math spans. A
 * single-dollar span follows Pandoc's currency guard: no space just inside
 * either dollar and no digit right after the closing one, so "$5 and $10"
 * and "$5-$10" stay prices.
 */
export const MATH_SPAN =
  /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$((?:\\\$|[^\s$])(?:(?:\\\$|[^$\n])*?(?:\\\$|[^\s$]))?)\$(?!\d)/g
