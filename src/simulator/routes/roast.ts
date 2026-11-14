/**
 * POST /api/v5/roast for the simulator persona. Receipts point at the memories
 * below, which memoryFixtures.ts registers, so tapping a receipt opens the
 * same memory in the memory viewer. Every receipt here is a real fixture
 * memory: the mock keeps the integrity rule the backend enforces.
 */
import type { Memory } from "@/types/memory"
import { makeSimulatorMemory } from "../mockChatState"
import { failure, reply, route } from "./router"

type Fixture = {
  id: string
  prompt: string
  response: string
  at: string
  source: string
  sensitive?: boolean
}

const fixtures: Fixture[] = [
  {
    id: "sim-roast-checklist",
    prompt: "Rewrite the launch checklist again, this time sorted by owner.",
    response:
      "Sorted by owner: design has six items, engineering has nine and you have four, two of them about the checklist.",
    at: "2026-02-03T16:20:00.000Z",
    source: "chat",
  },
  {
    id: "sim-roast-checklist-2",
    prompt:
      "Turn the launch checklist into a kanban board, then back into a list.",
    response:
      "Done. The board had three columns and the list has the same 19 items in the original order.",
    at: "2026-04-18T09:05:00.000Z",
    source: "chat",
  },
  {
    id: "sim-roast-pricing",
    prompt:
      "Give me twelve new names for the Pro tier. None of the last batch felt right.",
    response:
      "Twelve options, from Studio to Atelier. Plus is still the clearest name of the set.",
    at: "2026-03-09T21:40:00.000Z",
    source: "slack",
  },
  {
    id: "sim-roast-garden",
    prompt:
      "Make a planting calendar for my two cedar beds. Color code it by week.",
    response:
      "Calendar ready with twelve colors for two beds: peas and lettuce in April, peppers and squash after mid-May.",
    at: "2026-01-22T18:10:00.000Z",
    source: "chat",
  },
  {
    id: "sim-roast-basil",
    prompt: "Remind me to water the basil. Third reminder this week, I know.",
    response: "Reminder set for 7 pm. I let the basil know.",
    at: "2026-05-30T07:45:00.000Z",
    source: "telegram",
  },
  {
    id: "sim-roast-newsletters",
    prompt:
      "Summarize my unread newsletters so I can decide which ones to unsubscribe from.",
    response:
      "Summaries for 23 newsletters. You marked all 23 as worth keeping.",
    at: "2026-06-11T12:30:00.000Z",
    source: "email",
  },
  {
    id: "sim-roast-5k",
    prompt: "Build me a 5k training plan starting Monday.",
    response:
      "Eight weeks, three runs a week, starting with run one and walk one intervals.",
    at: "2026-03-30T06:15:00.000Z",
    source: "chat",
  },
  {
    id: "sim-roast-5k-2",
    prompt:
      "Move the 5k plan start to next Monday. This week got away from me.",
    response: "Moved. Week one now starts April 6.",
    at: "2026-04-05T20:50:00.000Z",
    source: "telegram",
  },
  {
    id: "sim-roast-meeting",
    prompt: "Set up a meeting to plan the Q3 roadmap planning meeting.",
    response:
      "A 30 minute prep session on Tuesday for the 90 minute planning session on Thursday.",
    at: "2026-08-14T15:00:00.000Z",
    source: "agent",
  },
  {
    id: "sim-roast-tabs",
    prompt: "Save these 41 browser tabs as reading for later.",
    response: "Saved 41 tabs to a Reading folder.",
    at: "2026-09-05T23:10:00.000Z",
    source: "chat",
  },
  {
    id: "sim-roast-sauces",
    prompt:
      "Rank my three pasta sauces again. Last month's ranking is out of date.",
    response:
      "Marinara first, brown-butter sage second, vodka sauce third. Same order as last month.",
    at: "2026-07-02T19:25:00.000Z",
    source: "chat",
  },
  {
    id: "sim-roast-dentist",
    prompt: "Move my dentist appointment again. Fourth time, sorry.",
    response: "Moved to November 20 at 9 am.",
    at: "2026-10-08T08:00:00.000Z",
    source: "chat",
    sensitive: true,
  },
]

/** The roast receipts as memories, so a tapped receipt opens its memory. */
export function simulatorRoastMemories(): Memory[] {
  return fixtures.map((f) =>
    makeSimulatorMemory(f.id, f.prompt, f.response, f.at)
  )
}

const byID = new Map(fixtures.map((f) => [f.id, f]))
const receipt = (id: string) => {
  const f = byID.get(id)!
  return { pairId: f.id, date: f.at, source: f.source, snippet: f.prompt }
}

