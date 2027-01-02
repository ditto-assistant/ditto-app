import type { JSX } from "@solidjs/web"
import type * as D from "./data"
import * as scripts from "./scripts"
import { type Env, jsonScript, safeURL } from "./layout"
function viewerChip(v: D.Viewer) {
  return (
    <>
      {v.SignedInAs !== "" ? (
        <>
          <div class="mb-4 flex flex-wrap items-center justify-end gap-3">
            {(v.Accounts?.length ?? 0) > 0 ? (
              <>
                <details class="relative">
                  <summary class="flex cursor-pointer list-none items-center gap-2 rounded-md border border-border bg-transparent px-3 py-1 text-sm text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground">
                    <span>
                      Signed in as{" "}
                      <span class="font-semibold text-foreground">
                        {v.SignedInAs}
                      </span>
                    </span>
                    <span aria-hidden="true">&#9662;</span>
                  </summary>
                  <div class="absolute right-0 z-10 mt-2 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-border bg-card p-2 shadow-paper">
                    <p class="px-3 pb-1 pt-2 text-xs uppercase tracking-wide text-muted-foreground">
                      Accounts on this browser
                    </p>
                    {v.Accounts?.map((account) => (
                      <>
                        {account.Active ? (
                          <>
                            <div class="flex items-center justify-between gap-3 rounded-md px-3 py-2 text-sm">
                              <span class="truncate font-semibold text-foreground">
                                {account.Label}
                              </span>
                              <span class="text-xs text-muted-foreground">
                                Current
                              </span>
                            </div>
                          </>
                        ) : (
                          <>
                            <form method="post" action="/auth/switch">
                              <input
                                type="hidden"
                                name="uid"
                                value={account.UID}
                              />
                              <input
                                type="hidden"
                                name="redirect"
                                value={v.SignOutRedirect}
                              />
                              <button
                                type="submit"
                                class="flex w-full cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-sm text-foreground transition-colors hover:border-border-strong"
                              >
                                <span class="truncate">{account.Label}</span>
                                <span class="text-xs text-muted-foreground">
                                  Switch
                                </span>
                              </button>
                            </form>
                          </>
                        )}
                      </>
                    ))}
                    <div class="mt-1 flex flex-col gap-1 border-t border-border pt-2">
                      {v.AddAccountURL !== "" ? (
                        <>
                          <a
                            href={safeURL(v.AddAccountURL)}
                            class="block rounded-md px-3 py-2 text-sm text-link no-underline hover:text-primary"
                          >
                            Add another account
                          </a>
                        </>
                      ) : null}
                      <form method="post" action="/auth/logout">
                        <input type="hidden" name="uid" value={v.UID} />
                        <input
                          type="hidden"
                          name="redirect"
                          value={v.SignOutRedirect}
                        />
                        <button
                          type="submit"
                          class="w-full cursor-pointer rounded-md px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:text-foreground"
                        >
                          Sign out of this account
                        </button>
                      </form>
                      <form method="post" action="/auth/logout">
                        <input
                          type="hidden"
                          name="redirect"
                          value={v.SignOutRedirect}
                        />
                        <button
                          type="submit"
                          class="w-full cursor-pointer rounded-md px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:text-foreground"
                        >
                          Sign out everywhere
                        </button>
                      </form>
                    </div>
                  </div>
                </details>
              </>
            ) : (
              <>
                <span class="text-sm text-muted-foreground">
                  Signed in as{" "}
                  <span class="font-semibold text-foreground">
                    {v.SignedInAs}
                  </span>
                </span>
                <form method="post" action="/auth/logout">
                  <input
                    type="hidden"
                    name="redirect"
                    value={v.SignOutRedirect}
                  />
                  <button
                    type="submit"
                    class="cursor-pointer rounded-md border border-border bg-transparent px-3 py-1 text-sm font-medium text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground"
                  >
                    Sign out
                  </button>
                </form>
              </>
            )}
          </div>
        </>
      ) : null}
    </>
  )
}

function pageHeader(title: string, username: string, updatedAt: string) {
  return (
    <>
      <div class="mb-6 text-left">
        <h1 class="text-3xl font-bold leading-tight max-sm:text-2xl">
          {title}
        </h1>
        {username !== "" ? (
          <>
            <p class="mt-3 text-muted-foreground">
              Shared by{" "}
              <a
                href={safeURL("/@" + username)}
                class="font-semibold text-link no-underline hover:text-primary"
              >
                {"@" + username}
              </a>
            </p>
          </>
        ) : null}
        {updatedAt !== "" ? (
          <>
            <p class="mt-2 text-sm text-muted-foreground">
              Updated {updatedAt}
            </p>
          </>
        ) : null}
      </div>
    </>
  )
}

function ArtifactLinkBridge(parentOrigin: string) {
  return (
    <>
      <script
        data-artifact-link-parent={parentOrigin}
        innerHTML={scripts.ArtifactLinkBridge + scripts.ArtifactScrollBridge}
      />
    </>
  )
}

