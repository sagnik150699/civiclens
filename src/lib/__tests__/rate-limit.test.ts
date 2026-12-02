import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const load = async () => {
  vi.resetModules()
  return import('@/lib/rate-limit')
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-02T09:00:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('isRateLimited', () => {
  it('allows the limit within a window, then refuses until the window moves on', async () => {
    const { isRateLimited } = await load()
    expect(isRateLimited('a', 2)).toBe(false)
    expect(isRateLimited('a', 2)).toBe(false)
    expect(isRateLimited('a', 2)).toBe(true)
    // Another caller has a window of their own.
    expect(isRateLimited('b', 2)).toBe(false)

    vi.advanceTimersByTime(60_001)
    expect(isRateLimited('a', 2)).toBe(false)
  })

  it('does not let refused calls extend the wait', async () => {
    const { isRateLimited } = await load()
    expect(isRateLimited('a', 1)).toBe(false)
    vi.advanceTimersByTime(30_000)
    expect(isRateLimited('a', 1)).toBe(true)
    vi.advanceTimersByTime(30_001)
    expect(isRateLimited('a', 1)).toBe(false)
  })

  it('keeps counting a busy caller while thousands of others come and go', async () => {
    const { isRateLimited } = await load()
    expect(isRateLimited('busy', 2)).toBe(false)
    for (let other = 0; other < 5000; other += 1) {
      isRateLimited(`other-${other}`, 2)
      // The busy caller keeps calling, so it is never the quietest entry.
      if (other % 500 === 0) isRateLimited('busy', 2)
    }
    expect(isRateLimited('busy', 2)).toBe(true)
  })
})
