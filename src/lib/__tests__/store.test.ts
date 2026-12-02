import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { loadSite } from '@/test/site'

const DAY = 24 * 60 * 60 * 1000

function newIssue(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    createdAt: 1_800_000_000_000,
    category: 'pothole' as const,
    description: 'A deep pothole near the bus stop.',
    address: '12 Example Street',
    lat: 22.5,
    lng: 88.3,
    photoKey: null,
    photoType: null,
    photoBytes: 0,
    ...overrides,
  }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('periods', () => {
  it('names the UTC day, hour and quarter of an hour', async () => {
    const { store } = await loadSite()
    const at = Date.UTC(2026, 11, 2, 13, 47, 30)

    expect(store.dayPeriod(at)).toEqual({ key: 'd:2026-12-02', expiresAt: Date.UTC(2026, 11, 4) })
    expect(store.hourPeriod(at)).toEqual({ key: 'h:2026-12-02T13', expiresAt: Date.UTC(2026, 11, 2, 15) })

    const quarter = store.quarterHourPeriod(at)
    expect(quarter.key).toBe(store.quarterHourPeriod(Date.UTC(2026, 11, 2, 13, 45)).key)
    expect(quarter.key).not.toBe(store.quarterHourPeriod(Date.UTC(2026, 11, 2, 13, 44, 59)).key)
    expect(quarter.expiresAt).toBe(Date.UTC(2026, 11, 2, 14, 15))
  })
})

describe('counters', () => {
  it('allows uses up to the limit and refuses the next', async () => {
    const { store } = await loadSite()
    const today = store.dayPeriod()

    for (let use = 0; use < 3; use += 1) {
      expect(await store.takeCount(today, 'report', 'visitor-a', 3)).toBe(true)
    }
    expect(await store.takeCount(today, 'report', 'visitor-a', 3)).toBe(false)
    expect(await store.takeCount(today, 'report', 'visitor-a', 3)).toBe(false)
  })

  it('keeps visitors, buckets and periods apart', async () => {
    const { store } = await loadSite()
    const today = store.dayPeriod()
    const tomorrow = store.dayPeriod(Date.now() + DAY)

    expect(await store.takeCount(today, 'report', 'visitor-a', 1)).toBe(true)
    expect(await store.takeCount(today, 'report', 'visitor-a', 1)).toBe(false)

    expect(await store.takeCount(today, 'report', 'visitor-b', 1)).toBe(true)
    expect(await store.takeCount(today, 'sign-in', 'visitor-a', 1)).toBe(true)
    expect(await store.takeCount(tomorrow, 'report', 'visitor-a', 1)).toBe(true)
  })

  it('never lets requests arriving together squeeze under the limit', async () => {
    const { store } = await loadSite()
    const today = store.dayPeriod()

    const results = await Promise.all(
      Array.from({ length: 40 }, () => store.takeCount(today, 'report-all', 'all', 7))
    )
    expect(results.filter(Boolean)).toHaveLength(7)
  })

  it('refuses everything when the limit is zero or less', async () => {
    const { store } = await loadSite()
    const today = store.dayPeriod()

    expect(await store.takeCount(today, 'report', 'visitor-a', 0)).toBe(false)
    expect(await store.takeCount(today, 'report', 'visitor-b', -1)).toBe(false)
  })

  it('gives a use back, and never below zero', async () => {
    const { store, count } = await loadSite()
    const today = store.dayPeriod()

    expect(await store.takeCount(today, 'sign-in', 'visitor-a', 1)).toBe(true)
    expect(await store.takeCount(today, 'sign-in', 'visitor-a', 1)).toBe(false)

    await store.giveBack(today, 'sign-in', 'visitor-a')
    expect(await store.takeCount(today, 'sign-in', 'visitor-a', 1)).toBe(true)

    await store.giveBack(today, 'sign-in', 'visitor-a')
    await store.giveBack(today, 'sign-in', 'visitor-a')
    await store.giveBack(today, 'sign-in', 'never-seen')
    expect(count(`SELECT used FROM counters WHERE subject = 'visitor-a'`)).toBe(0)
  })

  it('refuses instead of skipping the count when the database is away', async () => {
    const { store, outage } = await loadSite()
    outage.database = true

    await expect(store.takeCount(store.dayPeriod(), 'report', 'visitor-a', 5)).rejects.toMatchObject({
      name: 'GuardError',
      code: 'unavailable',
    })
    // Giving back is best effort: it must not throw.
    await expect(store.giveBack(store.dayPeriod(), 'report', 'visitor-a')).resolves.toBeUndefined()
  })

  it('turns a database error into the same refusal, without its text', async () => {
    const { store, raw } = await loadSite()
    await store.takeCount(store.dayPeriod(), 'report', 'visitor-a', 5)
    raw.exec('DROP TABLE counters')

    const failure = await store.takeCount(store.dayPeriod(), 'report', 'visitor-a', 5).catch((error) => error)
    expect(failure).toMatchObject({ name: 'GuardError', code: 'unavailable' })
    expect(String(failure.message)).not.toMatch(/counters|sql|table/i)
  })

  it('clears out rows that are past their keep time', async () => {
    const { store, raw, settle, count } = await loadSite()
    const today = store.dayPeriod()
    // The first use creates the tables; the clean-up it starts finds nothing yet.
    await store.takeCount(today, 'report', 'visitor-a', 5)
    await settle()

    raw
      .prepare(`INSERT INTO counters (period, bucket, subject, used, expires_at) VALUES ('d:old', 'report', 'x', 3, ?)`)
      .run(Date.now() - 1000)
    raw
      .prepare(`INSERT INTO staff_sessions (token_hash, created_at, expires_at) VALUES ('old', 1, ?)`)
      .run(Date.now() - 1000)

    // Within the hour nothing is cleaned again.
    await store.takeCount(today, 'report', 'visitor-a', 5)
    await settle()
    expect(count(`SELECT COUNT(*) FROM counters WHERE period = 'd:old'`)).toBe(1)

    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61 * 60 * 1000 })
    await store.takeCount(store.dayPeriod(), 'report', 'visitor-a', 5)
    await settle()
    expect(count(`SELECT COUNT(*) FROM counters WHERE period = 'd:old'`)).toBe(0)
    expect(count(`SELECT COUNT(*) FROM staff_sessions`)).toBe(0)
    expect(count(`SELECT COUNT(*) FROM counters WHERE subject = 'visitor-a'`)).toBeGreaterThan(0)
  })
})

