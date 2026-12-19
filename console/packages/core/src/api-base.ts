import { previewServiceURL } from "./preview-environment";
import { getSimulatorAPIBase, isSimulator } from "./simulator";

const API_BASE_STORAGE_KEY = "ditto:dev-api-base-url";
const PROD_API_BASE = "https://api.heyditto.ai";
const STAGING_API_BASE = "https://staging-api.heyditto.ai";
/**
 * DNS-only hostname for API-key inference traffic (Claude Code, Codex, OpenAI SDK). It bypasses
 * Cloudflare's 125s proxy read timeout that caused 524s on long non-streaming requests.
 * `api.heyditto.ai` keeps serving the console API and MCP.
 */
const PROD_INFERENCE_BASE = "https://inference.heyditto.ai";

const API_BASES = new Map<string, string>([
  ["prod", PROD_API_BASE],
  ["production", PROD_API_BASE],
  ["api.heyditto.ai", PROD_API_BASE],
  [PROD_API_BASE, PROD_API_BASE],
  ["staging", STAGING_API_BASE],
  ["staging-1", STAGING_API_BASE],
  ["staging-api", STAGING_API_BASE],
  ...Array.from({ length: 7 }, (_, index): Array<[string, string]> => {
    const number = index + 2;
    return [
      [`staging-${number}`, `https://staging-api-${number}.heyditto.ai`],
      [`staging-api-${number}`, `https://staging-api-${number}.heyditto.ai`],
      [`https://staging-api-${number}.heyditto.ai`, `https://staging-api-${number}.heyditto.ai`],
    ];
  }).flat(),
]);

API_BASES.set(STAGING_API_BASE, STAGING_API_BASE);

/**
 * Ephemeral preview backends provisioned per pull request: `pr-<N>-api` for a
 * ditto-app-driven preview and `be-<N>-api` for a backend-only one.
 *
 * These cannot be enumerated the way the staging lanes are — the number is a PR
 * number, so the set is unbounded and changes every day. They are matched by
 * shape instead, which is why this is a pattern rather than more Map entries.
 *
 * Without this a console preview could only ever point at production or a
 * long-lived staging lane, so a change that spans the backend and a console
 * could not be QA'd against its own preview backend at all — you had to merge it
 * to staging first and test there.
 */
//
// Matched against the whole string rather than parsed with `new URL`. Parsing
// and reading `.hostname` quietly launders things that must be refused: it
// accepts `http://`, an explicit port, and userinfo — so
// `https://evil.test@pr-1-api.heyditto.ai` would normalise to the canonical
// origin and look approved. The shape IS the security boundary, so nothing but
// the canonical spelling passes.
const EPHEMERAL_API_HOST = /^(?:https:\/\/)?((?:pr|be)-[1-9]\d*-api)(?:\.heyditto\.ai)?\/?$/;

/** Resolves `pr-42-api`, `be-42-api` or a full ephemeral origin. */
function normalizeEphemeralAPIBase(value: string) {
  const match = value.match(EPHEMERAL_API_HOST);
  return match ? `https://${match[1]}.heyditto.ai` : null;
}

export const PREVIEW_API_BASE_OPTIONS = [
  { label: "Production", value: PROD_API_BASE },
  { label: "Staging", value: STAGING_API_BASE },
  ...Array.from({ length: 7 }, (_, index) => {
    const number = index + 2;
    return {
      label: `Staging ${number}`,
      value: `https://staging-api-${number}.heyditto.ai`,
    };
  }),
] as const;

/**
 * The selector's options, including the ephemeral backend currently in use.
 *
 * `pr-<N>-api` / `be-<N>-api` cannot be listed ahead of time — the number is a
 * PR number — so a preview pointed at one would otherwise show a selector that
 * does not contain its own current value: the operator cannot see where they
 * are, and picking anything else is a one-way trip back to a staging lane.
 */
export function previewAPIBaseOptions(apiBase = getAPIBase()) {
  const known = PREVIEW_API_BASE_OPTIONS.some((option) => option.value === apiBase);
  if (known) return [...PREVIEW_API_BASE_OPTIONS];
  return [{ label: getEnvironmentLabel(apiBase), value: apiBase }, ...PREVIEW_API_BASE_OPTIONS];
}

export function isConsolePreviewChannel(hostname = window.location.hostname) {
  const normalized = hostname.trim().toLowerCase();
  return (
    normalized.endsWith("-console-admin.omni-aura.workers.dev") ||
    normalized.endsWith("-console-platform.omni-aura.workers.dev")
  );
}

/** Local development hosts may point at any backend, including a mock. */
export function isLocalDevelopmentHost(hostname = window.location.hostname) {
  const normalized = hostname.trim().toLowerCase();
  return normalized === "localhost" || normalized === "127.0.0.1" || normalized === "[::1]";
}

