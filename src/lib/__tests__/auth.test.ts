import { readFileSync } from 'node:fs'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { STAFF, loadSite, signIn } from '@/test/site'

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the staff account', () => {
  it('accepts the right name and password, and nothing else', async () => {
    const { auth } = await loadSite()

    expect(await auth.checkCredentials(STAFF.username, STAFF.password)).toBe(true)
    expect(await auth.checkCredentials(STAFF.username, `${STAFF.password} `)).toBe(false)
    expect(await auth.checkCredentials(STAFF.username, STAFF.password.toUpperCase())).toBe(false)
    expect(await auth.checkCredentials(STAFF.username, '')).toBe(false)
    expect(await auth.checkCredentials('someone-else', STAFF.password)).toBe(false)
    expect(await auth.checkCredentials(STAFF.password, STAFF.username)).toBe(false)
    expect(await auth.checkCredentials('', '')).toBe(false)
  })

  it('ignores spaces around the name', async () => {
    const { auth } = await loadSite()
    expect(await auth.checkCredentials(`  ${STAFF.username} `, STAFF.password)).toBe(true)
  })

  it('refuses anything that is not text, or far too long', async () => {
    const { auth } = await loadSite()
    const file = new File(['x'], 'password.txt')

    expect(await auth.checkCredentials(null, null)).toBe(false)
    expect(await auth.checkCredentials(undefined, STAFF.password)).toBe(false)
    expect(await auth.checkCredentials(STAFF.username, file)).toBe(false)
    expect(await auth.checkCredentials([STAFF.username], STAFF.password)).toBe(false)
    expect(await auth.checkCredentials(STAFF.username, { toString: () => STAFF.password })).toBe(false)
    expect(await auth.checkCredentials('a'.repeat(257), STAFF.password)).toBe(false)
    expect(await auth.checkCredentials(STAFF.username, 'a'.repeat(257))).toBe(false)
  })

  it('says which of the two matched, for the sign-in counts only', async () => {
    const { auth } = await loadSite()
    const file = new File(['x'], 'password.txt')

    expect(await auth.compareCredentials(STAFF.username, 'wrong')).toEqual({ nameMatches: true, passwordMatches: false })
    expect(await auth.compareCredentials('nobody', STAFF.password)).toEqual({ nameMatches: false, passwordMatches: true })
    expect(await auth.compareCredentials('nobody', 'wrong')).toEqual({ nameMatches: false, passwordMatches: false })
    // A guess that is not text matches nothing, whatever the other half is.
    expect(await auth.compareCredentials(STAFF.username, file)).toEqual({ nameMatches: false, passwordMatches: false })
    expect(await auth.compareCredentials(file, STAFF.password)).toEqual({ nameMatches: false, passwordMatches: false })
    expect(await auth.compareCredentials(STAFF.username, 'a'.repeat(257))).toEqual({
      nameMatches: false,
      passwordMatches: false,
    })
  })

  it.each([
    ['no name', { ADMIN_USERNAME: '' }],
    ['no password', { ADMIN_PASSWORD: '' }],
    ['neither', { ADMIN_USERNAME: '', ADMIN_PASSWORD: '' }],
    ['a blank name', { ADMIN_USERNAME: '   ' }],
  ])('has no fallback account when the Worker has %s', async (_case, env) => {
    const { auth } = await loadSite({ env })

    for (const [name, password] of [
      ['admin', 'admin'],
      ['admin', 'password'],
      ['', ''],
      [STAFF.username, STAFF.password],
    ]) {
      await expect(auth.checkCredentials(name, password)).rejects.toMatchObject({ code: 'unavailable' })
    }
  })
})

