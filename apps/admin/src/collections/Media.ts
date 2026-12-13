import { APIError, type CollectionConfig } from 'payload'

import { hasRole } from '../access'

/** Raster image types and the file extensions each may carry. */
export const MEDIA_TYPES: Readonly<Record<string, readonly string[]>> = {
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/webp': ['webp'],
  'image/gif': ['gif'],
}

/**
 * Exact check of a new upload's stored type and file name. Payload's own `mimeTypes` check matches
 * by prefix ("image/png-x" passes "image/png") and, once set, skips its extension denylist, so a
 * PNG named "x.html" would keep that name. Only new file bytes are checked: an edit of an older
 * record's alt text still saves.
 */
export function mediaUploadProblem(mimeType: unknown, filename: unknown): string | null {
  const exts = typeof mimeType === 'string' ? MEDIA_TYPES[mimeType] : undefined
  if (!exts) return `File type ${String(mimeType)} is not allowed: use PNG, JPEG, WebP or GIF.`
  const ext = typeof filename === 'string' ? filename.toLowerCase().split('.').pop() : undefined
  if (!ext || !exts.includes(ext)) return `The file name must end in .${exts.join(' or .')} for ${mimeType}.`
  return null
}

export const Media: CollectionConfig = {
  slug: 'media',
  access: {
    // Files are served to anyone who can reach the admin (it is behind Cloudflare Access).
    read: () => true,
    create: ({ req: { user } }) => hasRole(user, 'admin', 'editor'),
    update: ({ req: { user } }) => hasRole(user, 'admin', 'editor'),
    delete: ({ req: { user } }) => hasRole(user, 'admin'),
  },
  hooks: {
    beforeChange: [
      ({ data, req }) => {
        if (!req.file) return data
        const problem = mediaUploadProblem(data.mimeType, data.filename)
        if (problem) throw new APIError(problem, 400, null, true)
        return data
      },
    ],
  },
  fields: [
    {
      name: 'alt',
      type: 'text',
      required: true,
    },
  ],
  upload: {
    // Raster images only. Files are served from the admin's own origin, so an uploaded SVG or HTML
    // file could run script there with the viewer's admin session (stored XSS).
    mimeTypes: Object.keys(MEDIA_TYPES),
    skipSafeFetch: true,
    // These are not supported on Workers yet due to lack of sharp
    crop: false,
    focalPoint: false,
  },
}