function artifactLinkBroker() {
  return (
    <>
      <dialog
        class="artifact-outbound-dialog"
        aria-labelledby="artifact-outbound-title"
        data-testid="artifact-outbound-dialog"
      >
        <h2 id="artifact-outbound-title">Open external link?</h2>
        <p>This link was supplied by the content’s author.</p>
        <p>
          Cancel pauses further requests. You can enable links again in the page
          header.
        </p>
        <p
          class="artifact-outbound-destination"
          data-testid="artifact-outbound-destination"
        ></p>
        <div class="artifact-outbound-actions">
          <form method="dialog">
            <button type="submit" autofocus>
              Cancel and pause links
            </button>
          </form>
          <a
            class="cta"
            target="_blank"
            rel="noopener noreferrer"
            referrerpolicy="no-referrer"
            data-testid="artifact-outbound-open"
          >
            Open link
          </a>
        </div>
      </dialog>
      <script innerHTML={scripts.artifactLinkBroker} />
    </>
  )
}

function copyMarkdownButton(source: string) {
  return (
    <>
      {source !== "" ? (
        <>
          <div class="copy-markdown mb-3 flex justify-end">
            <textarea
              hidden
              aria-hidden="true"
              tabindex={-1}
              readonly
              data-copy-markdown-source
              value={source}
            />
            <button
              type="button"
              data-copy-markdown-button
              class="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border bg-transparent px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-link"
            >
              {copyIcon()}
              <span data-copy-markdown-label aria-live="polite">
                Copy markdown
              </span>
            </button>
          </div>
        </>
      ) : null}
    </>
  )
}

function copyIcon() {
  return (
    <>
      <svg
        class="h-4 w-4"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <rect width="14" height="14" x="8" y="8" rx="2" ry="2"></rect>
        <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"></path>
      </svg>
    </>
  )
}

function copyMarkdownScript() {
  return (
    <>
      <div hidden data-code-toolbar>
        <div class="code-block">
          <div class="code-block-header">
            <span class="code-language">Code</span>
            <button type="button" data-copy-code aria-label="Copy code">
              {copyIcon()}
              <span data-copy-markdown-label aria-live="polite">
                Copy
              </span>
            </button>
          </div>
        </div>
      </div>
      <script innerHTML={scripts.copyMarkdownScript} />
    </>
  )
}

function ArtifactMarkdown(data: D.ArtifactMarkdownData) {
  return (
    <>
      <div class="mx-auto w-full max-w-[920px] flex-1 px-5 py-12 max-sm:px-4 max-sm:py-8">
        {viewerChip(data.Viewer)}
        {pageHeader(data.Title, data.Username, data.UpdatedAt)}
        {copyMarkdownButton(data.MarkdownSource)}
        <div class="mb-6 w-full rounded-lg border border-border bg-card p-[clamp(1.25rem,3vw,2.5rem)] shadow-paper max-sm:p-4">
          <div
            class="markdown-body document-body"
            innerHTML={data.ContentHTML}
          />
        </div>
      </div>
      {copyMarkdownScript()}
    </>
  )
}

function ArtifactCSV(data: D.ArtifactCSVData) {
  return (
    <>
      <div class="mx-auto w-full max-w-[1100px] flex-1 px-5 py-12 max-sm:px-4 max-sm:py-8">
        {viewerChip(data.Viewer)}
        {pageHeader(data.Title, data.Username, data.UpdatedAt)}
        <div class="mb-6 w-full rounded-lg border border-border bg-card p-[clamp(1.25rem,3vw,2.5rem)] shadow-paper max-sm:p-4">
          <div class="document-body max-h-[75vh] overflow-auto rounded-md border border-border">
            <table class="w-full border-collapse text-left text-sm">
              {(data.Header?.length ?? 0) > 0 ? (
                <>
                  <thead>
                    <tr>
                      {data.Header?.map((cell) => (
                        <>
                          <th class="sticky top-0 z-10 border-b border-border bg-card px-3 py-2 font-semibold">
                            {cell}
                          </th>
                        </>
                      ))}
                    </tr>
                  </thead>
                </>
              ) : null}
              <tbody>
                {data.Rows?.map((row) => (
                  <>
                    <tr class="border-b border-border last:border-b-0">
                      {row?.map((cell) => (
                        <>
                          <td class="whitespace-pre-wrap px-3 py-2 align-top">
                            {cell}
                          </td>
                        </>
                      ))}
                    </tr>
                  </>
                ))}
              </tbody>
            </table>
          </div>
          {data.Notice !== "" ? (
            <>
              <p class="mt-3 text-sm text-muted-foreground">{data.Notice}</p>
            </>
          ) : null}
        </div>
      </div>
    </>
  )
}

