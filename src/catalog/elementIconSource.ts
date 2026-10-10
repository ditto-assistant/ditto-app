type IconEntry = { source: string; exportName?: string; fixture?: string }

export function elementIconSource(entry: IconEntry): string | undefined {
  let fixture: Record<string, unknown> = {}
  try {
    fixture = JSON.parse(entry.fixture || "{}")
  } catch {
    return undefined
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
