import { Check, ChevronDown, LogOut, Menu, Plus, UserPlus, X } from "lucide-solid";
import {
  type Accessor,
  createEffect,
  createSignal,
  createUniqueId,
  For,
  type JSX,
  on,
  onCleanup,
  onMount,
  Show,
} from "solid-js";
import { getDittoAppURL } from "@heyditto/console-core";
import type {
  ProviderName,
  SessionAccount,
  WorkspaceCompany,
  WorkspaceSelection,
} from "@heyditto/console-core";
import {
  ConsoleNavigation,
  MobileNavigation,
  NavigationLink,
  useMobileViewport,
  type NavItem,
} from "./navigation";
export type { NavItem } from "./navigation";
import { KeyedFor } from "./keyed-for";
import { useBackCloses, useOutsideClose } from "./menu";
import { closeConfirm, guardedSwitch } from "./dialog";
import { AppearanceMenu } from "./appearance";
import { Avatar } from "./primitives";
import { SessionSplash } from "./login";
import { ErrorState } from "./states";

export type ConsoleKind = "admin" | "developer";

/**
 * The approved hybrid wordmark from the typography kit: Lexend's structure
 * with Ditto Display's softened D, I and T. It is an outlined vector, not
 * typed text, kept at its 3077:732 aspect ratio and never paired with a
 * neighbouring symbol. Geometry is byte-for-byte the kit's; the fill follows
 * `currentColor` so it reads as ink on cyan in Tide and as ink elsewhere.
 */
export function Wordmark(props: { width?: number }) {
  return (
    <svg
      class="wordmark"
      viewBox="0 0 3077 732"
      aria-hidden="true"
      style={props.width ? { width: `${props.width}px` } : undefined}
    >
      <g fill="currentColor" fill-rule="evenodd" transform="translate(-87 718) scale(1 -1)">
        <path d="M119 0Q91 0 91 28V672Q91 700 119 700H378Q455 700 517.5 674.5Q580 649 625.5 602.5Q671 556 695 492Q719 428 719 350Q719 273 695 208.5Q671 144 626 97.5Q581 51 518 25.5Q455 0 378 0ZM241 135H373Q418 135 454 150.5Q490 166 515.5 193.5Q541 221 554 261Q567 301 567 350Q567 399 554 438.5Q541 478 515.5 506Q490 534 454 549.5Q418 565 373 565H241Z" />
        <path
          transform="translate(716 0)"
          d="M99 0H397Q423 0 423 26V106Q423 132 397 132H339Q323 132 323 148V552Q323 568 339 568H397Q423 568 423 594V674Q423 700 397 700H99Q73 700 73 674V594Q73 568 99 568H157Q173 568 173 552V148Q173 132 157 132H99Q73 132 73 106V26Q73 0 99 0Z"
        />
        <path
          transform="translate(1176 0)"
          d="M272 0H362Q394 0 394 32V545Q394 565 414 565H565Q597 565 597 597V668Q597 700 565 700H65Q33 700 33 668V597Q33 565 65 565H219Q239 565 239 545V32Q239 0 272 0Z"
        />
        <path
          transform="translate(1798 0)"
          d="M272 0H362Q394 0 394 32V545Q394 565 414 565H565Q597 565 597 597V668Q597 700 565 700H65Q33 700 33 668V597Q33 565 65 565H219Q239 565 239 545V32Q239 0 272 0Z"
        />
        <path
          transform="translate(2403 0)"
          d="M402 -10Q324 -10 259.0 17.0Q194 44 145.5 92.5Q97 141 71.0 207.5Q45 274 45 352Q45 431 71.0 497.0Q97 563 145.5 611.5Q194 660 259.0 687.0Q324 714 401 714Q479 714 543.5 687.0Q608 660 656.5 611.0Q705 562 731.0 496.0Q757 430 757 352Q757 274 731.0 208.0Q705 142 656.5 93.0Q608 44 543.5 17.0Q479 -10 402 -10ZM401 132Q446 132 483.0 148.5Q520 165 547.0 194.5Q574 224 589.5 264.0Q605 304 605 352Q605 400 589.5 440.0Q574 480 547.0 509.5Q520 539 483.0 555.5Q446 572 401 572Q357 572 320.0 555.5Q283 539 255.0 509.5Q227 480 212.5 440.0Q198 400 198 352Q198 304 212.5 264.0Q227 224 255.0 194.5Q283 165 320.0 148.5Q357 132 401 132Z"
        />
      </g>
    </svg>
  );
}