function ArtifactPDF(data: D.ArtifactPDFData) {
  return (
    <>
      <div class="mx-auto w-full max-w-[920px] flex-1 px-5 py-12 max-sm:px-4 max-sm:py-8">
        {viewerChip(data.Viewer)}
        {pageHeader(data.Title, data.Username, data.UpdatedAt)}
        <div class="mb-6 rounded-lg border border-border bg-card p-6 shadow-paper max-sm:p-4">
          <div class="pdf-viewer" data-pdf-url={data.PDFURL}>
            <a
              class="font-semibold text-link no-underline hover:underline"
              href={safeURL(data.PDFURL)}
            >
              Open PDF
            </a>
          </div>
        </div>
      </div>
      <script src="/assets/pdfjs/pdf.min.js"></script>
      <script innerHTML={scripts.pdf} />
    </>
  )
}

function ArtifactHTML(data: D.ArtifactHTMLData) {
  return (
    <>
      <div class="artifact-view">
        <div class="artifact-info" data-testid="artifact-info">
          <details>
            <summary>
              <span>
                {data.Username === ""
                  ? "Shared content"
                  : "Shared by @" + data.Username}
              </span>
              <span aria-hidden="true">&#9662;</span>
            </summary>
            <div>
              <div role="note" data-testid="artifact-trust-banner">
                <strong>
                  {data.Username === ""
                    ? "Shared interactive content"
                    : "Interactive content by @" + data.Username}
                </strong>
                <span>
                  User-authored content. Never enter passwords or payment
                  details.
                </span>
                <span>
                  If content does not appear,{" "}
                  <a
                    class="text-link underline"
                    href={data.BaseURL + "/s/" + data.ShareID}
                    data-testid="artifact-reload"
                  >
                    reload the page
                  </a>
                  .
                </span>
                <a
                  class="text-link underline"
                  href="mailto:support@heyditto.ai?subject=Report%20shared%20interactive%20content"
                >
                  Report content
                </a>
              </div>
              {data.Viewer.SignedInAs !== "" ? (
                <div class="artifact-info-account">
                  {viewerChip(data.Viewer)}
                </div>
              ) : null}
            </div>
          </details>
          <span
            hidden
            class="artifact-links-paused"
            data-artifact-links-paused
            role="status"
          >
            External links paused.{" "}
            <button
              type="button"
              class="text-link underline"
              data-artifact-link-resume
            >
              Enable links
            </button>
          </span>
        </div>
        <div
          class="artifact-stage"
          data-artifact-state="native"
          data-testid="artifact-stage"
        >
          {artifactLoading(data.Appearance)}
          <div class="artifact-frame-container">
            {artifactLoadingScript()}
            <iframe
              src={data.HTMLURL}
              referrerpolicy="no-referrer"
              sandbox="allow-scripts"
              class="artifact-frame"
              title={data.Title}
              data-artifact-frame
            ></iframe>
          </div>
          {artifactLinkBroker()}
          <script innerHTML={scripts.artifactPageScroll} />
        </div>
        <div data-artifact-scroll-range aria-hidden="true"></div>
      </div>
    </>
  )
}

function artifactLoading(appearance: D.PageAppearance) {
  return (
    <>
      <div
        class="artifact-loading"
        data-ditto-theme="carbon"
        data-ditto-mode={
          ["light", "sepia", "high-contrast", "custom"].includes(
            appearance.Theme
          )
            ? "light"
            : "dark"
        }
        role="status"
        aria-live="polite"
        aria-label="Loading shared content"
        data-testid="artifact-loading"
      >
        <svg
          class="artifact-loading-sweep"
          viewBox="0 0 76 76"
          width="76"
          height="76"
          aria-hidden="true"
        >
          <circle
            class="artifact-loading-orbit"
            cx="36.31"
            cy="36.31"
            r="30"
            pathLength="100"
          ></circle>
        </svg>
        <p class="artifact-loading-caption" aria-hidden="true">
          Loading shared content
        </p>
        <div class="artifact-loading-recovery">
          <p>This is taking longer than usual.</p>
          <button type="button" class="artifact-loading-reload">
            Reload page
          </button>
        </div>
      </div>
    </>
  )
}

function artifactLoadingScript() {
  return (
    <>
      <script innerHTML={scripts.artifactLoadingScript} />
    </>
  )
}

function ArtifactDownload(data: D.ArtifactDownloadData) {
  return (
    <>
      <div class="mx-auto w-full max-w-4xl flex-1 px-5 py-6 max-sm:px-4 max-sm:py-4">
        {viewerChip(data.Viewer)}
        {pageHeader(data.Title, data.Username, data.UpdatedAt)}
        <div class="mb-6 rounded-lg border border-border bg-card p-6 shadow-paper max-sm:p-4">
          <a
            class="font-semibold text-link no-underline hover:underline"
            href={safeURL(data.DownloadURL)}
          >
            {data.Filename}
          </a>
          <p class="mt-3 text-sm text-muted-foreground">{data.ContentType}</p>
        </div>
      </div>
    </>
  )
}

