/** Short request-local labels keep model citations reliable without fuzzy matching. */
export function createHomeReferenceCodec(ids: string[]) {
  const encode = new Map(ids.map((id, index) => [id, `source_${index + 1}`]))
  const decode = new Map([...encode].map(([id, alias]) => [alias, id]))
  function map(value: unknown, table: Map<string, string>, key = ""): unknown {
    if (Array.isArray(value)) {
      if (["sourceIds", "allowedSourceIds", "allowedDatasetIds"].includes(key))
        return value.map((id) =>
          typeof id === "string" ? (table.get(id) ?? id) : id
        )
      return value.map((entry) => {
        const mapped = map(entry, table)
        if (
          ["sources", "datasets"].includes(key) &&
          mapped &&
          typeof mapped === "object" &&
          "id" in mapped &&
          typeof mapped.id === "string"
        )
          return { ...mapped, id: table.get(mapped.id) ?? mapped.id }
        return mapped
      })
    }
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value).map(([name, entry]) => [
          name,
          map(entry, table, name),
        ])
      )
    return value
  }
  return {
    encode(prompt: string): string {
      return JSON.stringify(map(JSON.parse(prompt), encode))
    },
    decode(output: string): string {
      // Keep malformed responses intact for the normal protocol validator.
      const trimmed = output.trim()
      const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(trimmed)
      try {
        return JSON.stringify(
          map(JSON.parse(fenced ? fenced[1] : trimmed), decode)
        )
      } catch {
        return output
      }
    },
  }
}
