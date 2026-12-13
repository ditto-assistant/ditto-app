import type { MockOrgSpendPolicy } from "./spend";
import { appCatalogTools } from "./appCatalog";
import { reviewFixtures } from "./review";
/**
 * Deterministic fixture set for the mock Ditto API.
 *
 * `createBaseState()` builds the "org owner" world: Pat owns Omni Aura, is a
 * member of Klyro Labs and has a personal workspace with endpoints, apps,
 * provider keys and credits. Scenarios in ./scenarios derive from this state.
 */

export type Json = Record<string, unknown>;

export type SessionUser = {
  userID: string;
  email: string;
  emailVerified: boolean;
};

export type App = Json & {
  appID: string;
  name: string;
  slug: string;
  kind: string;
  parentAppID: string;
  enabled: boolean;
  archived: boolean;
  createdAt: string;
  ownerCompanyId: string;
};

export type Endpoint = Json & { id: string; companyId: string; slug: string };

export type MockState = ReturnType<typeof createBaseState>;

/** A short stand-in for the backend's Terms of Service, in the same Markdown shape. */
export const MOCK_TERMS = {
  id: 2,
  version: "2.0",
  published_at: "2026-05-17T19:24:50Z",
  content: [
    "# Terms of Service",
    "## Last Updated: May 17, 2026",
    "",
    'Welcome to Omni Aura LLC ("Omni Aura", "Ditto", "we", "us", or "our"). These Terms of Service ("Terms") govern your access to and use of our Services.',
    "",
    "### 1. Eligibility",
    "",
    "You must be at least 18 years old to use the Services.",
    "",
    "### 2. Account Creation and Security",
    "",
    "You are responsible for:",
    "",
    "* Providing accurate account information.",
    "* Maintaining the confidentiality of your credentials, devices, API keys, and connected accounts.",
    "* Notifying us at [support@heyditto.ai](mailto:support@heyditto.ai) of unauthorized access.",
  ].join("\n"),
};

