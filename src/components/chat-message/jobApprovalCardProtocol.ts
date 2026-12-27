import { z } from "zod"

/**
 * JobApprovalProposalSchema mirrors the JSON envelope the backend's
 * execute_agent_job tool emits when the user asks chat to start a coding /
 * automation task. The tool only PLANS — this card commits the job (which
 * dispatches Ditto Code) when the user clicks Apply. The approve endpoint is
 * intentionally NOT an LLM tool, so this click is the single structural gate
 * before Cloud Run spend.
 */
export const JobApprovalProposalSchema = z.object({
  kind: z.literal("job_approval_proposal"),
  status: z.string(),
  jobId: z.string(),
  workspaceId: z.string().optional(),
  prompt: z.string(),
  executionKind: z.enum(["agent", "docx"]).optional(),
  model: z.string().optional(),
  billingMode: z.string().optional(),
  // Execution harness the job will run with (#1962). Absent on older
  // envelopes → treated as ditto-code by harnessOption().
  harness: z.string().optional(),
  timeoutSeconds: z.number().optional(),
  repoUrl: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  sourceArtifactId: z.string().optional(),
  sourcePath: z.string().optional(),
  baseRevision: z.number().int().positive().optional(),
  kgID: z.string().optional(),
})

export type JobApprovalProposal = z.infer<typeof JobApprovalProposalSchema>
