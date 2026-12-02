import { vi } from 'vitest'

import { createBucket, createDatabase } from '@/test/fakes'

/**
 * The server code as a visitor meets it, for unit tests: the real actions, the
 * real store on an in-memory database, a fake photo bucket, and a request with
 * an address and a cookie jar.
 *
 * Every call starts from fresh modules, so limits counted in memory start
 * from zero too.
 */
export type SiteOptions = {
  /** Variables and secrets bound to the Worker. An empty string removes a default. */
  env?: Record<string, string>
  /** Behave as the deployed build does. */
  production?: boolean
}

export const STAFF = { username: 'e2e-staff', password: 'a long test passphrase 4821' } as const

const DEFAULT_ENV: Record<string, string> = {
  ADMIN_USERNAME: STAFF.username,
  ADMIN_PASSWORD: STAFF.password,
}

export async function loadSite(options: SiteOptions = {}) {
  vi.resetModules()

  const database = createDatabase()
  const photos = createBucket()
  const env: Record<string, string> = { ...DEFAULT_ENV, ...options.env }
  const kept: Promise<unknown>[] = []

  const visitor = {
    ip: '203.0.113.7',
    cookies: new Map<string, string>(),
    cookieLog: [] as { name: string; value: string; maxAgeSeconds: number }[],
  }
  const outage = { database: false, bucket: false, request: false }

  vi.doMock('@/lib/cf-env', () => ({
    isProduction: () => options.production === true,
    getDb: () => (outage.database ? undefined : database.db),
    getPhotoBucket: () => (outage.bucket ? undefined : photos.bucket),
    readEnv: (name: string) => env[name] || undefined,
    keepAlive: (work: Promise<unknown>) => {
      kept.push(work.catch(() => undefined))
    },
  }))

  vi.doMock('@/lib/request-context', async () => {
    const { addressScope } = await import('@/lib/address')
    return {
      getRequestContext: async () =>
        outage.request
          ? null
          : {
              ip: visitor.ip,
              scope: addressScope(visitor.ip),
              getCookie: (name: string) => visitor.cookies.get(name),
              setCookie: (name: string, value: string, maxAgeSeconds: number) => {
                visitor.cookieLog.push({ name, value, maxAgeSeconds })
                if (maxAgeSeconds <= 0 || value === '') visitor.cookies.delete(name)
                else visitor.cookies.set(name, value)
              },
            },
    }
  })

  const [staff, reports, store, auth, humanCheck] = await Promise.all([
    import('@/lib/actions'),
    import('@/lib/issue-actions'),
    import('@/lib/store'),
    import('@/lib/auth'),
    import('@/lib/human-check'),
  ])

  /** Work the site asked to be allowed to finish after the response. */
  const settle = async () => {
    await Promise.all(kept)
  }

  const count = (sql: string, ...values: (string | number)[]): number => {
    const row = database.raw.prepare(sql).get(...values) as Record<string, number> | undefined
    return Number(Object.values(row ?? { n: 0 })[0])
  }

  return {
    staff,
    reports,
    store,
    auth,
    humanCheck,
    raw: database.raw,
    photos,
    env,
    visitor,
    outage,
    kept,
    settle,
    count,
  }
}

export type Site = Awaited<ReturnType<typeof loadSite>>

/** A report form as the browser sends it. */
export function reportForm(overrides: Record<string, string | File | null> = {}): FormData {
  const form = new FormData()
  const fields: Record<string, string | File | null> = {
    description: 'A deep pothole in the left lane near the bus stop.',
    category: 'pothole',
    address: '12 Example Street',
    lat: '22.5726',
    lng: '88.3639',
    ...overrides,
  }
  for (const [name, value] of Object.entries(fields)) {
    if (value !== null) form.set(name, value)
  }
  return form
}

export function signInForm(username: string, password: string, token?: string): FormData {
  const form = new FormData()
  form.set('username', username)
  form.set('password', password)
  if (token !== undefined) form.set('cf-turnstile-response', token)
  return form
}

/** Signs the test visitor in as staff. Leaves the session cookie in the visitor's jar. */
export async function signIn(site: Site): Promise<void> {
  await site.staff.login(undefined, signInForm(STAFF.username, STAFF.password)).catch((signal: unknown) => {
    if ((signal as { name?: string }).name !== 'RedirectSignal') throw signal
  })
  if (site.visitor.cookies.size === 0) throw new Error('The test sign-in did not set a session cookie.')
}

/** A Cloudflare siteverify stand-in. Returns the recorded calls. */
export function mockSiteverify(answer: Record<string, unknown> | 'network-error' | 'server-error') {
  const calls: { url: string; body: URLSearchParams }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), body: new URLSearchParams(String(init?.body ?? '')) })
      if (answer === 'network-error') throw new TypeError('fetch failed')
      if (answer === 'server-error') return new Response('upstream error', { status: 503 })
      return Response.json(answer)
    })
  )
  return calls
}
