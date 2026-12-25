import { agentAccountRoutes } from "./agentsAccounts"
import { agentAutomationRoutes } from "./agentsAutomations"
import { agentAppTemplateRoutes } from "./agentsAppTemplates"
import { agentChatAgentRoutes } from "./agentsChatAgents"
import { agentDeployedAppRoutes } from "./agentsDeployedApps"
import { chatToWorkflowRoutes } from "./chatToWorkflow"
import { agentJobRoutes } from "./agentsJobs"
import { agentMiscRoutes } from "./agentsMisc"
import { agentProjectRoutes } from "./agentsProjects"
import { agentRecipeRoutes } from "./agentsRecipes"
import { recipeRehearsalRoutes } from "./recipeRehearsals"
import type { SimulatorRoute } from "./router"

/**
 * Agents & AI: tasks, workflows, automations, recipes, chat agents, agent
 * accounts and the approval cards chat can render. Artifact bytes are served
 * outside this table (agentsArtifactContent.ts) because they are not JSON.
 */
export const agentRoutes: SimulatorRoute[] = [
  ...agentJobRoutes,
  ...agentAutomationRoutes,
  ...agentRecipeRoutes,
  ...chatToWorkflowRoutes,
  ...recipeRehearsalRoutes,
  ...agentChatAgentRoutes,
  ...agentAccountRoutes,
  ...agentMiscRoutes,
  ...agentProjectRoutes,
  ...agentDeployedAppRoutes,
  ...agentAppTemplateRoutes,
]
