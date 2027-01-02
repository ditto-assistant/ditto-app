import type { User } from "firebase/auth"
import {
  fetchAgentArtifactContent,
  readAgentArtifact,
} from "@/api/agentArtifacts"
import { presignURLV2 } from "@/api/bucket"
import { getActiveAuth } from "@/lib/firebase"
import {
  isWorkbookRecord,
  workbookSourceURL,
  XLSX_CONTENT_TYPE,
} from "@/lib/workbookArtifact"
import {
  parseLegacyWorkbook,
  recoverLegacyWorkbook,
} from "./legacyWorkbookSnapshot"
import { readWorkbookResponse } from "./workbookDownload"
import { newWorkbook, writeWorkbook } from "./workbookEngine"
import { WorkbookError } from "./workbookError"

/** The bytes of an uploaded workbook, through a fresh link when it is ours. */
export async function fetchWorkbookSource(
  source: string,
  user: User | null | undefined
): Promise<ArrayBuffer> {
  const parts = new URL(source).pathname.split("/")
  const ownerIndex = user ? parts.indexOf(user.uid) : -1
  const relativePath =
    ownerIndex >= 0 ? parts.slice(ownerIndex + 1).join("/") : ""
  const url =
    user && relativePath
      ? (await presignURLV2(relativePath, { user })).presignedURL
      : source
  const response = await fetch(url)
  if (!response.ok)
    throw new WorkbookError(
      "Could not download the workbook. Reopen it from Library to refresh its link."
    )
  return readWorkbookResponse(response)
}

/**
 * The .xlsx a Library spreadsheet stands for, as last saved to the Library, or
 * null when the file turns out to be an ordinary document.
 */
export async function readWorkbookFile(
  artifact: { id: string; agentId: string },
  kg: string | undefined
): Promise<{ blob: Blob; filename: string } | null> {
  const user = getActiveAuth().currentUser
  const agentId = artifact.agentId || "main"
  const detail = await readAgentArtifact(agentId, artifact.id, { kg })
  const { metadata, title } = detail.artifact
  if (!isWorkbookRecord(detail.artifact, detail.content, detail.truncated))
    return null
  // The read above can be cut short; an older snapshot needs all of its text.
  const content = detail.truncated
    ? await (
        await fetchAgentArtifactContent(agentId, artifact.id, { kg })
      ).text()
    : detail.content
  // Same order as the editor: the uploaded file, else an older snapshot kept in
  // the text, else a new spreadsheet nothing has been saved to.
  const source = workbookSourceURL(content, metadata)
  const legacy = source ? undefined : parseLegacyWorkbook(content)
  const bytes = source
    ? await fetchWorkbookSource(source, user)
    : await writeWorkbook(
        legacy ? recoverLegacyWorkbook(legacy) : newWorkbook()
      )
  const name = title || String(metadata?.workbookFilename || "Untitled")
  return {
    blob: new Blob([bytes], { type: XLSX_CONTENT_TYPE }),
    filename: `${name.replace(/\.xlsx$/i, "")}.xlsx`,
  }
}
