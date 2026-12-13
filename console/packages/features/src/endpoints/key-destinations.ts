/**
 * Where a freshly minted endpoint key can go, and the exact commands for each.
 *
 * Two rules hold for every destination:
 *
 * 1. The **CLI-first** command comes first. `heyditto endpoints keys create`
 *    mints a fresh key and hands it to the platform's CLI over stdin, so the
 *    key never appears in a terminal, in shell history or on this page.
 * 2. The **manual** command still keeps the value off argv — always a
 *    `printf … | <cli>` pipe or a file the CLI reads. A secret in argv is
 *    visible to every process on the machine through `ps`.
 *
 * This module is deliberately plain TypeScript with no JSX: the placeholders
 * below contain `<…>`, and vite-plugin-solid's dev source annotator rewrites
 * such strings when it finds them inside a `.tsx` file.
 */

export type QuickSetupTarget =
  | "agents"
  | "github"
  | "gitlab"
  | "aws"
  | "gcloud"
  | "azure"
  | "1password"
  | "vault"
  | "doppler"
  | "cloudflare"
  | "vercel"
  | "kubernetes"
  | "fly"
  | "api";

export type DestinationCategory = "agents" | "ci" | "cloud" | "vaults" | "platforms" | "api";

export const CATEGORIES: ReadonlyArray<{ value: DestinationCategory; label: string }> = [
  { value: "agents", label: "Coding agents" },
  { value: "ci", label: "CI" },
  { value: "cloud", label: "Cloud" },
  { value: "vaults", label: "Vaults" },
  { value: "platforms", label: "Platforms" },
  { value: "api", label: "cURL / Python" },
];

