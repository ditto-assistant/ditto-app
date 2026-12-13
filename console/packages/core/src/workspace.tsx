import {
  type Accessor,
  batch,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  type JSX,
  useContext,
} from "solid-js";
import { simulatorLandingCompany } from "./simulator";

/**
 * The active workspace context: the caller's personal Ditto account or one of
 * their organizations. Both consoles keep it persistent so a person can move
 * between pages without losing where they are.
 */
export type WorkspaceSelection = { kind: "personal" } | { kind: "company"; companyId: string };

export type WorkspaceCompany = {
  id: string;
  slug: string;
  name: string;
  kind: string;
  role: string;
};

type WorkspaceContextValue = {
  selection: Accessor<WorkspaceSelection>;
  select: (next: WorkspaceSelection) => void;
  companies: Accessor<WorkspaceCompany[]>;
  activeCompany: Accessor<WorkspaceCompany | null>;
  /** The company id used for API calls, or "" for the personal context. */
  companyId: Accessor<string>;
  /** Whether the caller may manage (owner/admin) the active organization. */
  canManage: Accessor<boolean>;
  /**
   * Set when this page load's `?company=` chose a different workspace than
   * the one the person had selected: the stored choice it overrode. Pages
   * say so ("Opened in …") instead of switching silently. Null otherwise.
   */
  linkedFrom?: Accessor<WorkspaceSelection | null>;
  /** Counts choices made through `select` (a person or a page), not automatic fallbacks. */
  selections?: Accessor<number>;
};

const WorkspaceContext = createContext<WorkspaceContextValue>();

export function workspaceStorageKey(console: string, userID?: string) {
  return `ditto:console:${console}:workspace${userID ? `:${userID}` : ""}`;
}

export function readStoredSelection(key: string): WorkspaceSelection {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { kind: "personal" };
    const parsed = JSON.parse(raw) as Partial<WorkspaceSelection>;
    if (parsed && parsed.kind === "company" && typeof parsed.companyId === "string") {
      return { kind: "company", companyId: parsed.companyId };
    }
  } catch {
    // ignore corrupt storage
  }
  return { kind: "personal" };
}

export function selectionFromSearch(search: string): WorkspaceSelection | null {
  const params = new URLSearchParams(search);
  const company = params.get("company")?.trim();
  if (company === undefined) return null;
  if (company === "" || company === "personal") return { kind: "personal" };
  return { kind: "company", companyId: company };
}

export function isManagerRole(role: string | null | undefined) {
  return role === "owner" || role === "admin";
}

export function WorkspaceProvider(props: {
  console: string;
  companies: Accessor<WorkspaceCompany[]>;
  companiesReady?: Accessor<boolean>;
  userID?: string;
  children: JSX.Element;
}) {
  const key = workspaceStorageKey(props.console, props.userID);
  // In the simulator a `?scenario=` load is a deliberate choice of world, so
  // that scenario's landing workspace beats whatever an earlier session stored.
  const scenarioLoad =
    typeof window !== "undefined" && new URLSearchParams(window.location.search).has("scenario");
  const landing =
    typeof window !== "undefined" && scenarioLoad ? simulatorLandingCompany(props.console) : null;
  // A stored choice belongs to the scenario it was made in: loading another
  // scenario's world must not keep a workspace from the previous one (round
  // 15: ?scenario=month-boundary kept org-owner's Omni Aura, and the page
  // looked like org-owner's). Outside the simulator there is no scenario.
  const scenarioName =
    typeof window !== "undefined"
      ? (new URLSearchParams(window.location.search).get("scenario") ?? "")
      : "";
  const scenarioKey = `${key}:scenario`;
  const storedScenario = (() => {
    try {
      return localStorage.getItem(scenarioKey) ?? "";
    } catch {
      return "";
    }
  })();
  const stored: WorkspaceSelection =
    typeof window === "undefined" || (scenarioLoad && storedScenario !== scenarioName)
      ? { kind: "personal" }
      : readStoredSelection(key);
  if (scenarioLoad)
    try {
      localStorage.setItem(scenarioKey, scenarioName);
    } catch {
      // storage unavailable
    }
  const fromLink =
    typeof window !== "undefined" ? selectionFromSearch(window.location.search) : null;
  const initial =
    fromLink ?? (landing ? { kind: "company" as const, companyId: landing } : null) ?? stored;
  const sameSelection = (a: WorkspaceSelection, b: WorkspaceSelection) =>
    a.kind === b.kind &&
    (a.kind === "personal" || (b.kind === "company" && a.companyId === b.companyId));
  // What the workspace would have been without the link.
  const otherwise: WorkspaceSelection = landing ? { kind: "company", companyId: landing } : stored;
  const [linkedFrom, setLinkedFrom] = createSignal<WorkspaceSelection | null>(
    fromLink && !sameSelection(fromLink, otherwise) ? otherwise : null,
  );
  const [selection, setSelection] = createSignal<WorkspaceSelection>(initial);
  // A valid link's workspace becomes the selection, so the next link to it
  // does not announce a switch that is not one. (An invalid one falls back.)
  if (fromLink && !sameSelection(fromLink, stored)) {
    try {
      localStorage.setItem(key, JSON.stringify(fromLink));
    } catch {
      // storage unavailable
    }
  }
  const [selections, setSelections] = createSignal(0);
  if (landing && initial.kind === "company" && initial.companyId === landing) {
    try {
      localStorage.setItem(key, JSON.stringify(initial));
    } catch {
      // storage unavailable
    }
  }

  const select = (next: WorkspaceSelection) => {
    setSelection(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // storage unavailable
    }
  };

  const activeCompany = createMemo(() => {
    const current = selection();
    if (current.kind !== "company") return null;
    return props.companies().find((company) => company.id === current.companyId) ?? null;
  });

  // If the stored organization disappears (left or deleted), fall back to
  // personal once the company list has loaded. A link naming a workspace the
  // person is not in falls back to the one they had selected instead: a link
  // must never move them somewhere unrelated.
  createEffect(() => {
    const current = selection();
    const list = props.companies();
    if (
      current.kind === "company" &&
      (props.companiesReady?.() ?? list.length > 0) &&
      !activeCompany()
    ) {
      const back = linkedFrom();
      setLinkedFrom(null);
      const valid =
        back && (back.kind === "personal" || list.some((company) => company.id === back.companyId));
      select(valid ? back : { kind: "personal" });
    }
  });

  const value: WorkspaceContextValue = {
    selection,
    select: (next: WorkspaceSelection) =>
      // One update: a page that watches the selection sees the new workspace
      // and the count that says a choice made it, together.
      batch(() => {
        setLinkedFrom(null);
        select(next);
        setSelections((n) => n + 1);
      }),
    selections,
    linkedFrom,
    companies: props.companies,
    activeCompany,
    companyId: () => {
      const current = selection();
      return current.kind === "company" ? current.companyId : "";
    },
    canManage: () => {
      const company = activeCompany();
      return company
        ? isManagerRole(company.role) || company.kind === "personal"
        : selection().kind === "personal";
    },
  };

  return <WorkspaceContext.Provider value={value}>{props.children}</WorkspaceContext.Provider>;
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error("useWorkspace must be used inside WorkspaceProvider");
  return context;
}
