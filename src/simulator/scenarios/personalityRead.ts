/**
 * `?scenario=personality-read`: Maya's account before Ditto has read her
 * personality, for the "An assistant that adapts to how you work" demo
 * (.ditto/videos/personality-read).
 *
 * Memories → Insights → Personality starts empty, with Start Analysis. The
 * POST starts a job that reports `processing` for a few seconds and then
 * `completed`, after which the assessments endpoint returns three completed
 * assessments. Every shape mirrors the backend:
 *
 * - job-status and rate-limit: pkg/api/v4/personality.go
 *   (personalityJobStatusFromSnapshot, personalityRateLimitFromSnapshot):
 *   "none" with canRun before the first run; "processing" blocks a retry
 *   without consuming the cooldown; afterwards the 24 h cooldown counts down.
 * - results: pkg/services/personality/service.go (calculateBigFive,
 *   calculateMBTI, calculateDISC), scored here from the answers below with
 *   the same rules, over the first 20 questions of each bank in
 *   pkg/services/personality/assessments/*.json, question text verbatim.
 * - Instructions & style: pkg/services/instructions/service.go
 *   withPersonality, a live "Personality profile" extension (origin
 *   "personality") holding the compact results as JSON.
 *
 * The profile is high conscientiousness and low agreeableness, so the chat
 * turn answers briefly and directly.
 */
import type { InstructionView } from "@/api/instructionExtensions"
import type { PromptOptions } from "../streams/simulatePrompt"
import { simulatorScenario } from "../simulatorScenario"
import { streamChunks } from "../streams/streamChunks"

export const isPersonalityReadScenario = () =>
  simulatorScenario() === "personality-read"

/**
 * Maya's saved conversations: above the 30 the Personality tab needs before
 * it offers Start Analysis.
 */
export const PERSONALITY_READ_CONVERSATIONS = 48

/** How long a started run reports `processing` before it completes. */
export const PERSONALITY_READ_JOB_MS = 9000

type Answer = { id: number; value: number; justification: string }
type Question = {
  id: number
  dimension: string
  direction: string
  text: string
}

const BIG_FIVE_DIMENSIONS: Record<string, string> = {
  openness: "Openness to Experience",
  conscientiousness: "Conscientiousness",
  extraversion: "Extraversion",
  agreeableness: "Agreeableness",
  neuroticism: "Neuroticism",
}
const BIG_FIVE_DESCRIPTIONS: Record<string, string> = {
  openness:
    "Measures creativity, curiosity, and preference for variety versus routine and familiarity",
  conscientiousness:
    "Measures organization, responsibility, and self-discipline versus spontaneity and flexibility",
  extraversion:
    "Measures sociability, assertiveness, and energy around others versus preference for solitude and reflection",
  agreeableness:
    "Measures compassion, cooperation, and consideration for others versus competition and skepticism",
  neuroticism:
    "Measures emotional stability, resilience to stress, and anxiety levels",
}

const q = (
  id: number,
  dimension: string,
  direction: string,
  text: string
): Question => ({ id, dimension, direction, text })

const BIG_FIVE_QUESTIONS: Question[] = [
  q(1, "extraversion", "positive", "I am the life of the party."),
  q(2, "agreeableness", "positive", "I sympathize with others' feelings."),
  q(3, "conscientiousness", "positive", "I get chores done right away."),
  q(4, "neuroticism", "positive", "I have frequent mood swings."),
  q(5, "openness", "positive", "I have a vivid imagination."),
  q(6, "extraversion", "negative", "I don't talk a lot."),
  q(
    7,
    "agreeableness",
    "negative",
    "I am not interested in other people's problems."
  ),
  q(
    8,
    "conscientiousness",
    "negative",
    "I often forget to put things back in their proper place."
  ),
  q(9, "neuroticism", "negative", "I am relaxed most of the time."),
  q(10, "openness", "negative", "I am not interested in abstract ideas."),
  q(
    11,
    "extraversion",
    "positive",
    "I start conversations with strangers easily."
  ),
  q(
    12,
    "agreeableness",
    "positive",
    "I believe people should generally be trusted."
  ),
  q(13, "conscientiousness", "positive", "I pay attention to details."),
  q(14, "neuroticism", "positive", "I worry about things frequently."),
  q(
    15,
    "openness",
    "positive",
    "I enjoy trying new and unfamiliar activities."
  ),
  q(
    16,
    "extraversion",
    "negative",
    "I prefer to be alone rather than in large groups."
  ),
  q(
    17,
    "agreeableness",
    "negative",
    "I can be indifferent to others' feelings at times."
  ),
  q(18, "conscientiousness", "negative", "I leave my belongings around."),
  q(19, "neuroticism", "negative", "I rarely feel anxious or fearful."),
  q(
    20,
    "openness",
    "negative",
    "I prefer routine and familiarity over novelty and change."
  ),
]

