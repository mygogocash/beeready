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
 * Raster images only: files are served from the admin's own origin, so an uploaded SVG or HTML
 * file could run script there with the viewer's admin session (stored XSS). Exact check of a new
 * upload's stored type and file name (Payload's `mimeTypes` option matches by prefix, so
 * "image/png-x" would pass "image/png"). Only new file bytes are checked: an edit of an older
 * record's alt text still saves.
 */
export function mediaUploadProblem(mimeType: unknown, filename: unknown): string | null {
  const exts = typeof mimeType === 'string' && Object.hasOwn(MEDIA_TYPES, mimeType) ? MEDIA_TYPES[mimeType] : undefined
  if (!exts) return `File type ${String(mimeType)} is not allowed: use PNG, JPEG, WebP or GIF.`
  const ext = typeof filename === 'string' ? filename.toLowerCase().split('.').pop() : undefined
  if (!ext || !exts.includes(ext)) return `The file name must end in .${exts.join(' or .')} for ${mimeType}.`
  return null
}

/**
 * The raster type that a file's first bytes show, or null when they show none of them. The type
 * the browser sends is only a label: Payload stores the type it detects from the bytes, so an
 * early check must look at the bytes too.
 */
export function sniffRasterType(data: Uint8Array | undefined): string | null {
  if (!data) return null
  const ascii = (from: number, to: number) => String.fromCharCode(...data.subarray(from, to))
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (png.every((b, i) => data[i] === b)) return 'image/png'
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'image/gif'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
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
    // On an update, Payload deletes the stored file and writes the new one before beforeChange
    // runs (create writes it after), so a refusal there would leave the record pointing at a
    // deleted file. Check a replacement here, before any file is touched.
    beforeOperation: [
      ({ args, operation, req }) => {
        if (operation !== 'update' || !req.file) return args
        if (!hasRole(req.user, 'admin')) {
          throw new APIError('Only an admin can replace the file of an existing image: upload a new one instead.', 403, null, true)
        }
        const detected = sniffRasterType(req.file.data)
        const problem = detected
          ? mediaUploadProblem(detected, req.file.name)
          : 'This file is not a PNG, JPEG, WebP or GIF image.'
        if (problem) throw new APIError(problem, 400, null, true)
        return args
      },
    ],
    beforeChange: [
      ({ data, operation, originalDoc, req }) => {
        // A new file: a direct upload (req.file), any create (an upload from a URL is fetched
        // without setting req.file), or an update whose stored type or name changes. An edit of
        // the alt text alone keeps both, so older records stay editable.
        const newFile =
          Boolean(req.file) ||
          operation === 'create' ||
          (data.mimeType !== undefined && data.mimeType !== originalDoc?.mimeType) ||
          (data.filename !== undefined && data.filename !== originalDoc?.filename)
        if (!newFile) return data
        // Replacing the file of an existing upload is as destructive as deleting it, which only
        // admins may do. Editors can still change the alt text, or upload a new image.
        if (operation === 'update' && !hasRole(req.user, 'admin')) {
          throw new APIError('Only an admin can replace the file of an existing image: upload a new one instead.', 403, null, true)
        }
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
    // No `mimeTypes` here on purpose: the beforeChange hook above enforces raster-only uploads.
    // Payload's `mimeTypes` would turn off its own extension denylist and would also refuse every
    // later save (even an alt-text edit) of an older record of another type.
    skipSafeFetch: true,
    // These are not supported on Workers yet due to lack of sharp
    crop: false,
    focalPoint: false,
  },
}
