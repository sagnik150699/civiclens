import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  absoluteUrl,
  buildDiscoveryMarkdown,
  buildHomeMarkdown,
  buildLlmsTxt,
  faqItems,
  primaryDiscoveryLinks,
} from '@/lib/discovery'
import { BASE_URL, siteConfig } from '@/lib/site'

const HOSTNAME = new URL(BASE_URL).hostname
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z0-9.-]*[A-Za-z]{2,}/

/** The text with this site's own address taken out, to look for any other mention of its parent domain. */
const withoutOwnAddress = (text: string) => text.split(HOSTNAME).join('')

describe('the published text', () => {
  const published = [buildHomeMarkdown(), buildDiscoveryMarkdown('privacy'), buildLlmsTxt()]

  it('builds absolute links on this site only', () => {
    expect(absoluteUrl('/')).toBe(BASE_URL)
    expect(absoluteUrl('/privacy')).toBe(`${BASE_URL}/privacy`)
    for (const link of primaryDiscoveryLinks) {
      expect(absoluteUrl(link.path).startsWith(BASE_URL)).toBe(true)
    }
  })

  it('covers the product, the licensing questions and the privacy points', () => {
    const [home, privacy, llms] = published

    expect(home).toContain('# CivicLens: White-label civic issue reporting software')
    for (const item of faqItems) {
      expect(home).toContain(`### ${item.question}`)
      expect(home).toContain(item.answer)
    }
    expect(privacy).toContain('## What a demo report stores')
    expect(privacy).toContain('## Cookies')
    expect(llms).toContain(`${BASE_URL}/index.md`)
    expect(llms).toContain(`${BASE_URL}/privacy.md`)
    expect(llms).toContain(`${BASE_URL}/agent-search?q=<question>`)
  })

  it('carries no email address', () => {
    for (const text of published) expect(text).not.toMatch(EMAIL)
    expect(JSON.stringify(siteConfig)).not.toMatch(EMAIL)
  })

  it('mentions its parent domain only as part of its own address', () => {
    const name = new RegExp(HOSTNAME.split('.')[1].split('').join('\\s?'), 'i')
    for (const text of published) expect(withoutOwnAddress(text)).not.toMatch(name)
  })
})

describe('the public repository', () => {
  const root = path.resolve(import.meta.dirname, '../../..')
  const SKIP = new Set(['node_modules', 'dist', '.git', '.vinext', '.cloudflare', 'test-results', 'playwright-report'])
  // The licence is the owner's own legal text and is not checked here.
  const ROOT_FILES = ['README.md', 'CLAUDE.md', 'package.json', 'cloudflare.config.ts', 'vite.config.ts', 'next.config.ts']

  function filesUnder(directory: string): string[] {
    return readdirSync(directory).flatMap((name) => {
      if (SKIP.has(name)) return []
      const full = path.join(directory, name)
      return statSync(full).isDirectory() ? filesUnder(full) : [full]
    })
  }

  const tracked = [
    ...filesUnder(path.join(root, 'src')),
    ...filesUnder(path.join(root, 'public')),
    ...ROOT_FILES.map((name) => path.join(root, name)),
  ].filter((file) => /\.(ts|tsx|js|mjs|json|md|txt|css|html|svg|webmanifest)$/.test(file))

  const read = (file: string) => {
    try {
      return readFileSync(file, 'utf8')
    } catch {
      return ''
    }
  }

  it('holds no email address in its code, pages or README', () => {
    const found = tracked.filter((file) => EMAIL.test(read(file).replace(/@[0-9]+x\b/g, '')))
    expect(found.map((file) => path.relative(root, file))).toEqual([])
  })

  it('mentions its parent domain only as part of its own address', () => {
    // The parent domain's name, written together or as separate words.
    const name = new RegExp(HOSTNAME.split('.')[1].split('').join('\\s?'), 'i')
    const found = tracked.filter((file) => name.test(withoutOwnAddress(read(file))))
    expect(found.map((file) => path.relative(root, file))).toEqual([])
  })
})