/** The original sculptural D with its circular counter, from the brand kit. */
export function DittoSymbol(props: { class?: string }) {
  const id = createUniqueId();
  return (
    <svg
      class={props.class}
      viewBox="11.561496430176307 6.5 82.90586253775521 87.95179761406897"
      aria-hidden="true"
    >
      <defs>
        <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width="110" height="110">
          <rect width="110" height="110" fill="white" />
          <circle cx="56" cy="52" r="22" fill="black" />
        </mask>
      </defs>
      <path
        fill="currentColor"
        d="M 12 26 C 10 10 30 4 50 8 C 80 14 96 30 94 54 C 92 78 70 96 46 94 C 24 92 14 80 14 62 Z"
        mask={`url(#${id})`}
      />
    </svg>
  );
}

/** @deprecated Use DittoSymbol. Kept for the session splash. */
export const DittoMark = DittoSymbol;

/**
 * Ditto's own face (the Live Mode resting expression) for places that stand
 * for the assistant rather than a person or organization. Served from each
 * app's public/icons so the raster stays out of the bundle.
 */
/** The Live Mode face with a transparent exterior, as in the Ditto app. */
export function DittoFace(props: { class?: string; size?: number }) {
  return (
    <img
      class={props.class}
      src="/icons/ditto-face.svg"
      alt=""
      width={props.size ?? 34}
      height={props.size ?? 34}
      loading="lazy"
      decoding="async"
    />
  );
}

export function PreviewEnvironmentSwitcher(props: {
  value: string;
  options: readonly { label: string; value: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <label class="preview-environment-switcher">
      <span>Preview backend</span>
      <select
        aria-label="Preview backend"
        value={props.value}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      >
        {props.options.map((option) => (
          <option value={option.value}>{option.label}</option>
        ))}
      </select>
    </label>
  );
}

const ADD_ACCOUNT_PROVIDERS: Array<{ id: ProviderName; label: string }> = [
  { id: "google", label: "Google" },
  { id: "apple", label: "Apple" },
  { id: "github", label: "GitHub" },
  { id: "x", label: "X" },
];

/** Blocks a reader reads one at a time, in document order. */
const ANCHOR_BLOCKS = "[data-testid='finding'], tr, li, article, h2, h3";

/**
 * Rotating a phone reflows the page, and the browser keeps the scroll offset
 * rather than the content: what you were reading lands somewhere else. Keep
 * what the reader was at there across a width change. The one place-keeper
 * for every page: a second one corrects the same resize again (round 13).
 */
function useRotationAnchor() {
  if (typeof window === "undefined") return;
  let anchor: { el: Element; top: number } | null = null;
  let width = window.innerWidth;
  let frame = 0;
  /** Scrolls this hook made itself, and the browser's reflow scrolls: not a new anchor. */
  let holdUntil = 0;
  const record = () => {
    frame = 0;
    if (typeof document.elementsFromPoint !== "function") return;
    const bar = document.querySelector(".topbar")?.getBoundingClientRect();
    const start = Math.max(8, (bar && bar.bottom > 0 ? bar.bottom : 0) + 8);
    // A sticky or fixed bar (a page's jump bar) sits at the same place
    // whatever the scroll, so it can't hold the reader's place: look below it.
    const pinned = (el: Element) => {
      for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
        const position = getComputedStyle(e).position;
        if (position === "sticky" || position === "fixed") return true;
      }
      return false;
    };
    // The first block that starts on screen (a finding, a row, a heading) is
    // what the reader was about to read; reflow above or inside the block
    // before it can't move it (round 10 lead 8).
    let el: Element | undefined;
    for (const block of (document.querySelector("main") ?? document).querySelectorAll(
      ANCHOR_BLOCKS,
    )) {
      const rect = block.getBoundingClientRect();
      if (rect.top < start || !rect.height) continue;
      if (rect.top > window.innerHeight * 0.6) break;
      if (pinned(block)) continue;
      el = block;
      break;
    }
    // Otherwise the innermost element on the top line.
    if (!el)
      for (const offset of [0, 48, 96, 160, 240]) {
        const y = Math.min(window.innerHeight - 1, start + offset);
        // The innermost element there that is not a page-sized container: its
        // top is what the reader sees at the top of the screen.
        const stack = document
          .elementsFromPoint(window.innerWidth / 2, y)
          .filter((c) => c !== document.body && c !== document.documentElement && !pinned(c));
        el =
          stack.find((c) => c.getBoundingClientRect().height < window.innerHeight * 0.6) ??
          stack[0];
        if (el) break;
      }
    anchor = el ? { el, top: el.getBoundingClientRect().top } : null;
  };
  const onScroll = () => {
    if (performance.now() < holdUntil) return;
    if (!frame) frame = requestAnimationFrame(record);
  };
  const onResize = () => {
    if (window.innerWidth === width) return;
    width = window.innerWidth;
    const held = anchor;
    if (!held || !held.el.isConnected) return;
    holdUntil = performance.now() + 400;
    if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    requestAnimationFrame(() => {
      const delta = held.el.getBoundingClientRect().top - held.top;
      if (Math.abs(delta) > 1) window.scrollBy(0, delta);
      // The same element stays the anchor through a rotation and back.
      holdUntil = performance.now() + 400;
    });
  };
  onMount(() => {
    record();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
  });
  onCleanup(() => {
    if (frame) cancelAnimationFrame(frame);
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("resize", onResize);
  });
}

