import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { jpegBytes } from '@/test/fakes'
import { STAFF, loadSite, mockSiteverify, reportForm, signIn, signInForm, type Site } from '@/test/site'

/**
 * Staff sign-in and the staff actions, as a caller meets them. A server action
 * is a public address: these tests call each one the way a stranger could.
 */
const COOKIE = '__Host-civiclens_session'
const WRONG = { success: false, message: 'Invalid username or password.' }
const TOO_MANY = { success: false, message: 'Too many sign-in attempts. Please wait a while and try again.' }
const SIGNED_OUT = { success: false, message: 'You must be signed in as an administrator to do that.' }

const attempt = (site: Site, username: string, password: string, token?: string) =>
  site.staff.login(undefined, signInForm(username, password, token))

const wrongAttempt = (site: Site) => attempt(site, STAFF.username, 'not the password')
const rightAttempt = (site: Site) => attempt(site, STAFF.username, STAFF.password)

const toDashboard = { name: 'RedirectSignal', path: '/admin' }
const toSignIn = { name: 'RedirectSignal', path: '/login' }

/** Stores one report (with a photo if asked) and returns its id. */
async function storeReport(site: Site, withPhoto = false): Promise<string> {
  const form = reportForm(withPhoto ? { photo: new File([jpegBytes() as BlobPart], 'p.jpg') } : {})
  const result = await site.reports.submitIssue({ success: false, message: '' }, form)
  if (!result.success) throw new Error(`The test report was not stored: ${result.message}`)
  const row = site.raw.prepare(`SELECT id FROM issues ORDER BY created_at DESC, rowid DESC LIMIT 1`).get() as {
    id: string
  }
  return row.id
}

const statusOf = (site: Site, id: string) =>
  (site.raw.prepare(`SELECT status FROM issues WHERE id = ?`).get(id) as { status: string } | undefined)?.status