// Ditto's answers on Maya's behalf, from what it has learned in her chats.
const BIG_FIVE_ANSWERS: Answer[] = [
  {
    id: 1,
    value: 2,
    justification:
      "You'd rather leave a team dinner early to get your long run in. You talk about small groups, not big crowds.",
  },
  {
    id: 2,
    value: 2,
    justification:
      "When a teammate's review slipped, you asked for a new date, not how they were doing. You go straight to the fix.",
  },
  {
    id: 3,
    value: 4,
    justification:
      "You clear your inbox and your task list before Friday, and you ask for checklists rather than brainstorms.",
  },
  {
    id: 4,
    value: 1,
    justification:
      "Your tone stays level, even in the week a launch moved twice.",
  },
  {
    id: 5,
    value: 4,
    justification:
      "You sketch three directions for every new screen before picking one.",
  },
  {
    id: 6,
    value: 3,
    justification: "You speak up in design reviews but keep it short.",
  },
  {
    id: 7,
    value: 4,
    justification:
      "You've asked me to skip the small talk and the reassurance more than once.",
  },
  {
    id: 8,
    value: 1,
    justification:
      "Your marathon plan is tracked to the day, and every design file is named and versioned.",
  },
  {
    id: 9,
    value: 4,
    justification:
      "You took a missed race-pace workout in stride and moved it to Thursday.",
  },
  {
    id: 10,
    value: 2,
    justification:
      "You enjoy talking through why a design system works, not only how.",
  },
  {
    id: 11,
    value: 2,
    justification:
      "You prepare a list of questions before meeting someone new.",
  },
  {
    id: 12,
    value: 2,
    justification:
      "You check the numbers yourself before you quote a vendor's claim.",
  },
  {
    id: 13,
    value: 5,
    justification:
      "You caught a 2 px misalignment in a review that three people had approved.",
  },
  {
    id: 14,
    value: 2,
    justification: "You plan for risks, then stop thinking about them.",
  },
  {
    id: 15,
    value: 4,
    justification:
      "You signed up for Spanish lessons and a new trail race this year.",
  },
  {
    id: 16,
    value: 4,
    justification: "You protect your Saturday mornings for running alone.",
  },
  {
    id: 17,
    value: 4,
    justification: "You want the verdict first and the cushioning left out.",
  },
  {
    id: 18,
    value: 1,
    justification: "Your race kit is packed the night before, every time.",
  },
  {
    id: 19,
    value: 4,
    justification: "You describe race mornings as calm, not nervous.",
  },
  {
    id: 20,
    value: 3,
    justification:
      "You like a fixed training routine but change routes for variety.",
  },
]