/**
 * What a route change owes keyboard and screen-reader users: no dialog from
 * the old page stays open, the document title names the new page, and focus
 * lands on its main heading instead of falling to <body> (unless something
 * on the page, a deep-linked finding say, already took it).
 */
function usePageArrival(pathname: () => string, product: () => string) {
  if (typeof window === "undefined") return;
  /**
   * A route change still owes focus until this time: a page whose h1 arrives
   * with its data (a run, a repository) takes it when it renders.
   */
  let focusOwedUntil = 0;
  /** What had focus when the route changed (the link or button that navigated). */
  let focusAtRoute: Element | null = null;
  /** The old page's h1, which can outlive the route change by a frame. */
  let headingAtRoute: Element | null = null;
  /** The h1 this route change focused: if it goes (the old page), focus the next. */
  let landedOn: Element | null = null;
  /** Focus the new page's h1 unless the person (or the page) already moved focus. */
  const landFocus = (main: HTMLElement, settled = false) => {
    if (Date.now() > focusOwedUntil) return;
    const active = document.activeElement;
    if (active && active === landedOn && landedOn.isConnected) return;
    const moved =
      active &&
      active !== document.body &&
      active !== main &&
      active !== focusAtRoute &&
      document.contains(active);
    if (moved) {
      focusOwedUntil = 0;
      return;
    }
    // The old page may still be on screen for a frame: wait for the new one.
    const heading = main.querySelector<HTMLElement>("h1");
    if (!heading || (focusAtRoute && document.contains(focusAtRoute) && active === focusAtRoute))
      return;
    // Before the route settles, the h1 on screen may still be the old page's.
    if (!settled && heading === headingAtRoute) return;
    if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
    // Still owed for a moment: if this h1 was the old page's and goes, the
    // new page's takes focus when it renders.
    landedOn = heading;
  };
  const settle = (moveFocus: boolean) =>
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const main = document.getElementById("main");
        if (!main) return;
        const titled = main.querySelector<HTMLElement>("[data-page-title]");
        const heading = main.querySelector<HTMLElement>("h1");
        const name = titled?.dataset.pageTitle || heading?.textContent?.trim();
        document.title = name ? `${name} · ${product()}` : product();
        if (moveFocus) landFocus(main, true);
      }),
    );
  createEffect(
    on(pathname, (_path, previous) => {
      if (previous !== undefined) {
        closeConfirm();
        focusOwedUntil = Date.now() + 8_000;
        // The control that navigated, if it still has focus (not <body>).
        const was = document.activeElement;
        focusAtRoute = was && was !== document.body && was.id !== "main" ? was : null;
        landedOn = null;
        headingAtRoute = document.getElementById("main")?.querySelector("h1") ?? null;
      }
      settle(previous !== undefined);
    }),
  );
  // Titles also follow data that arrives after the route (a run's title).
  onMount(() => {
    const main = document.getElementById("main");
    if (!main) return;
    let queued = false;
    const observer = new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        const titled = main.querySelector<HTMLElement>("[data-page-title]");
        const heading = main.querySelector<HTMLElement>("h1");
        const name = titled?.dataset.pageTitle || heading?.textContent?.trim();
        const next = name ? `${name} · ${product()}` : product();
        if (document.title !== next) document.title = next;
        landFocus(main);
      });
    });
    observer.observe(main, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["data-page-title"],
    });
    onCleanup(() => observer.disconnect());
  });
}

