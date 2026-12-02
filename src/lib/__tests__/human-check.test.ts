import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { loadSite, mockSiteverify } from '@/test/site'

const CHECK_ON = { TURNSTILE_SECRET_KEY: 'test-secret', TURNSTILE_HOSTNAMES: 'civiclens.example, localhost' }
const GOOD = { success: true, action: 'report', hostname: 'civiclens.example' }

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the stand-in for a visitor', () => {
  it('is the same for every address of one IPv6 /64, and different for the next /64', async () => {
    const { humanCheck } = await loadSite()

    const first = await humanCheck.subjectFor('2001:db8:12:34::1')
    expect(await humanCheck.subjectFor('2001:db8:12:34:ffff:ffff:ffff:ffff')).toBe(first)
    expect(await humanCheck.subjectFor('2001:DB8:12:34:0:0:0:9')).toBe(first)
    expect(await humanCheck.subjectFor('2001:db8:12:35::1')).not.toBe(first)
  })

  it('gives the same value for an address and for its counted part', async () => {
    const { humanCheck } = await loadSite()
    const { addressScope } = await import('@/lib/address')

    for (const address of ['203.0.113.7', '2001:db8:12:34::1', '::ffff:203.0.113.7']) {
      expect(await humanCheck.subjectFor(addressScope(address))).toBe(await humanCheck.subjectFor(address))
    }
    expect(await humanCheck.subjectFor('::ffff:203.0.113.7')).toBe(await humanCheck.subjectFor('203.0.113.7'))
  })

  it('never contains the address', async () => {
    const { humanCheck } = await loadSite()
    const subject = await humanCheck.subjectFor('203.0.113.7')

    expect(subject).toMatch(/^[0-9a-f]{32}$/)
    expect(subject).not.toContain('203')
  })

  it('depends on the secret salt', async () => {
    const one = await loadSite({ env: { VISITOR_HASH_SECRET: 'salt-one' } })
    const subjectOne = await one.humanCheck.subjectFor('203.0.113.7')
    const two = await loadSite({ env: { VISITOR_HASH_SECRET: 'salt-two' } })

    expect(await two.humanCheck.subjectFor('203.0.113.7')).not.toBe(subjectOne)
  })

  it('refuses in the deployed build when the salt is missing', async () => {
    const { humanCheck } = await loadSite({ production: true })
    await expect(humanCheck.subjectFor('203.0.113.7')).rejects.toMatchObject({ code: 'unavailable' })
  })
})

describe('whether the bot check is on', () => {
  it('is off locally without the secret, and nothing is sent anywhere', async () => {
    const calls = mockSiteverify(GOOD)
    const { humanCheck } = await loadSite()

    expect(humanCheck.humanCheckEnforced()).toBe(false)
    await expect(humanCheck.requireHuman(undefined, '203.0.113.7', 'report')).resolves.toBeUndefined()
    expect(calls).toHaveLength(0)
  })

  it('keeps the forms shut in the deployed build when the secret is missing', async () => {
    const { humanCheck } = await loadSite({ production: true, env: { VISITOR_HASH_SECRET: 'salt' } })

    expect(() => humanCheck.humanCheckEnforced()).toThrow(expect.objectContaining({ code: 'unavailable' }))
    await expect(humanCheck.requireHuman('any-token', '203.0.113.7', 'report')).rejects.toMatchObject({
      code: 'unavailable',
    })
  })

  it('is on wherever the secret is set', async () => {
    const { humanCheck } = await loadSite({ env: CHECK_ON })
    expect(humanCheck.humanCheckEnforced()).toBe(true)
  })
})