const MBTI_QUESTIONS: Question[] = [
  q(
    1,
    "ei",
    "e",
    "At a party, you usually interact with many, including strangers"
  ),
  q(2, "sn", "n", "You often think about humankind and its destiny"),
  q(
    3,
    "sn",
    "s",
    "You tend to rely on your experience rather than theoretical alternatives"
  ),
  q(4, "ei", "i", "It's difficult to get you excited"),
  q(
    5,
    "tf",
    "t",
    "You prefer to make decisions based on facts rather than feelings"
  ),
  q(6, "tf", "f", "You value harmony and consensus over logical correctness"),
  q(
    7,
    "jp",
    "j",
    "You prefer to have a detailed plan rather than leave things open"
  ),
  q(
    8,
    "jp",
    "p",
    "You feel more comfortable in a spontaneous setting than in a structured one"
  ),
  q(
    9,
    "ei",
    "i",
    "After prolonged socializing, you feel you need to get away and be alone"
  ),
  q(
    10,
    "sn",
    "n",
    "You see possibilities everywhere and can quickly think of multiple solutions to a problem"
  ),
  q(
    11,
    "ei",
    "e",
    "You prefer talking to many different people at parties rather than having deep conversations with just a few"
  ),
  q(12, "sn", "s", "You focus more on details than the big picture"),
  q(
    13,
    "tf",
    "t",
    "You tend to analyze problems logically rather than considering how solutions affect people"
  ),
  q(
    14,
    "jp",
    "p",
    "You like to keep your options open and are uncomfortable with definite decisions"
  ),
  q(
    15,
    "ei",
    "i",
    "You find it draining to be in highly social environments for extended periods"
  ),
  q(
    16,
    "sn",
    "n",
    "You are interested in abstract theories and ideas more than concrete facts"
  ),
  q(
    17,
    "tf",
    "f",
    "When making a decision, you consider people's feelings and needs as the most important factor"
  ),
  q(18, "jp", "j", "You prefer to plan your activities and stick to the plan"),
  q(
    19,
    "ei",
    "e",
    "You often take initiative in social situations and introduce people to each other"
  ),
  q(
    20,
    "sn",
    "s",
    "You prefer jobs that require precise attention to concrete details over those involving abstract concepts"
  ),
]

const MBTI_ANSWERS: Answer[] = [
  {
    id: 1,
    value: 2,
    justification:
      "At events you stick with the two or three people you came to see.",
  },
  {
    id: 2,
    value: 2,
    justification: "Your questions stay on this quarter's roadmap.",
  },
  {
    id: 3,
    value: 4,
    justification: "You trust your own split times over a new training theory.",
  },
  {
    id: 4,
    value: 4,
    justification: "You react to good news with a plan for the next step.",
  },
  {
    id: 5,
    value: 5,
    justification:
      "You asked for the data behind every option before choosing a venue.",
  },
  {
    id: 6,
    value: 1,
    justification: "You'd rather be right than agreeable in a design review.",
  },
  {
    id: 7,
    value: 5,
    justification: "Your trips have day-by-day plans, booked weeks ahead.",
  },
  {
    id: 8,
    value: 1,
    justification:
      "You moved a loose brainstorm into an agenda with time boxes.",
  },
  {
    id: 9,
    value: 4,
    justification:
      "After a conference day you skip the afterparty to recharge.",
  },
  {
    id: 10,
    value: 4,
    justification:
      "You usually come to me with two or three ways to solve a problem.",
  },
  {
    id: 11,
    value: 2,
    justification: "You prefer one long conversation to working the room.",
  },
  {
    id: 12,
    value: 5,
    justification: "You ask about the exact spacing, not the general feel.",
  },
  {
    id: 13,
    value: 4,
    justification: "You weigh options on cost and time first.",
  },
  {
    id: 14,
    value: 3,
    justification: "You decide quickly but keep one fallback.",
  },
  {
    id: 15,
    value: 4,
    justification: "Long offsites leave you wanting a quiet evening.",
  },
  {
    id: 16,
    value: 2,
    justification: "You'd rather see a worked example than a framework.",
  },
  {
    id: 17,
    value: 3,
    justification: "You consider the team, but the facts lead.",
  },
  {
    id: 18,
    value: 5,
    justification: "Your training block runs to the plan, week by week.",
  },
  {
    id: 19,
    value: 4,
    justification:
      "You introduced two colleagues who should work together last month.",
  },
  {
    id: 20,
    value: 4,
    justification: "You like owning the precise specs of a component.",
  },
]

