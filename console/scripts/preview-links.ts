/**
 * CI entry point for console PR previews (see .github/workflows/console-previews.yml).
 *
 *   bun scripts/preview-links.ts comment
 *     Waits for both `Workers Builds: console-*` check runs on HEAD_SHA, then
 *     creates or updates one sticky comment naming the Developer and Admin
 *     console previews. Writes `aliases=<host> <host>` to $GITHUB_OUTPUT.
 *
 *     Does nothing (and writes no aliases) when PR_NUMBER is closed or has
 *     moved past HEAD_SHA: a retried or late check run for an old commit must
 *     neither rewrite the comment nor re-register a closed PR's hostnames.
 *
 *   bun scripts/preview-links.ts aliases
 *     Writes the PR's branch alias hostnames to $GITHUB_OUTPUT, no wait: from
 *     the newest commit whose build reported them, so a failed or unfinished
 *     last build still cleans up what an earlier one registered.
 *
 *   bun scripts/preview-links.ts auth-domains add|remove <hostname>...
 *     Adds or removes exact console preview hostnames in the Firebase Auth
 *     authorized domains of FIREBASE_PROJECT_ID, reading the live list and
 *     verifying the write with a fresh read. Every other entry is preserved.
 *     `add` first re-checks that PR_NUMBER is open at HEAD_SHA.
 *
 * Env: GITHUB_TOKEN, GITHUB_REPOSITORY, PR_NUMBER, HEAD_SHA, WAIT_SECONDS,
 * AUTH_DOMAINS_ENABLED; FIREBASE_SERVICE_ACCOUNT, FIREBASE_PROJECT_ID.
 */
import { createSign } from "node:crypto";
import { appendFileSync } from "node:fs";
import {
  aliasHostnames,
  type CheckRun,
  isConsolePreviewHost,
  PREVIEW_LINKS_MARKER,
  previewsSettled,
  readWorkerPreviews,
  renderPreviewComment,
  type WorkerPreview,
} from "./lib/preview-links";

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function setOutput(name: string, value: string) {
  const file = process.env.GITHUB_OUTPUT;
  if (file) appendFileSync(file, `${name}=${value}\n`);
  console.log(`${name}=${value}`);
}

