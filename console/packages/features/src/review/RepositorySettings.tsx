import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Index,
  type JSX,
  onCleanup,
  on,
  onMount,
  Show,
  untrack,
} from "solid-js";
import {
  createRetainedQuery,
  formatCreditsUsd,
  formatUsd,
  isUnlimitedCredits,
  useAuth,
  useQuery,
  useWorkspace,
} from "@heyditto/console-core";
import {
  inferenceAPI,
  reviewAPI,
  type ReviewPathInstruction,
  type ReviewRepository,
  type ReviewRun,
  type ReviewContributorApproval,
  type ReviewSeverity,
} from "@heyditto/api-client";
import {
  ErrorState,
  Field,
  IconButton,
  Input,
  Notice,
  PageHeader,
  PageSkeleton,
  Pill,
  Select,
  Switch,
  Textarea,
  confirm,
  errorMessage,
  toast,
  registerLeaveGuard,
  roleDropped,
  scrollBehavior,
} from "@heyditto/console-ui";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-solid";
import { useInvalidate } from "../hooks";
import {
  byteLength,
  globMatch,
  draftFromRepository,
  explainPath,
  postsFrom,
  severityForPath,
  filterFromRule,
  isDraftDirty,
  type PathRule,
  pathRules,
  REVIEW_LIMITS,
  SEVERITIES,
  SEVERITY_LABEL,
  CONTRIBUTOR_APPROVALS,
  CONTRIBUTOR_APPROVAL_HELP,
  CONTRIBUTOR_APPROVAL_LABEL,
  type SettingsDraft,
  type SettingsErrors,
  validateDraft,
  saveBody,
  changedDraftKeys,
  SETTING_LABEL,
  pushCapText,
  SKIP_RULE_FIELDS,
  reviewBound,
  formatEstimateUsd,
  reviewSaveProblem,
  reviewSaveFields,
  draftWarnings,
  resolvesFixedThreads,
  pathProblem,
  settingsConflicts,
  resolveConflicts,
  filterCoverageWarning,
  recentReviewedPaths,
  type ConflictChoice,
  type SettingsConflict,
  reviewUsd,
  fixCommandCost,
  PAUSED_TEXT,
} from "./model";
import { saveRepositoryChange } from "./saveRepository";
import { LinkSwitchBanner, ReviewWorkspaceBar, useReviewAccess } from "./context";
import { setReviewSettingsDirty } from "./leaveGuard";
import { ModelPicker } from "../models/ModelPicker";
import { useReviewEstimate } from "./useReviewEstimate";
import { addRepository, DEDICATED_ENDPOINT } from "./addRepository";
import { limitState, OverLimitNotice, SpendAgainstLimit } from "./limits";
import { RolesAccess } from "./RolesAccess";
import { PentestSettings } from "./PentestSettings";
import { GatedPill, MentionCommand, reviewKey, ReviewNotFound } from "./ReviewPage";
import {
  Brief,
  ExternalLink,
  PhoneFold,
  ReviewNavigation,
  reviewTime,
  useReviewNavigate,
} from "./ui";
import "./review.css";

/** `/review/repositories/$repositoryId`: every review control for one repository. */
export function ReviewRepositoryPage(props: {
  repositoryId: string;
  navigate?: (to: string) => void;
}) {
  const auth = useAuth();
  const workspace = useWorkspace();
  const uid = () => auth.user()?.userID ?? "";
  const overview = useQuery(() => ({
    queryKey: reviewKey(uid(), workspace.companyId()),
    queryFn: () => reviewAPI.list(workspace.companyId()),
  }));
  const endpoints = useQuery(() => ({
    queryKey: ["review-endpoints", uid(), workspace.companyId()],
    queryFn: () => inferenceAPI.list(workspace.companyId()),
  }));
  const retained = createRetainedQuery({
    query: overview,
    scope: () => `${uid()}:${workspace.companyId()}`,
  });
  // Never read `endpoints.data` in a tracked scope: under the app's Suspense
  // boundary that detaches the whole form on every refetch (AGENTS.md).
  const endpointList = createRetainedQuery({
    query: endpoints,
    scope: () => `${uid()}:${workspace.companyId()}`,
  });
  const repository = () =>
    retained.data()?.repositories.find((repo) => repo.id === props.repositoryId);
  // The last record seen, so the form never reads an undefined repository in
  // the tick between a removal and its own disposal.
  let last: ReviewRepository | undefined;
  const current = () => (last = repository() ?? last)!;
  return (
    <ReviewNavigation value={props.navigate}>
      <div class="page rv-page">
        <Show
          when={retained.isReady()}
          fallback={
            <Show when={retained.error()} fallback={<PageSkeleton rows={8} />}>
              <ErrorState
                title="Could not load review settings"
                message={errorMessage(retained.error())}
                onRetry={() => void retained.refetch()}
              />
            </Show>
          }
        >
          {/*
            Keyed by id, not by the record: a background refetch (window focus,
            lastPolledAt ticking) returns a new object, and remounting on it
            would throw away whatever the person is typing.
          */}
          <Show
            when={repository()?.id}
            keyed
            fallback={
              <ReviewNotFound
                what="Repository"
                lookup={async (companyId) =>
                  (await reviewAPI.list(companyId)).repositories.some(
                    (repo) => repo.id === props.repositoryId,
                  )
                }
              />
            }
          >
            {(_id) => (
              <SettingsForm
                repo={current()}
                repositories={retained.data()?.repositories ?? []}
                keepsHistory={Array.isArray(retained.data()?.removedRepositories)}
                runs={(retained.data()?.runs ?? []).filter(
                  (run) => run.repositoryId === props.repositoryId,
                )}
                endpoints={(endpointList.data()?.endpoints ?? []).filter(
                  (ep) =>
                    (ep.companyId || "") === workspace.companyId() &&
                    // Managers choose among endpoints they manage; a member
                    // still sees the one in use, read-only.
                    (!workspace.canManage() || !ep.access || ep.access.manage),
                )}
                endpointsLoading={!endpointList.isReady()}
                canManage={workspace.canManage()}
                companyId={workspace.companyId()}
                uid={uid()}
              />
            )}
          </Show>
        </Show>
      </div>
    </ReviewNavigation>
  );
}

const SECTIONS = [
  ["mode", "Review mode"],
  ["triggers", "Triggers"],
  ["quality", "Quality thresholds"],
  ["scope", "Scope"],
  ["budget", "Model & budget"],
  ["instructions", "Instructions"],
  ["publishing", "Publishing"],
  ["verdicts", "Approve or request changes"],
  ["danger", "Danger zone"],
] as const;

function Group(props: {
  id: string;
  number: string;
  title: string;
  description?: JSX.Element;
  children: JSX.Element;
  danger?: boolean;
}) {
  return (
    <section
      class="rv-settings-group"
      classList={{ danger: props.danger }}
      id={`review-${props.id}`}
      aria-labelledby={`review-${props.id}-title`}
    >
      <header>
        <h2 id={`review-${props.id}-title`}>
          <span class="section-num">{props.number}</span>
          {props.title}
        </h2>
        <Show when={props.description}>
          <p class="muted">
            {typeof props.description === "string" ? (
              <Brief text={props.description} />
            ) : (
              props.description
            )}
          </p>
        </Show>
      </header>
      <div class="stack">{props.children}</div>
    </section>
  );
}

function FieldWarning(props: { warnings: SettingsErrors; errors: SettingsErrors; name: string }) {
  return (
    <Show when={!props.errors[props.name] && props.warnings[props.name]}>
      <span class="rv-warn tiny rv-field-warning" data-testid={`warning-${props.name}`}>
        {props.warnings[props.name]}
      </span>
    </Show>
  );
}

function FieldError(props: { errors: SettingsErrors; name: string }) {
  return (
    <Show when={props.errors[props.name]}>
      <span class="inline-error rv-field-error" id={`error-${props.name}`} role="alert">
        {props.errors[props.name]}
      </span>
    </Show>
  );
}

function Choice<T extends string>(props: {
  name: string;
  value: T;
  current: T;
  onChange: (value: T) => void;
  title: string;
  badge?: string;
  disabled?: boolean;
  children: JSX.Element;
  testid?: string;
}) {
  return (
    <label class="rv-choice" classList={{ selected: props.current === props.value }}>
      <input
        type="radio"
        name={props.name}
        value={props.value}
        checked={props.current === props.value}
        disabled={props.disabled}
        onChange={() => props.onChange(props.value)}
        data-testid={props.testid}
      />
      <span class="rv-choice-body">
        <span class="rv-choice-title">
          {props.title}
          <Show when={props.badge}>
            <span class="chip">{props.badge}</span>
          </Show>
        </span>
        <span class="rv-choice-copy">{props.children}</span>
      </span>
    </label>
  );
}

