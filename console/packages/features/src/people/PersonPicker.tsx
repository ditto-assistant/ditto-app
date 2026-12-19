import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  on,
  onCleanup,
  Show,
} from "solid-js";
import { userAPI, type UserSearchHit } from "@heyditto/api-client";
import { searchDirectory } from "@heyditto/console-core";
import { Avatar, Chip, Input, RoleChip, useOutsideClose } from "@heyditto/console-ui";
import { useOrgDirectory } from "./directory";

/** A person chosen from the picker; `external` means outside the organization in context. */
export type PickedPerson = {
  uid: string;
  handle: string;
  email: string;
  name: string;
  external: boolean;
  /** Role inside the organization, when known from the local directory. */
  role?: string;
};

const GLOBAL_MIN = 2;
const DEBOUNCE_MS = 180;

/**
 * Email-or-@handle input with suggestions: the organization's directory
 * (cached locally, instant) first, then the global @handle search, with
 * accounts outside the organization marked External the way Google Workspace
 * flags outside recipients. Free text still works — an exact email that the
 * search would not disclose can be granted as typed.
 */
export function PersonPicker(props: {
  value: string;
  onInput: (value: string) => void;
  /** Fires with the chosen person, or null whenever the text changes afterwards. */
  onPick: (person: PickedPerson | null) => void;
  /** Organization in context: scopes the directory and the External marking. */
  companyId?: string;
  companyName?: string;
  label: string;
  placeholder?: string;
  /** Uids never suggested (e.g. people who already hold a grant). */
  excludeUids?: string[];
  disabled?: boolean;
  id?: string;
}) {
  const listId = createUniqueId();
  const directory = useOrgDirectory(() => props.companyId ?? "");
  const [open, setOpen] = createSignal(false);
  const [active, setActive] = createSignal(0);
  const [debounced, setDebounced] = createSignal("");
  const setRoot = useOutsideClose(open, () => setOpen(false));

  const needle = () => props.value.trim().replace(/^@/, "");
  const excluded = () => new Set(props.excludeUids ?? []);

  createEffect(
    on(needle, (q) => {
      const timer = setTimeout(() => setDebounced(q.length >= GLOBAL_MIN ? q : ""), DEBOUNCE_MS);
      onCleanup(() => clearTimeout(timer));
    }),
  );

  const local = createMemo<PickedPerson[]>(() =>
    searchDirectory(directory.people(), needle())
      .filter((p) => !excluded().has(p.userUid))
      .map((p) => ({
        uid: p.userUid,
        handle: p.handle,
        email: p.email,
        name: p.name,
        external: false,
        role: p.role,
      })),
  );
  // The global search is a plain effect, not a query: a solid-query with a new
  // key per keystroke suspends the page's Suspense boundary while it has no
  // data, which re-mounts the panel and blurs this very input.
  const [hits, setHits] = createSignal<UserSearchHit[]>([]);
  const [fetching, setFetching] = createSignal(false);
  const remembered = new Map<string, UserSearchHit[]>();
  createEffect(
    on([debounced, open, () => props.companyId ?? ""], ([q, isOpen, companyId]) => {
      if (!isOpen || q.length < GLOBAL_MIN) {
        setFetching(false);
        if (!q) setHits([]);
        return;
      }
      const key = `${companyId}|${q}`;
      const known = remembered.get(key);
      if (known) {
        setHits(known);
        setFetching(false);
        return;
      }
      let live = true;
      onCleanup(() => {
        live = false;
      });
      setHits([]);
      setFetching(true);
      userAPI
        .search(q, { companyId, limit: 8 })
        .then((result) => {
          remembered.set(key, result);
          if (live) setHits(result);
        })
        .catch(() => {
          if (live) setHits([]);
        })
        .finally(() => {
          if (live) setFetching(false);
        });
    }),
  );
  const merged = createMemo<PickedPerson[]>(() => {
    const seen = new Set(local().map((p) => p.uid));
    const rest: PickedPerson[] = [];
    for (const hit of hits()) {
      if (seen.has(hit.uid) || excluded().has(hit.uid)) continue;
      seen.add(hit.uid);
      rest.push({
        uid: hit.uid,
        handle: hit.handle,
        email: hit.email,
        name: hit.name,
        external: hit.external,
      });
    }
    // Insiders first, whichever list found them.
    return [...local(), ...rest].sort((a, b) => Number(a.external) - Number(b.external));
  });
  createEffect(on(merged, () => setActive(0)));

  const searching = () => fetching() && merged().length === 0;
  const showEmpty = () => needle().length >= GLOBAL_MIN && !fetching() && merged().length === 0;
  const expanded = () =>
    open() && needle().length > 0 && (merged().length > 0 || searching() || showEmpty());

  const pick = (person: PickedPerson) => {
    props.onInput(person.handle ? `@${person.handle}` : person.email);
    props.onPick(person);
    setOpen(false);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!expanded()) {
      if (event.key === "ArrowDown") setOpen(true);
      return;
    }
    const count = merged().length;
    if (event.key === "ArrowDown" && count) {
      event.preventDefault();
      setActive((active() + 1) % count);
    } else if (event.key === "ArrowUp" && count) {
      event.preventDefault();
      setActive((active() - 1 + count) % count);
    } else if (event.key === "Enter" && count) {
      event.preventDefault();
      pick(merged()[active()]!);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  };
  const primary = (p: PickedPerson) => p.name || (p.handle ? `@${p.handle}` : p.email);
  const secondary = (p: PickedPerson) =>
    [p.handle ? `@${p.handle}` : "", p.email].filter(Boolean).join(" · ");

  return (
    <div class="combobox" ref={setRoot}>
      <Input
        id={props.id}
        role="combobox"
        aria-label={props.label}
        aria-autocomplete="list"
        aria-expanded={expanded()}
        aria-controls={listId}
        aria-activedescendant={
          expanded() && merged()[active()] ? `${listId}-${active()}` : undefined
        }
        autocomplete="off"
        spellcheck={false}
        value={props.value}
        placeholder={props.placeholder}
        disabled={props.disabled}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        onInput={(event) => {
          props.onInput(event.currentTarget.value);
          props.onPick(null);
          setOpen(true);
        }}
      />
      <Show when={expanded()}>
        <div
          class="menu combobox-menu"
          role="listbox"
          id={listId}
          aria-label={`${props.label} suggestions`}
        >
          <Show when={local().length > 0 && props.companyName}>
            <div class="menu-label">{props.companyName}</div>
          </Show>
          <For each={merged()}>
            {(person, index) => (
              <button
                type="button"
                role="option"
                id={`${listId}-${index()}`}
                class="menu-item"
                aria-selected={index() === active()}
                data-uid={person.uid}
                data-external={person.external}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActive(index())}
                onClick={() => pick(person)}
              >
                <Avatar name={primary(person)} tone={person.external ? "paper" : "ink"} />
                <span class="who">
                  <strong>{primary(person)}</strong>
                  <small>{secondary(person)}</small>
                </span>
                <Show
                  when={person.external}
                  fallback={
                    <Show when={person.role} fallback={<Chip tone="paper">Member</Chip>}>
                      <RoleChip role={person.role ?? ""} />
                    </Show>
                  }
                >
                  <Chip tone="amber" title={`Outside ${props.companyName || "your organization"}`}>
                    External
                  </Chip>
                </Show>
              </button>
            )}
          </For>
          <Show when={searching()}>
            <div class="combobox-empty muted small">Searching every Ditto account…</div>
          </Show>
          <Show when={showEmpty()}>
            <div class="combobox-empty muted small">
              No one matches “{needle()}”. An exact email address still works.
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
}

/** How the panels describe an outside pick. */
export function externalWarning(person: PickedPerson | null, companyName?: string, verb = "gets") {
  if (!person?.external) return null;
  const who = person.name || (person.handle ? `@${person.handle}` : person.email);
  return `${who} is outside ${companyName || "your organization"} and ${verb} exactly what this allows. Double-check before continuing.`;
}