const edit = (id: string) => ({
  id,
  status: 'In Progress' as const,
  priority: 'High' as const,
  reason: 'Crew booked for Friday',
  address: '14 Example Street',
  lat: 1.5,
  lng: -2.5,
})

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('signing in', () => {
  it('gives staff a session cookie and sends them to the dashboard', async () => {
    const site = await loadSite()

    await expect(rightAttempt(site)).rejects.toMatchObject(toDashboard)

    const token = site.visitor.cookies.get(COOKIE)
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(site.visitor.cookieLog).toEqual([{ name: COOKIE, value: token, maxAgeSeconds: 12 * 60 * 60 }])
    expect(await site.auth.isSessionValid(token)).toBe(true)

    // The database holds a hash, not the token.
    const stored = site.raw.prepare(`SELECT token_hash FROM staff_sessions`).all() as { token_hash: string }[]
    expect(stored).toHaveLength(1)
    expect(stored[0].token_hash).not.toBe(token)
  })

  it('answers a wrong name and a wrong password the same way, with no cookie', async () => {
    const site = await loadSite()

    expect(await attempt(site, STAFF.username, 'wrong')).toEqual(WRONG)
    expect(await attempt(site, 'nobody', STAFF.password)).toEqual(WRONG)
    expect(await attempt(site, '', '')).toEqual(WRONG)
    expect(site.visitor.cookieLog).toHaveLength(0)
    expect(site.count(`SELECT COUNT(*) FROM staff_sessions`)).toBe(0)
  })

  it('does not throw for a form that is missing fields or carries files', async () => {
    const site = await loadSite()
    const form = new FormData()
    form.set('username', new File(['x'], 'name.txt'))

    expect(await site.staff.login(undefined, new FormData())).toEqual(WRONG)
    expect(await site.staff.login(undefined, form)).toEqual(WRONG)
  })

  it('allows five wrong tries in a quarter of an hour, then refuses even the right password', async () => {
    const site = await loadSite()

    for (let tries = 0; tries < 5; tries += 1) {
      expect(await wrongAttempt(site)).toEqual(WRONG)
    }
    expect(await wrongAttempt(site)).toEqual(TOO_MANY)
    expect(await rightAttempt(site)).toEqual(TOO_MANY)
    expect(site.visitor.cookies.size).toBe(0)

    // Somebody else can still sign in.
    site.visitor.ip = '198.51.100.20'
    await expect(rightAttempt(site)).rejects.toMatchObject(toDashboard)
  })

  it('lets the visitor try again in a later quarter of an hour', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 2, 10, 1) })
    const site = await loadSite()

    for (let tries = 0; tries < 5; tries += 1) await wrongAttempt(site)
    expect(await rightAttempt(site)).toEqual(TOO_MANY)

    vi.setSystemTime(Date.UTC(2026, 11, 2, 10, 16))
    await expect(rightAttempt(site)).rejects.toMatchObject(toDashboard)
  })

  it('counts every address of one IPv6 /64 as the same visitor', async () => {
    const site = await loadSite()

    for (let tries = 0; tries < 5; tries += 1) {
      site.visitor.ip = `2001:db8:12:34::${(tries + 1).toString(16)}`
      expect(await wrongAttempt(site)).toEqual(WRONG)
    }
    site.visitor.ip = '2001:db8:12:34:ffff:ffff:ffff:ffff'
    expect(await rightAttempt(site)).toEqual(TOO_MANY)
  })

  it('does not count a sign-in that succeeded', async () => {
    const site = await loadSite({ env: { BURST_LIMIT_PER_MINUTE: '5000' } })

    for (let round = 0; round < 8; round += 1) {
      await expect(rightAttempt(site)).rejects.toMatchObject(toDashboard)
    }
    for (let tries = 0; tries < 5; tries += 1) {
      expect(await wrongAttempt(site)).toEqual(WRONG)
    }
    expect(await wrongAttempt(site)).toEqual(TOO_MANY)
  })

  it('takes its place in the count before the password is looked at', async () => {
    const site = await loadSite({ env: { BURST_LIMIT_PER_MINUTE: '5000' } })

    // Twenty guesses sent together: no more than five can be tried.
    const results = await Promise.all(Array.from({ length: 20 }, () => wrongAttempt(site)))
    expect(results.filter((result) => result?.message === WRONG.message)).toHaveLength(5)
    expect(results.filter((result) => result?.message === TOO_MANY.message)).toHaveLength(15)
  })

  it('stops sign-ins after sixty wrong passwords for the staff name in an hour, from however many addresses', async () => {
    const site = await loadSite()

    for (let tries = 0; tries < 60; tries += 1) {
      site.visitor.ip = `198.51.100.${Math.floor(tries / 5) + 1}`
      expect(await wrongAttempt(site)).toEqual(WRONG)
    }

    site.visitor.ip = '203.0.113.200'
    expect(await rightAttempt(site)).toEqual(TOO_MANY)
  })

  it('does not let guesses with another name use up that total and keep staff out', async () => {
    const site = await loadSite()

    // A hundred guesses from twenty addresses by someone who does not know the staff name.
    for (let tries = 0; tries < 100; tries += 1) {
      site.visitor.ip = `198.51.100.${Math.floor(tries / 5) + 1}`
      expect(await attempt(site, 'administrator', STAFF.password)).toEqual(WRONG)
    }

    site.visitor.ip = '203.0.113.200'
    await expect(rightAttempt(site)).rejects.toMatchObject(toDashboard)
  })

  it('still holds each visitor to five tries, whatever name they guess', async () => {
    const site = await loadSite()

    for (let tries = 0; tries < 5; tries += 1) {
      expect(await attempt(site, `guess-${tries}`, 'x')).toEqual(WRONG)
    }
    expect(await attempt(site, 'guess-5', 'x')).toEqual(TOO_MANY)
    expect(await rightAttempt(site)).toEqual(TOO_MANY)
  })

  it('does the same database work for a wrong name as for a wrong password', async () => {
    const rowsAfter = async (username: string) => {
      const site = await loadSite()
      await attempt(site, username, 'not the password')
      return site.raw.prepare(`SELECT bucket, used FROM counters ORDER BY bucket`).all() as { bucket: string; used: number }[]
    }

    const wrongPassword = await rowsAfter(STAFF.username)
    const wrongName = await rowsAfter('nobody')

    expect(wrongPassword.map((row) => row.used)).toEqual([1, 1])
    expect(wrongName.map((row) => row.used)).toEqual([1, 1])
    expect(wrongPassword.map((row) => row.bucket)).not.toEqual(wrongName.map((row) => row.bucket))
  })

  it('slows a burst from one visitor', async () => {
    const site = await loadSite()
    const results = []
    for (let tries = 0; tries < 11; tries += 1) results.push(await wrongAttempt(site))

    expect(results[10]).toEqual({
      success: false,
      message: 'Too many requests. Please wait a minute and try again.',
    })
  })

  it('answers plainly when the database is away, and signs nobody in', async () => {
    const site = await loadSite()
    site.outage.database = true

    expect(await rightAttempt(site)).toEqual({
      success: false,
      message: 'The service is temporarily unavailable. Please try again in a few minutes.',
    })
    expect(site.visitor.cookies.size).toBe(0)
  })

  it('signs nobody in when the staff account is not set up', async () => {
    const site = await loadSite({ env: { ADMIN_PASSWORD: '' } })

    for (const [name, password] of [
      ['admin', 'admin'],
      [STAFF.username, ''],
      [STAFF.username, STAFF.password],
    ]) {
      const result = await attempt(site, name, password)
      expect(result?.success).toBe(false)
    }
    expect(site.visitor.cookies.size).toBe(0)
  })
})

