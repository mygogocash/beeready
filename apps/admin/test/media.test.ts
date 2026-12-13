import { describe, expect, it } from 'vitest'

import { detectedUploadType, mediaUploadProblem } from '../src/collections/Media'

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

describe('detectedUploadType', () => {
  const b64 = (s: string) => Uint8Array.from(Buffer.from(s, 'base64'))
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
  // The same PNG with an acTL chunk: an animated PNG, which Payload stores as image/apng.
  const apng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAACGFjVEwAAAABAAAAAAAAAAAAAAALSURBVHjaY2RgAAAABgACMIHQLwAAAABJRU5ErkJggg=='
  it('reads the type from the bytes', async () => {
    expect(await detectedUploadType(b64(png))).toBe('image/png')
    expect(await detectedUploadType(b64(apng))).toBe('image/apng')
    expect(await detectedUploadType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0]))).toBe('image/jpeg')
  })
  it('finds no type in SVG, empty or missing data', async () => {
    expect(await detectedUploadType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull()
    expect(await detectedUploadType(new Uint8Array())).toBeNull()
    expect(await detectedUploadType(undefined)).toBeNull()
  })
  it('APNG is not an allowed type', () => {
    expect(mediaUploadProblem('image/apng', 'a.png')).toMatch(/not allowed/)
  })
})
