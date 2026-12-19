import { getAPIBase } from "./api-base";
import { getFirebaseAuth, isFirebaseConfigured } from "./firebase";
import { isSimulator, reportSimulatorFailure, simulatorHeaders } from "./simulator";

export class APIError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** The error's machine code (go-kit errs `code`), when the backend sends one. */
    public readonly code: string = "",
    /** Structured values for the client to render (`params`); never parse the message. */
    public readonly params: Record<string, unknown> = {},
    /** The backend request id: the "Reference" a person can quote. */
    public readonly ref: string = "",
    /** Field-level problems (go-kit errs `fields`), when the backend names them. */
    public readonly fields: Record<string, string> = {},
  ) {
    super(message);
    this.name = "APIError";
  }
}

type FetchOptions = Omit<RequestInit, "body"> & {
  body?: unknown;
};

/**
 * The headers every console request carries: platform, version, the preview
 * Bearer token (Workers previews are cross-site, so the session cookie does
 * not reach the API there) and the simulator's scenario headers.
 */
export async function dittoHeaders(init?: HeadersInit): Promise<Headers> {
  const headers = new Headers(init);
  headers.set("X-Platform", "console-web");
  headers.set("X-App-Version", "console/0.1.0");

  // Production consoles are same-site with api.heyditto.ai and use the shared,
  // HttpOnly session cookie. Workers preview URLs are cross-site, so their
  // authenticated QA path must keep using a Firebase Bearer token.
  const usesPreviewBearer =
    typeof window !== "undefined" && window.location.hostname.endsWith(".workers.dev");
  let token: string | undefined;
  if (usesPreviewBearer && isFirebaseConfigured()) {
    try {
      const auth = getFirebaseAuth();
      await auth.authStateReady();
      token = await auth.currentUser?.getIdToken();
    } catch {
      // A stale/corrupt persisted Firebase user must not prevent the session
      // check from reaching the backend. The resulting 401 returns the user to
      // the sign-in surface, where a fresh provider login can repair the state.
      token = undefined;
    }
  }
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (isSimulator()) {
    for (const [name, value] of Object.entries(simulatorHeaders())) headers.set(name, value);
  }
  return headers;
}

export async function fetchDitto<T>(path: string, options: FetchOptions = {}): Promise<T> {
  const headers = await dittoHeaders(options.headers);
  headers.set("Accept", "application/json");
  if (options.body !== undefined) headers.set("Content-Type", "application/json");

  const response = await fetch(new URL(path, getAPIBase()), {
    ...options,
    headers,
    credentials: "include",
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  if (!response.ok) {
    if (isSimulator()) reportSimulatorFailure(options.method ?? "GET", path, response.status);
    const body = (await response.json().catch(() => null)) as {
      detail?: string;
      message?: string;
      title?: string;
      error?: string;
      code?: string;
      params?: Record<string, unknown>;
      ref?: string;
      fields?: Record<string, string>;
    } | null;
    throw new APIError(
      response.status,
      body?.detail ??
        body?.message ??
        body?.title ??
        body?.error ??
        `Request failed (${response.status})`,
      typeof body?.code === "string" ? body.code : "",
      body?.params && typeof body.params === "object" ? body.params : {},
      (typeof body?.ref === "string" && body.ref) || response.headers.get("Request-Id") || "",
      body?.fields && typeof body.fields === "object" ? body.fields : {},
    );
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
