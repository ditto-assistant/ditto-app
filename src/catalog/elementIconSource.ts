type IconEntry = { source: string; exportName?: string; fixture?: string }

export function elementIconSource(entry: IconEntry): string | undefined {
  let fixture: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(entry.fixture || "{}")
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      fixture = parsed as Record<string, unknown>
    }
  } catch {
    // An optional fixture cannot hide a valid exported icon.
  }
  const name =
    typeof fixture.dictionary === "string" && typeof fixture.key === "string"
      ? `${fixture.dictionary}.${fixture.key}`
      : entry.exportName === "default"
        ? entry.source
            .split("/")
            .pop()
            ?.replace(/\.(tsx|jsx)$/, "")
        : entry.exportName ||
          (typeof fixture.localComponent === "string"
            ? fixture.localComponent
            : undefined)
  return name ? `${entry.source}#${name}` : undefined
}
