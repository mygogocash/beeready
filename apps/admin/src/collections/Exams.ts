import type { CollectionConfig } from 'payload'
export const Exams: CollectionConfig = { slug: 'exams', admin: { useAsTitle: 'title' }, fields: [
 { name: 'examId', type: 'text', required: true, unique: true }, { name: 'title', type: 'text', required: true }, { name: 'subtitle', type: 'text' }, { name: 'available', type: 'checkbox', defaultValue: false }, { name: 'realMinutes', type: 'number' }, { name: 'realQuestionCount', type: 'number' },
] }
