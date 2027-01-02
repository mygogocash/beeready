import type { CollectionConfig } from 'payload'

import { adminOnly, anyRole } from '../access'
import { invalidateCatalogCache } from '../studio/catalog'

/** Catalog structure (imported from the catalog): every role reads it, only admins change it. */
export const Subjects: CollectionConfig = {
  slug: 'subjects',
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
    { name: 'subjectId', type: 'text', required: true, unique: true }, { name: 'exam', type: 'relationship', relationTo: 'exams', required: true }, { name: 'title', type: 'text', required: true }, { name: 'shortTitle', type: 'text', required: true }, { name: 'fullMarks', type: 'number', required: true }, { name: 'questionCount', type: 'number', required: true }, { name: 'passPct', type: 'number', required: true },
  ],
}
