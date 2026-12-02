import { describe, expect, it } from 'vitest'

import { addressScope } from '@/lib/address'

describe('addressScope', () => {
  it('keeps an IPv4 address as it is', () => {
    expect(addressScope('203.0.113.7')).toBe('203.0.113.7')
    expect(addressScope(' 203.0.113.7 ')).toBe('203.0.113.7')
  })

  it('groups every address of one IPv6 /64 together', () => {
    const scope = addressScope('2001:db8:12:34::1')
    expect(scope).toBe('2001:db8:12:34::')
    expect(addressScope('2001:db8:12:34:ffff:ffff:ffff:ffff')).toBe(scope)
    expect(addressScope('2001:0DB8:0012:0034:0:0:0:9')).toBe(scope)
    expect(addressScope('2001:db8:12:34:a::b')).toBe(scope)
  })

  it('keeps different /64s apart', () => {
    expect(addressScope('2001:db8:12:35::1')).not.toBe(addressScope('2001:db8:12:34::1'))
    expect(addressScope('2001:db8::1')).toBe('2001:db8:0:0::')
  })

  it('treats an IPv4 connection written as IPv6 as that IPv4 address', () => {
    expect(addressScope('::ffff:203.0.113.7')).toBe('203.0.113.7')
    expect(addressScope('::ffff:cb00:7107')).toBe('203.0.113.7')
    expect(addressScope('0:0:0:0:0:ffff:203.0.113.7')).toBe('203.0.113.7')
  })

  it('gives the same answer when applied twice', () => {
    for (const address of ['203.0.113.7', '2001:db8:12:34::1', '::1', '::ffff:203.0.113.7', 'unknown']) {
      const scope = addressScope(address)
      expect(addressScope(scope)).toBe(scope)
    }
  })

  it('leaves text that is not an address unchanged', () => {
    for (const text of ['unknown', '1:2:3', ':::', '1::2::3', '2001:db8::zz', '::ffff:1.2.3', '::ffff:1.2.3.999']) {
      expect(addressScope(text)).toBe(text)
    }
  })
})
