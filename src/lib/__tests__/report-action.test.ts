import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { jpegBytes, pngBytes } from '@/test/fakes'
import { loadSite, mockSiteverify, reportForm, type Site } from '@/test/site'

/**
 * The public report form as a visitor (or a script) meets it: the real action,
 * the real store on an in-memory database and a fake photo bucket.
 */
const start = { success: false, message: '' }

const send = (site: Site, form: FormData = reportForm()) => site.reports.submitIssue(start, form)

const photoFile = (bytes: Uint8Array, name = 'photo.jpg', type = 'image/jpeg') =>
  new File([bytes as BlobPart], name, { type })

type StoredIssue = {
  id: string
  category: string
  description: string
  address: string
  lat: number
  lng: number
  photo_key: string | null
  photo_type: string | null
  photo_bytes: number
  status: string
  priority: string
  reason: string
}

/** Every stored report. The table only exists once the store has been used. */
function storedIssues(site: Site): StoredIssue[] {
  if (site.count(`SELECT COUNT(*) FROM sqlite_master WHERE name = 'issues'`) === 0) return []
  return site.raw.prepare(`SELECT * FROM issues ORDER BY created_at, id`).all() as StoredIssue[]
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('sending a report', () => {
  it('stores it for staff review and says so', async () => {
    const site = await loadSite()

    expect(await send(site)).toEqual({
      success: true,
      message: 'Issue reported successfully! Our team will review it shortly.',
    })

    const [issue] = storedIssues(site)
    expect(issue).toMatchObject({
      category: 'pothole',
      description: 'A deep pothole in the left lane near the bus stop.',
      address: '12 Example Street',
      lat: 22.5726,
      lng: 88.3639,
      photo_key: null,
      photo_type: null,
      photo_bytes: 0,
      status: 'Submitted',
      priority: 'Medium',
      reason: 'Awaiting review',
    })
    expect(issue.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('ignores a status, priority or id the sender tries to set', async () => {
    const site = await loadSite()
    await send(site, reportForm({ status: 'Resolved', priority: 'High', reason: 'approved', id: 'chosen-id', photo_key: 'issues/other.jpg' }))

    expect(storedIssues(site)[0]).toMatchObject({ status: 'Submitted', priority: 'Medium', reason: 'Awaiting review', photo_key: null })
    expect(storedIssues(site)[0].id).not.toBe('chosen-id')
  })

  it('stores no pin when a coordinate is missing', async () => {
    const site = await loadSite()
    expect((await send(site, reportForm({ lat: '', lng: '88.3' }))).success).toBe(true)
    expect(storedIssues(site)[0]).toMatchObject({ lat: 0, lng: 0 })
  })

  it('names every field that is wrong and stores nothing', async () => {
    const site = await loadSite()
    const result = await send(site, reportForm({ description: 'short', category: 'earthquake', address: ' ', lat: '95' }))

    expect(result.success).toBe(false)
    expect(result.message).toBe('Validation failed. Please check your inputs.')
    expect(Object.keys(result.errors ?? {}).sort()).toEqual(['address', 'category', 'description', 'lat'])
    expect(storedIssues(site)).toHaveLength(0)
  })

  it('answers plainly, never by throwing, whatever is sent', async () => {
    const site = await loadSite({ env: { BURST_LIMIT_PER_MINUTE: '5000' } })
    const file = new File(['x'], 'x.txt', { type: 'text/plain' })

    const odd: FormData[] = [
      new FormData(),
      reportForm({ description: file, category: file, address: file, lat: file, lng: file }),
      reportForm({ description: null, category: null, address: null }),
    ]
    for (const form of odd) {
      const result = await send(site, form)
      expect(result.success).toBe(false)
      expect(typeof result.message).toBe('string')
    }
    expect(storedIssues(site)).toHaveLength(0)

    // Text where the photo belongs is simply no photo.
    expect((await send(site, reportForm({ photo: 'not a file' }))).success).toBe(true)
    expect(storedIssues(site)[0].photo_key).toBeNull()
    expect(site.photos.objects.size).toBe(0)
  })

  it('is finished even if the visitor leaves while it is being stored', async () => {
    const site = await loadSite()
    const pending = send(site)

    // The work was handed to the runtime to keep alive before anything was awaited.
    expect(site.kept).toHaveLength(1)
    await pending
    await site.settle()
    expect(storedIssues(site)).toHaveLength(1)
  })
})

describe('the photo', () => {
  it('goes to private storage under a key the server made, typed by its own bytes', async () => {
    const site = await loadSite()
    const bytes = jpegBytes(1600, 1200)

    expect((await send(site, reportForm({ photo: photoFile(bytes) }))).success).toBe(true)

    const [issue] = storedIssues(site)
    expect(issue.photo_key).toBe(`issues/${issue.id}.jpg`)
    expect(issue.photo_type).toBe('image/jpeg')
    expect(issue.photo_bytes).toBe(bytes.length)

    const stored = site.photos.objects.get(`issues/${issue.id}.jpg`)
    expect(stored?.contentType).toBe('image/jpeg')
    expect(stored?.bytes).toEqual(bytes)
  })

  it('never trusts the name or type sent with it', async () => {
    const site = await loadSite()
    const disguised = photoFile(pngBytes(640, 480), '../../index.html', 'text/html')

    expect((await send(site, reportForm({ photo: disguised }))).success).toBe(true)

    const [issue] = storedIssues(site)
    expect(issue.photo_key).toBe(`issues/${issue.id}.png`)
    expect(issue.photo_type).toBe('image/png')
    expect([...site.photos.objects.keys()]).toEqual([`issues/${issue.id}.png`])
    expect(site.photos.objects.get(issue.photo_key!)?.contentType).toBe('image/png')
    expect(JSON.stringify(storedIssues(site))).not.toContain('index.html')
  })

  it.each([
    ['a web page named like a photo', new TextEncoder().encode('<!doctype html><script>alert(1)</script>')],
    ['an SVG drawing', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')],
    ['a picture that is enormous in pixels', pngBytes(30_000, 30_000)],
    ['a picture whose header cannot be read', new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0])],
  ])('refuses %s and stores nothing', async (_case, bytes) => {
    const site = await loadSite()
    const result = await send(site, reportForm({ photo: photoFile(bytes, 'photo.png', 'image/png') }))

    expect(result).toMatchObject({
      success: false,
      errors: { photo: ['Only .jpg, .jpeg, .png and .webp photos are supported.'] },
    })
    expect(storedIssues(site)).toHaveLength(0)
    expect(site.photos.objects.size).toBe(0)
  })

  it('refuses a photo over 5 MB', async () => {
    const site = await loadSite()
    const large = new Uint8Array(5 * 1024 * 1024 + 1)
    large.set(jpegBytes())

    const result = await send(site, reportForm({ photo: photoFile(large) }))
    expect(result).toMatchObject({ success: false, errors: { photo: ['Max file size is 5MB.'] } })
    expect(site.photos.objects.size).toBe(0)
  })

  it('treats an empty file field as "no photo"', async () => {
    const site = await loadSite()
    expect((await send(site, reportForm({ photo: new File([], '') }))).success).toBe(true)
    expect(storedIssues(site)[0].photo_key).toBeNull()
  })

  it('keeps the report when the photo cannot be stored, and says so', async () => {
    const site = await loadSite()
    site.photos.failNextPut()

    const result = await send(site, reportForm({ photo: photoFile(jpegBytes()) }))
    expect(result.success).toBe(true)
    expect(result.message).toContain('photo could not be stored')
    expect(storedIssues(site)[0]).toMatchObject({ photo_key: null, photo_type: null, photo_bytes: 0 })
  })

  it('leaves no photo behind when the report itself cannot be stored', async () => {
    const site = await loadSite()
    await send(site)
    site.raw.exec(`CREATE TRIGGER refuse_insert BEFORE INSERT ON issues BEGIN SELECT RAISE(ABORT, 'disk is full at /var/db'); END`)

    const result = await send(site, reportForm({ photo: photoFile(jpegBytes()) }))
    expect(result).toEqual({
      success: false,
      message: 'The service is temporarily unavailable. Please try again in a few minutes.',
    })
    expect(site.photos.objects.size).toBe(0)
    expect(storedIssues(site)).toHaveLength(1)
  })
})

describe('limits', () => {
  it('allows one visitor five reports a day, then refuses', async () => {
    const site = await loadSite()

    for (let report = 0; report < 5; report += 1) {
      expect((await send(site)).success).toBe(true)
    }
    expect(await send(site)).toEqual({
      success: false,
      message: "You have reached today's limit for demo reports. Please come back tomorrow.",
    })
    expect(storedIssues(site)).toHaveLength(5)

    // Another visitor is not affected.
    site.visitor.ip = '198.51.100.20'
    expect((await send(site)).success).toBe(true)
  })

  it('counts every address of one IPv6 /64 as the same visitor', async () => {
    const site = await loadSite()

    for (let report = 0; report < 5; report += 1) {
      site.visitor.ip = `2001:db8:12:34::${(report + 1).toString(16)}`
      expect((await send(site)).success).toBe(true)
    }
    site.visitor.ip = '2001:db8:12:34:ffff:ffff:ffff:ffff'
    expect((await send(site)).success).toBe(false)

    // A different /64 is a different visitor.
    site.visitor.ip = '2001:db8:12:35::1'
    expect((await send(site)).success).toBe(true)
  })

  it('gives the visitor a new allowance the next day', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 2, 22, 0) })
    const site = await loadSite()

    for (let report = 0; report < 5; report += 1) await send(site)
    expect((await send(site)).success).toBe(false)

    vi.setSystemTime(Date.UTC(2026, 11, 3, 0, 5))
    expect((await send(site)).success).toBe(true)
  })

  it('does not count an attempt that was refused for its content', async () => {
    const site = await loadSite({ env: { BURST_LIMIT_PER_MINUTE: '5000' } })

    for (let attempt = 0; attempt < 20; attempt += 1) {
      expect((await send(site, reportForm({ description: 'short' }))).success).toBe(false)
    }
    expect(site.count(`SELECT COUNT(*) FROM sqlite_master WHERE name = 'counters'`)).toBe(0)
    for (let report = 0; report < 5; report += 1) {
      expect((await send(site)).success).toBe(true)
    }
  })

  it('stops for the day once all visitors together reach the daily total', async () => {
    const site = await loadSite()

    for (let report = 0; report < 200; report += 1) {
      site.visitor.ip = `198.51.100.${Math.floor(report / 5) + 1}`
      expect((await send(site)).success).toBe(true)
    }

    site.visitor.ip = '203.0.113.200'
    expect(await send(site)).toEqual({
      success: false,
      message: 'The demo is not taking new reports right now. Please try again later.',
    })
    expect(storedIssues(site)).toHaveLength(200)
  })

  it('stops when the demo holds its full number of reports, and stores no photo', async () => {
    const site = await loadSite()
    await send(site)
    site.raw.exec(`
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${site.store.STORE_LIMITS.reports - 1})
      INSERT INTO issues (id, created_at, category, description, address, status, priority, reason)
      SELECT 'filler-' || i, i, 'pothole', 'filler', 'filler', 'Submitted', 'Medium', 'Awaiting review' FROM n
    `)

    const result = await send(site, reportForm({ photo: photoFile(jpegBytes()) }))
    expect(result.message).toBe('The demo is not taking new reports right now. Please try again later.')
    expect(site.photos.objects.size).toBe(0)
    expect(site.count(`SELECT COUNT(*) FROM issues`)).toBe(site.store.STORE_LIMITS.reports)
  })

  it("does not use up a visitor's own reports for the day while the demo is full", async () => {
    const site = await loadSite({ env: { BURST_LIMIT_PER_MINUTE: '5000' } })
    await send(site)
    site.raw.exec(`
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${site.store.STORE_LIMITS.reports - 1})
      INSERT INTO issues (id, created_at, category, description, address, status, priority, reason)
      SELECT 'filler-' || i, i, 'pothole', 'filler', 'filler', 'Submitted', 'Medium', 'Awaiting review' FROM n
    `)

    for (let attempt = 0; attempt < 8; attempt += 1) {
      expect((await send(site)).message).toBe('The demo is not taking new reports right now. Please try again later.')
    }

    // With room again, the visitor still has four of their five reports for the day.
    site.raw.exec(`DELETE FROM issues WHERE id LIKE 'filler-%'`)
    for (let report = 0; report < 4; report += 1) {
      expect((await send(site)).success).toBe(true)
    }
    expect((await send(site)).message).toContain("today's limit")
  })

  it('slows a burst from one visitor before reading the form', async () => {
    const site = await loadSite()

    for (let attempt = 0; attempt < 10; attempt += 1) {
      expect((await send(site, reportForm({ description: 'short' }))).message).toBe(
        'Validation failed. Please check your inputs.'
      )
    }
    expect(await send(site)).toEqual({
      success: false,
      message: 'Too many requests. Please wait a minute and try again.',
    })

    // Counted on the /64 for IPv6 as well.
    for (let attempt = 0; attempt < 10; attempt += 1) {
      site.visitor.ip = `2001:db8:aa:bb::${(attempt + 1).toString(16)}`
      await send(site, reportForm({ description: 'short' }))
    }
    site.visitor.ip = '2001:db8:aa:bb:1:2:3:4'
    expect((await send(site)).message).toContain('Too many requests')
  })
})