function ArtifactMemory(data: D.ArtifactMemoryData) {
  return (
    <>
      <div class="mx-auto w-full max-w-4xl flex-1 px-5 py-6 max-sm:px-4 max-sm:py-4">
        {viewerChip(data.Viewer)}
        {pageHeader(data.Title, data.Username, data.UpdatedAt)}
        {copyMarkdownButton(data.MarkdownSource)}
        <div class="mb-6 w-full rounded-lg border border-border bg-card p-[clamp(1.25rem,3vw,2.5rem)] shadow-paper max-sm:p-4">
          <div
            class="markdown-body document-body"
            innerHTML={data.ContentHTML}
          />
        </div>
        {(data.Attachments?.length ?? 0) > 0 ? (
          <>
            <div class="mb-6 rounded-lg border border-border bg-card p-6 shadow-paper max-sm:p-4">
              <h2 class="mb-4 text-base font-bold">Files</h2>
              <div class="grid gap-5">
                {data.Attachments?.map((attachment) => (
                  <>
                    <div class="border-t border-border pt-5 first:border-t-0 first:pt-0">
                      {attachment.Title !== "" &&
                      (attachment.Kind !== "download" ||
                        attachment.Title !== attachment.Filename) ? (
                        <>
                          <h3 class="mb-3 text-base font-bold">
                            {attachment.Title}
                          </h3>
                        </>
                      ) : null}
                      {attachment.Kind === "markdown" ? (
                        <>
                          {copyMarkdownButton(attachment.MarkdownSource)}
                          <div
                            class="markdown-body"
                            innerHTML={attachment.ContentHTML}
                          />
                        </>
                      ) : attachment.Kind === "image" ? (
                        <>
                          <img
                            class="mx-auto block max-h-[80vh] max-w-full rounded-lg border border-border"
                            src={attachment.URL}
                            alt={attachment.Title}
                          />
                        </>
                      ) : attachment.Kind === "pdf" ? (
                        <>
                          <div class="pdf-viewer" data-pdf-url={attachment.URL}>
                            <a
                              class="font-semibold text-link no-underline hover:underline"
                              href={safeURL(attachment.URL)}
                            >
                              Open PDF
                            </a>
                          </div>
                        </>
                      ) : (
                        <>
                          <a
                            class="font-semibold text-link no-underline hover:underline"
                            href={safeURL(attachment.URL)}
                          >
                            {attachment.Filename}
                          </a>
                          <p class="mt-3 text-sm text-muted-foreground">
                            {attachment.ContentType}
                          </p>
                        </>
                      )}
                    </div>
                  </>
                ))}
              </div>
            </div>
          </>
        ) : null}
      </div>
      {copyMarkdownScript()}
      <script src="/assets/pdfjs/pdf.min.js"></script>
      <script innerHTML={scripts.pdf} />
    </>
  )
}

function ArtifactImage(data: D.ArtifactImageData) {
  return (
    <>
      <div class="mx-auto w-full max-w-4xl flex-1 px-5 py-6 max-sm:px-4 max-sm:py-4">
        {viewerChip(data.Viewer)}
        {pageHeader(data.Title, data.Username, data.UpdatedAt)}
        <div class="mb-6 rounded-lg border border-border bg-card p-6 shadow-paper max-sm:p-4">
          <img
            class="mx-auto block max-h-[80vh] max-w-full rounded-lg border border-border"
            src={data.ImageURL}
            alt={data.Title}
          />
        </div>
      </div>
    </>
  )
}

