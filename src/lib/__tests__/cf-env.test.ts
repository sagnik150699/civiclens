import { afterEach, describe, expect, it, vi } from 'vitest'

import { isProduction, readEnv } from '@/lib/cf-env'
import { env } from '@/test/stubs/cloudflare-workers'

afterEach(() => {
  for (const name of Object.keys(env)) delete env[name]
  vi.unstubAllEnvs()
})

describe('telling the live site from a local run', () => {
  it('is not the live site under the tests or in local development', () => {
    expect(isProduction()).toBe(false)

    env.DEPLOY_MODE = 'development'
    expect(isProduction()).toBe(false)
    env.DEPLOY_MODE = 'e2e'
    expect(isProduction()).toBe(false)
  })

  it('is the live site when the Worker was deployed in production mode', () => {
    env.DEPLOY_MODE = 'production'
    expect(isProduction()).toBe(true)
  })

  it('is the live site when the code was built for production, whatever mode it was deployed in', () => {
    vi.stubEnv('NODE_ENV', 'production')
    expect(isProduction()).toBe(true)

    env.DEPLOY_MODE = 'e2e'
    expect(isProduction()).toBe(true)
  })
})

describe('reading a variable', () => {
  it('takes the value bound to the Worker, and ignores an empty one', () => {
    expect(readEnv('TURNSTILE_HOSTNAMES')).toBeUndefined()

    env.TURNSTILE_HOSTNAMES = 'civiclens.example'
    expect(readEnv('TURNSTILE_HOSTNAMES')).toBe('civiclens.example')

    env.TURNSTILE_HOSTNAMES = ''
    expect(readEnv('TURNSTILE_HOSTNAMES')).toBeUndefined()
  })
})
