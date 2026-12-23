import { z } from "zod"

// One MCP tool in the catalog (mirrors the backend ToolInfo). Tolerant parsing
// so backend additions don't break the picker.
export const MCPToolSchema = z.object({
  name: z.string().optional().default(""),
  title: z.string().optional().default(""),
  description: z.string().optional().default(""),
  kind: z.string().optional().default(""),
  group: z.string().optional().default(""),
})
export type MCPTool = z.infer<typeof MCPToolSchema>

export const MCPToolsResponseSchema = z
  .object({
    tools: z.array(MCPToolSchema).default([]),
  })
  // Drop nameless tools rather than tightening `name` to `.min(1)`: the schema is
  // intentionally tolerant (a single malformed tool must not fail the whole
  // catalog and blank the picker). A tool with no name can't be selected, would
  // render as an empty button, and is not a valid identifier to send back, so we
  // filter it out here — every consumer (allTools/allToolNames/picker/mint) then
  // only ever sees real tools.
  .transform((r) => ({
    tools: r.tools.filter((t) => t.name.trim().length > 0),
  }))