function accountLabel(item: D.ProfileIdentity) {
  switch (item.Kind) {
    case "github":
      return "GitHub"
    case "bittensor_hotkey":
      return "Bittensor hotkey"
    case "bittensor_coldkey":
      return "Bittensor coldkey"
    case "ethereum":
      return "Ethereum / EVM"
    case "solana":
      return "Solana"
    case "bitcoin":
      return "Bitcoin"
    default:
      return item.Network
  }
}
function accountDates(item: D.ProfileIdentity) {
  return [
    item.VerifiedOn ? "Verified " + item.VerifiedOn : "",
    item.Changed ? "Changed " + item.Changed : "Added " + item.Added,
  ]
    .filter(Boolean)
    .join(" · ")
}
function Profile(data: D.ProfileData, env: Env) {
  return (
    <>
      <div class="space-page" data-view="notes">
        <div class="space-title">
          {data.AvatarURL && (
            <img src={data.AvatarURL} alt="" width="48" height="48" />
          )}
          <div>
            <h1>{data.DisplayName}</h1>
            {data.Bio && <p>{data.Bio}</p>}
          </div>
        </div>
        <div class="space-switch" role="group" aria-label="Space view">
          <button
            type="button"
            data-view-choice="notes"
            aria-pressed="true"
            aria-controls="space-notes"
          >
            Notes <span id="note-count" />
          </button>
          <button
            type="button"
            data-view-choice="map"
            aria-pressed="false"
            aria-controls="public-space-graph"
          >
            Map
          </button>
          <button
            type="button"
            data-view-choice="ask"
            aria-pressed="false"
            aria-controls="profile-actions"
            hidden
          >
            Ask Ditto
          </button>
        </div>
        <div class="space-work">
          <section aria-label="Public knowledge graph" class="space-library">
            <p id="public-graph-status" role="status">
              Loading notes…
            </p>
            <button
              type="button"
              id="public-graph-retry"
              hidden
              class="text-link"
            >
              Try again
            </button>
            <div id="space-notes" hidden>
              <input
                type="search"
                aria-label="Search notes"
                placeholder="Search notes"
                maxlength={100}
              />
              <ul aria-label="Published notes" />
              <p role="status" hidden>
                No matching notes.
              </p>
            </div>
            <div
              id="public-space-graph"
              data-handle={data.Username}
              data-renderer={env.graph + "&embed=1"}
              hidden
            />
          </section>
          <div
            id="profile-actions"
            data-handle={data.Username}
            data-app={env.app}
          />
        </div>
        <script defer src={env.client}></script>
        {(data.ProfileLinks?.length ?? 0) > 0 ? (
          <>
            <ul class="mx-auto mb-8 grid max-w-md gap-3">
              {data.ProfileLinks?.map((link) => (
                <>
                  <li>
                    <a
                      href={safeURL(link.URL)}
                      rel="me noopener noreferrer"
                      target="_blank"
                      class="block break-words rounded-lg border border-border bg-card px-4 py-3.5 text-center font-semibold text-foreground no-underline shadow-paper transition-colors hover:border-border-strong hover:text-primary"
                    >
                      {link.Title}
                    </a>
                  </li>
                </>
              ))}
            </ul>
          </>
        ) : null}
        {(data.Identities?.length ?? 0) > 0 ? (
          <>
            <section
              aria-labelledby="profile-accounts"
              class="mb-6 rounded-lg border border-border bg-card p-6 shadow-paper max-sm:p-4"
            >
              <h2 id="profile-accounts" class="mb-1 text-base font-bold">
                Accounts and addresses
              </h2>
              <p class="mb-4 text-sm text-muted-foreground">
                Verified means {data.DisplayName} proved it is theirs, with a
                GitHub sign-in or a signed message. Unverified entries were only
                added by the profile owner.
              </p>
              <ul>
                {data.Identities?.map((item) => (
                  <>
                    <li class="border-b border-border py-3.5 first:pt-0 last:border-b-0 last:pb-0">
                      <div class="flex flex-wrap items-center gap-2">
                        <span class="text-sm font-semibold text-foreground">
                          {accountLabel(item)}
                        </span>
                        <span
                          class={
                            item.Verified
                              ? "rounded-md border border-border px-2 py-0.5 text-xs font-semibold text-primary"
                              : "rounded-md border border-dashed border-border px-2 py-0.5 text-xs font-medium text-muted-foreground"
                          }
                        >
                          {item.Verified ? "✓ Verified" : "Unverified"}
                        </span>
                      </div>
                      <div class="mt-1 break-all font-mono text-sm text-foreground">
                        {item.URL !== "" ? (
                          <>
                            <a
                              href={safeURL(item.URL)}
                              rel="me noopener noreferrer"
                              target="_blank"
                              class="text-primary"
                            >
                              {item.Value}
                            </a>
                          </>
                        ) : (
                          item.Value
                        )}
                      </div>
                      <div class="mt-1 text-xs text-muted-foreground">
                        {accountDates(item)}
                      </div>
                    </li>
                  </>
                ))}
              </ul>
            </section>
          </>
        ) : null}
        {(data.Agents?.length ?? 0) > 0 ? (
          <>
            <div class="mb-6 rounded-lg border border-border bg-card p-6 shadow-paper max-sm:p-4">
              <h2 class="mb-1 text-base font-bold">Agents</h2>
              <p class="mb-4 text-sm text-muted-foreground">
                Message {data.DisplayName}'s Ditto agents. Your Ditto account
                pays the price per message plus the answer. Each agent answers
                only from what {data.DisplayName} chose to publish; anything
                only they can decide is passed back to them.
              </p>
              <ul>
                {data.Agents?.map((agent) => (
                  <>
                    <li class="flex items-center justify-between gap-4 border-b border-border py-3.5 first:pt-0 last:border-b-0 last:pb-0 max-sm:flex-col max-sm:items-stretch">
                      <div class="min-w-0">
                        <div class="font-semibold text-foreground">
                          {agent.Name}
                        </div>
                        {agent.Description !== "" ? (
                          <>
                            <div class="mt-1 text-sm leading-relaxed text-muted-foreground">
                              {agent.Description}
                            </div>
                          </>
                        ) : null}
                        {agent.SharedNote !== "" ? (
                          <>
                            <div class="mt-1 text-sm leading-relaxed text-muted-foreground">
                              <span class="font-semibold text-foreground">
                                What {data.DisplayName} chose to share:
                              </span>{" "}
                              {agent.SharedNote}
                            </div>
                          </>
                        ) : null}
                        <div class="mt-1 text-sm text-muted-foreground">
                          {agent.Price} per message
                        </div>
                      </div>
                      <a
                        href={safeURL(agent.TalkURL)}
                        class="shrink-0 rounded-lg border border-border bg-primary px-4 py-2 text-center text-sm font-semibold text-primary-foreground no-underline shadow-paper transition-colors hover:opacity-90"
                      >
                        Talk to this agent
                      </a>
                    </li>
                  </>
                ))}
              </ul>
            </div>
          </>
        ) : null}
        {(data.Shares?.length ?? 0) > 0 ? (
          <>
            <div
              id="shared-files"
              class="mb-6 rounded-lg border border-border bg-card p-6 shadow-paper max-sm:p-4"
            >
              <h2 class="mb-4 text-base font-bold">Shared content</h2>
              <ul>
                {data.Shares?.map((share) => (
                  <>
                    <li class="border-b border-border py-3.5 first:pt-0 last:border-b-0 last:pb-0">
                      <a
                        href={safeURL("/s/" + share.ShareID)}
                        class="font-semibold text-link no-underline hover:text-primary"
                      >
                        {share.Title}
                      </a>
                      <div class="mt-1 text-sm text-muted-foreground">
                        {share.ContentType} &middot; {share.CreatedAt}
                      </div>
                    </li>
                  </>
                ))}
              </ul>
            </div>
          </>
        ) : null}
      </div>
    </>
  )
}