const DISC_DIMENSIONS: Record<string, string> = {
  d: "Dominance",
  i: "Influence",
  s: "Steadiness",
  c: "Conscientiousness",
}
const DISC_QUESTIONS: Question[] = [
  q(
    1,
    "d",
    "positive",
    "I tend to be direct and straightforward when expressing my opinions."
  ),
  q(
    2,
    "i",
    "positive",
    "I enjoy meeting new people and engaging in conversations."
  ),
  q(
    3,
    "s",
    "positive",
    "I prefer working in a stable, predictable environment."
  ),
  q(4, "c", "positive", "I pay close attention to details and accuracy."),
  q(
    5,
    "d",
    "positive",
    "When faced with a challenge, I prefer to take immediate action."
  ),
  q(6, "i", "positive", "I am often described as enthusiastic and optimistic."),
  q(7, "s", "positive", "I prefer to work at a steady, methodical pace."),
  q(8, "c", "positive", "I follow rules and procedures carefully."),
  q(
    9,
    "d",
    "positive",
    "I am comfortable taking risks and making quick decisions."
  ),
  q(
    10,
    "i",
    "positive",
    "I enjoy working in teams and collaborative environments."
  ),
  q(
    11,
    "d",
    "positive",
    "I tend to be assertive and focus on the bottom line."
  ),
  q(
    12,
    "i",
    "positive",
    "I am naturally persuasive and can easily convince others."
  ),
  q(13, "s", "positive", "I value harmony and cooperation in the workplace."),
  q(
    14,
    "c",
    "positive",
    "I prefer tasks that involve precision and analytical thinking."
  ),
  q(
    15,
    "d",
    "positive",
    "I tend to challenge established methods and suggest new approaches."
  ),
  q(
    16,
    "i",
    "positive",
    "I find it easy to network and build relationships with others."
  ),
  q(
    17,
    "s",
    "positive",
    "I prefer to work in supportive, collaborative environments."
  ),
  q(
    18,
    "c",
    "positive",
    "I like to gather all relevant information before making a decision."
  ),
  q(
    19,
    "d",
    "positive",
    "I focus on achieving results and overcoming obstacles quickly."
  ),
  q(
    20,
    "i",
    "positive",
    "I enjoy motivating and inspiring others to achieve their goals."
  ),
]

const DISC_ANSWERS: Answer[] = [
  {
    id: 1,
    value: 5,
    justification:
      "You told a vendor their timeline wouldn't work, in the first sentence.",
  },
  { id: 2, value: 2, justification: "You'd rather prepare than mingle." },
  {
    id: 3,
    value: 3,
    justification: "You like a steady week but handle a reshuffle fine.",
  },
  {
    id: 4,
    value: 5,
    justification: "You proofread every spec twice before it goes out.",
  },
  {
    id: 5,
    value: 3,
    justification:
      "When a launch slipped, you rewrote the plan that afternoon.",
  },
  {
    id: 6,
    value: 2,
    justification: "You describe yourself as realistic rather than upbeat.",
  },
  {
    id: 7,
    value: 3,
    justification: "Your training is steady; your work weeks less so.",
  },
  {
    id: 8,
    value: 5,
    justification: "You follow your team's review checklist to the letter.",
  },
  {
    id: 9,
    value: 2,
    justification: "You hold off on a call until the numbers are in.",
  },
  {
    id: 10,
    value: 3,
    justification: "You like small teams with clear owners.",
  },
  {
    id: 11,
    value: 3,
    justification: "You ask what a change costs before anything else.",
  },
  { id: 12, value: 2, justification: "You persuade with data, not charm." },
  {
    id: 13,
    value: 2,
    justification: "You'd rather settle a disagreement than smooth it over.",
  },
  {
    id: 14,
    value: 5,
    justification: "You volunteered for the accessibility audit.",
  },
  {
    id: 15,
    value: 3,
    justification: "You question a process when it slows the team down.",
  },
  {
    id: 16,
    value: 2,
    justification: "Networking events are not on your calendar.",
  },
  {
    id: 17,
    value: 2,
    justification: "You work best with a clear brief and room to focus.",
  },
  {
    id: 18,
    value: 5,
    justification: "You compared five running watches before buying one.",
  },
  {
    id: 19,
    value: 3,
    justification: "You track your goals by outcome, not effort.",
  },
  {
    id: 20,
    value: 2,
    justification: "You lead by example more than by pep talk.",
  },
]