/** Accepts an http(s) origin for local development (e.g. http://localhost:3400). */
export function normalizeLocalAPIBase(value: string | null | undefined) {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const known = normalizeAPIBase(trimmed);
  if (known) return known;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function normalizeAPIBase(value: string | null | undefined) {
  const trimmed = value?.trim().toLowerCase();
  if (!trimmed) return null;
  const direct = API_BASES.get(trimmed);
  if (direct) return direct;
  // Branch backends are isolated QA instances: `pr-N-api` for a ditto-app PR's
  // lane, `be-N-api` for a backend-only PR's lane. Accept only their exact
  // first-party hostname shape; arbitrary origins remain localhost-only.
  const ephemeral = normalizeEphemeralAPIBase(trimmed);
  if (ephemeral) return ephemeral;

  try {
    return API_BASES.get(new URL(trimmed).origin.toLowerCase()) ?? null;
  } catch {
    return null;
  }
}

function readSearchAPIBase(search: string) {
  const params = new URLSearchParams(search);
  return params.get("apiBase") ?? params.get("dittoApiBase") ?? params.get("stagingApi");
}

export function hydrateAPIBaseFromSearch(search = window.location.search) {
  const raw = readSearchAPIBase(search);
  const selected = isLocalDevelopmentHost() ? normalizeLocalAPIBase(raw) : normalizeAPIBase(raw);
  if (!selected) return null;
  localStorage.setItem(API_BASE_STORAGE_KEY, selected);
  return selected;
}

export function resolveAPIBase(options: {
  hostname: string;
  search?: string;
  stored?: string | null;
  previewDefault?: string | null;
  localDefault?: string | null;
}) {
  const canonical = previewServiceURL("api", options.hostname);
  if (canonical) return canonical;
  const fromQuery = readSearchAPIBase(options.search ?? "");
  if (isLocalDevelopmentHost(options.hostname)) {
    return (
      normalizeLocalAPIBase(fromQuery) ??
      normalizeLocalAPIBase(options.stored) ??
      normalizeLocalAPIBase(options.localDefault) ??
      normalizeAPIBase(options.previewDefault) ??
      PROD_API_BASE
    );
  }
  if (!isConsolePreviewChannel(options.hostname)) return PROD_API_BASE;
  return (
    normalizeAPIBase(fromQuery) ??
    normalizeAPIBase(options.stored) ??
    normalizeAPIBase(options.previewDefault) ??
    PROD_API_BASE
  );
}

export function getAPIBase() {
  if (isSimulator()) return getSimulatorAPIBase();
  if (typeof window === "undefined") return PROD_API_BASE;
  const canonical = previewServiceURL("api", window.location.hostname);
  if (canonical) return canonical;
  const local = isLocalDevelopmentHost(window.location.hostname);
  if (!local && !isConsolePreviewChannel(window.location.hostname)) return PROD_API_BASE;

  const fromQuery = hydrateAPIBaseFromSearch(window.location.search);
  if (fromQuery) return fromQuery;
  return resolveAPIBase({
    hostname: window.location.hostname,
    stored: localStorage.getItem(API_BASE_STORAGE_KEY),
    previewDefault: import.meta.env.VITE_PREVIEW_API_BASE,
    localDefault: import.meta.env.VITE_LOCAL_API_BASE,
  });
}

export function getPreviewAPIBaseURL(value: string, currentURL = window.location.href) {
  const target = new URL(currentURL);
  if (!isConsolePreviewChannel(target.hostname)) return null;

  const selected = normalizeAPIBase(value);
  if (!selected) return null;
  const queryValue =
    selected === PROD_API_BASE
      ? "prod"
      : selected === STAGING_API_BASE
        ? "staging-api"
        : new URL(selected).hostname.replace(".heyditto.ai", "");
  target.searchParams.set("apiBase", queryValue);
  return target;
}

export function getEnvironmentLabel(apiBase = getAPIBase()) {
  if (isSimulator()) return "Simulator";
  if (apiBase === PROD_API_BASE) return "Production";
  const preview = apiBase.match(/^https:\/\/pr-([1-9]\d*)-api\.heyditto\.ai$/);
  if (preview) return `PR ${preview[1]}`;
  // Backend-only previews have no frontend of their own, so name them for the
  // backend PR that owns the lane rather than leaving them unlabelled.
  const backendOnly = apiBase.match(/^https:\/\/be-([1-9]\d*)-api\.heyditto\.ai$/);
  if (backendOnly) return `Backend PR ${backendOnly[1]}`;
  const match = apiBase.match(/staging-api(?:-(\d+))?\.heyditto\.ai/);
  if (match) return `Staging ${match[1] ?? "1"}`;
  try {
    const url = new URL(apiBase);
    if (isLocalDevelopmentHost(url.hostname))
      return `Local ${url.port || url.protocol.replace(":", "")}`;
  } catch {
    // fall through
  }
  return "Development";
}

export function appendAPIBase(url: URL, apiBase = getAPIBase()) {
  if (apiBase !== PROD_API_BASE) url.searchParams.set("apiBase", apiBase);
  return url;
}

/** The Ditto app origin that matches the selected backend. */
export function getDittoAppURL(apiBase = getAPIBase()) {
  const preview = apiBase.match(/^https:\/\/pr-([1-9]\d*)-api\.heyditto\.ai$/);
  if (preview) return `https://pr-${preview[1]}-app.heyditto.ai`;
  if (apiBase === PROD_API_BASE) return "https://app.heyditto.ai";
  if (apiBase.includes("staging-api")) return "https://staging-app.heyditto.ai";
  // Backend-only lanes have no app of their own; staging-app follows ?apiBase.
  if (/^https:\/\/be-[1-9]\d*-api\.heyditto\.ai$/.test(apiBase))
    return "https://staging-app.heyditto.ai";
  return "https://app.heyditto.ai";
}

/**
 * Fallback inference origin when the backend omits `baseUrl`. Production inference bypasses the
 * Cloudflare proxy; staging, preview and local backends still serve inference on their API host.
 */
export function getInferenceBase(apiBase = getAPIBase()) {
  if (apiBase === PROD_API_BASE) return PROD_INFERENCE_BASE;
  return apiBase;
}

export { API_BASE_STORAGE_KEY, PROD_API_BASE, PROD_INFERENCE_BASE, STAGING_API_BASE };
