import { APIError, type CollectionConfig } from 'payload'

import { adminOnly, anyRole } from '../access'
import { IMPORT_KRU_CONTEXT } from '../lib/kru-flags'
import { SETTING_KEYS, settingLockId, settingProblems } from '../lib/kru-settings'
import { fenceWrite, releaseFenced } from '../lib/record-lock'

/**
 * The ครูผู้ช่วย exam settings: official dates, full-set times, pricing, free periods, sign-in
 * limit, and learning settings. One record per setting (`key`), with its value in `value`.
 * Everyone reads; only an admin changes them.
 */
export const KruSettings: CollectionConfig = {
  slug: 'kru-settings',
  disableDuplicate: true,
  admin: { useAsTitle: 'key' },
  access: { read: anyRole, create: adminOnly, update: adminOnly, delete: adminOnly },
  hooks: {
    beforeChange: [
      ({ data, originalDoc, operation, req, context }) => {
        if (operation === 'create' && !req.user && context[IMPORT_KRU_CONTEXT] === true) return data
        const next = { ...originalDoc, ...data }
        const problems = settingProblems(next.key, next.value)
        if (problems.length) throw new APIError(`${problems.join('; ')}.`, 400, null, true)
        return data
      },
      async ({ data, originalDoc, req, context }) => {
        const key = (data.key ?? originalDoc?.key) as string | undefined
        if (key) await fenceWrite(req.payload, context, 'kru-settings', settingLockId(key))
        return data
      },
    ],
    afterChange: [
      async ({ doc, req, context }) => {
        await releaseFenced(req.payload, context, 'kru-settings')
        return doc
      },
    ],
    beforeDelete: [
      async ({ id, req, context }) => {
        const doc = await req.payload.findByID({ collection: 'kru-settings', id, depth: 0, disableErrors: true, req, overrideAccess: true })
        if (doc?.key) await fenceWrite(req.payload, context, 'kru-settings', settingLockId(doc.key))
      },
    ],
    afterDelete: [
      async ({ req, context }) => {
        await releaseFenced(req.payload, context, 'kru-settings')
      },
    ],
    afterError: [
      async ({ req }) => {
        await releaseFenced(req.payload, req.context, 'kru-settings')
      },
    ],
    afterOperation: [
      async ({ req, result }) => {
        await releaseFenced(req.payload, req.context, 'kru-settings')
        return result
      },
    ],
  },
  fields: [
    { name: 'key', type: 'select', required: true, unique: true, options: [...SETTING_KEYS], access: { update: () => false } },
    { name: 'value', type: 'json', required: true },
  ],
  versions: false,
}
