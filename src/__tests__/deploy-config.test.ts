import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deployConfig from '../../cloudflare.config'

/** What each mode would put on Cloudflare, read from the deployment file itself. */
type Binding = { type: string; value?: string }
type Worker = {
  name: string
  domains: string[]
  workersDev: boolean
  previewUrls: boolean
  env: Record<string, Binding>
}

const workerFor = (mode: string | undefined): Worker =>
  (deployConfig as unknown as (context: { mode?: string }) => { worker: Worker })({ mode }).worker

const LIVE_NAME = 'civiclens'
const LIVE_ADDRESS = 'civiclens.codingliquids.com'

beforeEach(() => {
  vi.stubEnv('CIVICLENS_NO_DOMAIN', '')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('what each mode deploys', () => {
  it('gives the live name and address to the production mode only', () => {
    expect(workerFor('production')).toMatchObject({ name: LIVE_NAME, domains: [LIVE_ADDRESS] })

    // A command that names no mode at all is not the live site either.
    for (const mode of ['e2e', 'development', 'staging', 'Production', '', undefined]) {
      const worker = workerFor(mode)
      expect(worker.name, String(mode)).not.toBe(LIVE_NAME)
      expect(worker.domains, String(mode)).toEqual([])
      expect(worker.env.DEPLOY_MODE.value, String(mode)).not.toBe('production')
    }
  })

  it('can upload the live Worker without its address', () => {
    vi.stubEnv('CIVICLENS_NO_DOMAIN', '1')
    expect(workerFor('production')).toMatchObject({ name: LIVE_NAME, domains: [] })
  })

  it('never opens a second address in any mode', () => {
    for (const mode of ['production', 'development', 'e2e']) {
      expect(workerFor(mode), mode).toMatchObject({ workersDev: false, previewUrls: false })
    }
  })

  it('holds no sign-in value for the live site, and tells the code which mode it runs in', () => {
    const live = workerFor('production').env

    const withValues = Object.entries(live)
      .filter(([, binding]) => binding.type === 'text')
      .map(([name]) => name)
      .sort()
    expect(withValues).toEqual(['DEPLOY_MODE', 'TURNSTILE_HOSTNAMES'])
    expect(live.DEPLOY_MODE.value).toBe('production')
    expect(live.TURNSTILE_HOSTNAMES.value).toBe(LIVE_ADDRESS)
  })

  it('accepts bot-check tokens from this computer in local modes only', () => {
    expect(workerFor('development').env.TURNSTILE_HOSTNAMES.value).toBe('localhost,127.0.0.1')
    expect(workerFor('e2e').env.TURNSTILE_HOSTNAMES.value).toBe('localhost,127.0.0.1')
    expect(workerFor('e2e').env.DEPLOY_MODE.value).toBe('e2e')
  })
})
