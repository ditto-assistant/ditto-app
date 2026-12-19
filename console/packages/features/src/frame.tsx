import { LayoutGrid } from "lucide-solid";
import { useLocation, useRouter } from "@tanstack/solid-router";
import { createEffect, createMemo, createSignal, type JSX, on, Show } from "solid-js";
import {
  AppearanceProvider,
  getAPIBase,
  getEnvironmentLabel,
  getPreviewAPIBaseURL,
  isConsolePreviewChannel,
  previewAPIBaseOptions,
  useAuth,
  useWorkspace,
  type WorkspaceCompany,
  WorkspaceProvider,
} from "@heyditto/console-core";
import {
  AccountMenu,
  AuthGate,
  ConfirmHost,
  ConsoleShell,
  type ConsoleKind,
  LoginScreen,
  type NavItem,
  PreviewEnvironmentSwitcher,
  toast,
  Toaster,
  WorkspaceSwitcher,
} from "@heyditto/console-ui";
import { CreateOrgDialog } from "./companies/CreateOrgDialog";
import { useCompanyList } from "./hooks";
import { TermsGate } from "./terms/TermsGate";

/**
 * Everything both consoles share around their routes: the auth gate and login
 * screen, the organization list feeding the context switcher, the shell, and
 * the global toast + confirm hosts.
 */
export function ConsoleFrame(props: {
  kind: ConsoleKind;
  nav: (ctx: { companyId: string; canManage: boolean }) => NavItem[];
  /** Filter which organizations appear in the switcher (e.g. only manageable ones). */
  companyFilter?: (company: WorkspaceCompany) => boolean;
  personalLabel?: string;
  /** Route to open after selecting a different context, if the current one is context-bound. */
  onContextChange?: (navigate: (to: string) => void) => void;
  /** Hold the console behind the account Terms of Service until the current version is accepted. */
  requireTerms?: boolean;
  children: JSX.Element;
}) {
  const auth = useAuth();
  // Account actions from the switcher fail quietly otherwise.
  createEffect(
    on(auth.error, (message) => {
      if (message && auth.user()) toast.error(message);
    }),
  );
  return (
    <AppearanceProvider console={props.kind}>
      <Show when={isConsolePreviewChannel()}>
        <PreviewEnvironmentSwitcher
          value={getAPIBase()}
          options={previewAPIBaseOptions()}
          onChange={(value) => {
            const target = getPreviewAPIBaseURL(value);
            if (target) window.location.assign(target);
          }}
        />
      </Show>
      <AuthGate
        product={props.kind === "admin" ? "Admin" : "Developer"}
        isPending={auth.isPending}
        user={auth.user}
        error={auth.sessionError}
        onRetry={auth.refresh}
        login={
          <LoginScreen
            product={props.kind === "admin" ? "Admin" : "Developer"}
            isPending={auth.isPending()}
            error={auth.error()}
            onSignIn={auth.signIn}
            accounts={auth.accounts()}
            onContinueAs={auth.switchAccount}
          />
        }
      >
        <Show when={auth.user()?.userID} keyed>
          {(_userID) => (
            <>
              <TermsGate
                product={props.kind === "admin" ? "Admin" : "Developer"}
                enabled={props.requireTerms === true}
              >
                <SignedInFrame
                  kind={props.kind}
                  email={auth.user()?.email ?? ""}
                  nav={props.nav}
                  companyFilter={props.companyFilter}
                  personalLabel={props.personalLabel}
                  onContextChange={props.onContextChange}
                >
                  {props.children}
                </SignedInFrame>
              </TermsGate>
              <ConfirmHost />
            </>
          )}
        </Show>
      </AuthGate>
      <Toaster />
    </AppearanceProvider>
  );
}

function SignedInFrame(props: {
  kind: ConsoleKind;
  email: string;
  nav: (ctx: { companyId: string; canManage: boolean }) => NavItem[];
  companyFilter?: (company: WorkspaceCompany) => boolean;
  personalLabel?: string;
  onContextChange?: (navigate: (to: string) => void) => void;
  children: JSX.Element;
}) {
  const companies = useCompanyList();
  const visible = createMemo(() =>
    props.companyFilter ? companies().filter(props.companyFilter) : companies(),
  );
  return (
    <WorkspaceProvider
      console={props.kind}
      companies={visible}
      companiesReady={companies.isReady}
      userID={useAuth().user()?.userID}
    >
      <ShellWithWorkspace {...props} />
    </WorkspaceProvider>
  );
}

function ShellWithWorkspace(props: {
  kind: ConsoleKind;
  email: string;
  nav: (ctx: { companyId: string; canManage: boolean }) => NavItem[];
  personalLabel?: string;
  onContextChange?: (navigate: (to: string) => void) => void;
  children: JSX.Element;
}) {
  const router = useRouter();
  const auth = useAuth();
  const location = useLocation();
  const workspace = useWorkspace();
  const [creating, setCreating] = createSignal(false);
  const navigate = (to: string) => void router.navigate({ to } as never);
  return (
    <>
      <ConsoleShell
        kind={props.kind}
        environment={getEnvironmentLabel()}
        email={props.email}
        pathname={location().pathname}
        nav={props.nav({
          companyId: workspace.companyId(),
          canManage: workspace.canManage(),
        })}
        onNavigate={navigate}
        onPreload={(to) => void router.preloadRoute({ to } as never).catch(() => undefined)}
        context={
          <WorkspaceSwitcher
            selection={workspace.selection()}
            companies={workspace.companies()}
            pending={auth.isPending()}
            personalLabel={props.personalLabel}
            personalIcon={props.kind === "admin" ? <LayoutGrid aria-hidden="true" /> : undefined}
            onSelect={(next) => {
              workspace.select(next);
              props.onContextChange?.(navigate);
            }}
            onCreate={() => setCreating(true)}
          />
        }
        account={
          <AccountMenu
            email={props.email}
            accounts={auth.accounts()}
            pending={auth.isPending()}
            onSwitchAccount={(userID) => {
              // Approval IDs are reauthorized for the new account. Keep the
              // link intact through the auth gate, including its query string.
              const here = location();
              if (
                props.kind !== "developer" ||
                here.pathname !== "/approvals" ||
                !new URLSearchParams(here.searchStr).get("id")
              )
                navigate("/");
              void auth.switchAccount(userID);
            }}
            onRemoveAccount={(userID) => void auth.removeAccount(userID)}
            onAddAccount={(provider) => void auth.signIn(provider, { selectAccount: true })}
            onSignOutAll={() => void auth.signOut()}
          />
        }
      >
        {props.children}
      </ConsoleShell>
      <CreateOrgDialog
        open={creating()}
        onClose={() => setCreating(false)}
        onCreated={(company) => {
          workspace.select({ kind: "company", companyId: company.id });
          setCreating(false);
          if (props.kind === "admin") navigate(`/orgs/${company.id}`);
        }}
      />
    </>
  );
}

export function useNavigateTo() {
  const router = useRouter();
  return (to: string) => void router.navigate({ to } as never);
}
