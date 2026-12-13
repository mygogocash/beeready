import { describe, expect, it } from 'vitest'

import { mediaUploadProblem } from '../src/collections/Media'

describe('media uploads', () => {
  it('accepts raster images with a matching extension', () => {
    expect(mediaUploadProblem('image/png', 'cover.png')).toBeNull()
    expect(mediaUploadProblem('image/jpeg', 'Photo.JPG')).toBeNull()
    expect(mediaUploadProblem('image/jpeg', 'photo.jpeg')).toBeNull()
    expect(mediaUploadProblem('image/webp', 'a.webp')).toBeNull()
    expect(mediaUploadProblem('image/gif', 'a.gif')).toBeNull()
  })

  it('refuses other types, including look-alike prefixes', () => {
    expect(mediaUploadProblem('image/svg+xml', 'a.svg')).not.toBeNull()
    expect(mediaUploadProblem('text/html', 'a.html')).not.toBeNull()
    expect(mediaUploadProblem('image/png-x', 'a.png')).not.toBeNull()
    expect(mediaUploadProblem(undefined, 'a.png')).not.toBeNull()
  })

  it('refuses names inherited from Object.prototype with a message, not a crash', () => {
    for (const key of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(mediaUploadProblem(key, 'a.png')).toMatch(/not allowed/)
    }
  })

  it('refuses an image whose name carries another extension', () => {
    expect(mediaUploadProblem('image/png', 'a.html')).not.toBeNull()
    expect(mediaUploadProblem('image/png', 'a.svg')).not.toBeNull()
    expect(mediaUploadProblem('image/png', 'a.jpg')).not.toBeNull()
    expect(mediaUploadProblem('image/png', 'noextension')).not.toBeNull()
    expect(mediaUploadProblem('image/png', undefined)).not.toBeNull()
  })
})