describe('the bot check on sign-in', () => {
  const CHECK_ON = { TURNSTILE_SECRET_KEY: 'test-secret', TURNSTILE_HOSTNAMES: 'civiclens.example' }
  const REFUSED = { success: false, message: 'The quick human check did not complete. Please try again.' }

  it('signs staff in with a token Cloudflare verified for the sign-in form', async () => {
    mockSiteverify({ success: true, action: 'login', hostname: 'civiclens.example' })
    const site = await loadSite({ env: CHECK_ON })

    await expect(attempt(site, STAFF.username, STAFF.password, 'token-1')).rejects.toMatchObject(toDashboard)
  })

  it.each([
    ['no token', undefined, { success: true, action: 'login', hostname: 'civiclens.example' }],
    ['a token made for the report form', 'token-1', { success: true, action: 'report', hostname: 'civiclens.example' }],
    ['a token Cloudflare rejects', 'token-1', { success: false }],
  ])('refuses the right password with %s, and tries no password', async (_case, token, answer) => {
    mockSiteverify(answer)
    const site = await loadSite({ env: CHECK_ON })

    expect(await attempt(site, STAFF.username, STAFF.password, token)).toEqual(REFUSED)
    expect(site.visitor.cookies.size).toBe(0)
    // Nothing was counted, so nothing was tried.
    expect(site.count(`SELECT COUNT(*) FROM sqlite_master WHERE name = 'counters'`)).toBe(0)
  })
})

