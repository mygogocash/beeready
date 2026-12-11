import type { CollectionConfig } from 'payload'
import { lexicalText } from '../lib/packs'
const canEdit = ({ req: { user } }: any) => ['admin', 'editor'].includes(user?.role)
const canReview = ({ req: { user } }: any) => ['admin', 'reviewer'].includes(user?.role)
export const Questions: CollectionConfig = { slug: 'questions', admin: { useAsTitle: 'questionId', defaultColumns: ['questionId','status','topic','difficulty','updatedAt'] }, access: { create: canEdit, update: ({ req: { user } }) => user?.role === 'admin' || user?.role === 'editor' || user?.role === 'reviewer', delete: ({ req: { user } }) => user?.role === 'admin' }, hooks: { beforeChange: [async ({ data, originalDoc, req }) => {
 const next = data.status ?? originalDoc?.status ?? 'draft'; const prev = originalDoc?.status ?? 'draft';
 if (next === 'in-review' || next === 'published') {
   if (next === 'published' && !['admin','reviewer'].includes(req.user?.role)) throw new Error('Only reviewers and admins may publish questions')
   if (next === 'in-review' && !['admin','editor'].includes(req.user?.role)) throw new Error('Only editors and admins may submit questions for review')
   if (next === 'published' && prev !== 'in-review' && prev !== 'published') throw new Error('Question must be in review before publishing')
   if (!data.explanation && !originalDoc?.explanation) throw new Error('Explanation is required before review')
   const answers = (data.choices ?? originalDoc?.choices ?? []).filter((c: any) => c.correct)
   if (answers.length !== 1) throw new Error('Exactly one choice must be correct')
 }
 if (next === 'in-review' && prev !== 'draft' && prev !== 'in-review') throw new Error('Only draft questions can enter review')
 const stem = lexicalText(data.stem ?? originalDoc?.stem).trim().replace(/\s+/g, ' ').toLocaleLowerCase('th')
 if (stem) {
  const existing = await req.payload.find({ collection: 'questions', limit: 1000, depth: 0 })
  if ((existing.docs as any[]).some(q => q.id !== originalDoc?.id && lexicalText(q.stem).trim().replace(/\s+/g, ' ').toLocaleLowerCase('th') === stem)) req.payload.logger.warn({ questionId: data.questionId ?? originalDoc?.questionId }, 'Duplicate question stem detected')
 }
 return { ...data, source: 'original' }
}] }, fields: [
 { name: 'questionId', type: 'text', required: true, unique: true }, { name: 'stem', type: 'richText', required: true }, { name: 'passage', type: 'textarea' }, { name: 'table', type: 'json' }, { name: 'choices', type: 'array', minRows: 2, required: true, fields: [{ name: 'text', type: 'text', required: true }, { name: 'correct', type: 'checkbox', defaultValue: false }] },
 { name: 'explanation', type: 'textarea' }, { name: 'hint', type: 'textarea' }, { name: 'difficulty', type: 'select', required: true, defaultValue: 'medium', options: ['easy','medium','hard'] }, { name: 'exam', type: 'relationship', relationTo: 'exams', required: true }, { name: 'subject', type: 'relationship', relationTo: 'subjects', required: true }, { name: 'topic', type: 'relationship', relationTo: 'topics', required: true }, { name: 'tags', type: 'array', fields: [{ name: 'tag', type: 'text', required: true }] }, { name: 'source', type: 'text', defaultValue: 'original', admin: { readOnly: true } }, { name: 'status', type: 'select', required: true, defaultValue: 'draft', options: ['draft','in-review','published'] }, { name: 'sample', type: 'checkbox', defaultValue: true }, { name: 'reportedByUsers', type: 'number', defaultValue: 0, min: 0, admin: { readOnly: true } },
] }
