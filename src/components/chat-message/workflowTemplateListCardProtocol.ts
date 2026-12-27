import { z } from "zod"
import {
  TemplateEnhancementSchema,
  TemplateRequirementSchema,
} from "@/api/workflowTemplates"

/**
 * WorkflowTemplateListSchema mirrors the backend list_workflow_templates result
 * (pkg/api/v2/chatv2-workflow-templates.go): a short list of starter
 * workflows, each marked ready or with the apps it still needs.
 */
export const WorkflowTemplateListSchema = z.object({
  kind: z.literal("workflow_template_list"),
  query: z.string().nullish(),
  templates: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      description: z.string(),
      category: z.string(),
      apps: z.array(z.string()).nullish(),
      steps: z.number().default(0),
      schedule: z.string().nullish(),
      ready: z.boolean(),
      missing: z.array(TemplateRequirementSchema).nullish(),
      enhancements: z.array(TemplateEnhancementSchema).nullish(),
    })
  ),
  total: z.number().default(0),
})

export type WorkflowTemplateList = z.infer<typeof WorkflowTemplateListSchema>
