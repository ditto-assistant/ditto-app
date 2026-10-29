export const directions = [
  {
    id: "paper-family",
    name: "Paper family",
    line: "The face you know, with a little more you.",
    idea: "Customize Paper Ditto’s accessories and expressions, then watch an agent work and hand off messages.",
    control: "Paper tint · accessory · expression",
    tradeoff:
      "Strongest connection to Ditto today; accessories must stay quiet at small sizes.",
  },
  {
    id: "ascii-heads",
    name: "ASCII heads",
    line: "A familiar face from another era.",
    idea: "Bring the retired landing head’s character-grid rendering into a compact portrait.",
    control: "Ink · head shape · character density",
    tradeoff:
      "Distinctive and nostalgic; fine character texture disappears below 32px.",
  },
  {
    id: "pocket-bot",
    name: "Pocket bots",
    line: "Your own tiny piece of hardware.",
    idea: "Give every agent a different little chassis, screen face and antenna.",
    control: "Shell color · chassis · antenna",
    tradeoff:
      "Very easy to recognize; more explicitly robotic than the existing face.",
  },
  {
    id: "pixel-sprites",
    name: "Pixel pals",
    line: "Small enough to live anywhere.",
    idea: "Build characters from a strict pixel grid, with distinct ears, eyes and feet.",
    control: "Color · silhouette · pixel expression",
    tradeoff:
      "Crisp at tiny sizes; deliberately commits to a game-like personality.",
  },
  {
    id: "soft-pebbles",
    name: "Pebble people",
    line: "A small, soft presence.",
    idea: "Use full, rounded silhouettes and very few facial features.",
    control: "Color · body shape · expression",
    tradeoff:
      "Warm without visual noise; needs a small set of clearly different silhouettes.",
  },
  {
    id: "ink-faces",
    name: "Ink faces",
    line: "A whole personality in a few lines.",
    idea: "Make each agent a single-weight face with its own brows and eye spacing.",
    control: "Ink color · face shape · brows",
    tradeoff:
      "Quietest character direction; differentiation relies on geometry more than color.",
  },
  {
    id: "folded-notes",
    name: "Folded notes",
    line: "A little thought, brought to life.",
    idea: "Turn a folded square of paper into a character with a corner and a face.",
    control: "Paper color · fold · expression",
    tradeoff:
      "Connects to Paper Ditto and memory; can resemble a document icon at 16px.",
  },
  {
    id: "orbitals",
    name: "Orbitals",
    line: "An identity with its own center of gravity.",
    idea: "Let an orbit and a small satellite distinguish a simple central face.",
    control: "Color · orbit angle · satellite",
    tradeoff:
      "Abstract and distinctive; orbit detail needs simplification at the smallest size.",
  },
  {
    id: "totems",
    name: "Little totems",
    line: "Recognize the shape before the name.",
    idea: "Stack two bold geometric pieces into one unmistakable character silhouette.",
    control: "Color · top shape · base shape",
    tradeoff:
      "Strong recognition without color; feels more like a mascot than a face portrait.",
  },
  {
    id: "monograms",
    name: "Living initials",
    line: "A name with a face of its own.",
    idea: "Keep the agent’s initial as its identity and tuck a tiny face into the letter.",
    control: "Color · initial · expression",
    tradeoff:
      "Fits a restrained workspace; repeated initials need an extra shape distinction.",
  },
] as const

export type Direction = (typeof directions)[number]
export type DirectionID = Direction["id"]
export const tones = [
  "tide",
  "signal",
  "vermilion",
  "parchment",
  "carbon",
] as const
export const agents = [
  {
    name: "Atlas",
    role: "Research",
    snippet: "I found three useful sources.",
    initial: "A",
  },
  {
    name: "Scout",
    role: "Discovery",
    snippet: "A few things worth a closer look.",
    initial: "S",
  },
  {
    name: "Cleo",
    role: "Writing",
    snippet: "The opening is ready for your edit.",
    initial: "C",
  },
  {
    name: "Patch",
    role: "Code",
    snippet: "I’ve traced it to the parser.",
    initial: "P",
  },
  {
    name: "Milo",
    role: "Planning",
    snippet: "Your afternoon has room to breathe.",
    initial: "M",
  },
  {
    name: "Nova",
    role: "Ideas",
    snippet: "What if we tried another angle?",
    initial: "N",
  },
] as const
