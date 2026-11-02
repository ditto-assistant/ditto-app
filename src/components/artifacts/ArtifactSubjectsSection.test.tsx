import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { ArtifactSubjectsResponse } from "@/api/agentArtifacts"

/**
 * The panel's whole job is telling four "no subjects" cases apart, so the tests
 * drive the hook's result directly rather than the network.
 */
let mockQuery: Record<string, unknown> = {}

vi.mock("@/hooks/useArtifactSubjects", () => ({
  useArtifactSubjects: () => mockQuery,
}))

import { ArtifactSubjectsSection } from "./ArtifactSubjectsSection"

const success = (data: Partial<ArtifactSubjectsResponse>) => ({
  isPending: false,
  isError: false,
  isSuccess: true,
  data: {
    artifactId: "a1",
    status: "extracted",
    revision: 1,
    attempts: 0,
    subjects: [],
    ...data,
  } as ArtifactSubjectsResponse,
})

const renderSection = () =>
  render(() => <ArtifactSubjectsSection agentId="main" artifactId="a1" />)

afterEach(() => {
  cleanup()
  mockQuery = {}
})

describe("ArtifactSubjectsSection", () => {
  it("distinguishes 'not scanned yet' from 'nothing found'", () => {
    mockQuery = success({ status: "pending", subjects: [] })
    renderSection()
    expect(screen.getByText(/not scanned yet/i)).toBeTruthy()
    // The empty-result copy must NOT appear — claiming a file has no subjects
    // when it simply hasn't been scanned reads as a bug.
    expect(screen.queryByText(/no durable subjects/i)).toBeNull()
  })

  it("reports an extracted file with genuinely no subjects", () => {
    mockQuery = success({ status: "extracted", subjects: [] })
    renderSection()
    expect(screen.getByText(/no durable subjects/i)).toBeTruthy()
  })

  it("surfaces extraction failure rather than silence", () => {
    mockQuery = success({ status: "failed", attempts: 3, subjects: [] })
    renderSection()
    expect(screen.getByText(/couldn't extract subjects/i)).toBeTruthy()
    expect(screen.getByText(/retried/i)).toBeTruthy()
  })

  it("warns that a stale extraction predates the current file", () => {
    mockQuery = success({
      status: "stale",
      subjects: [
        {
          id: "s1",
          subjectText: "Ditto Code",
          originKind: "artifact",
          isKeySubject: false,
          sources: ["artifact"],
        },
      ],
    })
    renderSection()
    expect(screen.getByText(/changed since these were extracted/i)).toBeTruthy()
  })

  it("marks a subject that a conversation also reached", () => {
    mockQuery = success({
      subjects: [
        {
          id: "s1",
          subjectText: "Hetzner",
          originKind: "mixed",
          isKeySubject: true,
          sources: ["artifact", "ditto"],
        },
        {
          id: "s2",
          subjectText: "Q1 Burn",
          originKind: "artifact",
          isKeySubject: false,
          sources: ["artifact"],
        },
      ],
    })
    renderSection()
    // Convergence is the signal worth surfacing, and only the converged subject
    // should carry the badge.
    expect(screen.getAllByText(/also in chat/i)).toHaveLength(1)
    expect(screen.getByText("Hetzner")).toBeTruthy()
    expect(screen.getByText("Q1 Burn")).toBeTruthy()
  })

  it("shows a loading state without reading data", () => {
    mockQuery = { isPending: true, isError: false, isSuccess: false }
    renderSection()
    expect(screen.getByText(/loading subjects/i)).toBeTruthy()
  })

  it("shows an error state distinct from an empty result", () => {
    mockQuery = { isPending: false, isError: true, isSuccess: false }
    renderSection()
    expect(screen.getByText(/couldn't load subjects/i)).toBeTruthy()
    expect(screen.queryByText(/no durable subjects/i)).toBeNull()
  })
})
