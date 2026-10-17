/**
 * App templates (`/api/v5/app-templates`, DITTO-840): one template, and
 * creating an app answers like the backend (a folder can be used once), so
 * New → App from template can be exercised without a backend.
 */
import { serviceSuffix } from "./deployedServiceName"
import { failure, route, type SimulatorRoute } from "./router"

const CRM = {
  id: "ditto-crm",
  name: "Ditto CRM",
  tagline: "A sales CRM for your team: deals, leads, contacts and accounts.",
  description:
    "Boards like monday CRM: deals grouped by stage, a pipeline, leads, contacts, accounts, activities and a sales dashboard.",
  category: "Sales",
  icon: "briefcase",
  projectDir: "crm",
  defaultAccess: "space",
  features: [
    "Deals board grouped by stage",
    "Pipeline view",
    "Leads, contacts and accounts",
  ],
  fileCount: 6,
  database: true,
}

const used = new Set<string>()
const FOLDER_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/

export const agentAppTemplateRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/app-templates", () => ({ templates: [CRM] })),
  route(
    "POST",
    "/api/v5/app-templates/:template/instances",
    ({ params, body }) => {
      if (params.template !== CRM.id)
        return failure(404, "app template not found")
      const dir =
        typeof body.projectDir === "string" && body.projectDir
          ? body.projectDir
          : CRM.projectDir
      if (!FOLDER_RE.test(dir)) return failure(400, "invalid app request")
      if (used.has(dir)) {
        return failure(409, "a project with that name already exists")
      }
      used.add(dir)
      const access = body.access === "public" ? "public" : "space"
      // Named from the folder like a Ditto Code deploy, so two instances are
      // two apps (their access is set per service).
      const serviceName = `ditto-app-${serviceSuffix(dir)}`
      return {
        handled: true as const,
        status: 201,
        body: {
          templateId: CRM.id,
          projectDir: dir,
          serviceName,
          serviceUrl: `https://${serviceName}.example.test`,
          access,
          databaseId: "sim-db",
          fileCount: CRM.fileCount,
        },
      }
    }
  ),
]
