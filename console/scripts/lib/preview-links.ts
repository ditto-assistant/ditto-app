/**
 * Labelled preview links for a console pull request.
 *
 * Cloudflare Workers Builds posts one bot comment per Worker, and the two are
 * identical in shape: nothing in them says that `console-platform` is the
 * Developer console and `console-admin` the Admin console. This module reads
 * the same facts from the `Workers Builds: console-*` check runs on the PR head
 * and renders one sticky comment that names each console.
 */

export const PREVIEW_LINKS_MARKER = "<!-- console-preview-links -->";

/** The Workers this repository deploys, in the order the comment lists them. */
export const CONSOLE_WORKERS = [
  { worker: "console-platform", label: "Developer console" },
  { worker: "console-admin", label: "Admin console" },
] as const;

export type ConsoleWorker = (typeof CONSOLE_WORKERS)[number]["worker"];

/** The subset of a GitHub check run this module reads. */
export type CheckRun = {
  name: string;
  status: string;
  conclusion: string | null;
  details_url?: string | null;
  output?: { summary?: string | null } | null;
};

export type WorkerPreview = {
  worker: ConsoleWorker;
  label: string;
  /**
   * `missing`: no check run for this Worker on the commit once the wait is
   * over (a build that was never triggered), so the comment stops saying
   * "building…" forever.
   */
  state: "pending" | "missing" | "success" | "failure";
  /** Immutable URL of this commit's version. */
  commitURL: string | null;
  /** Stable per-branch alias; the one Firebase sign-in can be authorized for. */
  aliasURL: string | null;
  logsURL: string | null;
};

/**
 * A console preview hostname, spelled exactly: `<alias>-console-<app>` on the
 * omni-aura workers.dev subdomain. Firebase authorized domains also match
 * subdomains, so anything broader (the bare `omni-aura.workers.dev`) would
 * authorize every Worker on the account. Only exact hosts of this shape are
 * ever registered.
 */
const PREVIEW_HOST =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?-console-(?:platform|admin)\.omni-aura\.workers\.dev$/;

export function isConsolePreviewHost(hostname: string): boolean {
  return hostname.length <= 253 && PREVIEW_HOST.test(hostname);
}

/**
 * Build-log links come from check-run `details_url`, which any check run with
 * the expected name can set. Only Cloudflare dashboard URLs are linked.
 */
export function cloudflareLogsURL(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.hostname !== "dash.cloudflare.com") return null;
    // Markdown link syntax survives URL parsing: encode it so a path cannot
    // close the link and open another one.
    return url.href.replace(
      /[()[\]<>\s]/g,
      (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
    );
  } catch {
    return null;
  }
}

function readURL(summary: string, label: string): string | null {
  const match = summary.match(new RegExp(`^${label}:\\s*(https://\\S+)\\s*$`, "m"));
  if (!match) return null;
  try {
    const url = new URL(match[1]);
    return isConsolePreviewHost(url.hostname) ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * One preview per console Worker, from the check runs on a single commit.
 * `final`: the wait is over, so a Worker with no check run at all is missing
 * rather than still pending.
 */
export function readWorkerPreviews(checkRuns: CheckRun[], final = false): WorkerPreview[] {
  return CONSOLE_WORKERS.map(({ worker, label }) => {
    // A rebuild adds a second run with the same name; the API lists newest first.
    const run = checkRuns.find((item) => item.name === `Workers Builds: ${worker}`);
    const summary = run?.output?.summary ?? "";
    const state: WorkerPreview["state"] = !run
      ? final
        ? "missing"
        : "pending"
      : run.status !== "completed"
        ? "pending"
        : run.conclusion === "success"
          ? "success"
          : "failure";
    return {
      worker,
      label,
      state,
      commitURL: state === "success" ? readURL(summary, "Preview URL") : null,
      aliasURL: state === "success" ? readURL(summary, "Preview Alias URL") : null,
      logsURL: cloudflareLogsURL(run?.details_url),
    };
  });
}

export function previewsSettled(previews: WorkerPreview[]): boolean {
  return previews.every((preview) => preview.state !== "pending");
}

/**
 * Hostnames that Google sign-in needs authorized: the stable branch aliases.
 * None while a build is still pending, so a half-finished commit never
 * registers one console and leaves the other for a later event to fix.
 */
export function aliasHostnames(previews: WorkerPreview[]): string[] {
  if (!previewsSettled(previews)) return [];
  return previews.flatMap((preview) =>
    preview.aliasURL ? [new URL(preview.aliasURL).hostname] : [],
  );
}

export type CommentContext = {
  sha: string;
  /** Whether CI registers the branch aliases with Firebase Auth for this repo. */
  authDomainsEnabled: boolean;
};

function previewRow(preview: WorkerPreview): string {
  const logs = preview.logsURL ? ` ([build logs](${preview.logsURL}))` : "";
  if (preview.state === "pending")
    return `- **${preview.label}** (\`${preview.worker}\`): building…`;
  if (preview.state === "missing")
    return `- **${preview.label}** (\`${preview.worker}\`): no build reported for this commit`;
  if (preview.state === "failure") {
    return `- **${preview.label}** (\`${preview.worker}\`): build failed${logs}`;
  }
  const alias = preview.aliasURL ?? preview.commitURL ?? "(no preview URL reported)";
  const commit =
    preview.commitURL && preview.commitURL !== alias
      ? ` · [this commit](${preview.commitURL})`
      : "";
  return `- **${preview.label}** (\`${preview.worker}\`): ${alias}${commit}${logs}`;
}

const NOT_ENABLED =
  "Google sign-in needs the page's hostname in Firebase Auth's authorized domains. Automatic registration is off for this repository, so until it is enabled (see README → Cloudflare Workers Builds), sign-in on these previews fails with `auth/unauthorized-domain` unless the branch hostname was added by hand.";

export function renderPreviewComment(previews: WorkerPreview[], context: CommentContext): string {
  const registered = aliasHostnames(previews);
  const signIn = !context.authDomainsEnabled
    ? NOT_ENABLED
    : registered.length === 0
      ? "Google sign-in works only on a branch URL registered with Firebase Auth, and this commit has none yet: it is registered once its build succeeds."
      : `Sign in on the branch ${registered.length === 1 ? "URL" : "URLs"} above: CI registers ${registered.map((host) => `\`${host}\``).join(" and ")} with Firebase Auth for this PR and removes ${registered.length === 1 ? "it" : "them"} when it closes. Per-commit URLs are not registered, so Google sign-in there fails with \`auth/unauthorized-domain\`.`;
  return [
    PREVIEW_LINKS_MARKER,
    "### Console previews",
    "",
    ...previews.map(previewRow),
    "",
    "Pick the backend with `?apiBase=`, for example `?apiBase=prod`, `?apiBase=staging` or `?apiBase=pr-2548-api`.",
    "",
    `<sub>${signIn} Updated for \`${context.sha.slice(0, 8)}\`.</sub>`,
  ].join("\n");
}
