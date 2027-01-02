/**
 * The real question texts as learners see them (content/kru/questions), with the เฉลย rows
 * (แนวคิด, วิธีทำ, คำนวณ) that the CMS records do not hold yet.
 */
export type BankQuestion = {
  id: string
  subjectId: string
  topicId: string
  prompt: string
  passage?: string
  choices: string[]
  answerIndex: number
  explanation?: string
  steps?: string[]
  calc?: string[]
}

let cached: Promise<{ list: BankQuestion[]; byId: Map<string, BankQuestion> }> | null = null

function loadBank() {
  if (!cached) {
    cached = Promise.all([
      import('../../../../content/kru/questions/a-analysis.json'),
      import('../../../../content/kru/questions/a-english.json'),
      import('../../../../content/kru/questions/a-teacher.json'),
    ]).then((modules) => {
      const list = modules.flatMap((m) => {
        const f = (m as { default?: unknown }).default ?? m
        return Array.isArray(f) ? f : ((f as { questions?: unknown[] }).questions ?? [])
      }) as BankQuestion[]
      return { list, byId: new Map(list.map((q) => [q.id, q])) }
    })
    cached.catch(() => {
      cached = null
    })
  }
  return cached
}

export async function bankQuestion(id: string): Promise<BankQuestion | undefined> {
  return (await loadBank()).byId.get(id)
}

export async function bankQuestions(): Promise<BankQuestion[]> {
  return (await loadBank()).list
}
