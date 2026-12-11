import type { CollectionConfig } from 'payload'
export const Subjects: CollectionConfig = { slug: 'subjects', admin: { useAsTitle: 'title' }, fields: [
 { name: 'subjectId', type: 'text', required: true, unique: true }, { name: 'exam', type: 'relationship', relationTo: 'exams', required: true }, { name: 'title', type: 'text', required: true }, { name: 'shortTitle', type: 'text', required: true }, { name: 'fullMarks', type: 'number', required: true }, { name: 'questionCount', type: 'number', required: true }, { name: 'passPct', type: 'number', required: true },
] }