const withQuestions = (answers: Answer[], questions: Question[]) =>
  answers.map((a) => ({
    justification: a.justification,
    question: questions.find((x) => x.id === a.id)?.text ?? "",
    id: a.id,
    value: a.value,
  }))

const round = (n: number, places: number) =>
  Math.round(n * 10 ** places) / 10 ** places

// calculateBigFive: reverse-scored negatives, averaged per dimension.
export function bigFiveResults() {
  const dims: Record<string, { score: number; count: number }> = {}
  for (const a of BIG_FIVE_ANSWERS) {
    const question = BIG_FIVE_QUESTIONS.find((x) => x.id === a.id)!
    const d = (dims[question.dimension] ??= { score: 0, count: 0 })
    d.score += question.direction === "negative" ? 6 - a.value : a.value
    d.count++
  }
  const dimension_scores: Record<
    string,
    { name: string; score: number; level: string }
  > = {}
  const descriptions: string[] = []
  for (const id of Object.keys(BIG_FIVE_DIMENSIONS)) {
    const d = dims[id]
    const avg = round(d.score / d.count, 2)
    const level = avg < 2.5 ? "low" : avg >= 3.5 ? "high" : "moderate"
    dimension_scores[id] = { name: BIG_FIVE_DIMENSIONS[id], score: avg, level }
    descriptions.push(
      `${BIG_FIVE_DIMENSIONS[id]}: ${level} (${avg.toFixed(2)}) - ${BIG_FIVE_DESCRIPTIONS[id]}`
    )
  }
  return {
    dimension_scores,
    summary: "Your Big Five personality profile:",
    descriptions,
  }
}

// calculateMBTI: each answer adds to its pole (value >= 3) or the opposite.
export function mbtiResults() {
  const opposite: Record<string, string> = {
    e: "i",
    i: "e",
    s: "n",
    n: "s",
    t: "f",
    f: "t",
    j: "p",
    p: "j",
  }
  const dims: Record<string, Record<string, number>> = {
    ei: { e: 0, i: 0 },
    sn: { n: 0, s: 0 },
    tf: { f: 0, t: 0 },
    jp: { j: 0, p: 0 },
  }
  for (const a of MBTI_ANSWERS) {
    const question = MBTI_QUESTIONS.find((x) => x.id === a.id)!
    const dim = dims[question.dimension]
    if (a.value >= 3) dim[question.direction] += a.value - 2
    else dim[opposite[question.direction]] += 3 - a.value
  }
  let type = ""
  const dimension_details: Record<
    string,
    { preference: string; strength: number }
  > = {}
  for (const id of ["ei", "sn", "tf", "jp"]) {
    const [k0, k1] = Object.keys(dims[id]).sort()
    const s = dims[id]
    const total = s[k0] + s[k1]
    const pref = total === 0 || s[k0] > s[k1] ? k0 : k1
    const strength = total === 0 ? 50 : (s[pref] / total) * 100
    type += pref.toUpperCase()
    dimension_details[id] = {
      preference: pref.toUpperCase(),
      strength: round(strength, 1),
    }
  }
  const descriptions: Record<string, string> = {
    ISTJ: "Practical, fact-minded, reliable, serious, orderly, can be dependable through taking responsibility.",
    INTJ: "Independent, original, critical, determined, develops clear visions, analytical mind.",
    ESTJ: "Organized, practical, realistic, systematic, detail-oriented, values tradition and stability.",
  }
  return {
    personality_type: type,
    type_description:
      descriptions[type] ?? "A unique combination of personality preferences.",
    dimension_details,
  }
}

