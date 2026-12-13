import { Check, Monitor, Moon, Palette, RotateCcw, Sun } from "lucide-solid";
import { createSignal, For, type JSX, Show } from "solid-js";
import {
  CONSOLE_MODE_PREFERENCES,
  CONSOLE_THEMES,
  type ConsoleModePreference,
  MODE_INFO,
  THEME_INFO,
  useAppearance,
} from "@heyditto/console-core";
import { useOutsideClose } from "./menu";

const MODE_ICONS: Record<ConsoleModePreference, () => JSX.Element> = {
  system: () => <Monitor aria-hidden="true" />,
  light: () => <Sun aria-hidden="true" />,
  dark: () => <Moon aria-hidden="true" />,
};

/**
 * The theme and mode picker, mirroring the Ditto app's appearance settings:
 * one of the five brand-kit palettes plus system, light or dark. Each swatch
 * scopes the kit attributes to itself so it previews its own real colours.
 */
export function AppearanceMenu(props: { align?: "start" | "end" }) {
  const appearance = useAppearance();
  const [open, setOpen] = createSignal(false);
  const ref = useOutsideClose(open, () => setOpen(false));
  return (
    <div class="appearance" ref={ref}>
      <button
        type="button"
        class="icon-btn appearance-trigger"
        aria-label="Appearance"
        title="Appearance"
        aria-haspopup="dialog"
        aria-expanded={open()}
        data-testid="appearance-trigger"
        onClick={() => setOpen(!open())}
      >
        <Palette aria-hidden="true" />
      </button>
      <Show when={open()}>
        <div
          class="menu appearance-menu"
          classList={{ end: props.align !== "start" }}
          role="dialog"
          aria-label="Appearance"
        >
          <div class="menu-label">Theme</div>
          <div class="appearance-themes" role="radiogroup" aria-label="Theme">
            <For each={CONSOLE_THEMES}>
              {(theme) => {
                const selected = () => appearance.appearance().theme === theme;
                return (
                  <button
                    type="button"
                    role="radio"
                    class="appearance-theme"
                    aria-checked={selected()}
                    data-testid={`theme-${theme}`}
                    data-ditto-theme={theme}
                    data-ditto-mode={appearance.mode()}
                    onClick={() => appearance.setAppearance({ theme })}
                  >
                    <span class="appearance-swatch" aria-hidden="true">
                      <i class="c" />
                      <i class="a" />
                      <i class="k" />
                    </span>
                    <span class="appearance-theme-text">
                      <strong>{THEME_INFO[theme].label}</strong>
                      <small>{THEME_INFO[theme].description}</small>
                    </span>
                    <Show when={selected()}>
                      <Check aria-hidden="true" />
                    </Show>
                  </button>
                );
              }}
            </For>
          </div>
          <div class="menu-label">Mode</div>
          <div class="segmented appearance-modes" role="radiogroup" aria-label="Mode">
            <For each={CONSOLE_MODE_PREFERENCES}>
              {(mode) => (
                <button
                  type="button"
                  role="radio"
                  aria-checked={appearance.appearance().mode === mode}
                  aria-pressed={appearance.appearance().mode === mode}
                  data-testid={`mode-${mode}`}
                  onClick={() => appearance.setAppearance({ mode })}
                >
                  {MODE_ICONS[mode]()}
                  {MODE_INFO[mode].label}
                </button>
              )}
            </For>
          </div>
          <Show when={!appearance.isDefault()}>
            <button
              type="button"
              class="menu-item appearance-reset"
              data-testid="appearance-reset"
              onClick={() => appearance.reset()}
            >
              <RotateCcw aria-hidden="true" />
              Use the {appearance.surface === "admin" ? "Admin" : "Developer"} default
            </button>
          </Show>
        </div>
      </Show>
    </div>
  );
}