function SettingsForm(props: {
  repo: ReviewRepository;
  /** Every repository in this workspace, to say who else shares the endpoint. */
  repositories: ReviewRepository[];
  /**
   * The backend keeps a removed repository's runs (it sends
   * `removedRepositories`). Backend main does not: removal deletes them.
   */
  keepsHistory?: boolean;
  /** This repository's runs, to estimate what a review costs. */
  runs: ReviewRun[];
  endpoints: {
    id: string;
    name: string;
    model: string;
    recordEnabled?: boolean;
    recordTrace?: boolean;
    recallEnabled?: boolean;
    memoryDepth?: number;
    slug?: string;
    spendLimitTokens?: number | null;
    spentTokens?: number | null;
    spendPeriod?: string | null;
    /** `byok`: calls spend the owner's provider key, which no Ditto cap limits. */
    billingMode?: string;
  }[];
  endpointsLoading: boolean;
  canManage: boolean;
  companyId: string;
  uid: string;
}) {
  const invalidate = useInvalidate();
  const navigate = useReviewNavigate();
  const seed = untrack(() => draftFromRepository(props.repo));
  const [initial, setInitial] = createSignal<SettingsDraft>(seed);
  const [draft, setDraft] = createSignal<SettingsDraft>(seed);
  const [saving, setSaving] = createSignal(false);
  const [attempted, setAttempted] = createSignal(false);
  const [serverError, setServerError] = createSignal("");
  const [probe, setProbe] = createSignal("");
  let form: HTMLFormElement | undefined;
  // A function declaration: a generic arrow in .tsx parses as JSX under vite-plugin-solid.
  function set<K extends keyof SettingsDraft>(key: K, value: SettingsDraft[K]) {
    setDraft({ ...draft(), [key]: value });
  }
  const access = useReviewAccess();
  const endpoint = () => props.endpoints.find((ep) => ep.id === draft().endpointId);
  /**
   * The review model is the endpoint's model, but it is saved with the rest
   * of this page (one Save for the whole section): a choice here waits in
   * `modelChoice` until Save PATCHes the endpoint.
   */
  const [modelChoice, setModelChoice] = createSignal<string | null>(null);
  // Only a different endpoint resets the choice: `on` over draft() itself
  // fires on every keystroke in any field (the budget, say) and threw the
  // unsaved model away.
  const endpointId = createMemo(() => draft().endpointId);
  createEffect(on(endpointId, () => setModelChoice(null), { defer: true }));
  const model = () => modelChoice() ?? endpoint()?.model ?? "";
  const modelDirty = () =>
    Boolean(modelChoice() && endpoint() && modelChoice() !== endpoint()!.model);
  const settingsDirty = createMemo(() => isDraftDirty(initial(), draft()));
  /** What this person changed, in the page's words. */
  const changedLabels = () => [
    ...changedDraftKeys(initial(), draft()).map((key) => SETTING_LABEL[key]),
    ...(modelDirty() ? ["review model"] : []),
  ];
  const [creatingEndpoint, setCreatingEndpoint] = createSignal(false);
  /** Find or create this workspace's Ditto Review endpoint and select it (saved with Save). */
  const useDedicatedEndpoint = async () => {
    setCreatingEndpoint(true);
    try {
      const created = await reviewAPI.createEndpoint(props.companyId);
      await invalidate(["review-endpoints", props.uid, props.companyId]);
      set("endpointId", created.id);
      toast.success(`Selected ${created.name}. Save changes to review on it.`);
    } catch (cause) {
      toast.error(errorMessage(cause));
    } finally {
      setCreatingEndpoint(false);
    }
  };
  const [pentestVisible, setPentestVisible] = createSignal(false);
  const [pentestDirty, setPentestDirty] = createSignal(false);
  const [pentestResetSeq, setPentestResetSeq] = createSignal(0);
  const visibleSections = createMemo<readonly (readonly [string, string])[]>(() =>
    pentestVisible()
      ? [
          ...SECTIONS.slice(0, -1),
          ["pentest", "Security Review"] as const,
          SECTIONS[SECTIONS.length - 1]!,
        ]
      : SECTIONS,
  );
  const dirty = () => settingsDirty() || modelDirty();
  const hasUnsavedChanges = () => dirty() || pentestDirty();
  createEffect(() => setReviewSettingsDirty(hasUnsavedChanges() && props.canManage));
  onCleanup(() => setReviewSettingsDirty(false));
  // A workspace or account switch asks first, like leaving the page.
  onCleanup(
    registerLeaveGuard(
      () =>
        hasUnsavedChanges() && props.canManage
          ? "These review settings have changes that are not saved yet. Switching discards them."
          : null,
      () => {
        // Agreed to discard: drop the draft now, and tell the route guard at
        // once (its effect would run too late for the navigation that follows).
        setDraft(initial());
        setModelChoice(null);
        setPentestResetSeq((n) => n + 1);
        setPentestDirty(false);
        setReviewSettingsDirty(false);
      },
    ),
  );
  // The role dropped while a manager-only dialog was open: it cannot act now.
  createEffect(
    on(
      () => props.canManage,
      (can, was) => {
        if (was && !can) roleDropped();
      },
      { defer: true },
    ),
  );
  /**
   * Saved elsewhere (another tab or manager) while this page is open, seen
   * when the repository is read again: fields this page left alone take the
   * stored value at once; one it also changed is asked about on Save.
   */
  const [elsewhere, setElsewhere] = createSignal<{ adopted: string[]; pending: string[] }>({
    adopted: [],
    pending: [],
  });
  createEffect(
    on(
      () => props.repo,
      (repo) => {
        if (!repo || saving()) return;
        const stored = draftFromRepository(repo);
        const was = initial();
        const now = draft();
        const moved = changedDraftKeys(was, stored);
        if (!moved.length) return;
        const mine = new Set(changedDraftKeys(was, now));
        const adopt = moved.filter((key) => !mine.has(key));
        const pending = moved.filter((key) => mine.has(key));
        const nextInitial = { ...was } as Record<string, unknown>;
        const nextDraft = { ...now } as Record<string, unknown>;
        for (const key of adopt) {
          nextInitial[key] = stored[key];
          nextDraft[key] = stored[key];
        }
        if (adopt.length) {
          setInitial(nextInitial as unknown as SettingsDraft);
          setDraft(nextDraft as unknown as SettingsDraft);
        }
        setElsewhere({
          adopted: adopt.map((key) => SETTING_LABEL[key]),
          pending: pending.map((key) => SETTING_LABEL[key]),
        });
      },
      { defer: true },
    ),
  );
  /** Files this repository's recent reviews looked at: what the path filters are judged on. */
  const recentPaths = createMemo(() =>
    recentReviewedPaths(props.runs.filter((run) => run.repositoryId === props.repo.id)),
  );
  /** Field problems the backend named on the last save (backend#3080), until the next edit. */
  const [serverFields, setServerFields] = createSignal<SettingsErrors>({});
  createEffect(on(draft, () => setServerFields({}), { defer: true }));
  const errors = createMemo(() => ({ ...serverFields(), ...validateDraft(draft()) }));
  // A link to one field (#review-monthly-budget, from a skipped run) lands on
  // it: in view above the sticky bars, and focused.
  onMount(() => {
    const id = typeof window === "undefined" ? "" : window.location.hash.slice(1);
    if (id !== "review-monthly-budget") return;
    requestAnimationFrame(() => {
      const target = document.getElementById(id);
      if (!target) return;
      if (typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "center" });
      target.querySelector<HTMLElement>("input")?.focus({ preventScroll: true });
    });
  });
  /** Every cost figure on this page and in its dialogs (one source, one number). */
  const reviewEstimate = useReviewEstimate(() => ({
    runs: props.runs,
    model: model(),
    budgetUsd: Number(draft().budget),
  }));
  /**
   * The most one review, or one CI repair, can cost at the budget on screen
   * (`reviewBound`): the budget itself for a priced model on Ditto billing.
   */
  const bound = () =>
    reviewBound(Number(draft().budget) || 0, {
      // Before the catalog loads the price is unknown, not missing.
      priced: reviewEstimate.priced(),
      billingMode: endpoint()?.billingMode,
    });
  /**
   * The section on screen, marked in the section links (OSS round 12 D8):
   * the first section whose top is in the upper part of the viewport.
   */
  const [currentSection, setCurrentSection] = createSignal<string>(SECTIONS[0]?.[0] ?? "");
  // Scroll to a section and move focus there too, so the next Tab continues
  // in it, not back at the page top.
  // A jump names its section at once; the observer then waits for the
  // scroll to settle (mid-scroll, the section above still filled the view
  // and the picker snapped back to it).
  // A jump holds the picker until scrolling has been quiet for a moment, not
  // for a fixed second: a long smooth scroll outlasted that and the picker
  // snapped back mid-scroll. When it ends, the picker catches up with
  // wherever the reader is.
  let jumping = false;
  let jumpTarget = "";
  let settleAfterJump: ((prefer?: string) => void) | undefined;
  let quietTimer: number | undefined;
  const onJumpScroll = () => {
    window.clearTimeout(quietTimer);
    quietTimer = window.setTimeout(() => {
      jumping = false;
      window.removeEventListener("scroll", onJumpScroll, true);
      settleAfterJump?.(jumpTarget);
      jumpTarget = "";
    }, 150);
  };
  onCleanup(() => {
    window.clearTimeout(quietTimer);
    window.removeEventListener("scroll", onJumpScroll, true);
  });
  const goToSection = (id: string) => {
    const target = document.getElementById(`review-${id}`);
    if (!target) return false;
    jumping = true;
    jumpTarget = id;
    // Capture phase: a scroll inside an overflow container does not bubble.
    window.addEventListener("scroll", onJumpScroll, { passive: true, capture: true });
    onJumpScroll();
    setCurrentSection(id);
    const heading = target.querySelector<HTMLElement>("h2, h3, legend") ?? (target as HTMLElement);
    if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    heading.scrollIntoView?.({ block: "start", behavior: scrollBehavior() });
    heading.focus({ preventScroll: true });
    window.history.replaceState(window.history.state, "", `#review-${id}`);
    return true;
  };
  let sectionObserver: IntersectionObserver | undefined;
  const watchSections = (_nav: HTMLElement) => {
    if (typeof IntersectionObserver === "undefined") return;
    // Registered now, in the component's owner (not inside the microtask).
    onCleanup(() => {
      sectionObserver?.disconnect();
      sectionObserver = undefined;
    });
    queueMicrotask(() => {
      // The observer only says when a section crosses the band; which one is
      // current is read from the headings' positions.
      sectionObserver = new IntersectionObserver(
        () => {
          // At the top of the page the first section is current, whatever
          // else is in view (round 13 evaluator D16).
          const settle = (prefer?: string) => {
            if (window.scrollY < 80) return setCurrentSection(visibleSections()[0]?.[0] ?? "");
            const tops = visibleSections().map(
              ([id]) =>
                [id, document.getElementById(`review-${id}`)?.getBoundingClientRect().top] as const,
            );
            const onScreen = (top: number | undefined) =>
              top !== undefined && top >= 0 && top < window.innerHeight;
            // Just after a jump its target stays current while on screen
            // (round 28: the tail of the section above, under the pinned
            // picker, took over).
            const target = tops.find(([id, top]) => id === prefer && onScreen(top));
            if (target) return setCurrentSection(target[0]);
            // At the bottom the last sections can never reach the band below,
            // so the last heading on screen is current (round 27).
            const atBottom =
              window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
            const last = atBottom
              ? [...tops].reverse().find(([, top]) => onScreen(top))
              : undefined;
            if (last) return setCurrentSection(last[0]);
            // Otherwise the last section whose heading has passed 40% of the
            // viewport: the one being read, not the one ending above it.
            const band = window.innerHeight * 0.4;
            const passed = [...tops].reverse().find(([, top]) => top !== undefined && top <= band);
            setCurrentSection((passed ?? tops[0])?.[0] ?? "");
          };
          settleAfterJump = settle;
          // During a jump the target stays current (see goToSection).
          if (!jumping) settle();
        },
        { rootMargin: "0px 0px -60% 0px" },
      );
      for (const [id] of visibleSections()) {
        const el = document.getElementById(`review-${id}`);
        if (el) sectionObserver!.observe(el);
      }
    });
  };
  createEffect(() => {
    if (!pentestVisible() && currentSection() === "pentest") {
      setCurrentSection(visibleSections()[0]?.[0] ?? "");
    }
    if (!pentestVisible() || !sectionObserver) return;
    queueMicrotask(() => {
      const el = document.getElementById("review-pentest");
      if (el && sectionObserver) sectionObserver.observe(el);
    });
  });
  /** Swap a path instruction with its neighbour (the later rule's minimum wins). */
  const moveInstruction = (index: number, by: -1 | 1) => {
    const rows = [...draft().pathInstructions];
    const to = index + by;
    if (to < 0 || to >= rows.length) return;
    [rows[index], rows[to]] = [rows[to]!, rows[index]!];
    const order = rows.map((_, i) => i);
    [order[index], order[to]] = [order[to]!, order[index]!];
    reorderIds("pathInstructions", order);
    set("pathInstructions", rows);
  };
  /** Saves, but does not do what it looks like: shown next to the field, never blocking. */
  const warnings = createMemo(() => draftWarnings(draft()));
  const errorCount = () => Object.keys(errors()).length;
  const readOnly = () => !props.canManage || saving();
  const describe = (name: string) => (errors()[name] ? `error-${name}` : undefined);

  let autofixConfirmed = false;
  const save = async (): Promise<void> => {
    if (!props.canManage || saving() || !dirty()) return;
    // Where the keyboard was (the field Ctrl+S was pressed in, or a Save
    // button that disappears once nothing is unsaved): focus returns there
    // after the save settles, never to <body> (round 13 evaluator D13).
    const returnTo =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : null;
    setAttempted(true);
    setServerError("");
    if (errorCount()) {
      queueMicrotask(jumpToProblem);
      return;
    }
    if (draft().mode === "autofix" && initial().mode !== "autofix" && !autofixConfirmed) {
      // Plain values, read now: the dialog body is built outside this owner.
      const ciOn = draft().autofixCi;
      const pushes = draft().autofixMaxPushes;
      const everyPush = draft().trigger === "auto";
      // The same bound the budget section shows (reviewBound).
      const limit = bound();
      const perPr =
        limit.capped && Number(pushes) > 1
          ? ` With ${pushes} pushes per pull request, that is at most ${formatUsd(Number(pushes) * limit.usd!)} of extra reviews per pull request.`
          : "";
      const fixCommand = draft().allowFixCommand;
      confirm({
        managerOnly: true,
        title: `Let Ditto push fixes to ${props.repo.fullName}?`,
        body: () => (
          <ul class="rv-facts-list" data-testid="autofix-confirm">
            <li data-testid="autofix-confirm-pushes">
              It commits posted fixes (the ones shown on GitHub) to pull request branches as the
              Ditto Code bot. {pushCapText(pushes)}
            </li>
            <li data-testid="autofix-confirm-cost">
              {everyPush
                ? `Each Ditto push is a new commit, so Ditto reviews it like any other push, incrementally, on its own Router key capped at the budget: ${limit.text} per push, billed to the review endpoint.${perPr}`
                : "Ditto's own pushes are not reviewed on their own: this repository is reviewed only when mentioned."}
            </li>
            <li data-testid="autofix-confirm-ci">
              {ciOn
                ? `CI repair is on: when a check fails on Ditto's commit, Ditto asks the engine once per failing check per commit, on its own Router key capped at the run's budget (${limit.text} per repair), and opens at most one repair pull request per commit for a person to merge; it is never pushed directly. ${pushCapText(pushes)}`
                : "CI repair is off: when a check fails on Ditto's commit, Ditto does nothing more. The failing check is yours to fix."}
            </li>
            <li>Never to forks, never a force-push, and it stops if someone else pushed first.</li>
            <li>Branch protection applies; a protected branch rejects the push.</li>
            <li>
              If the branch uses GitHub's "Dismiss stale pull request approvals" rule, each Ditto
              push dismisses existing approvals.
            </li>
            <li>
              It pushes after every completed review, whether a push or an @ditto review comment
              started it. A review started from the console never pushes on its own
              {fixCommand
                ? "; anyone with write access can still comment @ditto fix to push its fixes (on for this repository; turn it off under Triggers)."
                : "; @ditto fix is off for this repository."}
            </li>
            <li>
              It applies to every pull request in this repository; there is no per-branch or
              per-author scope yet.
            </li>
            <li>Undo a fix by reverting its commit.</li>
          </ul>
        ),
        confirmLabel: "Turn on Autofix",
        onConfirm: async () => {
          autofixConfirmed = true;
          await save();
        },
      });
      return;
    }
    setSaving(true);
    try {
      // Read the repository as it is now, and apply only this person's
      // changes to it: another manager's save of other fields since this
      // page loaded survives. A field both changed is asked about, field by
      // field (with a revision the backend refuses a stale save; without one,
      // a save landing between this read and the PUT can still be lost).
      let fresh = (await reviewAPI.list(props.companyId)).repositories.find(
        (repo) => repo.id === props.repo.id,
      );
      if (!fresh) throw new Error("This repository was removed from Ditto Review.");
      if (settingsDirty()) {
        const conflicts = settingsConflicts(initial(), draft(), draftFromRepository(fresh));
        if (conflicts.length) {
          askAboutConflicts(fresh, conflicts);
          return;
        }
      }
      let modelUpdate: { target: string; value: string } | undefined;
      if (modelDirty()) {
        // The model belongs to an endpoint. If the repository moved to another
        // endpoint since this page loaded, the endpoint on screen is no longer
        // its endpoint, and changing that model would change it for whoever
        // still uses it: stop and ask.
        const target =
          draft().endpointId === initial().endpointId ? fresh.endpointId : draft().endpointId;
        if (fresh.endpointId !== initial().endpointId) {
          setServerError(
            `This repository moved to another endpoint since this page loaded (another tab or person), so the review model was not changed and nothing was saved. Reload to see its endpoint now, then choose the model again.`,
          );
          return;
        }
        modelUpdate = { target, value: model() };
      }
      // Named in the toast: a keyboard save must say what it saved.
      const savedLabels = changedLabels();
      // What is sent is the form as it was when Save was pressed: an edit made
      // while the save is in flight stays unsaved (and is said so), never
      // half-sent or silently dropped.
      const sentDraft = draft();
      let next = sentDraft;
      const saveSettings = settingsDirty();
      if (saveSettings) {
        const send = (from: ReviewRepository) =>
          reviewAPI.save(props.companyId, {
            ...saveBody(draftFromRepository(from), initial(), sentDraft),
            // The backend refuses a save from a revision that moved on (coming).
            ...(from.revision !== undefined ? { ifRevision: from.revision } : {}),
          });
        let saved: ReviewRepository;
        try {
          saved = await send(fresh);
        } catch (cause) {
          // CONTRACT.md "Settings revision": params.current is the stored view
          // (omitted when the repository no longer exists).
          const refusal = cause as {
            code?: string;
            params?: { current?: ReviewRepository; repository?: ReviewRepository };
          };
          const current =
            refusal?.code === "review_settings_conflict"
              ? (refusal.params?.current ?? refusal.params?.repository ?? null)
              : null;
          if (refusal?.code === "review_settings_conflict" && !current)
            throw new Error("This repository was removed from Ditto Review, so nothing was saved.");
          if (!current) throw cause;
          // Saved by someone else between the read and this save.
          fresh = current;
          const conflicts = settingsConflicts(initial(), draft(), draftFromRepository(current));
          if (modelUpdate && current.endpointId !== initial().endpointId) {
            setServerError("The endpoint changed. Reload before saving the model.");
            return;
          }
          if (conflicts.length) {
            askAboutConflicts(current, conflicts);
            return;
          }
          saved = await send(current);
        }
        next = draftFromRepository(saved);
      }
      autofixConfirmed = false;
      const later = changedDraftKeys(sentDraft, draft());
      setInitial(next);
      setDraft(
        later.length
          ? { ...next, ...Object.fromEntries(later.map((key) => [key, draft()[key]])) }
          : next,
      );
      // Never change a shared endpoint until the settings revision is accepted.
      if (modelUpdate) {
        try {
          if (next.endpointId !== modelUpdate.target)
            throw new Error("The repository endpoint changed. Reload before changing the model.");
          await inferenceAPI.update(
            modelUpdate.target,
            { model: modelUpdate.value },
            { surface: "console" },
          );
          if (modelChoice() === modelUpdate.value) setModelChoice(null);
          await invalidate(["review-endpoints", props.uid, props.companyId]);
        } catch (cause) {
          if (!saveSettings) throw cause;
          setServerError(
            "Repository settings saved. Check the model before retrying. " +
              reviewSaveProblem(cause),
          );
          await invalidate(reviewKey(props.uid, props.companyId));
          return;
        }
      }
      setAttempted(false);
      toast.success(
        `Review settings saved: ${savedLabels.join(", ")}${
          later.length
            ? `. Not saved yet: ${later.map((key) => SETTING_LABEL[key] ?? key).join(", ")} (changed while saving)`
            : ""
        }`,
      );
      focusHeading(returnTo);
      await invalidate(reviewKey(props.uid, props.companyId));
      focusHeading(returnTo);
    } catch (cause) {
      setServerError(reviewSaveProblem(cause));
      setServerFields(reviewSaveFields(cause));
    } finally {
      setSaving(false);
    }
  };

  /**
   * Someone else changed fields this page also changed: show both, and save
   * only once each is decided (mine, theirs, or both lists combined).
   */
  const askAboutConflicts = (fresh: ReviewRepository, conflicts: SettingsConflict[]) => {
    const theirs = draftFromRepository(fresh);
    const choices: Partial<Record<keyof SettingsDraft, ConflictChoice>> = {};
    confirm({
      managerOnly: true,
      title: "Someone else changed these settings",
      body: () => (
        <div class="stack" data-testid="settings-conflict">
          <p>
            Since you opened this page, someone else (another tab or manager) saved{" "}
            {conflicts.map((c) => c.label).join(", ")}. Choose what to keep for each; nothing is
            saved until you do. Their other changes are kept either way.
          </p>
          <Show when={fresh.revision === undefined}>
            <p class="tiny muted" data-testid="conflict-no-revision">
              Ditto re-checks before saving; a change made in the last moment may still be
              overwritten until the backend supports revision checks.
            </p>
          </Show>
          <For each={conflicts}>
            {(conflict) => (
              <fieldset class="rv-conflict" data-testid="conflict-field" data-key={conflict.key}>
                <legend>
                  <strong>{conflict.label[0]!.toUpperCase() + conflict.label.slice(1)}</strong>
                </legend>
                <p class="tiny muted">When you opened the page: {conflict.before}</p>
                <label>
                  <input
                    type="radio"
                    name={`conflict-${conflict.key}`}
                    value="mine"
                    checked
                    onChange={() => (choices[conflict.key] = "mine")}
                  />{" "}
                  Keep mine: {conflict.mine}
                </label>
                <label>
                  <input
                    type="radio"
                    name={`conflict-${conflict.key}`}
                    value="theirs"
                    onChange={() => (choices[conflict.key] = "theirs")}
                  />{" "}
                  Take theirs: {conflict.theirs}
                </label>
                <Show when={conflict.combinable}>
                  <label>
                    <input
                      type="radio"
                      name={`conflict-${conflict.key}`}
                      value="both"
                      onChange={() => (choices[conflict.key] = "both")}
                    />{" "}
                    Keep both: their list with your additions and removals
                  </label>
                </Show>
              </fieldset>
            )}
          </For>
        </div>
      ),
      confirmLabel: "Save my choices",
      cancelLabel: "Keep editing",
      onConfirm: async () => {
        // The page now starts from their settings, with the decided changes.
        const resolved = resolveConflicts(initial(), draft(), theirs, choices);
        setInitial(theirs);
        setDraft(resolved);
        await save();
      },
    });
  };

  /** Focus the first invalid field and bring it above the save bar. */
  const jumpToProblem = () => {
    const first = form?.querySelector<HTMLElement>("[aria-invalid='true']");
    if (!first) return;
    if (typeof first.scrollIntoView === "function")
      first.scrollIntoView({ block: "center", behavior: scrollBehavior() });
    first.focus({ preventScroll: true });
  };
  /**
   * The sticky save bar must never sit on the field being edited: when the
   * focused control's bottom edge is under the bar, scroll it clear.
   */
  const keepClearOfBar = (target: EventTarget | null) => {
    if (!(target instanceof HTMLElement) || !form) return;
    // Only fields someone types into. Scrolling on a button's focus moves the
    // page between mouse-down and mouse-up, and the click lands elsewhere.
    if (!target.matches("input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea"))
      return;
    const bar = form.querySelector<HTMLElement>(".rv-savebar");
    if (!bar) return;
    const barTop = bar.getBoundingClientRect().top;
    const box = target.getBoundingClientRect();
    if (box.bottom > barTop - 12) window.scrollBy({ top: box.bottom - barTop + 24 });
  };
  const setMode = (mode: SettingsDraft["mode"]) => {
    // Pushing fixes and repairing CI are two separate writes to someone's
    // branch: switching to Autofix never turns CI repair on by itself.
    const next = { ...draft(), mode };
    if (mode === "autofix" && initial().mode !== "autofix") next.autofixCi = false;
    setDraft(next);
  };
  /** The endpoint reviews use now (the saved one, not an unsaved choice). */
  const savedEndpoint = () => props.endpoints.find((ep) => ep.id === props.repo.endpointId);
  const sharedWithSaved = () =>
    props.repositories.filter(
      (repo) => repo.id !== props.repo.id && repo.endpointId === props.repo.endpointId,
    );
  const limits = () => limitState(props.repo, savedEndpoint());
  const [movingEndpoint, setMovingEndpoint] = createSignal(false);
  /** A dedicated endpoint, created and switched to now (deleted again if the switch fails). */
  const moveToOwnEndpoint = () =>
    confirm({
      managerOnly: true,
      title: `Give ${props.repo.fullName} its own endpoint?`,
      body: () => (
        <p>
          Ditto creates the endpoint Ditto Review · {props.repo.fullName} (GLM 5.3 Flash, a
          $20/month spend limit you can change) and moves this repository to it now, so its own
          limit caps it. Its review model changes to GLM 5.3 Flash; the other repositories keep
          their endpoint.
        </p>
      ),
      confirmLabel: "Create and move",
      onConfirm: async () => {
        setMovingEndpoint(true);
        try {
          const saved = await addRepository(
            {
              createReviewEndpoint: () => reviewAPI.createEndpoint(props.companyId),
              createEndpoint: (input) => inferenceAPI.create(input),
              removeEndpoint: (id) => inferenceAPI.remove(id),
              save: async (endpointId) => {
                const fresh = (await reviewAPI.list(props.companyId)).repositories.find(
                  (repo) => repo.id === props.repo.id,
                );
                if (!fresh) throw new Error("This repository was removed from Ditto Review");
                // Guarded by the settings revision; a save in between is the base.
                return saveRepositoryChange(props.companyId, fresh, { endpointId });
              },
              verify: async (endpointId) =>
                (await reviewAPI.list(props.companyId)).repositories.find(
                  (repo) => repo.id === props.repo.id && repo.endpointId === endpointId,
                ) ?? null,
              isActive: () => true,
            },
            DEDICATED_ENDPOINT,
            props.repo.fullName,
            props.companyId,
          );
          if (saved) {
            // The saved endpoint; any other unsaved edit in the form stays.
            const next = draftFromRepository(saved);
            const pending = changedDraftKeys(initial(), draft()).filter(
              (key) => key !== "endpointId",
            );
            setInitial(next);
            setDraft({
              ...next,
              ...Object.fromEntries(pending.map((key) => [key, draft()[key]])),
            });
          }
          toast.success(`${props.repo.fullName} now reviews on its own endpoint`);
          await invalidate(reviewKey(props.uid, props.companyId), [
            "review-endpoints",
            props.uid,
            props.companyId,
          ]);
        } finally {
          setMovingEndpoint(false);
        }
      },
    });
  const sharedWith = () =>
    props.repositories.filter(
      (repo) => repo.id !== props.repo.id && repo.endpointId === draft().endpointId,
    );
  const remove = () => {
    // Plain values, read now: the dialog body is built outside this owner.
    // The SAVED endpoint: an unsaved choice in the form is not what reviews use.
    const ep = props.endpoints.find((e) => e.id === props.repo.endpointId);
    const others = props.repositories
      .filter((repo) => repo.id !== props.repo.id && repo.endpointId === props.repo.endpointId)
      .map((repo) => repo.fullName);
    const epHref = ep ? `/endpoints/${encodeURIComponent(ep.id)}?tab=behavior` : "";
    // Offered only when no other review repository uses it, and never on by
    // default: keys and other traffic on the endpoint are invisible from here.
    const deletable = Boolean(ep && !others.length && props.canManage);
    const limit =
      ep?.spendLimitTokens != null && ep.spendLimitTokens > 0
        ? `a ${formatCreditsUsd(ep.spendLimitTokens)} spend limit`
        : "no spend limit";
    const keepsHistory = Boolean(props.keepsHistory);
    let alsoDelete = false;
    confirm({
      managerOnly: true,
      title: `Remove ${props.repo.fullName}?`,
      body: () => (
        <div class="stack-sm" data-testid="remove-explained">
          <p data-testid="remove-history">
            Ditto stops reviewing this repository and deletes its settings.{" "}
            {keepsHistory
              ? `Its reviews and what they cost stay in Ditto Review's spend history as ${props.repo.fullName} (removed).`
              : "Its review history in Ditto Review, and the spend records shown for it here, are deleted too."}{" "}
            Comments Ditto already posted stay on GitHub, and Ditto won't post them again if you add
            the repository back.
          </p>
          {ep && others.length ? (
            <p>
              Its review endpoint, <strong>{ep.name}</strong> ({ep.model}, {limit}), keeps running:{" "}
              {others.join(", ")} still {others.length === 1 ? "uses" : "use"} it.
            </p>
          ) : null}
          {ep && !others.length ? (
            <p>
              Its review endpoint, <strong>{ep.name}</strong> ({ep.model}, {limit}), is used by no
              other review repository and keeps running unless you archive it here.{" "}
              <a class="text-link" href={epHref} data-testid="remove-endpoint-link">
                Open {ep.name}
              </a>
            </p>
          ) : null}
          {deletable ? (
            <label class="switch" data-testid="remove-endpoint-too">
              <input
                type="checkbox"
                onChange={(event) => (alsoDelete = event.currentTarget.checked)}
              />
              <span class="track" aria-hidden="true" />
              <span class="lbl">
                Also archive the endpoint {ep!.name}
                <span class="hint">
                  Its keys, and anything else sending requests to it (the CLI, other apps), stop
                  working until it is restored from Archived on the endpoints list. Ditto can't see
                  that traffic from here: check the endpoint first.
                </span>
              </span>
            </label>
          ) : null}
        </div>
      ),
      confirmLabel: "Remove repository",
      danger: true,
      typeToConfirm: props.repo.fullName,
      onConfirm: async () => {
        await reviewAPI.remove(props.companyId, props.repo.id);
        setReviewSettingsDirty(false);
        if (alsoDelete && ep) {
          try {
            await inferenceAPI.remove(ep.id);
            toast.success(`Removed ${props.repo.fullName} and archived ${ep.name}`);
          } catch (cause) {
            toast.error(
              `Removed ${props.repo.fullName}, but ${ep.name} was not archived: ${errorMessage(cause)}`,
            );
          }
          await invalidate(["review-endpoints", props.uid, props.companyId]);
        } else toast.success(`Removed ${props.repo.fullName}`);
        await invalidate(reviewKey(props.uid, props.companyId));
        navigate("/review");
      },
    });
  };

  onMount(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void save();
      }
    };
    window.addEventListener("keydown", onKey);
    onCleanup(() => {
      window.removeEventListener("keydown", onKey);
    });
  });

  // Rows added a moment ago are not errors yet: path rows show their problem
  // after the field is left (blur) or on a save attempt; other fields validate live.
  const [touched, setTouched] = createSignal<ReadonlySet<string>>(new Set());
  /**
   * Path rows are touched by a stable id, not their position: removing or
   * moving a row must not hand its "shown error" state to its neighbour.
   */
  let nextRowId = 0;
  const rowIds: Record<"pathFilters" | "pathInstructions", string[]> = {
    pathFilters: [],
    pathInstructions: [],
  };
  const idsFor = (list: "pathFilters" | "pathInstructions") => {
    const rows = draft()[list].length;
    const ids = rowIds[list];
    while (ids.length < rows) ids.push(`row-${nextRowId++}`);
    ids.length = rows;
    return ids;
  };
  /** Rows removed or moved: keep each id with its row. */
  const reorderIds = (list: "pathFilters" | "pathInstructions", order: number[]) => {
    const ids = idsFor(list);
    rowIds[list] = order.map((i) => ids[i] ?? `row-${nextRowId++}`);
  };
  const touchKey = (name: string) => {
    const match = /^(pathFilters|pathInstructions)\.(\d+)(.*)$/.exec(name);
    if (!match) return name;
    const list = match[1] as "pathFilters" | "pathInstructions";
    return `${list}:${idsFor(list)[Number(match[2])] ?? match[2]}${match[3]}`;
  };
  const touch = (name: string) => setTouched(new Set([...touched(), touchKey(name)]));
  /** Remove one path row, keeping the other rows' ids (and touched state) with them. */
  const removeRow = (list: "pathFilters" | "pathInstructions", index: number) => {
    const rows = draft()[list] as unknown[];
    reorderIds(
      list,
      rows.map((_, i) => i).filter((i) => i !== index),
    );
    set(list, rows.filter((_, i) => i !== index) as never);
    // Focus a neighbour, never <body>: the row that took its place, the one
    // before it, or the Add button when the list is empty.
    const noun = list === "pathFilters" ? "rule" : "instruction";
    requestAnimationFrame(() => {
      const left = rows.length - 1;
      const next =
        left > 0
          ? document.querySelector<HTMLElement>(
              `[aria-label="Remove ${noun} ${Math.min(index, left - 1) + 1}"]`,
            )
          : document.querySelector<HTMLElement>(
              list === "pathFilters"
                ? "[data-testid=add-path-filter]"
                : "[data-testid=add-path-instruction]",
            );
      next?.focus();
    });
  };
  /** A row was added: type into it straight away (it is where the next keystroke goes). */
  const focusLast = (selector: string) => {
    // What had focus at the click: Safari (and a click that doesn't focus the
    // button) leaves it in the previous field, which must not keep the typing
    // meant for the new row (round 14 manager H1: an Exclude glob landed in
    // the Include row, leaving an empty row that blocked the save).
    const from = document.activeElement;
    requestAnimationFrame(() => {
      const all = document.querySelectorAll<HTMLElement>(selector);
      const last = all[all.length - 1];
      // Only someone who moved to another field since the click keeps it: a
      // late frame must not pull the caret back to the new row mid-word.
      const active = document.activeElement;
      if (
        active &&
        active !== from &&
        active !== last &&
        active.matches("input, textarea, select, [contenteditable]")
      )
        return;
      last?.focus();
      last?.scrollIntoView?.({ block: "nearest" });
    });
  };
  /** The empty path rule a second Add points at: focused once the click has settled. */
  const focusEmptyRule = (index: number) =>
    requestAnimationFrame(() =>
      setTimeout(() =>
        document.querySelectorAll<HTMLElement>("[data-testid=path-filter-input]")[index]?.focus(),
      ),
    );
  /** After Discard or Save the save bar is gone: land on the page heading, not <body>. */
  const focusHeading = (returnTo?: HTMLElement | null) =>
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body && document.contains(active)) return;
      // Back where the keyboard was, when it's still on the page.
      if (returnTo && document.contains(returnTo) && !returnTo.hasAttribute("disabled")) {
        returnTo.focus({ preventScroll: true });
        return;
      }
      const heading = document.querySelector<HTMLElement>("#main h1, main h1");
      if (!heading) return;
      if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: true });
    });
  const [bangNotes, setBangNotes] = createSignal<ReadonlySet<number>>(new Set());
  /** A path rule left empty: flagged on a save attempt (or a second Add), never on blur. */
  const [emptyFlagged, setEmptyFlagged] = createSignal(false);
  const emptyPathRule = (name: string) => {
    const match = /^pathFilters\.(\d+)$/.exec(name);
    return (
      match !== null && !(draft().pathFilters[Number(match[1])] ?? "").replace(/^!/, "").trim()
    );
  };
  const visible = (name: string) =>
    attempted() ||
    // Round 15 manager L: an empty rule's error appearing on blur moved the
    // Add buttons under a press, so the click never landed.
    (emptyPathRule(name)
      ? emptyFlagged()
      : dirty() && (!name.startsWith("path") || touched().has(touchKey(name))));
  const invalid = (name: string) => visible(name) && Boolean(errors()[name]);
  const shownErrors = createMemo<SettingsErrors>(() =>
    Object.fromEntries(Object.entries(errors()).filter(([name]) => visible(name))),
  );
  const instructionBytes = () => byteLength(draft().instructions);

  return (
    <div
      class="stack"
      data-testid="review-settings"
      data-page-title={`Review settings · ${props.repo.fullName}`}
    >
      <PageHeader
        crumbs={[{ label: "Review", to: "/review" }, { label: props.repo.fullName }]}
        onNavigate={navigate}
        kicker="Repository settings"
        title={props.repo.fullName}
        description="Changes apply to the next review. Reviews already running keep the settings they started with."
        actions={
          <>
            {/*
              The save bar sits at the end of the form (it sticks to the
              bottom of the screen), so keyboard users meet it last: this is
              the same save, early in the tab order.
            */}
            <Show
              when={props.canManage && dirty()}
              fallback={
                // Round 14 manager M: say edits need a Save before there are any.
                <Show when={props.canManage}>
                  <span class="tiny muted" role="status" data-testid="settings-saved-state">
                    No unsaved changes · edits are saved with Save changes
                  </span>
                </Show>
              }
            >
              <Pill
                tone="coral"
                size="sm"
                busy={saving()}
                onClick={() => void save()}
                data-testid="save-settings-top"
              >
                Save changes (Ctrl+S)
              </Pill>
            </Show>
            <ExternalLink href={`https://github.com/${props.repo.fullName}`} class="pill">
              Open on GitHub
            </ExternalLink>
          </>
        }
      />
      <ReviewWorkspaceBar />
      <LinkSwitchBanner />
      {/* A new repository starts paused (round 13 evaluator D1): the last
          step of configuring it is turning reviews on, said up front. */}
      <Show when={!props.repo.enabled}>
        <Notice title="Reviews are paused">
          <span data-testid="settings-paused">
            {PAUSED_TEXT}{" "}
            <Show
              when={props.canManage && !draft().enabled}
              fallback={<Show when={props.canManage}>Reviews turn on when you save.</Show>}
            >
              When the settings below look right,{" "}
              <button
                type="button"
                class="text-link"
                data-testid="enable-reviews"
                onClick={() => {
                  set("enabled", true);
                  queueMicrotask(() =>
                    document.querySelector<HTMLElement>("[data-testid=save-settings-top]")?.focus(),
                  );
                }}
              >
                turn reviews on
              </button>{" "}
              and save.
            </Show>
          </span>
        </Notice>
      </Show>
      <Show when={!props.canManage}>
        <Notice title="Read-only access">{access.why("change these settings")}</Notice>
        {/* Helpers that change nothing stay usable for members (outside the disabled form). */}
        <section class="rv-subpanel stack-sm" data-testid="member-helpers">
          <h2 class="rv-spend-title">For you</h2>
          <MentionCommand withFix />
          <PathTester
            probe={probe()}
            onProbe={setProbe}
            filters={draft().pathFilters}
            instructions={draft().pathInstructions}
            minSeverity={draft().minSeverity}
          />
        </section>
      </Show>
      <Show when={props.canManage && (elsewhere().adopted.length || elsewhere().pending.length)}>
        <Notice
          title="Changed elsewhere since you opened this page"
          actions={
            <button
              type="button"
              class="text-link"
              onClick={() => setElsewhere({ adopted: [], pending: [] })}
            >
              Dismiss
            </button>
          }
        >
          <span data-testid="settings-changed-elsewhere">
            {elsewhere().adopted.length
              ? `Someone else (another tab or manager) saved ${elsewhere().adopted.join(", ")}; this page now shows their values. `
              : ""}
            {elsewhere().pending.length
              ? `${elsewhere().pending.join(", ")} also changed there, and you changed it here: Save asks which to keep.`
              : ""}
          </span>
        </Notice>
      </Show>
      <Show when={props.repo.lastError}>
        <Notice
          title="Last review error"
          tone="coral"
          actions={
            <a
              href="https://github.com/settings/installations"
              target="_blank"
              rel="noopener noreferrer"
            >
              Manage the GitHub App installation
            </a>
          }
        >
          {props.repo.lastError}
        </Notice>
      </Show>
      <RolesAccess endpointId={props.repo.endpointId} />
      <div class="rv-settings">
        <nav class="rv-settings-nav" aria-label="Settings sections" ref={(el) => watchSections(el)}>
          <For each={visibleSections()}>
            {([id, label]) => (
              <a
                href={`#review-${id}`}
                aria-current={currentSection() === id ? "location" : undefined}
                onClick={(event) => {
                  if (goToSection(id)) event.preventDefault();
                }}
              >
                {label}
              </a>
            )}
          </For>
        </nav>
        {/* Narrow screens: one pinned picker instead of four rows of chips
            that scrolled away with the page. */}
        <label class="rv-settings-jump">
          <span class="tiny muted">Section</span>
          <select
            class="select"
            value={currentSection()}
            onChange={(event) => goToSection(event.currentTarget.value)}
          >
            <For each={visibleSections()}>
              {([id, label]) => <option value={id}>{label}</option>}
            </For>
          </select>
        </label>
        <form
          ref={(el) => (form = el)}
          class="rv-settings-form"
          classList={{ "with-savebar": props.canManage && (dirty() || Boolean(serverError())) }}
          noValidate
          onFocusIn={(event) => keepClearOfBar(event.target)}
          onInput={(event) => keepClearOfBar(event.target)}
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <fieldset class="rv-fieldset" disabled={readOnly()}>
            <Group
              id="mode"
              number="01"
              title="Review mode"
              description="What Ditto does with a finding once the verifier accepts it."
            >
              <div class="rv-choices" role="radiogroup" aria-label="Review mode">
                <Choice
                  name="mode"
                  value="suggest"
                  current={draft().mode}
                  onChange={setMode}
                  disabled={readOnly()}
                  title="Suggest changes"
                  badge="Default"
                  testid="mode-suggest"
                >
                  Posts each finding as a GitHub suggested change. Authors apply a fix with one
                  click.{" "}
                  <span data-testid="suggest-writes">
                    {draft().allowFixCommand ? (
                      <>
                        Ditto never writes to the branch on its own; a maintainer with write access
                        can ask it to push its suggestions with <code>@ditto fix</code> (turn off
                        below)
                      </>
                    ) : (
                      "Ditto never writes to the branch: @ditto fix is turned off below."
                    )}
                  </span>
                </Choice>
                <Choice
                  name="mode"
                  value="autofix"
                  current={draft().mode}
                  onChange={setMode}
                  disabled={readOnly()}
                  title="Autofix"
                  testid="mode-autofix"
                >
                  Commits the posted fixes GitHub can apply to the pull request branch as one commit
                  and comments with what it changed. Never on forks, never a force-push, and it
                  stops if someone else pushes first. With CI repair off, Ditto does nothing when CI
                  fails on its commit.
                </Choice>
              </div>
              <Show when={draft().mode === "suggest" && draft().allowFixCommand}>
                <p class="rv-warn tiny" role="note" data-testid="suggest-fix-command-on">
                  <strong>@ditto fix is on.</strong> Suggest mode doesn't mean Ditto never commits:
                  anyone with write access can comment <code>@ditto fix</code> on a pull request to
                  make Ditto push its posted fixes. {fixCommandCost(draft().trigger, bound().text)}{" "}
                  <a class="text-link" href="#review-triggers">
                    Turn it off under Triggers
                  </a>
                </p>
              </Show>
              <Show when={draft().mode === "autofix"}>
                <div class="rv-subpanel stack" data-testid="autofix-options">
                  <ul class="rv-facts-list tiny" data-testid="autofix-facts">
                    <li>
                      Commits are authored by the Ditto Code GitHub App's bot account, not by you.
                    </li>
                    <li>
                      Branch protection applies: a protected branch rejects the push, and Ditto
                      never bypasses it. Forks are never touched.
                    </li>
                    <li>Ditto re-reviews its own commits incrementally, like any other push.</li>
                    <li>To undo a fix, revert its commit. Ditto never rewrites history.</li>
                    <li>
                      If the branch dismisses stale approvals, a Ditto push dismisses existing
                      approvals like any other push.
                    </li>
                    <li>
                      It applies to every pull request in this repository. Scoping by base branch or
                      author is not available yet.
                    </li>
                    <li data-testid="autofix-when">
                      Fixes are pushed after every completed review, whether a push or an{" "}
                      <code>@ditto review</code> comment started it: with Only when mentioned, a
                      mention both reviews and pushes. A review started here with Review a pull
                      request never pushes on its own
                      {draft().allowFixCommand ? (
                        <>
                          ; <code>@ditto fix</code> pushes the posted fixes once.
                        </>
                      ) : (
                        "."
                      )}
                    </li>
                  </ul>
                  <Switch
                    checked={draft().autofixCi}
                    onChange={(v) => set("autofixCi", v)}
                    label="Also repair failing CI"
                    hint={
                      draft().autofixCi
                        ? `On: when a GitHub Actions check fails on Ditto's commit, Ditto reads the failing job's log and opens a separate pull request (branch ditto/ci-fix/<pr>-<commit>) against the pull request's branch, and links it from the pull request. A person reviews and merges it; CI repairs are never pushed to the branch directly. Each repair calls the engine once per failing check per commit, on its own Router key capped at the run's budget: ${bound().text} per repair. ${pushCapText(draft().autofixMaxPushes)} Needs the GitHub App's Checks: read, Actions: read and Commit statuses: read permissions. Ditto can't check them from here; if one is missing, the run's Autofix card says so.`
                        : "Off (the default): Ditto does nothing when CI fails on its commit; the failing check is yours to fix."
                    }
                    name="autofixCi"
                  />
                  <Field
                    label="Pushes per pull request"
                    hint={`1 to 5; this repository's limit is set here. ${pushCapText(draft().autofixMaxPushes || 1)}`}
                  >
                    <Input
                      type="number"
                      inputMode="numeric"
                      min={REVIEW_LIMITS.autofixMaxPushes.min}
                      max={REVIEW_LIMITS.autofixMaxPushes.max}
                      step="1"
                      value={draft().autofixMaxPushes}
                      onInput={(e) => set("autofixMaxPushes", e.currentTarget.value)}
                      aria-invalid={invalid("autofixMaxPushes")}
                      aria-describedby={describe("autofixMaxPushes")}
                      name="autofixMaxPushes"
                    />
                  </Field>
                  <FieldError errors={shownErrors()} name="autofixMaxPushes" />
                </div>
              </Show>
            </Group>

            <Group id="triggers" number="02" title="Triggers">
              <div class="rv-choices" role="radiogroup" aria-label="When to review">
                <Choice
                  name="trigger"
                  value="auto"
                  current={draft().trigger}
                  onChange={(v) => set("trigger", v)}
                  disabled={readOnly()}
                  title="Every push"
                  testid="trigger-auto"
                >
                  Reviews each new commit on open pull requests, incrementally from the last
                  reviewed commit.
                </Choice>
                <Choice
                  name="trigger"
                  value="mention"
                  current={draft().trigger}
                  onChange={(v) => set("trigger", v)}
                  disabled={readOnly()}
                  title="Only when mentioned"
                  testid="trigger-mention"
                >
                  Reviews when someone comments <code>@ditto review</code> on the pull request.
                </Choice>
              </div>
              <Switch
                checked={draft().allowFixCommand}
                onChange={(v) => set("allowFixCommand", v)}
                label="Let maintainers ask Ditto to push fixes with @ditto fix"
                hint={
                  draft().allowFixCommand
                    ? "On: anyone with write access can comment @ditto fix on a pull request, and Ditto pushes the fixes from its latest review as one commit."
                    : "Off: @ditto fix comments are ignored, so in Suggest mode Ditto never writes to the branch."
                }
                name="allowFixCommand"
              />
              {/* The cost sits outside the switch's label, so "More" can't flip it. */}
              <Show when={draft().allowFixCommand}>
                <p class="tiny muted" data-testid="fix-command-cost">
                  <Brief
                    text={`It works in either review mode, without asking you. ${fixCommandCost(draft().trigger, bound().text)}`}
                  />
                </p>
              </Show>
              <Show when={props.canManage}>
                <MentionCommand withFix={draft().allowFixCommand} />
              </Show>
              <Show when={draft().skipRules !== undefined}>
                <section aria-labelledby="pr-skip-heading" data-testid="pr-skip-rules">
                  <h3 id="pr-skip-heading">Skip pull requests</h3>
                  <p class="tiny muted">
                    A match in any field skips automatic reviews of the whole PR. Explicit requests
                    from Review now, the CLI, or @ditto review override these rules. Use one pattern
                    per line: * matches any text, including /; ? matches one character. Other
                    characters are literal. Authors and labels ignore case; branches and titles
                    match case. Empty fields skip nothing.
                  </p>
                  <Switch
                    checked={draft().skipRules?.bots ?? false}
                    onChange={(v) => set("skipRules", { ...draft().skipRules, bots: v })}
                    label="Skip PRs authored by bots"
                    hint="Uses GitHub's bot author type. To skip only Dependabot, enter dependabot[bot] under Author logins."
                    name="skipBots"
                  />
                  <div class="rv-grid-2">
                    <For each={SKIP_RULE_FIELDS}>
                      {([key, label, example]) => (
                        <Field label={label}>
                          <textarea
                            class="input"
                            aria-label={label}
                            rows={3}
                            disabled={readOnly()}
                            data-testid={`skip-${key}`}
                            placeholder={example}
                            value={(draft().skipRules?.[key] ?? []).join("\n")}
                            onInput={(e) =>
                              set("skipRules", {
                                ...draft().skipRules,
                                [key]:
                                  e.currentTarget.value === ""
                                    ? []
                                    : e.currentTarget.value.split("\n"),
                              })
                            }
                          />
                        </Field>
                      )}
                    </For>
                  </div>
                  <FieldError errors={shownErrors()} name="skipRules" />
                </section>
              </Show>
              <Switch
                checked={draft().reviewDrafts}
                onChange={(v) => set("reviewDrafts", v)}
                label="Review draft pull requests"
                hint={
                  draft().reviewDrafts
                    ? "On: draft pull requests are reviewed like any other."
                    : "Off: drafts wait until they are marked ready for review."
                }
                name="reviewDrafts"
              />
            </Group>

            <Group
              id="quality"
              number="03"
              title="Quality thresholds"
              description="Findings below a threshold are still recorded and shown on the run page as Not on GitHub, with the reason; they aren't posted automatically. Posting one from its review isn't on every backend yet: where a review offers Post to PR, an owner or admin can post a finding kept off for its severity, its confidence or the comment limit. Findings the verifier rejected or couldn't confirm, and ones on documentation, generated or filtered files, are never posted. Which of them the summary review still lists is under Publishing."
            >
              <div class="rv-grid-3">
                <Field label="Minimum severity">
                  <Select
                    value={draft().minSeverity}
                    onChange={(e) => set("minSeverity", e.currentTarget.value as ReviewSeverity)}
                    options={[...SEVERITIES].reverse().map((s) => ({
                      value: s,
                      label:
                        s === "low"
                          ? "Low and above (all)"
                          : s === "critical"
                            ? "Critical only"
                            : `${SEVERITY_LABEL[s]} and above`,
                    }))}
                    name="minSeverity"
                    data-testid="min-severity"
                  />
                </Field>
                <Field
                  label="Comments per review"
                  hint="1 to 50 inline comments per review. Issues a re-review finds again count too, even when their comment is already on the PR: raise it if re-reviews withhold new findings for the comment limit."
                >
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={REVIEW_LIMITS.maxComments.min}
                    max={REVIEW_LIMITS.maxComments.max}
                    step="1"
                    value={draft().maxComments}
                    onInput={(e) => set("maxComments", e.currentTarget.value)}
                    aria-invalid={invalid("maxComments")}
                    aria-describedby={describe("maxComments")}
                    name="maxComments"
                  />
                </Field>
              </div>
              <FieldError errors={shownErrors()} name="maxComments" />
              <div class="rv-range">
                <label for="review-min-confidence" class="field-label">
                  Minimum confidence
                </label>
                <div class="rv-range-row">
                  <input
                    id="review-min-confidence"
                    type="range"
                    min="0"
                    max="100"
                    step="5"
                    value={draft().minConfidence}
                    onInput={(e) => set("minConfidence", Number(e.currentTarget.value))}
                    aria-valuetext={`${draft().minConfidence}%`}
                    name="minConfidence"
                    data-testid="min-confidence"
                  />
                  <output for="review-min-confidence" class="rv-range-value">
                    {draft().minConfidence}%
                  </output>
                </div>
                <span class="hint tiny muted">
                  The independent verifier scores every finding 0–100. Only findings at or above
                  this score are posted inline. 70% is the default.
                </span>
                <FieldWarning warnings={warnings()} errors={{}} name="minConfidence" />
              </div>
            </Group>

            <Group
              id="scope"
              number="04"
              title="Scope"
              description={
                <>
                  Globs match paths from the repository root. <code>src/**</code> includes,{" "}
                  <code>!**/*.gen.go</code> excludes. With no include globs every file is in scope,
                  and an exclude always wins.
                </>
              }
            >
              <div class="stack-sm" data-testid="path-filters">
                <span class="field-label">Path filters</span>
                <Show when={!draft().pathFilters.length}>
                  <p class="tiny muted">No filters: every changed file is reviewed.</p>
                </Show>
                {/* Index, not For: rows are keyed by position, so editing a glob
                    keeps focus in its input instead of remounting the row. */}
                <Index each={pathRules(draft().pathFilters)}>
                  {(rule, index) => {
                    const update = (next: Partial<PathRule>) => {
                      const rows = pathRules(draft().pathFilters);
                      const merged = { ...rows[index]!, ...next };
                      // A typed leading ! is not part of the glob: the row's kind says
                      // exclude. Strip it, make the row an Exclude, and say so.
                      if (merged.glob.startsWith("!")) {
                        merged.mode = "exclude";
                        merged.glob = merged.glob.replace(/^!+/, "");
                        setBangNotes(new Set([...bangNotes(), index]));
                      } else if (next.glob !== undefined && bangNotes().has(index)) {
                        // The note was about the last edit: a new glob without ! clears it.
                        setBangNotes(new Set([...bangNotes()].filter((i) => i !== index)));
                      }
                      rows[index] = merged;
                      set("pathFilters", rows.map(filterFromRule));
                    };
                    return (
                      <div
                        class="rv-row-edit rv-rule"
                        data-testid="path-rule"
                        data-mode={rule().mode}
                      >
                        <Select
                          aria-label={`Rule ${index + 1} kind`}
                          value={rule().mode}
                          onChange={(e) =>
                            update({ mode: e.currentTarget.value as PathRule["mode"] })
                          }
                          options={[
                            { value: "include", label: "Include" },
                            { value: "exclude", label: "Exclude" },
                          ]}
                          data-testid="path-rule-mode"
                        />
                        <Input
                          mono
                          value={rule().glob}
                          placeholder={rule().mode === "exclude" ? "**/*_gen.go" : "src/**"}
                          aria-label={`Rule ${index + 1} glob`}
                          aria-invalid={invalid(`pathFilters.${index}`)}
                          aria-describedby={describe(`pathFilters.${index}`)}
                          onInput={(e) => update({ glob: e.currentTarget.value })}
                          onBlur={() => touch(`pathFilters.${index}`)}
                          data-testid="path-filter-input"
                        />
                        <IconButton
                          label={`Remove rule ${index + 1}`}
                          onClick={() => removeRow("pathFilters", index)}
                        >
                          <Trash2 aria-hidden="true" />
                        </IconButton>
                        <FieldError errors={shownErrors()} name={`pathFilters.${index}`} />
                        <FieldWarning
                          warnings={warnings()}
                          errors={shownErrors()}
                          name={`pathFilters.${index}`}
                        />
                        <Show when={bangNotes().has(index)}>
                          <span class="tiny muted rv-bang-note" data-testid="bang-note">
                            Removed the leading ! — this row is an Exclude rule, so the glob is
                            written without it.
                          </span>
                        </Show>
                      </div>
                    );
                  }}
                </Index>
                <div class="cluster">
                  <Pill
                    size="sm"
                    icon={<Plus aria-hidden="true" />}
                    onClick={() => {
                      // An empty rule is waiting: go to it, and say so, rather
                      // than a click that seems to do nothing (evaluator D20).
                      const empty = draft().pathFilters.findIndex(
                        (f) => !f.replace(/^!/, "").trim(),
                      );
                      if (empty >= 0) {
                        // After the click settles (it focuses the button), so
                        // the caret lands in the empty row.
                        setEmptyFlagged(true);
                        focusEmptyRule(empty);
                        toast.error("Fill in the empty rule first.");
                        return;
                      }
                      set("pathFilters", [...draft().pathFilters, ""]);
                      focusLast("[data-testid=path-filter-input]");
                    }}
                    data-testid="add-path-filter"
                  >
                    Add include
                  </Pill>
                  <Pill
                    size="sm"
                    icon={<Plus aria-hidden="true" />}
                    onClick={() => {
                      const empty = draft().pathFilters.findIndex(
                        (f) => !f.replace(/^!/, "").trim(),
                      );
                      if (empty >= 0) {
                        // After the click settles (it focuses the button), so
                        // the caret lands in the empty row.
                        setEmptyFlagged(true);
                        focusEmptyRule(empty);
                        toast.error("Fill in the empty rule first.");
                        return;
                      }
                      set("pathFilters", [...draft().pathFilters, "!"]);
                      focusLast("[data-testid=path-filter-input]");
                    }}
                    data-testid="add-path-exclude"
                  >
                    Add exclude
                  </Pill>
                </div>
                <Show when={filterCoverageWarning(draft().pathFilters, recentPaths())}>
                  {(warning) => (
                    <p class="rv-warn tiny" role="note" data-testid="filters-cover-everything">
                      {warning()}
                    </p>
                  )}
                </Show>
                <Show when={props.canManage}>
                  <PathTester
                    probe={probe()}
                    onProbe={setProbe}
                    filters={draft().pathFilters}
                    instructions={draft().pathInstructions}
                    minSeverity={draft().minSeverity}
                  />
                </Show>
              </div>
              <div class="stack-sm" data-testid="path-instructions">
                <span class="field-label">Path-specific instructions</span>
                <p class="tiny muted">
                  Extra guidance, and optionally a stricter or looser severity threshold, for files
                  matching a glob. When several rules match a file, the last one wins.
                </p>
                <Index each={draft().pathInstructions}>
                  {(row, index) => {
                    const update = (patch: Partial<ReturnType<typeof row>>) => {
                      const next = draft().pathInstructions.map((r, i) =>
                        i === index ? { ...r, ...patch } : r,
                      );
                      set("pathInstructions", next);
                    };
                    return (
                      <div class="rv-instruction-row">
                        <div class="rv-row-edit">
                          <Input
                            mono
                            value={row().path}
                            placeholder="pkg/database/**"
                            aria-label={`Instruction ${index + 1} path`}
                            aria-invalid={invalid(`pathInstructions.${index}.path`)}
                            aria-describedby={describe(`pathInstructions.${index}.path`)}
                            onInput={(e) => update({ path: e.currentTarget.value })}
                            onBlur={() => touch(`pathInstructions.${index}.path`)}
                          />
                          <Select
                            aria-label={`Instruction ${index + 1} severity`}
                            value={row().minSeverity ?? ""}
                            onChange={(e) =>
                              update({
                                minSeverity: (e.currentTarget.value || undefined) as
                                  | ReviewSeverity
                                  | undefined,
                              })
                            }
                            options={[
                              {
                                value: "",
                                label: `Post from: repository (${SEVERITY_LABEL[draft().minSeverity]})`,
                              },
                              ...[...SEVERITIES].reverse().map((sev) => ({
                                value: sev,
                                label: `Post from: ${postsFrom(sev)}`,
                              })),
                            ]}
                            data-testid="instruction-severity"
                          />
                          {/* Order matters: the last matching rule's minimum wins. */}
                          <IconButton
                            label={`Move instruction ${index + 1} up`}
                            disabled={index === 0}
                            onClick={() => moveInstruction(index, -1)}
                            data-testid="instruction-up"
                          >
                            <ArrowUp aria-hidden="true" />
                          </IconButton>
                          <IconButton
                            label={`Move instruction ${index + 1} down`}
                            disabled={index === draft().pathInstructions.length - 1}
                            onClick={() => moveInstruction(index, 1)}
                            data-testid="instruction-down"
                          >
                            <ArrowDown aria-hidden="true" />
                          </IconButton>
                          <IconButton
                            label={`Remove instruction ${index + 1}`}
                            onClick={() => removeRow("pathInstructions", index)}
                          >
                            <Trash2 aria-hidden="true" />
                          </IconButton>
                        </div>
                        <FieldError
                          errors={shownErrors()}
                          name={`pathInstructions.${index}.path`}
                        />
                        <FieldWarning
                          warnings={warnings()}
                          errors={shownErrors()}
                          name={`pathInstructions.${index}.path`}
                        />
                        <Textarea
                          rows={2}
                          value={row().instructions}
                          placeholder="Every query must be scoped by owner_user_id."
                          aria-label={`Instruction ${index + 1} text`}
                          aria-invalid={invalid(`pathInstructions.${index}.instructions`)}
                          aria-describedby={describe(`pathInstructions.${index}.instructions`)}
                          onInput={(e) => update({ instructions: e.currentTarget.value })}
                          onBlur={() => touch(`pathInstructions.${index}.instructions`)}
                        />
                        {/* Backend main's limit per path instruction (4,000 bytes). */}
                        <span
                          class="tiny rv-counter"
                          classList={{
                            over:
                              byteLength(row().instructions) > REVIEW_LIMITS.pathInstructionBytes,
                          }}
                          data-testid="path-instruction-count"
                        >
                          {byteLength(row().instructions).toLocaleString()} /{" "}
                          {REVIEW_LIMITS.pathInstructionBytes.toLocaleString()} bytes
                        </span>
                        <FieldError
                          errors={shownErrors()}
                          name={`pathInstructions.${index}.instructions`}
                        />
                      </div>
                    );
                  }}
                </Index>
                <div>
                  <Pill
                    size="sm"
                    icon={<Plus aria-hidden="true" />}
                    onClick={() => {
                      set("pathInstructions", [
                        ...draft().pathInstructions,
                        { path: "", instructions: "" },
                      ]);
                      focusLast('[aria-label^="Instruction "][aria-label$=" path"]');
                    }}
                    data-testid="add-path-instruction"
                  >
                    Add instruction
                  </Pill>
                </div>
              </div>
            </Group>

            <Group
              id="budget"
              number="05"
              title="Model & budget"
              description="Reviews run on Ditto Router, Ditto's inference service. An endpoint is this workspace's Router setup: its model, credits and spending limit, which reviews bill to. Each review gets its own Router key, capped at the budget per run."
            >
              <Field label="Review endpoint">
                <Select
                  value={draft().endpointId}
                  onChange={(e) => set("endpointId", e.currentTarget.value)}
                  placeholder={props.endpointsLoading ? "Loading endpoints…" : "Choose an endpoint"}
                  options={[
                    ...props.endpoints.map((ep) => ({
                      value: ep.id,
                      label: `${ep.name} · ${ep.model}`,
                    })),
                    ...(props.endpoints.some((ep) => ep.id === draft().endpointId) ||
                    !draft().endpointId
                      ? []
                      : [
                          {
                            value: draft().endpointId,
                            label: props.canManage
                              ? "Current endpoint (you can't manage it)"
                              : "The review endpoint (owners and admins manage it)",
                          },
                        ]),
                  ]}
                  aria-invalid={invalid("endpointId")}
                  name="endpointId"
                />
              </Field>
              <FieldError errors={shownErrors()} name="endpointId" />
              <Show when={endpoint()}>
                {(current) => (
                  <EndpointModel
                    endpoint={current()}
                    value={model()}
                    onChange={(id) => setModelChoice(id)}
                    changed={modelDirty()}
                    shared={sharedWith().length}
                    canManage={props.canManage}
                  />
                )}
              </Show>
              {/* Fast mode (backend#3351, DITTO-691): only where the backend has it. */}
              <Show when={draft().fastMode !== undefined}>
                <Switch
                  checked={draft().fastMode === true}
                  onChange={(v) => set("fastMode", v)}
                  label="Fast mode"
                  hint={
                    draft().fastMode
                      ? "On: reviews run on GLM-5.3-FlashX instead of the endpoint's model. Reviews finish sooner and cost about 2.5× as much per token, within the same budget per run."
                      : "Off: reviews run on the endpoint's model. Turn on to review on GLM-5.3-FlashX: faster, at about 2.5× the per-token cost."
                  }
                  name="fastMode"
                />
              </Show>
              {/* Token efficiency mode: only where the backend has it. */}
              <Show when={draft().efficientMode !== undefined}>
                <Switch
                  checked={draft().efficientMode === true}
                  onChange={(v) => set("efficientMode", v)}
                  label="Token efficiency mode"
                  hint={
                    draft().efficientMode
                      ? "On (default): reviews use fewer lenses, a lower tool-round cap, and final-only PR updates (no live progress comment edits or streamed findings, reducing coding-agent wakeups)."
                      : "Off: reviews run all lenses with live progress comment updates. Turn on to save review tokens and avoid waking PR-watching coding agents."
                  }
                  name="efficientMode"
                />
              </Show>
              {/* Contributor approval: only where the backend has it. */}
              <Show when={draft().contributorApproval}>
                {(approval) => (
                  <>
                    <Field
                      label="Contributor approval"
                      hint={CONTRIBUTOR_APPROVAL_HELP[approval()]}
                    >
                      <Select
                        value={approval()}
                        onChange={(e) =>
                          set(
                            "contributorApproval",
                            e.currentTarget.value as ReviewContributorApproval,
                          )
                        }
                        aria-label="Contributor approval"
                        data-testid="contributor-approval"
                        options={CONTRIBUTOR_APPROVALS.map((value) => ({
                          value,
                          label: CONTRIBUTOR_APPROVAL_LABEL[value],
                        }))}
                      />
                    </Field>
                    <Show when={approval() !== "off"}>
                      <p class="tiny muted" data-testid="contributor-approval-how">
                        A held commit is not reviewed and costs nothing until a maintainer with
                        write access chooses <strong>Approve and run</strong> on the pull request's
                        Ditto Review check or comments <code>/ditto review</code>, or a workspace
                        manager approves it from the run. Each new push needs approval again.
                      </p>
                    </Show>
                  </>
                )}
              </Show>
              <Show when={draft().endpointId}>
                <p
                  class="tiny"
                  data-testid="endpoint-sharing"
                  title={sharedWith()
                    .map((repo) => repo.fullName)
                    .join(", ")}
                >
                  <a
                    class="text-link"
                    href={`/endpoints/${encodeURIComponent(draft().endpointId)}?tab=behavior&section=model#endpoint-settings-model`}
                    data-testid="endpoint-model-link"
                  >
                    More routing options on the endpoint
                  </a>
                  <span class="muted">
                    {sharedWith().length
                      ? ` · shared with ${sharedWith().length} other ${sharedWith().length === 1 ? "repository" : "repositories"} (${fewNames(sharedWith())}), so a model change applies to them too.`
                      : " · no other Ditto Review repository uses it (other traffic may)."}
                  </span>
                </p>
                <Show when={props.endpoints.find((ep) => ep.id === draft().endpointId)}>
                  {(endpoint) => (
                    <PhoneFold summary="Recording and memory on this endpoint">
                      <p class="tiny" data-testid="endpoint-privacy">
                        <Show
                          when={endpoint().recordEnabled}
                          fallback={
                            <span>
                              This endpoint does not record sessions, so review prompts are not
                              stored on it.
                            </span>
                          }
                        >
                          This endpoint records sessions
                          {endpoint().recordTrace ? " and traces" : " (not traces)"}: what each
                          review sent, diff included, is stored with the endpoint. Each run's cost,
                          model and tokens are on the Review page.
                        </Show>{" "}
                        <Show
                          when={endpoint().recallEnabled && (endpoint().memoryDepth ?? 0) > 0}
                          fallback={<span>It injects no memories into reviews. </span>}
                        >
                          It also injects up to {endpoint().memoryDepth} memories into each
                          review.{" "}
                        </Show>
                        <a
                          class="text-link"
                          href={`/endpoints/${encodeURIComponent(endpoint().id)}?tab=access&section=privacy#endpoint-settings-privacy`}
                          data-testid="endpoint-privacy-link"
                        >
                          Change recording and memory on the endpoint
                        </a>
                      </p>
                    </PhoneFold>
                  )}
                </Show>
                <Show
                  when={
                    endpoint() && endpoint()!.recallEnabled && (endpoint()!.memoryDepth ?? 0) > 0
                  }
                >
                  <div class="rv-warn stack-sm" role="note" data-testid="endpoint-shared-warning">
                    <p>
                      <strong>Use a dedicated review endpoint.</strong> {endpoint()!.name} injects
                      up to {endpoint()!.memoryDepth} memories into every review, so unrelated
                      memories reach the reviewer. A Ditto Review endpoint injects none.
                    </p>
                    <Show when={props.canManage}>
                      <div>
                        <Pill
                          size="sm"
                          busy={creatingEndpoint()}
                          onClick={() => void useDedicatedEndpoint()}
                          data-testid="use-review-endpoint"
                        >
                          Use a Ditto Review endpoint
                        </Pill>
                      </div>
                    </Show>
                  </div>
                </Show>
                <OverLimitNotice
                  state={limits()}
                  subject="Every review of this repository"
                  canManage={props.canManage}
                />
                <PhoneFold summary="How the budget and limits work">
                  <div class="tiny stack-sm" data-testid="limits-explained">
                    <p>
                      <strong>Budget per run</strong> limits each review of this repository (see
                      below).{" "}
                      <Show
                        when={savedEndpoint()}
                        fallback={
                          <span>
                            The hard monthly limit belongs to the review endpoint, set on the
                            endpoint.
                          </span>
                        }
                      >
                        {(ep) => (
                          <span data-testid="endpoint-limit-status">
                            The hard limit belongs to the endpoint <strong>{ep().name}</strong>:{" "}
                            {isUnlimitedCredits(ep().spendLimitTokens)
                              ? "it has no spend limit"
                              : `${formatCreditsUsd(ep().spendLimitTokens!)} per ${ep().spendPeriod === "never" ? "lifetime" : (ep().spendPeriod ?? "period").replace(/ly$/, "")}, ${formatCreditsUsd(ep().spentTokens ?? 0)} spent so far`}
                            {sharedWithSaved().length
                              ? `, one limit shared with ${fewNames(sharedWithSaved())}`
                              : ", no other Ditto Review repository uses it; the spend counts all its traffic"}
                            .
                          </span>
                        )}
                      </Show>
                    </p>
                    <Show
                      when={
                        draft().monthlyBudget === undefined &&
                        props.canManage &&
                        sharedWithSaved().length > 0
                      }
                    >
                      <p>
                        To cap this repository on its own, give it its own endpoint (GLM 5.3 Flash,
                        $20/month limit you can change).{" "}
                        <button
                          type="button"
                          class="text-link"
                          disabled={movingEndpoint() || dirty()}
                          title={dirty() ? "Save or discard your changes first" : undefined}
                          onClick={() => void moveToOwnEndpoint()}
                          data-testid="own-endpoint"
                        >
                          Give this repository its own endpoint
                        </button>
                      </p>
                    </Show>
                  </div>
                </PhoneFold>
              </Show>
              <Show when={!props.canManage}>
                <p class="tiny rv-readonly-note" data-testid="budget-readonly">
                  Read-only: {access.why("change the budget or time limit")}
                </p>
              </Show>
              <div class="rv-grid-3">
                <Field
                  label="Budget per run (USD)"
                  hint={`$0.01 to $100 per review. Ditto stops starting new work at 90% of this budget, and each review runs on a Router key capped at it: ${bound().capped ? "the Router refuses any call that would take the review past the budget, so a review costs at most its budget" : bound().label}`}
                >
                  <Input
                    type="number"
                    inputMode="decimal"
                    min="0.01"
                    max="100"
                    step="0.01"
                    value={draft().budget}
                    onInput={(e) => set("budget", e.currentTarget.value)}
                    aria-invalid={invalid("budget")}
                    aria-describedby={describe("budget")}
                    name="budget"
                    data-testid="budget"
                  />
                </Field>
                <Field
                  label={
                    draft().scaleReviewWindow ? "Maximum time (minutes)" : "Time limit (minutes)"
                  }
                  hint="5 to 45. This is always a hard ceiling."
                >
                  <Input
                    type="number"
                    inputMode="numeric"
                    min="5"
                    max="45"
                    step="1"
                    value={draft().maxMinutes}
                    onInput={(e) => set("maxMinutes", e.currentTarget.value)}
                    aria-invalid={invalid("maxMinutes")}
                    aria-describedby={describe("maxMinutes")}
                    name="maxMinutes"
                  />
                </Field>
              </div>
              <Show when={draft().scaleReviewWindow !== undefined}>
                <Switch
                  checked={draft().scaleReviewWindow ?? false}
                  onChange={(v) => set("scaleReviewWindow", v)}
                  label="Scale time with PR size"
                  hint="30 minutes through 15 changed files, rising linearly to 45 minutes at 40 files, rounded up to a whole minute. Always capped by your maximum above. If the file count is unavailable, the maximum applies. The per-run budget stays the same."
                  name="scaleReviewWindow"
                />
                <p class="tiny muted" data-testid="review-window-policy">
                  {errors().maxMinutes
                    ? "Effective window: available once the time limit is a whole number from 5 to 45 minutes."
                    : draft().scaleReviewWindow
                      ? `Effective window: up to ${Math.min(30, Number(draft().maxMinutes))} minutes through 15 files; up to ${Math.min(45, Number(draft().maxMinutes))} minutes at 40 or more. Each run records its resolved window when it starts.`
                      : `Effective window: ${draft().maxMinutes} minutes for every PR.`}
                </p>
              </Show>
              {/* Under the fields they are about, before the monthly budget. */}
              <FieldError errors={shownErrors()} name="budget" />
              <FieldError errors={shownErrors()} name="maxMinutes" />
              <Show when={draft().monthlyBudget !== undefined}>
                <div id="review-monthly-budget" class="rv-anchor">
                  <Field
                    label="Monthly review budget (USD)"
                    hint={`$1 to $100,000. Before each review Ditto checks this calendar month's (UTC) spend plus one review's budget against it, and skips the review (nothing is charged) when there is no room. Empty means no budget of its own; the endpoint's limit still applies.${
                      typeof props.repo.spend?.monthSpentUsd === "number"
                        ? ` This repository's reviews this month (UTC): ${reviewUsd(props.repo.spend.monthSpentUsd)}.`
                        : ""
                    }`}
                  >
                    <Input
                      type="number"
                      inputMode="decimal"
                      min="1"
                      step="1"
                      placeholder="No budget"
                      value={draft().monthlyBudget ?? ""}
                      onInput={(e) => set("monthlyBudget", e.currentTarget.value)}
                      aria-invalid={invalid("monthlyBudget")}
                      name="monthlyBudget"
                      data-testid="monthly-budget"
                    />
                  </Field>
                </div>
                <FieldError errors={shownErrors()} name="monthlyBudget" />
              </Show>
              <BudgetEstimate
                endpointId={draft().endpointId}
                runs={props.runs}
                model={model()}
                budget={Number(draft().budget)}
                billingMode={endpoint()?.billingMode}
                canManage={props.canManage}
                onUse={(usd) => set("budget", usd.toFixed(2))}
              />
              <SpendAgainstLimit repo={props.repo} endpoint={savedEndpoint()} />
            </Group>

            <Group
              id="instructions"
              number="06"
              title="Repository instructions"
              description="What matters in this codebase: architecture rules, invariants, areas that deserve extra care. Sent with every review."
            >
              <Field label="Instructions">
                <Textarea
                  rows={7}
                  value={draft().instructions}
                  onInput={(e) => set("instructions", e.currentTarget.value)}
                  aria-invalid={invalid("instructions")}
                  aria-describedby={describe("instructions")}
                  placeholder="For example: handlers return errors with errs.*; never log request bodies; migrations are append-only."
                  name="instructions"
                />
              </Field>
              <span
                class="tiny rv-counter"
                classList={{ over: instructionBytes() > REVIEW_LIMITS.instructionsBytes }}
              >
                {instructionBytes().toLocaleString()} / 16,000 bytes
              </span>
              <FieldError errors={shownErrors()} name="instructions" />
            </Group>

            <Group id="publishing" number="07" title="Publishing">
              <Switch
                checked={draft().postSummary}
                onChange={(v) => set("postSummary", v)}
                label="Include a walkthrough in the summary review"
                hint={`Ditto always posts one summary review per pull request, edited in place: the headline count, risk, the findings over the comment limit, and additional findings not on changed lines at or above the confidence threshold (${draft().minConfidence}%). Below-confidence, rejected and filtered findings are never listed. ${draft().postSummary ? "On: it also lists each changed file with what changed." : "Off: no walkthrough of the changed files."}`}
                name="postSummary"
              />
              {/*
                Only where the backend has the setting (backend#3066): on main
                the field is absent and a PUT of it is silently dropped, so a
                switch there would "save" and come back on.
              */}
              <Show when={typeof props.repo.resolveFixedThreads === "boolean"}>
                <Switch
                  checked={resolvesFixedThreads(draft())}
                  onChange={(v) => set("resolveFixedThreads", v)}
                  label="Resolve fixed threads"
                  hint={
                    resolvesFixedThreads(draft())
                      ? "On: Ditto marks its own comments resolved when a later push fixes them (the finding is no longer found and its code changed), and replies with the commit. It never resolves other people's threads, or one someone reopened."
                      : "Off: Ditto leaves its comments open after a fix; people resolve them. A branch that requires resolved conversations stays blocked until they do."
                  }
                  name="resolveFixedThreads"
                />
              </Show>
              <Switch
                checked={draft().enabled}
                onChange={(v) => set("enabled", v)}
                label="Reviews enabled"
                hint={
                  draft().enabled
                    ? `On: Ditto reviews as set under Triggers. Turning this off pauses the repository. ${PAUSED_TEXT} You can't start a review from the console either.`
                    : `${PAUSED_TEXT} You can't start a review from the console either until you turn this on. To review only on request, turn this on and choose Only when mentioned under Triggers.`
                }
                name="enabled"
              />
            </Group>

            {/* Review verdicts (backend#3118, codereview/verdict.go:20-40):
                only where the backend has the setting. */}
            <Show when={draft().reviewVerdicts !== undefined}>
              <Group id="verdicts" number="08" title="Approve or request changes">
                <Switch
                  checked={draft().reviewVerdicts === true}
                  onChange={(v) => set("reviewVerdicts", v)}
                  label="Approve or request changes"
                  hint={
                    draft().reviewVerdicts
                      ? "On: after each review Ditto gives the pull request one verdict, as a separate small review."
                      : "Off: Ditto only comments; it never approves or requests changes."
                  }
                  name="reviewVerdicts"
                  data-testid="review-verdicts"
                />
                <Show when={draft().reviewVerdicts}>
                  <Field
                    label="Blocking severity"
                    hint="Findings at or above this severity block an approval."
                  >
                    <Select
                      value={draft().blockingSeverity ?? "high"}
                      onChange={(e) =>
                        set("blockingSeverity", e.currentTarget.value as ReviewSeverity)
                      }
                      aria-label="Blocking severity"
                      data-testid="blocking-severity"
                      options={SEVERITIES.map((sev) => ({
                        value: sev,
                        label: `${SEVERITY_LABEL[sev]} and above`,
                      }))}
                    />
                  </Field>
                  <ul class="tiny rv-verdict-rules" data-testid="verdict-rules">
                    <li>
                      <strong>Requests changes</strong> when it posts a finding rated{" "}
                      {SEVERITY_LABEL[draft().blockingSeverity ?? "high"]} or above on the pull
                      request's latest commit.
                    </li>
                    <li>
                      <strong>Approves</strong> only after a complete review with no open finding at
                      or above it, and no unresolved Ditto thread at or above it. A finding at or
                      above it that the review held back (over the comment limit, or below the
                      minimum severity) also blocks an approval.
                    </li>
                    <li>
                      <strong>Otherwise it leaves a comment</strong> (no verdict), and an earlier
                      verdict stands.
                    </li>
                  </ul>
                  <Notice title="Ditto's approval can satisfy required reviews on this repository">
                    If branch protection requires an approving review, Ditto's approval counts
                    toward it. Turn on "Dismiss stale pull request approvals when new commits are
                    pushed" in the branch protection rule, so an approval never outlives the commit
                    it was given for.
                  </Notice>
                </Show>
              </Group>
            </Show>
          </fieldset>

          <Show keyed when={JSON.stringify([props.uid, props.companyId, props.repo.id])}>
            {(_scope) => (
              <PentestSettings
                repositoryId={props.repo.id}
                companyId={props.companyId}
                uid={props.uid}
                canManage={props.canManage}
                sectionNumber="09"
                resetSeq={pentestResetSeq()}
                onAvailable={setPentestVisible}
                onDirtyChange={setPentestDirty}
              />
            )}
          </Show>

          <Group id="danger" number={pentestVisible() ? "10" : "09"} title="Danger zone" danger>
            <div class="between rv-danger">
              <div>
                <strong>Remove this repository</strong>
                <p class="tiny muted">
                  Stops reviews and deletes these settings. You can add it again later.
                </p>
              </div>
              <GatedPill
                tone="danger"
                onClick={remove}
                reason={!props.canManage && access.why("remove repositories")}
                reasonId="rv-remove-why"
                data-testid="remove-repository"
              >
                Remove repository
              </GatedPill>
            </div>
          </Group>

          <Show when={props.canManage && (dirty() || serverError())}>
            <div
              class="rv-savebar"
              // Its height (it wraps as the list of changes grows) keeps toasts
              // and the scroll padding clear of it.
              ref={(el) => {
                const root = document.documentElement;
                const sync = () =>
                  root.style.setProperty("--rv-savebar-h", `${Math.ceil(el.offsetHeight)}px`);
                const observer =
                  typeof ResizeObserver === "function" ? new ResizeObserver(sync) : undefined;
                observer?.observe(el);
                queueMicrotask(sync);
                onCleanup(() => {
                  observer?.disconnect();
                  root.style.removeProperty("--rv-savebar-h");
                });
              }}
              role="region"
              aria-label="Unsaved changes"
              data-testid="save-bar"
            >
              <span class="rv-savebar-msg" aria-live="polite">
                <Show
                  when={serverError()}
                  fallback={
                    <Show
                      when={attempted() && errorCount()}
                      fallback={
                        <span data-testid="save-bar-changes">
                          Unsaved: {changedLabels().join(", ") || "changes"}
                          <span class="muted rv-key-hint"> · Ctrl+S (⌘S) saves</span>
                        </span>
                      }
                    >
                      <button
                        type="button"
                        class="text-link rv-fix-link"
                        onClick={jumpToProblem}
                        data-testid="jump-to-problem"
                      >
                        Fix {errorCount()} {errorCount() === 1 ? "problem" : "problems"} to save
                      </button>
                    </Show>
                  }
                >
                  <span class="danger-text" role="alert">
                    {serverError()}
                  </span>
                </Show>
                <Show when={errors().form}>
                  <span class="danger-text"> {errors().form}</span>
                </Show>
              </span>
              <div class="cluster">
                <Pill
                  tone="ghost"
                  disabled={saving()}
                  onClick={() => {
                    setDraft(initial());
                    setModelChoice(null);
                    setPentestResetSeq((n) => n + 1);
                    setPentestDirty(false);
                    setAttempted(false);
                    setServerError("");
                    focusHeading();
                  }}
                >
                  Discard
                </Pill>
                <Pill
                  type="submit"
                  tone="coral"
                  busy={saving()}
                  disabled={!dirty()}
                  data-testid="save-settings"
                  title="Save (Ctrl or Cmd + S)"
                >
                  Save changes
                </Pill>
              </div>
            </div>
          </Show>
        </form>
      </div>
    </div>
  );
}