function providerButton(
  id: string,
  label: string,
  ariaLabel: string,
  children: JSX.Element
) {
  return (
    <>
      <button
        id={id}
        type="button"
        aria-label={ariaLabel}
        class="inline-flex h-12 w-full cursor-pointer items-center justify-center gap-3 rounded-lg border border-border bg-background/50 text-base font-medium text-foreground shadow-sm transition-all outline-none hover:bg-accent hover:shadow-md focus-visible:ring-2 focus-visible:ring-primary/60"
      >
        {children}
        <span>{label}</span>
      </button>
    </>
  )
}

function iconGoogle() {
  return (
    <>
      <svg
        class="h-5 w-5 shrink-0"
        viewBox="0 0 24 24"
        fill="currentColor"
        fill-rule="evenodd"
        aria-hidden="true"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d="M23 12.245c0-.905-.075-1.565-.236-2.25h-10.54v4.083h6.186c-.124 1.014-.797 2.542-2.294 3.569l-.021.136 3.332 2.53.23.022C21.779 18.417 23 15.593 23 12.245z"></path>
        <path d="M12.225 23c3.03 0 5.574-.978 7.433-2.665l-3.542-2.688c-.948.648-2.22 1.1-3.891 1.1a6.745 6.745 0 01-6.386-4.572l-.132.011-3.465 2.628-.045.124C4.043 20.531 7.835 23 12.225 23z"></path>
        <path d="M5.84 14.175A6.65 6.65 0 015.463 12c0-.758.138-1.491.361-2.175l-.006-.147-3.508-2.67-.115.054A10.831 10.831 0 001 12c0 1.772.436 3.447 1.197 4.938l3.642-2.763z"></path>
        <path d="M12.225 5.253c2.108 0 3.529.892 4.34 1.638l3.167-3.031C17.787 2.088 15.255 1 12.225 1 7.834 1 4.043 3.469 2.197 7.062l3.63 2.763a6.77 6.77 0 016.398-4.572z"></path>
      </svg>
    </>
  )
}

function iconApple() {
  return (
    <>
      <svg
        class="h-5 w-5 shrink-0"
        viewBox="0 0 24 24"
        fill="currentColor"
        fill-rule="evenodd"
        aria-hidden="true"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d="M11.932 6.908c.95 0 2.727-1.291 4.595-1.1.782.032 2.976.316 4.388 2.38-.113.069-2.622 1.528-2.593 4.565.034 3.617 3.166 4.828 3.221 4.85-.029.086-.506 1.723-1.658 3.416-1.002 1.463-2.039 2.919-3.675 2.95-1.606.03-2.125-.955-3.96-.955s-2.409.923-3.931.984c-1.581.06-2.78-1.58-3.79-3.037-2.065-2.98-3.64-8.422-1.527-12.087 1.051-1.824 2.93-2.98 4.969-3.009 1.549-.032 3.011 1.043 3.96 1.043zM16.552 0c.153 1.407-.411 2.817-1.251 3.833-.837 1.013-2.214 1.804-3.555 1.7-.185-1.378.495-2.814 1.27-3.712C13.883.805 15.346.05 16.553 0z"></path>
      </svg>
    </>
  )
}