async function github<T>(route: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`https://api.github.com${route}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${env("GITHUB_TOKEN")}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (response.status === 404) throw new NotFound(`GitHub ${init.method ?? "GET"} ${route}: 404`);
  if (!response.ok) {
    throw new Error(
      `GitHub ${init.method ?? "GET"} ${route}: ${response.status} ${await response.text()}`,
    );
  }
  return (await response.json()) as T;
}

class NotFound extends Error {}

type GitHubCheckRun = CheckRun & { app: { id: number } | null };

async function checkRuns(sha: string): Promise<CheckRun[]> {
  const repo = env("GITHUB_REPOSITORY");
  const runs: CheckRun[] = [];
  for (let page = 1; ; page++) {
    const { check_runs } = await github<{ check_runs: GitHubCheckRun[] }>(
      `/repos/${repo}/commits/${sha}/check-runs?filter=latest&per_page=100&page=${page}`,
    );
    runs.push(...check_runs.filter((run) => run.app?.id === 85455));
    if (check_runs.length < 100) return runs;
  }
}

async function readPreviews(final = false): Promise<WorkerPreview[]> {
  return readWorkerPreviews(await checkRuns(env("HEAD_SHA")), final);
}

/** Whether PR_NUMBER is still open with HEAD_SHA as its head; logs why not. */
async function prIsCurrent(): Promise<boolean> {
  const repo = env("GITHUB_REPOSITORY");
  const pr = await github<{ state: string; head: { sha: string } }>(
    `/repos/${repo}/pulls/${env("PR_NUMBER")}`,
  );
  if (pr.state !== "open") {
    console.log(`PR is ${pr.state}; skipping`);
    return false;
  }
  if (pr.head.sha !== env("HEAD_SHA")) {
    console.log(`PR head is ${pr.head.sha}, not ${env("HEAD_SHA")}; skipping`);
    return false;
  }
  return true;
}

async function waitForPreviews(): Promise<WorkerPreview[]> {
  const deadline = Date.now() + Number(process.env.WAIT_SECONDS ?? "0") * 1000;
  for (;;) {
    const previews = await readPreviews();
    if (previewsSettled(previews)) return previews;
    if (Date.now() >= deadline) return readPreviews(true);
    console.log(
      previews.map((preview) => `${preview.worker}: ${preview.state}`).join(", ") + "; waiting",
    );
    await Bun.sleep(20_000);
  }
}

async function upsertComment(body: string) {
  const repo = env("GITHUB_REPOSITORY");
  const pr = env("PR_NUMBER");
  for (let page = 1; ; page++) {
    const comments = await github<Array<{ id: number; body?: string; user?: { type?: string } }>>(
      `/repos/${repo}/issues/${pr}/comments?per_page=100&page=${page}`,
    );
    const existing = comments.find(
      (comment) => comment.user?.type === "Bot" && comment.body?.startsWith(PREVIEW_LINKS_MARKER),
    );
    if (existing) {
      if (existing.body === body) return console.log(`comment ${existing.id} already current`);
      try {
        await github(`/repos/${repo}/issues/comments/${existing.id}`, {
          method: "PATCH",
          body: JSON.stringify({ body }),
        });
        return console.log(`updated comment ${existing.id}`);
      } catch (error) {
        // Deleted between the list and the update: post a new one.
        if (!(error instanceof NotFound)) throw error;
        console.log(`comment ${existing.id} is gone; creating another`);
        break;
      }
    }
    if (comments.length < 100) break;
  }
  const created = await github<{ id: number }>(`/repos/${repo}/issues/${pr}/comments`, {
    method: "POST",
    body: JSON.stringify({ body }),
  });
  console.log(`created comment ${created.id}`);
}

async function comment() {
  if (!(await prIsCurrent())) return setOutput("aliases", "");
  const previews = await waitForPreviews();
  // The wait can be long: the PR may have moved on or closed meanwhile.
  if (!(await prIsCurrent())) return setOutput("aliases", "");
  const body = renderPreviewComment(previews, {
    sha: env("HEAD_SHA"),
    authDomainsEnabled: process.env.AUTH_DOMAINS_ENABLED === "true",
  });
  await upsertComment(body);
  setOutput("aliases", aliasHostnames(previews).join(" "));
}

type ServiceAccount = { client_email: string; private_key: string; token_uri?: string };

/** A short-lived Google access token from a service-account key, without gcloud. */
async function googleAccessToken(): Promise<string> {
  const account = JSON.parse(env("FIREBASE_SERVICE_ACCOUNT")) as ServiceAccount;
  const tokenURI = account.token_uri ?? "https://oauth2.googleapis.com/token";
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    iss: account.client_email,
    sub: account.client_email,
    aud: tokenURI,
    scope:
      "https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/cloud-platform",
    iat: now,
    exp: now + 600,
  })}`;
  const signature = createSign("RSA-SHA256")
    .update(unsigned)
    .sign(account.private_key, "base64url");
  const response = await fetch(tokenURI, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${signature}`,
    }),
  });
  if (!response.ok) throw new Error(`token exchange failed: ${response.status}`);
  const { access_token } = (await response.json()) as { access_token?: string };
  if (!access_token) throw new Error("token exchange returned no access_token");
  return access_token;
}

/**
 * Every alias the PR's builds reported, newest commit first, per Worker: the
 * last build can have failed or still be running when the PR closes.
 */
async function prAliases(): Promise<string[]> {
  const repo = env("GITHUB_REPOSITORY");
  const shas: string[] = [];
  for (let page = 1; ; page++) {
    const commits = await github<Array<{ sha: string }>>(
      `/repos/${repo}/pulls/${env("PR_NUMBER")}/commits?per_page=100&page=${page}`,
    );
    shas.push(...commits.map((commit) => commit.sha));
    if (commits.length < 100) break;
  }
  const found = new Map<string, string>();
  for (const sha of [env("HEAD_SHA"), ...shas.reverse()]) {
    for (const preview of readWorkerPreviews(await checkRuns(sha), true)) {
      if (preview.aliasURL && !found.has(preview.worker))
        found.set(preview.worker, new URL(preview.aliasURL).hostname);
    }
    if (found.size === 2) break;
  }
  return [...found.values()];
}

async function authDomains(action: string | undefined, hosts: string[]) {
  if (action !== "add" && action !== "remove") throw new Error("expected add or remove");
  for (const host of hosts) {
    if (!isConsolePreviewHost(host)) throw new Error(`refusing non-preview hostname: ${host}`);
  }
  if (hosts.length === 0) return console.log("no preview hostnames; nothing to do");
  // Checked again here, as late as possible before writing: the PR may have
  // closed (and its cleanup run) since the comment job read it.
  if (action === "add" && !(await prIsCurrent())) return;

  const project = env("FIREBASE_PROJECT_ID");
  const token = await googleAccessToken();
  const configURL = `https://identitytoolkit.googleapis.com/admin/v2/projects/${project}/config`;
  const headers = { Authorization: `Bearer ${token}`, "X-Goog-User-Project": project };
  const readDomains = async () => {
    const response = await fetch(configURL, { headers });
    if (!response.ok) throw new Error(`read config: ${response.status} ${await response.text()}`);
    return ((await response.json()) as { authorizedDomains?: string[] }).authorizedDomains ?? [];
  };

  const same = (a: string[], b: string[]) =>
    a.length === b.length && a.every((domain, i) => domain === b[i]);
  // The config API has no version precondition, and ditto-app's preview
  // workflow writes the same list. Write optimistically: re-read just before
  // the PATCH and start over if the list moved, then confirm with a fresh
  // read that the result is exactly what was written. A writer that lands
  // inside the remaining gap is caught by its own verification (ditto-app's
  // script reads back too), and this one retries if it lost the race.
  for (let attempt = 1; attempt <= 5; attempt++) {
    const current = await readDomains();
    const next =
      action === "add"
        ? [...new Set([...current, ...hosts])]
        : current.filter((domain) => !hosts.includes(domain));
    console.log(
      `project ${project}: ${action} ${hosts.join(", ")}; domains ${current.length} → ${next.length}`,
    );
    if (!same(next, current)) {
      if (!same(await readDomains(), current)) {
        console.log("the list changed while preparing the write; starting over");
        await Bun.sleep(1000 * attempt);
        continue;
      }
      const response = await fetch(`${configURL}?updateMask=authorizedDomains`, {
        method: "PATCH",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ authorizedDomains: next }),
      });
      if (response.status === 429 || response.status >= 500) {
        console.log(`update config: ${response.status}; retrying`);
        await Bun.sleep(2000 * attempt);
        continue;
      }
      if (!response.ok)
        throw new Error(`update config: ${response.status} ${await response.text()}`);
    }
    // Verify against a fresh read rather than the PATCH response.
    const verified = await readDomains();
    const wrong = hosts.filter((host) => verified.includes(host) !== (action === "add"));
    const lost = next.filter((domain) => !hosts.includes(domain) && !verified.includes(domain));
    if (wrong.length === 0 && lost.length === 0) {
      return console.log(
        `verified ${hosts.length} hostname(s) ${action === "add" ? "present" : "absent"}`,
      );
    }
    console.log(
      `verification attempt ${attempt}: wrong ${wrong.join(", ") || "none"}; missing ${lost.join(", ") || "none"}`,
    );
    await Bun.sleep(1000 * attempt);
  }
  throw new Error("could not write the authorized domains after 5 attempts");
}

const [command, ...rest] = process.argv.slice(2);
switch (command) {
  case "comment":
    await comment();
    break;
  case "aliases":
    setOutput("aliases", (await prAliases()).join(" "));
    break;
  case "auth-domains":
    await authDomains(rest[0], rest.slice(1));
    break;
  default:
    throw new Error(`unknown command: ${command ?? "(none)"}`);
}
