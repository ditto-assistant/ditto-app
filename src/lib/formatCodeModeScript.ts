// Load the parser/formatter only when a Code Mode call is expanded. Formatting
// changes presentation only; callers retain the original source for copying.
export async function formatCodeModeScript(source: string): Promise<string> {
  // Bound synchronous parser work for unusually large/historical tool payloads.
  if (!source.trim() || source.length > 64 * 1024) return source
  try {
    const [{ format }, babel, estree] = await Promise.all([
      import("prettier/standalone"),
      import("prettier/plugins/babel"),
      import("prettier/plugins/estree"),
    ])
    return (
      await format(source, {
        parser: "babel",
        plugins: [babel, estree],
        printWidth: 60,
        tabWidth: 2,
        trailingComma: "none",
      })
    ).trimEnd()
  } catch {
    // Incomplete streaming snippets and newer/invalid syntax remain readable.
    return source
  }
}
