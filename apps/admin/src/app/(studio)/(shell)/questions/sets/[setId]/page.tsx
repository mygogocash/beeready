import Link from 'next/link.js'
import { notFound } from 'next/navigation.js'

import { as, requireStaff } from '@/studio/server'
import { SetActions } from '@/studio/components/set-actions'
import { loadLiveSet, loadSetStats } from '@/studio/exam-sets'
import { SUBJECTS, SUBJECT_TITLE, isValidSetId, liveSetName, setInfo, setName } from '@/studio/exam-sets-labels'
import { bankQuestions } from '@/studio/question-bank'
import { Icon } from '@/studio/ui/icons'

export const metadata = { title: 'ชุดข้อสอบ' }

const LETTERS = ['ก', 'ข', 'ค', 'ง', 'จ']
const TOPIC_TITLE: Record<string, string> = Object.fromEntries(SUBJECTS.flatMap((s) => s.topics.map((t) => [t.id, t.title])))
const pad = (n: number) => String(n).padStart(2, '0')

/** One exam set in the real exam layout (frame b1c_set_open); every action lives in the right frame. */
export default async function SetPage({ params, searchParams }: { params: Promise<{ setId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const staff = await requireStaff()
  const { setId } = await params
  if (!isValidSetId(setId)) notFound()
  const pick = [(await searchParams).pick].flat()[0] ?? ''
  // The set as learners get it now (live from the app); the admin's own copy only when the app has none.
  const [found, live, stats] = await Promise.all([
    staff.payload.find({ collection: 'practice-sets', where: { setId: { equals: setId } }, limit: 1, depth: 0, ...as(staff) }),
    loadLiveSet(setId),
    loadSetStats('all'),
  ])
  const set = found.docs[0]
  const liveSet = live.state === 'ok' ? live.data : null
  if (!set && !liveSet) notFound()
  const ids = liveSet ? liveSet.questions.map((q) => q.id) : Array.isArray(set?.questionIds) ? (set.questionIds as string[]) : []
  const liveById = new Map(liveSet?.questions.map((q) => [q.id, q]))
  const reports = stats.state === 'ok' ? stats.data.reports : {}
  const info = setInfo(setId)
  const inSet = new Set(ids)
  const needBankFallback = ids.some((id) => !liveById.has(id))
  const [pickedCms, bank] = await Promise.all([
    pick && inSet.has(pick)
      ? staff.payload.find({
          collection: 'questions',
          where: { questionId: { equals: pick } },
          limit: 1,
          depth: 0,
          select: { questionId: true },
          ...as(staff),
        })
      : Promise.resolve(null),
    pick || needBankFallback ? bankQuestions() : Promise.resolve([] as Awaited<ReturnType<typeof bankQuestions>>),
  ])
  const pickedEditId = pickedCms?.docs[0]?.id ?? null
  const bankById = needBankFallback ? new Map(bank.map((q) => [q.id, q])) : null
  const questions = ids.map((id, i) => ({ id, n: i + 1, q: liveById.get(id) ?? bankById?.get(id), reported: reports[id] ?? 0 }))
  const picked = questions.find((x) => x.id === pick) ?? null
  const candidates = picked?.q
    ? bank
        .filter((q) => q.subjectId === picked.q!.subjectId && !inSet.has(q.id))
        .map((q) => ({ id: q.id, prompt: q.prompt, topic: TOPIC_TITLE[q.topicId] ?? q.topicId, sameTopic: q.topicId === picked.q!.topicId }))
        .sort((a, b) => Number(b.sameTopic) - Number(a.sameTopic))
    : []
  const groups = SUBJECTS.map((s) => ({ title: s.title, items: questions.filter((x) => x.q?.subjectId === s.id) })).filter((g) => g.items.length)
  const canWrite = staff.role === 'admin' || staff.role === 'editor'

  return (
    <div className="br-page">
      <div className="mb-5 flex items-start gap-3">
        <Link href="/questions" aria-label="กลับ" className="br-press mt-1 rounded-fu-md p-1.5 text-fu-muted hover:bg-fu-hover hover:text-fu-ink">
          <Icon name="arrow-left" size={18} />
        </Link>
        <div>
          <h1 className="text-[24px] font-bold leading-8 text-fu-ink">{info || !liveSet ? setName(setId, set?.title ?? setId) : liveSetName(liveSet.info)}</h1>
          <p className="text-fu-muted">
            <span className="font-fu-mono">{setId}</span> · {ids.length} ข้อ{info?.minutes ? ` · ${info.minutes} นาที` : ''} · {liveSet ? 'ข้อสอบจริงในแอปตอนนี้' : 'ชุดในแอดมิน (แอปยังไม่ตอบ)'}
          </p>
        </div>
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[1fr_300px]">
        <ol className="flex flex-col gap-4">
          {questions.map(({ id, n, q, reported }) => (
            <li key={id} id={`q-${id}`} className={`scroll-mt-20 rounded-fu-xl border bg-fu-surface px-6 py-5 ${reported ? 'border-fu-negative' : pick === id ? 'border-fu-series-2 bg-fu-selected' : 'border-fu-line'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-fu-muted">
                <span>
                  <span className="font-fu-mono">{id}</span> · ชุด {setId} · {SUBJECT_TITLE[q?.subjectId ?? ''] ?? '–'} · {TOPIC_TITLE[q?.topicId ?? ''] ?? '–'}
                </span>
                {reported > 0 && <span className="rounded-full bg-fu-negative-soft px-2 py-0.5 font-medium text-fu-negative-text">แจ้งปัญหา {reported}</span>}
              </div>
              {!q ? (
                <p className="mt-3 text-fu-muted">ไม่พบข้อนี้ในคลัง</p>
              ) : (
                <>
                  <div className="mt-3 flex gap-4">
                    <span className="text-[32px] font-bold leading-9 tabular-nums text-fu-ink">{pad(n)}</span>
                    <div className="min-w-0 flex-1">
                      {q.passage && <p className="mb-2 whitespace-pre-wrap rounded-fu-md bg-fu-sunken px-3 py-2 text-fu-body">{q.passage}</p>}
                      <p className="whitespace-pre-wrap text-[17px] font-medium leading-7 text-fu-ink">{q.prompt}</p>
                    </div>
                  </div>
                  <ul className="mt-4 grid gap-2">
                    {q.choices.map((c, i) => (
                      <li key={i} className={`flex items-center gap-3 rounded-fu-lg border px-4 py-2.5 ${i === q.answerIndex ? 'border-fu-positive bg-fu-positive-soft' : 'border-fu-line'}`}>
                        <span className={`grid size-7 shrink-0 place-items-center rounded-full text-[14px] font-bold ${i === q.answerIndex ? 'bg-fu-positive text-white' : 'bg-fu-sunken text-fu-ink'}`}>{LETTERS[i]}</span>
                        <span className="flex-1 text-fu-ink">{c}</span>
                        {i === q.answerIndex && <span className="text-[13px] font-medium text-fu-positive-text">คำตอบที่ถูก</span>}
                      </li>
                    ))}
                  </ul>
                  {(q.explanation || q.steps?.length || q.calc?.length) && (
                    <div className="mt-4 rounded-fu-lg bg-[#F3EFE9] px-4 py-3">
                      <span className="inline-block rounded-full bg-fu-honey px-2.5 py-0.5 text-[13px] font-bold text-fu-ink">เฉลย</span>
                      <dl className="mt-2 text-[15px] leading-7">
                        {q.explanation && (
                          <div className="grid gap-1 py-2 sm:grid-cols-[80px_1fr]">
                            <dt className="font-bold text-fu-ink">แนวคิด</dt>
                            <dd className="text-fu-body">{q.explanation}</dd>
                          </div>
                        )}
                        {!!q.steps?.length && (
                          <div className="grid gap-1 border-t border-dashed border-fu-line-strong py-2 sm:grid-cols-[80px_1fr]">
                            <dt className="font-bold text-fu-ink">วิธีทำ</dt>
                            <dd className="text-fu-body">{q.steps.map((s, i) => <div key={i}>{i + 1}. {s}</div>)}</dd>
                          </div>
                        )}
                        {!!q.calc?.length && (
                          <div className="grid gap-1 border-t border-dashed border-fu-line-strong py-2 sm:grid-cols-[80px_1fr]">
                            <dt className="font-bold text-fu-ink">คำนวณ</dt>
                            <dd className="tabular-nums text-fu-body">{q.calc.join('  →  ')}</dd>
                          </div>
                        )}
                      </dl>
                    </div>
                  )}
                </>
              )}
            </li>
          ))}
        </ol>
        <SetActions
          setDoc={set ? { id: set.id, version: set.updatedAt, status: set.status as 'draft' | 'published', questionIds: Array.isArray(set.questionIds) ? (set.questionIds as string[]) : undefined } : null}
          setId={setId}
          title={set?.title ?? (liveSet ? liveSetName(liveSet.info) : setId)}
          ids={ids}
          groups={groups.map((g) => ({ title: g.title, items: g.items.map((x) => ({ id: x.id, n: x.n, reported: x.reported > 0 })) }))}
          picked={picked ? { id: picked.id, n: picked.n, editId: pickedEditId } : null}
          candidates={candidates}
          canWrite={canWrite}
          canRetire={staff.role === 'admin'}
        />
      </div>
    </div>
  )
}