describe('signing out', () => {
  it('ends the session on the server, not only in the browser', async () => {
    const site = await loadSite()
    await signIn(site)
    const token = site.visitor.cookies.get(COOKIE)!
    const id = await storeReport(site)

    await expect(site.staff.logout()).rejects.toMatchObject(toSignIn)
    expect(site.visitor.cookies.has(COOKIE)).toBe(false)
    expect(site.visitor.cookieLog.at(-1)).toEqual({ name: COOKIE, value: '', maxAgeSeconds: 0 })
    expect(await site.auth.isSessionValid(token)).toBe(false)

    // A copy of the old cookie is worth nothing.
    site.visitor.cookies.set(COOKIE, token)
    expect(await site.staff.updateIssueStatus(id, 'Resolved')).toEqual(SIGNED_OUT)
  })

  it('happens to everyone at once when the staff password is changed', async () => {
    const site = await loadSite()
    await signIn(site)
    const id = await storeReport(site)
    expect((await site.staff.updateIssueStatus(id, 'Acknowledged')).success).toBe(true)

    site.env.ADMIN_PASSWORD = 'another long test passphrase 7310'
    expect(await site.staff.updateIssueStatus(id, 'Resolved')).toEqual(SIGNED_OUT)
    expect(await site.staff.deleteIssue(id)).toEqual(SIGNED_OUT)
    expect(statusOf(site, id)).toBe('Acknowledged')
  })

  it('goes to the sign-in page even without a session or a database', async () => {
    const site = await loadSite()
    await expect(site.staff.logout()).rejects.toMatchObject(toSignIn)

    await signIn(site)
    site.outage.database = true
    await expect(site.staff.logout()).rejects.toMatchObject(toSignIn)
    expect(site.visitor.cookies.has(COOKIE)).toBe(false)
  })
})

describe('staff actions called by a stranger', () => {
  it('refuses each one and changes nothing', async () => {
    const site = await loadSite()
    const id = await storeReport(site, true)

    expect(await site.staff.updateIssueStatus(id, 'Resolved')).toEqual(SIGNED_OUT)
    expect(await site.staff.updateIssueDetails(edit(id))).toEqual(SIGNED_OUT)
    expect(await site.staff.deleteIssue(id)).toEqual(SIGNED_OUT)

    expect(statusOf(site, id)).toBe('Submitted')
    expect(site.photos.objects.size).toBe(1)
  })

  it.each([
    ['a made-up cookie', 'A'.repeat(43)],
    ['a cookie that says "true"', 'true'],
    ['an empty cookie', ''],
  ])('refuses %s', async (_case, cookie) => {
    const site = await loadSite()
    const id = await storeReport(site)
    site.visitor.cookies.set(COOKIE, cookie)

    expect(await site.staff.deleteIssue(id)).toEqual(SIGNED_OUT)
    expect(statusOf(site, id)).toBe('Submitted')
  })

  it('refuses a session that has run out', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 2, 8, 0) })
    const site = await loadSite()
    const id = await storeReport(site)
    await signIn(site)
    expect((await site.staff.updateIssueStatus(id, 'Acknowledged')).success).toBe(true)

    vi.setSystemTime(Date.UTC(2026, 11, 2, 20, 0, 1))
    expect(await site.staff.updateIssueStatus(id, 'Resolved')).toEqual(SIGNED_OUT)
    expect(statusOf(site, id)).toBe('Acknowledged')
  })

  it('refuses when the request cannot be read', async () => {
    const site = await loadSite()
    const id = await storeReport(site)
    await signIn(site)
    site.outage.request = true

    expect(await site.staff.deleteIssue(id)).toEqual(SIGNED_OUT)
  })

  it('does not let anyone in while the database is away', async () => {
    const site = await loadSite()
    const id = await storeReport(site)
    await signIn(site)
    site.outage.database = true

    const result = await site.staff.updateIssueStatus(id, 'Resolved')
    expect(result.success).toBe(false)
    site.outage.database = false
    expect(statusOf(site, id)).toBe('Submitted')
  })
})

