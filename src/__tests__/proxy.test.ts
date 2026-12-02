import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { loadSite, signIn, signInForm, type Site } from '@/test/site'

/** What runs before the pages: sign-in redirects, Markdown versions and the QUERY search method. */
const ORIGIN = 'https://civiclens.example'

async function loadProxy(site: Site) {
  const { proxy, config } = await import('@/proxy')
  const call = (path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const token = site.visitor.cookies.get(site.auth.SESSION_COOKIE)
    const headers = new Headers(init.headers)
    if (token !== undefined) headers.set('cookie', `${site.auth.SESSION_COOKIE}=${token}`)
    return proxy(new NextRequest(`${ORIGIN}${path}`, { method: init.method, headers, body: init.body }))
  }
  return { call, config }
}

const passedOn = (response: Response) => response.headers.get('x-middleware-next') === '1'

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the dashboard and the sign-in page', () => {
  it('sends a visitor without a session from the dashboard to the sign-in page', async () => {
    const site = await loadSite()
    const { call } = await loadProxy(site)

    const response = await call('/admin')
    expect(response.status).toBeGreaterThanOrEqual(300)
    expect(response.status).toBeLessThan(400)
    expect(response.headers.get('location')).toBe(`${ORIGIN}/login`)
  })

  it('does the same for a made-up cookie', async () => {
    const site = await loadSite()
    const { call } = await loadProxy(site)

    for (const cookie of ['A'.repeat(43), 'true', '']) {
      site.visitor.cookies.set(site.auth.SESSION_COOKIE, cookie)
      expect((await call('/admin')).headers.get('location')).toBe(`${ORIGIN}/login`)
    }
  })

  it('lets signed-in staff through, and takes them from the sign-in page to the dashboard', async () => {
    const site = await loadSite()
    await signIn(site)
    const { call } = await loadProxy(site)

    expect(passedOn(await call('/admin'))).toBe(true)
    expect((await call('/login')).headers.get('location')).toBe(`${ORIGIN}/admin`)
  })

  it('shows the sign-in page to everyone else', async () => {
    const site = await loadSite()
    const { call } = await loadProxy(site)
    expect(passedOn(await call('/login'))).toBe(true)
  })

  it('treats a database problem as "not signed in"', async () => {
    const site = await loadSite()
    await signIn(site)
    const { call } = await loadProxy(site)
    site.outage.database = true

    expect((await call('/admin')).headers.get('location')).toBe(`${ORIGIN}/login`)
    expect(passedOn(await call('/login'))).toBe(true)
  })

  it('covers the dashboard, the sign-in page and the search addresses', async () => {
    const site = await loadSite()
    const { config } = await loadProxy(site)
    expect(config.matcher).toEqual(
      expect.arrayContaining(['/', '/privacy', '/admin', '/login', '/agent-search', '/.well-known/search'])
    )
  })
})

describe('Markdown versions of the pages', () => {
  it('serves the Markdown twin when an agent asks for text/markdown', async () => {
    const site = await loadSite()
    const { call } = await loadProxy(site)

    const home = await call('/', { headers: { accept: 'text/markdown, text/html;q=0.8' } })
    expect(home.headers.get('x-middleware-rewrite')).toBe(`${ORIGIN}/index.md`)

    const privacy = await call('/privacy', { headers: { accept: 'TEXT/MARKDOWN' } })
    expect(privacy.headers.get('x-middleware-rewrite')).toBe(`${ORIGIN}/privacy.md`)
  })

  it('serves the page itself to browsers', async () => {
    const site = await loadSite()
    const { call } = await loadProxy(site)

    expect(passedOn(await call('/', { headers: { accept: 'text/html,application/xhtml+xml' } }))).toBe(true)
    expect(passedOn(await call('/privacy'))).toBe(true)
  })

  it('never swaps a form post for a Markdown page', async () => {
    const site = await loadSite()
    const { call } = await loadProxy(site)

    const response = await call('/', { method: 'POST', headers: { accept: 'text/markdown' }, body: 'x' })
    expect(passedOn(response)).toBe(true)
  })

  it('marks both versions of those pages as depending on the Accept header', async () => {
    const { default: nextConfig } = await import('../../next.config')
    const rules = await nextConfig.headers!()

    for (const page of ['/', '/privacy']) {
      const rule = rules.find((candidate) => candidate.source === page)
      expect(rule?.headers, page).toContainEqual({ key: 'Vary', value: 'Accept' })
    }
  })
})

describe('clean-up', () => {
  it('deletes counts that are past their time on any page view, without waiting for a report', async () => {
    const start = Date.UTC(2026, 11, 2, 8, 0)
    vi.useFakeTimers({ toFake: ['Date'], now: start })
    const site = await loadSite()
    const { call } = await loadProxy(site)

    // One wrong sign-in leaves counts behind.
    await site.staff.login(undefined, signInForm('nobody', 'nothing'))
    await site.settle()
    expect(site.count(`SELECT COUNT(*) FROM counters`)).toBeGreaterThan(0)

    vi.setSystemTime(start + 3 * 60 * 60 * 1000)
    expect(passedOn(await call('/'))).toBe(true)
    await site.settle()
    expect(site.count(`SELECT COUNT(*) FROM counters`)).toBe(0)
  })

  it('is no trouble on a database nobody has used yet', async () => {
    const site = await loadSite()
    const { call } = await loadProxy(site)

    expect(passedOn(await call('/privacy'))).toBe(true)
    await site.settle()
    expect(console.error).not.toHaveBeenCalled()
  })

  it('never holds a page up when the database is away', async () => {
    const site = await loadSite()
    const { call } = await loadProxy(site)
    site.outage.database = true

    expect(passedOn(await call('/'))).toBe(true)
    await site.settle()
  })
})

describe('the search addresses', () => {
  it('answers the QUERY method itself', async () => {
    const site = await loadSite()
    const { call } = await loadProxy(site)

    for (const path of ['/agent-search', '/.well-known/search']) {
      const response = await call(path, {
        method: 'QUERY',
        headers: { 'content-type': 'text/plain', 'cf-connecting-ip': '203.0.113.60' },
        body: 'staff dashboard',
      })
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toBe('text/markdown; charset=utf-8')
      expect(await response.text()).toContain('Staff dashboard')
    }
  })

  it('leaves GET and POST to the route', async () => {
    const site = await loadSite()
    const { call } = await loadProxy(site)

    expect(passedOn(await call('/agent-search?q=report'))).toBe(true)
    expect(passedOn(await call('/.well-known/search', { method: 'POST', body: 'report' }))).toBe(true)
  })
})
