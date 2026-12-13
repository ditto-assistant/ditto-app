import { describe, expect, it } from "vitest";
import { installationSettingsURL } from "./github";
import { gitHubAccess } from "./githubAccess";

const linked = { connected: true, connection: { githubLogin: "pat" } };
const base = { statusFailed: false, installation: undefined, repositories: undefined };

describe("gitHubAccess", () => {
  it("never reads an unknown status as not connected", () => {
    expect(gitHubAccess({ ...base, status: undefined })).toBe("loading");
    expect(gitHubAccess({ ...base, status: undefined, statusFailed: true })).toBe("error");
  });

  it("separates authorizing the account from installing the app", () => {
    expect(gitHubAccess({ ...base, status: { connected: false } })).toBe("connect");
    expect(
      gitHubAccess({ ...base, status: { connected: false, reauthorizationRequired: true } }),
    ).toBe("reconnect");
    expect(gitHubAccess({ ...base, status: linked })).toBe("loading");
    expect(gitHubAccess({ ...base, status: linked, installation: { installed: false } })).toBe(
      "install",
    );
  });

  it("is ready only once an installation can read a repository", () => {
    const installation = { installed: true, installationId: 1, accountLogin: "acme" };
    expect(gitHubAccess({ ...base, status: linked, installation })).toBe("loading");
    expect(gitHubAccess({ ...base, status: linked, installation, repositories: 0 })).toBe(
      "no-repos",
    );
    expect(gitHubAccess({ ...base, status: linked, installation, repositories: 3 })).toBe("ready");
  });

  it("trusts a stale installation id less than GitHub's live answer", () => {
    expect(
      gitHubAccess({
        ...base,
        status: { connected: true, connection: { installationId: 9 } },
        installation: { installed: false },
      }),
    ).toBe("install");
  });

  it("does not block on a backend that cannot report installations", () => {
    expect(gitHubAccess({ ...base, status: linked, installation: null, repositories: 2 })).toBe(
      "ready",
    );
    expect(gitHubAccess({ ...base, status: linked, installation: null, repositories: 0 })).toBe(
      "no-repos",
    );
  });

  it("never reads a failed refetch over cached data as ready", () => {
    const installation = { installed: true, installationId: 1 };
    expect(
      gitHubAccess({
        ...base,
        status: linked,
        installation,
        repositories: 3,
        repositoriesFailed: true,
      }),
    ).toBe("error");
    expect(
      gitHubAccess({
        ...base,
        status: linked,
        installation,
        installationFailed: true,
        repositories: 3,
      }),
    ).toBe("error");
  });

  it("never reads a failed check as ready", () => {
    expect(gitHubAccess({ ...base, status: linked, installationFailed: true })).toBe("error");
    const installation = { installed: true, installationId: 1 };
    expect(gitHubAccess({ ...base, status: linked, installation, repositoriesFailed: true })).toBe(
      "error",
    );
    expect(
      gitHubAccess({ ...base, status: linked, installation: null, repositoriesFailed: true }),
    ).toBe("error");
  });
});

describe("installationSettingsURL", () => {
  it("opens the installation where it lives", () => {
    expect(
      installationSettingsURL({ installed: true, installationId: 7, accountLogin: "Pat" }, "pat"),
    ).toBe("https://github.com/settings/installations/7");
    expect(
      installationSettingsURL({ installed: true, installationId: 9, accountLogin: "acme" }, "pat"),
    ).toBe("https://github.com/organizations/acme/settings/installations/9");
    expect(installationSettingsURL(undefined, "pat")).toBe(
      "https://github.com/settings/installations",
    );
    // Without both logins, never guess which kind of account it is on.
    expect(
      installationSettingsURL({ installed: true, installationId: 7, accountLogin: "pat" }, ""),
    ).toBe("https://github.com/settings/installations");
    expect(
      installationSettingsURL({ installed: true, installationId: 9, accountLogin: "acme" }, ""),
    ).toBe("https://github.com/settings/installations");
  });
});