describe('reports', () => {
  it('stores a report with the starting status, priority and note', async () => {
    const { store } = await loadSite()

    expect(await store.insertIssue(newIssue('11111111-1111-4111-8111-111111111111'))).toBe(true)
    const [report] = await store.listIssues()

    expect(report).toMatchObject({
      id: '11111111-1111-4111-8111-111111111111',
      category: 'pothole',
      description: 'A deep pothole near the bus stop.',
      address: '12 Example Street',
      location: { lat: 22.5, lng: 88.3 },
      photoUrl: null,
      status: 'Submitted',
      priority: 'Medium',
      reason: 'Awaiting review',
    })
    expect(report.createdAt).toEqual(new Date(1_800_000_000_000))
  })

  it('lists the newest first and no more than asked for', async () => {
    const { store } = await loadSite()
    for (let index = 0; index < 5; index += 1) {
      await store.insertIssue(newIssue(`00000000-0000-4000-8000-00000000000${index}`, { createdAt: 1000 + index }))
    }

    const newest = await store.listIssues(3)
    expect(newest.map((report) => report.id.slice(-1))).toEqual(['4', '3', '2'])
    expect(await store.countIssues()).toBe(5)
  })

  it('points a photo at the staff-only address, never at the storage key', async () => {
    const { store } = await loadSite()
    const id = '22222222-2222-4222-8222-222222222222'
    await store.insertIssue(
      newIssue(id, { photoKey: `issues/${id}.jpg`, photoType: 'image/jpeg', photoBytes: 1234 })
    )

    const [report] = await store.listIssues()
    expect(report.photoUrl).toBe(`/admin/photos/${id}`)
    expect(JSON.stringify(report)).not.toContain('issues/')
    expect(await store.findIssuePhoto(id)).toEqual({ key: `issues/${id}.jpg`, type: 'image/jpeg' })
    expect(await store.findIssuePhoto('33333333-3333-4333-8333-333333333333')).toBeNull()
  })

  it('reads a stored value it does not know as the safe default', async () => {
    const { store, raw } = await loadSite()
    await store.insertIssue(newIssue('44444444-4444-4444-8444-444444444444'))
    raw.exec(`UPDATE issues SET status = 'Hacked', priority = 'Urgent!!', category = 'unknown'`)

    const [report] = await store.listIssues()
    expect(report.status).toBe('Submitted')
    expect(report.priority).toBe('Medium')
    expect(report.category).toBe('pothole')
  })

  it('refuses a report once the demo holds its full number of reports', async () => {
    const { store, raw } = await loadSite()
    await store.insertIssue(newIssue('55555555-5555-4555-8555-555555555555'))
    raw.exec(`
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${store.STORE_LIMITS.reports - 1})
      INSERT INTO issues (id, created_at, category, description, address, status, priority, reason)
      SELECT 'filler-' || i, i, 'pothole', 'filler', 'filler', 'Submitted', 'Medium', 'Awaiting review' FROM n
    `)
    expect(await store.countIssues()).toBe(store.STORE_LIMITS.reports)

    expect(await store.hasRoomFor(0)).toBe(false)
    expect(await store.insertIssue(newIssue('66666666-6666-4666-8666-666666666666'))).toBe(false)
    expect(await store.countIssues()).toBe(store.STORE_LIMITS.reports)

    // Deleting one makes room for one.
    await store.removeIssue('55555555-5555-4555-8555-555555555555')
    expect(await store.hasRoomFor(0)).toBe(true)
    expect(await store.insertIssue(newIssue('66666666-6666-4666-8666-666666666666'))).toBe(true)
  })

  it('refuses a photo that would take the stored photos over their total size', async () => {
    const { store } = await loadSite()
    const almostFull = store.STORE_LIMITS.photoBytes - 1000
    await store.insertIssue(
      newIssue('77777777-7777-4777-8777-777777777777', {
        photoKey: 'issues/7.jpg',
        photoType: 'image/jpeg',
        photoBytes: almostFull,
      })
    )

    expect(await store.hasRoomFor(1001)).toBe(false)
    expect(await store.hasRoomFor(1000)).toBe(true)
    expect(
      await store.insertIssue(
        newIssue('88888888-8888-4888-8888-888888888888', {
          photoKey: 'issues/8.jpg',
          photoType: 'image/jpeg',
          photoBytes: 1001,
        })
      )
    ).toBe(false)
    // A report without a photo still fits.
    expect(await store.insertIssue(newIssue('99999999-9999-4999-8999-999999999999'))).toBe(true)
  })

  it('never stores more reports than the limit when many arrive together', async () => {
    const { store, raw } = await loadSite()
    await store.countIssues()
    raw.exec(`
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${store.STORE_LIMITS.reports - 3})
      INSERT INTO issues (id, created_at, category, description, address, status, priority, reason)
      SELECT 'filler-' || i, i, 'pothole', 'filler', 'filler', 'Submitted', 'Medium', 'Awaiting review' FROM n
    `)

    const results = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        store.insertIssue(newIssue(`aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa${String(index).padStart(2, '0')}`))
      )
    )
    expect(results.filter(Boolean)).toHaveLength(3)
    expect(await store.countIssues()).toBe(store.STORE_LIMITS.reports)
  })

  it('changes a status and the details of one report only', async () => {
    const { store } = await loadSite()
    const first = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
    const second = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2'
    await store.insertIssue(newIssue(first, { createdAt: 2 }))
    await store.insertIssue(newIssue(second, { createdAt: 1 }))

    expect((await store.setIssueStatus(first, 'Resolved'))?.status).toBe('Resolved')
    const edited = await store.setIssueDetails(first, {
      status: 'In Progress',
      priority: 'High',
      reason: 'Crew booked for Friday',
      address: '14 Example Street',
      lat: 1.5,
      lng: -2.5,
    })
    expect(edited).toMatchObject({
      status: 'In Progress',
      priority: 'High',
      reason: 'Crew booked for Friday',
      address: '14 Example Street',
      location: { lat: 1.5, lng: -2.5 },
    })

    const [, untouched] = await store.listIssues()
    expect(untouched).toMatchObject({ id: second, status: 'Submitted', address: '12 Example Street' })
  })

  it('says so when the report to change or delete does not exist', async () => {
    const { store } = await loadSite()
    const missing = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

    expect(await store.setIssueStatus(missing, 'Resolved')).toBeNull()
    expect(
      await store.setIssueDetails(missing, {
        status: 'Resolved',
        priority: 'Low',
        reason: 'none',
        address: 'none',
        lat: 0,
        lng: 0,
      })
    ).toBeNull()
    expect(await store.removeIssue(missing)).toBeUndefined()
  })

  it('deletes a report and hands back its photo key', async () => {
    const { store } = await loadSite()
    const withPhoto = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1'
    const plain = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2'
    await store.insertIssue(newIssue(withPhoto, { photoKey: 'issues/d1.png', photoType: 'image/png', photoBytes: 9 }))
    await store.insertIssue(newIssue(plain))

    expect(await store.removeIssue(withPhoto)).toEqual({ photoKey: 'issues/d1.png' })
    expect(await store.removeIssue(plain)).toEqual({ photoKey: null })
    expect(await store.countIssues()).toBe(0)
  })

  it('treats text in a report as text, whatever it looks like', async () => {
    const { store, count } = await loadSite()
    const id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
    const nasty = `'); DROP TABLE issues; --`
    await store.insertIssue(newIssue(id, { description: nasty, address: nasty }))

    const [report] = await store.listIssues()
    expect(report.description).toBe(nasty)
    expect(await store.setIssueStatus(`${id}' OR '1'='1`, 'Resolved')).toBeNull()
    expect(count(`SELECT COUNT(*) FROM issues WHERE status = 'Resolved'`)).toBe(0)
  })
})