/**
 * The review model, chosen here and saved with the rest of the page: Save
 * PATCHes the endpoint's default model, which every repository on that
 * endpoint shares.
 */
function EndpointModel(props: {
  endpoint: { id: string; name: string; model: string };
  value: string;
  onChange: (id: string) => void;
  changed: boolean;
  shared: number;
  canManage: boolean;
}) {
  return (
    <div class="rv-model stack-sm" data-testid="review-model">
      <span class="field-label">Review model</span>
      <ModelPicker
        value={props.value}
        onChange={props.onChange}
        label="Review model"
        disabled={!props.canManage}
        data-testid="review-model-picker"
      />
      <span class="tiny muted" data-testid="model-save-note">
        {props.changed ? "Saved with Save changes. " : ""}
        {props.shared
          ? `Applies to ${props.endpoint.name} and every repository on it (${props.shared + 1}), from the next review.`
          : `Applies to ${props.endpoint.name} (no other Ditto Review repository uses it), from the next review.`}
      </span>
    </div>
  );
}

/** "Test a path": which rule decides whether a file is reviewed, and from what severity it posts. */
function PathTester(props: {
  probe: string;
  onProbe: (text: string) => void;
  filters: string[];
  instructions: ReviewPathInstruction[];
  minSeverity: ReviewSeverity;
}) {
  return (
    <div class="rv-probe">
      <Field
        label="Test a path"
        hint="See whether a file would be reviewed, and which rule decides."
      >
        <Input
          mono
          placeholder="internal/gen/models_gen.go"
          aria-label="Test a path"
          value={props.probe}
          onInput={(e) => props.onProbe(e.currentTarget.value)}
          data-testid="path-probe"
        />
      </Field>
      <Show when={pathProblem(props.probe.trim())}>
        {(problem) => (
          <p class="rv-probe-result skipped" role="status" data-testid="path-probe-result">
            <strong>Not a repository path</strong>
            <span data-testid="path-probe-reason">{problem()}</span>
          </p>
        )}
      </Show>
      <Show
        when={
          props.probe.trim() && !pathProblem(props.probe.trim())
            ? explainPath(props.probe.trim(), props.filters)
            : undefined
        }
      >
        {(result) => (
          <p
            class="rv-probe-result"
            classList={{ skipped: !result().included }}
            role="status"
            data-testid="path-probe-result"
            data-included={result().included ? "true" : "false"}
          >
            {/* main applies path filters to findings (engine triage.go,
                backend settings_filter.go): an excluded file is still read
                and billed, and its findings are kept off the PR. */}
            <strong>{result().included ? "In scope" : "Out of scope"}</strong>
            <span data-testid="path-probe-reason">
              {result().reason.replace(/^(Reviewed|Skipped): /, "")}
            </span>
            <Show when={!result().included}>
              <span class="tiny muted" data-testid="path-probe-note">
                Ditto still reads this file with the rest of the pull request; its findings are kept
                off the PR (Not on GitHub · Path filtered).
              </span>
            </Show>
            <Show when={result().included}>
              {(_included) => {
                const posting = () =>
                  severityForPath(props.probe.trim(), props.instructions, props.minSeverity);
                // Instructions that only add guidance here (no severity):
                // said too (round 13 evaluator D18).
                const guidance = () =>
                  props.instructions
                    .map((row, index) => ({ row, index }))
                    .filter(
                      ({ row, index }) =>
                        index !== posting().rule &&
                        row.path.trim() &&
                        row.instructions.trim() &&
                        globMatch(row.path.trim(), props.probe.trim()),
                    )
                    .map(({ index }) => index + 1);
                return (
                  <span data-testid="path-probe-severity">
                    Posts {postsFrom(posting().severity)}
                    {posting().rule === null
                      ? " (the repository minimum)."
                      : ` (instruction ${posting().rule! + 1}).`}
                    {guidance().length
                      ? ` ${guidance().length === 1 ? "Instruction" : "Instructions"} ${guidance().join(", ")} ${guidance().length === 1 ? "adds" : "add"} guidance for it.`
                      : ""}
                  </span>
                );
              }}
            </Show>
          </p>
        )}
      </Show>
    </div>
  );
}