function iconX() {
  return (
    <>
      <svg
        class="h-5 w-5 shrink-0"
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden="true"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"></path>
      </svg>
    </>
  )
}

function iconGithub() {
  return (
    <>
      <svg
        class="h-5 w-5 shrink-0"
        viewBox="0 0 24 24"
        fill="currentColor"
        fill-rule="evenodd"
        aria-hidden="true"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d="M12 0c6.63 0 12 5.276 12 11.79-.001 5.067-3.29 9.567-8.175 11.187-.6.118-.825-.25-.825-.56 0-.398.015-1.665.015-3.242 0-1.105-.375-1.813-.81-2.181 2.67-.295 5.475-1.297 5.475-5.822 0-1.297-.465-2.344-1.23-3.169.12-.295.54-1.503-.12-3.125 0 0-1.005-.324-3.3 1.209a11.32 11.32 0 00-3-.398c-1.02 0-2.04.133-3 .398-2.295-1.518-3.3-1.209-3.3-1.209-.66 1.622-.24 2.83-.12 3.125-.765.825-1.23 1.887-1.23 3.169 0 4.51 2.79 5.527 5.46 5.822-.345.294-.66.81-.765 1.577-.69.31-2.415.81-3.495-.973-.225-.354-.9-1.223-1.845-1.209-1.005.015-.405.56.015.781.51.28 1.095 1.327 1.23 1.666.24.663 1.02 1.93 4.035 1.385 0 .988.015 1.916.015 2.196 0 .31-.225.664-.825.56C3.303 21.374-.003 16.867 0 11.791 0 5.276 5.37 0 12 0z"></path>
      </svg>
    </>
  )
}