type JabSpec = { receipts: string[]; text: Record<string, string> }

const SPICY: JabSpec[] = [
  {
    receipts: ["sim-roast-checklist", "sim-roast-checklist-2"],
    text: {
      en: "You rewrote the launch checklist so many times it now needs its own launch checklist.",
      es: "Reescribiste la checklist del lanzamiento tantas veces que ya necesita su propia checklist de lanzamiento.",
      "pt-BR":
        "Você reescreveu o checklist do lançamento tantas vezes que agora ele precisa de um checklist próprio.",
      ko: "런치 체크리스트를 너무 많이 고쳐 써서 이제 체크리스트에도 런치 체크리스트가 필요해요.",
      ja: "ローンチのチェックリストを何度も書き直したせいで、チェックリスト用のチェックリストが必要になりました。",
      ar: "أعدتِ كتابة قائمة الإطلاق مرات كثيرة حتى صارت تحتاج إلى قائمة إطلاق خاصة بها.",
    },
  },
  {
    receipts: ["sim-roast-pricing"],
    text: {
      en: "Twelve new names for the Pro tier and none felt right. The tier is fine. The naming committee of one is the problem.",
      es: "Doce nombres nuevos para el plan Pro y ninguno te convenció. El plan está bien; el problema es el comité de nombres de una sola persona.",
      "pt-BR":
        "Doze nomes novos para o plano Pro e nenhum serviu. O plano está ótimo; o problema é o comitê de nomes de uma pessoa só.",
      ko: "Pro 요금제 이름 후보 열두 개, 마음에 드는 건 하나도 없음. 요금제는 멀쩡해요. 문제는 1인 작명 위원회예요.",
      ja: "Proプランの新しい名前を12個出して、どれもしっくりこない。プランは悪くない。問題は一人きりの命名委員会です。",
      ar: "اثنا عشر اسمًا جديدًا لباقة Pro ولم يعجبك أي منها. الباقة بخير، المشكلة في لجنة التسمية المكونة من شخص واحد.",
    },
  },
  {
    receipts: ["sim-roast-garden", "sim-roast-basil"],
    text: {
      en: "You color coded a planting calendar for two garden beds, then needed three reminders in one week to water the basil.",
      es: "Hiciste un calendario de siembra con colores para dos bancales y luego necesitaste tres recordatorios en una semana para regar la albahaca.",
      "pt-BR":
        "Você fez um calendário de plantio colorido para dois canteiros e depois precisou de três lembretes numa semana para regar o manjericão.",
      ko: "화단 두 개짜리 파종 달력은 색깔별로 정리해 놓고, 바질 물 주기는 일주일에 알림 세 번이 필요했죠.",
      ja: "花壇ふたつのために色分けした植え付けカレンダーを作ったのに、バジルの水やりは一週間にリマインダー3回。",
      ar: "صنعتِ تقويم زراعة ملوّنًا لحوضين فقط، ثم احتجتِ إلى ثلاثة تذكيرات في أسبوع واحد لسقي الريحان.",
    },
  },
  {
    receipts: ["sim-roast-newsletters"],
    text: {
      en: "You asked for newsletter summaries to decide what to unsubscribe from. Final count: zero unsubscribed, 23 kept.",
      es: "Pediste resúmenes de newsletters para decidir de cuáles darte de baja. Resultado: cero bajas, 23 conservadas.",
      "pt-BR":
        "Você pediu resumos das newsletters para decidir quais cancelar. Placar final: zero canceladas, 23 mantidas.",
      ko: "구독 취소할 뉴스레터를 고르려고 요약을 부탁했죠. 최종 결과: 취소 0개, 유지 23개.",
      ja: "購読解除するニュースレターを選ぶために要約を頼んだ結果、解除ゼロ、継続23件。",
      ar: "طلبتِ ملخصات للنشرات البريدية لتقرري أيها تلغين. النتيجة: صفر إلغاء، و23 نشرة باقية.",
    },
  },
  {
    receipts: ["sim-roast-5k", "sim-roast-5k-2"],
    text: {
      en: "Your 5k plan has started on two different Mondays. Neither Monday involved running.",
      es: "Tu plan de 5 km ha empezado en dos lunes distintos. Ninguno de los dos incluyó correr.",
      "pt-BR":
        "Seu plano de 5 km já começou em duas segundas-feiras diferentes. Nenhuma delas teve corrida.",
      ko: "5km 훈련 계획은 벌써 두 번의 월요일에 시작했어요. 두 월요일 모두 달리기는 없었고요.",
      ja: "5kmの練習プランは、もう二回も月曜日にスタートしています。どちらの月曜日も走っていません。",
      ar: "خطة الخمسة كيلومترات بدأت في يومي اثنين مختلفين، ولم يتضمن أي منهما أي جري.",
    },
  },
  {
    receipts: ["sim-roast-meeting"],
    text: {
      en: "You booked a meeting to plan the planning meeting. Somewhere a calendar is filing a complaint.",
      es: "Agendaste una reunión para planear la reunión de planificación. En algún lugar, un calendario está presentando una queja.",
      "pt-BR":
        "Você marcou uma reunião para planejar a reunião de planejamento. Em algum lugar, uma agenda está abrindo uma reclamação.",
      ko: "기획 회의를 기획하는 회의를 잡았어요. 어딘가에서 캘린더가 민원을 넣고 있을 거예요.",
      ja: "企画会議を企画するための会議を入れましたね。どこかでカレンダーが苦情を申し立てています。",
      ar: "حجزتِ اجتماعًا للتخطيط لاجتماع التخطيط. في مكان ما، يقدّم تقويم شكوى رسمية.",
    },
  },
  {
    receipts: ["sim-roast-tabs"],
    text: {
      en: "41 tabs saved for later. Nobody has told later.",
      es: "41 pestañas guardadas para después. A después nadie le avisó.",
      "pt-BR": "41 abas salvas para depois. Ninguém avisou o depois.",
      ko: "나중에 읽을 탭 41개 저장 완료. '나중'은 아직 연락을 못 받았대요.",
      ja: "あとで読むタブを41個保存。「あとで」にはまだ誰も伝えていません。",
      ar: "41 تبويبًا محفوظة لوقت لاحق. لم يُبلَّغ الوقت اللاحق بعد.",
    },
  },
]

