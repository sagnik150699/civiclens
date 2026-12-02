import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { jpegBytes, pngBytes } from '@/test/fakes'
import { loadSite, reportForm, signIn, type Site } from '@/test/site'

/** The staff-only address a report's photo is served from. */
async function loadRoute(site: Site) {
  const route = await import('@/app/admin/photos/[id]/route')
  return (id: string) =>
    route.GET(new Request(`https://civiclens.example/admin/photos/${id}`), { params: Promise.resolve({ id }) })
}

async function storeReport(site: Site, photo?: File): Promise<string> {
  const result = await site.reports.submitIssue({ success: false, message: '' }, reportForm(photo ? { photo } : {}))
  if (!result.success) throw new Error(`The test report was not stored: ${result.message}`)
  const row = site.raw.prepare(`SELECT id FROM issues ORDER BY created_at DESC, rowid DESC LIMIT 1`).get() as {
    id: string
  }
  return row.id
}

const photo = (bytes: Uint8Array, name = 'photo.jpg', type = 'image/jpeg') => new File([bytes as BlobPart], name, { type })

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('a report photo', () => {
  it('is "not found" for a stranger, whether or not it exists', async () => {
    const site = await loadSite()
    const withPhoto = await storeReport(site, photo(jpegBytes()))
    const withoutPhoto = await storeReport(site)
    const get = await loadRoute(site)

    const answers = await Promise.all(
      [withPhoto, withoutPhoto, '0b5f7f0e-58c1-4d0e-9a43-0a4b7f1d2c3e', 'not-an-id'].map(async (id) => {
        const response = await get(id)
        return { status: response.status, body: await response.text(), type: response.headers.get('content-type') }
      })
    )

    for (const answer of answers) {
      expect(answer).toEqual({ status: 404, body: 'Not found\n', type: 'text/plain; charset=utf-8' })
    }
  })

  it('is "not found" for a made-up or signed-out session', async () => {
    const site = await loadSite()
    const id = await storeReport(site, photo(jpegBytes()))
    const get = await loadRoute(site)

    site.visitor.cookies.set(site.auth.SESSION_COOKIE, 'A'.repeat(43))
    expect((await get(id)).status).toBe(404)

    await signIn(site)
    expect((await get(id)).status).toBe(200)
    await site.staff.logout().catch(() => undefined)
    expect((await get(id)).status).toBe(404)
  })

  it('reaches signed-in staff as a picture that can do nothing else', async () => {
    const site = await loadSite()
    const bytes = pngBytes(640, 480)
    // The sender called it a web page; the server stored what the bytes are.
    const id = await storeReport(site, photo(bytes, 'page.html', 'text/html'))
    await signIn(site)
    const get = await loadRoute(site)

    const response = await get(id)
    expect(response.status).toBe(200)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes)
    expect(Object.fromEntries(response.headers)).toMatchObject({
      'content-type': 'image/png',
      'content-length': String(bytes.length),
      'content-disposition': 'inline',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
      'cross-origin-resource-policy': 'same-origin',
      'x-robots-tag': 'noindex',
    })
  })

  it('keeps that policy when the site-wide header rules are applied on top', async () => {
    // A header rule replaces the value a route sets for itself, so the photo
    // address needs a rule of its own, placed after the rule for every page.
    const { default: nextConfig } = await import('../../../../../next.config')
    const rules = await nextConfig.headers!()
    const policies = rules
      .filter((rule) => ['/(.*)', '/admin/photos/:id'].includes(rule.source))
      .flatMap((rule) =>
        rule.headers
          .filter((header) => header.key.toLowerCase() === 'content-security-policy')
          .map((header) => ({ source: rule.source, value: header.value }))
      )

    expect(policies).toHaveLength(2)
    expect(policies.at(-1)).toEqual({ source: '/admin/photos/:id', value: "default-src 'none'; frame-ancestors 'none'; sandbox" })
  })

  it('is "not found" for staff when the report has no photo or the id is not one', async () => {
    const site = await loadSite()
    const id = await storeReport(site)
    await signIn(site)
    const get = await loadRoute(site)

    for (const wanted of [id, '0b5f7f0e-58c1-4d0e-9a43-0a4b7f1d2c3e', '../../etc/passwd', `${id}.jpg`]) {
      expect((await get(wanted)).status).toBe(404)
    }
  })

  it('is never served as anything but one of the three photo types', async () => {
    const site = await loadSite()
    const id = await storeReport(site, photo(jpegBytes()))
    await signIn(site)
    const get = await loadRoute(site)

    site.raw.exec(`UPDATE issues SET photo_type = 'text/html'`)
    expect((await get(id)).status).toBe(404)
  })

  it('is "not found", not an error page, when storage or the database is away', async () => {
    const site = await loadSite()
    const id = await storeReport(site, photo(jpegBytes()))
    await signIn(site)
    const get = await loadRoute(site)

    site.photos.objects.clear()
    expect((await get(id)).status).toBe(404)

    site.outage.bucket = true
    expect((await get(id)).status).toBe(404)

    site.outage.bucket = false
    site.outage.database = true
    const response = await get(id)
    expect(response.status).toBe(404)
    expect(await response.text()).toBe('Not found\n')
  })
})