describe('the bot check', () => {
  const CHECK_ON = { TURNSTILE_SECRET_KEY: 'test-secret', TURNSTILE_HOSTNAMES: 'civiclens.example' }

  it('stores a report that carries a token Cloudflare verified for the report form', async () => {
    const calls = mockSiteverify({ success: true, action: 'report', hostname: 'civiclens.example' })
    const site = await loadSite({ env: CHECK_ON })

    expect((await send(site, reportForm({ 'cf-turnstile-response': 'token-1' }))).success).toBe(true)
    expect(calls).toHaveLength(1)
    expect(calls[0].body.get('response')).toBe('token-1')
    expect(calls[0].body.get('remoteip')).toBe('203.0.113.7')
  })

  it.each([
    ['no token', null, { success: true, action: 'report', hostname: 'civiclens.example' }],
    ['a token Cloudflare rejects', 'token-1', { success: false }],
    ['a token made for the sign-in form', 'token-1', { success: true, action: 'login', hostname: 'civiclens.example' }],
    ['a token solved on another site', 'token-1', { success: true, action: 'report', hostname: 'attacker.example' }],
  ])('refuses a report with %s, before anything is counted or stored', async (_case, token, answer) => {
    mockSiteverify(answer)
    const site = await loadSite({ env: CHECK_ON })

    const result = await send(site, reportForm({ photo: photoFile(jpegBytes()), 'cf-turnstile-response': token }))
    expect(result).toEqual({
      success: false,
      message: 'The quick human check did not complete. Please try again.',
    })
    expect(site.count(`SELECT COUNT(*) FROM sqlite_master WHERE name IN ('issues', 'counters')`)).toBe(0)
    expect(site.photos.objects.size).toBe(0)
  })

  it('does not ask Cloudflare about a form it would refuse anyway', async () => {
    const calls = mockSiteverify({ success: true, action: 'report', hostname: 'civiclens.example' })
    const site = await loadSite({ env: CHECK_ON })

    await send(site, reportForm({ description: 'short', 'cf-turnstile-response': 'token-1' }))
    expect(calls).toHaveLength(0)
  })

  it('refuses every report in the deployed build when the check is not set up', async () => {
    const site = await loadSite({ production: true, env: { VISITOR_HASH_SECRET: 'salt' } })

    expect(await send(site)).toEqual({
      success: false,
      message: 'The service is temporarily unavailable. Please try again in a few minutes.',
    })
    expect(site.count(`SELECT COUNT(*) FROM sqlite_master WHERE name = 'issues'`)).toBe(0)
  })
})

describe('when something behind the form is away', () => {
  it('says the service is unavailable, with no detail', async () => {
    const site = await loadSite()
    site.outage.database = true

    const result = await send(site)
    expect(result).toEqual({
      success: false,
      message: 'The service is temporarily unavailable. Please try again in a few minutes.',
    })
  })

  it('refuses when the request itself cannot be read', async () => {
    const site = await loadSite()
    site.outage.request = true
    expect((await send(site)).success).toBe(false)
  })

  it('never passes an unexpected error on to the visitor', async () => {
    const site = await loadSite()
    const form = reportForm()
    vi.spyOn(form, 'get').mockImplementation(() => {
      throw new Error('secret internal detail at C:\\\\server\\\\path')
    })

    const result = await send(site, form)
    expect(result).toEqual({
      success: false,
      message: 'The report could not be sent. Please try again in a few minutes.',
    })
  })
})