/**
 * The single switcher in the top bar of both consoles. One menu holds every
 * account signed in on this browser (switch, sign one out, add another) and,
 * for the active account, its personal Ditto and organizations. Account
 * changes travel through the shared cookies to share.heyditto.ai and the
 * other console; context changes stay local to this console.
 */
/**
 * Scope switcher: which workspace the console is looking at. Personal (or
 * "All organizations" on Admin) and each organization, one check, no prose.
 * Who you are signed in as lives in AccountMenu.
 */
export function WorkspaceSwitcher(props: {
  selection: WorkspaceSelection;
  companies: WorkspaceCompany[];
  pending?: boolean;
  personalLabel?: string;
  /** Icon for the personal / all-organizations row; defaults to Ditto's face. */
  personalIcon?: JSX.Element;
  onSelect: (next: WorkspaceSelection) => void;
  onCreate?: () => void;
}) {
  const [open, setOpen] = createSignal(false);
  const setRoot = useOutsideClose(open, () => setOpen(false));
  const close = () => setOpen(false);
  useBackCloses(open, close);
  const activeCompany = () => {
    const selection = props.selection;
    return selection.kind === "company"
      ? (props.companies.find((c) => c.id === selection.companyId) ?? null)
      : null;
  };
  const isSelected = (id: string) => {
    const selection = props.selection;
    return selection.kind === "company" && selection.companyId === id;
  };
  const personalLabel = () => props.personalLabel ?? "Personal Ditto";
  const personalIcon = () => props.personalIcon ?? <DittoFace />;
  // Ditto's face sits bare; a glyph gets the paper tile so it stays visible.
  const personalTone = () => (props.personalIcon ? "paper" : "ditto");
  const title = () => {
    const company = activeCompany();
    return company ? company.name || `@${company.slug}` : personalLabel();
  };
  return (
    <div ref={setRoot} class="switcher">
      <button
        type="button"
        class="context-switch"
        data-testid="context-switcher"
        aria-haspopup="menu"
        aria-expanded={open()}
        aria-label="Switch workspace"
        disabled={props.pending}
        onClick={() => (open() ? close() : setOpen(true))}
      >
        <Avatar
          name={title()}
          tone={activeCompany() ? "ink" : personalTone()}
          icon={activeCompany() ? undefined : personalIcon()}
        />
        <span class="who">
          <strong>{title()}</strong>
          <Show when={activeCompany()}>
            {(company) => (
              <small>
                @{company().slug} · {company().role || "member"}
              </small>
            )}
          </Show>
        </span>
        <ChevronDown aria-hidden="true" />
      </button>
      <Show when={open()}>
        <div class="menu switcher-menu" role="menu" aria-label="Workspace">
          <div class="menu-label">Workspace</div>
          <button
            type="button"
            class="menu-item"
            role="menuitemradio"
            data-testid="workspace-personal"
            aria-checked={props.selection.kind === "personal"}
            onClick={() => {
              guardedSwitch(() => props.onSelect({ kind: "personal" }));
              close();
            }}
          >
            <Avatar name={personalLabel()} tone={personalTone()} icon={personalIcon()} />
            <span class="who">
              <strong>{personalLabel()}</strong>
              {/* Beside organizations that may carry a person's name
                  ("Pat's workspace"): this one is the account itself. */}
              <small>your own account, not an organization</small>
            </span>
            <Show when={props.selection.kind === "personal"}>
              <Check aria-hidden="true" style={{ width: "14px" }} />
            </Show>
          </button>
          <For each={props.companies}>
            {(company) => (
              <button
                type="button"
                class="menu-item"
                role="menuitemradio"
                data-testid="workspace-option"
                data-company-id={company.id}
                aria-checked={isSelected(company.id)}
                onClick={() => {
                  guardedSwitch(() => props.onSelect({ kind: "company", companyId: company.id }));
                  close();
                }}
              >
                <Avatar name={company.name || company.slug} />
                <span class="who">
                  <strong>{company.name || `@${company.slug}`}</strong>
                  <small>organization</small>
                </span>
                <span class="chip">{company.role || "member"}</span>
                <Show when={isSelected(company.id)}>
                  <Check aria-hidden="true" style={{ width: "14px" }} />
                </Show>
              </button>
            )}
          </For>
          <Show when={props.onCreate}>
            <div class="menu-sep" />
            <button
              type="button"
              class="menu-item"
              role="menuitem"
              data-testid="create-org"
              onClick={() => {
                close();
                guardedSwitch(() => props.onCreate?.());
              }}
            >
              <Avatar name="+" tone="paper" icon={<Plus aria-hidden="true" />} />
              <span class="who">
                <strong>New organization</strong>
              </span>
            </button>
          </Show>
        </div>
      </Show>
    </div>
  );
}

