import type { CollectionConfig } from 'payload'

import { hasRole } from '../access'

export const Media: CollectionConfig = {
  slug: 'media',
  access: {
    // Files are served to anyone who can reach the admin (it is behind Cloudflare Access).
    read: () => true,
    create: ({ req: { user } }) => hasRole(user, 'admin', 'editor'),
    update: ({ req: { user } }) => hasRole(user, 'admin', 'editor'),
    delete: ({ req: { user } }) => hasRole(user, 'admin'),
  },
  fields: [
    {
      name: 'alt',
      type: 'text',
      required: true,
    },
  ],
  upload: {
    skipSafeFetch: true,
    // These are not supported on Workers yet due to lack of sharp
    crop: false,
    focalPoint: false,
  },
}
