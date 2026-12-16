import { APIError, type CollectionConfig } from 'payload'

import { adminOnly, anyRole } from '../access'
import { IMPORT_KRU_CONTEXT } from '../lib/kru-flags'
import { SETTING_KEYS, settingProblems } from '../lib/kru-settings'

/**
 * The ครูผู้ช่วย exam settings: the official dates and the real time of each full set. One record
 * per setting (`key`), with its list in `value`. Everyone reads; only an admin changes them.
 */
export const KruSettings: CollectionConfig = {
  slug: 'kru-settings',
  admin: { useAsTitle: 'key' },
  access: { read: anyRole, create: adminOnly, update: adminOnly, delete: adminOnly },
  hooks: {
    beforeChange: [
      ({ data, originalDoc, context }) => {
        if (context[IMPORT_KRU_CONTEXT] === true) return data
        const next = { ...originalDoc, ...data }
        const problems = settingProblems(next.key, next.value)
        if (problems.length) throw new APIError(`${problems.join('; ')}.`, 400, null, true)
        return data
      },
    ],
  },
  fields: [
    { name: 'key', type: 'select', required: true, unique: true, options: [...SETTING_KEYS] },
    { name: 'value', type: 'json', required: true },
  ],
  versions: false,
}
