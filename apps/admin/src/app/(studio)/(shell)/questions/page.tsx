import Link from 'next/link.js'
import { redirect } from 'next/navigation.js'
import type { Where } from 'payload'

import { as, requireStaff } from '@/studio/server'
import { NativeSelect } from '@/studio/components/fields'
import { PageHeader } from '@/studio/components/page'
import { Pager, QuestionTable } from '@/studio/components/question-table'
import { DIFFICULTIES, STATUSES, STATUS_LABEL } from '@/studio/questions'
import type { Question } from '@/payload-types'
import { Icon } from '@/studio/ui/icons'

export const metadata = { title: 'Questions' }

const KEYS = ['status', 'subject', 'difficulty', 'mine', 'reported', 'q', 'page'] as const
type Search = Partial<Record<(typeof KEYS)[number], string>>

/** One string per known key: a repeated key (?q=a&q=b) arrives as an array, so take the first. */
function readSearch(raw: Record<string, string | string[] | undefined>): Search {
  const out: Search = {}
  for (const key of KEYS) {
    const v = raw[key]
    const first = Array.isArray(v) ? v[0] : v
    if (typeof first === 'string') out[key] = first
  }
  return out
}

export default async function QuestionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const staff = await requireStaff()
  const sp = readSearch(await searchParams)
  const page = Math.max(1, Number(sp.page) || 1)
  const and: Where[] = []
  if (sp.status && (STATUSES as string[]).includes(sp.status)) and.push({ status: { equals: sp.status } })
  if (sp.subject) and.push({ subject: { equals: Number(sp.subject) || sp.subject } })
  if (sp.difficulty && (DIFFICULTIES as readonly string[]).includes(sp.difficulty)) and.push({ difficulty: { equals: sp.difficulty } })
  if (sp.mine === '1') and.push({ createdBy: { equals: staff.user.id } })
  if (sp.reported === '1') and.push({ reportedByUsers: { greater_than: 0 } })
  if (sp.q?.trim()) and.push({ or: [{ questionId: { like: sp.q.trim() } }, { passage: { like: sp.q.trim() } }, { explanation: { like: sp.q.trim() } }] })

  const [result, subjects] = await Promise.all([
    staff.payload.find({ collection: 'questions', where: and.length ? { and } : {}, sort: '-updatedAt', page, limit: 25, depth: 1, ...as(staff) }),
    staff.payload.find({ collection: 'subjects', pagination: false, depth: 0, sort: 'subjectId', ...as(staff) }),
  ])
  const query = Object.fromEntries(Object.entries(sp).filter(([k, v]) => k !== 'page' && v)) as Record<string, string>
  // A page past the end (questions moved or deleted since) goes to the last page that has any.
  if (!result.docs.length && page > 1) redirect(`/questions?${new URLSearchParams(result.totalPages > 1 ? { ...query, page: String(result.totalPages) } : query)}`)
  const canWrite = staff.role === 'admin' || staff.role === 'editor'

  return (
    <>
      <PageHeader
        title="Questions"
        description={`${result.totalDocs.toLocaleString()} question${result.totalDocs === 1 ? '' : 's'}${and.length ? ' match these filters' : ''}.`}
        actions={
          canWrite && (
            <Link
              href="/questions/new"
              className="inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-sm font-medium text-fu-accent-ink shadow-fu-button [background:var(--fu-accent-grad)] hover:brightness-105"
            >
              <Icon name="plus" size={16} /> New question
            </Link>
          )
        }
      />
      {/* Keyed by the filters, so Clear (or any new filter set) remounts the fields with their new defaults. */}
      <form key={new URLSearchParams(query).toString()} method="get" className="mb-4 flex flex-wrap items-end gap-2 rounded-fu-lg border border-fu-line bg-fu-surface p-3">
        <label className="flex h-9 min-w-56 flex-1 items-center gap-2 rounded-fu-sm border border-fu-line-strong bg-fu-surface px-2.5 focus-within:border-fu-accent">
          <Icon name="search" size={16} className="text-fu-muted" />
          <input name="q" defaultValue={sp.q ?? ''} placeholder="Search id, passage or explanation" aria-label="Search" className="w-full bg-transparent text-sm text-fu-ink outline-none placeholder:text-fu-faint" />
        </label>
        <NativeSelect name="status" defaultValue={sp.status ?? ''} aria-label="Status" options={[{ value: '', label: 'All statuses' }, ...STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))]} />
        <NativeSelect
          name="subject"
          defaultValue={sp.subject ?? ''}
          aria-label="Subject"
          options={[{ value: '', label: 'All subjects' }, ...subjects.docs.map((s) => ({ value: String(s.id), label: s.shortTitle || s.title }))]}
        />
        <NativeSelect name="difficulty" defaultValue={sp.difficulty ?? ''} aria-label="Difficulty" options={[{ value: '', label: 'Any difficulty' }, ...DIFFICULTIES.map((d) => ({ value: d, label: d[0].toUpperCase() + d.slice(1) }))]} />
        <label className="flex h-9 items-center gap-2 px-1 text-[13px] text-fu-body">
          <input type="checkbox" name="mine" value="1" defaultChecked={sp.mine === '1'} className="size-4 accent-[var(--fu-accent)]" /> Mine
        </label>
        <label className="flex h-9 items-center gap-2 px-1 text-[13px] text-fu-body">
          <input type="checkbox" name="reported" value="1" defaultChecked={sp.reported === '1'} className="size-4 accent-[var(--fu-accent)]" /> Reported
        </label>
        <button className="inline-flex h-9 items-center rounded-full border border-fu-line-strong bg-fu-surface px-4 text-sm font-medium text-fu-ink hover:bg-fu-hover">Filter</button>
        {and.length > 0 && (
          <Link href="/questions" className="inline-flex h-9 items-center px-2 text-[13px] font-medium text-fu-muted hover:text-fu-ink">
            Clear
          </Link>
        )}
      </form>
      <QuestionTable rows={result.docs as Question[]} emptyText="No questions match. Change the filters or write a new one." />
      <Pager page={result.page ?? 1} totalPages={result.totalPages} query={query} />
    </>
  )
}