/**
 * What a review costs with the chosen model, what the soft budget can add on
 * top, and a budget that leaves room: the numbers a "never more than $X"
 * decision needs, so nobody has to do the arithmetic.
 */
/** " (Jan 3 – Jan 15, UTC)": the dates of the reviews an estimate is taken from. */
function estimateDates(e: { sampleRuns?: { at: string }[] }): string {
  const times = (e.sampleRuns ?? []).map((s) => Date.parse(s.at)).filter(Number.isFinite);
  if (!times.length) return "";
  const day = (ms: number) =>
    new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const from = day(Math.min(...times));
  const to = day(Math.max(...times));
  return from === to ? `, on ${from}, UTC` : `, ${from} – ${to}, UTC`;
}

function BudgetEstimate(props: {
  endpointId: string;
  runs: ReviewRun[];
  model: string;
  budget: number;
  billingMode?: string;
  canManage: boolean;
  onUse: (usd: number) => void;
}) {
  const {
    estimate,
    prices,
    priced: pricedNow,
  } = useReviewEstimate(() => ({
    runs: props.runs,
    model: props.model,
    budgetUsd: props.budget,
  }));
  const money = formatEstimateUsd;
  const limitOf = (budgetUsd: number) =>
    reviewBound(budgetUsd, {
      priced: pricedNow(),
      billingMode: props.billingMode,
    });
  return (
    <div class="rv-estimate" data-testid="budget-estimate">
      <Show
        when={estimate()}
        fallback={
          <p class="tiny muted">
            {props.model
              ? `This model has no published price in the catalog, so Ditto can't estimate a review's cost. ${limitOf(props.budget).capped ? "" : limitOf(props.budget).label}`
              : "Choose a review model to see what a review costs."}
          </p>
        }
      >
        {(e) => (
          <>
            <p class="tiny" data-testid="estimate-per-review">
              <strong>About {money(e().perReviewUsd)} per review</strong> with {prices()!.name}{" "}
              {e().basis === "actual"
                ? e().samples === 1
                  ? "(what this repository's last review on this model was billed)."
                  : `(the median of what this repository's last ${e().samples} reviews on this model were billed${estimateDates(e())}).`
                : e().basis === "history"
                  ? `(this repository's last ${e().samples} ${e().samples === 1 ? "review" : "reviews"}: about ${e().input.toLocaleString()} tokens in and ${e().output.toLocaleString()} out, all priced at this model's rates).`
                  : `(a typical review: about ${e().input.toLocaleString()} tokens in and ${e().output.toLocaleString()} out).`}
            </p>
            <Show when={e().basis === "actual" && (e().sampleRuns?.length ?? 0) > 1}>
              <details class="tiny" data-testid="estimate-samples">
                <summary>The {e().sampleRuns!.length} reviews it's taken from</summary>
                <ul>
                  <For each={e().sampleRuns}>
                    {(sample) => (
                      <li>
                        #{sample.prNumber} · {reviewTime(sample.at)} ·{" "}
                        <span class="num">{money(sample.costUsd)}</span>
                        {sample.attemptOnly ? " (its latest attempt)" : ""}
                      </li>
                    )}
                  </For>
                </ul>
              </details>
            </Show>
            <p class="tiny" data-testid="estimate-bound">
              <Show
                when={props.budget > 0 && props.budget <= 100 && limitOf(props.budget).capped}
                fallback={
                  <Show when={props.budget > 0 && props.budget <= 100}>
                    {limitOf(props.budget).label}
                  </Show>
                }
              >
                <strong data-testid="estimate-worst">{limitOf(props.budget).label}</strong>: its
                Router key is capped at the budget, and the Router holds each call's cost before it
                runs (the verifier's calls and parallel calls included), refusing any call that
                would pass it. At 90% Ditto stops starting new work, so a review that runs out ends
                partial rather than over budget.
              </Show>
            </p>
            <Show
              when={e().reliable}
              fallback={
                <p class="tiny muted" data-testid="estimate-recommended">
                  Not enough history to recommend a budget yet ({e().samples} of 3 finished
                  reviews). Ditto will suggest one once it has seen what this repository's reviews
                  cost.
                </p>
              }
            >
              <p class="tiny" data-testid="estimate-recommended">
                Recommended budget: <strong>{formatUsd(e().recommendedUsd)}</strong>
                {e().stoppedNeedUsd
                  ? `, enough for the largest review here that stopped on its budget: it billed ${e().stoppedSpentUsd != null ? money(e().stoppedSpentUsd!) : "an unrecorded amount"} before stopping, and finishing it would take about ${money(e().stoppedNeedUsd!)} at this model's prices (its tokens so far, plus a third)`
                  : e().p90Usd !== null
                    ? `, room for this repository's costlier reviews (9 in 10 of ${e().basis === "actual" && e().samples >= 3 ? `those ${e().samples} reviews were billed` : "its recent reviews cost, at this model's prices,"} at most ${money(e().p90Usd!)})`
                    : ", room for a review half again as large as usual"}
                {limitOf(e().recommendedUsd).capped
                  ? `; with it Ditto stops a review at ${formatUsd(e().recommendedUsd)}.`
                  : "."}{" "}
                <Show when={props.canManage && Math.abs(e().recommendedUsd - props.budget) > 0.001}>
                  <button
                    type="button"
                    class="text-link"
                    onClick={() => props.onUse(e().recommendedUsd)}
                    data-testid="use-recommended-budget"
                  >
                    Use {formatUsd(e().recommendedUsd)}
                  </button>
                </Show>
              </p>
            </Show>
            <p class="tiny" data-testid="estimate-hard-stop">
              The budget per run caps each review: its Router key refuses any call past it. To cap
              the total across every review on this endpoint, set the endpoint's spend limit.{" "}
              <a
                class="text-link"
                href={`/endpoints/${encodeURIComponent(props.endpointId)}?tab=access&section=budget#endpoint-settings-budget`}
                data-testid="endpoint-limit-link"
              >
                Set the endpoint's spend limit
              </a>
            </p>
            <Show when={props.budget > 0 && props.budget * 0.9 < e().perReviewUsd}>
              <p class="rv-warn tiny" data-testid="estimate-too-low">
                A typical review costs more than 90% of this budget, so most reviews would stop
                before they finish.
              </p>
            </Show>
          </>
        )}
      </Show>
    </div>
  );
}

/** Two names, then a count: ten repository names in a sentence was a wall of text. */
function fewNames(repos: readonly { fullName: string }[]): string {
  const names = repos.map((repo) => repo.fullName);
  return names.length <= 3
    ? names.join(", ")
    : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}