describe('staff sessions', () => {
  it('keeps a session until it runs out or is dropped', async () => {
    const { store } = await loadSite()
    const now = 1_800_000_000_000

    await store.saveSession('hash-a', now + 1000, now)
    expect(await store.hasSession('hash-a', now)).toBe(true)
    expect(await store.hasSession('hash-a', now + 999)).toBe(true)
    expect(await store.hasSession('hash-a', now + 1000)).toBe(false)
    expect(await store.hasSession('hash-b', now)).toBe(false)

    await store.dropSession('hash-a')
    expect(await store.hasSession('hash-a', now)).toBe(false)
    await expect(store.dropSession('hash-a')).resolves.toBeUndefined()
  })

  it('keeps only the newest five sessions', async () => {
    const { store, count } = await loadSite()
    const now = 1_800_000_000_000

    for (let index = 0; index < 8; index += 1) {
      await store.saveSession(`hash-${index}`, now + 100_000, now + index)
    }

    expect(count(`SELECT COUNT(*) FROM staff_sessions`)).toBe(5)
    expect(await store.hasSession('hash-2', now + 10)).toBe(false)
    expect(await store.hasSession('hash-3', now + 10)).toBe(true)
    expect(await store.hasSession('hash-7', now + 10)).toBe(true)
  })

  it('removes sessions that have run out when a new one starts', async () => {
    const { store, count } = await loadSite()
    const now = 1_800_000_000_000

    await store.saveSession('old', now + 10, now)
    await store.saveSession('new', now + 100_000, now + 50)
    expect(count(`SELECT COUNT(*) FROM staff_sessions`)).toBe(1)
    expect(await store.hasSession('new', now + 60)).toBe(true)
  })

  it('answers "unavailable", never "signed in", when the database is away', async () => {
    const { store, outage } = await loadSite()
    await store.saveSession('hash-a', Date.now() + 100_000)
    outage.database = true

    await expect(store.hasSession('hash-a')).rejects.toMatchObject({ code: 'unavailable' })
    await expect(store.saveSession('hash-b', Date.now() + 100_000)).rejects.toMatchObject({ code: 'unavailable' })
  })
})
