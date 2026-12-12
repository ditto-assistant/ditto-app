import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

const row = z.object({
  id: z.string().min(1),
  agentId: z.string().min(1),
  path: z.string(),
  title: z.string().optional(),
  revision: z.number().int().positive(),
  updatedAt: z.string(),
  expiresAt: z.string(),
})
const page = z.object({
  items: z
    .array(row)
    .nullish()
    .transform((value) => value ?? []),
  hasMore: z.boolean().optional().default(false),
  canPurge: z.boolean().optional().default(false),
})
export type RetainedFile = z.infer<typeof row>
export interface RetentionScope {
  kg: string
  uid: string
}
export interface FileVersion {
  id: string
  agentId: string
  revision: number
}
function resource(file: FileVersion) {
  return (
    "/api/v5/agents/" +
    encodeURIComponent(file.agentId.trim() || "main") +
    "/artifacts/" +
    encodeURIComponent(file.id)
  )
}
function query(scope: RetentionScope) {
  if (!scope.kg.trim() || !scope.uid) throw new Error("Missing Space or user")
  return new URLSearchParams({ kg: scope.kg })
}
export function listRetainedFiles(
  scope: RetentionScope,
  file: FileVersion | undefined,
  offset: number
) {
  const params = query(scope)
  params.set("offset", String(offset))
  params.set("limit", "50")
  const url = file ? resource(file) + "/versions" : "/api/v5/artifacts/trash"
  return fetchDittoAPIOrThrow(url + "?" + params.toString(), page, {
    expectedUserID: scope.uid,
  })
}
export function changeRetainedFile(
  scope: RetentionScope,
  file: FileVersion,
  action: "trash" | "restore" | "purge",
  revision?: number
) {
  if (
    !(file.revision > 0) ||
    (revision !== undefined && (action !== "restore" || revision <= 0))
  )
    throw new Error("Invalid revision")
  const suffix =
    revision === undefined ? action : "versions/" + revision + "/restore"
  return fetchDittoAPIOrThrow(
    resource(file) + "/" + suffix + "?" + query(scope).toString(),
    z.object({ id: z.string(), revision: z.number() }),
    {
      method: "POST",
      body: { baseRevision: file.revision },
      expectedUserID: scope.uid,
    }
  )
}
