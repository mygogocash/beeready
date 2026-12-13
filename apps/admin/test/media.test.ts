import { describe, expect, it } from 'vitest'

import { mediaUploadProblem, sniffRasterType } from '../src/collections/Media'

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

describe('sniffRasterType', () => {
  const bytes = (...b: (number | string)[]) =>
    Uint8Array.from(b.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])))
  it('reads the type from the first bytes', () => {
    expect(sniffRasterType(bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe('image/png')
    expect(sniffRasterType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg')
    expect(sniffRasterType(bytes('GIF89a', 0))).toBe('image/gif')
    expect(sniffRasterType(bytes('RIFF', 0, 0, 0, 0, 'WEBPVP8 '))).toBe('image/webp')
  })
  it('finds no raster type in SVG, HTML, short or missing data', () => {
    expect(sniffRasterType(bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull()
    expect(sniffRasterType(bytes('<html>'))).toBeNull()
    expect(sniffRasterType(bytes(0xff, 0xd8))).toBeNull()
    expect(sniffRasterType(undefined)).toBeNull()
  })
})
