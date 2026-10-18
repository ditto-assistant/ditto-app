import { createMemo, createSignal, For, Show } from "solid-js"
import { V2Icon, type V2IconName } from "@/components/v2/V2Brand"
import "./studio-prototype.css"

type Medium = "image" | "video" | "audio" | "document"
type Draft = {
  id: string
  medium: Medium
  title: string
  brief: string
  reference: string
  script: string
  shot: string
  selectedRevision: number
  revisions: { brief: string; script: string; shot: string; savedAt: string }[]
}

const storageKey = "ditto.studioPrototype.v1"
const media: { id: Medium; title: string; detail: string; icon: V2IconName }[] =
  [
    {
      id: "image",
      title: "Image",
      detail: "Explore a visual direction and compare variations",
      icon: "image",
    },
    {
      id: "video",
      title: "Video",
      detail: "Plan short shots and review their sequence",
      icon: "video",
    },
    {
      id: "audio",
      title: "Audio",
      detail: "Shape a script, voice and individual takes",
      icon: "audio",
    },
    {
      id: "document",
      title: "Document",
      detail: "Write, review suggestions and keep the source editable",
      icon: "doc",
    },
  ]

function readDrafts(): Draft[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]")
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (value): value is Draft =>
        typeof value === "object" &&
        value !== null &&
        typeof value.id === "string" &&
        media.some((item) => item.id === value.medium) &&
        typeof value.title === "string" &&
        typeof value.brief === "string" &&
        typeof value.reference === "string" &&
        typeof value.script === "string" &&
        typeof value.shot === "string" &&
        Array.isArray(value.revisions) &&
        value.revisions.every(
          (revision: unknown) =>
            typeof revision === "object" &&
            revision !== null &&
            "brief" in revision &&
            typeof revision.brief === "string" &&
            "script" in revision &&
            typeof revision.script === "string" &&
            "shot" in revision &&
            typeof revision.shot === "string" &&
            "savedAt" in revision &&
            typeof revision.savedAt === "string"
        ) &&
        Number.isInteger(value.selectedRevision) &&
        value.selectedRevision >= -1 &&
        value.selectedRevision < value.revisions.length
    )
  } catch {
    return []
  }
}

