import type { User } from "firebase/auth"
import {
  fetchAgentArtifactContent,
  fetchAgentArtifactWorkbook,
  readAgentArtifact,
} from "@/api/agentArtifacts"
import { presignURLV2 } from "@/api/bucket"
import { getActiveAuth } from "@/lib/firebase"
import {
  isWorkbookRecord,
  workbookSourceURL,
  XLSX_CONTENT_TYPE,
} from "@/lib/workbookArtifact"
import { DittoHTTPError } from "@/types/errors"
import {
  parseLegacyWorkbook,
  recoverLegacyWorkbook,
} from "./legacyWorkbookSnapshot"
import { readWorkbookResponse } from "./workbookDownload"
import { newWorkbook, writeWorkbook } from "./workbookEngine"
import { WorkbookError } from "./workbookError"

/**
 * The .xlsx of a spreadsheet someone else saved, or undefined when the server
 * has no upload it may serve for this file.
 */
async function fetchSharedWorkbook(file: {
  id: string
  agentId: string
  kg?: string
}): Promise<Response | undefined> {
  try {
    return await fetchAgentArtifactWorkbook(file.agentId, file.id, {
      kg: file.kg,
    })
  } catch (error) {
    if (error instanceof DittoHTTPError && error.status === 404) return
    throw error
  }
}

/**
 * The bytes of an uploaded workbook: through a fresh link when the upload is
 * ours, else through the Library file that links to it.
 */
export async function fetchWorkbookSource(
  source: string,
  user: User | null | undefined,
  file?: { id: string; agentId: string; kg?: string }
): Promise<ArrayBuffer> {
  const parts = new URL(source).pathname.split("/")
  const ownerIndex = user ? parts.indexOf(user.uid) : -1
  const relativePath =
    ownerIndex >= 0 ? parts.slice(ownerIndex + 1).join("/") : ""
  const response =
    user && relativePath
      ? await fetch((await presignURLV2(relativePath, { user })).presignedURL)
      : ((file && (await fetchSharedWorkbook(file))) ?? (await fetch(source)))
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
    ? await fetchWorkbookSource(source, user, { id: artifact.id, agentId, kg })
    : await writeWorkbook(
        legacy ? recoverLegacyWorkbook(legacy) : newWorkbook()
      )
  const name = title || String(metadata?.workbookFilename || "Untitled")
  return {
    blob: new Blob([bytes], { type: XLSX_CONTENT_TYPE }),
    filename: `${name.replace(/\.xlsx$/i, "")}.xlsx`,
  }
}
