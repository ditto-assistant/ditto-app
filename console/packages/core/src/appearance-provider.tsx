import {
  type Accessor,
  createContext,
  createEffect,
  createMemo,
  createRoot,
  createSignal,
  type JSX,
  onCleanup,
  useContext,
} from "solid-js";
import {
  applyAppearance,
  type ConsoleAppearance,
  type ConsoleMode,
  type ConsoleSurface,
  DEFAULT_APPEARANCE,
  readStoredAppearance,
  resolveMode,
  systemPrefersDark,
  writeStoredAppearance,
} from "./appearance";

export type AppearanceContextValue = {
  surface: ConsoleSurface;
  appearance: Accessor<ConsoleAppearance>;
  /** The mode preference resolved against the operating system. */
  mode: Accessor<ConsoleMode>;
  setAppearance: (patch: Partial<ConsoleAppearance>) => void;
  /** Back to this console's default theme and mode. */
  reset: () => void;
  isDefault: Accessor<boolean>;
};

const AppearanceContext = createContext<AppearanceContextValue>();

function createAppearanceController(surface: ConsoleSurface): AppearanceContextValue {
  const canRender = typeof document !== "undefined";
  const [appearance, setState] = createSignal<ConsoleAppearance>(
    canRender ? readStoredAppearance(surface) : DEFAULT_APPEARANCE[surface],
  );
  const [prefersDark, setPrefersDark] = createSignal(systemPrefersDark());

  if (canRender && typeof window.matchMedia === "function") {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent) => setPrefersDark(event.matches);
    // Older WebKit only has addListener.
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", onChange);
      onCleanup(() => media.removeEventListener("change", onChange));
    }
  }

  createEffect(() => {
    if (!canRender) return;
    applyAppearance(document.documentElement, appearance(), prefersDark());
  });

  const setAppearance = (patch: Partial<ConsoleAppearance>) => {
    const next = { ...appearance(), ...patch };
    setState(next);
    writeStoredAppearance(surface, next);
  };

  const defaults = DEFAULT_APPEARANCE[surface];
  return {
    surface,
    appearance,
    mode: createMemo(() => resolveMode(appearance().mode, prefersDark())),
    setAppearance,
    reset: () => setAppearance(defaults),
    isDefault: createMemo(
      () => appearance().theme === defaults.theme && appearance().mode === defaults.mode,
    ),
  };
}

/**
 * Owns the theme and mode for one console. Wrap the whole tree, including the
 * login screen, so the picker is available before sign-in.
 */
export function AppearanceProvider(props: { console: ConsoleSurface; children: JSX.Element }) {
  const value = createAppearanceController(props.console);
  return <AppearanceContext.Provider value={value}>{props.children}</AppearanceContext.Provider>;
}

let standalone: AppearanceContextValue | undefined;

/**
 * The nearest provider, or a document-wide controller keyed off
 * `<html data-console-kind>` so components rendered outside `ConsoleFrame`
 * (tests, harnesses) still work.
 */
export function useAppearance(): AppearanceContextValue {
  const ctx = useContext(AppearanceContext);
  if (ctx) return ctx;
  if (!standalone) {
    const kind =
      typeof document !== "undefined"
        ? document.documentElement.getAttribute("data-console-kind")
        : null;
    standalone = createRoot(() =>
      createAppearanceController(kind === "admin" ? "admin" : "developer"),
    );
  }
  return standalone;
}
