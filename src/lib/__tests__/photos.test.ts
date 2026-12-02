import { describe, expect, it } from 'vitest'

import { MAX_PHOTO_BYTES, acceptablePhotoType, isPhotoType, photoKeyFor, photoSize, sniffPhotoType } from '@/lib/photos'
import { jpegBytes, pngBytes, webpBytes } from '@/test/fakes'

const text = (value: string) => new TextEncoder().encode(value)

describe('what kind of file an upload really is', () => {
  it('recognises the three photo types by their first bytes', () => {
    expect(sniffPhotoType(jpegBytes())).toBe('image/jpeg')
    expect(sniffPhotoType(pngBytes())).toBe('image/png')
    expect(sniffPhotoType(webpBytes())).toBe('image/webp')
  })

  it.each([
    ['a web page', text('<!doctype html><script>alert(1)</script>')],
    ['an SVG drawing', text('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
    ['a GIF', text('GIF89a........')],
    ['a PDF', text('%PDF-1.7 ........')],
    ['a RIFF file that is not WebP', text('RIFF....WAVEfmt ')],
    ['an empty file', new Uint8Array()],
  ])('refuses %s', (_name, bytes) => {
    expect(sniffPhotoType(bytes)).toBeNull()
    expect(acceptablePhotoType(bytes)).toBeNull()
  })

  it('knows only its own three types', () => {
    expect(isPhotoType('image/png')).toBe(true)
    expect(isPhotoType('image/svg+xml')).toBe(false)
    expect(isPhotoType('text/html')).toBe(false)
    expect(isPhotoType('toString')).toBe(false)
  })
})

describe('picture size', () => {
  it('reads width and height from each header', () => {
    expect(photoSize(pngBytes(640, 480), 'image/png')).toEqual({ width: 640, height: 480 })
    expect(photoSize(jpegBytes(640, 480), 'image/jpeg')).toEqual({ width: 640, height: 480 })
    expect(photoSize(webpBytes(640, 480), 'image/webp')).toEqual({ width: 640, height: 480 })
  })

  it('reads the two older WebP layouts', () => {
    const lossy = new Uint8Array(30)
    lossy.set(text('RIFF'))
    lossy.set(text('WEBP'), 8)
    lossy.set(text('VP8 '), 12)
    lossy.set([0x9d, 0x01, 0x2a], 23)
    new DataView(lossy.buffer).setUint16(26, 320, true)
    new DataView(lossy.buffer).setUint16(28, 200, true)
    expect(photoSize(lossy, 'image/webp')).toEqual({ width: 320, height: 200 })

    const lossless = new Uint8Array(30)
    lossless.set(text('RIFF'))
    lossless.set(text('WEBP'), 8)
    lossless.set(text('VP8L'), 12)
    lossless[20] = 0x2f
    new DataView(lossless.buffer).setUint32(21, (320 - 1) | ((200 - 1) << 14), true)
    expect(photoSize(lossless, 'image/webp')).toEqual({ width: 320, height: 200 })
  })

  it('gives up on a header it cannot read', () => {
    expect(photoSize(pngBytes().slice(0, 20), 'image/png')).toBeNull()
    expect(photoSize(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]), 'image/jpeg')).toBeNull()
    expect(photoSize(webpBytes().slice(0, 20), 'image/webp')).toBeNull()
  })
})

describe('which uploads are stored', () => {
  it('accepts ordinary photos', () => {
    expect(acceptablePhotoType(jpegBytes(4000, 3000))).toBe('image/jpeg')
    expect(acceptablePhotoType(pngBytes(1600, 1200))).toBe('image/png')
    expect(acceptablePhotoType(webpBytes(1600, 1200))).toBe('image/webp')
  })

  it('refuses a picture that is huge in pixels, however small the file', () => {
    expect(acceptablePhotoType(pngBytes(30_000, 30_000))).toBeNull()
    expect(acceptablePhotoType(pngBytes(12_001, 10))).toBeNull()
    expect(acceptablePhotoType(pngBytes(10_000, 10_000))).toBeNull()
    expect(acceptablePhotoType(webpBytes(16_000_000, 2))).toBeNull()
  })

  it('refuses a picture with no size, or a header that cannot be read', () => {
    expect(acceptablePhotoType(pngBytes(0, 10))).toBeNull()
    expect(acceptablePhotoType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBeNull()
  })

  it('refuses a file over the size limit', () => {
    const large = new Uint8Array(MAX_PHOTO_BYTES + 1)
    large.set(pngBytes())
    expect(acceptablePhotoType(large)).toBeNull()
  })
})

describe('storage key', () => {
  it('is built from the report id and the detected type only', () => {
    expect(photoKeyFor('0b5f7f0e-58c1-4d0e-9a43-0a4b7f1d2c3e', 'image/jpeg')).toBe(
      'issues/0b5f7f0e-58c1-4d0e-9a43-0a4b7f1d2c3e.jpg'
    )
    expect(photoKeyFor('id', 'image/png')).toBe('issues/id.png')
    expect(photoKeyFor('id', 'image/webp')).toBe('issues/id.webp')
  })
})