// calculateDISC: summed values per style; the top two are primary/secondary.
export function discResults() {
  const descs: Record<string, string> = {
    d: "You are direct, forceful, and focused on results. You tend to be decisive and enjoy taking on challenges.",
    i: "You are enthusiastic, optimistic, and people-focused. You enjoy social interactions and motivating others.",
    s: "You are steady, patient, and reliable. You value cooperation, sincerity, and maintaining stability.",
    c: "You are precise, analytical, and focused on quality. You value accuracy and following established procedures.",
  }
  const sums: Record<string, number> = { d: 0, i: 0, s: 0, c: 0 }
  for (const a of DISC_ANSWERS) {
    const question = DISC_QUESTIONS.find((x) => x.id === a.id)!
    sums[question.dimension] += a.value
  }
  const sorted = Object.keys(sums).sort((a, b) => sums[b] - sums[a])
  const total = sorted.reduce((n, id) => n + sums[id], 0)
  const dimension_scores: Record<
    string,
    { name: string; score: number; percentage: number }
  > = {}
  for (const id of sorted)
    dimension_scores[id] = {
      name: DISC_DIMENSIONS[id],
      score: sums[id],
      percentage: round((sums[id] / total) * 100, 1),
    }
  const [p, s] = sorted
  const lowerFirst = (text: string) =>
    text.charAt(0).toLowerCase() + text.slice(1)
  return {
    profile_summary: `Primary style: ${DISC_DIMENSIONS[p]} with Secondary style: ${DISC_DIMENSIONS[s]}`,
    profile_description: `You primarily ${lowerFirst(descs[p].slice(8))} While also showing tendencies to ${lowerFirst(descs[s].slice(8))}`,
    dimension_scores,
    primary_style: { id: p, name: DISC_DIMENSIONS[p], description: descs[p] },
    secondary_style: { id: s, name: DISC_DIMENSIONS[s], description: descs[s] },
  }
}

// --- The run ------------------------------------------------------------------

let startedAt: number | null = null

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z")
const completedAt = () =>
  startedAt === null ? null : startedAt + PERSONALITY_READ_JOB_MS
const completed = () => {
  const done = completedAt()
  return done !== null && Date.now() >= done
}

/** POST /personality/assessment (pkg/api/v4/personality.go TriggerPersonalityAssessment). */
export function startPersonalityReadJob() {
  const done = completedAt()
  if (done !== null && completed() && Date.now() < done + 24 * 3600_000) {
    return {
      success: false,
      message: "Personality assessment rate limited",
      jobId: "sim-personality-read-job",
      status: "rate_limited",
    }
  }
  if (startedAt === null || completed()) startedAt = Date.now()
  return {
    success: true,
    message: "Personality assessment started",
    jobId: "sim-personality-read-job",
    status: "processing",
  }
}

export function personalityReadJobStatus(userId: string) {
  if (startedAt === null) return { status: { userId, status: "none" } }
  if (!completed())
    return {
      status: {
        userId,
        status: "processing",
        messageCount: PERSONALITY_READ_CONVERSATIONS,
        startedAt: iso(startedAt),
      },
    }
  return {
    status: {
      userId,
      status: "completed",
      lastAssessmentTime: iso(completedAt()!),
      messageCount: PERSONALITY_READ_CONVERSATIONS,
      startedAt: iso(startedAt),
      completedAt: iso(completedAt()!),
    },
  }
}

export function personalityReadRateLimit() {
  if (startedAt === null)
    return { rateLimit: { canRun: true, hoursRemaining: 0 } }
  if (!completed()) return { rateLimit: { canRun: false, hoursRemaining: 0 } }
  const done = completedAt()!
  const hoursRemaining = (done + 24 * 3600_000 - Date.now()) / 3600_000
  return {
    rateLimit: {
      canRun: hoursRemaining <= 0,
      lastAssessmentTime: iso(done),
      hoursRemaining: Math.max(hoursRemaining, 0),
    },
  }
}

const assessment = (
  id: string,
  name: string,
  description: string,
  answers: ReturnType<typeof withQuestions>,
  results: unknown
) => ({
  assessmentId: id,
  sessionId: `sim-personality-read-${id}`,
  updatedAt: iso(completedAt()!),
  data: {
    assessment_id: id,
    session_id: `sim-personality-read-${id}`,
    name,
    description,
    completed_at: iso(completedAt()!),
    completed: true,
    started_at: Math.floor(startedAt! / 1000),
    questions_answered: answers.length,
    answers,
    results,
  },
})

