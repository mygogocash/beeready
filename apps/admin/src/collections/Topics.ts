import type { CollectionConfig } from 'payload'
export const Topics: CollectionConfig = { slug: 'topics', admin: { useAsTitle: 'title' }, fields: [
 { name: 'topicId', type: 'text', required: true, unique: true }, { name: 'subject', type: 'relationship', relationTo: 'subjects', required: true }, { name: 'title', type: 'text', required: true },
] }