const GENTLE_EN = [
  "The launch checklist has had more makeovers than most apps. It looks great every time.",
  "Twelve names for one tier. The Pro plan is lucky to be loved this much.",
  "A color coded calendar for two garden beds is adorable. The basil would like a word about the reminders.",
  "You read every newsletter summary and kept all 23. Loyal to a fault.",
  "The 5k plan is ready whenever you are. It has been ready since March.",
  "A meeting to prepare for a meeting means nobody walks in unprepared. Thorough.",
  "41 tabs saved for later shows real optimism about later.",
]

const UNHINGED_EN = [
  "You have rewritten the launch checklist so often that archaeologists will one day date your company by its strata of checklists.",
  "Twelve names for the Pro tier. At this rate the tier will get a middle name, a nickname and a witness protection identity.",
  "You built a twelve color planting calendar for two beds, and the basil still had to be reminded three times like a teenager with a curfew.",
  "You summarized 23 newsletters to unsubscribe and kept all 23. The newsletters have started a support group in your honor.",
  "Your 5k plan has launched on two Mondays and zero runs. It is now technically a calendar art project.",
  "A meeting to plan the planning meeting. One more layer and the calendar achieves consciousness and resigns.",
  "41 tabs saved for later. Your browser is no longer a browser. It is a museum of things you will read in your next life.",
]

const SENSITIVE_JAB: JabSpec = {
  receipts: ["sim-roast-dentist"],
  text: {
    en: "Four dentist reschedules. At this point the dentist is the one avoiding you.",
  },
}

function jabsFor(
  intensity: string,
  language: string,
  includeSensitive: boolean
) {
  const specs = includeSensitive ? [...SPICY.slice(0, 6), SENSITIVE_JAB] : SPICY
  return specs.map((spec, i) => {
    const english = spec.text.en
    let text = spec.text[language] ?? english
    if (language === "en" && spec !== SENSITIVE_JAB) {
      if (intensity === "gentle") text = GENTLE_EN[i]
      if (intensity === "unhinged") text = UNHINGED_EN[i]
    }
    return { n: i + 1, text, receipts: spec.receipts.map(receipt) }
  })
}

export const roastRoutes = [
  route("POST", "/api/v5/roast", ({ body }) => {
    const intensity = String(body.intensity ?? "")
    const language = String(body.language ?? "")
    if (!["gentle", "spicy", "unhinged"].includes(intensity) || !language)
      return failure(400, "Choose an intensity and a language for your roast.")
    const includeSensitive = body.includeSensitive === true
    return reply({
      intensity,
      language,
      jabs: jabsFor(intensity, language, includeSensitive),
      sampled: 36,
      withheld: includeSensitive ? 0 : 3,
      // One jab the model wrote cited a memory outside the sample, so the
      // server cut it. The UI says so.
      dropped: 1,
      generatedAt: new Date().toISOString(),
    })
  }),
]
