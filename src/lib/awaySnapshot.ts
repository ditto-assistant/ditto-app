import { z } from "zod"

/** When something put off comes back. It is hidden until then. */
const snoozedUntil = z.string().optional()

const actionSchema = z.object({
  kind: z.enum(["approval", "reply", "job"]),
  id: z.string().min(1),
  label: z.string().optional(),
  provider: z.string().optional(),
  failed: z.boolean().optional(),
  state: z.enum(["skipped", "opened"]).optional(),
  snoozedUntil,
})
/**
 * One email thread waiting for an answer, or a draft they never sent. With
 * both set, they have started that answer.
 */
const emailSchema = z.object({
  account: z.string().min(1),
  thread: z.string().min(1),
  draft: z.string().optional(),
  label: z.string().optional(),
  waiting: z.boolean().optional(),
  state: z.enum(["skipped"]).optional(),
  snoozedUntil,
})
const workflowSchema = z.object({
  recipeId: z.string().min(1),
  runId: z.string().optional(),
  name: z.string(),
  headline: z.string().optional(),
  runs: z.number().default(1),
  failures: z.number().optional(),
  failing: z.boolean().optional(),
  state: z.enum(["skipped"]).optional(),
  snoozedUntil,
})
/** A notification channel that got messages. Nobody in it waits for a reply. */
const updateSchema = z.object({
  sessionId: z.string().min(1),
  provider: z.string(),
  name: z.string().optional(),
  count: z.number().default(1),
  state: z.enum(["skipped"]).optional(),
  snoozedUntil,
})

/**
 * What a "while you were away" turn points at. It never holds message text or
 * approval arguments: a row reads those live from where they belong.
 */
export const digestSchema = z.object({
  awaySince: z.string().min(1),
  actions: z.array(actionSchema).max(61).default([]),
  // From their own inbox. A choice about one counts into this list.
  emails: z.array(emailSchema).optional().catch(undefined),
  // What ran while they were away. A list this build cannot read is left out
  // rather than taking the decisions down with it.
  workflows: z.array(workflowSchema).optional().catch(undefined),
  updates: z.array(updateSchema).optional().catch(undefined),
  counts: z
    .object({
      agentSends: z.number().optional(),
      waitingChats: z.number().optional(),
    })
    .optional()
    .catch(undefined),
  dismissed: z.boolean().default(false),
})

export type AwaySnapshot = z.infer<typeof digestSchema>
export type AwayAction = z.infer<typeof actionSchema>
export type AwayEmail = z.infer<typeof emailSchema>
export type AwayUpdate = z.infer<typeof updateSchema>
export type AwayWorkflow = z.infer<typeof workflowSchema>

/** Whether the summary has rows of its own, and so replaces the written text. */
export const hasAwayRows = (snapshot: AwaySnapshot | undefined): boolean =>
  !!snapshot &&
  (snapshot.actions.length > 0 ||
    (snapshot.emails?.length ?? 0) > 0 ||
    (snapshot.workflows?.length ?? 0) > 0 ||
    (snapshot.updates?.length ?? 0) > 0)