function accountName(account: SessionAccount) {
  return account.displayName || account.email;
}

function AccountAvatar(props: { account: SessionAccount | null; email: string }) {
  return (
    <Avatar
      name={props.account ? accountName(props.account) : props.email}
      tone="paper"
      icon={
        props.account?.photoURL ? (
          <img src={props.account.photoURL} alt="" referrerpolicy="no-referrer" />
        ) : undefined
      }
    />
  );
}

/**
 * Who you are: the signed-in account behind your own avatar, the other
 * accounts on this browser, adding one, and signing out. Workspace scope is
 * the WorkspaceSwitcher's job.
 */
export function AccountMenu(props: {
  email: string;
  accounts: SessionAccount[];
  pending?: boolean;
  onSwitchAccount: (userID: string) => void;
  onRemoveAccount: (userID: string) => void;
  onAddAccount: (provider: ProviderName) => void;
  onSignOutAll: () => void;
}) {
  const [open, setOpen] = createSignal(false);
  const [adding, setAdding] = createSignal(false);
  const close = () => {
    setOpen(false);
    setAdding(false);
  };
  const setRoot = useOutsideClose(open, close);
  useBackCloses(open, close);
  const active = () => props.accounts.find((account) => account.active) ?? null;
  const others = () => props.accounts.filter((account) => !account.active);
  return (
    <div ref={setRoot} class="account">
      <button
        type="button"
        class="account-trigger"
        data-testid="account-menu"
        aria-haspopup="menu"
        aria-expanded={open()}
        aria-label={`Account: ${active() ? accountName(active()!) : props.email}`}
        disabled={props.pending}
        onClick={() => (open() ? close() : setOpen(true))}
      >
        <AccountAvatar account={active()} email={props.email} />
      </button>
      <Show when={open()}>
        <div class="menu end account-menu" role="menu" aria-label="Account">
          <div class="menu-item static account-current">
            <AccountAvatar account={active()} email={props.email} />
            <span class="who">
              <strong>{active() ? accountName(active()!) : props.email}</strong>
              <Show when={active() && accountName(active()!) !== props.email}>
                <small>{props.email}</small>
              </Show>
            </span>
          </div>
          <Show when={others().length > 0}>
            <div class="menu-sep" />
            <div class="menu-label">Switch to</div>
          </Show>
          <For each={others()}>
            {(account) => (
              <div class="menu-row">
                <button
                  type="button"
                  class="menu-item"
                  role="menuitem"
                  data-testid="account-option"
                  data-user-id={account.userID}
                  onClick={() => {
                    guardedSwitch(() => props.onSwitchAccount(account.userID));
                    close();
                  }}
                >
                  <AccountAvatar account={account} email={account.email} />
                  <span class="who">
                    <strong>{accountName(account)}</strong>
                    <Show when={account.displayName && account.displayName !== account.email}>
                      <small>{account.email}</small>
                    </Show>
                  </span>
                </button>
                <button
                  type="button"
                  class="menu-remove"
                  aria-label={`Sign out ${account.email}`}
                  title={`Sign out ${account.email}`}
                  onClick={() => {
                    props.onRemoveAccount(account.userID);
                    close();
                  }}
                >
                  <X aria-hidden="true" />
                </button>
              </div>
            )}
          </For>
          <div class="menu-sep" />
          <Show
            when={adding()}
            fallback={
              <button
                type="button"
                class="menu-item"
                role="menuitem"
                data-testid="add-account"
                onClick={() => setAdding(true)}
              >
                <UserPlus aria-hidden="true" />
                <span class="lbl">Add account</span>
              </button>
            }
          >
            <div class="menu-label">Add account with</div>
            <div class="menu-providers">
              <For each={ADD_ACCOUNT_PROVIDERS}>
                {(provider) => (
                  <button
                    type="button"
                    class="pill sm"
                    onClick={() => {
                      close();
                      guardedSwitch(() => props.onAddAccount(provider.id));
                    }}
                  >
                    {provider.label}
                  </button>
                )}
              </For>
            </div>
          </Show>
          <Show when={active()}>
            {(account) => (
              <button
                type="button"
                class="menu-item"
                role="menuitem"
                data-testid="sign-out"
                onClick={() => {
                  props.onRemoveAccount(account().userID);
                  close();
                }}
              >
                <LogOut aria-hidden="true" />
                <span class="lbl">Sign out</span>
              </button>
            )}
          </Show>
          <Show when={props.accounts.length > 1}>
            <button
              type="button"
              class="menu-item"
              role="menuitem"
              data-testid="sign-out-everywhere"
              onClick={() => {
                props.onSignOutAll();
                close();
              }}
            >
              <LogOut aria-hidden="true" />
              <span class="lbl">Sign out of all accounts</span>
            </button>
          </Show>
          <Show when={props.accounts.length <= 1 && !active()}>
            <button
              type="button"
              class="menu-item"
              role="menuitem"
              data-testid="sign-out-everywhere"
              onClick={() => {
                props.onSignOutAll();
                close();
              }}
            >
              <LogOut aria-hidden="true" />
              <span class="lbl">Sign out</span>
            </button>
          </Show>
        </div>
      </Show>
    </div>
  );
}

