import { z } from "zod"
import { getAPIBaseURL } from "@/lib/apiBase"
import { fetchWithDittoHeadersForUser } from "@/lib/fetch"
import { parseDittoErrorResponse } from "@/lib/fetchDittoAPI"
import { getActiveAuth } from "@/lib/firebase"
import { AuthRequiredError } from "@/types/errors"

/**
 * App templates (backend /api/v5/app-templates, DITTO-840): ready-made apps a
 * Space spins up from the Library without a Ditto Code run. Creating one
 * writes the files into the Space as a project, provisions its database,
 * publishes it and applies who may open it, in one request.
 */

const AppTemplateSchema = z.object({
  id: z.string(),
  name: z.string(),
  tagline: z.string().optional().default(""),
  description: z.string().optional().default(""),
  category: z.string().optional().default(""),
  icon: z.string().optional().default(""),
  projectDir: z.string(),
  defaultAccess: z.enum(["public", "space"]),
  features: z.array(z.string()).nullish(),
  fileCount: z.number().optional().default(0),
  database: z.boolean().optional().default(false),
})
export type AppTemplate = z.infer<typeof AppTemplateSchema>

const AppTemplateListSchema = z.object({
  templates: z.array(AppTemplateSchema),
})

const AppTemplateInstanceSchema = z.object({
  templateId: z.string(),
  projectDir: z.string(),
  serviceName: z.string(),
  serviceUrl: z.string(),
  access: z.enum(["public", "space"]),
  databaseId: z.string().nullish(),
  fileCount: z.number().optional().default(0),
  accessPending: z.boolean().optional().default(false),
})
export type AppTemplateInstance = z.infer<typeof AppTemplateInstanceSchema>

async function call<T>(
  path: string,
  init: RequestInit,
  schema: z.ZodType<T>
): Promise<T> {
  // The account selected in Ditto, never Firebase's default app: after an
  // account switch the default app still holds the previous account.
  const user = getActiveAuth().currentUser
  if (!user) throw new AuthRequiredError()
  const resp = await fetchWithDittoHeadersForUser(
    user,
    `${getAPIBaseURL()}${path}`,
    init
  )
  if (!resp.ok) throw parseDittoErrorResponse(resp, await resp.text())
  return schema.parse(await resp.json())
}

export async function listAppTemplates(): Promise<AppTemplate[]> {
  const list = await call(
    "/api/v5/app-templates",
    { method: "GET" },
    AppTemplateListSchema
  )
  return list.templates
}

export function createAppFromTemplate(
  templateId: string,
  request: { kg: string; projectDir: string; access: "public" | "space" }
): Promise<AppTemplateInstance> {
  return call(
    `/api/v5/app-templates/${encodeURIComponent(templateId)}/instances`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    },
    AppTemplateInstanceSchema
  )
}

/** A project folder name as the backend accepts it. */
export function validAppFolder(name: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,62}$/.test(name)
}

/** A folder name still being typed: a separator at the end is kept. */
export function appFolderDraft(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+/, "")
    .slice(0, 63)
}

/** Turns a display name into a folder name ("Sales CRM" -> "sales-crm"). */
export function appFolderFromName(name: string): string {
  // Trailing separators go after the cut, which can end on one.
  return appFolderDraft(name).replace(/[-_]+$/, "")
}