describe('verifying a token with Cloudflare', () => {
  it('accepts a token verified for this action on this site', async () => {
    const calls = mockSiteverify(GOOD)
    const { humanCheck } = await loadSite({ env: CHECK_ON })

    expect(await humanCheck.verifyTurnstileToken('token-1', '203.0.113.7', 'report')).toBe(true)
    await expect(humanCheck.requireHuman('token-1', '203.0.113.7', 'report')).resolves.toBeUndefined()

    expect(calls[0].url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify')
    expect(Object.fromEntries(calls[0].body)).toEqual({
      secret: 'test-secret',
      response: 'token-1',
      remoteip: '203.0.113.7',
    })
  })

  it('accepts the hostname whatever its letter case', async () => {
    mockSiteverify({ ...GOOD, hostname: 'CivicLens.Example' })
    const { humanCheck } = await loadSite({ env: CHECK_ON })
    expect(await humanCheck.verifyTurnstileToken('token-1', '203.0.113.7', 'report')).toBe(true)
  })

  it.each([
    ['Cloudflare says no', { ...GOOD, success: false }],
    ['"success" is not exactly true', { ...GOOD, success: 'true' }],
    ['the token was made for the sign-in form', { ...GOOD, action: 'login' }],
    ['the token names no action', { success: true, hostname: GOOD.hostname }],
    ['the token was solved on another site', { ...GOOD, hostname: 'attacker.example' }],
    ['the answer names no site', { success: true, action: 'report' }],
    ['the answer is not an object', null as unknown as Record<string, unknown>],
  ])('refuses when %s', async (_case, answer) => {
    mockSiteverify(answer)
    const { humanCheck } = await loadSite({ env: CHECK_ON })

    expect(await humanCheck.verifyTurnstileToken('token-1', '203.0.113.7', 'report')).toBe(false)
    await expect(humanCheck.requireHuman('token-1', '203.0.113.7', 'report')).rejects.toMatchObject({
      code: 'human_check_required',
    })
  })

  it('does not take a report token for a sign-in, or the other way round', async () => {
    mockSiteverify(GOOD)
    const { humanCheck } = await loadSite({ env: CHECK_ON })

    expect(await humanCheck.verifyTurnstileToken('token-1', '203.0.113.7', 'report')).toBe(true)
    expect(await humanCheck.verifyTurnstileToken('token-1', '203.0.113.7', 'login')).toBe(false)
  })

  it.each([['network-error'], ['server-error']] as const)('refuses on a %s instead of letting everyone in', async (failure) => {
    mockSiteverify(failure)
    const { humanCheck } = await loadSite({ env: CHECK_ON })
    expect(await humanCheck.verifyTurnstileToken('token-1', '203.0.113.7', 'report')).toBe(false)
  })

  it('refuses an answer that is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>busy</html>')))
    const { humanCheck } = await loadSite({ env: CHECK_ON })
    expect(await humanCheck.verifyTurnstileToken('token-1', '203.0.113.7', 'report')).toBe(false)
  })

  it('refuses a missing, empty, oversized or non-text token without asking Cloudflare', async () => {
    const calls = mockSiteverify(GOOD)
    const { humanCheck } = await loadSite({ env: CHECK_ON })

    for (const token of [undefined, null, '', 'x'.repeat(2049), 42, ['token'], new File(['token'], 'token.txt')]) {
      expect(await humanCheck.verifyTurnstileToken(token, '203.0.113.7', 'report')).toBe(false)
    }
    expect(calls).toHaveLength(0)
  })

  it('refuses every token when the deployment names no hostname of its own', async () => {
    const calls = mockSiteverify(GOOD)
    const { humanCheck } = await loadSite({ env: { TURNSTILE_SECRET_KEY: 'test-secret', TURNSTILE_HOSTNAMES: ' , ' } })

    expect(await humanCheck.verifyTurnstileToken('token-1', '203.0.113.7', 'report')).toBe(false)
    expect(calls).toHaveLength(0)
  })

  it('leaves the address out when it is not known', async () => {
    const calls = mockSiteverify(GOOD)
    const { humanCheck } = await loadSite({ env: CHECK_ON })

    await humanCheck.verifyTurnstileToken('token-1', 'unknown', 'report')
    expect(calls[0].body.has('remoteip')).toBe(false)
  })
})