describe('the made-up account of the browser tests', () => {
  it('works in a local test run', async () => {
    const { auth } = await loadSite({ env: { ADMIN_PASSWORD: 'e2e-not-a-real-password' } })
    expect(await auth.checkCredentials(STAFF.username, auth.TEST_MODE_PASSWORD)).toBe(true)
  })

  it('is never an account on the deployed site', async () => {
    const site = await loadSite({ production: true, env: { ADMIN_PASSWORD: 'e2e-not-a-real-password' } })
    const { auth } = site

    await expect(auth.checkCredentials(STAFF.username, auth.TEST_MODE_PASSWORD)).rejects.toMatchObject({
      code: 'unavailable',
    })
    expect(await auth.sessionHash('A'.repeat(43))).toBeNull()
    await expect(auth.startSession()).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('is the password the test mode and the browser tests really use', async () => {
    const { auth } = await loadSite()
    const root = path.resolve(import.meta.dirname, '../../..')

    expect(readFileSync(path.join(root, 'cloudflare.config.ts'), 'utf8')).toContain(
      `ADMIN_PASSWORD: bindings.text("${auth.TEST_MODE_PASSWORD}")`
    )
    expect(readFileSync(path.join(root, 'e2e/helpers.ts'), 'utf8')).toContain(`password: '${auth.TEST_MODE_PASSWORD}'`)
  })
})

describe('sessions', () => {
  it('starts with a random token, of which the database holds only a hash', async () => {
    const { auth, raw } = await loadSite()

    const first = await auth.startSession()
    const second = await auth.startSession()

    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(second).not.toBe(first)

    const rows = raw.prepare(`SELECT token_hash FROM staff_sessions`).all() as { token_hash: string }[]
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/)
      expect(row.token_hash).not.toContain(first)
    }
    expect(rows.map((row) => row.token_hash)).toContain(await auth.sessionHash(first))
  })

  it('lasts twelve hours and no longer', async () => {
    const { auth } = await loadSite()
    const now = 1_800_000_000_000
    const token = await auth.startSession(now)
    const twelveHours = 12 * 60 * 60 * 1000

    expect(auth.SESSION_TTL_SECONDS).toBe(12 * 60 * 60)
    expect(await auth.isSessionValid(token, now)).toBe(true)
    expect(await auth.isSessionValid(token, now + twelveHours - 1)).toBe(true)
    expect(await auth.isSessionValid(token, now + twelveHours)).toBe(false)
  })

  it('ends for good when signed out', async () => {
    const { auth } = await loadSite()
    const token = await auth.startSession()
    const other = await auth.startSession()

    await auth.endSession(token)
    expect(await auth.isSessionValid(token)).toBe(false)
    expect(await auth.isSessionValid(other)).toBe(true)
  })

  it('refuses a token nobody was given', async () => {
    const { auth } = await loadSite()
    await auth.startSession()

    expect(await auth.isSessionValid('A'.repeat(43))).toBe(false)
    expect(await auth.isSessionValid((await auth.sessionHash('A'.repeat(43))) ?? undefined)).toBe(false)
  })

  it('ends every session when the staff password or name is changed', async () => {
    const site = await loadSite()
    const { auth } = site
    const first = await auth.startSession()
    const second = await auth.startSession()
    expect(await auth.isSessionValid(first)).toBe(true)

    site.env.ADMIN_PASSWORD = 'another long test passphrase 7310'
    expect(await auth.isSessionValid(first)).toBe(false)
    expect(await auth.isSessionValid(second)).toBe(false)

    // Signing in with the new password works as before.
    const fresh = await auth.startSession()
    expect(await auth.isSessionValid(fresh)).toBe(true)

    site.env.ADMIN_USERNAME = 'someone-new'
    expect(await auth.isSessionValid(fresh)).toBe(false)
  })

  it('has no session at all while the staff account is not set up', async () => {
    const site = await loadSite()
    const { auth } = site
    const token = await auth.startSession()

    site.env.ADMIN_PASSWORD = ''
    expect(await auth.isSessionValid(token)).toBe(false)
    expect(await auth.sessionHash(token)).toBeNull()
    await expect(auth.startSession()).rejects.toMatchObject({ code: 'unavailable' })
    await expect(auth.endSession(token)).resolves.toBeUndefined()
  })

  it('never takes a cookie that is not token shaped to the database', async () => {
    const { auth, outage } = await loadSite()
    // With the database away, a lookup would throw: these must not get that far.
    outage.database = true

    for (const cookie of [undefined, '', 'true', 'admin', 'A'.repeat(42), 'A'.repeat(44), `${'A'.repeat(42)}'`, `${'A'.repeat(42)}%`]) {
      expect(await auth.isSessionValid(cookie)).toBe(false)
      await expect(auth.endSession(cookie)).resolves.toBeUndefined()
    }
  })

  it('uses a cookie name browsers only accept from this exact site, over HTTPS', async () => {
    const { auth } = await loadSite()
    expect(auth.SESSION_COOKIE.startsWith('__Host-')).toBe(true)
  })
})

describe('who counts as staff', () => {
  it('is a request that carries a live session cookie', async () => {
    const site = await loadSite()
    expect(await site.auth.isStaffRequest()).toBe(false)

    await signIn(site)
    expect(await site.auth.isStaffRequest()).toBe(true)

    site.visitor.cookies.set(site.auth.SESSION_COOKIE, 'B'.repeat(43))
    expect(await site.auth.isStaffRequest()).toBe(false)
  })

  it('is nobody when there is no request', async () => {
    const site = await loadSite()
    await signIn(site)
    site.outage.request = true
    expect(await site.auth.isStaffRequest()).toBe(false)
  })
})