function SignInRequired(data: D.SignInData, env: Env) {
  return (
    <>
      <div class="flex w-full flex-1 items-center justify-center px-4 py-12 max-sm:py-8">
        <div class="w-full max-w-md overflow-hidden rounded-xl border border-border bg-card shadow-paper">
          <div class="border-b border-border/60 bg-primary/5 px-8 py-7 text-center">
            <h1 class="text-3xl font-bold tracking-tight">Private share</h1>
          </div>
          <div class="flex flex-col gap-6 px-8 py-10 max-sm:px-6 max-sm:py-8">
            <p class="text-center text-sm leading-relaxed text-muted-foreground">
              This content is shared privately on Ditto. Sign in to see if you
              have access.
            </p>
            {(data.Accounts?.length ?? 0) > 0 ? (
              <>
                <div class="flex flex-col gap-2">
                  <p class="text-xs uppercase tracking-wide text-muted-foreground">
                    Continue as
                  </p>
                  {data.Accounts?.map((account) => (
                    <>
                      <form method="post" action="/auth/switch">
                        <input type="hidden" name="uid" value={account.UID} />
                        <input
                          type="hidden"
                          name="redirect"
                          value={data.Redirect}
                        />
                        <button
                          type="submit"
                          class="flex w-full cursor-pointer items-center justify-between gap-3 rounded-md border border-border bg-transparent px-4 py-3 text-left text-sm font-medium text-foreground transition-colors hover:border-border-strong"
                        >
                          <span class="truncate">{account.Label}</span>
                          <span class="text-xs text-muted-foreground">
                            Continue
                          </span>
                        </button>
                      </form>
                    </>
                  ))}
                </div>
              </>
            ) : null}
            {data.SignInEnabled ? (
              <>
                {data.PreviewSessionAPI !== "" ? (
                  <>
                    <div
                      id="preview-session-bridge"
                      data-testid="preview-session-bridge"
                      data-state="loading"
                      class="flex flex-col gap-2"
                      hidden
                    >
                      <p class="text-xs uppercase tracking-wide text-muted-foreground">
                        Signed in on this preview
                      </p>
                      <div
                        id="preview-session-accounts"
                        class="flex flex-col gap-2"
                      ></div>
                    </div>
                    {jsonScript("preview-session-api", data.PreviewSessionAPI)}
                  </>
                ) : null}
                <div class="flex flex-col gap-3">
                  {providerButton(
                    "sign-in-google",
                    "Google",
                    "Continue with Google",
                    iconGoogle()
                  )}
                  {providerButton(
                    "sign-in-apple",
                    "Apple",
                    "Continue with Apple",
                    iconApple()
                  )}
                  {providerButton("sign-in-x", "X", "Continue with X", iconX())}
                  {providerButton(
                    "sign-in-github",
                    "GitHub",
                    "Continue with GitHub",
                    iconGithub()
                  )}
                </div>
                <p
                  id="sign-in-error"
                  class="text-center text-sm text-destructive"
                  hidden
                ></p>
                {jsonScript("firebase-web-config", {
                  apiKey: data.FirebaseAPIKey,
                  authDomain: data.FirebaseAuthDomain,
                  projectId: data.FirebaseProjectID,
                })}
                {jsonScript("sign-in-redirect", data.Redirect)}
                <script type="module" innerHTML={scripts.login} />
              </>
            ) : (
              <>
                <p class="text-center text-sm leading-relaxed text-muted-foreground">
                  Sign-in isn't available yet on this share host. Open Ditto to
                  view content you have access to.
                </p>
                <a href={env.app} class="cta w-full">
                  Open Ditto
                </a>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  )
}

function NoAccess(data: D.NoAccessData) {
  return (
    <>
      <div class="flex w-full flex-1 items-center justify-center px-4 py-12 max-sm:py-8">
        <div class="w-full max-w-md">
          {viewerChip(data.Viewer)}
          <div class="overflow-hidden rounded-xl border border-border bg-card shadow-paper">
            <div class="border-b border-border/60 bg-primary/5 px-8 py-7 text-center">
              <h1 class="text-3xl font-bold tracking-tight">No access</h1>
            </div>
            <div class="flex flex-col gap-6 px-8 py-10 max-sm:px-6 max-sm:py-8">
              <p class="text-center text-sm leading-relaxed text-muted-foreground">
                You're signed in as{" "}
                <span class="font-semibold text-foreground">
                  {data.Identity}
                </span>
                , but this account doesn't have access to this content.
              </p>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}

function NotFound(_data: null, env: Env) {
  return (
    <>
      <div class="flex w-full flex-1 items-center justify-center px-4 py-12 max-sm:py-8">
        <div class="w-full max-w-md overflow-hidden rounded-xl border border-border bg-card shadow-paper">
          <div class="border-b border-border/60 bg-primary/5 px-8 py-7 text-center">
            <h1 class="text-3xl font-bold tracking-tight">404</h1>
          </div>
          <div class="flex flex-col gap-6 px-8 py-10 max-sm:px-6 max-sm:py-8">
            <p class="text-center text-sm leading-relaxed text-muted-foreground">
              This page doesn't exist or has been removed.
            </p>
            <a href={env.app} class="cta w-full">
              Visit Ditto
            </a>
          </div>
        </div>
      </div>
    </>
  )
}

function HandleUnavailable(data: D.HandleUnavailableData, env: Env) {
  return (
    <>
      <div class="flex w-full flex-1 items-center justify-center px-4 py-12 max-sm:py-8">
        <div class="w-full max-w-md overflow-hidden rounded-xl border border-border bg-card shadow-paper">
          <div class="border-b border-border/60 bg-primary/5 px-8 py-7 text-center">
            <h1 class="text-3xl font-bold tracking-tight">
              {"@" + data.Username}
            </h1>
          </div>
          <div class="flex flex-col gap-6 px-8 py-10 max-sm:px-6 max-sm:py-8">
            <p class="text-center text-sm leading-relaxed text-muted-foreground">
              This Ditto profile is not live yet.
            </p>
            <a href={env.app} class="cta w-full">
              Visit Ditto
            </a>
          </div>
        </div>
      </div>
    </>
  )
}

function ShareDirect(data: D.ShareDirectData) {
  return (
    <>
      <div class="mx-auto w-full max-w-4xl flex-1 px-5 py-6 max-sm:px-4 max-sm:py-4">
        {viewerChip(data.Viewer)}
        {pageHeader(data.Title, data.Username, "")}
        <div class="mb-6 rounded-lg border border-border bg-card p-6 shadow-paper max-sm:p-4">
          <h2 class="mb-4 text-base font-bold">{data.ContentType}</h2>
          {data.ArtifactKind === "markdown" ? (
            <>
              {copyMarkdownButton(data.MarkdownContent)}
              <pre class="whitespace-pre-wrap break-words font-sans leading-relaxed text-foreground">
                {data.MarkdownContent}
              </pre>
            </>
          ) : data.ArtifactKind === "image" && data.ImageURL !== "" ? (
            <>
              <img
                class="mx-auto block max-h-[80vh] max-w-full rounded-lg border border-border"
                src={data.ImageURL}
                alt={data.Title}
              />
            </>
          ) : (
            <>
              <p class="leading-relaxed text-muted-foreground">
                Shared content will be rendered here.
              </p>
            </>
          )}
        </div>
      </div>
      {copyMarkdownScript()}
    </>
  )
}

export const pages = {
  ArtifactLinkBridge,
  ArtifactMarkdown,
  ArtifactCSV,
  ArtifactPDF,
  ArtifactHTML,
  ArtifactDownload,
  ArtifactMemory,
  ArtifactImage,
  Profile,
  SignInRequired,
  NoAccess,
  NotFound,
  HandleUnavailable,
  ShareDirect,
}