/**
 * The console frame: top bar (brand · context · account), a side rail on
 * desktop and a bottom tab bar plus menu sheet on narrow screens. Navigation
 * links are plain anchors so the shell stays router-agnostic; TanStack Router
 * intercepts them through the app's link handling.
 */
export function ConsoleShell(props: {
  kind: ConsoleKind;
  environment: string;
  email: string;
  pathname: string;
  nav: NavItem[];
  context?: JSX.Element;
  /** The signed-in account menu, right of the appearance picker. */
  account?: JSX.Element;
  onNavigate: (to: string) => void;
  /** Warm a route (its code chunk) when its link is hovered or focused. */
  onPreload?: (to: string) => void;
  footer?: JSX.Element;
  children: JSX.Element;
}) {
  const [sheet, setSheet] = createSignal(false);
  const productLabel = () => (props.kind === "admin" ? "Admin" : "Developer");
  const mobile = useMobileViewport();
  useBackCloses(sheet, () => setSheet(false));
  useRotationAnchor();
  usePageArrival(
    () => props.pathname,
    () => `Ditto ${productLabel()}`,
  );
  createEffect(() => {
    if (!mobile()) setSheet(false);
  });
  const navigate = (to: string) => {
    setSheet(false);
    props.onNavigate(to);
  };
  const mobileItems = () => props.nav.filter((item) => item.mobile !== false).slice(0, 4);
  return (
    <>
      <div class="glow" aria-hidden="true" />
      <div class="shell" data-console-kind={props.kind}>
        {/* The first Tab stop: past the header and navigation to the page. */}
        <a
          class="skip-link"
          href="#main"
          onClick={(event) => {
            event.preventDefault();
            const main = document.getElementById("main");
            const heading = main?.querySelector<HTMLElement>("h1");
            if (heading && !heading.hasAttribute("tabindex"))
              heading.setAttribute("tabindex", "-1");
            (heading ?? main)?.focus();
          }}
        >
          Skip to content
        </a>
        <header class="topbar">
          <a
            class="topbar-brand"
            href="/"
            onClick={(event) => {
              if (
                event.defaultPrevented ||
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey
              )
                return;
              event.preventDefault();
              props.onNavigate("/");
            }}
          >
            <Wordmark />
            <span class="sr-only">Ditto</span>
            <small>{productLabel()}</small>
          </a>
          <div class="topbar-center">{props.context}</div>
          <div class="topbar-right">
            <a class="pill hide-mobile" href={getDittoAppURL()}>
              Open Ditto
            </a>
            <AppearanceMenu />
            {props.account}
            <button
              type="button"
              class="icon-btn mobile-menu-trigger"
              data-testid="open-menu"
              aria-label="Open menu"
              aria-haspopup="dialog"
              aria-expanded={sheet()}
              onClick={() => mobile() && setSheet(true)}
            >
              <Menu aria-hidden="true" />
            </button>
          </div>
        </header>
        <div class="body">
          <ConsoleNavigation
            items={props.nav}
            pathname={props.pathname}
            onNavigate={navigate}
            onPreload={props.onPreload}
            environment={props.environment}
            kind={props.kind}
            footer={props.footer}
          />
          <main class="main" id="main" tabindex="-1">
            {props.children}
          </main>
        </div>
      </div>
      <nav class="mobile-tabs" aria-label="Primary">
        <KeyedFor each={mobileItems()} by={(item) => item.to}>
          {(item) => (
            <NavigationLink
              item={item()}
              pathname={props.pathname}
              onNavigate={navigate}
              onPreload={props.onPreload}
            />
          )}
        </KeyedFor>
        <button
          type="button"
          data-testid="mobile-more"
          aria-haspopup="dialog"
          aria-expanded={sheet()}
          onClick={() => mobile() && setSheet(true)}
        >
          <Menu aria-hidden="true" />
          <span>More</span>
        </button>
      </nav>
      <Show when={mobile()}>
        <MobileNavigation
          open={sheet()}
          onClose={() => setSheet(false)}
          items={props.nav}
          pathname={props.pathname}
          onNavigate={navigate}
          environment={props.environment}
          kind={props.kind}
        />
      </Show>
    </>
  );
}

