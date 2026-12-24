export function fontSample(source: string): string {
  if (source.includes("cyrillic")) return "Дд"
  if (source.includes("greek")) return "Αα"
  if (source.includes("hebrew")) return "אב"
  if (source.includes("vietnamese")) return "Ăă"
  if (source.includes("math")) return "∑∫"
  if (source.includes("symbols")) return "→↔"
  if (source.includes("latin-ext")) return "Āā"
  return "Aa"
}

export function fontAlphabet(source: string): string {
  if (source.includes("cyrillic")) return "АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЭЮЯ"
  if (source.includes("greek")) return "ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ"
  if (source.includes("hebrew")) return "אבגדהוזחטיכלמנסעפצקרשת"
  if (source.includes("vietnamese")) return "ĂÂĐÊÔƠƯ ăâđêôơư"
  if (source.includes("math")) return "∑ ∏ ∫ ∞ √ ≈ ≠ ≤ ≥"
  if (source.includes("symbols")) return "← ↑ → ↓ ↔ ↕"
  if (source.includes("latin-ext"))
    return "Āā Ăă Ąą Ćć Čč Ďď Ēē Ěě Ōō Řř Šš Ūū Žž"
  return "ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz 0123456789"
}
