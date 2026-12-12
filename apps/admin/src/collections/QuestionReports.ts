import { REPORT_REASONS, type ReportReason } from '@beeready/shared'
import type { CollectionConfig, PayloadRequest } from 'payload'
import { adminOnly, anyRole } from '../access'

const reasonLabels: Record<ReportReason, string> = {
  'wrong-answer': 'เฉลยไม่ถูกต้อง',
  unclear: 'โจทย์ไม่ชัดเจน',
  typo: 'พิมพ์ผิด',
  other: 'อื่น ๆ',
}

// Rows for the same question share one count query in a list request.
const counts = new WeakMap<PayloadRequest, Map<string, Promise<number>>>()
const deleting = new WeakMap<PayloadRequest, Map<string | number, string>>()
const readOnly = { admin: { readOnly: true }, access: { update: () => false } }

const countReports = (req: PayloadRequest, questionId: string) => req.payload.count({
  collection: 'question-reports',
  where: { questionId: { equals: questionId } },
  req,
  overrideAccess: false,
  disableErrors: true,
}).then(({ totalDocs }) => totalDocs)

export const QuestionReports: CollectionConfig = {
  slug: 'question-reports',
  labels: { singular: 'รายงานข้อสอบ', plural: 'รายงานข้อสอบ' },
  lockDocuments: false,
  indexes: [{ fields: ['questionId', 'packVersion', 'reporterHash'], unique: true }],
  admin: {
    useAsTitle: 'questionId',
    defaultColumns: ['questionId', 'reportCount', 'status', 'questionRecord', 'reason', 'packVersion', 'reportedAt'],
    listSearchableFields: ['questionId'],
    groupBy: true,
  },
  defaultSort: '-reportedAt',
  access: { read: anyRole, update: anyRole, create: () => false, delete: adminOnly },
  hooks: {
    beforeDelete: [async ({ id, req }) => {
      // Payload runs the field read hook after deleting the row, even for projected responses.
      const { questionId } = await req.payload.findByID({
        collection: 'question-reports', id, select: { questionId: true }, depth: 0, req,
      })
      let byId = deleting.get(req)
      if (!byId) deleting.set(req, (byId = new Map()))
      byId.set(id, questionId)
    }],
    afterDelete: [({ doc, id, req }) => {
      const byId = deleting.get(req)
      const questionId = byId?.get(id)
      if (questionId !== undefined) counts.get(req)?.delete(questionId)
      byId?.delete(id)
      return doc
    }],
  },
  fields: [
    { name: 'id', type: 'text', required: true, ...readOnly, admin: { hidden: true } },
    { name: 'questionId', label: 'รหัสข้อสอบ', type: 'text', required: true, index: true, ...readOnly },
    {
      name: 'status',
      label: 'สถานะ',
      type: 'select',
      required: true,
      defaultValue: 'new',
      index: true,
      options: [
        { value: 'new', label: 'ใหม่' },
        { value: 'in-progress', label: 'กำลังตรวจสอบ' },
        { value: 'fixed', label: 'แก้ไขแล้ว' },
        { value: 'rejected', label: 'ปฏิเสธ' },
      ],
    },
    {
      name: 'questionRecord',
      label: 'เปิดข้อสอบ',
      type: 'relationship',
      relationTo: 'questions',
      ...readOnly,
      admin: {
        ...readOnly.admin,
        allowCreate: false,
        components: { Cell: '/components/ReportedQuestion#ReportedQuestion' },
      },
    },
    {
      name: 'reportCount',
      label: 'จำนวนรายงาน',
      type: 'number',
      virtual: true,
      access: readOnly.access,
      admin: { readOnly: true, disableListFilter: true, disableGroupBy: true },
      hooks: {
        afterRead: [async ({ siblingData, req }) => {
          const deletedQuestionId = deleting.get(req)?.get(siblingData.id)
          if (deletedQuestionId !== undefined) return countReports(req, deletedQuestionId)
          // Payload keeps id in projections, even when questionId was not selected.
          const questionId = siblingData?.questionId ?? (await req.payload.findByID({
            collection: 'question-reports', id: siblingData.id, select: { questionId: true }, depth: 0, req,
          })).questionId
          if (typeof questionId !== 'string') return
          let byQuestion = counts.get(req)
          if (!byQuestion) counts.set(req, (byQuestion = new Map()))
          let count = byQuestion.get(questionId)
          if (!count) {
            count = countReports(req, questionId)
            byQuestion.set(questionId, count)
          }
          return count
        }],
      },
    },
    { name: 'packVersion', label: 'เวอร์ชันชุดข้อสอบ', type: 'number', required: true, min: 1, ...readOnly },
    {
      name: 'reason',
      label: 'เหตุผล',
      type: 'select',
      required: true,
      options: REPORT_REASONS.map((value) => ({ value, label: reasonLabels[value] })),
      ...readOnly,
    },
    { name: 'note', label: 'รายละเอียด', type: 'textarea', maxLength: 500, ...readOnly },
    { name: 'reportedAt', label: 'รายงานเมื่อ', type: 'date', required: true, index: true, ...readOnly },
    { name: 'submissionRevision', type: 'number', hidden: true, access: { update: () => false } },
    {
      name: 'reporterHash',
      type: 'text',
      required: true,
      ...readOnly,
      admin: { hidden: true },
    },
  ],
}