export function createBaseState(now: () => number = Date.now) {
  const nowISO = () => new Date(now()).toISOString();
  const daysAgo = (days: number) => new Date(now() - days * 86_400_000).toISOString();
  let counter = 100;
  const id = (prefix: string) => `${prefix}-${(counter++).toString(36)}`;
  // Deterministic so endpoint and key ids survive a scenario reset and can be linked to.
  const uuid = () => `00000000-0000-4000-8000-${String(counter++).padStart(12, "0")}`;

  const user: SessionUser = {
    userID: "uid-pat",
    email: "pat@omni.test",
    emailVerified: true,
  };
  /** Accounts signed in on this browser (the cookie roster); the first is active. */
  const accounts = [
    { ...user, displayName: "Pat Lee", active: true },
    {
      userID: "uid-pat-personal",
      email: "pat.lee@mail.test",
      displayName: "Pat (personal)",
      emailVerified: true,
      active: false,
    },
  ];

  const companies: Json[] = [
    {
      id: "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0001",
      slug: "pat",
      name: "Pat's workspace",
      description: "",
      createdAt: daysAgo(120),
      kind: "personal",
      mainKgID: "app_pat-main_uid-pat",
      role: "owner",
      toolApprovalExpiryMinutes: 0,
    },
    {
      id: "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002",
      slug: "omniaura",
      name: "Omni Aura",
      description: "The team building Ditto.",
      createdAt: daysAgo(400),
      kind: "company",
      mainKgID: "app_omniaura-main_uid-pat",
      role: "owner",
      toolApprovalExpiryMinutes: 0,
    },
    {
      id: "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0003",
      slug: "klyro",
      name: "Klyro Labs",
      description: "Design partners.",
      createdAt: daysAgo(30),
      kind: "company",
      mainKgID: "app_klyro-main_uid-sam",
      role: "member",
      toolApprovalExpiryMinutes: 0,
    },
  ];
  const OMNI = companies[1]!.id as string;
  const KLYRO = companies[2]!.id as string;

  const members: Record<string, Json[]> = {
    [OMNI]: [
      {
        id: id("m"),
        userUid: "uid-pat",
        email: "pat@omni.test",
        name: "Pat Lee",
        handle: "pat",
        role: "owner",
        status: "active",
        createdAt: daysAgo(400),
      },
      {
        id: id("m"),
        userUid: "uid-sam",
        email: "sam@omni.test",
        name: "Sam Rivera",
        handle: "sam",
        role: "admin",
        status: "active",
        createdAt: daysAgo(300),
      },
      {
        id: id("m"),
        userUid: "uid-alex",
        email: "alex@omni.test",
        name: "Alex Kim",
        handle: "alexk",
        role: "member",
        status: "active",
        createdAt: daysAgo(90),
      },
      {
        id: id("m"),
        userUid: "uid-jo",
        email: "jo@contractor.io",
        name: "Jo Park",
        handle: "jopark",
        role: "viewer",
        status: "active",
        createdAt: daysAgo(12),
      },
      {
        id: id("m"),
        userUid: "uid-new",
        email: "new@omni.test",
        name: "",
        handle: "",
        role: "member",
        status: "invited",
        createdAt: daysAgo(1),
      },
    ],
    [KLYRO]: [
      {
        id: id("m"),
        userUid: "uid-sam",
        email: "sam@klyro.dev",
        name: "Sam Rivera",
        handle: "sam",
        role: "owner",
        status: "active",
        createdAt: daysAgo(30),
      },
      {
        id: id("m"),
        userUid: "uid-pat",
        email: "pat@omni.test",
        name: "Pat Lee",
        handle: "pat",
        role: "member",
        status: "active",
        createdAt: daysAgo(20),
      },
    ],
  };
  /**
   * Ditto accounts outside every organization Pat belongs to: what the global
   * @handle search finds beyond the local directory, and what the consoles mark
   * "External". "samir" shares a prefix with member "sam" so the picker shows
   * internal-first ordering.
   */
  const people: Json[] = [
    {
      userUid: "uid-brian",
      email: "brian@omni.test",
      name: "Brian Cho",
      handle: "brian",
    },
    {
      userUid: "uid-morgan",
      email: "morgan@acme.com",
      name: "Morgan Vale",
      handle: "morgan",
    },
    {
      userUid: "uid-samir",
      email: "samir@else.io",
      name: "Samir Haddad",
      handle: "samir",
    },
    {
      userUid: "uid-patrice",
      email: "patrice@else.io",
      name: "Patrice Roux",
      handle: "patrice",
    },
  ];
  /** Pending ownership transfers by app id (`GET /admin/apps/{id}/transfer`). */
  const pendingTransfers: Record<string, Json> = {};
  const pendingAgentTransfers: Record<string, Json> = {};
  const invites: Record<string, Json[]> = {
    [OMNI]: [
      {
        id: id("inv"),
        email: "dana@omni.test",
        role: "member",
        status: "pending",
        expiresAt: new Date(now() + 10 * 86_400_000).toISOString(),
        acceptURL: "https://app.heyditto.ai/companies/accept/tok-dana",
      },
    ],
  };
  const domains: Record<string, Json[]> = {
    [OMNI]: [{ id: id("dom"), domain: "omni.test", autoJoinRole: "member" }],
  };
  // Claude auto-connect (Enterprise Managed Auth) settings by company id.
  const enterpriseAuth: Record<string, { enabled: boolean; trustedIssuer: string }> = {};
  const inviteLinks: Record<string, Json[]> = {
    [OMNI]: [
      {
        id: id("lnk"),
        url: "https://app.heyditto.ai/companies/join/tok-omni-1",
        token: "tok-omni-1",
        audience: "domains",
        allowedDomains: ["omni.test"],
        allowedEmails: [],
        role: "member",
        useCount: 4,
        createdAt: daysAgo(60),
        expiresAt: "",
        revokedAt: "",
        active: true,
      },
      {
        id: id("lnk"),
        url: "https://app.heyditto.ai/companies/join/tok-omni-2",
        token: "tok-omni-2",
        audience: "anyone",
        allowedDomains: [],
        allowedEmails: [],
        role: "viewer",
        useCount: 12,
        createdAt: daysAgo(200),
        expiresAt: daysAgo(10),
        revokedAt: "",
        active: false,
      },
    ],
  };
  // Organization-owned MCP connections. Deliberately a mix: one healthy OAuth
  // connection, one whose token has expired (the state the UI has to make
  // actionable rather than merely display), and one header-authenticated
  // connection that is paused.
  const mcpConnections: Record<string, Json[]> = {
    [OMNI]: [
      {
        id: "conn-linear",
        companyId: OMNI,
        name: "Linear",
        description: "Issues and projects",
        transport: "streamable_http",
        prefix: "linear",
        connectedByUid: "uid-pat",
        oauthStatus: "connected",
        enabled: true,
        createdAt: daysAgo(30),
        updatedAt: daysAgo(2),
        lastUsedAt: daysAgo(1),
        config: {
          url: "https://mcp.linear.app/mcp",
          authType: "oauth",
          headerNames: [],
        },
      },
      {
        id: "conn-github",
        companyId: OMNI,
        name: "GitHub",
        description: "Repos and pull requests",
        transport: "streamable_http",
        prefix: "github",
        connectedByUid: "uid-pat",
        oauthStatus: "expired",
        enabled: true,
        createdAt: daysAgo(60),
        updatedAt: daysAgo(10),
        lastUsedAt: daysAgo(9),
        config: {
          url: "https://api.githubcopilot.com/mcp/",
          authType: "oauth",
          headerNames: [],
        },
      },
      {
        id: "conn-internal",
        companyId: OMNI,
        name: "Internal tools",
        description: "Deploy and rollback",
        transport: "sse",
        prefix: "internal_tools",
        connectedByUid: "uid-pat",
        oauthStatus: "",
        enabled: false,
        createdAt: daysAgo(90),
        updatedAt: daysAgo(45),
        config: {
          url: "https://tools.omni.test/mcp",
          authType: "headers",
          // Names only. A value never leaves the server, so the fixture must
          // not pretend one does.
          headerNames: ["Authorization"],
        },
      },
    ],
  };
  // Parked tool calls. Two from ONE run_code script, so the queue's grouping is
  // exercised: to the person deciding, a script that held two tools is one
  // decision. The third is a standalone call classified by name rather than by
  // the server's own declaration — the case the UI has to be honest about.
  const toolApprovals: Json[] = [
    // History: calls that already ran, so the page has something to show after
    // a decision. One approved (with the JSON it returned), one pre-authorized,
    // one read that needed no decision, one declined.
    {
      id: "history-approved",
      status: "applied",
      resolution: "approved",
      surface: "inference_endpoint",
      endpointId: "",
      companyId: OMNI,
      sessionId: "sess-fleet-3",
      requestId: "req-h1",
      seq: 0,
      toolName: "jira__create_issue",
      toolTitle: "Create issue",
      mcpServerId: "conn-jira",
      summary: "jira__create_issue(project: ENG, summary: Rotate the staging keys)",
      tier: "gated",
      tierSource: "annotations",
      decidedByUid: "founder",
      arguments: { project: "ENG", summary: "Rotate the staging keys" },
      result: {
        id: "10442",
        key: "ENG-412",
        self: "https://issues.example.test/rest/api/3/issue/10442",
      },
      error: "",
      createdAt: daysAgo(0.05),
      executedAt: daysAgo(0.04),
      expiresAt: daysAgo(-1),
    },
    {
      id: "history-auto-allowed",
      status: "applied",
      resolution: "auto_allowed",
      surface: "inference_endpoint",
      endpointId: "",
      companyId: OMNI,
      sessionId: "sess-fleet-3",
      requestId: "req-h2",
      seq: 0,
      toolName: "linear__create_comment",
      toolTitle: "Create comment",
      mcpServerId: "conn-linear",
      summary: "linear__create_comment(issue: ENG-402, body: Deployed to staging)",
      tier: "gated",
      tierSource: "annotations",
      arguments: { issue: "ENG-402", body: "Deployed to staging" },
      result: { id: "c-9001", ok: true },
      error: "",
      createdAt: daysAgo(0.2),
      executedAt: daysAgo(0.2),
      expiresAt: daysAgo(-1),
    },
    {
      id: "history-read",
      status: "applied",
      resolution: "auto",
      surface: "inference_endpoint",
      endpointId: "",
      companyId: OMNI,
      sessionId: "sess-fleet-3",
      requestId: "req-h3",
      seq: 0,
      toolName: "github__list_issues",
      toolTitle: "List issues",
      mcpServerId: "conn-github",
      summary: "github__list_issues(repo: omniaura/api)",
      tier: "read",
      tierSource: "annotations",
      arguments: { repo: "omniaura/api" },
      result: { issues: [{ number: 7, title: "Flaky test" }] },
      error: "",
      createdAt: daysAgo(0.3),
      executedAt: daysAgo(0.3),
      expiresAt: daysAgo(-1),
    },
    // DITTO-1337: approved, but the app marks the action destructive, so the
    // approval filed a second confirmation instead of running it. It stays in
    // the queue, with its deadline, until its caller confirms or it lapses.
    {
      id: "awaiting-delete-issue",
      status: "awaiting_confirmation",
      resolution: "approved",
      surface: "inference_endpoint",
      endpointId: "",
      companyId: OMNI,
      sessionId: "sess-fleet-4",
      requestId: "req-a1",
      seq: 0,
      toolName: "jira__delete_issue",
      toolTitle: "Delete issue",
      mcpServerId: "",
      summary: "jira__delete_issue(issue_id_or_key: ENG-377)",
      tier: "gated",
      tierSource: "annotations",
      decidedByUid: "uid-pat",
      arguments: { issue_id_or_key: "ENG-377" },
      error:
        'Approved here, but jira marks "Delete Issue" as destructive, so it has NOT run yet. It needs a second confirmation before ' +
        new Date(now() + 25 * 60_000).toISOString().replace(/\.\d+Z$/, "Z") +
        ".",
      confirmation: {
        status: "awaiting_confirmation",
        proposalId: "prop-delete-377",
        confirmerUid: "uid-pat",
        appName: "jira",
        actionName: "Delete Issue",
        expiresAt: new Date(now() + 25 * 60_000).toISOString(),
        approvePath: "/api/v2/users/uid-pat/composio/actions/prop-delete-377/approve",
        denyPath: "/api/v2/users/uid-pat/composio/actions/prop-delete-377/deny",
      },
      createdAt: daysAgo(0.03),
      executedAt: daysAgo(0.01),
      expiresAt: "",
    },
    {
      id: "history-declined",
      status: "rejected",
      resolution: "",
      surface: "inference_endpoint",
      endpointId: "",
      companyId: OMNI,
      sessionId: "sess-fleet-4",
      requestId: "req-h4",
      seq: 0,
      toolName: "github__delete_branch",
      toolTitle: "Delete branch",
      mcpServerId: "conn-github",
      summary: "github__delete_branch(branch: main)",
      tier: "gated",
      tierSource: "heuristic",
      decidedByUid: "founder",
      arguments: { branch: "main" },
      error: "",
      createdAt: daysAgo(1),
      expiresAt: daysAgo(0.9),
    },
    {
      id: "approval-1",
      status: "pending",
      surface: "inference_endpoint",
      endpointId: "",
      companyId: OMNI,
      sessionId: "sess-fleet-1",
      requestId: "req-1",
      seq: 0,
      toolName: "github__delete_repo",
      toolTitle: "Delete repository",
      mcpServerId: "conn-github",
      summary: "github__delete_repo(repo: omniaura/legacy)",
      tier: "gated",
      tierSource: "annotations",
      arguments: { repo: "omniaura/legacy" },
      error: "",
      createdAt: daysAgo(0),
      expiresAt: daysAgo(-1),
    },
    {
      id: "approval-2",
      status: "pending",
      surface: "inference_endpoint",
      endpointId: "",
      companyId: OMNI,
      sessionId: "sess-fleet-1",
      requestId: "req-1",
      seq: 1,
      toolName: "linear__delete_issue",
      toolTitle: "Delete issue",
      mcpServerId: "conn-linear",
      summary: "linear__delete_issue(id: ENG-402)",
      tier: "gated",
      tierSource: "annotations",
      arguments: { id: "ENG-402" },
      error: "",
      createdAt: daysAgo(0),
      expiresAt: daysAgo(-1),
    },
    // One agent turn that queued the same Jira edit three times across two
    // scripts: one decision, so the queue offers Approve all / Deny all.
    {
      id: "approval-jira-1",
      status: "pending",
      surface: "inference_endpoint",
      endpointId: "",
      companyId: OMNI,
      sessionId: "sess-fleet-5",
      requestId: "req-3",
      seq: 0,
      toolName: "jira__edit_issue",
      toolTitle: "Jira: edit issue",
      mcpServerId: "conn-jira",
      summary: "jira__edit_issue(issue_id_or_key: ENG-410, parent: ENG-400)",
      tier: "gated",
      tierSource: "heuristic",
      arguments: { issue_id_or_key: "ENG-410", parent: "ENG-400" },
      error: "",
      createdAt: daysAgo(0.01 * 3),
      expiresAt: daysAgo(-1),
    },
    {
      id: "approval-jira-2",
      status: "pending",
      surface: "inference_endpoint",
      endpointId: "",
      companyId: OMNI,
      sessionId: "sess-fleet-5",
      requestId: "req-3",
      seq: 1,
      toolName: "jira__edit_issue",
      toolTitle: "Jira: edit issue",
      mcpServerId: "conn-jira",
      summary: "jira__edit_issue(issue_id_or_key: ENG-411, parent: ENG-400)",
      tier: "gated",
      tierSource: "heuristic",
      arguments: { issue_id_or_key: "ENG-411", parent: "ENG-400" },
      error: "",
      createdAt: daysAgo(0.01 * 2),
      expiresAt: daysAgo(-1),
    },
    {
      id: "approval-jira-3",
      status: "pending",
      surface: "inference_endpoint",
      endpointId: "",
      companyId: OMNI,
      sessionId: "sess-fleet-5",
      requestId: "req-4",
      seq: 0,
      toolName: "jira__edit_issue",
      toolTitle: "Jira: edit issue",
      mcpServerId: "conn-jira",
      summary: "jira__edit_issue(issue_id_or_key: ENG-412, parent: ENG-400)",
      tier: "gated",
      tierSource: "heuristic",
      arguments: { issue_id_or_key: "ENG-412", parent: "ENG-400" },
      error: "",
      createdAt: daysAgo(0.01 * 1),
      expiresAt: daysAgo(-1),
    },
    {
      id: "approval-3",
      status: "pending",
      surface: "inference_endpoint",
      endpointId: "",
      companyId: OMNI,
      sessionId: "sess-fleet-2",
      requestId: "req-2",
      seq: 0,
      toolName: "internal_tools__deploy_service",
      toolTitle: "Deploy service",
      mcpServerId: "conn-internal",
      summary: "internal_tools__deploy_service(service: api)",
      tier: "gated",
      tierSource: "heuristic",
      arguments: { service: "api" },
      error: "",
      createdAt: daysAgo(1),
      expiresAt: daysAgo(-1),
    },
  ];
  const mcpRequests: Record<string, Json[]> = {
    [OMNI]: [
      {
        id: id("req"),
        userUid: "uid-alex",
        requesterName: "Alex Kim",
        requesterEmail: "alex@omni.test",
        mcpServerId: "srv-linear",
        mcpServerName: "Linear",
        mcpServerDescription: "Issue tracking",
        status: "pending",
        requestedAt: daysAgo(2),
        reviewedAt: "",
        reviewedByUid: "",
      },
      {
        id: id("req"),
        userUid: "uid-sam",
        requesterName: "Sam Rivera",
        requesterEmail: "sam@omni.test",
        mcpServerId: "srv-github",
        mcpServerName: "GitHub",
        mcpServerDescription: "Repos and PRs",
        status: "approved",
        requestedAt: daysAgo(40),
        reviewedAt: daysAgo(39),
        reviewedByUid: "uid-pat",
      },
    ],
  };

  const apps: App[] = [
    {
      appID: "acme-assistant-x9k2",
      name: "Acme Assistant",
      slug: "acme-assistant",
      kind: "app",
      parentAppID: "",
      enabled: true,
      archived: false,
      createdAt: daysAgo(80),
      ownerCompanyId: OMNI,
      // An org tool shared with one outside contractor: exercises the
      // External chip, the external banner and the trust switch.
      visibility: "shared",
      clientType: "server",
      trusted: true,
      shares: [
        {
          subjectType: "user",
          subjectId: "sam@contractor.example",
          createdAt: daysAgo(3),
        },
      ],
      metadata: {
        description: "Support copilot for Acme.",
        landingURL: "https://acme.example",
        appURL: "https://app.acme.example",
        xURL: "",
        youtubeURL: "",
        instagramURL: "",
        linkedinURL: "",
      },
    },
    {
      appID: "acme-faq-graph-q1",
      name: "Customer FAQ",
      slug: "acme-faq",
      kind: "graph",
      parentAppID: "acme-assistant-x9k2",
      enabled: true,
      archived: false,
      createdAt: daysAgo(70),
      ownerCompanyId: OMNI,
    },
    {
      appID: "ditto-core-8a1f",
      name: "Ditto",
      slug: "ditto",
      kind: "app",
      parentAppID: "",
      enabled: true,
      archived: false,
      createdAt: daysAgo(200),
      ownerCompanyId: OMNI,
      metadata: {
        description: "The first-party Ditto assistant.",
        landingURL: "https://heyditto.ai",
        appURL: "https://heyditto.ai",
        xURL: "",
        youtubeURL: "",
        instagramURL: "",
        linkedinURL: "",
      },
    },
    {
      appID: "ditto-social-2b7c",
      name: "Social",
      slug: "social",
      kind: "graph",
      parentAppID: "ditto-core-8a1f",
      enabled: true,
      archived: false,
      createdAt: daysAgo(60),
      ownerCompanyId: OMNI,
    },
    {
      appID: "ditto-translation-9e4d",
      name: "Translation",
      slug: "translation",
      kind: "graph",
      parentAppID: "ditto-core-8a1f",
      enabled: true,
      archived: false,
      createdAt: daysAgo(3),
      ownerCompanyId: OMNI,
    },
    {
      appID: "omniaura-main-01",
      name: "Omni Aura",
      slug: "omniaura",
      kind: "graph",
      parentAppID: "",
      enabled: true,
      archived: false,
      createdAt: daysAgo(400),
      ownerCompanyId: OMNI,
    },
    {
      appID: "support-playbook-77",
      name: "Support playbook",
      slug: "support-playbook",
      kind: "graph",
      parentAppID: "",
      enabled: true,
      archived: false,
      createdAt: daysAgo(15),
      ownerCompanyId: OMNI,
    },
    {
      appID: "pat-main-00",
      name: "Pat's workspace",
      slug: "pat",
      kind: "graph",
      parentAppID: "",
      enabled: true,
      archived: false,
      createdAt: daysAgo(120),
      ownerCompanyId: "",
    },
    {
      appID: "side-project-3f",
      name: "Side project",
      slug: "side-project",
      kind: "graph",
      parentAppID: "",
      enabled: true,
      archived: false,
      createdAt: daysAgo(9),
      ownerCompanyId: "",
    },
    {
      appID: "old-notes-archive",
      name: "Old notes",
      slug: "old-notes",
      kind: "graph",
      parentAppID: "",
      enabled: true,
      archived: true,
      createdAt: daysAgo(300),
      ownerCompanyId: "",
    },
  ];
  const graphKeys: Record<string, Json[]> = {
    "support-playbook-77": [
      {
        keyID: 4101,
        name: "GitHub Actions · docs",
        tools: ["search_memories", "save_memory"],
        createdAt: daysAgo(5),
      },
    ],
    "side-project-3f": [{ keyID: 4102, name: "Cursor", tools: [], createdAt: daysAgo(3) }],
  };
  const shares: Record<string, Json[]> = {
    "support-playbook-77": [
      {
        id: id("acl"),
        subjectType: "company",
        subjectId: OMNI,
        role: "owner",
        subjectName: "Omni Aura",
        subjectUsername: "omniaura",
      },
      {
        id: id("acl"),
        subjectType: "user",
        subjectId: "uid-jo",
        role: "viewer",
        subjectEmail: "jo@contractor.io",
        subjectName: "Jo Park",
        subjectUsername: "jopark",
      },
    ],
    "side-project-3f": [
      {
        id: id("acl"),
        subjectType: "company",
        subjectId: KLYRO,
        role: "editor",
        subjectName: "Klyro Labs",
        subjectUsername: "klyro",
      },
    ],
  };
  const keyThreads: Record<string, Json[]> = {};
  const adminKeys: Record<string, Json[]> = {
    "acme-assistant-x9k2": [
      {
        id: 9001,
        name: "Provisioning service",
        scopes: ["users:read", "users:write"],
        createdAt: daysAgo(60),
        lastUsedAt: daysAgo(0),
        revokedAt: null,
        revoked: false,
      },
      {
        id: 9002,
        name: "Old CI key",
        scopes: ["*"],
        createdAt: daysAgo(200),
        lastUsedAt: daysAgo(90),
        revokedAt: daysAgo(30),
        revoked: true,
      },
    ],
  };
  const publishRequests: Record<string, Json> = {
    "acme-assistant-x9k2": {
      appId: "acme-assistant-x9k2",
      name: "Acme Assistant",
      tagline: "Support that remembers",
      description: "Support copilot for Acme.",
      iconUrl: "",
      status: "pending",
      reviewNotes: "",
      requestedAt: daysAgo(3),
      reviewedAt: null,
    },
  };
  const tryoutLinks: Record<string, Json> = {
    "acme-assistant-x9k2": {
      appID: "acme-assistant-x9k2",
      token: "try-acme",
      acceptURL: "https://app.heyditto.ai/tryout/try-acme",
      enabled: true,
      requestedScopes: ["memories:read:app", "memories:create:app", "profile:read:name"],
      scopesLocked: false,
      createdAt: daysAgo(20),
      rotatedAt: null,
    },
  };
  const incomingTransfers: Json[] = [
    {
      transferId: 7001,
      appID: "design-system-kg",
      graphName: "Design system",
      fromUsername: "sam",
      fromEmail: "sam@klyro.dev",
      targetType: "company",
      companyName: "Omni Aura",
      createdAt: daysAgo(1),
      expiresAt: new Date(now() + 6 * 86_400_000).toISOString(),
    },
  ];
  const myInvitations: Json[] = [
    {
      companyID: "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0004",
      companySlug: "northwind",
      companyName: "Northwind",
      role: "admin",
      inviterUsername: "dana",
      inviterEmail: "dana@northwind.io",
      createdAt: daysAgo(2),
    },
  ];
  const joinOptions: Json[] = [
    {
      id: "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0005",
      slug: "omniaura-labs",
      name: "Omni Aura Labs",
      description: "",
      autoJoinRole: "member",
    },
  ];

  const endpoints: Endpoint[] = [
    {
      id: uuid(),
      companyId: "",
      slug: "fable-work",
      name: "Fable · Work",
      model: "gm/fable-5.1",
      kgId: "",
      systemPrompt: "You are Pat's coding partner. Prefer small, verified changes.",
      streamGranularity: "tool",
      spendPeriod: "monthly",
      spendLimitTokens: 2_000_000_000,
      spentTokens: 812_400_000,
      tools: ["search_memories", "save_memory", "web_search"],
      aliases: { fast: "openai/gpt-5.6-luna" },
      modelRoutes: { "claude-opus-4-1": "anthropic/claude-opus-4.1" },
      // What a new endpoint starts with (inference.DefaultKindRoutes).
      kindRoutes: {
        aside: "z-ai/glm-5.3-flash",
        probe: "z-ai/glm-5.3-flash",
        compaction: "anthropic/claude-sonnet-5",
      },
      // Sub-agents that ask for Opus run on Sonnet; the main loop keeps Opus.
      subagentRoutes: { "claude-opus-5": "anthropic/claude-sonnet-5" },
      modelMode: "passthrough",
      billingMode: "ditto",
      routingMode: "fast",
      createdByUid: "uid-pat",
      status: "active",
      activation: null,
      accessPolicy: null,
      providerOptions: {},
      contextCompaction: "balanced",
      speculativeCompaction: "auto",
      memoryDepth: 8,
      maxToolRounds: 8,
      codeMode: true,
      toolApprovalMode: "warn",
      autoApproveTools: [],
      recallEnabled: true,
      recordEnabled: true,
      recordTrace: true,
      recordAttachments: true,
      createdAt: daysAgo(40),
      updatedAt: daysAgo(1),
    },
    {
      id: uuid(),
      companyId: "",
      slug: "side-project",
      name: "Side project",
      model: "openai/gpt-5.6-luna",
      kgId: "app_side-project-3f_uid-pat",
      systemPrompt: "",
      streamGranularity: "final",
      spendPeriod: "never",
      spendLimitTokens: null,
      spentTokens: 22_010_000,
      tools: [],
      aliases: {},
      modelRoutes: {},
      kindRoutes: {},
      subagentRoutes: {},
      modelMode: "default",
      billingMode: "byok",
      routingMode: "cheap",
      createdByUid: "uid-pat",
      status: "active",
      activation: null,
      accessPolicy: null,
      providerOptions: { temperature: 0.2 },
      contextCompaction: "off",
      speculativeCompaction: "snapshot",
      memoryDepth: 5,
      maxToolRounds: 4,
      codeMode: true,
      toolApprovalMode: "park",
      autoApproveTools: ["save_memory"],
      recallEnabled: true,
      recordEnabled: false,
      recordTrace: false,
      recordAttachments: false,
      createdAt: daysAgo(9),
      updatedAt: daysAgo(9),
    },
    {
      id: uuid(),
      companyId: OMNI,
      slug: "omniaura-support",
      name: "Support endpoint",
      model: "anthropic/claude-sonnet-4",
      kgId: "app_support-playbook-77_uid-pat",
      systemPrompt: "Answer from the support playbook.",
      streamGranularity: "tool",
      spendPeriod: "monthly",
      spendLimitTokens: 10_000_000_000,
      spentTokens: 3_400_000_000,
      tools: [
        "search_memories",
        "slack_personal_list_threads",
        "slack_personal_read_messages",
        "slack_personal_search_messages",
        "slack_personal_send_message",
      ],
      aliases: {},
      modelRoutes: {},
      kindRoutes: {},
      subagentRoutes: {},
      modelMode: "default",
      billingMode: "both",
      routingMode: "balanced",
      createdByUid: "uid-pat",
      status: "active",
      activation: null,
      accessPolicy: {
        mintKeys: "selected",
        useKeys: "members",
        manage: "managers",
        selected: 1,
      },
      providerOptions: {},
      contextCompaction: "aggressive",
      speculativeCompaction: "off",
      memoryDepth: 12,
      maxToolRounds: 8,
      codeMode: true,
      toolApprovalMode: "park",
      autoApproveTools: [],
      requiredConnections: ["github", "jira"],
      // Slack is enabled below but on neither list: the production state that
      // the old picker drew as "shared" (DITTO-2393).
      optionalConnections: [],
      recallEnabled: true,
      recordEnabled: true,
      recordTrace: false,
      recordAttachments: true,
      createdAt: daysAgo(20),
      updatedAt: daysAgo(2),
    },
    // Dedicated Ditto Review endpoints: no memories injected, nothing
    // recorded, no tools. Review diffs must not land in a support endpoint.
    ...(["", OMNI] as const).map(
      (companyId): Endpoint => ({
        id: uuid(),
        companyId,
        slug: companyId ? "ditto-review-omniaura" : "ditto-review",
        name: "Ditto Review",
        model: "anthropic/claude-sonnet-5",
        kgId: "",
        systemPrompt: "",
        streamGranularity: "final",
        spendPeriod: "monthly",
        // Backend main gives a new review endpoint a $20/month limit.
        spendLimitTokens: 20 * 1_000_000_000,
        spentTokens: 0,
        tools: [],
        aliases: {},
        modelRoutes: {},
        modelMode: "default",
        billingMode: "ditto",
        routingMode: "balanced",
        createdByUid: "uid-pat",
        status: "active",
        activation: null,
        accessPolicy: companyId
          ? {
              mintKeys: "managers",
              useKeys: "members",
              manage: "managers",
              selected: 0,
            }
          : null,
        contextCompaction: "off",
        speculativeCompaction: "off",
        // As the backend's CreateReviewEndpoint makes it: no recall (memory
        // depth stays at the default but nothing is injected), sessions
        // recorded, no traces or attachments.
        memoryDepth: 5,
        maxToolRounds: 4,
        codeMode: false,
        toolApprovalMode: "off",
        autoApproveTools: [],
        providerOptions: { reasoning_effort: "low" },
        recallEnabled: false,
        recordEnabled: true,
        recordTrace: false,
        recordAttachments: false,
        createdAt: daysAgo(40),
        updatedAt: daysAgo(40),
      }),
    ),
  ];
  /** People named on an endpoint (org endpoints only): the access controls. */
  const endpointAccess: Record<string, Json[]> = {
    [endpoints[2]!.id]: [
      {
        memberUid: "uid-alex",
        email: "alex@omni.test",
        name: "Alex Kim",
        handle: "alexk",
        role: "member",
        access: "mint",
        grantedByUid: "uid-pat",
        createdAt: daysAgo(6),
        updatedAt: daysAgo(6),
      },
    ],
  };
  // Prompt history, keyed "<endpointId>:<harness>". Empty to start: an endpoint
  // with a prompt and no history is the real state of every endpoint configured
  // before the audit existed, and the panel has to render it.
  const promptRevisions: Record<string, Json[]> = {};
  const endpointKeys: Record<string, Json[]> = {
    [endpoints[0]!.id]: [
      {
        id: uuid(),
        serviceAccountId: "svc-acct-1",
        serviceAccountName: "GitHub Actions · deploy",
        endpointId: endpoints[0]!.id,
        name: "Cursor · MacBook",
        keyHint: "k7Qm",
        spendPeriod: "never",
        spendLimitTokens: null,
        spentTokens: 410_000_000,
        createdAt: daysAgo(30),
        expiresAt: null,
        lastUsedAt: daysAgo(0),
        revokedAt: null,
      },
      {
        id: uuid(),
        endpointId: endpoints[0]!.id,
        name: "Claude Code · CI",
        keyHint: "Zp2a",
        spendPeriod: "daily",
        spendLimitTokens: 250_000_000,
        spentTokens: 61_000_000,
        createdAt: daysAgo(4),
        expiresAt: new Date(now() + 26 * 86_400_000).toISOString(),
        lastUsedAt: daysAgo(1),
        revokedAt: null,
      },
      {
        id: uuid(),
        endpointId: endpoints[0]!.id,
        name: "Old laptop",
        keyHint: "9fRt",
        spendPeriod: "never",
        spendLimitTokens: null,
        spentTokens: 0,
        createdAt: daysAgo(100),
        expiresAt: null,
        lastUsedAt: daysAgo(60),
        revokedAt: daysAgo(50),
      },
    ],
  };
  const sessions: Record<string, Json[]> = {
    [endpoints[0]!.id]: [
      {
        id: uuid(),
        endpointId: endpoints[0]!.id,
        sessionKey: "sess_8f3a91c0",
        principalUid: "svc_4f1c9e1e0d3b4c58",
        principalKind: "service",
        principalName: "GitHub Actions · deploy",
        systemPromptHash: "a1b2",
        threadId: "thr-1",
        harness: "claude-code",
        model: "gm/fable-5.1",
        traceBytes: 412_000,
        turnCount: 42,
        firstSeenAt: daysAgo(2),
        lastSeenAt: daysAgo(0),
      },
      {
        id: uuid(),
        endpointId: endpoints[0]!.id,
        sessionKey: "sess_1c77e2d4",
        principalUid: "uid-pat",
        principalKind: "user",
        principalName: "",
        systemPromptHash: "a1b2",
        threadId: "thr-2",
        harness: "codex",
        model: "openai/gpt-5.6-luna",
        traceBytes: 98_000,
        turnCount: 9,
        firstSeenAt: daysAgo(6),
        lastSeenAt: daysAgo(5),
      },
    ],
  };
  const traces: Record<string, Json[]> = {};
  for (const list of Object.values(sessions)) {
    for (const session of list) {
      traces[session.id as string] = Array.from({ length: 4 }, (_, i) => ({
        id: uuid(),
        sessionId: session.id,
        model: session.model,
        requestedModel: i % 2 ? "claude-opus-4-1" : (session.model as string),
        provider: "gm",
        finishReason: "stop",
        kind: "chat",
        api: "chat.completions",
        bytes: 24_000 + i * 3_000,
        promptTokens: 41_208 - i * 1_000,
        completionTokens: 1_200 + i * 80,
        dittoTokenCost: 22_910,
        turnIndex: i + 1,
        toolCalls: i % 3,
        memoryInjected: 6,
        createdAt: daysAgo(1),
        // Cache accounting. Turn 4 deliberately reports NOTHING about the cache
        // so the unknown path is exercised: it must render as "not reported"
        // and stay out of the session hit rate, not read as a 0% hit.
        //
        // The card is the SERVING provider's (GM's for claude-opus-5: 4.25 /
        // 0.425 / 21.25), not the vendor list the BYOK estimate was struck at,
        // and the provider figure sits a little above the card total the way
        // production does — the cache-write premium the card does not carry.
        ...(i === 3
          ? {}
          : {
              cachedInputTokens: 41_208 - i * 1_000 - (900 + i * 40),
              cacheWriteInputTokens: 600 + i * 40,
              costBasis: "byok_estimate",
              inputPerMillion: 4.25,
              cachedInputPerMillion: 0.425,
              outputPerMillion: 21.25,
              providerCostUsd: 0.0489 + i * 0.0016,
            }),
      }));
    }
  }
  // Router savings, keyed by endpoint then window (days). The flagship endpoint
  // carries a full month of optimizations plus a wholesale provider discount;
  // the side project has traffic but nothing Ditto could remove yet.
  const savingsFor = (days: number, scale: number): Json => {
    const line = (strategy: string, requests: number, tokensSaved: number, usdSaved: number) => ({
      strategy,
      requests: Math.round(requests * scale),
      tokensSaved: Math.round(tokensSaved * scale),
      usdSaved: Number((usdSaved * scale).toFixed(4)),
    });
    const observedTurns = Math.round(17_100 * scale);
    const reclaimed = Math.round(395_600_000 * scale);
    const tokensPerTurn = 257_000;
    const turnsAdded = reclaimed / tokensPerTurn;
    return {
      windowDays: days,
      requests: Math.round(9_909 * scale),
      actualRequests: Math.round(9_000 * scale),
      estimatedRequests: Math.round(9_909 * scale) - Math.round(9_000 * scale),
      unpricedRequests: 0,
      actualUsd: Number((4_000 * scale).toFixed(2)),
      estimatedUsd: Number((4_483.7 * scale).toFixed(2)) - Number((4_000 * scale).toFixed(2)),
      tokensSaved: Math.round(418_684_000 * scale),
      usdSaved: Number((2_264.51 * scale).toFixed(2)),
      usdBilled: Number((4_483.7 * scale).toFixed(2)),
      savedShare: 0.3356,
      byStrategy: [
        line("provider_discount", 2_099, 12_400_000, 1_889.75),
        line("kind_route", 178, 9_800_000, 160.83),
        line("context_compaction", 5_139, 262_000_000, 129.55),
        line("tool_compression", 7_472, 41_200_000, 39.64),
        line("result_compression", 7_587, 88_400_000, 2.6),
        line("memory_ledger", 2_189, 4_884_000, 0.937),
        line("cache_keepalive", 64, 11_900_000, 41.2),
      ],
      sessionLongevity: {
        reclaimedContextTokens: reclaimed,
        estimatedTurnsAdded: Number(turnsAdded.toFixed(1)),
        tokensPerTurn,
        estTokensPerTurn: 20_000,
        observedTokensPerTurn: tokensPerTurn,
        usingObserved: true,
        observedTurns,
        observedSessions: Math.round(412 * scale),
        tracedTurns: Math.round(16_300 * scale),
        percentLonger: Number(((turnsAdded / observedTurns) * 100).toFixed(1)),
      },
      cacheKeepalive: {
        episodes: Math.round(64 * scale),
        resumed: Math.round(47 * scale),
        rescued: Math.round(39 * scale),
        replays: Math.round(151 * scale),
        gainUsd: Number((52.6 * scale).toFixed(4)),
        replayUsd: Number((11.4 * scale).toFixed(4)),
        netUsd: Number((41.2 * scale).toFixed(4)),
      },
    };
  };
  const emptySavings = (days: number): Json => ({
    windowDays: days,
    requests: 0,
    tokensSaved: 0,
    usdSaved: 0,
    usdBilled: 0,
    savedShare: 0,
    byStrategy: [],
    sessionLongevity: {
      reclaimedContextTokens: 0,
      estimatedTurnsAdded: 0,
      tokensPerTurn: 20_000,
      estTokensPerTurn: 20_000,
      observedTokensPerTurn: 0,
      usingObserved: false,
      observedTurns: 0,
      observedSessions: 0,
      tracedTurns: 0,
      percentLonger: 0,
    },
  });
  const savings: Record<string, Record<number, Json>> = {
    [endpoints[0]!.id]: {
      7: savingsFor(7, 0.23),
      30: savingsFor(30, 1),
      90: savingsFor(90, 2.6),
    },
    [endpoints[1]!.id]: {
      7: { ...emptySavings(7), requests: 14, usdBilled: 0.62 },
      30: { ...emptySavings(30), requests: 61, usdBilled: 2.9 },
      90: { ...emptySavings(90), requests: 61, usdBilled: 2.9 },
    },
  };
  // Kinds are the gateway's request archetypes (inference.RequestKind): a
  // Claude Code session sends its own turns, far more tool rounds, and asides
  // (titles, classifiers) under a smaller model id. `title` is the label
  // older gateways recorded before those were classified as asides.
  const modelsSeen: Record<string, Json[]> = {
    [endpoints[0]!.id]: [
      {
        requested: "claude-sonnet-5",
        resolvedModel: "anthropic/claude-sonnet-5",
        count: 3_912,
        lastSeenAt: daysAgo(0),
        kinds: {
          chat: 412,
          tool_round: 3_371,
          compaction: 21,
          structured_output: 108,
        },
        subagentCount: 1_240,
        subagentKinds: { chat: 180, tool_round: 1_060 },
      },
      {
        requested: "claude-opus-5",
        resolvedModel: "anthropic/claude-opus-5",
        count: 1_388,
        lastSeenAt: daysAgo(0),
        kinds: { chat: 131, tool_round: 1_257 },
        subagentCount: 910,
        subagentKinds: { chat: 90, tool_round: 820 },
      },
      {
        requested: "claude-haiku-4-5",
        resolvedModel: "anthropic/claude-haiku-4.5",
        count: 694,
        lastSeenAt: daysAgo(0),
        kinds: { aside: 588, title: 61, probe: 45 },
        subagentCount: 42,
        subagentKinds: { aside: 30, title: 12 },
      },
      {
        requested: "fable-work",
        resolvedModel: "gm/fable-5.1",
        count: 204,
        lastSeenAt: daysAgo(1),
        kinds: { chat: 96, tool_round: 108 },
      },
      {
        requested: "claude-opus-4-1",
        resolvedModel: "anthropic/claude-opus-4.1",
        count: 88,
        lastSeenAt: daysAgo(3),
        kinds: { chat: 20, tool_round: 68 },
      },
    ],
  };

  // Service accounts: non-human principals spend is attributed to. Two in
  // Omni Aura (one disabled), one personal.
  const serviceAccounts: Json[] = [
    {
      id: "svc-acct-1",
      serviceUid: "svc_4f1c9e1e0d3b4c58",
      companyId: OMNI,
      ownerUid: "uid-pat",
      name: "GitHub Actions · deploy",
      description: "PR review and release notes in ditto-assistant/*",
      status: "active",
      createdByUid: "uid-pat",
      liveKeys: 1,
      spendLimitTokens: 25_000_000_000,
      spendPeriod: "monthly",
      spentTokens: 6_120_000_000,
      createdAt: daysAgo(18),
      disabledAt: null,
    },
    {
      id: "svc-acct-2",
      serviceUid: "svc_9a7b2c3d4e5f6071",
      companyId: OMNI,
      ownerUid: "uid-pat",
      name: "Nightly evals",
      description: "Old benchmark runner",
      status: "disabled",
      createdByUid: "uid-dana",
      liveKeys: 0,
      spendLimitTokens: null,
      spendPeriod: "never",
      spentTokens: 2_900_000_000,
      createdAt: daysAgo(40),
      disabledAt: daysAgo(4),
    },
    {
      id: "svc-acct-3",
      serviceUid: "svc_0b1c2d3e4f506172",
      companyId: "",
      ownerUid: "uid-pat",
      name: "Homelab cron",
      description: "Summarises the morning feeds",
      status: "active",
      createdByUid: "uid-pat",
      liveKeys: 0,
      spendLimitTokens: null,
      spendPeriod: "never",
      spentTokens: 0,
      createdAt: daysAgo(9),
      disabledAt: null,
    },
  ];
  const agentAccounts: Json[] = [
    {
      id: "agt-1",
      agentUserID: "agent-hermes-01",
      agentCaller: "Hermes · research",
      status: "active",
      readonly: false,
      readScope: "all",
      createdAt: daysAgo(20),
      claimedAt: daysAgo(20),
      lastUsedAt: daysAgo(0),
      threadGrantCount: 0,
    },
    {
      id: "agt-2",
      agentUserID: "agent-openclaw-02",
      agentCaller: "OpenClaw · inbox",
      status: "paused",
      readonly: true,
      readScope: "restricted",
      createdAt: daysAgo(50),
      claimedAt: daysAgo(49),
      lastUsedAt: daysAgo(7),
      threadGrantCount: 3,
    },
  ];
  const chatAgents: Json[] = [
    {
      id: "ca-main",
      kind: "main",
      name: "Main",
      mainThreadId: "thr-main",
      kgId: "",
      status: "active",
      pinned: true,
      threadCount: 214,
      lastActivityAt: daysAgo(0),
      createdAt: daysAgo(400),
      updatedAt: daysAgo(0),
      metadata: {},
      connections: [],
    },
    {
      id: "ca-deploy",
      kind: "chat",
      name: "Deploy bot",
      mainThreadId: "thr-deploy",
      kgId: "",
      status: "active",
      pinned: false,
      threadCount: 12,
      lastActivityAt: daysAgo(1),
      createdAt: daysAgo(30),
      updatedAt: daysAgo(1),
      metadata: {},
      connections: [
        {
          id: "conn-1",
          agentId: "ca-deploy",
          kind: "mcp_api_key",
          refId: "5011",
          name: "GitHub Actions",
          sessionCooldownSeconds: 600,
          createdAt: daysAgo(30),
          lastUsedAt: daysAgo(1),
          expiresAt: null,
          revokedAt: null,
        },
      ],
    },
  ];
  const connections: Record<string, Json[]> = {
    "ca-deploy": chatAgents[1]!.connections as Json[],
    "ca-main": [],
  };
  // A backend with the column always answers it; the console reads an absent
  // field as "this backend cannot store optional apps".
  for (const endpoint of endpoints) endpoint.optionalConnections ??= [];
  for (const endpoint of endpoints) {
    const agentId = `endpoint-agent-${endpoint.id}`;
    chatAgents.push({
      id: agentId,
      kind: "chat",
      name: endpoint.name,
      mainThreadId: agentId,
      kgId: endpoint.kgId,
      status: "active",
      metadata: {},
    });
    connections[agentId] = [
      {
        id: `conn-${endpoint.id}`,
        agentId,
        kind: "inference_endpoint",
        refId: endpoint.id,
        isWriteOwner: true,
      },
    ];
  }
  const mcpKeys: Json[] = [
    {
      id: 5011,
      name: "GitHub Actions",
      createdAt: daysAgo(30),
      lastUsedAt: daysAgo(1),
      revokedAt: null,
      expiresAt: null,
      agentId: "ca-deploy",
    },
    {
      id: 5012,
      name: "Cursor · desktop",
      createdAt: daysAgo(10),
      lastUsedAt: daysAgo(0),
      revokedAt: null,
      expiresAt: new Date(now() + 20 * 86_400_000).toISOString(),
      agentId: null,
    },
    {
      id: 5013,
      name: "Old key",
      createdAt: daysAgo(300),
      lastUsedAt: daysAgo(200),
      revokedAt: daysAgo(100),
      expiresAt: null,
      agentId: null,
    },
  ];
  // Mirrors the real tool engine catalog shape (GET /api/v5/inference/tools and
  // /api/v5/mcp/tools): Ditto built-ins in the "built-in" group, the settings
  // tools, and one group per connected MCP server or app. The previous fixture
  // invented tools that do not exist (`web_search`, `list_threads`) and groups
  // the backend never sends, so the simulator and `bun run qa` misrepresented
  // the endpoint tool picker — including hiding the fact that the social search
  // tools were missing from this surface.
  const mcpTools: Json[] = [
    {
      name: "search_memories",
      title: "Search memories",
      description:
        "Semantic search over the user's saved memories. Pass one or more natural-language queries; returns matching memory snippets with ids.",
      kind: "read",
      group: "built-in",
      enabled: true,
      requiresApproval: false,
    },
    {
      name: "search_subjects",
      title: "Search subjects",
      description:
        "Search the user's knowledge-graph subjects (topics/entities) by natural-language query.",
      kind: "read",
      group: "built-in",
      enabled: true,
      requiresApproval: false,
    },
    {
      name: "fetch_memories",
      title: "Fetch memories",
      description: "Fetch full memory content by id (ids returned from search_memories).",
      kind: "read",
      group: "built-in",
      enabled: true,
      requiresApproval: false,
    },
    {
      name: "save_memory",
      title: "Save memory",
      description: "Save a new memory to the user's knowledge graph. Additive.",
      kind: "read",
      group: "built-in",
      enabled: true,
      requiresApproval: false,
    },
    {
      name: "save_artifact",
      title: "Save artifact",
      description: "Save a generated document as a user-owned artifact the user can open later.",
      kind: "read",
      group: "built-in",
      enabled: true,
      requiresApproval: false,
    },
    {
      name: "search_web",
      title: "Search the web",
      description:
        "Search the public web. Pass one or more queries; returns titles, URLs, and snippets.",
      kind: "read",
      group: "built-in",
      enabled: true,
      requiresApproval: false,
    },
    {
      name: "search_x",
      title: "Search X (Twitter)",
      description:
        "Search X (Twitter) posts. Returns posts with author, date, and engagement counts. Use it for what people are saying right now.",
      kind: "read",
      group: "built-in",
      enabled: true,
      requiresApproval: false,
    },
    {
      name: "search_instagram",
      title: "Search Instagram",
      description:
        "Search public Instagram profiles by keyword, name, or username. Returns profile links with follower and post counts.",
      kind: "read",
      group: "built-in",
      enabled: true,
      requiresApproval: false,
    },
    {
      name: "search_facebook",
      title: "Search Facebook",
      description:
        "Search public Facebook posts from the Meta Ad Library by keyword, phrase, or hashtag.",
      kind: "read",
      group: "built-in",
      enabled: true,
      requiresApproval: false,
    },
    {
      // Catalogued but gated off, mirroring production: social_search_tiktok
      // ships disabled until the platform Desearch plan covers TikTok. The
      // picker must show it unselectable rather than omit it.
      name: "search_tiktok",
      title: "Search TikTok",
      description: "Search TikTok videos by keyword or phrase.",
      kind: "read",
      group: "built-in",
      enabled: false,
      requiresApproval: false,
    },
    {
      name: "read_links",
      title: "Read web pages",
      description: "Fetch and read the contents of one or more web URLs.",
      kind: "read",
      group: "built-in",
      enabled: true,
      requiresApproval: false,
    },
    {
      name: "execute_agent_job",
      title: "Run a Ditto Code agent task",
      description:
        "Launch a Ditto Code agent job — a sandboxed coding harness that can run commands, edit files, and work in a repo.",
      kind: "write",
      group: "built-in",
      enabled: true,
      requiresApproval: true,
    },
    {
      name: "set_custom_theme",
      title: "Set custom theme",
      description:
        "Propose a full custom color theme built around a single seed color. Does NOT apply the change — returns a proposal the user confirms.",
      kind: "write",
      group: "settings",
      enabled: true,
      requiresApproval: true,
    },
    {
      name: "github__list_issues",
      title: "github: list issues",
      description: "List issues on a repository.",
      kind: "read",
      group: "mcp: github",
      enabled: true,
      requiresApproval: false,
    },
    {
      name: "github__create_issue",
      title: "github: create issue",
      description: "Open a new issue on a repository.",
      kind: "write",
      group: "mcp: github",
      enabled: true,
      requiresApproval: true,
    },
    {
      name: "notion__search_pages",
      title: "Notion: search pages",
      description: "Search pages in the connected Notion workspace.",
      kind: "read",
      group: "Notion",
      enabled: true,
      requiresApproval: false,
    },
    {
      name: "linear__create_issue",
      title: "Linear: create issue",
      description: "Create an issue in the connected Linear workspace.",
      kind: "write",
      group: "Linear",
      enabled: true,
      requiresApproval: true,
    },
  ];
  const providerCatalog = [
    {
      slug: "openrouter",
      displayName: "OpenRouter",
      category: "llm",
      kind: "aggregator",
      status: "active",
      keyType: "authorization",
      docsUrl: "https://openrouter.ai/keys",
      keyPrefixHints: ["sk-or-v1-"],
      paramSchema: {},
    },
    {
      slug: "openai",
      displayName: "OpenAI",
      category: "llm",
      kind: "vendor",
      status: "active",
      keyType: "authorization",
      docsUrl: "https://platform.openai.com/api-keys",
      keyPrefixHints: ["sk-"],
      paramSchema: {},
    },
    {
      slug: "anthropic",
      displayName: "Anthropic",
      category: "llm",
      kind: "vendor",
      status: "active",
      keyType: "x-api-key",
      docsUrl: "https://console.anthropic.com/settings/keys",
      keyPrefixHints: ["sk-ant-"],
      paramSchema: {},
    },
    {
      slug: "google_gemini",
      displayName: "Google Gemini",
      category: "llm",
      kind: "vendor",
      status: "active",
      keyType: "authorization",
      docsUrl: "https://aistudio.google.com/app/apikey",
      keyPrefixHints: ["AIza"],
      paramSchema: {},
    },
    {
      slug: "groq",
      displayName: "Groq",
      category: "llm",
      kind: "vendor",
      status: "active",
      keyType: "authorization",
      docsUrl: "https://console.groq.com/keys",
      keyPrefixHints: ["gsk_"],
      paramSchema: {},
    },
    {
      slug: "vercel_ai_gateway",
      displayName: "Vercel AI Gateway",
      category: "llm",
      kind: "aggregator",
      status: "active",
      keyType: "authorization",
      docsUrl: "https://vercel.com/docs/ai-gateway",
      keyPrefixHints: [],
      paramSchema: {},
    },
    {
      slug: "cloudflare_ai_gateway",
      displayName: "Cloudflare AI Gateway",
      category: "llm",
      kind: "aggregator",
      status: "active",
      keyType: "authorization",
      docsUrl: "https://developers.cloudflare.com/ai-gateway/",
      keyPrefixHints: [],
      paramSchema: {
        properties: {
          account_id: {
            title: "Account id",
            description: "The Cloudflare account that owns the gateway.",
          },
          gateway_id: {
            title: "Gateway id",
            description: "The gateway name from the Cloudflare dashboard.",
          },
        },
        required: ["account_id", "gateway_id"],
      },
    },
    {
      slug: "custom_openai",
      displayName: "OpenAI-compatible host",
      category: "llm",
      kind: "self_hosted",
      status: "active",
      keyType: "authorization",
      docsUrl: "",
      keyPrefixHints: [],
      paramSchema: {
        properties: {
          base_url: {
            title: "Base URL",
            description: "Root URL ending in /v1.",
          },
        },
        required: ["base_url"],
      },
    },
    {
      slug: "gm",
      displayName: "GM",
      category: "llm",
      kind: "decentralized",
      status: "active",
      keyType: "authorization",
      docsUrl: "https://saygm.com",
      keyPrefixHints: ["gm_live_"],
      paramSchema: {},
    },
  ];
  // The simulator mirrors the persisted API contract: this state belongs to the
  // backend fixture, never to either console's local storage.
  const templates = [
    {
      id: "google-docs-notion",
      version: 1,
      name: "Google Docs to Notion",
      description:
        "A personal assistant that prepares or copies a selected Google Doc into a selected Notion destination when you ask.",
      agentName: "Docs to Notion assistant",
      instructions: "Use the selected Google Doc and Notion destination only when asked.",
      requirements: [
        {
          id: "google-docs",
          label: "Connect Google Docs",
          kind: "app_connection",
          provider: "composio",
          toolkitSlug: "googledocs",
          required: true,
        },
        {
          id: "notion",
          label: "Connect Notion",
          kind: "app_connection",
          provider: "composio",
          toolkitSlug: "notion",
          required: true,
        },
      ],
      firstPrompt: "Choose a Google Doc and a Notion destination.",
    },
  ];
  const onboardingJourneys: Json[] = [];
  /**
   * The account onboarding profile shared with the Ditto app. The base world
   * is an established account that never met the unified setup (no row), so
   * its credit offer has lapsed; `new-developer` makes it a fresh signup.
   */
  const onboardingProfile = {
    exists: false,
    role: "",
    roleDetail: "",
    acquisition: {} as Record<string, string>,
    steps: {} as Record<string, string>,
    startedAt: null as string | null,
    completedAt: null as string | null,
    dismissedAt: null as string | null,
    revision: 0,
    credits: {
      signupGrant: 1_000_000_000,
      cap: 5_000_000_000,
      earned: 0,
      eligible: false,
      eligibleUntil: null as string | null,
      rewards: [] as Array<{
        group: string;
        amount: number;
        grantedAt?: string;
      }>,
      catalog: [
        { group: "github", amount: 2_000_000_000 },
        { group: "google_workspace", amount: 2_000_000_000 },
        { group: "default", amount: 1_000_000_000 },
      ],
    },
  };
  const personalKeys: Json[] = [
    {
      id: uuid(),
      label: "",
      provider: "openrouter",
      keyHint: "7f2a",
      keyType: "authorization",
      configured: true,
      enabled: true,
      metadata: {},
    },
    {
      id: uuid(),
      label: "",
      provider: "anthropic",
      keyHint: "c91e",
      keyType: "x-api-key",
      configured: true,
      enabled: false,
      metadata: {},
    },
  ];
  const personalShares: Record<string, Json[]> = {
    openrouter: [{ companyId: OMNI, companyName: "Omni Aura", companySlug: "omniaura" }],
  };
  const companyKeys: Record<string, Json[]> = {
    [OMNI]: [
      {
        id: uuid(),
        provider: "openrouter",
        catalogSlug: "openrouter",
        keyHint: "7f2a",
        keyType: "authorization",
        baseUrlOverride: "",
        templateParams: {},
        source: "shared",
        sharedFromUid: "uid-pat",
        addedByUid: "uid-pat",
        priority: 10,
        enabled: true,
        createdAt: daysAgo(3),
        updatedAt: daysAgo(3),
        lastUsedAt: daysAgo(0),
      },
      {
        id: uuid(),
        provider: "vercel_ai_gateway",
        catalogSlug: "vercel_ai_gateway",
        keyHint: "q0zt",
        keyType: "authorization",
        baseUrlOverride: "",
        templateParams: {},
        source: "direct",
        sharedFromUid: "",
        addedByUid: "uid-dana",
        priority: 20,
        enabled: true,
        createdAt: daysAgo(12),
        updatedAt: daysAgo(12),
        lastUsedAt: daysAgo(1),
      },
    ],
  };
  const companyKeyEvents: Record<string, Json[]> = {
    [OMNI]: [
      {
        id: 1,
        keyId: "",
        actorUid: "uid-dana",
        event: "added",
        provider: "vercel_ai_gateway",
        meta: {},
        createdAt: daysAgo(12),
      },
      {
        id: 2,
        keyId: "",
        actorUid: "uid-pat",
        event: "shared",
        provider: "openrouter",
        meta: {},
        createdAt: daysAgo(3),
      },
    ],
  };
  const companyCredits: Record<string, Json> = {
    [OMNI]: {
      balanceTokens: 12_400_000_000,
      balanceMillicents: 1_240_000,
      allowances: [
        {
          memberUid: "svc_4f1c9e1e0d3b4c58",
          period: "monthly",
          limitTokens: 25_000_000_000,
          usedTokens: 6_120_000_000,
          windowStart: daysAgo(5),
          enabled: true,
          grantedByUid: "uid-pat",
        },
        {
          memberUid: "uid-sam",
          period: "monthly",
          limitTokens: 2_000_000_000,
          usedTokens: 412_000_000,
          windowStart: daysAgo(5),
          enabled: true,
          grantedByUid: "uid-pat",
        },
      ],
      purchases: [
        {
          id: 1,
          paymentId: "cs_test_omni_1",
          createdByUid: "uid-pat",
          cents: 5000,
          tokens: 5_000_000_000,
          createdAt: daysAgo(20),
        },
        {
          id: 2,
          paymentId: "transfer:uid-pat:1",
          createdByUid: "uid-pat",
          cents: 0,
          tokens: 8_000_000_000,
          createdAt: daysAgo(4),
        },
      ],
    },
    [KLYRO]: {
      balanceTokens: 0,
      balanceMillicents: 0,
      allowances: [],
      purchases: [],
    },
  };
  /**
   * One ledger of spend rows (the backend's company_spend), grouped by the
   * requested key: every grouping sums to the same calls and dollars, as
   * the backend's single GROUP BY does. The Ditto Review endpoint's spend
   * is in it. Member labels match the organization's roster.
   */
  const usageLedger: {
    member: string;
    endpoint: string;
    provider: string;
    leg: string;
    calls: number;
    dittoTokens: number;
    listPriceTokens: number;
    promptTokens: number;
    completionTokens: number;
  }[] = [
    {
      member: "uid-pat",
      endpoint: "omniaura-support",
      provider: "openrouter",
      leg: "ditto",
      calls: 64,
      dittoTokens: 520_000_000,
      listPriceTokens: 540_000_000,
      promptTokens: 2_100_000,
      completionTokens: 300_000,
    },
    {
      member: "uid-sam",
      endpoint: "fable-work",
      provider: "gm",
      leg: "ditto",
      calls: 51,
      dittoTokens: 410_000_000,
      listPriceTokens: 430_000_000,
      promptTokens: 1_700_000,
      completionTokens: 240_000,
    },
    {
      member: "uid-sam",
      endpoint: "ditto-review-omniaura",
      provider: "openrouter",
      leg: "ditto",
      calls: 14,
      dittoTokens: 380_000_000,
      listPriceTokens: 395_000_000,
      promptTokens: 1_400_000,
      completionTokens: 150_000,
    },
    {
      member: "uid-alex",
      endpoint: "omniaura-support",
      provider: "vercel_ai_gateway",
      leg: "byok",
      calls: 22,
      dittoTokens: 0,
      listPriceTokens: 300_000_000,
      promptTokens: 800_000,
      completionTokens: 90_000,
    },
    {
      member: "svc_4f1c9e1e0d3b4c58",
      endpoint: "",
      provider: "gm",
      leg: "ditto",
      calls: 9,
      dittoTokens: 60_000_000,
      listPriceTokens: 62_000_000,
      promptTokens: 200_000,
      completionTokens: 30_000,
    },
  ];
  const usageRows = (
    groupBy: string,
    onlyMember = "",
    /** More company_spend rows (Ditto Review's billed runs, read from the world). */
    extra: typeof usageLedger = [],
    /**
     * The organization asked about. The ledger is Omni Aura's traffic (its
     * members, its service account): another organization has none of it
     * (round 17 evaluator H2: empty-org showed Omni Aura's usage).
     */
    companyId = OMNI,
  ) => {
    const key = (
      ["member", "endpoint", "provider", "leg"].includes(groupBy) ? groupBy : "member"
    ) as "member" | "endpoint" | "provider" | "leg";
    const memberLabels: Record<string, [string, string]> = {
      svc_4f1c9e1e0d3b4c58: ["GitHub Actions · deploy", "service"],
      "uid-pat": ["Pat Lee", "user"],
      "uid-sam": ["Sam Rivera", "user"],
      "uid-alex": ["Alex Kim", "user"],
      "uid-jo": ["Jo Park", "user"],
      "ditto-review": ["Ditto Review", "service"],
    };
    // SummarizeCompanySpend buckets "endpoint" by endpoint_id::text (a UUID,
    // "" without one): the console names them from the endpoint list.
    const bucketOf = (row: (typeof usageLedger)[number]) =>
      key === "endpoint"
        ? row.endpoint
          ? (endpoints.find((e) => e.slug === row.endpoint && e.companyId === OMNI)?.id ??
            endpoints.find((e) => e.slug === row.endpoint)?.id ??
            "")
          : ""
        : row[key];
    const groups = new Map<string, (typeof usageLedger)[number][]>();
    for (const row of [...(companyId === OMNI ? usageLedger : []), ...extra]) {
      if (onlyMember && row.member !== onlyMember) continue;
      const bucket = bucketOf(row);
      groups.set(bucket, [...(groups.get(bucket) ?? []), row]);
    }
    return [...groups.entries()]
      .map(([bucket, rows]) => {
        const sum = (
          field: "calls" | "dittoTokens" | "listPriceTokens" | "promptTokens" | "completionTokens",
        ) => rows.reduce((n, r) => n + r[field], 0);
        return {
          bucket,
          ...(key === "member" && memberLabels[bucket]
            ? {
                bucketLabel: memberLabels[bucket]![0],
                bucketKind: memberLabels[bucket]![1],
              }
            : {}),
          calls: sum("calls"),
          dittoTokens: sum("dittoTokens"),
          listPriceTokens: sum("listPriceTokens"),
          byokListPriceTokens: rows
            .filter((r) => r.leg === "byok")
            .reduce((n, r) => n + r.listPriceTokens, 0),
          promptTokens: sum("promptTokens"),
          completionTokens: sum("completionTokens"),
        };
      })
      .sort((a, b) => b.dittoTokens - a.dittoTokens || b.listPriceTokens - a.listPriceTokens);
  };
  // Endpoint health as the status endpoint reports it: one degraded provider
  // so the panel's degraded state is exercised, and the window behind the
  // verdict, which is the part the panel exists to show.
  const endpointHealth: Json = {
    checkedAt: nowISO(),
    model: "gm/fable-5.1",
    failoverReturn: "session",
    degraded: true,
    providers: [
      {
        provider: "gm",
        model: "fable-5.1",
        state: "degraded",
        reason: "3 first-token timeouts in the window",
        since: nowISO(),
        windowCalls: 11,
        windowErrors: 4,
        windowTimeouts: 3,
        p95TtftMs: 41_200,
        baselineP95TtftMs: 5_100,
      },
      {
        provider: "openrouter",
        model: "openai/gpt-5.6-luna",
        state: "healthy",
        reason: "",
        since: nowISO(),
        windowCalls: 96,
        windowErrors: 0,
        windowTimeouts: 0,
        p95TtftMs: 1_240,
        baselineP95TtftMs: 1_180,
      },
    ],
    probes: [
      {
        provider: "gm",
        model: "fable-5.1",
        ok: false,
        httpStatus: 529,
        latencyMs: 75_012,
        error: "no first token within the ingress budget",
        probedAt: nowISO(),
      },
    ],
  };

  const providerStats = [
    {
      provider: "gm",
      providerModel: "gm/fable-5.1",
      calls: 412,
      errors: 3,
      p50TtftMs: 640,
      p95TtftMs: 1_900,
      p50TokensPerS: 88.2,
      avgCostMillicentsPer1k: 1_050,
      promptTokens: 38_400_000,
      completionTokens: 820_000,
      costMillicents: 41_300,
      cachedTokens: 37_900_000,
      cachedTokensCalls: 405,
      cachedTokensPromptTokens: 37_980_000,
      costCalls: 412,
      // Recorded turns valued at GM's card for the model: reads dominate the
      // tokens, writes dominate the money, and GM's own figure lands above the
      // card total by the write premium the card does not carry.
      costBreakdown: {
        turns: 405,
        pricedTurns: 398,
        freshInputTokens: 46_000,
        cachedInputTokens: 37_600_000,
        cacheWriteInputTokens: 2_140_000,
        unsplitInputTokens: 0,
        outputTokens: 812_000,
        freshInputUsd: 0.3864,
        cachedInputUsd: 7.896,
        cacheWriteUsd: 17.976,
        unsplitInputUsd: 0,
        outputUsd: 34.104,
        cachedAtInputRateTurns: 0,
        providerCostTurns: 398,
        providerCostUsd: 63.84,
      },
    },
    {
      provider: "openrouter",
      providerModel: "anthropic/claude-sonnet-4",
      calls: 188,
      errors: 0,
      p50TtftMs: 910,
      p95TtftMs: 2_400,
      p50TokensPerS: 64.5,
      avgCostMillicentsPer1k: 1_500,
      promptTokens: 9_100_000,
      completionTokens: 410_000,
      costMillicents: 14_600,
      cachedTokens: 4_050_000,
      cachedTokensCalls: 96,
      cachedTokensPromptTokens: 5_400_000,
      costCalls: 188,
      // A route whose provider reports usage but never a per-call cost, and
      // whose model publishes no cache-read rate: reads are valued at the
      // input rate and said so, and there is no provider figure to compare.
      // Two turns said nothing about the cache and stay unsplit.
      costBreakdown: {
        turns: 96,
        pricedTurns: 96,
        freshInputTokens: 1_290_000,
        cachedInputTokens: 4_050_000,
        cacheWriteInputTokens: 0,
        unsplitInputTokens: 60_000,
        outputTokens: 210_000,
        freshInputUsd: 3.87,
        cachedInputUsd: 12.15,
        cacheWriteUsd: 0,
        unsplitInputUsd: 0.18,
        outputUsd: 3.15,
        cachedAtInputRateTurns: 94,
        providerCostTurns: 0,
        providerCostUsd: 0,
      },
    },
    {
      // Reports no cache figures and no cost at all: both columns must read
      // "unknown" rather than 0% and $0.00.
      provider: "vercel_ai_gateway",
      providerModel: "anthropic/claude-sonnet-4",
      calls: 41,
      errors: 4,
      p50TtftMs: 1_320,
      p95TtftMs: 3_100,
      p50TokensPerS: 58.0,
      avgCostMillicentsPer1k: 1_500,
      promptTokens: 1_240_000,
      completionTokens: 62_000,
      costMillicents: 0,
      cachedTokens: 0,
      cachedTokensCalls: 0,
      cachedTokensPromptTokens: 0,
      costCalls: 0,
    },
  ];

  // Provider figures and health per endpoint. The rich fixture above is
  // Fable · Work's (its models are fable-5.1 and Sonnet 4). Support endpoint's
  // are derived from its usage-ledger rows — 64 billed OpenRouter calls and 22
  // on Alex's own Vercel key — so Activity agrees with its spend and with
  // Credits & usage. Every other endpoint has no traffic and no verdict.
  const supportEndpoint = endpoints.find((e) => e.slug === "omniaura-support");
  const providerStatsByEndpoint: Record<string, Json[]> = {
    [endpoints[0]!.id]: providerStats,
  };
  const endpointHealthByEndpoint: Record<string, Json> = {
    [endpoints[0]!.id]: endpointHealth,
  };
  if (supportEndpoint) {
    providerStatsByEndpoint[supportEndpoint.id] = [
      {
        provider: "openrouter",
        providerModel: "anthropic/claude-sonnet-4",
        calls: 64,
        errors: 0,
        p50TtftMs: 880,
        p95TtftMs: 2_100,
        p50TokensPerS: 66.1,
        avgCostMillicentsPer1k: 21.7,
        promptTokens: 2_100_000,
        completionTokens: 300_000,
        costMillicents: 52_000,
        cachedTokens: 0,
        cachedTokensCalls: 0,
        cachedTokensPromptTokens: 0,
        costCalls: 64,
      },
      {
        provider: "vercel_ai_gateway",
        providerModel: "anthropic/claude-sonnet-4",
        calls: 22,
        errors: 0,
        p50TtftMs: 1_010,
        p95TtftMs: 2_600,
        p50TokensPerS: 61.4,
        avgCostMillicentsPer1k: 0,
        promptTokens: 800_000,
        completionTokens: 90_000,
        costMillicents: 0,
        cachedTokens: 0,
        cachedTokensCalls: 0,
        cachedTokensPromptTokens: 0,
        costCalls: 0,
      },
    ];
    endpointHealthByEndpoint[supportEndpoint.id] = {
      checkedAt: nowISO(),
      model: supportEndpoint.model,
      failoverReturn: "session",
      degraded: false,
      providers: [
        {
          provider: "openrouter",
          model: "anthropic/claude-sonnet-4",
          state: "healthy",
          reason: "",
          since: nowISO(),
          windowCalls: 9,
          windowErrors: 0,
          windowTimeouts: 0,
          p95TtftMs: 2_050,
          baselineP95TtftMs: 2_100,
        },
        {
          provider: "vercel_ai_gateway",
          model: "anthropic/claude-sonnet-4",
          state: "healthy",
          reason: "",
          since: nowISO(),
          windowCalls: 3,
          windowErrors: 0,
          windowTimeouts: 0,
          p95TtftMs: 2_550,
          baselineP95TtftMs: 2_600,
        },
      ],
      probes: [],
    };
    savings[supportEndpoint.id] = {
      7: { ...emptySavings(7), requests: 21, usdBilled: 0.13 },
      30: { ...emptySavings(30), requests: 86, usdBilled: 0.52 },
      90: { ...emptySavings(90), requests: 86, usdBilled: 0.52 },
    };
    modelsSeen[supportEndpoint.id] = [
      {
        requested: "omniaura-support",
        resolvedModel: "anthropic/claude-sonnet-4",
        count: 86,
        lastSeenAt: daysAgo(0),
        kinds: { chat: 58, tool_round: 24, aside: 4 },
      },
    ];
  }

  const entitlements = {
    tier: 2,
    entitlements: [
      { resource: "dedicated_graph", limit: 5, used: 3 },
      { resource: "app", limit: 3, used: 1 },
      { resource: "company", limit: 1, used: 1 },
      { resource: "inference_endpoint", limit: 10, used: 5 },
    ],
  };
  const adminScopes = {
    all: "*",
    scopes: [
      {
        key: "users:read",
        resource: "users",
        action: "read",
        description: "List provisioned users.",
      },
      {
        key: "users:write",
        resource: "users",
        action: "write",
        description: "Provision users.",
      },
      {
        key: "agents:read",
        resource: "agents",
        action: "read",
        description: "List agent accounts.",
      },
      {
        key: "agents:write",
        resource: "agents",
        action: "write",
        description: "Create and link agent accounts.",
      },
    ],
  };

  // The org endpoint's real id on the org approvals, so `?endpoint=` actually
  // matches. The fixtures declared surface "inference_endpoint" with an empty
  // endpointId, so listForEndpoint never matched anything and the endpoint
  // detail header's unresolved-count badge was exercised against a permanently
  // empty list. The real gate always writes endpoint_id for that surface.
  const firstOrgEndpoint = endpoints.find((e) => e.companyId === OMNI);
  if (firstOrgEndpoint) {
    for (const approval of toolApprovals) {
      const row = approval as { companyId?: string; endpointId?: string };
      if (row.companyId === OMNI) row.endpointId = firstOrgEndpoint.id;
    }
  }

  const review = reviewFixtures({
    now,
    // The review endpoint first: repositories review on it; the shared ones
    // stay available to show the "shared endpoint" warning.
    personalEndpoints: [
      ...endpoints.filter((e) => !e.companyId && e.slug === "ditto-review"),
      ...endpoints.filter((e) => !e.companyId && e.slug !== "ditto-review"),
    ].map((e) => e.id),
    endpointModels: Object.fromEntries(endpoints.map((e) => [e.id, String(e.model ?? "")])),
    orgEndpoint: endpoints.find((e) => e.slug === "ditto-review-omniaura")?.id,
    companyId: OMNI,
  });
  // Review spend is spend on the review endpoint: its budget usage and its
  // traffic include every review run on it (the Router bills them there).
  for (const endpoint of endpoints) {
    const repos = new Set(
      review.repositories.filter((r) => r.endpointId === endpoint.id).map((r) => r.id),
    );
    // Budget usage is this period's (monthly limits reset on the 1st, UTC):
    // December's reviews do not count against January.
    const today = new Date(now());
    const periodStart = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1);
    const credits = review.runs
      .filter((run) => repos.has(run.repositoryId))
      .filter((run) => Date.parse(run.finishedAt || run.startedAt || run.createdAt) >= periodStart)
      .reduce((sum, run) => sum + (run.chargedCredits ?? 0), 0);
    if (!credits || !String(endpoint.slug).startsWith("ditto-review")) continue;
    endpoint.spentTokens = credits;
    const usd = credits / 1_000_000_000;
    savings[endpoint.id] = {
      7: savingsFor(7, usd / 4_483.7),
      30: savingsFor(30, usd / 4_483.7),
      90: savingsFor(90, usd / 4_483.7),
    };
  }

  return {
    /** Whether the browser currently holds a session; toggled by sign-in/out. */
    signedIn: true,
    reviewRepositories: review.repositories,
    reviewRuns: review.runs,
    /** Open pull requests by repository full name. */
    reviewPulls: review.pulls,
    /** Console-started runs the simulator moves along: run id → start time (ms). */
    reviewProgress: {} as Record<string, number>,
    /** Posts answered 202 pending: `${runId}:${findingId}` → sent at. */
    reviewPostPending: {} as Record<string, number>,
    /** Finding feedback: `${runId}:${findingId}` → uid → verdict. */
    reviewFindingFeedback: {} as Record<
      string,
      Record<
        string,
        {
          verdict: string;
          note: string;
          name: string;
          createdAt: string;
          updatedAt: string;
        }
      >
    >,
    /** Active dismissals: `${fullName}#${pr}` → marker → who, when, why. */
    reviewDismissals: {} as Record<
      string,
      Record<
        string,
        {
          id?: string;
          runId?: string;
          findingId?: string;
          by: { userId: string; name: string };
          at: string;
          reason: string;
        }
      >
    >,
    /** run id → the endpoint model when a console-started run was queued. */
    reviewRunModels: {} as Record<string, string>,
    /**
     * Repair PRs Ditto gave up closing after 20 tries, per workspace ("" =
     * personal), shown for 30 days: one whose original PR was merged.
     */
    reviewAbandonedRepairs: [
      {
        companyId: "",
        fullName: "pat-lee/router-api",
        pullNumber: 467,
        branch: "ditto/ci-fix/466-1a2b3c4",
        abandonedAt: new Date(now() - 30 * 3_600_000).toISOString(),
      },
    ] as Array<{
      companyId: string;
      fullName: string;
      pullNumber: number;
      branch: string;
      abandonedAt: string;
    }>,
    /**
     * Ditto Review backend features. On: what backend main has (75b2c3c:
     * #3075 spend controls, #3080 settings revision and run snapshots, #3082
     * posting, #3084 feedback and dismissal, #3094 undo, #3066 resolve-on-
     * fix). Off: what main has not shipped and no open PR adds (removed
     * repositories' runs, per-model usage); no scenario turns them on.
     */
    reviewFeatures: {
      /** PR skip rules (backend#3536); enable only in the dedicated scenario until shipped. */
      skipRules: false,
      /** Runs outlive their repository, and the list names removed ones. */
      removedRepositories: false,
      /** Repositories carry `resolveFixedThreads` (backend#3066). */
      resolveFixedThreads: true,
      /** Repositories carry `efficientMode` (token efficiency mode, default true). */
      efficientMode: true,
      /** Repositories carry `fastMode` (backend#3351, not on main yet): the settings page shows its switch. */
      fastMode: false,
      /**
       * Repositories carry `contributorApproval` (backend#3388, not on main
       * yet): the settings page shows its select, and held runs are skipped
       * with skipKind `approval_required`.
       */
      contributorApproval: false,
      /** Results split usage per model; attempts keep models and tokens. */
      usage: false,
      /**
       * Spend controls (backend main, #3075): a preflight that skips runs at
       * a limit, per-repository monthly caps, a `spend` block, one workspace
       * per GitHub repository, `requestedBy`.
       */
      spendControls: true,
      /** Posting a withheld finding (main, #3082): runs advertise `canPost`, and POST …/findings/{id}/post. */
      postFinding: true,
      /** Runs and attempts carry `settings`, the snapshot they started with, on the detail only (main, #3080). */
      runSettings: true,
      /** Repositories carry `revision`; a save with a stale `ifRevision` is a 409 (main, #3080). */
      settingsRevision: true,
      /** Finding feedback, dismissal and undo (main, #3084/#3094): `canFeedback`, `canDismiss`, routes. */
      findingFeedback: true,
    },
    /** Repositories removed with removedRepositories on: their runs (and spend) stay. */
    reviewRemovedRepositories: [] as ReturnType<typeof reviewFixtures>["repositories"],
    /**
     * Ditto's finding comments on GitHub, by `owner/repo#pr` then issue key:
     * they outlive a removed repository (and its runs), as comments on GitHub
     * do, and the backend dedupes against them.
     */
    reviewGithubMarkers: {} as Record<string, Record<string, string>>,
    /** run id → when a cancel was requested on a running review (ms). */
    reviewCancels: {} as Record<string, number>,
    /** Next GitHub repo id for a repository added through the mock. */
    reviewNextRepoId: 7200,
    reviewGithubConnected: true,
    /**
     * The Ditto Code GitHub App's installation the account can reach. The
     * connection's token lists only repositories an installation covers, so
     * without one `/github/repos` is empty, as on GitHub.
     */
    reviewGithubInstalled: true,
    /**
     * When a new installation becomes visible: GitHub takes a moment to report
     * one, which the console must wait out rather than read as "not installed"
     * (or as done before it is). Time-based, so parallel reads agree.
     */
    reviewGithubVisibleAt: 0,
    /** The world clock in ms, for delays like the one above. */
    nowMs: () => now(),
    /** Repositories granted by "Change repositories" on an existing installation. */
    reviewGithubExtraRepos: 0,
    id,
    uuid,
    nowISO,
    daysAgo,
    seq: () => counter,
    next: () => counter++,
    user,
    accounts,
    companies,
    OMNI,
    KLYRO,
    members,
    people,
    pendingTransfers,
    pendingAgentTransfers,
    invites,
    domains,
    enterpriseAuth,
    inviteLinks,
    mcpConnections,
    toolApprovals,
    mcpRequests,
    apps,
    graphKeys,
    shares,
    keyThreads,
    adminKeys,
    publishRequests,
    tryoutLinks,
    incomingTransfers,
    myInvitations,
    joinOptions,
    endpoints,
    /** DELETE archives: the row moves here with `archivedAt` until unarchived. */
    archivedEndpoints: [] as Endpoint[],
    endpointAccess,
    endpointKeys,
    promptRevisions,
    sessions,
    traces,
    modelsSeen,
    savings,
    agentAccounts,
    serviceAccounts,
    chatAgents,
    connections,
    mcpKeys,
    mcpTools,
    // Production-sized connected-app catalogs on every endpoint's own tool
    // list (DITTO-2393). A scenario that brings its own app clears this.
    appCatalogTools: appCatalogTools.map((tool) => ({ ...tool })) as Json[],
    providerCatalog,
    personalKeys,
    personalShares,
    companyKeys,
    companyKeyEvents,
    companyCredits,
    orgSpendPolicies: {} as Record<string, MockOrgSpendPolicy>,
    usageRows,
    usageLedger,
    providerStatsByEndpoint,
    endpointHealthByEndpoint,
    entitlements,
    adminScopes,
    templates,
    onboardingJourneys,
    onboardingProfile,
    /**
     * The account Terms of Service (backend `GET /api/v2/terms-of-service`)
     * and what this account accepted (`/tos-status`). Accepting records the
     * latest version, as the backend does whatever id is sent.
     */
    termsOfService: MOCK_TERMS,
    /** Accepted Terms version and time per account (absent: never accepted). */
    termsAccepted: Object.fromEntries(
      accounts.map((account) => [
        account.userID,
        { version: MOCK_TERMS.version, at: "2026-05-20T10:00:00Z" },
      ]),
    ) as Record<string, { version: string; at: string }>,
    /** `/api/v5/user-acknowledgements` rows per account, keyed by acknowledgementKey. */
    acknowledgements: Object.fromEntries(
      accounts.map((account) => [
        account.userID,
        {
          "ai-data-sharing-consent:2026-05-apple-ai-data-sharing": {
            acknowledgementKey: "ai-data-sharing-consent:2026-05-apple-ai-data-sharing",
            metadata: { version: "2026-05-apple-ai-data-sharing" },
            createdAt: "2026-05-20T10:00:00Z",
            updatedAt: "2026-05-20T10:00:00Z",
          },
        },
      ]),
    ) as Record<
      string,
      Record<
        string,
        {
          acknowledgementKey: string;
          metadata: Record<string, unknown>;
          createdAt: string;
          updatedAt: string;
        }
      >
    >,
  };
}