export default function StudioPrototype() {
  const [drafts, setDrafts] = createSignal<Draft[]>(readDrafts())
  const [activeId, setActiveId] = createSignal<string | null>(null)
  const [notice, setNotice] = createSignal("")
  const [playing, setPlaying] = createSignal(false)
  const active = createMemo(() =>
    drafts().find((draft) => draft.id === activeId())
  )

  const save = (next: Draft[]): boolean => {
    setDrafts(next)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      return true
    } catch {
      return false
    }
  }
  const update = (patch: Partial<Draft>) => {
    const id = activeId()
    const persisted = save(
      drafts().map((draft) =>
        draft.id === id ? { ...draft, ...patch } : draft
      )
    )
    setNotice(
      persisted ? "Draft saved on this device" : "Draft is only in this session"
    )
  }
  const start = (medium: Medium) => {
    const draft: Draft = {
      id: crypto.randomUUID(),
      medium,
      title: `Untitled ${medium}`,
      brief: "",
      reference: "",
      script: "",
      shot: "",
      selectedRevision: -1,
      revisions: [],
    }
    const persisted = save([draft, ...drafts()])
    setActiveId(draft.id)
    setNotice(
      persisted ? "New local prototype draft" : "Draft is only in this session"
    )
  }
  const saveRevision = () => {
    const draft = active()
    if (!draft) return
    const revisions = [
      ...draft.revisions,
      {
        brief: draft.brief,
        script: draft.script,
        shot: draft.shot,
        savedAt: new Date().toLocaleString(),
      },
    ]
    update({ revisions, selectedRevision: revisions.length - 1 })
  }
  const restoreRevision = (index: number) => {
    const revision = active()?.revisions[index]
    if (!revision) return
    update({
      brief: revision.brief,
      script: revision.script,
      shot: revision.shot,
    })
  }
  const speak = () => {
    const script = active()?.script.trim()
    if (
      !script ||
      !window.speechSynthesis ||
      typeof SpeechSynthesisUtterance === "undefined"
    )
      return
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(script)
    utterance.onend = () => setPlaying(false)
    utterance.onerror = () => setPlaying(false)
    setPlaying(true)
    window.speechSynthesis.speak(utterance)
  }
  const stop = () => {
    window.speechSynthesis?.cancel()
    setPlaying(false)
  }

  return (
    <div class="studio-prototype">
      <aside class="studio-prototype-rail">
        <div class="studio-prototype-brand">
          Ditto <span>Studio study</span>
        </div>
        <nav aria-label="Prototype navigation">
          <a href="/">Chats</a>
          <a href="/code">Code</a>
          <a href="/files/recents">Library</a>
          <a href="/studio-prototype" aria-current="page">
            Studio
          </a>
        </nav>
        <div class="studio-prototype-rail-note">
          Simulator prototype · local drafts only
        </div>
      </aside>
      <main class="studio-prototype-main">
        <header class="studio-prototype-topbar">
          <button
            type="button"
            class="studio-prototype-back"
            onClick={() => {
              stop()
              setActiveId(null)
            }}
            disabled={!active()}
          >
            {active() ? "← All projects" : "Studio"}
          </button>
          <span role="status">{notice()}</span>
        </header>
        <Show
          when={active()}
          fallback={
            <div class="studio-prototype-home">
              <p class="studio-prototype-kicker">A place to make</p>
              <h1>Start with an idea. Stay with the work.</h1>
              <p class="studio-prototype-intro">
                Choose the kind of project you want to shape. This simulator
                study keeps drafts and revisions on this device so the workflow
                can be tested before provider and artifact integration.
              </p>
              <h2>New project</h2>
              <div class="studio-prototype-types">
                <For each={media}>
                  {(item) => (
                    <button type="button" onClick={() => start(item.id)}>
                      <V2Icon name={item.icon} aria-hidden="true" />
                      <strong>{item.title}</strong>
                      <span>{item.detail}</span>
                      <b aria-hidden="true">↗</b>
                    </button>
                  )}
                </For>
              </div>
              <Show when={drafts().length > 0}>
                <h2>Recent local drafts</h2>
                <div class="studio-prototype-recents">
                  <For each={drafts()}>
                    {(draft) => (
                      <button
                        type="button"
                        onClick={() => setActiveId(draft.id)}
                      >
                        <V2Icon
                          name={
                            media.find((item) => item.id === draft.medium)
                              ?.icon ?? "doc"
                          }
                          aria-hidden="true"
                        />
                        <span>
                          <strong>{draft.title}</strong>
                          <small>
                            {draft.medium} · {draft.revisions.length} saved
                            revisions
                          </small>
                        </span>
                        <b aria-hidden="true">→</b>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          }
        >
          {(draft) => (
            <div class="studio-prototype-workbench">
              <div class="studio-prototype-heading">
                <div>
                  <p class="studio-prototype-kicker">
                    {draft().medium} workbench
                  </p>
                  <input
                    aria-label="Project title"
                    value={draft().title}
                    onInput={(event) =>
                      update({ title: event.currentTarget.value })
                    }
                  />
                  <p>
                    Prototype controls · generation and canonical Library saving
                    are not connected.
                  </p>
                </div>
                <button type="button" onClick={saveRevision}>
                  Save revision
                </button>
              </div>
              <div class="studio-prototype-columns">
                <section
                  class="studio-prototype-controls"
                  aria-label="Project controls"
                >
                  <label>
                    Brief
                    <textarea
                      value={draft().brief}
                      onInput={(event) =>
                        update({ brief: event.currentTarget.value })
                      }
                      placeholder="What are you making, and for whom?"
                    />
                  </label>
                  <Show when={draft().medium === "image"}>
                    <label>
                      Reference asset
                      <input
                        value={draft().reference}
                        onInput={(event) =>
                          update({ reference: event.currentTarget.value })
                        }
                        placeholder="Describe a Library image or upload reference"
                      />
                    </label>
                    <p class="studio-prototype-help">
                      Compare an original and a variation before choosing what
                      to keep.
                    </p>
                  </Show>
                  <Show when={draft().medium === "video"}>
                    <label>
                      Shot list
                      <textarea
                        value={draft().shot}
                        onInput={(event) =>
                          update({ shot: event.currentTarget.value })
                        }
                        placeholder="One shot per line: scene, action, camera"
                      />
                    </label>
                    <p class="studio-prototype-help">
                      A short clip starts as shots. Duration, aspect ratio and a
                      playable MP4 need a provider adapter.
                    </p>
                  </Show>
                  <Show when={draft().medium === "audio"}>
                    <label>
                      Narration script
                      <textarea
                        value={draft().script}
                        onInput={(event) =>
                          update({ script: event.currentTarget.value })
                        }
                        placeholder="Write the narration. Separate takes with a blank line."
                      />
                    </label>
                    <div class="studio-prototype-inline">
                      <button
                        type="button"
                        onClick={playing() ? stop : speak}
                        disabled={!draft().script.trim()}
                      >
                        {playing()
                          ? "Stop preview"
                          : "Listen with device voice"}
                      </button>
                      <span>Browser voice · no audio file</span>
                    </div>
                  </Show>
                  <Show when={draft().medium === "document"}>
                    <label>
                      Document source
                      <textarea
                        class="studio-prototype-document-input"
                        value={draft().script}
                        onInput={(event) =>
                          update({ script: event.currentTarget.value })
                        }
                        placeholder="Write your draft here. Add a heading on the first line."
                      />
                    </label>
                    <p class="studio-prototype-help">
                      The production document editor remains the owner of
                      formatting, suggestions and editable export.
                    </p>
                  </Show>
                </section>
                <section
                  class="studio-prototype-preview"
                  aria-label="Result preview"
                >
                  <div class="studio-prototype-preview-head">
                    <h2>Preview</h2>
                    <span>Concept only</span>
                  </div>
                  <Show when={draft().revisions[draft().selectedRevision]}>
                    {(revision) => (
                      <div class="studio-prototype-compare">
                        <span>Selected revision</span>
                        <p>
                          {revision().brief ||
                            revision().script ||
                            revision().shot ||
                            "Empty revision"}
                        </p>
                      </div>
                    )}
                  </Show>
                  <Show when={draft().medium === "image"}>
                    <div class="studio-prototype-image-pair">
                      <div>
                        <span>Source</span>
                        <p>{draft().reference || "Choose a reference"}</p>
                      </div>
                      <div>
                        <span>Variation</span>
                        <p>
                          {draft().brief || "Describe your visual direction"}
                        </p>
                      </div>
                    </div>
                  </Show>
                  <Show when={draft().medium === "video"}>
                    <div class="studio-prototype-shot-list">
                      <For
                        each={draft().shot.split("\n").filter(Boolean)}
                        fallback={<p>Add a shot to see the sequence.</p>}
                      >
                        {(shot, index) => (
                          <div>
                            <span>{String(index() + 1).padStart(2, "0")}</span>
                            <p>{shot}</p>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <Show when={draft().medium === "audio"}>
                    <div class="studio-prototype-takes">
                      <For
                        each={draft()
                          .script.split(/\n\s*\n/)
                          .filter(Boolean)}
                        fallback={<p>Write a script to plan takes.</p>}
                      >
                        {(take, index) => (
                          <div>
                            <span>Take {index() + 1}</span>
                            <p>{take}</p>
                            <button
                              type="button"
                              onClick={() => {
                                stop()
                                if (
                                  !window.speechSynthesis ||
                                  typeof SpeechSynthesisUtterance ===
                                    "undefined"
                                )
                                  return
                                const u = new SpeechSynthesisUtterance(take)
                                window.speechSynthesis.speak(u)
                              }}
                            >
                              Listen
                            </button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <Show when={draft().medium === "document"}>
                    <article class="studio-prototype-page">
                      <h3>
                        {draft().script.split("\n")[0] || "Untitled document"}
                      </h3>
                      <p>
                        {draft().script.split("\n").slice(1).join("\n") ||
                          "Your editable document preview appears here."}
                      </p>
                    </article>
                  </Show>
                  <div class="studio-prototype-export">
                    <strong>Export</strong>
                    <span>
                      Available after canonical artifact and provider work.
                    </span>
                  </div>
                </section>
                <aside class="studio-prototype-history" aria-label="Revisions">
                  <h2>Revisions</h2>
                  <p>
                    Select a point to compare. Restore it only when you choose.
                  </p>
                  <Show when={draft().selectedRevision >= 0}>
                    <button
                      type="button"
                      onClick={() => restoreRevision(draft().selectedRevision)}
                    >
                      Restore selected revision
                    </button>
                  </Show>
                  <For
                    each={[...draft().revisions].reverse()}
                    fallback={
                      <p>
                        No revisions yet. Save one when you want to compare.
                      </p>
                    }
                  >
                    {(revision, reverseIndex) => {
                      const index =
                        draft().revisions.length - reverseIndex() - 1
                      return (
                        <button
                          type="button"
                          aria-current={
                            draft().selectedRevision === index
                              ? "true"
                              : undefined
                          }
                          onClick={() => update({ selectedRevision: index })}
                        >
                          <strong>Revision {index + 1}</strong>
                          <span>{revision.savedAt}</span>
                        </button>
                      )
                    }}
                  </For>
                </aside>
              </div>
            </div>
          )}
        </Show>
      </main>
    </div>
  )
}
