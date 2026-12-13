import { fileTypeFromBuffer } from 'file-type'
import { APIError, type CollectionConfig } from 'payload'
import { getSanitizedUploadFilename } from 'payload/shared'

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
 * The type Payload will store for an uploaded file: it detects the type from the bytes with
 * `file-type`, as here, and keeps the browser's label only when the bytes show no image type.
 * Every allowed raster type is detectable, so bytes with no detectable type are refused.
 */
export async function detectedUploadType(data: Uint8Array | undefined): Promise<string | null> {
  if (!data?.length) return null
  return (await fileTypeFromBuffer(data))?.mime ?? null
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
      async ({ args, operation, req }) => {
        if (operation !== 'update' || !req.file) return args
        if (!hasRole(req.user, 'admin')) {
          throw new APIError('Only an admin can replace the file of an existing image: upload a new one instead.', 403, null, true)
        }
        // The same type and file name that beforeChange will check, worked out the way Payload does.
        const detected = await detectedUploadType(req.file.data)
        const problem = detected
          ? mediaUploadProblem(detected, getSanitizedUploadFilename(req.file.name))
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