/** POSIX single-quote escape so user-typed names can be pasted into a shell safely. */
export function shq(value: string) {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/**
 * The `<owner>/<repo>` placeholder must stay in a non-JSX module: the dev
 * source annotator mistakes a literal "<repo>" for JSX and injects attributes
 * into the string. Exported for tests.
 */
export const REPO_PLACEHOLDER = "<owner>/<repo>";

export interface DestinationField {
  key: string;
  label: string;
  /** Shown in the input and used in the commands until the operator types something. */
  placeholder: string;
  /** Pre-filled value; the placeholder is used when this is absent. */
  initial?: string;
}

export interface SnippetBlock {
  title: string;
  code: string;
}

export interface DestinationContext {
  slug: string;
  /** OpenAI-compatible base, e.g. https://api.heyditto.ai/v1 */
  baseUrl: string;
  /** The freshly minted plaintext, when the panel follows a mint. */
  key?: string;
}

export interface Destination {
  id: QuickSetupTarget;
  category: DestinationCategory;
  label: string;
  /** Inputs shown above the snippets; the first one names the secret. */
  fields: DestinationField[];
  /** The CLI this destination delegates to, named in the recommendation. */
  cli?: string;
  blocks(values: Record<string, string>, ctx: DestinationContext): SnippetBlock[];
}

/** Field value, falling back to the placeholder so a command is always complete. */
function val(values: Record<string, string>, field: DestinationField): string {
  return values[field.key]?.trim() || field.placeholder;
}

const NAME_ENV = "DITTO_INFERENCE_KEY";
const NAME_RESOURCE = "ditto-inference-key";

function nameField(label = "Secret name", placeholder = NAME_ENV): DestinationField {
  return { key: "name", label, placeholder, initial: placeholder };
}

/** `heyditto endpoints keys create <slug> …` — the recommended, key-never-shown path. */
function mintCommand(slug: string, flags: string[]): string {
  return `npx @heyditto/cli@latest endpoints keys create ${slug} ${flags.join(" ")}`;
}

// Shell-quote a supplied value, but let the shell expand the fallback variable.
const secretWord = (ctx: DestinationContext) => (ctx.key ? shq(ctx.key) : `"$${NAME_ENV}"`);

/** A manual command with the value on stdin instead of argv. */
function pipe(ctx: DestinationContext, command: string): string {
  return `printf '%s' ${secretWord(ctx)} | ${command}`;
}

function manualTitle(ctx: DestinationContext): string {
  return ctx.key ? "Or store this key manually" : "Or store an existing key";
}

function anthropicBase(baseUrl: string): string {
  return baseUrl.replace(/\/v1$/, "");
}

const agents: Destination = {
  id: "agents",
  category: "agents",
  label: "Coding agents",
  fields: [],
  blocks: (_values, ctx) => [
    { title: "Claude Code", code: `npx @heyditto/cli@latest claude --endpoint ${ctx.slug}` },
    { title: "Codex", code: `npx @heyditto/cli@latest codex --endpoint ${ctx.slug}` },
  ],
};

const github: Destination = {
  id: "github",
  category: "ci",
  label: "GitHub Actions",
  cli: "gh",
  fields: [nameField(), { key: "repo", label: "Repository", placeholder: REPO_PLACEHOLDER }],
  blocks: (values, ctx) => {
    const name = val(values, github.fields[0]);
    const repo = val(values, github.fields[1]);
    return [
      {
        title: "Mint straight into GitHub Actions",
        code: mintCommand(ctx.slug, [`--gh-secret ${shq(name)}`, `--repo ${shq(repo)}`]),
      },
      {
        title: manualTitle(ctx),
        code: pipe(ctx, `gh secret set ${shq(name)} --repo ${shq(repo)}`),
      },
      {
        title: "Use it in a workflow",
        code: `env:
  ANTHROPIC_BASE_URL: ${anthropicBase(ctx.baseUrl)}
  ANTHROPIC_AUTH_TOKEN: \${{ secrets.${name} }}
  # or, for OpenAI-compatible clients
  OPENAI_BASE_URL: ${ctx.baseUrl}
  OPENAI_API_KEY: \${{ secrets.${name} }}`,
      },
    ];
  },
};

const gitlab: Destination = {
  id: "gitlab",
  category: "ci",
  label: "GitLab CI/CD",
  cli: "glab",
  fields: [nameField(), { key: "project", label: "Project", placeholder: "<group>/<project>" }],
  blocks: (values, ctx) => {
    const name = val(values, gitlab.fields[0]);
    const project = val(values, gitlab.fields[1]);
    return [
      {
        title: "Mint straight into GitLab CI/CD",
        code: mintCommand(ctx.slug, [`--gitlab-var ${shq(name)}`, `--project ${shq(project)}`]),
      },
      {
        title: manualTitle(ctx),
        code: pipe(ctx, `glab variable set ${shq(name)} --masked --repo ${shq(project)}`),
      },
      {
        title: "Use it in .gitlab-ci.yml",
        code: `variables:
  ANTHROPIC_BASE_URL: ${anthropicBase(ctx.baseUrl)}
  OPENAI_BASE_URL: ${ctx.baseUrl}
# ${name} is a masked CI/CD variable, injected into every job:
#   OPENAI_API_KEY: $${name}`,
      },
    ];
  },
};

const aws: Destination = {
  id: "aws",
  category: "cloud",
  label: "AWS Secrets Manager",
  cli: "aws",
  fields: [
    nameField("Secret name", NAME_RESOURCE),
    { key: "region", label: "Region", placeholder: "us-east-1" },
  ],
  blocks: (values, ctx) => {
    const name = val(values, aws.fields[0]);
    const region = val(values, aws.fields[1]);
    return [
      {
        title: "Mint straight into AWS Secrets Manager",
        code: mintCommand(ctx.slug, [`--aws-secret ${shq(name)}`, `--region ${shq(region)}`]),
      },
      {
        title: manualTitle(ctx),
        // file:///dev/stdin, not --secret-string <value>: the AWS CLI reads
        // the value from the pipe instead of exposing it in argv.
        code: pipe(
          ctx,
          `aws secretsmanager create-secret --name ${shq(name)} --secret-string file:///dev/stdin --region ${shq(region)}`,
        ),
      },
      {
        title: "Read it back",
        code: `aws secretsmanager get-secret-value --secret-id ${shq(name)} --region ${shq(region)} \\
  --query SecretString --output text
# export OPENAI_API_KEY=$(…) with OPENAI_BASE_URL=${ctx.baseUrl}`,
      },
    ];
  },
};

const gcloud: Destination = {
  id: "gcloud",
  category: "cloud",
  label: "Google Secret Manager",
  cli: "gcloud",
  fields: [
    nameField("Secret name", NAME_RESOURCE),
    { key: "project", label: "Project", placeholder: "<my-project>" },
  ],
  blocks: (values, ctx) => {
    const name = val(values, gcloud.fields[0]);
    const project = val(values, gcloud.fields[1]);
    return [
      {
        title: "Mint straight into Google Secret Manager",
        code: mintCommand(ctx.slug, [`--gcp-secret ${shq(name)}`, `--project ${shq(project)}`]),
      },
      {
        title: manualTitle(ctx),
        code: pipe(
          ctx,
          `gcloud secrets create ${shq(name)} --data-file=- --project ${shq(project)}`,
        ),
      },
      {
        title: "Or add a new version",
        code: pipe(
          ctx,
          `gcloud secrets versions add ${shq(name)} --data-file=- --project ${shq(project)}`,
        ),
      },
      {
        title: "Read it back",
        code: `gcloud secrets versions access latest --secret=${shq(name)} --project=${shq(project)}
# Cloud Run: gcloud run deploy … --set-secrets OPENAI_API_KEY=${name}:latest
# OPENAI_BASE_URL=${ctx.baseUrl}`,
      },
    ];
  },
};

const azure: Destination = {
  id: "azure",
  category: "cloud",
  label: "Azure Key Vault",
  cli: "az",
  fields: [
    nameField("Secret name", NAME_RESOURCE),
    { key: "keyVault", label: "Key Vault", placeholder: "<my-vault>" },
  ],
  blocks: (values, ctx) => {
    const name = val(values, azure.fields[0]);
    const keyVault = val(values, azure.fields[1]);
    return [
      {
        title: "Mint straight into Azure Key Vault",
        code: mintCommand(ctx.slug, [`--az-secret ${shq(name)}`, `--key-vault ${shq(keyVault)}`]),
      },
      {
        title: manualTitle(ctx),
        // --file /dev/stdin rather than --value, which would land in argv.
        code: pipe(
          ctx,
          `az keyvault secret set --vault-name ${shq(keyVault)} --name ${shq(name)} --file /dev/stdin --encoding utf-8`,
        ),
      },
      {
        title: "Read it back",
        code: `az keyvault secret show --vault-name ${shq(keyVault)} --name ${shq(name)} --query value -o tsv
# App Service / Container Apps: reference @Microsoft.KeyVault(SecretUri=…) as OPENAI_API_KEY
# OPENAI_BASE_URL=${ctx.baseUrl}`,
      },
    ];
  },
};

/**
 * A 1Password item template with a `%s` where the credential goes, ready to be
 * a `printf` format string. The title is JSON-escaped and its percent signs
 * doubled, so a quote or a `%` in it cannot corrupt the JSON or the format.
 */
function itemTemplate(title: string): string {
  const json = JSON.stringify({
    title,
    category: "API_CREDENTIAL",
    fields: [{ id: "credential", type: "CONCEALED", value: "\u0000" }],
  });
  return json.replace(/%/g, "%%").replace('"\\u0000"', '"%s"').replaceAll("\\", "\\\\");
}

const onepassword: Destination = {
  id: "1password",
  category: "vaults",
  label: "1Password",
  cli: "op",
  fields: [
    {
      key: "name",
      label: "Item title",
      placeholder: "Ditto inference",
      initial: "Ditto inference",
    },
    { key: "vault", label: "Vault", placeholder: "Private", initial: "Private" },
  ],
  blocks: (values, ctx) => {
    const title = val(values, onepassword.fields[0]);
    const vault = val(values, onepassword.fields[1]);
    return [
      {
        title: "Mint straight into 1Password",
        code: mintCommand(ctx.slug, [`--op-item ${shq(title)}`, `--op-vault ${shq(vault)}`]),
      },
      {
        title: manualTitle(ctx),
        // An item template on stdin; `credential=<value>` assignments would be
        // argv, which 1Password's own docs warn about.
        code: `printf ${shq(itemTemplate(title))} ${secretWord(ctx)} | op item create --vault ${shq(vault)} -`,
      },
      {
        title: "Use it without printing it",
        code: `op read "op://${vault}/${title}/credential"
# op run --env-file=.env -- your-command, with .env holding
#   OPENAI_API_KEY=op://${vault}/${title}/credential
#   OPENAI_BASE_URL=${ctx.baseUrl}`,
      },
    ];
  },
};

const vault: Destination = {
  id: "vault",
  category: "vaults",
  label: "HashiCorp Vault",
  cli: "vault",
  fields: [
    {
      key: "name",
      label: "Secret path",
      placeholder: "ditto/inference",
      initial: "ditto/inference",
    },
    { key: "mount", label: "Mount", placeholder: "secret", initial: "secret" },
    { key: "field", label: "Field", placeholder: "token", initial: "token" },
  ],
  blocks: (values, ctx) => {
    const path = val(values, vault.fields[0]);
    const mount = val(values, vault.fields[1]);
    const field = val(values, vault.fields[2]);
    return [
      {
        title: "Mint straight into Vault",
        code: mintCommand(ctx.slug, [
          `--vault-secret ${shq(path)}`,
          `--mount ${shq(mount)}`,
          `--field ${shq(field)}`,
        ]),
      },
      {
        title: manualTitle(ctx),
        // `field=-` tells Vault to read that field's value from stdin.
        code: pipe(ctx, `vault kv put -mount=${shq(mount)} ${shq(path)} ${field}=-`),
      },
      {
        title: "Read it back",
        code: `vault kv get -mount=${shq(mount)} -field=${shq(field)} ${shq(path)}
# export OPENAI_API_KEY=$(…) with OPENAI_BASE_URL=${ctx.baseUrl}`,
      },
    ];
  },
};

const doppler: Destination = {
  id: "doppler",
  category: "vaults",
  label: "Doppler",
  cli: "doppler",
  fields: [
    nameField(),
    { key: "project", label: "Project", placeholder: "<my-project>" },
    { key: "config", label: "Config", placeholder: "prod", initial: "prod" },
  ],
  blocks: (values, ctx) => {
    const name = val(values, doppler.fields[0]);
    const project = val(values, doppler.fields[1]);
    const config = val(values, doppler.fields[2]);
    return [
      {
        title: "Mint straight into Doppler",
        code: mintCommand(ctx.slug, [
          `--doppler-secret ${shq(name)}`,
          `--project ${shq(project)}`,
          `--doppler-config ${shq(config)}`,
        ]),
      },
      {
        title: manualTitle(ctx),
        code: pipe(
          ctx,
          `doppler secrets set ${shq(name)} --no-interactive --silent --project ${shq(project)} --config ${shq(config)}`,
        ),
      },
      {
        title: "Run with it injected",
        code: `doppler run -p ${shq(project)} -c ${shq(config)} -- your-command
# ${name} is in the environment; OPENAI_BASE_URL=${ctx.baseUrl}`,
      },
    ];
  },
};

const cloudflare: Destination = {
  id: "cloudflare",
  category: "platforms",
  label: "Cloudflare Workers",
  cli: "wrangler",
  fields: [nameField(), { key: "worker", label: "Worker", placeholder: "<my-worker>" }],
  blocks: (values, ctx) => {
    const name = val(values, cloudflare.fields[0]);
    const worker = val(values, cloudflare.fields[1]);
    return [
      {
        title: "Mint straight into Cloudflare Workers",
        code: mintCommand(ctx.slug, [`--cf-secret ${shq(name)}`, `--worker ${shq(worker)}`]),
      },
      {
        title: manualTitle(ctx),
        code: pipe(ctx, `wrangler secret put ${shq(name)} --name ${shq(worker)}`),
      },
      {
        title: "Use it in the Worker",
        code: `const response = await fetch("${ctx.baseUrl}/chat/completions", {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${env.${name}}\`,
    "content-type": "application/json",
  },
  body: JSON.stringify({ model: "${ctx.slug}", messages }),
});`,
      },
    ];
  },
};

const vercel: Destination = {
  id: "vercel",
  category: "platforms",
  label: "Vercel",
  cli: "vercel",
  fields: [
    nameField(),
    { key: "target", label: "Environment", placeholder: "production", initial: "production" },
  ],
  blocks: (values, ctx) => {
    const name = val(values, vercel.fields[0]);
    const target = val(values, vercel.fields[1]);
    return [
      {
        title: "Mint straight into Vercel",
        code: mintCommand(ctx.slug, [
          `--vercel-env ${shq(name)}`,
          `--vercel-target ${shq(target)}`,
        ]),
      },
      {
        title: manualTitle(ctx),
        code: pipe(ctx, `vercel env add ${shq(name)} ${shq(target)} --sensitive --force`),
      },
      {
        title: "Use it",
        code: `vercel env pull --environment=${target}
# process.env.${name} with OPENAI_BASE_URL=${ctx.baseUrl}`,
      },
    ];
  },
};

const kubernetes: Destination = {
  id: "kubernetes",
  category: "platforms",
  label: "Kubernetes",
  cli: "kubectl",
  fields: [
    nameField("Secret name", "ditto-inference"),
    { key: "namespace", label: "Namespace", placeholder: "default", initial: "default" },
    { key: "key", label: "Key", placeholder: "key", initial: "key" },
  ],
  blocks: (values, ctx) => {
    const name = val(values, kubernetes.fields[0]);
    const namespace = val(values, kubernetes.fields[1]);
    const key = val(values, kubernetes.fields[2]);
    return [
      {
        title: "Mint straight into Kubernetes",
        code: mintCommand(ctx.slug, [
          `--k8s-secret ${shq(name)}`,
          `--namespace ${shq(namespace)}`,
          `--k8s-key ${shq(key)}`,
        ]),
      },
      {
        title: manualTitle(ctx),
        // --from-file=…=/dev/stdin, not --from-literal, which is argv.
        code: pipe(
          ctx,
          `kubectl create secret generic ${shq(name)} --namespace ${shq(namespace)} --from-file=${shq(key)}=/dev/stdin`,
        ),
      },
      {
        title: "Mount it into a pod",
        code: `env:
  - name: OPENAI_API_KEY
    valueFrom:
      secretKeyRef:
        name: ${name}
        key: ${key}
  - name: OPENAI_BASE_URL
    value: ${ctx.baseUrl}`,
      },
    ];
  },
};

const fly: Destination = {
  id: "fly",
  category: "platforms",
  label: "Fly.io",
  cli: "fly",
  fields: [nameField(), { key: "app", label: "App", placeholder: "<my-app>" }],
  blocks: (values, ctx) => {
    const name = val(values, fly.fields[0]);
    const app = val(values, fly.fields[1]);
    return [
      {
        title: "Mint straight into Fly.io",
        code: mintCommand(ctx.slug, [`--fly-secret ${shq(name)}`, `--app ${shq(app)}`]),
      },
      {
        title: manualTitle(ctx),
        // `fly secrets import` reads KEY=VALUE from stdin; `fly secrets set`
        // would put the value in argv.
        code: `printf '%s=%s\\n' ${shq(name)} ${secretWord(ctx)} | fly secrets import --app ${shq(app)}`,
      },
      {
        title: "Use it",
        code: `# ${name} is in the app's environment after the release finishes
OPENAI_BASE_URL=${ctx.baseUrl}`,
      },
    ];
  },
};

/** The raw-API tab; its snippets are supplied by the caller. */
const api: Destination = {
  id: "api",
  category: "api",
  label: "cURL / Python",
  fields: [],
  blocks: () => [],
};

export const DESTINATIONS: readonly Destination[] = [
  agents,
  github,
  gitlab,
  aws,
  gcloud,
  azure,
  onepassword,
  vault,
  doppler,
  cloudflare,
  vercel,
  kubernetes,
  fly,
  api,
];

export function destination(id: QuickSetupTarget): Destination {
  const found = DESTINATIONS.find((d) => d.id === id);
  if (!found) throw new Error(`unknown key destination: ${id}`);
  return found;
}

export function destinationsIn(category: DestinationCategory): Destination[] {
  return DESTINATIONS.filter((d) => d.category === category);
}

/** Initial values for a destination's inputs. */
export function initialValues(id: QuickSetupTarget): Record<string, string> {
  return Object.fromEntries(destination(id).fields.map((f) => [f.key, f.initial ?? ""]));
}

/**
 * The original GitHub/Google/AWS snippet bundle, kept for callers and tests
 * that predate the destination registry.
 */
export function quickSetupCommands(input: {
  slug: string;
  secretName: string;
  repo: string;
  key: string;
  baseUrl: string;
}) {
  const ctx: DestinationContext = { slug: input.slug, baseUrl: input.baseUrl, key: input.key };
  const name = input.secretName.trim() || NAME_ENV;
  const gh = github.blocks({ name, repo: input.repo }, ctx);
  const gcp = gcloud.blocks({ name }, ctx);
  const amazon = aws.blocks({ name }, ctx);
  return {
    name,
    claude: agents.blocks({}, ctx)[0].code,
    codex: agents.blocks({}, ctx)[1].code,
    ghRecommended: gh[0].code,
    ghManual: gh[1].code,
    ghWorkflow: gh[2].code,
    gcloudCreate: gcp[1].code,
    gcloudVersion: gcp[2].code,
    awsCreate: amazon[1].code,
  };
}
