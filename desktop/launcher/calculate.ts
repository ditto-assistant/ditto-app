/** Sums and unit conversions typed into the bar. Pure: runs on every keystroke. */

export interface Answer {
  /** As shown, with separators and a unit. */
  shown: string
  /** As copied: the number alone. */
  value: string
}

const MAX_LENGTH = 100

type Unit = { kind: string; per: number; name: string }

const units = new Map<string, Unit>()
/** `per` is how many of the kind's base unit one of these is. */
const unit = (kind: string, per: number, name: string, ...names: string[]) => {
  for (const key of [name, ...names]) units.set(key, { kind, per, name })
}
unit("length", 0.001, "mm", "millimeter", "millimeters")
unit("length", 0.01, "cm", "centimeter", "centimeters")
unit("length", 1, "m", "meter", "meters", "metre", "metres")
unit("length", 1000, "km", "kilometer", "kilometers", "kms")
unit("length", 0.0254, "in", "inch", "inches", '"')
unit("length", 0.3048, "ft", "foot", "feet", "'")
unit("length", 0.9144, "yd", "yard", "yards")
unit("length", 1609.344, "mi", "mile", "miles")
unit("weight", 0.001, "mg", "milligram", "milligrams")
unit("weight", 1, "g", "gram", "grams")
unit("weight", 1000, "kg", "kilo", "kilos", "kilogram", "kilograms", "kgs")
unit("weight", 28.349523125, "oz", "ounce", "ounces")
unit("weight", 453.59237, "lb", "lbs", "pound", "pounds")
unit("volume", 0.001, "ml", "milliliter", "milliliters")
unit("volume", 1, "l", "liter", "liters", "litre", "litres")
unit("volume", 0.00492892159375, "tsp", "teaspoon", "teaspoons")
unit("volume", 0.01478676478125, "tbsp", "tablespoon", "tablespoons")
unit("volume", 0.0295735295625, "fl oz", "floz", "fluid ounces")
unit("volume", 0.2365882365, "cups", "cup")
unit("volume", 0.946352946, "qt", "quart", "quarts")
unit("volume", 3.785411784, "gal", "gallon", "gallons")
unit("time", 0.001, "ms", "millisecond", "milliseconds")
unit("time", 1, "s", "sec", "secs", "second", "seconds")
unit("time", 60, "min", "mins", "minute", "minutes")
unit("time", 3600, "h", "hr", "hrs", "hour", "hours")
unit("time", 86_400, "days", "day", "d")
unit("time", 604_800, "weeks", "week", "wk")
unit("data", 1, "bytes", "byte", "b")
unit("data", 1e3, "KB", "kb", "kilobytes")
unit("data", 1e6, "MB", "mb", "megabytes")
unit("data", 1e9, "GB", "gb", "gigabytes")
unit("data", 1e12, "TB", "tb", "terabytes")
unit("data", 2 ** 10, "KiB", "kib")
unit("data", 2 ** 20, "MiB", "mib")
unit("data", 2 ** 30, "GiB", "gib")
unit("speed", 1 / 3.6, "km/h", "kmh", "kph")
unit("speed", 0.44704, "mph", "mi/h")
unit("speed", 1, "m/s")
unit("temperature", 1, "°C", "°c", "c", "celsius")
unit("temperature", 5 / 9, "°F", "°f", "f", "fahrenheit")
unit("temperature", 1, "K", "k", "kelvin")
/** What 0 of each temperature is in Celsius. */
const ZERO: Record<string, number> = { "°F": -160 / 9, K: -273.15 }

type Token = number | string

function tokens(text: string): Token[] | null {
  const found: Token[] = []
  const pattern =
    /\s*(?:((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)|(\*\*|[-+*/^%()])|(of|x)(?![a-z]))/gy
  while (pattern.lastIndex < text.length) {
    const match = pattern.exec(text)
    if (!match) return null
    const [, number, operator] = match
    if (number) found.push(Number(number.replaceAll(",", "")))
    else if (operator) found.push(operator === "**" ? "^" : operator)
    else found.push("*")
  }
  return found
}

/** The value of a sum, or null when it isn't a whole one yet. */
function evaluate(text: string): { value: number; steps: number } | null {
  const list = tokens(
    text.replaceAll("×", "*").replaceAll("÷", "/").replaceAll("−", "-")
  )
  if (!list?.length) return null
  let at = 0
  let steps = 0
  /** Whether the last operand was a bare percentage, for "80 + 10%". */
  let percent = false
  const operand = (): number => {
    const token = list[at++]
    percent = false
    let value: number
    if (typeof token === "number") value = token
    else if (token === "(") {
      value = sum()
      if (list[at++] !== ")") return NaN
      percent = false
    } else return NaN
    while (list[at] === "%") {
      at++
      steps++
      value /= 100
      percent = true
    }
    return value
  }
  const signed = (): number => {
    if (list[at] === "-" || list[at] === "+")
      return list[at++] === "-" ? -signed() : signed()
    const base = operand()
    if (list[at] !== "^") return base
    at++
    steps++
    const result = base ** signed()
    percent = false
    return result
  }
  const product = (): number => {
    let value = signed()
    while (list[at] === "*" || list[at] === "/") {
      const times = list[at++] === "*"
      steps++
      const next = signed()
      value = times ? value * next : value / next
      percent = false
    }
    return value
  }
  const sum = (): number => {
    let value = product()
    while (list[at] === "+" || list[at] === "-") {
      const sign = list[at++] === "+" ? 1 : -1
      steps++
      const next = product()
      value += sign * (percent ? value * next : next)
      percent = false
    }
    return value
  }
  const value = sum()
  return at === list.length && Number.isFinite(value) ? { value, steps } : null
}

function answer(value: number, suffix = ""): Answer {
  // Twelve digits hides binary rounding: 0.1 + 0.2 is 0.3.
  const rounded = Number(value.toPrecision(12))
  const size = Math.abs(rounded)
  const plain = size === 0 || (size >= 1e-6 && size < 1e15)
  const shown = plain
    ? rounded.toLocaleString("en-US", { maximumFractionDigits: 12 })
    : String(rounded)
  return {
    shown: suffix ? `${shown} ${suffix}` : shown,
    value: String(rounded),
  }
}

export function calculate(input: string): Answer | null {
  const text = input.trim().toLowerCase().replace(/\s*=$/, "")
  if (!text || text.length > MAX_LENGTH || !/\d/.test(text)) return null
  const conversion =
    /^(.*?[\d)])\s*([a-z°"'][a-z/ ]*?)\s+(?:in|to|as)\s+([a-z°"'][a-z/ ]*)$/.exec(
      text
    )
  if (conversion) {
    const [, amount, from, to] = conversion
    const a = units.get(from)
    const b = units.get(to)
    const count = evaluate(amount)?.value
    if (!a || !b || a.kind !== b.kind || count === undefined) return null
    const base = count * a.per + (ZERO[a.name] ?? 0)
    return answer((base - (ZERO[b.name] ?? 0)) / b.per, b.name)
  }
  // A date or a phone number, not a subtraction.
  if (/^\+?\d+(?:-\d+)+$/.test(text) && !/^\d+-\d+$/.test(text)) return null
  if (/^\d{3}-\d{4}$/.test(text)) return null
  const result = evaluate(text)
  return result && result.steps > 0 ? answer(result.value) : null
}