/** GET /personality/assessments: nothing until the run completes. */
export function personalityReadAssessments() {
  if (!completed()) return []
  return [
    assessment(
      "big-five",
      "Big Five Personality Test",
      "The Big Five personality traits, also known as the five-factor model (FFM), measures five key dimensions of personality: Openness, Conscientiousness, Extraversion, Agreeableness, and Neuroticism (OCEAN).",
      withQuestions(BIG_FIVE_ANSWERS, BIG_FIVE_QUESTIONS),
      bigFiveResults()
    ),
    assessment(
      "disc",
      "DISC Assessment",
      "The DISC assessment measures four primary behavioral styles: Dominance, Influence, Steadiness, and Conscientiousness, to understand how people respond to challenges, interact with others, handle tasks, and follow rules.",
      withQuestions(DISC_ANSWERS, DISC_QUESTIONS),
      discResults()
    ),
    assessment(
      "mbti",
      "Myers-Briggs Type Indicator (MBTI)",
      "The MBTI assessment categorizes people into 16 personality types based on preferences across four dichotomies: Extraversion/Introversion, Sensing/Intuition, Thinking/Feeling, and Judging/Perceiving.",
      withQuestions(MBTI_ANSWERS, MBTI_QUESTIONS),
      mbtiResults()
    ),
  ]
}

/** withPersonality's live extension, once the run has completed. */
export function withPersonalityReadExtension(
  view: InstructionView
): InstructionView {
  if (!isPersonalityReadScenario() || !completed()) return view
  if (view.settings.extensions.some((e) => e.key === "personality")) return view
  const big = bigFiveResults()
  const disc = discResults()
  const mbti = mbtiResults()
  // Go marshals map keys in sorted order: big-five, disc, mbti.
  const compact = {
    "big-five": { dimensionScores: big.dimension_scores, summary: big.summary },
    disc: {
      dimensionScores: disc.dimension_scores,
      primaryStyle: disc.primary_style,
      secondaryStyle: disc.secondary_style,
      profileSummary: disc.profile_summary,
    },
    mbti: {
      dimensionDetails: mbti.dimension_details,
      personalityType: mbti.personality_type,
    },
  }
  const extension = {
    key: "personality",
    title: "Personality profile",
    text: JSON.stringify(compact),
    enabled: true,
    origin: "personality" as const,
    updatedAt: iso(completedAt()!),
    evidence: null,
  }
  const extensions = [...view.settings.extensions, extension]
  const effective = view.settings.enabled
    ? extensions.filter((e) => e.enabled)
    : []
  return {
    ...view,
    settings: { ...view.settings, extensions },
    effective,
    effectivePrompt: effective.map((e) => e.text).join("\n"),
  }
}

// --- The chat turn ------------------------------------------------------------

const LAUNCH_QUESTION =
  /\blaunch\b.*\b(friday|beta)\b|\b(friday|beta)\b.*\blaunch\b/i

export const PERSONALITY_READ_REPLY =
  "Don't skip the beta.\n\n" +
  "- **Ship Friday:** only if the payment bug is closed by Wednesday.\n" +
  "- **Beta:** five days with your 40 pilot users is enough.\n" +
  "- **Announce Monday:** yes, once beta feedback is in.\n\n" +
  "Decide on the payment bug by Wednesday noon."

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

type RecordTurn = (
  sessionId: PromptOptions["sessionId"],
  input: PromptOptions["input"],
  text: string
) => { id: string }

/** This scenario's chat turn, or undefined to fall through. */
export async function personalityReadTurn(
  opts: PromptOptions,
  inputText: string,
  record: RecordTurn
): Promise<string | undefined> {
  if (
    !isPersonalityReadScenario() ||
    !completed() ||
    !LAUNCH_QUESTION.test(inputText)
  )
    return undefined
  opts.onChatEmote?.({
    mood: "thinking",
    phase: "prompt",
    motion: "",
    confidence: 0.9,
  })
  await pause(900)
  for (const chunk of streamChunks(PERSONALITY_READ_REPLY)) {
    await pause(45)
    opts.textCallback?.(chunk)
  }
  const memory = record(opts.sessionId, opts.input, PERSONALITY_READ_REPLY)
  opts.onPairID?.(memory.id)
  return PERSONALITY_READ_REPLY
}
