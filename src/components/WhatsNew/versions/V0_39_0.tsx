import {
  ReleaseNotesContent,
  type Section,
  withReleaseSections,
} from "./VersionTemplate"

export const sections: Section[] = [
  {
    title: "Memory Hub",
    features: [
      {
        type: "new",
        title: "Memories Tab",
        description:
          "A new top-level Memories surface with interactive subtabs — browse your knowledge graph visually, explore subjects, and review AI-generated insight reports.",
      },
      {
        type: "new",
        title: "Knowledge Graph Map",
        description:
          "Interactive visualization of your subject knowledge graph. Pan, zoom, hover, and click to explore topic clusters with Louvain community detection, semantic zoom, and region-based coloring.",
      },
      {
        type: "new",
        title: "Subject Browser",
        description:
          "Click any node on the map to open a reading panel with subject details, connected subjects ranked by relevance (semantic similarity + shared memory count), and a link to drill deeper.",
      },
      {
        type: "new",
        title: "Memory Insights",
        description:
          "On-demand AI-generated insight reports that surface themes, cross-source bridges, and patterns across your memories. Generate up to 10 reports per day with a visual countdown when you hit the cap.",
      },
      {
        type: "new",
        title: "Subject Knowledge Graph (Backend)",
        description:
          "New subject-edge infrastructure powering the Map — semantic similarity and co-occurrence edges between subjects, with a graph API and backfill tooling for existing memories.",
      },
    ],
  },
  {
    title: "Memory Map Features",
    features: [
      {
        type: "new",
        title: "Topic Region Clustering",
        description:
          "Subjects automatically cluster into labeled topic regions using Louvain community detection on semantic and co-occurrence weights. Regions form distinct, color-coded groups on the map.",
      },
      {
        type: "new",
        title: "Edge Filtering",
        description:
          "Filter the map by edge type — All, Similar (semantic), or Shared (co-occurrence) — to explore different relationship dimensions between your subjects.",
      },
      {
        type: "new",
        title: "Layout Modes",
        description:
          "Switch between Organic (force-directed) and Clustered (radial) layouts. The map scales to 1000+ subjects with level-of-detail rendering and progressive label display.",
      },
      {
        type: "improved",
        title: "Focus & Context",
        description:
          "Hovering or selecting a subject highlights its neighborhood and dims unconnected nodes. Search matches center the camera and spotlight results in real time.",
      },
    ],
  },
]

const V0_39_0 = withReleaseSections(
  () => <ReleaseNotesContent sections={sections} version="0.39.0" />,
  sections
)

export default V0_39_0
