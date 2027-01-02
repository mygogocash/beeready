import type { CollectionConfig } from 'payload'

import { adminOnly, anyRole } from '../access'
import { invalidateCatalogCache } from '../studio/catalog'

/** Catalog structure (imported from the catalog): every role reads it, only admins change it. */
export const Exams: CollectionConfig = {
  slug: 'exams',
  disableDuplicate: true,
  admin: { useAsTitle: 'title' },
  access: { read: anyRole, create: adminOnly, update: adminOnly, delete: adminOnly },
  hooks: {
    afterChange: [
      ({ doc, req }) => {
        invalidateCatalogCache(req.payload)
        return doc
      },
    ],
    afterDelete: [
      ({ doc, req }) => {
        invalidateCatalogCache(req.payload)
        return doc
      },
    ],
  },
  fields: [
    { name: 'examId', type: 'text', required: true, unique: true }, { name: 'title', type: 'text', required: true }, { name: 'subtitle', type: 'text' }, { name: 'available', type: 'checkbox', defaultValue: false }, { name: 'realMinutes', type: 'number' }, { name: 'realQuestionCount', type: 'number' },
  ],
}