describe('staff actions with a session', () => {
  it('sets a status', async () => {
    const site = await loadSite()
    const id = await storeReport(site)
    await signIn(site)

    const result = await site.staff.updateIssueStatus(id, 'Acknowledged')
    expect(result).toMatchObject({ success: true, message: 'Status updated to Acknowledged.' })
    expect(result.issue).toMatchObject({ id, status: 'Acknowledged' })
  })

  it('saves an edit', async () => {
    const site = await loadSite()
    const id = await storeReport(site)
    await signIn(site)

    const result = await site.staff.updateIssueDetails(edit(id))
    expect(result).toMatchObject({ success: true, message: 'Issue details updated.' })
    expect(result.issue).toMatchObject({
      status: 'In Progress',
      priority: 'High',
      reason: 'Crew booked for Friday',
      address: '14 Example Street',
      location: { lat: 1.5, lng: -2.5 },
    })
  })

  it('refuses values that are not on the lists, and ids that are not report ids', async () => {
    const site = await loadSite()
    const id = await storeReport(site)
    await signIn(site)

    expect((await site.staff.updateIssueStatus(id, 'Deleted' as never)).success).toBe(false)
    expect((await site.staff.updateIssueStatus(`${id}' OR '1'='1`, 'Resolved')).success).toBe(false)
    expect((await site.staff.updateIssueDetails({ ...edit(id), priority: 'Urgent' as never })).success).toBe(false)
    expect((await site.staff.updateIssueDetails({ ...edit(id), lat: 91 })).success).toBe(false)
    expect((await site.staff.updateIssueDetails(null as never)).success).toBe(false)
    expect((await site.staff.deleteIssue('issues/../x')).success).toBe(false)
    expect((await site.staff.deleteIssue(undefined as never)).success).toBe(false)
    expect(statusOf(site, id)).toBe('Submitted')
  })

  it('says so when the report is gone', async () => {
    const site = await loadSite()
    await signIn(site)
    const missing = '0b5f7f0e-58c1-4d0e-9a43-0a4b7f1d2c3e'
    const gone = { success: false, message: 'That report no longer exists.' }

    expect(await site.staff.updateIssueStatus(missing, 'Resolved')).toEqual(gone)
    expect(await site.staff.updateIssueDetails(edit(missing))).toEqual(gone)
    expect(await site.staff.deleteIssue(missing)).toEqual(gone)
  })

  it('deletes a report together with its photo', async () => {
    const site = await loadSite()
    const kept = await storeReport(site, true)
    const removed = await storeReport(site, true)
    await signIn(site)
    expect(site.photos.objects.size).toBe(2)

    expect(await site.staff.deleteIssue(removed)).toEqual({ success: true, message: 'Report deleted.' })
    expect(statusOf(site, removed)).toBeUndefined()
    expect([...site.photos.objects.keys()]).toEqual([`issues/${kept}.jpg`])
  })

  it('keeps the report when its photo cannot be deleted, so trying again finishes the job', async () => {
    const site = await loadSite()
    const id = await storeReport(site, true)
    await signIn(site)
    site.outage.bucket = true

    expect(await site.staff.deleteIssue(id)).toEqual({
      success: false,
      message: 'The report could not be deleted. Please try again.',
    })
    expect(statusOf(site, id)).toBe('Submitted')
    expect(site.photos.objects.size).toBe(1)

    site.outage.bucket = false
    expect(await site.staff.deleteIssue(id)).toEqual({ success: true, message: 'Report deleted.' })
    expect(statusOf(site, id)).toBeUndefined()
    expect(site.photos.objects.size).toBe(0)
  })

  it('deletes a report without a photo even while the photo storage is away', async () => {
    const site = await loadSite()
    const id = await storeReport(site)
    await signIn(site)
    site.outage.bucket = true

    expect((await site.staff.deleteIssue(id)).success).toBe(true)
    expect(statusOf(site, id)).toBeUndefined()
  })

  it('never passes an internal error on to the browser', async () => {
    const site = await loadSite()
    const id = await storeReport(site)
    await signIn(site)
    site.raw.exec(`CREATE TRIGGER refuse_update BEFORE UPDATE ON issues BEGIN SELECT RAISE(ABORT, 'secret detail'); END`)

    const result = await site.staff.updateIssueStatus(id, 'Resolved')
    expect(result.success).toBe(false)
    expect(result.message).not.toContain('secret detail')
  })
})
