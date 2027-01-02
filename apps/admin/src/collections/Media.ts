import { fileTypeFromBuffer } from 'file-type'
import { APIError, type CollectionConfig } from 'payload'
import { getSanitizedUploadFilename } from 'payload/shared'

import { anyRole, hasRole } from '../access'
import { fenceWrite, releaseFenced } from '../lib/record-lock'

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

function parseMediaId(id: unknown): number {
  const numId = typeof id === 'number' ? id : typeof id === 'string' && id.trim() !== '' ? Number(id) : NaN
  if (!Number.isInteger(numId) || numId <= 0) {
    throw new APIError('Invalid media id.', 400, null, true)
  }
  return numId
}

export const Media: CollectionConfig = {
  slug: 'media',
  disableDuplicate: true,
  access: {
    // Only authenticated staff can read media files.
    read: anyRole,
    create: ({ req: { user } }) => hasRole(user, 'admin', 'editor'),
    update: ({ req: { user } }) => hasRole(user, 'admin', 'editor'),
    delete: ({ req: { user } }) => hasRole(user, 'admin'),
  },
  hooks: {
    // On an update, Payload deletes the stored file and writes the new one before beforeChange
    // runs (create writes it after), so a refusal there would leave the record pointing at a
    // deleted file. Check magic bytes on both create and update, before any file is touched.
    beforeOperation: [
      async ({ args, operation, req }) => {
        if ((operation !== 'create' && operation !== 'update') || !req.file) return args
        const id = (args as { id?: number | string }).id
        let mediaId: number | undefined
        if (operation === 'update') {
          if (!id) {
            throw new APIError('Bulk file updates are not allowed.', 400, null, true)
          }
          if (!hasRole(req.user, 'admin')) {
            throw new APIError('Only an admin can replace the file of an existing image: upload a new one instead.', 403, null, true)
          }
          mediaId = parseMediaId(id)
        }
        // The same type and file name that beforeChange will check, worked out the way Payload does.
        const detected = await detectedUploadType(req.file.data)
        const problem = detected
          ? mediaUploadProblem(detected, getSanitizedUploadFilename(req.file.name))
          : 'This file is not a PNG, JPEG, WebP or GIF image.'
        if (problem) throw new APIError(problem, 400, null, true)
        // Fence the record before Payload touches its file (see record-lock.ts).
        if (operation === 'update' && mediaId !== undefined) await fenceWrite(req.payload, req.context, 'media', mediaId)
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
      // Last: a change waits for (or is fenced by) the image's lock, so it cannot land between a
      // studio action's check of the image and its write.
      async ({ data, operation, originalDoc, req, context }) => {
        if (operation === 'update' && originalDoc?.id != null) await fenceWrite(req.payload, context, 'media', parseMediaId(originalDoc.id))
        return data
      },
    ],
    afterChange: [
      async ({ doc, operation, req, context }) => {
        if (operation === 'update') {
          const numId = Number(doc.id)
          await releaseFenced(req.payload, context, 'media', Number.isInteger(numId) ? numId : undefined)
        }
        return doc
      },
    ],
    // Runs before Payload deletes the stored files, so a delete never reaches a replaced image.
    beforeDelete: [
      async ({ id, req, context }) => {
        await fenceWrite(req.payload, context, 'media', parseMediaId(id))
      },
    ],
    afterDelete: [
      async ({ id, req, context }) => {
        const numId = Number(id)
        await releaseFenced(req.payload, context, 'media', Number.isInteger(numId) ? numId : undefined)
      },
    ],
    afterError: [
      async ({ req }) => {
        await releaseFenced(req.payload, req.context, 'media')
      },
    ],
    // A bulk update or delete reports per-record failures (such as a validation error after the
    // hook took a lock) in its result without running afterChange or afterError: release them here.
    afterOperation: [
      async ({ req, result }) => {
        await releaseFenced(req.payload, req.context, 'media')
        return result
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
    // No `mimeTypes` here on purpose: the beforeOperation/beforeChange hooks above enforce raster-only uploads.
    // Payload's `mimeTypes` would turn off its own extension denylist and would also refuse every
    // later save (even an alt-text edit) of an older record of another type.
    pasteURL: false,
    // These are not supported on Workers yet due to lack of sharp
    crop: false,
    focalPoint: false,
  },
}