export function PageHeader(props: {
  kicker?: string;
  title: JSX.Element;
  description?: string;
  actions?: JSX.Element;
  crumbs?: Array<{ label: string; to?: string }>;
  onNavigate?: (to: string) => void;
}) {
  return (
    <header class="page-head">
      <Show when={props.crumbs && props.crumbs.length > 0}>
        <nav class="crumbs" aria-label="Breadcrumb">
          <For each={props.crumbs}>
            {(crumb, index) => (
              <>
                <Show when={index() > 0}>
                  <span aria-hidden="true">/</span>
                </Show>
                <Show
                  when={crumb.to && index() < (props.crumbs?.length ?? 0) - 1}
                  fallback={<span aria-current="page">{crumb.label}</span>}
                >
                  <a
                    href={crumb.to}
                    onClick={(event) => {
                      if (
                        !props.onNavigate ||
                        !crumb.to ||
                        event.defaultPrevented ||
                        event.button !== 0 ||
                        event.metaKey ||
                        event.ctrlKey ||
                        event.shiftKey ||
                        event.altKey
                      )
                        return;
                      event.preventDefault();
                      props.onNavigate(crumb.to);
                    }}
                  >
                    {crumb.label}
                  </a>
                </Show>
              </>
            )}
          </For>
        </nav>
      </Show>
      <Show when={props.kicker}>
        <span class="kicker">{props.kicker}</span>
      </Show>
      <div class="page-head-row">
        <div class="stack">
          <h1 class="display">{props.title}</h1>
          <Show when={props.description}>
            <p>{props.description}</p>
          </Show>
        </div>
        <Show when={props.actions}>
          <div class="page-actions">{props.actions}</div>
        </Show>
      </div>
    </header>
  );
}

export function AuthGate(props: {
  product: "Admin" | "Developer";
  isPending: Accessor<boolean>;
  user: Accessor<{ email: string } | null>;
  error: Accessor<string>;
  onRetry: () => Promise<void>;
  login: JSX.Element;
  children: JSX.Element;
}) {
  return (
    <Show
      when={!props.isPending() || props.user()}
      fallback={<SessionSplash product={props.product} />}
    >
      <Show
        when={!props.error()}
        fallback={
          <div class="shell">
            <ErrorState message={props.error()} onRetry={() => void props.onRetry()} />
          </div>
        }
      >
        <Show when={props.user()} fallback={props.login}>
          {props.children}
        </Show>
      </Show>
    </Show>
  );
}
