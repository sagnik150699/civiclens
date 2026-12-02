import { describe, expect, it } from 'vitest'

import { jsonLd } from '@/lib/json-ld'

describe('jsonLd', () => {
  it('writes JSON for a script tag so that no text in it can close the tag', () => {
    const data = { name: '</script><script>alert(1)</script>', nested: ['a < b'] }
    const text = jsonLd(data)

    expect(text).not.toContain('<')
    expect(JSON.parse(text)).toEqual(data)
  })

  it('leaves data without "<" exactly as JSON.stringify writes it', () => {
    const data = { '@type': 'FAQPage', name: 'Soil & water > yield' }
    expect(jsonLd(data)).toBe(JSON.stringify(data))
  })
})
